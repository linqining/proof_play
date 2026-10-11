//! dev 联调机器人（`STARKNET_RPC_URL` 配置下的本地/测试网端到端验证用）。
//!
//! POST /api/dev/bot  body: {"wallet": "0x…", "depositTxHash": "0x…", "seatId": n}
//! 启动一个进程内机器人玩家：与真实前端完全相同的客户端证明生成代码
//! （poker_protocol::ClientPlayer）+ 相同的 state 层调用路径
//! （join_player_and_shuffle / submit_verified_shuffle_for_pk /
//!  submit_reveal_tokens_for_pk / process_action），从而把
//! 「真实 deposit 校验 → 牌局 → 镜像证明 → 结算上链」在运行时完整走通。

use serde_json::{json, Value};
use std::time::Duration;

use poker_protocol::z_poker::protocol::ClientPlayer;

use crate::auth;
use crate::models::User;
use crate::pokergame::player::{GamePkHex, Player, WalletAddress};
use crate::pokergame::game_state::{ElGamalCiphertextJson, MaskAndShuffleRoundJson, PkProofJson, ShuffleProofJson};
use crate::socket::SocketState;

use poker_protocol::crypto::ElGamalCiphertext;

use crate::pokergame::table::{JoinError, JoinResult};

/// dev bot 买入（筹码）。
///
/// 桌台 minBuyIn = `max(min_bet×20, 1000)`（pokergame/table/mod.rs:544），而
/// bot 过去只带 100 筹码（=1×BB）入座：一两手内被打空后，`is_broke` 手尾清理
/// （socket/game_loop.rs:570-596）把它们移出牌桌，按钮落在空座、剩下的 bot
/// 一直在 `round=Waiting` 空转——无人值守的冒烟跑必死。默认 2000
/// （2×minBuyIn = 20BB），可用 `TEXAS_DEV_BOT_BUY_IN` 覆盖。
const DEV_BOT_BUY_IN_DEFAULT: u64 = 2000;

fn bot_buy_in() -> u64 {
    std::env::var("TEXAS_DEV_BOT_BUY_IN")
        .ok()
        .and_then(|v| v.trim().parse::<u64>().ok())
        .filter(|v| *v > 0)
        .unwrap_or(DEV_BOT_BUY_IN_DEFAULT)
}

/// dev bot 常驻的桌号（本文件全部路径按单桌联调写死）。
const BOT_TABLE_ID: u32 = 1;

/// 「读牌组 → 出 join+shuffle 轮 → 提交入座」的整段串行临界区。
///
/// 并发两个 join 会读到同一份 `deck_encrypted`、对同一个聚合公钥各出一轮
/// remask；先提交者把牌组前移，后提交者的 remask proof 与其 `input_cards`
/// 不再匹配 → `InvalidRemaskProof`（pokergame/table/shuffle.rs:259-269）。
/// 整段在 [`SocketState::table_join_lock`] 内执行：多个 bot 同时注入时排队
/// 入座，而不是互撞（`join_player_and_shuffle` 自身不取锁，见其文档）。
async fn join_with_shuffle_round(
    state: &std::sync::Arc<SocketState>,
    player: &ClientPlayer,
    wallet: &str,
    user_id: &str,
    seat_id: u32,
    buy_in: u64,
) -> Result<(bool, JoinResult), JoinError> {
    let join_lock = state.table_join_lock(BOT_TABLE_ID).await;
    let _join_guard = join_lock.lock().await;

    // 读取当前 deck 并生成 join+shuffle 轮（真实客户端证明）
    let (deck_json, agg_pk) = {
        let gs = state.state.read().await;
        let table = gs
            .tables
            .get(&BOT_TABLE_ID)
            .ok_or_else(|| JoinError::Crypto("table missing".to_string()))?;
        let deck: Vec<ElGamalCiphertextJson> = table
            .deck_encrypted()
            .iter()
            .map(|ct| ElGamalCiphertextJson::from_ciphertext(ct))
            .collect();
        let agg = poker_protocol::crypto::EcPoint::from(
            table.mental_poker_game.key_manager.get_aggregated_pk(),
        );
        (deck, agg)
    };
    let deck_cts: Vec<ElGamalCiphertext> = deck_json
        .iter()
        .map(|c| c.to_ciphertext())
        .collect::<Result<Vec<_>, _>>()
        .map_err(JoinError::Crypto)?;
    let round = player
        .join_game_and_shuffle(&deck_cts, &agg_pk, crate::pokergame::random_user_permute())
        .expect("bot join shuffle");
    let mask_and_shuffle: MaskAndShuffleRoundJson = {
        let ms = &round.mask_and_shuffle_round;
        serde_json::from_value(json!({
            "mask_cards": ct_vec_json(&ms.mask_cards),
            "output_cards": ct_vec_json(&ms.output_cards),
            "remask_proof": {
                "per_card_commitments_hex": point_vec_json(&ms.remask_proof.per_card_commitments),
                "commitment_pk_hex": ec_hex(&ms.remask_proof.commitment_pk),
                "response_hex": sc_hex(&ms.remask_proof.response),
                "nonce_hex": sc_hex(&ms.remask_proof.nonce),
            },
            "shuffle_proof": shuffle_proof_json(&ms.proof),
        }))
        .map_err(|e| JoinError::Crypto(format!("round json: {e}")))?
    };
    let pk_proof_full: PkProofJson = serde_json::from_value(json!({
        "commitment_hex": ec_hex(&round.pk_ownership_proof.commitment),
        "response_hex": sc_hex(&round.pk_ownership_proof.response),
    }))
    .map_err(|e| JoinError::Crypto(format!("pk proof full: {e}")))?;

    let bot_player = Player {
        socket_id: format!("bot-{seat_id}"),
        id: user_id.to_string(),
        name: format!("bot-{seat_id}"),
        bankroll: 0,
        wallet_address: WalletAddress(wallet.to_string()),
    };

    state
        .join_player_and_shuffle(
            BOT_TABLE_ID,
            bot_player,
            player.pk.clone(),
            pk_proof_full,
            Some(mask_and_shuffle),
            seat_id,
            buy_in,
        )
        .await
}

/// 买入维护：让 bot 在无人值守的冒烟跑里一直有筹码、一直在座。
///
/// - 在座且 `stack == 0`（牌桌 Waiting）→ 就地补一个满额买入（与 WS `REBUY`
///   同一原语 `Table::rebuy_player`）并坐回（清 `sitting_out`，与 WS `SITTING_IN`
///   同源——`finish_showdown` 会把被打空的座位钉成 sitting_out，只补码不坐回
///   照样被手尾清理踢掉），抢在 `is_broke` 清理窗口（默认
///   `HAND_COMPLETE_WAIT_SECS=5s`）之前把座位保住；
/// - 已被清理出局（座位不存在）→ 重新走一次 join（同一把 sk/pk、按最新牌组
///   出轮），座位被占则退回随机空座。
///
/// 只在 `Waiting` 动手：下注期的座位筹码由 VM 视图派生（`refresh_from_vm`），
/// 此刻改 stack 会被下一 tick 覆盖，且结算见证取开局快照——中途改数会失步。
/// 买入是 dev 冒烟用的额度垫资，不补做链上存款校验（dev 端点本身已按
/// `debug_assertions || TEXAS_DEV_BOT_ENABLED=1` 门控）。
async fn maintain_buy_in(
    state: &std::sync::Arc<SocketState>,
    player: &ClientPlayer,
    wallet: &str,
    user_id: &str,
    seat_id: u32,
    last_reseat: &mut Option<std::time::Instant>,
) -> Result<(), String> {
    let waiting_seated = {
        let gs = state.state.read().await;
        let Some(table) = gs.tables.get(&BOT_TABLE_ID) else { return Ok(()) };
        if table.round_state() != crate::pokergame::table::RoundState::Waiting {
            return Ok(());
        }
        table
            .local_seats
            .values()
            .find(|s| {
                s.player
                    .as_ref()
                    .map_or(false, |p| p.wallet_address.0.eq_ignore_ascii_case(wallet))
            })
            .map(|s| (s.id, s.stack))
    };
    let buy_in = bot_buy_in();

    match waiting_seated {
        Some((_, stack)) if stack > 0 => {
            // 在座且有码：清掉节流锚点，下次真被打空时立即可试重入座。
            *last_reseat = None;
            Ok(())
        }
        Some((sid, _)) => {
            {
                let mut gs = state.state.write().await;
                if let Some(table) = gs.tables.get_mut(&BOT_TABLE_ID) {
                    table.rebuy_player(sid, buy_in);
                    // `finish_showdown` 会把被打空的座位钉成 `sitting_out`
                    // （lifecycle.rs:13-19），手尾清理按 `is_sitting_out` 也会把
                    // 它移出牌桌、`active_players()` 还会把它过滤掉——补码的同时
                    // 必须坐回来（与 WS `SITTING_IN` 同一原语），否则补了码照样被踢。
                    if let Some(seat) = table.local_seats.get_mut(&sid) {
                        seat.sitting_out = false;
                    }
                }
            }
            println!("[bot {seat_id}] broke at seat {sid} → re-bought {buy_in} chips");
            *last_reseat = None;
            if let Some(io) = crate::socket::get_socket_io() {
                crate::socket::broadcast::broadcast_to_table(&io, state, BOT_TABLE_ID, None).await;
            }
            Ok(())
        }
        None => {
            // 已被 is_broke 清理出局：重新入座（满额买入）。节流——重新入座要
            // 出一整轮 52 张的 remask+shuffle 证明，桌满/座位被占时不能每 700ms
            // 重跑一次（驱动循环本身是 700ms 一跳）。
            const RESEAT_THROTTLE: Duration = Duration::from_secs(5);
            if let Some(at) = *last_reseat {
                if at.elapsed() < RESEAT_THROTTLE {
                    return Ok(());
                }
            }
            *last_reseat = Some(std::time::Instant::now());
            let res = join_with_shuffle_round(state, player, wallet, user_id, seat_id, buy_in).await;
            let res = match res {
                Err(JoinError::SeatAlreadyOccupied) => {
                    // 原座位已被别人占了 → 退回随机空座。
                    join_with_shuffle_round(state, player, wallet, user_id, 0, buy_in).await
                }
                other => other,
            };
            match res {
                Ok(_) => {
                    println!("[bot {seat_id}] evicted (broke) → re-seated with {buy_in} chips");
                    // 兜底拉起 game loop（start_game_loop 内部按 registry 去重）：
                    // 整桌被打空后循环可能已因人数不足停摆。
                    if let Some(io) = crate::socket::get_socket_io() {
                        state.start_game_loop(io, std::sync::Arc::clone(state), BOT_TABLE_ID).await;
                    }
                }
                // 极窄竞态：查座位与提交之间该 pk 又被登记上（例如重复注入的
                // 另一个 bot 任务）——已在座即视为维护完成。
                Err(JoinError::PlayerAlreadyInGame) => {}
                Err(e) => return Err(format!("reseat join: {e}")),
            }
            Ok(())
        }
    }
}

// ---- JSON 序列化辅助（与 client-wasm 逐字节一致的线格式）----

fn ec_hex(p: &poker_protocol::crypto::EcPoint) -> String {
    poker_protocol::z_poker::convert::ecpoint_to_hex(p)
}
fn sc_hex(s: &poker_protocol::crypto::Scalar) -> String {
    poker_protocol::z_poker::convert::scalar_to_hex(s)
}
fn ct_json(ct: &ElGamalCiphertext) -> Value {
    json!({"c1_hex": ec_hex(&ct.c1), "c2_hex": ec_hex(&ct.c2)})
}
fn ct_vec_json(cts: &[ElGamalCiphertext]) -> Value {
    Value::Array(cts.iter().map(ct_json).collect())
}
fn scalar_vec_json(vs: &[poker_protocol::crypto::Scalar]) -> Value {
    Value::Array(vs.iter().map(|v| Value::String(sc_hex(v))).collect())
}
fn point_vec_json(vs: &[poker_protocol::crypto::EcPoint]) -> Value {
    Value::Array(vs.iter().map(|v| Value::String(ec_hex(v))).collect())
}

/// 把 typed 洗牌证明转成与前端 wasm 输出一致的 JSON 线格式。
fn shuffle_proof_json(proof: &poker_protocol::zk_shuffle::ShuffleProof) -> Value {
    use poker_protocol::zk_shuffle::versioned::VersionedShuffleProof;
    match proof {
        VersionedShuffleProof::BayerGrothV2(p) => {
            let m = &p.multi_exponentiation;
            let pr = &p.product;
            json!({
                "version": 2,
                "proof": {
                    "c_permutation_hex": ec_hex(&p.c_permutation),
                    "c_permuted_powers_hex": ec_hex(&p.c_permuted_powers),
                    "multi_exponentiation": {
                        "c_alpha_hex": ec_hex(&m.c_alpha),
                        "c_beta_hex": ec_hex(&m.c_beta),
                        "ciphertext_0": ct_json(&m.ciphertext_0),
                        "ciphertext_1": ct_json(&m.ciphertext_1),
                        "alpha_response_hex": scalar_vec_json(&m.alpha_response),
                        "commitment_response_hex": sc_hex(&m.commitment_response),
                        "beta_hex": sc_hex(&m.beta),
                        "beta_blinding_response_hex": sc_hex(&m.beta_blinding_response),
                        "rerandomization_response_hex": sc_hex(&m.rerandomization_response),
                    },
                    "product": {
                        "c_d_hex": ec_hex(&pr.c_d),
                        "c_delta_hex": ec_hex(&pr.c_delta),
                        "c_capital_delta_hex": ec_hex(&pr.c_capital_delta),
                        "a_response_hex": scalar_vec_json(&pr.a_response),
                        "b_response_hex": scalar_vec_json(&pr.b_response),
                        "r_response_hex": sc_hex(&pr.r_response),
                        "s_response_hex": sc_hex(&pr.s_response),
                    },
                }
            })
        }
        VersionedShuffleProof::LegacyV1(_) => Value::Null,
    }
}

fn parse_proof_json(v: &Value) -> Result<ShuffleProofJson, String> {
    serde_json::from_value(v.clone()).map_err(|e| format!("shuffle proof json: {e}"))
}

// ---- bot 任务 ----

pub async fn start_bot(
    state: std::sync::Arc<SocketState>,
    wallet: String,
    deposit_tx: String,
    seat_id: u32,
) -> Result<(), String> {
    // 与 `/api/dev/bot` 路由同一道闸（main.rs:179）：release 构建且未显式
    // `TEXAS_DEV_BOT_ENABLED=1` 时拒绝运行——垫资买入/re-buy 只在 dev 语义里成立。
    if !(cfg!(debug_assertions)
        || std::env::var("TEXAS_DEV_BOT_ENABLED").as_deref() == Ok("1"))
    {
        return Err("dev bot disabled (release build without TEXAS_DEV_BOT_ENABLED=1)".to_string());
    }
    eprintln!("[bot] task started, wallet={wallet}");
    let user_id = format!("wallet:{wallet}");
    if state.db.find_user_by_id(&user_id).await.is_none() {
        state.db.save_user(&User {
            id: user_id.clone(),
            name: format!("bot-{wallet}"),
            address: wallet.clone(),
            created: chrono::Utc::now().to_rfc3339(),
            locked_chips: 0,
        }).await.map_err(|e| e)?;
    }

    eprintln!("[bot] verifying deposit on-chain…");
    // 真实链上买入校验（fetch 回执 + vault chip_balance）——校验额度与实际
    // 计入座位的买入同源（dev 无 RPC 时 verify_deposit 自动放行）。
    let buy_in = bot_buy_in();
    crate::starknet::chips::verify_deposit(&deposit_tx, &wallet, buy_in as i64)
        .await
        .map_err(|e| format!("deposit verify: {e}"))?;

    eprintln!("[bot] deposit verified OK");
    let _token = auth::create_token(&user_id, &state.config.jwt_secret, state.config.jwt_token_expires_in)
        .map_err(|e| format!("token: {e}"))?;

    eprintln!("[bot] deposit verified OK");
    let player = ClientPlayer::new();

    // 预缓冲 join（真实 pk 所有权证明），下一手 record_hand_start 消费；
    // bot 进程内路径未声明会话钥（未走 vault 登记）——None = 未登记。
    let pk_proof_obj = player.generate_pk_proof();
    let proof_bytes = crate::relayer::proof_bytes::serialize_pk_ownership_proof(&pk_proof_obj);
    let pk_hex = poker_protocol::z_poker::convert::ecpoint_to_hex(&player.pk);
    // 写入守卫（2026-09-20 联调风暴根因）：钱包已有**不同 pk** 在座时不预写
    // join 缓冲——在座 pk 的缓冲项是其下一手计划的唯一证明来源，重注入
    // 任务在「旧玩家仍占座」时覆盖缓冲，会让 计划↔座位/注册表/揭示
    // assignment 三方分叉（VM "reveal from unknown pk" / 失配踢座活锁）。
    // 座位空闲（或就是本 pk）才允许预写；等真正在座后下一手自然对齐。
    let seated_pk_conflict = {
        let gs = state.state.read().await;
        let seated_pk = gs.tables.get(&1)
            .and_then(|t| {
                t.seats().values()
                    .find(|s| s.player.as_ref().map_or(false, |p| p.wallet_address.0 == wallet))
                    .and_then(|s| s.player.as_ref().map(|p| p.pk_hex.0.clone()))
            });
        seated_pk.map(|seated| seated != pk_hex).unwrap_or(false)
    };
    if !seated_pk_conflict {
        crate::starknet::prove_log::record_join(1, &wallet, &pk_hex, proof_bytes, None);
    } else {
        eprintln!("[bot {seat_id}] skip join-buffer prewrite: wallet seated with a different pk (reinject race)");
    }

    // 真实链上买入交易已发生（verify_deposit 通过）；
    // SIT_DOWN_V2 路径的入座（与 WS handler 相同的 state 方法）。
    let _pk_proof_json: PkProofJson = {
        let proof = player.generate_pk_proof();
        serde_json::from_value(json!({
            "commitment_hex": ec_hex(&proof.commitment),
            "response_hex": sc_hex(&proof.response),
        })).map_err(|e| format!("pk proof json: {e}"))?
    };

    eprintln!("[bot] payload built, joining…");
    // 读牌组 → 出 join 轮 → 提交，整段在逐桌入座锁内（见 join_with_shuffle_round）。
    let join_res = join_with_shuffle_round(
        &state, &player, &wallet, &user_id, seat_id, buy_in,
    )
    .await;

    // 无论新入座还是已在座，都确保 game_loop 运行（推动洗牌/揭牌/下注/结算）
    let io_missing = crate::socket::get_socket_io().is_none();
    eprintln!("[bot] socket_io present = {}", !io_missing);
    if let Some(io) = crate::socket::get_socket_io() {
        state.start_game_loop(io, std::sync::Arc::clone(&state), BOT_TABLE_ID).await;
        eprintln!("[bot] start_game_loop called");
    }
    // 已在座（PlayerAlreadyInGame）时重新挂载驱动循环而非退出——
    // 否则 bot 重启后 game loop 不再被拉起，牌桌永久停摆。
    let joined = match join_res {
        Ok(j) => Some(j),
        Err(JoinError::PlayerAlreadyInGame) => {
            println!("[bot {seat_id}] already in game — reattaching drive loop");
            // 不回滚 join 缓冲：本任务的 pk 已预写，旧玩家被移除后重注入
            // 会覆盖为更新的 pk；失配由 record_hand_start 的对齐守卫踢座
            // 收敛（回滚会把缓冲整条删掉，留下「有玩家无证明」的死座）。
            None
        }
        Err(e) => return Err(format!("join: {e}")),
    };
    let _ = joined;
    println!("[bot {seat_id}] buy-in {buy_in} chips, on table with deposit tx {deposit_tx}");

    // 启动 game_loop（与 WS SIT_DOWN_V2 handler 相同；推进洗牌/reveal/下注/结算）
    if let Some(io) = crate::socket::get_socket_io() {
        state.start_game_loop(io, std::sync::Arc::clone(&state), BOT_TABLE_ID).await;
    }
    eprintln!("[bot] joined, entering drive loop…");

    // 驱动循环：轮到 bot 时生成真实证明并提交
    let started = std::time::Instant::now();
    let mut step = 0usize;
    // 循环时长：默认 600s；BOT_LOOP_SECS 可覆盖——0 = 无限循环（联调
    // 常驻，联调环境 texas/.env 默认 0），避免 bot 过期导致桌面凑不齐
    // 人数、新用户买入后永远不开局。
    let loop_secs: u64 = std::env::var("BOT_LOOP_SECS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(600);
    let unlimited = loop_secs == 0;
    // 重入座节流锚点（maintain_buy_in 内部使用）。
    let mut last_reseat: Option<std::time::Instant> = None;
    while unlimited || started.elapsed().as_secs() < loop_secs {
        tokio::time::sleep(Duration::from_millis(700)).await;

        // 买入维护（Waiting 期）：被打空就地补买 + 坐回 / 被 is_broke 清理后
        // 自动重新入座——没有这一步，无人值守的冒烟跑会在 1-2 手内把整桌清空。
        if let Err(e) =
            maintain_buy_in(&state, &player, &wallet, &user_id, seat_id, &mut last_reseat).await
        {
            println!("[bot {seat_id}] buy-in maintenance failed: {e}");
        }

        // ---- 方案A：mirror 由游戏层接受点单点驱动，bot 不再平行直驱。----
        // bot 通过下方 WS 流程正常打牌（洗牌/reveal/下注），游戏层把这些
        // 已验证事件同步派发给 poker_l1 VM；ShowdownDisplay 推进与结算
        // 重试由 game_loop tick 负责。


        step += 1;
        eprintln!("[bot] step {step}");
        let gs = state.state.read().await;
        let Some(table) = gs.tables.get(&1) else { continue };

        // 洗牌轮到自己
        let shuffle_active = table.shuffle_state.is_active();
        if step % 3 == 0 {
            eprintln!("[bot] step {step}: shuffle_active={shuffle_active} phase={:?} current={:?} round={:?} reveal_active={} turn={:?}",
                table.shuffle_state.phase,
                table.shuffle_state.current_player_pk,
                table.round_state(),
                table.reveal_token_state.is_active(),
                table.turn());
        }
        if shuffle_active {
            let shuffle_state = &table.shuffle_state;
            let mine = shuffle_state.current_player_pk.as_ref() == Some(&GamePkHex(pk_hex.clone()))
                && !shuffle_state.completed_players.contains(&GamePkHex(pk_hex.clone()));
            if mine {
                // 在 drop(gs) 前捕获（table 借用 gs）
                // 2026-09-03：开局洗牌统一纯 shuffle —— 已注册玩家的层由每手
                // 基线 (G, m+agg) 预置包含，remask（join 轮）是重复加层 →
                // 牌组公钥超出 Σsk → 物化污染（双真人线上复现）。
                // join 轮仅保留给入座场景（join_player_and_shuffle）。
                let needs_join_layer = false;
                drop(gs);
                let deck: Vec<ElGamalCiphertextJson> = {
                    let gs = state.state.read().await;
                    gs.tables.get(&1).map(|t| {
                        t.deck_encrypted().iter()
                            .map(|ct| ElGamalCiphertextJson::from_ciphertext(ct))
                            .collect()
                    }).unwrap_or_default()
                };
                let deck_cts: Vec<ElGamalCiphertext> = deck.iter()
                    .map(|c| c.to_ciphertext()).collect::<Result<_, _>>()?;
                let agg = {
                    let gs = state.state.read().await;
                    gs.tables.get(&1)
                        .map(|t| poker_protocol::crypto::EcPoint::from(t.mental_poker_game.key_manager.get_aggregated_pk()))
                };
                let Some(agg) = agg else { continue };
                // 与 SHUFFLE_NOTICE 的 needs_join_layer 语义保持一致：
                // 非 Reconstruct 阶段且未贡献过层的玩家必须走 join 语义
                // （remask 自身层 + shuffle），纯 re_encrypt 会让牌组份额失衡。
                let submit = if needs_join_layer {
                    let own_pk = player.pk;
                    let curr_share_pk = agg - own_pk;
                    let join_round = player
                        .join_game_and_shuffle(
                            &deck_cts,
                            &curr_share_pk,
                            crate::pokergame::random_user_permute(),
                        )
                        .expect("bot join shuffle");
                    let ms = &join_round.mask_and_shuffle_round;
                    let remask_json = serde_json::json!({
                        "per_card_commitments_hex": ms.remask_proof.per_card_commitments.iter()
                            .map(poker_protocol::z_poker::convert::ecpoint_to_hex)
                            .collect::<Vec<_>>(),
                        "commitment_pk_hex": poker_protocol::z_poker::convert::ecpoint_to_hex(&ms.remask_proof.commitment_pk),
                        "response_hex": poker_protocol::z_poker::convert::scalar_to_hex(&ms.remask_proof.response),
                        "nonce_hex": poker_protocol::z_poker::convert::scalar_to_hex(&ms.remask_proof.nonce),
                    });
                    let out_json: Vec<ElGamalCiphertextJson> = ms.output_cards.iter()
                        .map(|ct| ElGamalCiphertextJson::from_ciphertext(ct)).collect();
                    let proof_value = shuffle_proof_json(&ms.proof);
                    state
                        .submit_verified_shuffle_for_pk(1, &GamePkHex(pk_hex.clone()), Player {
                            socket_id: format!("bot-{seat_id}-r"),
                            id: user_id.clone(),
                            name: format!("bot-{seat_id}"),
                            bankroll: 0,
                            wallet_address: WalletAddress(wallet.clone()),
                        }, out_json, Some(parse_proof_json(&proof_value)?), Some(MaskAndShuffleRoundJson {
                            mask_cards: ms.mask_cards.iter()
                                .map(|ct| ElGamalCiphertextJson::from_ciphertext(ct)).collect(),
                            output_cards: ms.output_cards.iter()
                                .map(|ct| ElGamalCiphertextJson::from_ciphertext(ct)).collect(),
                            remask_proof: serde_json::from_value(remask_json).map_err(|e| e.to_string())?,
                            shuffle_proof: parse_proof_json(&proof_value)?,
                        }))
                        .await
                } else {
                    let round = player
                        .shuffle(&deck_cts, &agg, crate::pokergame::random_user_permute())
                        .expect("bot shuffle");
                    let out_json: Vec<ElGamalCiphertextJson> = round.output_cards.iter()
                        .map(|ct| ElGamalCiphertextJson::from_ciphertext(ct)).collect();
                    let proof_value = shuffle_proof_json(&round.proof);
                    state
                        .submit_verified_shuffle_for_pk(1, &GamePkHex(pk_hex.clone()), Player {
                            socket_id: format!("bot-{seat_id}-r"),
                            id: user_id.clone(),
                            name: format!("bot-{seat_id}"),
                            bankroll: 0,
                            wallet_address: WalletAddress(wallet.clone()),
                        }, out_json, Some(parse_proof_json(&proof_value)?), None)
                        .await
                };
                if let Err(e) = submit {
                    println!("[bot {seat_id}] shuffle submit failed: {e}");
                } else {
                    println!("[bot {seat_id}] shuffle submitted");
                    // Bot 走状态层直提，绕过了 socket SHUFFLE_SUBMIT 处理器里的
                    // send_shuffle_notice——必须在此补发，否则下一个洗牌者若是
                    // 真人 socket 客户端（如浏览器玩家）永远收不到 SHUFFLE_NOTICE，
                    // 45s 超时被踢（纯 bot 桌无感知，混桌必现）。
                    state.send_shuffle_notice(1).await;
                }
                continue;
            }
            continue;
        }
        drop(gs);

        // reveal 阶段：仅在「pending 包含我 && completed 未包含我」时提交一次。
        // 已提交过（completed 含我）则等待服务器推进到下注，不再重复提交。
        if let Some(tokens) = pending_reveal_tokens(&state, &pk_hex, &player).await? {
            let already_done = {
                let gs = state.state.read().await;
                gs.tables.get(&1)
                    .and_then(|t| t.reveal_token_state.completed_players
                        .iter().find(|p| p.0 == pk_hex))
                    .is_some()
            };
            if already_done {
                eprintln!("[bot {seat_id}] reveal already completed for me; waiting for betting");
                tokio::time::sleep(Duration::from_millis(700)).await;
                continue;
            }
            if let Err(e) = state.submit_reveal_tokens_for_pk(1, &GamePkHex(pk_hex.clone()), tokens.clone()).await {
                println!("[bot {seat_id}] reveal submit failed: {e}");
                continue;
            }
            println!("[bot {seat_id}] reveal tokens submitted ({})", tokens.len());
            // 与 WS handler 相同：token 提交成功后标记该玩家 reveal 完成
            if let Err(e) = state.mark_reveal_complete_for_pk(1, &GamePkHex(pk_hex.clone())).await {
                println!("[bot {seat_id}] mark reveal complete failed: {e}");
            }
            continue;
        }

        // 下注轮到自己
        // 下注轮到自己：面对未跟平的下注（盲注差）call，否则 check
        let seat_id_num = seat_id as u32;
        let (mut do_call, mut do_check) = (false, false);
        {
            let gs = state.state.read().await;
            if let Some(table) = gs.tables.get(&1) {
                let betting = matches!(table.round_state(),
                    crate::pokergame::table::RoundState::PreFlop
                    | crate::pokergame::table::RoundState::Flop
                    | crate::pokergame::table::RoundState::Turn
                    | crate::pokergame::table::RoundState::River);
                let my_turn = table.turn().and_then(|tid| table.seats().get(&tid).map(|s| s.player.as_ref().map(|p| p.pk_hex.0 == pk_hex).unwrap_or(false))).unwrap_or(false);
                if betting && my_turn {
                    // 两人桌：取另一在座玩家的 bet
                    let other_bet = table.local_seats.iter()
                        .filter(|(sid, s)| **sid != seat_id_num && s.player.is_some() && !s.folded)
                        .map(|(_, s)| s.bet)
                        .max()
                        .unwrap_or(0);
                    let my_bet = table.local_seats.get(&seat_id_num).map(|s| s.bet).unwrap_or(0);
                    if other_bet > my_bet { do_call = true; } else { do_check = true; }
                }
            }
        }
        if do_call {
            if let Some(io) = crate::socket::get_socket_io() {
                let req = crate::pokergame::table::ActionRequest { pk_hex: GamePkHex(pk_hex.clone()), action: "call".into(), amount: None, seq: None, sig: None };
                crate::socket::game_loop::process_action(&io, &state, 1, req).await;
                println!("[bot {seat_id}] call sent");
            }
        } else if do_check {
            if let Some(io) = crate::socket::get_socket_io() {
                let req = crate::pokergame::table::ActionRequest { pk_hex: GamePkHex(pk_hex.clone()), action: "check".into(), amount: None, seq: None, sig: None };
                crate::socket::game_loop::process_action(&io, &state, 1, req).await;
                println!("[bot {seat_id}] check sent");
            }
        }
    }

    // ---- 循环退出 = bot 到期（BOT_LOOP_SECS>0）或出错：必须**干净离桌** ----
    // 2026-10-09 实测事故：03:32 注入的 3 个 bot 在 600s 默认时长到期后直接
    // return，座位仍留在桌上、洗牌队列还在等一个已经不存在的 pk。手尾清理把
    // 这些"人"移走后桌上只剩 1 家，牌桌永久停在 Waiting（最后一条 TICK 是
    // 03:45，之后再没发过一手）。也就是说「跑通」其实只维持了 10 分钟。
    // 这里复用 LEAVE_TABLE 的同一套原语：`leave_talbe_and_clear_shuffle` 既移人
    // 也清洗牌轮（避免 ghost pk 卡住下一手），再按 buyin 释放买入锁。
    // 注意：函数体内的 `?` 早退路径仍会跳过本段（错误传播直接出函数），
    // 那种情况交由 game_loop 的手尾清理兜底，不做 RAII guard 以免扩大改动面。
    {
        let ctx = {
            let gs = state.state.read().await;
            gs.tables.get(&BOT_TABLE_ID).and_then(|t| {
                t.find_player_by_pk(&GamePkHex(pk_hex.clone())).map(|seat| {
                    let w = seat
                        .player
                        .as_ref()
                        .map(|p| p.wallet_address.0.clone())
                        .unwrap_or_else(|| wallet.clone());
                    (w, seat.buyin as i64, seat.stack as i64)
                })
            })
        };
        if let Some((w, buyin, stack)) = ctx {
            {
                let mut guard = state.state.write().await;
                if let Some(table) = guard.tables.get_mut(&BOT_TABLE_ID) {
                    table.leave_talbe_and_clear_shuffle(&GamePkHex(pk_hex.clone()));
                }
            }
            state
                .release_leave_locks(
                    BOT_TABLE_ID,
                    &w,
                    Some(&format!("bot-{seat_id}")),
                    buyin,
                    stack,
                )
                .await;
            println!(
                "[bot {seat_id}] loop ended → left table cleanly (buyin={buyin}, stack={stack})"
            );
            if let Some(io) = crate::socket::get_socket_io() {
                let tables_info = state.get_current_tables().await;
                let players_info = state.get_current_players().await;
                let _ = io.emit(crate::pokergame::actions::TABLES_UPDATED, &tables_info).await;
                let _ = io.emit(crate::pokergame::actions::PLAYERS_UPDATED, &players_info).await;
            }
        }
    }

    Ok(())
}

/// reveal 轮到自己时生成真实 tokens（从服务器 reveal 状态取本玩家待提交的加密牌）。
async fn pending_reveal_tokens(
    state: &std::sync::Arc<SocketState>,
    pk_hex: &str,
    player: &ClientPlayer,
) -> Result<Option<Vec<poker_protocol::z_poker::protocol::RevealToken>>, String> {
    let gs = state.state.read().await;
    let Some(table) = gs.tables.get(&1) else { return Ok(None) };
        let reveal_state = &table.reveal_token_state;
    let mut hand_cts = Vec::new();
    // 服务器 reveal 状态：player_assignments 键为 pk_hex
    eprintln!("[bot-reveal] probe: active={} phase={:?} assignments={} round={:?} looking for {}",
        reveal_state.is_active(),
        reveal_state.phase,
        reveal_state.player_assignments.len(),
        table.round_state(),
        pk_hex);
    if let Some(assignment) = reveal_state.player_assignments.get(&GamePkHex(pk_hex.to_string())) {
        eprintln!("[bot-reveal] hand_card={} community_card={}",
            assignment.hand_card.len(), assignment.community_card.len());
        hand_cts.extend(assignment.hand_card.iter().cloned());
        hand_cts.extend(assignment.community_card.iter().cloned());
    }
    // 注意：只提交 assignment.hand_card（=其它玩家的卡）的 token——
    // 实测把自己 hand_encrypted 的卡混入会导致服务器整批拒绝
    // ("Invalid token in hand_reveal phase")。
    if hand_cts.is_empty() {
        return Ok(None);
    }
    Ok(Some(player.batch_generate_reveal_token(&hand_cts)))
}

#[cfg(test)]
mod buy_in_tests {
    use super::*;

    /// 默认 dev bot 买入必须「够打」：低于桌台 minBuyIn 的座位会在 1-2 手内
    /// 被 `is_broke` 手尾清理清空（旧值 100 = 1×BB，正是冒烟跑整桌消失的根因），
    /// 同时也不得超过买入上限（否则 SIT_DOWN 语义下这个数根本进不来）。
    #[test]
    fn dev_bot_default_buy_in_within_table_buy_in_range() {
        let table = crate::pokergame::table::Table::new(
            BOT_TABLE_ID,
            "bot".to_string(),
            10000,
            9,
            String::new(),
        );
        assert_eq!(table.min_buy_in(), 1000);
        assert!(
            DEV_BOT_BUY_IN_DEFAULT >= table.min_buy_in(),
            "垫资必须 ≥ minBuyIn，否则第一手打完就被踢空"
        );
        assert!(DEV_BOT_BUY_IN_DEFAULT <= table.max_buy_in());
        assert_eq!(DEV_BOT_BUY_IN_DEFAULT / table.blind_amounts().1, 20, "20BB");
    }
}

