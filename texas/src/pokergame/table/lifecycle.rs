use super::*;

impl Table {
    pub fn end_hand(&mut self) {
        self.clear_seat_turns();
        self.summary.hand_over = true;
        self.clear_seat_hands();
        self.transition_to(RoundState::Waiting);
        self.set_hand_complete_at(now_ms());
        self.sit_out_felted_players();
    }

    pub fn sit_out_felted_players(&mut self) {
        for seat in self.local_seats.values_mut() {
            if seat.stack == 0 {
                seat.sitting_out = true;
            }
        }
    }

    pub fn end_without_showdown(&mut self) {
        // 派彩前快照终局投入（对账语义同摊牌路径——win_hand 清零赢家）。
        crate::starknet::prove_log::record_final_bets(self);
        // 对齐 Move end_without_showdown：将剩余唯一未弃牌玩家判为赢家，获得全部底池。
        // Rust 中下注已通过 add_to_pot 累积到 self.pot，无需再调用 collect_bets_to_pot（否则双重计算）。
        let unfolded = self.unfolded_players();
        if let Some(winner) = unfolded.first() {
            // Total win includes main pot + all side pots
            let total_win = self.pot() + self.summary.side_pots.iter().map(|sp| sp.amount).sum::<u64>();
            let winner_id = winner.id;
            let player_name = winner.player.as_ref().map(|p| p.name.clone()).unwrap_or_default();
            // 抽水（"no flop, no drop"，2026-09-04）：翻前结束不抽；翻后结束
            // 对扣除未跟注返还后的底池抽——与链上 derive_fold_win_plan 同公式，
            // 前端筹码 / 牌史 rake / 链上 delta 三本账一致。此前 fold-win 恒不抽，
            // 而链上（修复后）会抽，两本账在翻后弃牌手上分叉。
            let flop_seen = self.mental_poker_game.list_revealed_community_cards().len() >= 3;
            let mut seat_bets: Vec<(u32, u64)> = self.seats().iter()
                .map(|(id, s)| (*id, s.total_bet))
                .collect();
            seat_bets.sort_unstable_by_key(|(id, _)| *id);
            let winner_idx = seat_bets.iter().position(|(id, _)| *id == winner_id);
            let rake = winner_idx
                .map(|idx| crate::pokergame::rake::fold_win_rake(total_win, &seat_bets.iter().map(|(_, b)| *b).collect::<Vec<_>>(), idx, flop_seen))
                .unwrap_or(0);
            let net_win = total_win.saturating_sub(rake);
            let winner_wallet = winner.player.as_ref().map(|p| p.wallet_address.0.clone());
            if let Some(seat) = self.local_seats.get_mut(&winner_id) {
                seat.win_hand(net_win);
            }
            if let Some(w) = winner_wallet {
                crate::starknet::prove_log::record_payout(self, &w, net_win);
            }
            // 桌台累计（口径与摊牌路径同源；本手台费为 0 时加 0，无副作用）。
            crate::pokergame::rake::book_hand_rake(
                self.summary.rake_collected,
                &mut self.summary.rake_collected_total,
                rake,
            );
            self.summary.rake_collected = rake;
            // 与摊牌路径同口径：派奖后 pot 记净额（record_hand_history 的
            // gross = pot + rake_collected 重建毛额）。
            self.set_pot(self.pot().saturating_sub(rake));
            // 折叠获胜不经摊牌 → 无牌型名（hand_rank=None、showdown=false）。
            self.record_win_display(winner_id, &player_name, net_win, None);
        }
        self.end_hand();
        // 终局记录入看板存储（P0-2；fold-win 翻前无台费、翻后按公式）
        self.record_hand_history();

        // fold-win 手牌同样上链结算（showdown 路径由 finish_showdown 触发）。
        // 绝大多数手牌以弃牌告终——不接入这里，链上结算合约只会出现极少数
        // 摊牌手的交易。镜像侧 pre_settlement 快照已在终局 fold 派发前打好；
        // 镜像未同步成功时 settle 构建失败，走有界重投后自动放弃，不阻塞牌局。
        crate::starknet::hooks::on_hand_complete(self);
    }

    /// 整手中止（fail-closed 收口）：本手**不可证明**且无法自愈（揭牌窗口
    /// 收不了口 / reconstruct 起不来或超时 / 镜像无法挂载）。
    ///
    /// 语义与 `prove_log::abort_unprovable_hand` 同源，但由牌桌自己拥有，
    /// reveal/reconstruct 的失败分支也走这里：
    /// 1. 全员退款（`refund_all_bets` 顺带释放挂在中止手上的离桌锁）；
    /// 2. 标记该手结算永久失败——此后离桌注册不再往它上面挂释放（否则钱
    ///    永远锁在一张永不结算的手上，2026-10-09 线上 2000 chips 滞留）；
    /// 3. 丢弃实时镜像——中止手不进证明轨迹，留着陈旧镜像会让下一手所有
    ///    动作撞在旧状态机上被拒（"not in betting round" 死循环）；
    /// 4. `reset_for_next_hand` 回 Waiting，牌桌立刻能开下一手。
    ///
    /// 绝不"悄悄打完"：ERROR 级日志 + 广播给客户端，手牌作废但钱一分不少。
    pub fn abort_hand_unprovable(&mut self, reason: &str) {
        let hand_id = self.current_hand_id;
        tracing::error!(
            "[hand-abort] table {} hand {} VOID (unprovable): {reason} — full refund, \
             in-hand locks released, live mirror dropped, table back to Waiting",
            self.summary.id,
            hand_id
        );
        crate::starknet::lock::mark_hand_settlement_failed(hand_id);
        self.refund_all_bets();
        self.vm_session = None;
        self.reset_for_next_hand();
        self.emit_event(crate::pokergame::table::events::TableEvent::TableUpdated {
            message: Some(format!("牌局已中止（本手不可证明）：{reason}，注金已全额退还")),
        });
    }

    pub fn reset_empty_table(&mut self) {
        self.set_button(None);
        self.set_last_bb_seat(None);
        self.set_turn(None);
        self.summary.hand_over = true;
        self.summary.went_to_showdown = false;
        self.mental_poker_game.reset();
        self.reset_board_and_pot();
        self.clear_win_messages();
        self.clear_seats();
        self.pk_to_seat.clear();
    }

    pub fn reset_board_and_pot(&mut self) {
        self.set_pot(0);
        self.summary.side_pots = vec![];
        // 新一手发牌重置台费显示（win_messages 同语义：结算展示保留到下一手开局）
        self.summary.rake_collected = 0;
    }

    pub fn clear_seats(&mut self) {
        self.local_seats.clear();
    }

    pub fn clear_seat_hands(&mut self) {
        for seat in self.local_seats.values_mut() {
            seat.hand.clear();
        }
    }

    pub fn clear_seat_turns(&mut self) {
        for seat in self.local_seats.values_mut() {
            seat.turn = false;
        }
    }

    pub fn clear_win_messages(&mut self) {
        self.summary.win_messages = vec![];
        self.summary.win_events = vec![];
    }

    /// 记一条赢池展示：**散文与结构化事件成对写入**，调用点不再各自 format。
    ///
    /// 两本账同源才不会分叉（`win_messages` 给日志/老客户端兜底，`win_events`
    /// 给客户端做本地化渲染）。金额为 0 一律不记——摊牌路径本来就有 `> 0` 的
    /// 门槛，这里把同一口径带到 fold-win：赢家拿到 0 不是一条"赢池"消息，
    /// 而是一条会让人找钱的噪音。
    pub fn record_win_display(
        &mut self,
        seat: u32,
        player_name: &str,
        amount: u64,
        hand_rank: Option<&str>,
    ) {
        if amount == 0 {
            return;
        }
        let message = match hand_rank {
            Some(rank) => format!("{} wins {} chips with {}", player_name, amount, rank),
            None => format!("{} wins {} chips", player_name, amount),
        };
        self.summary.win_messages.push(message);
        self.summary.win_events.push(crate::pokergame::table_summary::WinEvent {
            seat,
            player_name: player_name.to_string(),
            amount,
            hand_rank: hand_rank.map(|r| r.to_string()),
            showdown: hand_rank.is_some(),
        });
    }

    pub fn reset_bets_and_actions(&mut self) {
        for seat in self.local_seats.values_mut() {
            seat.bet = 0;
            seat.checked = false;
            seat.last_action = None;
            seat.has_acted = false;
        }
        self.summary.call_amount = None;
        self.set_min_raise(self.summary.min_bet * 2);
        if let Some(ref mut betting) = self.betting_round {
            betting.reset();
        }
    }

    pub fn reset_for_next_hand(&mut self) {
        // 对齐 Move reset_for_next_hand：
        // 1. 重置所有 seat 的手牌状态
        for seat in self.local_seats.values_mut() {
            seat.hand.clear();
            seat.bet = 0;
            seat.total_bet = 0;
            seat.folded = seat.sitting_out; // sitting_out 玩家保持 folded
            seat.has_acted = false;
            seat.left_during_hand = false;
            seat.refunded = false;
        }

        // 2. 清理破产玩家（stack == 0）— 对齐 Move 中 reset_seat + emit PlayerLeft
        let broke_seats: Vec<u32> = self.seats().iter()
            .filter(|(_, s)| s.stack == 0)
            .map(|(id, _)| *id)
            .collect();
        for seat_id in &broke_seats {
            if let Some(seat) = self.seats().get(seat_id) {
                if let Some(player) = &seat.player {
                    tracing::info!("[reset_for_next_hand] Player {} left (broke)", player.pk_hex);
                }
            }
            self.local_seats.remove(seat_id);
        }

        // 3. 清理 pk_to_seat 中已移除的玩家
        let active_seat_pks: std::collections::HashSet<GamePkHex> = self.seats().values()
            .filter_map(|s| s.player.as_ref().map(|p| p.pk_hex.clone()))
            .collect();
        self.pk_to_seat.retain(|pk, _| active_seat_pks.contains(pk));
        self.local_players.retain(|pk, _| active_seat_pks.contains(pk));
        // 密钥档案与座位同生命周期：手尾清理（被打空 / 局中被踢 / 主动离桌）
        // 移除的座位一并摘掉档案，`register_waiting_players` 据此只会登记
        // 真正还在座的人。
        self.player_credentials
            .retain(|pk, _| active_seat_pks.contains(pk));

        // 4. 重置牌桌状态
        self.transition_to(RoundState::Waiting);
        self.set_pot(0);
        self.summary.side_pots = vec![];
        self.summary.call_amount = None;
        self.betting_round = None;
        self.set_turn(None);
        self.summary.hand_over = true;

        // 5. 重置时间戳
        self.set_hand_complete_at(0);
        self.set_betting_started_at(0);
        self.set_ready_at(0);
        self.set_showdown_at(0);

        // 6. 清理消息和状态机
        self.clear_win_messages();
        self.shuffle_state.reset();
        self.reveal_token_state.reset();
        self.reconstruct_state.reset();
        self.mental_poker_game.reset();

        // 7. summary.crypto / summary.state 缓存不再清理
        //    accessor 已改为从 mental_poker_game 读取（单一真理之源），
        //    清理 summary 缓存无意义且有害（sync_table_state 会立即从链上覆写）。
    }

    /// 镜像 Move refund_all_bets：退还所有玩家本手牌的下注。
    /// - 在座玩家（未 left_during_hand）：total_bet 退到 stack
    /// - 已离开玩家（left_during_hand）：total_bet 退款（记日志，实际退款由链上事件处理）
    /// 清空所有 bet/total_bet，清空底池。
    pub fn refund_all_bets(&mut self) {
        // #33 中止手没有结算交易——挂在该手上的离桌释放永远等不到 settle
        // 触发，在此直接释放（全员退款 = 零链上敞口，2026-09-07 线上盲区）。
        let aborted_hand = self.current_hand_id;
        crate::starknet::lock::abort_flush_leave_releases(aborted_hand);
        for seat in self.local_seats.values_mut() {
            if !seat.refunded && seat.total_bet > 0 {
                if !seat.left_during_hand {
                    // 在座玩家：退到 stack
                    seat.stack += seat.total_bet;
                } else {
                    // 已离开玩家：记日志（Move 中发 PlayerRefund 事件，链下处理实际退款）
                    if let Some(player) = &seat.player {
                        tracing::info!("[refund_all_bets] Refund {} chips to left player {}",
                            seat.total_bet, player.pk_hex);
                    }
                }
                seat.refunded = true;
            }
            seat.bet = 0;
            seat.total_bet = 0;
        }
        self.set_pot(0);
        self.summary.side_pots.clear();
    }
}

#[cfg(test)]
/// 赢池展示的两本账（散文 `win_messages` + 结构化 `win_events`）钉板：
/// 客户端本地化只吃结构化字段，界面文案是否成立取决于两者**同源同序**，
/// 所以这里锁住格式、口径（净额/chips）、牌型缺省与清零四条。
mod win_display_tests {
    use crate::pokergame::table::Table;

    fn table() -> Table {
        Table::new(1, "Table 1".to_string(), 10000, 9, String::new())
    }

    #[test]
    fn prose_and_structured_event_are_written_in_lockstep() {
        let mut t = table();
        t.record_win_display(3, "bot-3", 190, Some("One Pair"));
        t.record_win_display(5, "bot-5", 100, None);

        assert_eq!(
            t.summary.win_messages,
            vec![
                "bot-3 wins 190 chips with One Pair".to_string(),
                "bot-5 wins 100 chips".to_string(),
            ],
            "散文口径不变（日志与旧客户端读它），金额单位是 chips 不是 $"
        );
        let events = &t.summary.win_events;
        assert_eq!(events.len(), t.summary.win_messages.len(), "两本账必须同序等长");
        assert_eq!((events[0].seat, events[0].amount, events[0].showdown), (3, 190, true));
        assert_eq!(events[0].player_name, "bot-3");
        assert_eq!(events[0].hand_rank.as_deref(), Some("One Pair"));
        assert_eq!((events[1].seat, events[1].amount, events[1].showdown), (5, 100, false));
        assert!(events[1].hand_rank.is_none(), "不经摊牌的获胜不得声称牌型");

        // 下发链路：to_client 必须把结构化事件带给 socket 客户端。
        let client = t.to_client();
        assert_eq!(client.win_events.len(), 2);
        assert_eq!(client.win_events[0].amount, 190);
    }

    #[test]
    fn zero_amount_is_not_a_win_message() {
        let mut t = table();
        t.record_win_display(2, "bot-2", 0, None);
        assert!(t.summary.win_messages.is_empty(), "0 额不是赢池消息");
        assert!(t.summary.win_events.is_empty(), "两本账都不记");
    }

    #[test]
    fn clearing_win_messages_clears_both_ledgers() {
        let mut t = table();
        t.record_win_display(1, "bot-1", 50, None);
        t.clear_win_messages();
        assert!(t.summary.win_messages.is_empty() && t.summary.win_events.is_empty(),
            "新一手若只清散文，客户端会把上一手的赢家继续显示成这一手的");
    }

    /// wire 形状：`winEvents` 是 camelCase，`handRank` 缺省时不上线
    /// （客户端用 `showdown` 选文案，不需要区分 null/缺失）。
    #[test]
    fn win_events_serialize_camel_case_for_the_client() {
        let mut t = table();
        t.record_win_display(4, "bot-4", 120, Some("Two Pair"));
        t.record_win_display(6, "bot-6", 60, None);
        let v = serde_json::to_value(t.to_client()).unwrap();
        let evs = v.get("winEvents").expect("客户端读 winEvents");
        assert_eq!(evs[0]["playerName"], serde_json::json!("bot-4"));
        assert_eq!(evs[0]["handRank"], serde_json::json!("Two Pair"));
        assert_eq!(evs[0]["showdown"], serde_json::json!(true));
        assert!(evs[1].get("handRank").is_none(), "折叠获胜不下发 handRank");
        assert_eq!(evs[1]["amount"], serde_json::json!(60));
    }
}
