use std::sync::Arc;

use super::*;
use crate::pokergame::actions::action_sig_required;
use crate::pokergame::game_state::PlayerResidualCarriersJson;
use crate::pokergame::table::now_ms;

// ---------------------------------------------------------------------------
// 行动回合时钟 —— 自动行动闸门的锚点
// ---------------------------------------------------------------------------
//
// 客户端（PlayLedger/SeatEntry）把倒计时绑在 `bettingStartedAt +
// bettingTimeoutMs`（bettingTimeoutMs 由 config.betting_timeout_secs 注入，
// 默认 30s）。服务端代打闸门必须钉在**同一个**数上，且锚点语义是「当前行动者
// 自己这一回合的起点」，而不是「本街开街时刻」——否则第一个人被代打后，第二位
// 人接手时锚点已经跑完，真人只剩 0～5 秒（2026-10-08 浏览器端到端实测：每座
// 5s 被代打，myActions 为空仍被扣大盲）。

/// 当前行动者身份：`(本手 id, 街, 座位号)`。三元组任一变化 = 换人或新开一街，
/// 即一个回合结束、另一个回合开始，时钟重启。
type TurnActor = (u64, u8, u32);

/// 一桌的回合锚点：当前行动者这一回合的起点（epoch ms）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct TurnClock {
    actor: TurnActor,
    started_at_ms: u64,
}

/// 逐桌回合锚点（tick 之间的记忆）。键 = table_id，桌数有界且条目只覆盖不增长；
/// 只在 game_loop tick 内读写，不参与证明/账本语义（与 Move 的
/// `summary.state.betting_started_at` 同族字段，仅计时锚点）。
static TURN_CLOCKS: std::sync::LazyLock<
    std::sync::Mutex<std::collections::HashMap<u32, TurnClock>>,
> = std::sync::LazyLock::new(|| std::sync::Mutex::new(std::collections::HashMap::new()));

/// 「服务端锚点就等于本回合起点」的新鲜窗口（ms）。每次被接受的动作都会把
/// `betting_started_at` 写成当下（pokergame/table/betting.rs 各 handle_*），
/// tick 周期 500ms，落在窗口内的锚点即当前行动者的回合起点，直接沿用 →
/// 服务端闸门与客户端倒计时逐 ms 同源。窗口外说明锚点属于上一回合/上一街
/// （陈旧），必须以本 tick 为新回合起点并把纠正值写回锚点。
const TURN_ANCHOR_FRESH_MS: u64 = 2_000;

/// 硬超时（`check_betting_timeout` → 对齐 Move 一律 fold）在软闸门之后额外
/// 等待的秒数：让 `legal_auto_action` 的 check > call ≤ BB > fold 先执行，
/// 只有代打本身失败（VM 拒绝等）才由硬超时强制弃牌保住牌局推进
///（betting.rs:308 的 2026-09-18 PreFlop 死锁防线不能删）。
const HARD_TIMEOUT_GRACE_SECS: u64 = 5;

/// 由「当前行动者 + 服务端锚点」推导本回合起点（纯函数，便于单测）。
fn derive_turn_clock(
    now_ms: u64,
    prev: Option<TurnClock>,
    actor: TurnActor,
    betting_started_at: u64,
) -> TurnClock {
    let started_at_ms = match prev {
        // 同一行动者：沿用他自己的回合起点；锚点更晚（视图滞后导致同座位
        // 被重新指为行动者、或 handle_turn_advance 重写了锚点）时取较晚者。
        Some(c) if c.actor == actor => c.started_at_ms.max(betting_started_at),
        // 换人（或本桌首次观测）：锚点是刚刚写入的 → 采用，闸门=客户端倒计时。
        _ if betting_started_at != 0
            && now_ms.saturating_sub(betting_started_at) <= TURN_ANCHOR_FRESH_MS =>
        {
            betting_started_at
        }
        // 锚点陈旧（旧的每街一次语义 / 上一回合的残留）或未设置 → 本 tick
        // 起算新回合，调用方把纠正后的锚点写回 summary。
        _ => now_ms,
    };
    TurnClock { actor, started_at_ms }
}

/// 回合超时（ms）：优先用桌台下发给客户端的 `betting_timeout_ms`
/// （`Table::turn_timeout_ms`，main.rs 由 `config.betting_timeout_secs`
/// = 环境变量 `BETTING_TIMEOUT_SECS`（默认 30）注入），未注入时退回同源配置值。
fn turn_timeout_ms(table: &Table, config_secs: u64) -> u64 {
    if table.turn_timeout_ms > 0 {
        table.turn_timeout_ms
    } else {
        config_secs.saturating_mul(1_000)
    }
}

/// 自动行动截止时刻 = 回合锚点 + 回合超时；锚点 0 = 下注轮还没打开，无截止。
fn auto_act_deadline_ms(started_at_ms: u64, timeout_ms: u64) -> Option<u64> {
    (started_at_ms != 0).then(|| started_at_ms.saturating_add(timeout_ms))
}

/// tick 内维护回合锚点：把 `summary.state.betting_started_at` 钉在「当前行动者
/// 的回合起点」上，客户端倒计时与服务端代打闸门因此读的是同一个数。
/// 返回 `Some((本回合锚点, 是否纠正了下发锚点))`；None = 当前没有行动者
/// （街间/揭牌仪式期，闸门本来就不动作）。纠正过锚点必须广播一次，否则客户端
/// 的倒计时还停在旧锚点上，看着"还剩 25s"却被服务端代打。
fn sync_turn_anchor(table: &mut Table, table_id: u32, now: u64) -> Option<(u64, bool)> {
    let actor = table
        .turn()
        .map(|seat| (table.current_hand_id as u64, table.round_state().to_u8(), seat))?;
    let clock = {
        let mut store = TURN_CLOCKS.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let prev = store.get(&table_id).copied();
        let clock = derive_turn_clock(now, prev, actor, table.betting_started_at());
        store.insert(table_id, clock);
        clock
    };
    let corrected = table.betting_started_at() != clock.started_at_ms;
    if corrected {
        tracing::debug!(
            "[TURN-CLOCK] table {table_id} actor {actor:?}: 锚点 {} → {}（换人 / 陈旧锚点纠正）",
            table.betting_started_at(),
            clock.started_at_ms
        );
        table.set_betting_started_at(clock.started_at_ms);
    }
    Some((clock.started_at_ms, corrected))
}

/// 离开下注阶段（摊牌/等待/换牌）时丢掉回合锚点：下一手的第一个回合必然重建。
fn clear_turn_clock(table_id: u32) {
    let mut store = TURN_CLOCKS.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if store.remove(&table_id).is_some() {
        tracing::trace!("[TURN-CLOCK] table {table_id} 离开下注阶段，清除回合锚点");
    }
}

pub(crate) async fn game_loop_task(io: SocketIo, state: Arc<SocketState>, table_id: u32, mut action_rx: tokio::sync::mpsc::Receiver<ActionRequest>, mut stop_rx: tokio::sync::watch::Receiver<bool>) {
    tracing::info!("[GAME-LOOP] Started for table {}", table_id);
    let mut ticker = tokio::time::interval(tokio::time::Duration::from_millis(500));
    loop {
        tokio::select! {
            _ = ticker.tick() => {
                if !process_tick(&io, &state, table_id).await {
                    tracing::info!("[GAME-LOOP] Table {} process_tick signaled stop", table_id);
                    break;
                }
            }
            action = action_rx.recv() => {
                match action {
                    Some(req) => {
                        tracing::info!("[GAME-LOOP] Table {} received action: {} from {}", table_id, req.action, req.pk_hex);
                        process_action(&io, &state, table_id, req).await;
                    }
                    None => {
                        tracing::info!("[GAME-LOOP] Channel closed for table {}", table_id);
                        break;
                    }
                }
            }
            _ = stop_rx.changed() => {
                tracing::info!("[GAME-LOOP] Stop signal received for table {}", table_id);
                break;
            }
        };
    }

    {
        let mut registry = state.game_loop_registry.write().await;
        registry.remove(table_id);
    }
    tracing::info!("[GAME-LOOP] Stopped for table {}", table_id);
}

// ---------------------------------------------------------------------------
// 广播辅助函数
// ---------------------------------------------------------------------------

/// 当 reveal_token_state 处于活跃状态时，广播 RevealNoticePayload 给桌上所有客户端。
/// 用于 advance_shuffle / advance_to_next_phase 启动 reveal 阶段后通知前端。
pub async fn broadcast_reveal_notice_if_active(io: &SocketIo, state: &Arc<SocketState>, table_id: u32) {
    let reveal_notice = {
        let gs = state.state.read().await;
        gs.tables.get(&table_id)
            .filter(|t| t.reveal_token_state.is_active())
            .map(|t| {
                let phase = t.reveal_token_state.phase;
                let pending = t.reveal_token_state.pending_players.clone();
                let completed = t.reveal_token_state.completed_players.clone();
                let player_assignments = t.reveal_token_state.player_assignments.clone();
                RevealNoticePayload { table_id, phase, pending_players: pending, completed_players: completed, player_assignments }
            })
    };
    if let Some(notice) = reveal_notice {
        let _ = io.to(table_room_name(table_id)).emit(actions::REVEAL_NOTICE, &notice).await;
    }
}

/// 当 reconstruct_state 处于活跃状态时，广播 ReconstructNoticePayload 给桌上所有客户端。
/// 用于 on_reveal_timeout 触发 reconstruct 后通知前端。
pub(crate) async fn broadcast_reconstruct_notice_if_active(io: &SocketIo, state: &Arc<SocketState>, table_id: u32) {
    let reconstruct_notice = {
        let gs = state.state.read().await;
        gs.tables.get(&table_id)
            .filter(|t| t.reconstruct_state.is_active)
            .map(|t| {
                let completed_players = t.reconstruct_state.completed_players.clone();
                let pending_players = t.reconstruct_state.pending_players.clone();
                let cards = t.reconstruct_state.cards.iter().map(|c| ecpoint_to_hex(c)).collect();
                let aggregate_pk = ecpoint_to_hex(&t.mental_poker_game.key_manager.get_aggregated_pk());
                let context_digest = hex::encode(t.reconstruct_state.context_digest);
                let reconstruction_epoch = t.reconstruct_state.reconstruction_epoch;
                let prior_state_digests = t.reconstruct_state.prior_state_digests.iter()
                    .map(|(k, v)| (k.clone(), hex::encode(v)))
                    .collect();
                let player_residual_carriers = t.reconstruct_state.player_residual_carriers.iter()
                    .map(|(k, v)| {
                        (k.clone(), PlayerResidualCarriersJson {
                            residual_carriers: v.residual_carriers.iter().map(ElGamalCiphertextJson::from_ciphertext).collect(),
                        })
                    })
                    .collect();
                ReconstructNoticePayload { table_id, completed_players, pending_players, cards, aggregate_pk, context_digest, reconstruction_epoch, prior_state_digests, player_residual_carriers }
            })
    };
    if let Some(notice) = reconstruct_notice {
        let _ = io.to(table_room_name(table_id)).emit(actions::RECONSTRUCT_NOTICE, &notice).await;
    }
}

// ---------------------------------------------------------------------------
// 超时玩家 socket 清理辅助函数
// ---------------------------------------------------------------------------

/// 在调用 on_*_timeout 之前，记录待踢玩家的 pk_hex → socket_id 映射。
/// on_*_timeout 内部会调用 table.remove_player_by_pk，从 table.players 中移除玩家，
/// 之后便无法通过 table.players 查找 wallet_address → socket_id，所以必须提前记录。
async fn record_pk_to_socket_ids(state: &Arc<SocketState>, table_id: u32, pks: &[GamePkHex]) -> Vec<(GamePkHex, String)> {
    let gs = state.state.read().await;
    let Some(table) = gs.tables.get(&table_id) else { return Vec::new() };
    pks.iter()
        .filter_map(|pk| {
            let players = table.players();
            let wallet_addr = players.get(pk)?;
            let socket_id = gs.players.values()
                .find(|p| &p.wallet_address == wallet_addr)
                .map(|p| p.socket_id.clone())?;
            Some((pk.clone(), socket_id))
        })
        .collect()
}

/// on_*_timeout 调用后，对被踢玩家执行 socket 层清理：
/// 从 gs.players 移除、离开 table room、emit TABLE_LEFT。
async fn cleanup_player_sockets(
    io: &SocketIo,
    state: &Arc<SocketState>,
    table_id: u32,
    pk_socket_pairs: Vec<(GamePkHex, String)>,
    reason: Option<&str>,
) {
    if pk_socket_pairs.is_empty() {
        return;
    }
    let current_tables = state.get_current_tables().await;
    {
        let mut gs = state.state.write().await;
        for (_, socket_id) in &pk_socket_pairs {
            gs.players.remove(socket_id);
        }
    }
    for (_, socket_id) in &pk_socket_pairs {
        if let Ok(sid) = socket_id.parse::<socketioxide::socket::Sid>() {
            if let Some(socket) = io.get_socket(sid) {
                socket.leave(table_room_name(table_id));
                let _ = socket.emit(actions::TABLE_LEFT, &TableLeftPayload {
                    tables: current_tables.clone(),
                    table_id,
                    reason: reason.map(|s| s.to_string()),
                });
            }
        }
    }
    // Broadcast global table/player updates so lobby UI syncs
    let players_info = state.get_current_players().await;
    let _ = io.emit(actions::TABLES_UPDATED, &current_tables).await;
    let _ = io.emit(actions::PLAYERS_UPDATED, &players_info).await;
}

// ---------------------------------------------------------------------------
// process_tick — 严格对齐 Move 合约 tick 优先级
// ---------------------------------------------------------------------------

pub(crate) async fn process_tick(io: &SocketIo, state: &Arc<SocketState>, table_id: u32) -> bool {
    // 读取状态快照
    // 对齐 Move：时间戳使用 u64 ms（summary.state.*_at），0 表示未设置
    let (round_state, active_count, seated_count, hand_complete_at, ready_at, showdown_at,
         shuffle_active, reveal_active, reconstruct_active) = {
        let gs = state.state.read().await;
        if let Some(table) = gs.tables.get(&table_id) {
            // 开局人数口径与 start_hand 一致：非 sitting_out 的在座玩家
            // （含 is_waiting 中途买入者），避免 waiting 玩家不算数导致永不开局。
            (table.round_state(),
             table.seats().values().filter(|s| s.player.is_some() && !s.sitting_out).count(),
             table.seats().values().filter(|s| s.player.is_some()).count(),
             table.hand_complete_at(), table.ready_at(), table.showdown_at(),
             table.shuffle_state.is_active(), table.reveal_token_state.is_active(), table.reconstruct_state.is_active)
        } else { return false }
    };

    // 循环停止规则：仅当桌上一个玩家都不剩时才停。
    // active_count 排除 sitting_out，会因刷新/短暂断线（DISCONNECT 标记
    // sitting_out）瞬时走低甚至归零——旧实现在此停掉循环且无人重启，
    // 玩家重连回来后牌桌永久冻结（2026-09-01 线上复现）。
    if seated_count == 0 {
        return false;
    }

    // 非下注阶段（换牌/摊牌/等待）：清掉本桌回合锚点，避免带着上一手的锚点
    // 进入下一手的第一个回合。
    if !matches!(
        round_state,
        RoundState::PreFlop | RoundState::Flop | RoundState::Turn | RoundState::River
    ) {
        clear_turn_clock(table_id);
    }

    // #20 Phase 2：VM 派奖推进在实时镜像（shadow.rs）收尾时完成，tick 不
    // 持有第二份 VM 状态。tick 只负责：游戏手已结束（hand_over）而链上结算
    // 未成功时，有界重试上链。
    // 严禁在此恢复 fill/autoplay/replay 等事后追赶补丁（见计划文档禁止事项）。
    {
        let hand_over = {
            let gs = state.state.read().await;
            gs.tables.get(&table_id).map(|t| t.summary.hand_over).unwrap_or(false)
        };
        if hand_over {
            crate::starknet::hooks::retry_pending_settlement(table_id).await;
        }
    }

    // ===== Priority 1: reconstruct =====
    if reconstruct_active {
        // 1a. 检查 reconstruct 是否完成
        let completed = {
            let mut gs = state.state.write().await;
            if let Some(table) = gs.tables.get_mut(&table_id) {
                table.execute_reconstruct_if_completed()
            } else { false }
        };
        if completed {
            broadcast::broadcast_to_table(io, state, table_id, Some("Reconstruct completed")).await;
            // on_complete_reconstruct 已在 execute_reconstruct_if_completed 内部调用，
            // 它会启动 shuffle(RECONSTRUCT) + advance_shuffle。
            // 广播 ReconstructResultPayload
            let reconstruct_payload = ReconstructResultPayload {
                table_id,
                completed_players: vec![],
                reconstructed: true,
            };
            let _ = io.to(table_room_name(table_id)).emit(actions::RECONSTRUCT_RESULT, &reconstruct_payload).await;
            // 广播 shuffle notice（advance_shuffle 可能已设置 current_shuffler）
            state.send_shuffle_notice(table_id).await;
            // 广播 reveal notice（如果 advance_shuffle 已启动 reveal）
            broadcast_reveal_notice_if_active(io, state, table_id).await;
            // crypto_event: reconstruct complete
            state.broadcast_crypto_event(
                table_id,
                broadcast::CryptoEventType::Reconstruct,
                "".to_string(),
                None, true,
                Some("reconstruct complete".to_string()),
                None,
            ).await;
            // crypto_event: reveal phase started (if active)
            state.broadcast_crypto_event(
                table_id,
                broadcast::CryptoEventType::RevealToken,
                "".to_string(),
                None, true,
                Some("reveal phase started".to_string()),
                None,
            ).await;
            return true;
        }

        // 1b. 检查 reconstruct 超时
        let (is_timed_out, timed_out_pks) = {
            let gs = state.state.read().await;
            if let Some(table) = gs.tables.get(&table_id) {
                if !table.reconstruct_state.is_active {
                    (false, Vec::new())
                } else if let Some(timeout_start) = table.reconstruct_state.timeout_start {
                    if timeout_start.elapsed().as_secs() >= table.reconstruct_state.timeout_seconds
                        && !table.reconstruct_state.pending_players.is_empty() {
                        (true, table.reconstruct_state.pending_players.clone())
                    } else {
                        (false, Vec::new())
                    }
                } else {
                    (false, Vec::new())
                }
            } else {
                (false, Vec::new())
            }
        };
        if is_timed_out {
            // 提前记录 socket_id，因为 on_reconstruct_timeout 会从 table.players 移除玩家
            let pk_socket_pairs = record_pk_to_socket_ids(state, table_id, &timed_out_pks).await;
            {
                let mut gs = state.state.write().await;
                if let Some(table) = gs.tables.get_mut(&table_id) {
                    table.on_reconstruct_timeout();
                }
            }
            // 在 cleanup_player_sockets 移除 gs.players 之前查找玩家名称
            let player_names: Vec<String> = {
                let gs = state.state.read().await;
                pk_socket_pairs.iter()
                    .filter_map(|(_, socket_id)| gs.players.get(socket_id))
                    .map(|p| p.name.clone())
                    .collect()
            };
            cleanup_player_sockets(io, state, table_id, pk_socket_pairs, Some("reconstruct timeout")).await;
            let msg = if player_names.is_empty() {
                "Reconstruct timed out".to_string()
            } else {
                format!("{} timed out (reconstruct)", player_names.join(", "))
            };
            broadcast::broadcast_to_table(io, state, table_id, Some(&msg)).await;
            // 与 reconstruct 完成分支保持一致：广播 shuffle notice 和 reveal notice
            state.send_shuffle_notice(table_id).await;
            broadcast_reveal_notice_if_active(io, state, table_id).await;
            // crypto_event: reconstruct timeout
            state.broadcast_crypto_event(
                table_id,
                broadcast::CryptoEventType::Reconstruct,
                "".to_string(),
                None, true,
                Some("reconstruct timeout".to_string()),
                None,
            ).await;
            // crypto_event: reveal phase started (if active)
            state.broadcast_crypto_event(
                table_id,
                broadcast::CryptoEventType::RevealToken,
                "".to_string(),
                None, true,
                Some("reveal phase started".to_string()),
                None,
            ).await;
        }
        // reconstruct 进行中或刚超时，不处理其他状态
        return true;
    }

    // ===== Priority 2: shuffle =====
    if shuffle_active {
        // 2a. 活跃玩家不足 → 回到 Waiting
        if active_count < MIN_START_NUM as usize {
            let mut gs = state.state.write().await;
            if let Some(table) = gs.tables.get_mut(&table_id) {
                table.shuffle_state.phase = crate::pokergame::game_state::ShufflePhase::None;
                if round_state != RoundState::Waiting {
                    table.transition_to(RoundState::Waiting);
                }
            }
            return true;
        }

        // 2b. 所有玩家完成洗牌 → advance_shuffle
        let pending_empty = {
            let gs = state.state.read().await;
            gs.tables.get(&table_id)
                .map(|t| t.shuffle_state.pending_players.is_empty())
                .unwrap_or(false)
        };
        if pending_empty {
            let reveal_started = {
                let mut gs = state.state.write().await;
                if let Some(table) = gs.tables.get_mut(&table_id) {
                    table.advance_shuffle();
                    table.reveal_token_state.is_active()
                } else { false }
            };
            broadcast::broadcast_to_table(io, state, table_id, Some("Shuffle complete")).await;
            // crypto_event: shuffle round complete
            state.broadcast_crypto_event(
                table_id,
                broadcast::CryptoEventType::Shuffle,
                "".to_string(),
                None, true,
                Some("shuffle round complete".to_string()),
                None,
            ).await;
            if reveal_started {
                broadcast_reveal_notice_if_active(io, state, table_id).await;
                // crypto_event: reveal phase started
                state.broadcast_crypto_event(
                    table_id,
                    broadcast::CryptoEventType::RevealToken,
                    "".to_string(),
                    None, true,
                    Some("reveal phase started".to_string()),
                    None,
                ).await;
            }
            return true;
        }

        // 2c. 检查 shuffle 超时（check_shuffle_timeout 只检查不修改状态）
        let timed_out_pk = {
            let mut gs = state.state.write().await;
            if let Some(table) = gs.tables.get_mut(&table_id) {
                table.check_shuffle_timeout()
            } else { None }
        };
        if let Some(timed_out_pk) = timed_out_pk {
            // 提前记录 socket_id
            let pk_socket_pairs = record_pk_to_socket_ids(state, table_id, &[timed_out_pk.clone()]).await;
            {
                let mut gs = state.state.write().await;
                if let Some(table) = gs.tables.get_mut(&table_id) {
                    table.on_shuffle_timeout();
                }
            }
            // 在 cleanup_player_sockets 移除 gs.players 之前查找玩家名称
            let player_name = {
                let gs = state.state.read().await;
                pk_socket_pairs.iter()
                    .filter_map(|(_, socket_id)| gs.players.get(socket_id))
                    .next()
                    .map(|p| p.name.clone())
                    .unwrap_or_else(|| "Unknown".to_string())
            };
            cleanup_player_sockets(io, state, table_id, pk_socket_pairs, Some("shuffle timeout")).await;
            let msg = format!("{} timed out (shuffle)", player_name);
            broadcast::broadcast_to_table(io, state, table_id, Some(&msg)).await;
            state.send_shuffle_notice(table_id).await;
            broadcast_reveal_notice_if_active(io, state, table_id).await;
            // crypto_event: reveal phase started (if active)
            state.broadcast_crypto_event(
                table_id,
                broadcast::CryptoEventType::RevealToken,
                "".to_string(),
                None, true,
                Some("reveal phase started".to_string()),
                None,
            ).await;
            return true;
        }
        // shuffle 进行中
        return true;
    }

    // ===== Priority 3: reveal =====
    if reveal_active {
        // 3a. 所有玩家完成 reveal → on_reveal_complete
        let all_pending_empty = {
            let gs = state.state.read().await;
            gs.tables.get(&table_id)
                .map(|t| t.reveal_token_state.pending_players.is_empty())
                .unwrap_or(false)
        };
        if all_pending_empty {
            {
                let mut gs = state.state.write().await;
                if let Some(table) = gs.tables.get_mut(&table_id) {
                    table.on_reveal_complete();
                }
            }
            broadcast::broadcast_to_table(io, state, table_id, None).await;
            // crypto_event: reveal phase complete
            state.broadcast_crypto_event(
                table_id,
                broadcast::CryptoEventType::RevealToken,
                "".to_string(),
                None, true,
                Some("reveal phase complete".to_string()),
                None,
            ).await;
            return true;
        }

        // 3b. 检查 reveal 超时（手动检查，不调用 check_reveal_timeout 以免它 reset 状态）
        // 除了 45s 到期，还有一种"必然收不了口"的形态：pending 里只剩交不出
        // 份额的座位（弃牌后离桌 / 被踢 / 坐出）。这类窗口等满 45s 也不会有
        // 人来，还白白把牌桌冻 45s——直接同批驱动超时收口（镜像 AdvanceDeadline
        // + 本地踢同批座位 + reconstruct/中止）。
        let (is_timed_out, timed_out_pks) = {
            let gs = state.state.read().await;
            if let Some(table) = gs.tables.get(&table_id) {
                if !table.reveal_token_state.is_active() {
                    (false, Vec::new())
                } else {
                    let expired = table
                        .reveal_token_state
                        .timeout_start
                        .map(|t| t.elapsed().as_secs() >= table.reveal_token_state.timeout_seconds)
                        .unwrap_or(false);
                    let blocked = table.reveal_window_deadlocked();
                    if (expired || blocked) && !table.reveal_token_state.pending_players.is_empty()
                    {
                        if blocked && !expired {
                            tracing::error!(
                                "[TICK] Table {} {} window cannot complete (blocked={:?}) — \
                                 escalating deadline immediately",
                                table_id,
                                table.reveal_token_state.phase,
                                table.reveal_blocked_pks()
                            );
                        }
                        (true, table.reveal_token_state.pending_players.clone())
                    } else {
                        (false, Vec::new())
                    }
                }
            } else {
                (false, Vec::new())
            }
        };
        if is_timed_out {
            // 提前记录 socket_id
            let pk_socket_pairs = record_pk_to_socket_ids(state, table_id, &timed_out_pks).await;
            {
                let mut gs = state.state.write().await;
                if let Some(table) = gs.tables.get_mut(&table_id) {
                    table.on_reveal_timeout();
                }
            }
            // 在 cleanup_player_sockets 移除 gs.players 之前查找玩家名称
            let player_names: Vec<String> = {
                let gs = state.state.read().await;
                pk_socket_pairs.iter()
                    .filter_map(|(_, socket_id)| gs.players.get(socket_id))
                    .map(|p| p.name.clone())
                    .collect()
            };
            cleanup_player_sockets(io, state, table_id, pk_socket_pairs, Some("reveal timeout")).await;
            let msg = if player_names.is_empty() {
                "Reveal timeout".to_string()
            } else {
                format!("{} timed out (reveal)", player_names.join(", "))
            };
            broadcast::broadcast_to_table(io, state, table_id, Some(&msg)).await;
            // on_reveal_timeout 可能触发了 reconstruct，广播 reconstruct notice
            broadcast_reconstruct_notice_if_active(io, state, table_id).await;
            return true;
        }
        // reveal 进行中：周期性重播 REVEAL_NOTICE（每 10s）。刷新/重连的客户端
        // 错过 phase 启动时的首播后，靠重播在 45s 超时前补交 reveal token，
        // 避免无谓的 timeout 踢人（踢人会连锁触发 reconstruct 失败、整手作废）。
        let should_rebroadcast = {
            let mut gs = state.state.write().await;
            gs.tables.get_mut(&table_id)
                .filter(|t| t.reveal_token_state.is_active() && !t.reveal_token_state.pending_players.is_empty())
                .filter(|t| t.reveal_token_state.last_notice_at
                    .map(|t| t.elapsed().as_secs() >= 10)
                    .unwrap_or(true))
                .map(|t| {
                    t.reveal_token_state.last_notice_at = Some(std::time::Instant::now());
                    true
                })
                .unwrap_or(false)
        };
        if should_rebroadcast {
            broadcast_reveal_notice_if_active(io, state, table_id).await;
        }
        return true;
    }

    // ===== Priority 4+: match round_state =====
    match round_state {
        RoundState::Waiting => {
            // 保留 hand_complete_at 清理逻辑：reset_for_next_hand 后的玩家移除
            if hand_complete_at != 0 {
                let elapsed = now_ms().saturating_sub(hand_complete_at) / 1000;
                if elapsed >= state.config.hand_complete_wait_secs as u64 {
                    // Leave grace: 若仍有 sitting_out 玩家（正在完成链上 leave 交易），
                    // 延迟清理以给他们更多时间。所有 sitting_out 玩家被移除后（链上 tx 完成 +
                    // relayer 同步），下一 tick has_sitting_out 为 false，立即推进清理。
                    // 上限为 hand_complete_wait_secs + leave_grace_secs，避免无限等待。
                    let sitting_out_count = {
                        let gs = state.state.read().await;
                        gs.tables.get(&table_id)
                            .map(|t| t.seats().values().filter(|s| s.sitting_out).count())
                            .unwrap_or(0)
                    };
                    if sitting_out_count > 0
                        && elapsed < state.config.hand_complete_wait_secs as u64
                            + state.config.leave_grace_secs as u64
                    {
                        tracing::debug!(
                            "[TICK] Table {} Waiting: {} sitting_out players, leave grace {}/{}s",
                            table_id, sitting_out_count, elapsed,
                            state.config.hand_complete_wait_secs as u64 + state.config.leave_grace_secs as u64
                        );
                        return true;
                    }
                    let cleanup = {
                        let mut gs = state.state.write().await;
                        if let Some(table) = gs.tables.get_mut(&table_id) {
                            // #33 离桌快解锁要绑定"该玩家最后一手"：在
                            // reset_for_next_hand 可能清零前先取 current_hand_id。
                            let hand_at_removal = table.current_hand_id;
                            // (钱包, 该座位买入锁, 余 stack)：买入锁才是待释放额，
                            // 余 stack 只是 buyin 缺失时的兜底。
                            let mut to_remove: Vec<(String, i64, i64)> = Vec::new();
                            for seat in table.local_seats.values() {
                                let is_broke = seat.stack == 0;
                                let is_sitting_out = seat.sitting_out;
                                if is_broke || is_sitting_out {
                                    if let Some(player) = &seat.player {
                                        let stack = if is_sitting_out { seat.stack as i64 } else { 0 };
                                        to_remove.push((
                                            player.wallet_address.to_string(),
                                            seat.buyin as i64,
                                            stack,
                                        ));
                                    }
                                }
                            }
                            // Remove players from table
                            for (wallet_addr, _, _) in to_remove.iter() {
                                tracing::info!("remove_player_by_pk: {}", wallet_addr);
                                if let Some(pk_hex) = table.get_pk_hex_by_wallet_address(wallet_addr) {
                                    table.remove_player_by_pk(&pk_hex);
                                }
                            }
                            table.reset_for_next_hand();
                            (table.active_players().len(), to_remove, hand_at_removal)
                        } else { (0, Vec::new(), 0) }
                    };
                    let (active, removed_players, hand_at_removal) = cleanup;

                    // 买入锁必须在写锁外释放：state 是覆盖所有桌的全局单锁，
                    // 跨 await 会冻结全服的 tick 与 socket handler。
                    // 旧实现在这里用 `players[socket_id]` 反查 user_id，玩家已经
                    // 导航离开/断线时查不到 → filter_map 静默丢条目 → 座位移除了
                    // 钱没回来；且只退余 stack，输掉的那截永久压在 locked_chips。
                    for (wallet_address, buyin, stack) in removed_players.iter() {
                        state
                            .release_leave_locks(table_id, wallet_address, None, *buyin, *stack)
                            .await;
                    }

                    let tables_info = state.get_current_tables().await;
                    let players_info = state.get_current_players().await;
                    let _ = io.emit(actions::TABLES_UPDATED, &tables_info).await;
                    let _ = io.emit(actions::PLAYERS_UPDATED, &players_info).await;


                    for (wallet_address, _, _) in removed_players.iter() {
                        let gs = state.state.read().await;
                        let socket_id = gs.players.values().find(|p| p.wallet_address.0 == *wallet_address).map(|p| p.socket_id.clone());
                        drop(gs);
                        if let Some(sid_str) = socket_id {
                            if let Ok(sid) = sid_str.parse::<socketioxide::socket::Sid>() {
                                if let Some(socket) = io.get_socket(sid) {
                                    let _ = socket.emit(actions::TABLE_LEFT, &TableLeftPayload { tables: tables_info.clone(), table_id, reason: None });
                                }
                            }
                        }
                    }

                    for (wallet_address, _, _) in removed_players.iter() {
                        let player_name = {
                            let gs = state.state.read().await;
                            gs.players.values().find(|p| p.wallet_address.0 == *wallet_address).map(|p| p.name.clone())
                        };
                        if let Some(name) = player_name {
                            broadcast::broadcast_to_table_with_event(
                                &io,
                                &state,
                                table_id,
                                Some(&format!("{} left the table.", name)),
                                Some(crate::socket::table_event("left", Some(name.clone()))),
                            )
                            .await;
                        }
                    }

                    // #33 离桌快解锁：手尾清理移除的玩家（破产/坐观离桌）。
                    // 手刚结束、settle 大概率还在飞——挂起等该手结算成功后
                    // flush 释放；链上操作 spawn 出去不阻塞 tick。
                    for (wallet_address, _, _) in removed_players.iter() {
                        let seated_elsewhere = {
                            let gs = state.state.read().await;
                            gs.tables.values().any(|t| t.find_player_by_wallet(wallet_address).is_some())
                        };
                        if seated_elsewhere {
                            continue;
                        }
                        let settled = crate::starknet::hooks::settle_ok_already(table_id, hand_at_removal);
                        let wallet = wallet_address.clone();
                        tokio::spawn(async move {
                            crate::starknet::lock::schedule_leave_release(&wallet, hand_at_removal, settled).await;
                        });
                    }

                    tracing::info!("[TICK] Table {} Waiting: cleanup after hand_complete, {} active, {} players removed", table_id, active, removed_players.len());
                    if active < MIN_START_NUM as usize {
                        broadcast::broadcast_to_table(io, state, table_id, Some("Waiting for more players")).await;
                        // 人不够不停循环：保持 tick，等玩家回来后自动重新起手。
                        return true;
                    }
                    // hand_complete_at already cleared by reset_for_next_hand; proceed to auto-start
                } else {
                    // Not timed out yet, wait
                    return true;
                }
            }

            // Auto-start logic (do_start_hand: start_shuffle)
            if active_count >= MIN_START_NUM as usize {
                // 关桌闸（终态）："关桌后不开新手"的服务端权威执行点——
                // 已关闭的桌跳过倒计时与开局，循环保持存活（已进行中的手
                // 会正常打完并结算， Waiting 分支自然停在这里）。
                let closed = { state.state.read().await.tables.get(&table_id).is_some_and(|t| t.is_closed()) };
                if closed {
                    if ready_at != 0 {
                        let mut gs = state.state.write().await;
                        if let Some(table) = gs.tables.get_mut(&table_id) {
                            table.set_ready_at(0);
                        }
                    }
                    return true;
                }
                let io_c = io.clone();
                let state_c = state.clone();
                if ready_at != 0 {
                    let elapsed = now_ms().saturating_sub(ready_at) / 1000;
                    if elapsed <= state.config.ready_countdown_secs as u64 {
                        tracing::debug!("[TICK] Table {} Waiting: {} active, ready countdown {}/5s", table_id, active_count, elapsed);
                        return true;
                    }
                    tracing::info!("[TICK] Table {} Waiting → starting hand ({} active)", table_id, active_count);

                    {
                        let mut gs = state_c.state.write().await;
                        if let Some(table) = gs.tables.get_mut(&table_id) {
                            let seated_ready = table.seats().values()
                                .filter(|s| s.player.is_some() && !s.sitting_out)
                                .count();
                            if seated_ready >= MIN_START_NUM as usize {
                                // 对齐 Move tick → do_start_hand：start_hand 内部会
                                // move_button + start_preflop_shuffle + advance_shuffle
                                let _ = table.start_shuffle();
                            }
                        }
                    }
                    state_c.send_shuffle_notice(table_id).await;
                    broadcast::broadcast_to_table(&io_c, &state_c, table_id, Some("--- New hand started ---")).await;
                } else {
                    tracing::info!("[TICK] Table {} Waiting: setting ready_at, starting 5s countdown", table_id);
                    {
                        let mut gs = state_c.state.write().await;
                        if let Some(table) = gs.tables.get_mut(&table_id) {
                            table.set_ready_at(now_ms());
                        }
                    }
                    broadcast::broadcast_to_table(io, state, table_id, Some("---New hand starting in 5 seconds---")).await;
                }
            } else {
                // 活跃玩家不足（含刷新断线被标记 sitting_out 的瞬态）：保持循环存活。
                // 旧实现 return false 永久停掉循环且无人重启，玩家重连后牌桌冻结。
                // 同时清掉过期的 ready 倒计时，等人齐后重新走完整 5s 起手流程。
                if ready_at != 0 {
                    let mut gs = state.state.write().await;
                    if let Some(table) = gs.tables.get_mut(&table_id) {
                        table.set_ready_at(0);
                    }
                }
                return true;
            }
        }
        RoundState::PreFlop | RoundState::Flop | RoundState::Turn | RoundState::River => {
            // Priority 5: betting round
            let betting_timeout_secs = state.config.betting_timeout_secs;
            let (timeout_result, anchor_corrected) = {
                let mut gs = state.state.write().await;
                if let Some(table) = gs.tables.get_mut(&table_id) {
                    // 回合锚点维护必须在超时检查之前：软闸门（handle_auto_fold）
                    // 与 check_betting_timeout 共用 betting_started_at，锚点必须
                    // 是「当前行动者自己的回合起点」，否则换人的第一 tick 就会被
                    // 硬超时直接 fold（0 秒）。
                    let anchor_corrected =
                        sync_turn_anchor(table, table_id, now_ms()).is_some_and(|(_, c)| c);
                    // 硬超时给软闸门留 HARD_TIMEOUT_GRACE_SECS 宽限：先让
                    // legal_auto_action 的 check > call ≤ BB > fold 到期执行，
                    // 只有代打本身失败时才由「超时一律 fold」兜底推进牌局。
                    (
                        table.check_betting_timeout(
                            betting_timeout_secs.saturating_add(HARD_TIMEOUT_GRACE_SECS),
                        ),
                        anchor_corrected,
                    )
                } else { (None, false) }
            };
            if let Some(res) = timeout_result {
                tracing::info!("[TICK] Table {} {:?}: betting timeout → {}", table_id, round_state, res.message);
                broadcast::broadcast_to_table(io, state, table_id, Some(&res.message)).await;
                handle_turn_advance(io, state, table_id).await;
                return true;
            }
            // 回合起点被纠正（换人 / 陈旧每街锚点）→ 立刻下发一次，客户端倒计时
            // 与服务端闸门同步重启；否则 UI 会显示旧回合的剩余时间。
            if anchor_corrected {
                broadcast::broadcast_to_table(io, state, table_id, None).await;
            }

            let auto_folded = handle_auto_fold(io, state, table_id).await;

            // 修复：handle_auto_fold 内部 fold 后已调用 handle_turn_advance，
            // 此处不再重复检查 is_complete，避免双重推进 turn（导致连续行动/阶段跳进）。
            if !auto_folded {
                let is_complete = {
                    let gs = state.state.read().await;
                    if let Some(table) = gs.tables.get(&table_id) {
                        table.is_betting_round_complete()
                    } else { false }
                };

                if is_complete {
                    tracing::info!("[TICK] Table {} {:?}: betting round complete, advancing", table_id, round_state);
                    handle_turn_advance(io, state, table_id).await;
                }
            }
        }
        RoundState::Showdown => {
            // Priority 6: showdown
            if showdown_at != 0 {
                let elapsed = now_ms().saturating_sub(showdown_at) / 1000;
                if elapsed >= state.config.showdown_display_secs as u64 {
                    tracing::info!("[TICK] Table {} Showdown: display time elapsed, finishing showdown", table_id);
                    // on_reveal_complete(ShowdownReveal) 已确定赢家并设置 showdown_at，
                    // 此处只需 finish_showdown 重置牌桌。使用 settle_hand 会重复分配底池。
                    {
                        let mut gs = state.state.write().await;
                        if let Some(table) = gs.tables.get_mut(&table_id) {
                            table.finish_showdown();
                        }
                    }
                    broadcast::broadcast_to_table(io, state, table_id, None).await;
                } else {
                    tracing::debug!("[TICK] Table {} Showdown: displaying results {}/{}s", table_id, elapsed, state.config.showdown_display_secs);
                }
            } else {
                // showdown_at 未设置，设置它（下一轮 tick 再检查超时）
                tracing::info!("[TICK] Table {} Showdown: setting showdown_at", table_id);
                {
                    let mut gs = state.state.write().await;
                    if let Some(table) = gs.tables.get_mut(&table_id) {
                        table.set_showdown_at(now_ms());
                    }
                }
            }
        }
    }
    true
}

pub(crate) async fn handle_auto_fold(io: &SocketIo, state: &Arc<SocketState>, table_id: u32) -> bool {
    // 超时自动行动：
    // 超时自动行动按游戏规则：可 check（无需跟注）→ Check；
    // 面对 raise/all-in 无法 check → Fold。不按 socket 连接状态判断
    // （网络抖动下"断连"误判会把在线玩家连弃带踢出局）。
    // 每个变体带着**决策时刻的街**下来：代打落地时状态机可能已被终局动作推到
    // Waiting，审计流水的 street 不能因此写错（见 `Table::record_action_at`）。
    enum AutoAction {
        Fold(String, RoundState),
        Check(String, RoundState),
        Call(String, RoundState),
    }
    let action = {
        let gs = state.state.read().await;
        if let Some(table) = gs.tables.get(&table_id) {
            // 自动行动闸门（软闸门）：截止 = 当前行动者**自己这一回合的起点**
            // + 服务端下发给客户端的回合超时 bettingTimeoutMs。
            // process_tick 每个 tick 先跑 sync_turn_anchor()，把
            // summary.state.betting_started_at 钉成该回合起点，因此这里读的锚点
            // 与客户端倒计时（PlayLedger/SeatEntry 的
            // `bettingStartedAt + bettingTimeoutMs`）是同一个数：倒计时归零 =
            // 服务端代打，不再出现「UI 说 30s、服务端 5s 就把人打了」的错配
            //（旧 `AUTO_ACT_DELAY_MS = 5_000` 相对**开街**锚点计时，实测每座只有
            //  5 秒、换人接力时甚至接近 0 秒，真人根本无法落子）。
            // 机器人不受影响：dev bot 按 dev_bot.rs 的 700ms 驱动循环自己落子，
            // 从不触碰这道闸门；要整体加快无人值守冒烟，用既有配置
            // `BETTING_TIMEOUT_SECS`（客户端倒计时同步跟随）。
            let started = table.betting_started_at();
            let timeout_ms = turn_timeout_ms(table, state.config.betting_timeout_secs);
            let Some(deadline) = auto_act_deadline_ms(started, timeout_ms) else {
                return false;
            };
            if now_ms() < deadline {
                return false;
            }
            if let Some(turn_id) = table.turn() {
                table.seats().get(&turn_id).and_then(|seat| {
                    if seat.folded {
                        return None;
                    }
                    let pk_hex = seat.player.as_ref().map(|p| p.pk_hex.clone())?;
                    let call_amount = table.summary.call_amount.unwrap_or(0);
                    let my_bet = seat.bet;
                    // 大盲 = 2×min_bet。**不要**改读
                    // summary.meta.big_blind：那是被复用的座位号字段
                    // （set_blinds 写入 BB 座位，mod.rs:347 的坑注释 +
                    // view_semantics_tests.rs:185 钉板），值是 1/2/3 之类的
                    // 座位号，会把盲注跟注误判为 raise 而自动弃牌。写入点在
                    // pokergame/table/phases.rs:264（非本文件权限），故此处只
                    // 保证读的是金额口径。
                    let big_blind = table.summary.min_bet.saturating_mul(2);
                    // 决策时刻的街：代打落地后状态机可能已被终局动作推到 Waiting，
                    // 审计流水必须记这一条，而不是记账那一刻的 round_state。
                    let street = table.round_state();
                    // 规则源：legal_auto_action（#18 纯函数，与未来 §8.2 电路
                    // 合法性表达式共用同一规则——改规则先改这里与测试）。
                    use crate::pokergame::actions::{legal_auto_action, AutoActionKind};
                    match legal_auto_action(call_amount, my_bet, big_blind)? {
                        AutoActionKind::Check => Some(AutoAction::Check(pk_hex.to_string(), street)),
                        AutoActionKind::Call => Some(AutoAction::Call(pk_hex.to_string(), street)),
                        AutoActionKind::Fold => Some(AutoAction::Fold(pk_hex.to_string(), street)),
                    }
                })
            } else {
                None
            }
        } else {
            None
        }
    };
    match action {
        Some(AutoAction::Fold(pk_hex, street)) => {
            let fold_result = {
                let mut gs = state.state.write().await;
                if let Some(table) = gs.tables.get_mut(&table_id) {
                    table.handle_fold(&GamePkHex(pk_hex.clone()))
                } else {
                    None
                }
            };
            if let Some(res) = fold_result {
                broadcast::broadcast_to_table(io, state, table_id, Some(&res.message)).await;
                // #17 auto 默认动作标记：服务器代打入日志（seq 服务器分配）
                let auto_receipt = {
                    let mut gs = state.state.write().await;
                    if let Some(table) = gs.tables.get_mut(&table_id) {
                        if let Some(seat) = table.find_player_by_pk(&GamePkHex(pk_hex.clone())).map(|x| x.id) {
                            let seq = table.accepted_seq_of(seat) + 1;
                            table.record_action_at(seat, seq, "fold", 0, true, false, None, street);
                            Some(build_action_receipt_payload(table_id, &GamePkHex(pk_hex.clone()), seq, "fold", 0, "autoAccepted", ""))
                        } else {
                            None
                        }
                    } else {
                        None
                    }
                };
                if let Some(p) = &auto_receipt {
                    if !p.is_null() {
                        super::broadcast::broadcast_action_receipt(io, state, table_id, p).await;
                    }
                }
                handle_turn_advance(io, state, table_id).await;
                // 已 fold 并推进 turn，调用方不应再次检查 is_complete（避免双重推进）
                return true;
            }
            false
        }
        Some(AutoAction::Check(pk_hex, street)) => {
            let check_result = {
                let mut gs = state.state.write().await;
                if let Some(table) = gs.tables.get_mut(&table_id) {
                    table.handle_check(&GamePkHex(pk_hex.clone()))
                } else {
                    None
                }
            };
            if let Some(res) = check_result {
                broadcast::broadcast_to_table(io, state, table_id, Some(&res.message)).await;
                // #17 auto 默认动作标记：服务器代打入日志（seq 服务器分配）
                let auto_receipt = {
                    let mut gs = state.state.write().await;
                    if let Some(table) = gs.tables.get_mut(&table_id) {
                        if let Some(seat) = table.find_player_by_pk(&GamePkHex(pk_hex.clone())).map(|x| x.id) {
                            let seq = table.accepted_seq_of(seat) + 1;
                            table.record_action_at(seat, seq, "check", 0, true, false, None, street);
                            Some(build_action_receipt_payload(table_id, &GamePkHex(pk_hex.clone()), seq, "check", 0, "autoAccepted", ""))
                        } else {
                            None
                        }
                    } else {
                        None
                    }
                };
                if let Some(p) = &auto_receipt {
                    if !p.is_null() {
                        super::broadcast::broadcast_action_receipt(io, state, table_id, p).await;
                    }
                }
                handle_turn_advance(io, state, table_id).await;
                return true;
            }
            false
        }
        Some(AutoAction::Call(pk_hex, street)) => {
            let call_result = {
                let mut gs = state.state.write().await;
                if let Some(table) = gs.tables.get_mut(&table_id) {
                    table.handle_call(&GamePkHex(pk_hex.clone()))
                } else {
                    None
                }
            };
            if let Some(res) = call_result {
                broadcast::broadcast_to_table(io, state, table_id, Some(&res.message)).await;
                // #17 auto 默认动作标记：服务器代打入日志（seq 服务器分配）
                let auto_receipt = {
                    let mut gs = state.state.write().await;
                    if let Some(table) = gs.tables.get_mut(&table_id) {
                        if let Some(seat) = table.find_player_by_pk(&GamePkHex(pk_hex.clone())).map(|x| x.id) {
                            let seq = table.accepted_seq_of(seat) + 1;
                            table.record_action_at(seat, seq, "call", 0, true, false, None, street);
                            Some(build_action_receipt_payload(table_id, &GamePkHex(pk_hex.clone()), seq, "call", 0, "autoAccepted", ""))
                        } else {
                            None
                        }
                    } else {
                        None
                    }
                };
                if let Some(p) = &auto_receipt {
                    if !p.is_null() {
                        super::broadcast::broadcast_action_receipt(io, state, table_id, p).await;
                    }
                }
                handle_turn_advance(io, state, table_id).await;
                return true;
            }
            false
        }
        None => false,
    }
}

pub(crate) async fn handle_turn_advance(io: &SocketIo, state: &Arc<SocketState>, table_id: u32) {
    let result = {
        let mut gs = state.state.write().await;
        if let Some(table) = gs.tables.get_mut(&table_id) {
            if table.reveal_token_state.is_active() {
                // 揭牌仪式进行中不推进 turn/phase。此时 betting_round 是上一街
                // 的陈旧轮（street 完成从不清掉），is_betting_round_complete 在
                // tick/兜底路径上会误判为 true 而二次 advance_to_next_phase——
                // 多发一张公共牌并跳街（2026-09-07 线上复现：hand 1788801359
                // 重复 check 触发二次推进，证明日志无法被镜像 VM 重放）。
                // 仪式的推进由 on_reveal_complete 链条独立驱动。
                tracing::debug!(
                    "[handle_turn_advance] table {} reveal ceremony active — skip",
                    table_id
                );
            } else if table.unfolded_players().len() <= 1 {
                table.end_without_showdown();
            } else if table.is_betting_round_complete() {
                // 单一状态重构：街道推进的唯一触发是 VM dispatch 内的
                // normalize（收注 + 推街）→ 视图同步（apply_betting_view /
                // refresh_from_vm 的相位联锁）→ advance_to_next_phase。
                // 此处的游戏层"轮次完成即推街"分支已删除——它与 VM 推进
                // 并存正是双重推街（2026-09-14 活锁）与多发公共牌
                // （2026-09-07）的根因。走到这里仍认为轮次完成 = 视图
                // 滞后于 VM，从 VM 重派生一次（含必要的相位联锁）。
                tracing::warn!(
                    "[handle_turn_advance] table {table_id} betting round looks complete — \
                     refreshing view from VM (street advance is VM-authoritative)"
                );
                table.refresh_from_vm();
                if table.reveal_token_state.is_active() {
                    // VM 已推街且联锁已执行发牌仪式。
                } else {
                    table.set_betting_started_at(now_ms());
                }
            } else {
                // turn 轮转由 VM 视图同步负责（refresh_from_vm /
                // apply_betting_view）；本地手动轮转分支已随 fail-closed
                // 删除（不可证明手不存在下注轮）。
                table.set_betting_started_at(now_ms());
            }
            Some(())
        } else { None }
    };
    if result.is_some() {
        broadcast::broadcast_to_table(io, state, table_id, None).await;
        broadcast_reveal_notice_if_active(io, state, table_id).await;
        // crypto_event: reveal phase started (if active)
        state.broadcast_crypto_event(
            table_id,
            broadcast::CryptoEventType::RevealToken,
            "".to_string(),
            None, true,
            Some("reveal phase started".to_string()),
            None,
        ).await;
    }
}

/// #17：构建回签收据 payload（operator 无密钥时退化为未签名通知）。
/// **同步、无锁**——必须在 process_action 的状态写锁释放后广播。
#[allow(clippy::too_many_arguments)]
fn build_action_receipt_payload(
    table_id: u32,
    player_pk_hex: &crate::pokergame::player::GamePkHex,
    seq: u64,
    action: &str,
    amount: u64,
    decision: &str,
    reason: &str,
) -> serde_json::Value {
use crate::pokergame::receipts;
    let Some((_, operator_pk)) = receipts::operator() else {
        return serde_json::Value::Null;
    };
    let receipt = receipts::ActionReceipt {
        table_id,
        player_pk: player_pk_hex.0.clone(),
        seq,
        action: action.to_string(),
        amount,
        decision: decision.to_string(),
        reason: reason.to_string(),
        operator_pk,
    };
    let Some((r_hex, s_hex)) = receipts::sign_receipt_with_operator(&receipt) else {
        return serde_json::Value::Null;
    };
    serde_json::json!({ "receipt": receipt, "rHex": r_hex, "sHex": s_hex })
}

pub(crate) async fn process_action(io: &SocketIo, state: &Arc<SocketState>, table_id: u32, req: ActionRequest) {
    // C2 防重放入口查重：带 seq 的动作若已被接受过，直接丢弃（覆盖
    // enforcement off 迁移窗口；enforcement on 时 seq 单调校验本已兜底）。
    if let Some(seq) = req.seq {
        if state.is_action_processed(table_id, &req.pk_hex.0, seq) {
            tracing::info!("[process_action] duplicate action dropped: table={table_id} pk={} seq={seq}", req.pk_hex.0);
            return;
        }
    }
    // #17：在状态写锁内只收集回执 payload，锁释放后统一广播
    //（此前在锁内 await 读锁 → 死锁，表现为下注面板点击无响应）。
    let mut pending_receipts: Vec<serde_json::Value> = Vec::new();
    // 入口轮次校验是否通过——check 失败兜底推进仅在此为 true 时生效，
    // 否则仪式/非本回合被拒的 check 也会推进 turn/phase（陈旧下注轮上
    // 会二次 advance，多发公共牌并跳街）。
    let mut gate_passed = false;
    let result = {
        let mut gs = state.state.write().await;
        if let Some(table) = gs.tables.get_mut(&table_id) {
            // F8 fix: validate that it's the requesting player's turn and
            // the game is in a betting phase before processing any action.
            let is_betting_phase = matches!(table.round_state(),
                RoundState::PreFlop | RoundState::Flop | RoundState::Turn | RoundState::River);
            // 揭牌仪式（翻前底牌/公共牌/摊牌）期间拒绝一切下注动作：该窗口内
            // betting_round 是上一街的陈旧轮、turn 仍指向上一个行动人，仅凭
            // 轮次校验会误放行——动作会带着陈旧轮语义改写底池并被记入证明日志，
            // 镜像 VM（严格轮转）无法重放 → 结算 build failed。
            let ceremony_active = table.reveal_token_state.is_active();
            let is_valid_turn = !ceremony_active && is_betting_phase && table.turn().map_or(false, |turn_id| {
                table.seats().get(&turn_id).map_or(false, |seat| {
                    seat.player.as_ref().map_or(false, |p| p.pk_hex == req.pk_hex)
                        && !seat.folded
                        && !seat.sitting_out
                        && seat.stack > 0
                })
            });

            if !is_valid_turn {
                tracing::warn!(
                    "[process_action] Rejected action {} from pk={}: not their turn or not betting phase (turn={:?}, state={:?})",
                    req.action, req.pk_hex, table.turn(), table.round_state()
                );
                pending_receipts.push(build_action_receipt_payload(table_id, &req.pk_hex, req.seq.unwrap_or(0), &req.action, req.amount.unwrap_or(0), "rejected", "not_turn_or_phase"));
                None
            } else {
                gate_passed = true;
                // 审计行的两个上下文必须在**施加动作之前**取：
                //  1. `street`——终局动作（fold 赢 / 全下跟注）会在 handle_* 内把
                //     状态机推到 Waiting，事后 `round_state()` 读到的街是错的
                //     （2026-10-09 线上实测：所有超时弃牌行都写成 "street":"Waiting"）；
                //  2. `past_auto_deadline`——与软闸门（`handle_auto_fold`）同源的
                //     截止时刻。到达该时刻后座位的落子权已经没了：客户端在自己的
                //     倒计时归零时补发的 fold/check 走的是这条入口，它必须记成
                //     `auto:true`（代打语义），否则审计流水里全是"玩家自己在
                //     30.0s 整点精确弃牌"的假象（实测 handSeq 2/4/6/8/10/12/15）。
                let street = table.round_state();
                let turn_anchor = table.betting_started_at();
                let past_auto_deadline = turn_anchor != 0
                    && now_ms()
                        >= turn_anchor.saturating_add(turn_timeout_ms(
                            table,
                            state.config.betting_timeout_secs,
                        ));
                // F9 fix: only clear sitting_out after turn validation passes.
                // (A valid turn implies the player is not sitting_out, but we
                // keep this for safety in case of race conditions.)
                if let Some(seat) = table.find_player_by_pk_mut(&req.pk_hex) {
                    seat.sitting_out = false;
                }
                // ===== #16/#17 抗审查：动作签名验证 + seq 单调 + 动作日志 =====
                // 签名域 = (table_id, seq, action, amount)；pk = 座位牌局公钥。
                let seat_id = table.find_player_by_pk(&req.pk_hex).map(|s| s.id);
                let amount_for_sig = req.amount.unwrap_or(0);
                let (sig_ok, seq_ok) = match (req.seq, req.sig.as_ref(), seat_id) {
                    (Some(seq), Some(sig), Some(seat)) => {
                        let sig_ok = table.verify_action_sig(
                            &req.pk_hex, seq, &req.action, amount_for_sig, sig,
                        );
                        let seq_ok = seq > table.accepted_seq_of(seat);
                        (sig_ok, seq_ok)
                    }
                    // 迁移期兼容：未签名动作（enforcement off 时放行）
                    _ => (true, true),
                };
                let enforcement = action_sig_required();
                let reject = (!sig_ok || !seq_ok) && enforcement;
                if reject {
                    let reason = if !sig_ok { "invalid_sig" } else { "seq_not_monotonic" };
                    tracing::warn!(
                        "[process_action] REJECT action {} seat {:?} seq {:?}: {reason} (enforcement on)",
                        req.action, seat_id, req.seq
                    );
                    if seat_id.is_some() {
                        pending_receipts.push(build_action_receipt_payload(table_id, &req.pk_hex, req.seq.unwrap_or(0), &req.action, amount_for_sig, "rejected", reason));
                    }
                    None
                } else {
                    if !sig_ok || !seq_ok {
                        // 区分性诊断：验签失败 vs seq 回退，附服务端视角的
                        // 域值（座位已接受 seq / 证明日志 hand_id）——客户端
                        // 签名域任一值不一致都会表现为 sig_ok=false
                        // （2026-09-08 hand 1788808419 seq 82 线上排查）。
                        tracing::warn!(
                            "[process_action] action {} seat {:?} seq {:?}: sig_ok={sig_ok} seq_ok={seq_ok} (server accepted_seq={}, proof_log_hand_id={:?}, table_id={}) — accepted unsigned (enforcement off)",
                            req.action,
                            seat_id,
                            req.seq,
                            seat_id.map(|s| table.accepted_seq_of(s)).unwrap_or(0),
                            table.hand_proof_log_start_hand_id(),
                            table_id
                        );
                    }
                    let action_result = match req.action.as_str() {
                        "fold" => table.handle_fold(&req.pk_hex),
                        "check" => table.handle_check(&req.pk_hex),
                        "call" => table.handle_call(&req.pk_hex),
                        "raise" => table.handle_raise(&req.pk_hex, req.amount.unwrap_or(0)),
                        "allin" => table.handle_allin(&req.pk_hex), // D2 fix
                        _ => None,
                    };
                    if action_result.is_some() {
                        if let Some(seat) = seat_id {
                            // seq 只前进不回退（未签名迁移动作保持 accepted 单调）
                            let seq = req.seq.unwrap_or(0).max(table.accepted_seq_of(seat));
                                                        // 留存签名本体（sig_ok 时）——递归证明 action-sig
                            // 批次与结算可审计性的数据源；验签失败不落签名。
                            let kept_sig = if sig_ok {
                                req.sig.clone()
                            } else {
                                None
                            };
                            table.record_action_at(
                                seat,
                                seq,
                                &req.action,
                                amount_for_sig,
                                // 真人按时落子 → auto:false；代打截止后才进来的
                                // 补发动作 → auto:true（与 handle_auto_fold 同语义）。
                                past_auto_deadline,
                                sig_ok,
                                kept_sig,
                                street,
                            );
                            // C2：接受点标记，入口查重据此拦截同 (table, pk, seq) 重放
                            state.mark_action_processed(table_id, &req.pk_hex.0, seq);
                            pending_receipts.push(build_action_receipt_payload(table_id, &req.pk_hex, seq, &req.action, amount_for_sig, "accepted", ""));
                        }
                    }
                    // 方案A：下注动作的 mirror 派发已移入 betting.rs 各 handle_*
                    // 的接受点（含超时自动行动路径），此处不再重复派发。
                    action_result
                }
            }
        } else { None }
    };
    // 状态锁已释放：统一广播回执
    for payload in pending_receipts.iter().filter(|p| !p.is_null()) {
        super::broadcast::broadcast_action_receipt(io, state, table_id, payload).await;
    }
    if let Some(res) = result {
        broadcast::broadcast_to_table(io, state, table_id, Some(&res.message)).await;
        handle_turn_advance(io, state, table_id).await;
    } else if gate_passed && req.action == "check" {
        // check 成功但无消息（handle_check 返回 None）：仍需推进 turn/round，
        // 否则两人互相 check 时 turn 永不轮转、30 秒下注超时废掉整手。
        handle_turn_advance(io, state, table_id).await;
    }
}

pub(crate) async fn clear_for_one_player(io: &SocketIo, state: Arc<SocketState>, table_id: u32) {
    {
        let mut gs = state.state.write().await;
        if let Some(table) = gs.tables.get_mut(&table_id) {
            table.clear_win_messages();
        }
    }

    let io_c = io.clone();
    let state_c = state;

    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(5)).await;

        {
            let mut gs = state_c.state.write().await;
            if let Some(table) = gs.tables.get_mut(&table_id) {
                table.clear_seat_hands();
                table.reset_board_and_pot();
            }
        }

        broadcast::broadcast_to_table(&io_c, &state_c, table_id, Some("Waiting for more players")).await;
    });
}

// ---------------------------------------------------------------------------
// 回合时钟单测：自动行动闸门必须跟着「换人」重启，而不是跟着「开街」
// ---------------------------------------------------------------------------

#[cfg(test)]
mod turn_clock_tests {
    use super::*;

    /// 与 config.betting_timeout_secs 默认值（30s）同源，即客户端拿到的
    /// bettingTimeoutMs。
    const TIMEOUT_MS: u64 = 30_000;
    const T0: u64 = 1_789_000_000_000;

    const SEAT_A: TurnActor = (7, 2, 3);
    const SEAT_B: TurnActor = (7, 2, 1);

    fn clock(actor: TurnActor, started_at_ms: u64) -> TurnClock {
        TurnClock { actor, started_at_ms }
    }

    fn gate_open(c: &TurnClock, now: u64) -> bool {
        auto_act_deadline_ms(c.started_at_ms, TIMEOUT_MS).is_some_and(|d| now >= d)
    }

    /// 换人时锚点是「刚刚写的」（每次被接受的动作都会重置锚点）→ 直接沿用，
    /// 服务端闸门与客户端倒计时逐 ms 同源。
    #[test]
    fn actor_change_with_fresh_anchor_adopts_server_anchor() {
        let acted_at = T0 + 5_000;
        let c = derive_turn_clock(acted_at + 400, Some(clock(SEAT_A, T0)), SEAT_B, acted_at);
        assert_eq!(c.started_at_ms, acted_at, "换人后锚点沿用刚写的回合起点");
        assert_eq!(
            auto_act_deadline_ms(c.started_at_ms, TIMEOUT_MS),
            Some(acted_at + TIMEOUT_MS),
            "截止 = 本回合起点 + bettingTimeoutMs（客户端倒计时同一个数）"
        );
    }

    /// 原缺陷主线：锚点停留在开街时刻（陈旧），上一位被代打/揭牌仪式拖时间后，
    /// 新行动者接手时闸门早已到期 → 真人只剩 ~0 秒。现在换人即重启时钟。
    #[test]
    fn actor_change_with_stale_street_anchor_restarts_the_clock() {
        let street_open = T0;
        let handoff = street_open + 40_000;
        let c = derive_turn_clock(handoff, Some(clock(SEAT_A, street_open)), SEAT_B, street_open);
        assert_eq!(c.started_at_ms, handoff, "陈旧锚点必须以本 tick 为新回合起点");
        assert!(
            !gate_open(&c, handoff),
            "新回合刚开始就代打 = 原来的 0 秒缺陷"
        );
        assert!(gate_open(&c, handoff + TIMEOUT_MS));
    }

    /// 同一行动者：沿用他自己的回合起点，不被无关的锚点重写往回拉。
    #[test]
    fn same_actor_keeps_its_own_turn_start() {
        let prev = clock(SEAT_A, T0);
        // 锚点更老（残留的开街锚点）→ 仍以本回合起点计
        let c = derive_turn_clock(T0 + 12_000, Some(prev), SEAT_A, T0 - 1_000);
        assert_eq!(c.started_at_ms, T0);
        assert!(
            !gate_open(&c, T0 + 5_000),
            "5 秒就代打是旧 AUTO_ACT_DELAY_MS 的行为，真人 30s 窗口必须保住"
        );
        assert!(gate_open(&c, T0 + TIMEOUT_MS), "满 30s 才允许代打");
    }

    /// 同一行动者但锚点被合法推后（同座位重新成为行动者）→ 取较晚者。
    #[test]
    fn same_actor_follows_forward_anchor() {
        let c = derive_turn_clock(
            T0 + 10_000,
            Some(clock(SEAT_A, T0)),
            SEAT_A,
            T0 + 9_000,
        );
        assert_eq!(c.started_at_ms, T0 + 9_000);
    }

    /// 新开一街（key 含街）即使座位号相同也是新回合。
    #[test]
    fn new_street_is_a_new_turn() {
        let flop_actor: TurnActor = (7, 3, 1);
        let betting_opened = T0 + 60_000;
        let c = derive_turn_clock(
            betting_opened + 300,
            Some(clock(SEAT_B, T0)),
            flop_actor,
            T0,
        );
        assert_eq!(c.started_at_ms, betting_opened + 300, "开街即重启回合时钟");
    }

    /// 新的一手（key 含 hand id）同样重启。
    #[test]
    fn new_hand_is_a_new_turn() {
        let next_hand: TurnActor = (8, 2, 3);
        let c = derive_turn_clock(T0 + 90_000, Some(clock(SEAT_A, T0)), next_hand, T0);
        assert_eq!(c.started_at_ms, T0 + 90_000);
    }

    /// 首次观测（进程刚起来 / 该桌还没记录）：无锚点则从当下起算。
    #[test]
    fn first_observation_without_anchor_starts_now() {
        let c = derive_turn_clock(T0, None, SEAT_A, 0);
        assert_eq!(c.started_at_ms, T0);
        assert!(!gate_open(&c, T0 + TIMEOUT_MS - 1));
        assert!(gate_open(&c, T0 + TIMEOUT_MS));
    }

    /// 下注轮还没打开（锚点 0）时闸门永不放行。
    #[test]
    fn no_anchor_no_deadline() {
        assert_eq!(auto_act_deadline_ms(0, TIMEOUT_MS), None);
    }

    /// 超时口径：桌台已注入的 betting_timeout_ms 优先（客户端就是拿它做倒计时），
    /// 未注入时退回 config 同值。
    #[test]
    fn timeout_prefers_the_client_visible_value() {
        let mut table = crate::pokergame::table::Table::new(
            1,
            "t".to_string(),
            10_000,
            5,
            String::new(),
        );
        assert_eq!(turn_timeout_ms(&table, 30), 30_000, "未注入时退回配置");
        table.turn_timeout_ms = 12_345;
        assert_eq!(turn_timeout_ms(&table, 30), 12_345, "下发口径优先");
    }

    /// 回合锚点写回：换人且锚点陈旧时，sync_turn_anchor 必须把纠正值写进
    /// summary.state.betting_started_at（客户端倒计时读的就是它）；同一行动者的
    /// 后续 tick 沿用起点不续期；换人重启；没有行动者时不动锚点。
    #[test]
    fn sync_turn_anchor_writes_corrected_anchor_to_summary() {
        let mut table = crate::pokergame::table::Table::new(
            981,
            "t".to_string(),
            10_000,
            5,
            String::new(),
        );
        table.current_hand_id = 42;
        table.set_turn(Some(3));
        // 陈旧的每街锚点（40s 前）：旧实现在真人接手的第一个 tick 就代打。
        table.set_betting_started_at(T0 - 40_000);

        assert_eq!(sync_turn_anchor(&mut table, 981, T0), Some((T0, true)));
        assert_eq!(
            table.betting_started_at(),
            T0,
            "纠正后的回合起点要写回下发字段"
        );

        // 同一行动者的后续 tick：沿用起点，不续期、不回退、不再纠正。
        assert_eq!(sync_turn_anchor(&mut table, 981, T0 + 5_000), Some((T0, false)));
        assert_eq!(table.betting_started_at(), T0);

        // 换人（3 → 1）：时钟重启并同步到下发字段。
        table.set_turn(Some(1));
        assert_eq!(
            sync_turn_anchor(&mut table, 981, T0 + 30_000),
            Some((T0 + 30_000, true))
        );
        assert_eq!(table.betting_started_at(), T0 + 30_000);

        clear_turn_clock(981);
        // 没有行动者（街间/仪式期）：闸门不动，锚点也不被改写。
        table.set_turn(None);
        assert_eq!(sync_turn_anchor(&mut table, 981, T0 + 60_000), None);
        assert_eq!(table.betting_started_at(), T0 + 30_000);
        clear_turn_clock(981);
    }
}
