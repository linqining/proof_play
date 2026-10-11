use std::sync::Arc;

use super::*;
pub(crate) use crate::pokergame::table::events::CryptoEventType;

/// 广播一桌快照。`message` 是服务端散文（日志与旧客户端兜底），
/// 桌况文案（谁进桌/离桌/暂离）请改走 [`broadcast_to_table_with_event`] 的
/// 结构化事件，别指望客户端翻译这句话。
pub(crate) async fn broadcast_to_table(io: &SocketIo, state: &Arc<SocketState>, table_id: u32, message: Option<&str>) {
    broadcast_to_table_with_event(io, state, table_id, message, None).await
}

/// 同 `broadcast_to_table`，额外携带一条结构化桌况事件（`tableEvent`）。
///
/// 围观者过去拿的是 `action_event: None`——他们只能看到服务端英文散文，
/// 同一个事实对玩家和围观者给出两种语言。现在两者都收到同一份结构化事件，
/// 语言由客户端决定。
pub(crate) async fn broadcast_to_table_with_event(
    io: &SocketIo,
    state: &Arc<SocketState>,
    table_id: u32,
    message: Option<&str>,
    table_event: Option<serde_json::Value>,
) {
    let (table_views, spectator_sids, spectator_view, action_event) = {
        let gs = state.state.read().await;
        let Some(table) = gs.tables.get(&table_id) else { return };
        let base_client_table = table.to_client();
        // 最新一条被接受的动作（含服务器代打 auto）→ 结构化事件。
        // 名字从**已隐藏对手手牌**的客户端视图里取，避免在这里另开一条数据源。
        let action_event = table.action_log.last().map(|e| {
            let player_name = base_client_table
                .seats
                .get(&e.seat)
                .and_then(|s| s.player.as_ref())
                .map(|p| p.name.clone());
            serde_json::json!({
                "seat": e.seat,
                "seq": e.seq,
                "action": e.action,
                "amount": e.amount,
                "auto": e.auto,
                "playerName": player_name,
            })
        });
        let table_views = table.players().iter()
            .flat_map(|(_game_pk, wallet_addr)| {
                // 同一钱包可能残留多条 players 条目（旧会话 socket 未清理），
                // 只 find 一个会把广播发到僵尸 socket 上造成客户端丢事件；
                // 对该钱包的所有活跃 socket 各发一份（视图按钱包定制一致）。
                let view = hide_opponent_cards(&base_client_table, wallet_addr);
                gs.players.values()
                    .filter(|p| p.wallet_address.0.eq_ignore_ascii_case(&wallet_addr.0))
                    .map(move |p| (p.socket_id.clone(), view.clone()))
            })
            .collect::<Vec<_>>();
        // 围观者补发：JOIN_TABLE 不注册 players()（add_player 已注释，买入时才注册），
        // 若只按 players() 定向发送，进桌未买入的 socket 收不到任何 TABLE_UPDATED，
        // 界面会停在进桌快照上（A 买入对 B 不可见，直到 B 自己买入）。
        // 从房间成员中剔除已注册 socket，剩余围观者按全隐藏手牌视图补发
        // （空钱包与任何座位都不匹配，hide_opponent_cards 即全隐藏）。
        let player_sids: std::collections::HashSet<String> =
            table_views.iter().map(|(sid, _)| sid.clone()).collect();
        let spectator_view = hide_opponent_cards(&base_client_table, &WalletAddress::new(String::new()));
        let spectator_sids = io.within(table_room_name(table_id))
            .sockets()
            .into_iter()
            .map(|s| s.id.to_string())
            .filter(|sid| !player_sids.contains(sid))
            .collect::<Vec<_>>();
        (table_views, spectator_sids, spectator_view, action_event)
    };

    for (sid_str, table_view) in table_views {
        let payload = TableUpdatePayload {
            table: table_view,
            message: message.map(|s| s.to_string()),
            from: None,
            readable_cards: None,
            deck_plaintext: None,
            action_event: action_event.clone(),
            table_event: table_event.clone(),
        };
        if let Ok(sid) = sid_str.parse::<socketioxide::socket::Sid>() {
            if let Some(socket) = io.get_socket(sid) {
                tracing::info!("broadcast_to_table: socket {} found", sid_str);
                if let Err(e) = socket.emit(actions::TABLE_UPDATED, &payload) {
                    tracing::warn!("broadcast_to_table emit failed for {}: {:?}", sid_str, e);
                }
            } else {
                tracing::warn!("broadcast_to_table: socket {} not found (wallet_addr mismatch - possible proxy_address issue)", sid_str);
            }
        }
    }

    if spectator_sids.is_empty() {
        return;
    }
    let payload = TableUpdatePayload {
        table: spectator_view,
        message: message.map(|s| s.to_string()),
        from: None,
        readable_cards: None,
        deck_plaintext: None,
        // 围观者与玩家收同一份结构化事件：同一个事实不该因为"你坐在桌上"
        // 还是"站在旁边看"而显示成两种语言。
        action_event,
        table_event,
    };
    for sid_str in spectator_sids {
        if let Ok(sid) = sid_str.parse::<socketioxide::socket::Sid>() {
            if let Some(socket) = io.get_socket(sid) {
                if let Err(e) = socket.emit(actions::TABLE_UPDATED, &payload) {
                    tracing::warn!("broadcast_to_table spectator emit failed for {}: {:?}", sid_str, e);
                }
            }
        }
    }
}

/// 重连单次快照：一张 TABLE_UPDATED 打包"该玩家的定制视图 + 自己的
/// 可读底牌 + 牌组明文"。底牌可读牌只存在于事件流（HAND_REVEAL_RESULT
/// 按当时活跃 socket 定向发送），断线/刷新/多标签竞争错过即永久不可见
/// （2026-09-08 线上"手牌看不见"）——重连必须一次给全，客户端单事件
/// 单入口重建状态，不做第二条推送。
pub(crate) async fn broadcast_to_table_with_snapshot(
    io: &SocketIo,
    state: &Arc<SocketState>,
    table_id: u32,
    reconnect_wallet: &WalletAddress,
) {
    let (table_views, spectator_sids, spectator_view, snapshot_cards, deck_plaintext) = {
        let gs = state.state.read().await;
        let Some(table) = gs.tables.get(&table_id) else { return };
        let base_client_table = table.to_client();
        let table_views = table.players().iter()
            .flat_map(|(_game_pk, wallet_addr)| {
                let view = hide_opponent_cards(&base_client_table, wallet_addr);
                gs.players.values()
                    .filter(|p| p.wallet_address.0.eq_ignore_ascii_case(&wallet_addr.0))
                    .map(move |p| (p.socket_id.clone(), view.clone(), wallet_addr.0.clone()))
            })
            .collect::<Vec<_>>();
        let player_sids: std::collections::HashSet<String> =
            table_views.iter().map(|(sid, _, _)| sid.clone()).collect();
        let spectator_view = hide_opponent_cards(&base_client_table, &WalletAddress::new(String::new()));
        let spectator_sids = io.within(table_room_name(table_id))
            .sockets()
            .into_iter()
            .map(|s| s.id.to_string())
            .filter(|sid| !player_sids.contains(sid))
            .collect::<Vec<String>>();
        // 重连者的私人可读牌（pk 按钱包反查；旁观/未入座时为空）。
        let snapshot_cards = table
            .get_pk_hex_by_wallet_address(&reconnect_wallet.0)
            .and_then(|pk| table.mental_poker_game.get_player_residual_carriers().remove(&pk.0))
            .map(|cards| cards.iter().map(ElGamalCiphertextJson::from_ciphertext).collect::<Vec<_>>());
        let deck_plaintext = table.deck_plaintext().iter().map(ecpoint_to_hex).collect::<Vec<String>>();
        (table_views, spectator_sids, spectator_view, snapshot_cards, deck_plaintext)
    };

    for (sid_str, table_view, wallet) in table_views {
        let is_reconnector = wallet.eq_ignore_ascii_case(&reconnect_wallet.0);
        let payload = TableUpdatePayload {
            table: table_view,
            message: None,
            from: None,
            readable_cards: if is_reconnector { snapshot_cards.clone() } else { None },
            deck_plaintext: if is_reconnector { Some(deck_plaintext.clone()) } else { None },
            action_event: None,
            table_event: None,
        };
        if let Ok(sid) = sid_str.parse::<socketioxide::socket::Sid>() {
            if let Some(socket) = io.get_socket(sid) {
                if let Err(e) = socket.emit(actions::TABLE_UPDATED, &payload) {
                    tracing::warn!("broadcast_to_table_with_snapshot emit failed for {}: {:?}", sid_str, e);
                }
            }
        }
    }

    if spectator_sids.is_empty() {
        return;
    }
    let payload = TableUpdatePayload {
        table: spectator_view,
        message: None,
        from: None,
        readable_cards: None,
        deck_plaintext: None,
        action_event: None,
        table_event: None,
    };
    for sid_str in spectator_sids {
        if let Ok(sid) = sid_str.parse::<socketioxide::socket::Sid>() {
            if let Some(socket) = io.get_socket(sid) {
                if let Err(e) = socket.emit(actions::TABLE_UPDATED, &payload) {
                    tracing::warn!("broadcast_to_table_with_snapshot spectator emit failed for {}: {:?}", sid_str, e);
                }
            }
        }
    }
}

pub(crate) async fn join_table_push(
    io: &SocketIo,
    state: &Arc<SocketState>,
    table_id: u32,
    wallet: WalletAddress,
    joining_socket_id: &str,
) {
    // G18 修复：原实现使用 io.emit 广播给所有 socket，但 table_view 是为该 wallet
    // 定制的（hide_opponent_cards 隐藏对手手牌），广播会导致其他玩家看到错误的 view。
    // 改为只 emit 给加入的 socket。
    tracing::info!("[join_table_push] enter, table_id={}, wallet={}", table_id, wallet.0);

    let (socket_id_opt, player_name, table_view, snapshot_cards, deck_plaintext) = {
        let gs = state.state.read().await;
        let Some(table) = gs.tables.get(&table_id) else { return };
        let base_client_table = table.to_client();
        let view = hide_opponent_cards(&base_client_table, &wallet);
        // 找到该 wallet 对应的 socket_id（顺带取显示名给 TABLE_JOINED 的 message）；
        // 钱包查不到时回退到本条 socket 自己的注册项（进桌未买入/钱包字段为空的场景）。
        let seated = gs
            .players
            .values()
            .find(|p| p.wallet_address.0.eq_ignore_ascii_case(&wallet.0))
            .or_else(|| gs.players.get(joining_socket_id))
            .map(|p| (p.socket_id.clone(), p.name.clone()));
        let (sid, name) = match seated {
            Some((sid, name)) => (Some(sid), Some(name)),
            None => (None, None),
        };
        // 进桌单次快照：该玩家的私人可读底牌（在局中重进桌时恢复显示），
        // 与重连快照同一条单推送原则。
        let snapshot_cards = table
            .get_pk_hex_by_wallet_address(&wallet.0)
            .and_then(|pk| table.mental_poker_game.get_player_residual_carriers().remove(&pk.0))
            .map(|cards| cards.iter().map(ElGamalCiphertextJson::from_ciphertext).collect::<Vec<_>>());
        let deck_plaintext = table.deck_plaintext().iter().map(ecpoint_to_hex).collect::<Vec<String>>();
        (sid, name, view, snapshot_cards, deck_plaintext)
    };

    let payload = TableUpdatePayload {
        table: table_view.clone(),
        message: Some("".to_string()),
        from: None,
        readable_cards: snapshot_cards,
        deck_plaintext: Some(deck_plaintext),
        action_event: None,
        table_event: None,
    };

    // 加入者的 socket：优先按 wallet 反查（既有语义），查不到时回退到触发本次
    // 进桌的 socket——TABLE_JOINED 是加入者的进桌回执，不能因为 players 注册表
    // 里查不到该钱包（进桌未买入的围观者）而整条丢失。
    let sid_str = socket_id_opt.unwrap_or_else(|| joining_socket_id.to_string());
    let Ok(sid) = sid_str.parse::<socketioxide::socket::Sid>() else {
        tracing::debug!("[join_table_push] socket id {} 不可解析 (wallet {})", sid_str, wallet.0);
        return;
    };
    let Some(socket) = io.get_socket(sid) else {
        tracing::debug!("[join_table_push] socket {} not found", sid_str);
        return;
    };

    // TABLE_JOINED（进桌回执，只发加入者）：载荷与 TABLE_UPDATED 同源
    // `{ table, message, from }`，客户端据此建立当前桌视图。先发回执、后发
    // 带私人快照的 TABLE_UPDATED，保证最终状态由信息更全的那条决定。
    let joined_name = player_name.clone();
    let joined_payload = TableUpdatePayload {
        table: table_view,
        message: player_name.map(|name| format!("{name} joined the table.")),
        from: None,
        readable_cards: None,
        deck_plaintext: None,
        action_event: None,
        // 进桌回执同样带结构化事件，语言由客户端定（这里继续下发散文，
        // 给日志与旧客户端兜底）。
        table_event: Some(table_event("joined", joined_name)),
    };
    if let Err(e) = socket.emit(actions::TABLE_JOINED, &joined_payload) {
        tracing::warn!("[join_table_push] TABLE_JOINED emit failed for {}: {:?}", sid_str, e);
    }
    if let Err(e) = socket.emit(actions::TABLE_UPDATED, &payload) {
        tracing::warn!("[join_table_push] emit failed for {}: {:?}", sid_str, e);
    }
}

impl SocketState {
    pub(crate) async fn broadcast_player_reveal_result(&self, table_id: u32, action: &str) {
        let io = match get_socket_io() {
            Some(io) => io,
            None => return,
        };
        tracing::info!("broadcast_player_reveal_result: {} {}", table_id, action);
        let (player_cards, deck_plaintext, socket_id_map) = {
            let gs = self.state.read().await;
            let table = match gs.tables.get(&table_id) {
                Some(t) => t,
                None => return,
            };
            let player_cards = table.mental_poker_game.get_player_residual_carriers();
            // 同一钱包可能残留多条 players 条目（重连后的旧 socket），
            // find 单选会把 HAND_REVEAL_RESULT 发到僵尸 socket 上，
            // 客户端永远收不到自己的可读牌 → 自己的牌不显示。
            // 这里改为收集该钱包的全部活跃 socket。
            let mut socket_id_map: std::collections::HashMap<String, Vec<String>> = std::collections::HashMap::new();
            for (game_pk, wallet_addr) in table.players().iter() {
                for p in gs.players.values()
                    .filter(|p| p.wallet_address.0.eq_ignore_ascii_case(&wallet_addr.0)) {
                    socket_id_map.entry(game_pk.0.clone()).or_default().push(p.socket_id.clone());
                }
            }
            if socket_id_map.len() < table.players().len() {
                tracing::warn!(
                    "broadcast_player_reveal_result: table {} socket_id_map missing {} players (wallet_addr mismatch - possible proxy_address issue)",
                    table_id,
                    table.players().len() - socket_id_map.len()
                );
            }
            let deck_plaintext = table.deck_plaintext()
                .iter()
                .map(|p| ecpoint_to_hex(p))
                .collect::<Vec<String>>();
            (player_cards, deck_plaintext, socket_id_map)
        };

        for (player_pk, cards) in player_cards {
            let socket_ids = match socket_id_map.get(&player_pk) {
                Some(s) if !s.is_empty() => s.clone(),
                _ => continue,
            };
            for socket_id in socket_ids {
            let readable_cards: Vec<ElGamalCiphertextJson> = cards.iter()
                .map(|c| ElGamalCiphertextJson::from_ciphertext(c))
                .collect();
            let payload = HandRevealResultPayload {
                table_id,
                player_pk: GamePkHex::new(player_pk.clone()),
                readable_cards,
                deck_plaintext: deck_plaintext.clone(),
            };
                if let Ok(sid) = socket_id.parse::<socketioxide::socket::Sid>() {
                    if let Some(socket) = io.get_socket(sid) {
                        let _ = socket.emit(action, &payload);
                    }
                }
            }
        }
    }

    pub async fn broadcast_hand_reveal_result(&self, table_id: u32) {
        self.broadcast_player_reveal_result(table_id, actions::HAND_REVEAL_RESULT).await;
    }

    pub async fn broadcast_redeal_result(&self, table_id: u32) {
        self.broadcast_player_reveal_result(table_id, actions::REDEAL_RESULT).await;
    }







    pub async fn broadcast_redeal_notice(&self, table_id: u32) {
        let io = match get_socket_io() {
            Some(io) => io,
            None => return,
        };

        let reveal_notice = {
            let gs = self.state.read().await;
            gs.tables.get(&table_id).map(|t| {
                let phase = t.reveal_token_state.phase.clone();
                let pending = t.reveal_token_state.pending_players.clone();
                let completed = t.reveal_token_state.completed_players.clone();
                let player_assignments = t.reveal_token_state.player_assignments.clone();
                RevealNoticePayload { table_id, phase, pending_players: pending, completed_players: completed, player_assignments }
            })
        };

        if let Some(notice) = reveal_notice {
            let _ = io.to(table_room_name(table_id)).emit(actions::REDEAL_NOTICE, &notice).await;
        }
    }

    pub async fn broadcast_showdown_result(self: &Arc<Self>, table_id: u32) {
        let io = match get_socket_io() {
            Some(io) => io,
            None => return,
        };

        {
            let mut gs = self.state.write().await;
            if let Some(table) = gs.tables.get_mut(&table_id) {
                let (player_revealed_map, _) = table.mental_poker_game.list_revealed_cards();

                for seat in table.local_seats.values_mut() {
                    if let Some(player) = &seat.player {
                        if let Some(revealed_cards) = player_revealed_map.get(&player.pk_hex.0) {
                            if revealed_cards.len() >= 2 {
                                let hand: Vec<Card> = revealed_cards.iter()
                                    .map(|pc| Card::from_playing_card(pc))
                                    .collect();
                                seat.hand = hand;
                            }
                        }
                    }
                }
            }
        }
        broadcast_to_table(&io, self, table_id, None).await;
    }



    /// 链下模式：从 `mental_poker_game` 读取已揭示的公共牌并广播 `COMMUNITY_REVEAL_RESULT`。
    pub async fn broadcast_community_cards(&self, table_id: u32) {
        let io = match get_socket_io() {
            Some(io) => io,
            None => return,
        };

        let community_cards = {
            let gs = self.state.read().await;
            match gs.tables.get(&table_id) {
                Some(table) => table.mental_poker_game.list_revealed_community_cards(),
                None => return,
            }
        };

        let cards: Vec<Card> = community_cards
            .iter()
            .map(|pc| Card::from_playing_card(pc))
            .collect();

        let payload = CommunityRevealResultPayload {
            table_id,
            community_cards: cards,
        };
        let _ = io
            .to(table_room_name(table_id))
            .emit(actions::COMMUNITY_REVEAL_RESULT, &payload)
            .await;
    }


}

// ---------------------------------------------------------------------------
// ZK 密码学事件广播（crypto_event）
// ---------------------------------------------------------------------------

/// ZK 密码学事件载荷，对应前端约定的 `crypto_event` WS 消息格式。
///
/// 顶层 `type` 字段固定为 `"crypto_event"`，便于前端区分此事件与现有 GameState 广播。
#[derive(Debug, Clone, Serialize)]
pub(crate) struct CryptoEventPayload {
    /// 固定为 `"crypto_event"`，前端据此区分消息类型
    #[serde(rename = "type")]
    pub msg_type: &'static str,
    /// 事件子类型：shuffle / remask / reveal_token / leave / reconstruct
    pub event_type: &'static str,
    /// 提交证明的玩家公钥（hex）
    pub player_pk: String,
    /// 卡片索引，仅 reveal_token 类事件可能携带；其他类型为 null
    pub card_index: Option<u32>,
    /// 链上交易 digest，若验证在链下完成则为 null（前端显示 "pending onchain"）
    pub tx_digest: Option<String>,
    /// 链上/链下验证是否通过
    pub verified: bool,
    /// 事件时间戳（Unix 秒）
    pub timestamp: u64,
    /// 可选的人话描述
    pub message: Option<String>,
}

impl SocketState {
    /// 广播一条 `crypto_event` 消息给该桌所有 WS 客户端。
    ///
    /// 这是"观察者"事件：广播失败只记日志，不传播错误，绝不阻塞游戏主流程。
    /// `tx_digest` 为链上交易 digest（链下验证场景传 None，前端显示 "pending onchain"）。
    pub async fn broadcast_crypto_event(
        &self,
        table_id: u32,
        event_type: CryptoEventType,
        player_pk: String,
        card_index: Option<u32>,
        verified: bool,
        message: Option<String>,
        tx_digest: Option<String>,
    ) {
        let io = match get_socket_io() {
            Some(io) => io,
            None => {
                tracing::debug!(
                    "[crypto_event] socket.io 未初始化，跳过广播: table_id={}, event_type={}",
                    table_id,
                    event_type.as_str()
                );
                return;
            }
        };

        let payload = CryptoEventPayload {
            msg_type: actions::CRYPTO_EVENT,
            event_type: event_type.as_str(),
            player_pk,
            card_index,
            tx_digest,
            verified,
            timestamp: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0),
            message,
        };

        // 复用现有 room emit 机制（与 broadcast_redeal_notice 相同），
        // crypto_event 载荷对所有客户端一致，无需 per-player 定制。
        if let Err(e) = io
            .to(table_room_name(table_id))
            .emit(actions::CRYPTO_EVENT, &payload)
            .await
        {
            tracing::warn!(
                "[crypto_event] 广播失败: table_id={}, event_type={}, error={:?}",
                table_id,
                event_type.as_str(),
                e
            );
        }
    }
}

// ---------------------------------------------------------------------------
// 玩家变更事件广播（player_update）
// ---------------------------------------------------------------------------

/// #17：ACTION_RECEIPT 广播（全桌可见；客户端留存作为审查证据）。
pub(crate) async fn broadcast_action_receipt(
    io: &SocketIo,
    state: &Arc<SocketState>,
    table_id: u32,
    payload: &serde_json::Value,
) {
    let socket_ids: Vec<String> = {
        let gs = state.state.read().await;
        let Some(table) = gs.tables.get(&table_id) else { return };
        table
            .players()
            .iter()
            .flat_map(|(_, wallet_addr)| {
                gs.players
                    .values()
                    .filter(|p| p.wallet_address.0.eq_ignore_ascii_case(&wallet_addr.0))
                    .map(|p| p.socket_id.clone())
            })
            .collect()
    };
    for sid in socket_ids {
        if let Ok(sid) = sid.parse::<socketioxide::socket::Sid>() {
            if let Some(socket) = io.get_socket(sid) {
                let _ = socket.emit(crate::pokergame::actions::ACTION_RECEIPT, payload);
            }
        }
    }
}
