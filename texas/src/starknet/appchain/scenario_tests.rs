//! B6/B7 集成场景（真实执行；单测试函数串行驱动 a→d，共享进程级运行时
//! 单例——RUNTIME 是 OnceLock，多场景共用一套 sequencer/pipeline/custody）：
//!
//! - (a) 存款桥：DepositEvent → REAL note 铸出；重复事件（同 tx/index）
//!   幂等——只铸一次；
//! - (b) 一手牌（最小 canonical witness 批，真实 stwo 出证）→ Appchain
//!   出口结算：REAL 策略 StarkRequired + 钉扎本进程 attestor → 本地
//!   prover 完整 STARK 验证 → 批次 → 水位推进 + 批次根；SOFT_CONFIRM
//!   事件载荷（soft/proven 两级）断言；
//! - (c) 提现闭环：结算 proven → payout note REAL 提现烧毁 → finality 门
//!   （水位 + 批次根）放行 → mock pay → mark_paid；
//! - (d) 对账：零差异；储备**少记**注入（snapshot < issued − paid-back）→
//!   `reconciliation_mismatch_total` 告警计数触发（M7-ACC-4 形态）；反向
//!   超额只计 `reconciliation_surplus_total`，不进 mismatch。
//!
//! 数字节买 zchain/poker-appchain-texasair e2e（等额全下、无 uncalled 层）：
//! gross_pot 1050（500+500+50）、rake 52（5%，contested 单层）、赢家座1
//! award 998、treasury 10 / operator 42。
//!
//! 出证为真实 stwo（`prove_canonical_tagged_batch` + 独立验证器），release
//! 下秒级；`cargo test -p texas --release appchain` 驱动。

use std::sync::{Arc, Mutex};

use poker_appchain::note::AssetClass;
use poker_texas_air::texas_canonical::{
    CanonicalActionPayload, CanonicalBoardRevealAssignment, CanonicalPhase,
    CanonicalRoundAdvanceOpening, CanonicalSeat, CanonicalSeatStatus, CanonicalTransitionKind,
    CanonicalTransitionWitness, MAX_CANONICAL_BOARD_REVEAL_ASSIGNMENTS, MAX_CANONICAL_SEATS,
    NO_CANONICAL_SEAT, CANONICAL_ABI_VERSION,
};
use poker_texas_air::texas_canonical_air::prove_canonical_tagged_batch;

use super::bridge::{process_deposits_once, process_withdrawals_once, reconcile_once,
    DepositEvent, MockVaultProvider};
use super::exit::{settle_from_projection, MirrorProjection};
use super::runtime::{init_for_test, runtime, AppchainConfig};
use super::keys;

/// 桌 id（canonical 镜像与 appchain 账本同值——归档绑定判据）。
const TABLE_ID: u32 = 42;
const BUY_IN: u64 = 500;
const FOLDER_NOTE: u64 = 50;
const GROSS_POT: u64 = BUY_IN * 2 + FOLDER_NOTE; // 1050
const RAKE: u64 = 52;
const AWARD: u64 = GROSS_POT - RAKE; // 998
const TREASURY_OUT: u64 = 10;
const OPERATOR_OUT: u64 = RAKE - TREASURY_OUT; // 42

fn deposit_event(tx: u8, owner: [u8; 32], amount: u64) -> DepositEvent {
    DepositEvent {
        source_chain: 1,
        vault: [0xAB; 32],
        tx_hash: [tx; 32],
        event_index: 0,
        owner,
        amount,
        seq: 0,
    }
}

/// 5 行 canonical witness 批：Raise → Raise(all-in) → Fold → Call(all-in)
/// → AdvanceRound 收池（终态镜像 pot = 1050）。构造即自检（validate_shape
/// 含 custody 恒等式）。镜像 poker-appchain-texasair e2e 已证形状。
fn full_hand_witnesses() -> Vec<CanonicalTransitionWitness> {
    let active_seat = |stack: u64, bet: u64, total_bet: u64, index: usize| CanonicalSeat {
        status: CanonicalSeatStatus::Active,
        acted: false,
        stack,
        bet,
        total_bet,
        pending_addon: 0,
        time_bank_ms: 30_000,
        identity_commitment: [70 + index as u8; 32],
        key_commitment: [80 + index as u8; 32],
        hole_cards_commitment: [90 + index as u8; 32],
    };
    let hand_start = || {
        let mut image = poker_texas_air::texas_canonical::CanonicalStateImage {
            abi_version: CANONICAL_ABI_VERSION,
            table_id: u64::from(TABLE_ID),
            hand_id: 1,
            call_seq: 0,
            phase: CanonicalPhase::Betting,
            phase_subtag: 1,
            street: 1,
            current_turn: 0,
            deadline_ms: 42_500,
            shuffle_timeout_ms: 10_000,
            reveal_timeout_ms: 3_000,
            betting_timeout_ms: 30_000,
            reconstruct_timeout_ms: 10_000,
            showdown_display_ms: 3_000,
            current_bet: 50,
            min_raise: 50,
            chip_pool: BUY_IN * 3,
            pot: 0,
            button: 0,
            last_bb_seat: poker_texas_air::texas_canonical::NO_CANONICAL_SEAT,
            max_players: 3,
            acted_mask: 0,
            leave_after_hand_mask: 0,
            protocol_pending_mask: 0,
            board_cards_commitment: [1; 32],
            deck_commitment: [2; 32],
            reveal_commitment: [3; 32],
            reconstruction_commitment: [4; 32],
            run_it_twice_commitment: [5; 32],
            rules_commitment: [6; 32],
            governance_commitment: [7; 32],
            settlement_commitment: [8; 32],
            custody_commitment: [9; 32],
            lifecycle_root: [10; 32],
            overlay_root: [11; 32],
            state_root: [12; 32],
            seats: [CanonicalSeat::EMPTY; MAX_CANONICAL_SEATS],
        };
        image.seats[0] = active_seat(BUY_IN, 0, 0, 0);
        image.seats[1] = active_seat(BUY_IN - 25, 25, 25, 1);
        image.seats[2] = active_seat(BUY_IN - 50, 50, 50, 2);
        image
    };
    let mut rows: Vec<CanonicalTransitionWitness> = Vec::new();
    let mut seq = 0u32;
    let mut step = |kind: CanonicalTransitionKind,
                    actor: [u8; 32],
                    seat: u8,
                    amount: u64,
                    edit: &dyn Fn(&mut poker_texas_air::texas_canonical::CanonicalStateImage)| {
        let pre = rows
            .last()
            .map(|r| r.post.clone())
            .unwrap_or_else(hand_start);
        seq += 1;
        let mut post = pre.clone();
        post.call_seq = seq;
        edit(&mut post);
        let mut witness = CanonicalTransitionWitness {
            pre,
            post,
            kind,
            actor,
            action: CanonicalActionPayload {
                seat,
                amount,
                auxiliary: 0,
                flag: false,
                proof_commitment: [0; 32],
            },
            round_advance: CanonicalRoundAdvanceOpening::default(),
            protocol_completion: Default::default(),
            rake_opening: poker_texas_air::canonical_rake_opening::CanonicalRakeOpening::ZERO,
            blind_opening: poker_texas_air::canonical_rake_opening::CanonicalBlindOpening::ZERO,
            transition_commitment: [0; 32],
            nullifier: [0; 32],
            deadline_height: 0,
        };
        witness.seal();
        witness
            .validate_shape()
            .unwrap_or_else(|e| panic!("witness {seq} ({kind:?}) shape invalid: {e}"));
        rows.push(witness);
    };

    step(CanonicalTransitionKind::Raise, [70; 32], 0, 200, &|p| {
        p.current_turn = 1;
        p.current_bet = 200;
        p.min_raise = 150;
        p.acted_mask = 0b001;
        p.seats[0].acted = true;
        p.seats[0].stack = BUY_IN - 200;
        p.seats[0].bet = 200;
        p.seats[0].total_bet = 200;
    });
    step(CanonicalTransitionKind::Raise, [71; 32], 1, 500, &|p| {
        p.current_turn = 2;
        p.current_bet = 500;
        p.min_raise = 300;
        p.acted_mask = 0b010;
        p.seats[1].acted = true;
        p.seats[1].status = CanonicalSeatStatus::AllIn;
        p.seats[1].stack = 0;
        p.seats[1].bet = 500;
        p.seats[1].total_bet = 500;
        p.seats[0].acted = false;
    });
    step(CanonicalTransitionKind::Fold, [72; 32], 2, 0, &|p| {
        p.current_turn = 0;
        p.acted_mask = 0b110;
        p.seats[2].status = CanonicalSeatStatus::Folded;
        p.seats[2].acted = true;
    });
    step(CanonicalTransitionKind::Call, [70; 32], 0, 300, &|p| {
        p.current_turn = NO_CANONICAL_SEAT;
        p.acted_mask = 0b111;
        p.seats[0].acted = true;
        p.seats[0].status = CanonicalSeatStatus::AllIn;
        p.seats[0].stack = 0;
        p.seats[0].bet = 500;
        p.seats[0].total_bet = 500;
    });

    let advance_pre = rows.last().expect("pre-advance row").post.clone();
    let mut advance_post = advance_pre.clone();
    advance_post.call_seq = 5;
    advance_post.phase = CanonicalPhase::Revealing;
    advance_post.phase_subtag = 2;
    advance_post.street = 2;
    advance_post.deadline_ms = 45_000;
    advance_post.current_turn = NO_CANONICAL_SEAT;
    advance_post.current_bet = 0;
    advance_post.min_raise = 0;
    advance_post.pot = GROSS_POT;
    advance_post.protocol_pending_mask = 0b111;
    for seat in &mut advance_post.seats {
        seat.bet = 0;
    }
    let mut advance = CanonicalTransitionWitness {
        pre: advance_pre,
        post: advance_post,
        kind: CanonicalTransitionKind::AdvanceRound,
        actor: [0; 32],
        action: CanonicalActionPayload {
            seat: NO_CANONICAL_SEAT,
            amount: 0,
            auxiliary: 0,
            flag: false,
            proof_commitment: [0; 32],
        },
        round_advance: CanonicalRoundAdvanceOpening {
            pre_cards_dealt: 6,
            post_cards_dealt: 9,
            pre_board_len: 0,
            post_board_len: 0,
            pre_second_board_len: 0,
            post_second_board_len: 0,
            run_it_twice: false,
            reveal_purpose: 2,
            assignment_count: 3,
            assignments: {
                let mut slots = [CanonicalBoardRevealAssignment::EMPTY;
                    MAX_CANONICAL_BOARD_REVEAL_ASSIGNMENTS];
                for (position, slot) in slots.iter_mut().take(3).enumerate() {
                    *slot = CanonicalBoardRevealAssignment {
                        present: true,
                        encrypted_card_index: 6 + position as u8,
                        runout_index: 0,
                        board_position: position as u8,
                        pending_mask: 0b111,
                        submitted_mask: 0,
                    };
                }
                slots
            },
        },
        protocol_completion: Default::default(),
        rake_opening: poker_texas_air::canonical_rake_opening::CanonicalRakeOpening::ZERO,
        blind_opening: poker_texas_air::canonical_rake_opening::CanonicalBlindOpening::ZERO,
        transition_commitment: [0; 32],
        nullifier: [0; 32],
        deadline_height: 0,
    };
    advance.seal();
    advance.validate_shape().expect("advance opening shape");
    rows.push(advance);
    rows
}

/// 结算投影（镜像 pre-payout 快照的 settlement-core 输入）。
fn scenario_projection(wallets: &[[u8; 32]; 3]) -> MirrorProjection {
    let total_bets: Vec<u64> = {
        let mut v = vec![0u64; MAX_CANONICAL_SEATS];
        v[0] = BUY_IN;
        v[1] = BUY_IN;
        v[2] = FOLDER_NOTE;
        v
    };
    let inactive: Vec<bool> = {
        let mut v = vec![true; MAX_CANONICAL_SEATS];
        v[0] = false;
        v[1] = false;
        v[2] = true; // BB 弃牌
        v
    };
    let all_in: Vec<bool> = {
        let mut v = vec![false; MAX_CANONICAL_SEATS];
        v[0] = true;
        v[1] = true;
        v
    };
    let holes: Vec<&'static [u8]> = {
        let mut v: Vec<&'static [u8]> = vec![&[]; MAX_CANONICAL_SEATS];
        v[0] = Box::leak(vec![0u8, 1].into_boxed_slice()); // ♠2 ♠3
        v[1] = Box::leak(vec![12u8, 11].into_boxed_slice()); // ♠A ♠K
        v
    };
    MirrorProjection {
        snapshot: poker_settlement_core::TableSnapshot {
            seat_count: MAX_CANONICAL_SEATS,
            button: 0,
            total_bets: Box::leak(total_bets.into_boxed_slice()),
            inactive: Box::leak(inactive.into_boxed_slice()),
            all_in: Box::leak(all_in.into_boxed_slice()),
            hole_cards: Box::leak(holes.into_boxed_slice()),
            rake_mode: poker_settlement_core::RAKE_MODE_PERCENTAGE,
            rake_bps: 500,
            rake_cap: 1_000,
        },
        boards: poker_settlement_core::SettlementBoards::single(vec![10, 9, 8, 13, 26]),
        participants: vec![
            (0, wallets[0], BUY_IN, BUY_IN),
            (1, wallets[1], BUY_IN, BUY_IN),
            (2, wallets[2], FOLDER_NOTE, FOLDER_NOTE),
        ],
        mirror_pot: GROSS_POT,
    }
}

#[test]
fn appchain_bridge_scenarios_deposit_settle_withdraw_reconcile() {
    let mock = Arc::new(MockVaultProvider::new());
    let config = AppchainConfig {
        enabled: true,
        wal_dir: "/tmp/texas-appchain-test".into(),
        sequencer_seed: [0x5E; 32],
        attestor_seed: [0xA7; 32],
        asset_class: AssetClass::Real,
        treasury_bps: 2_000,
        provider: "mock".into(),
        poll_ms: 200,
        reconcile_secs: 300,
        prove_timeout_secs: 900, // 真实 stwo：debug 构建下验证耗时显著更长
        rake_bps: 500,
        rake_cap: 1_000,
    };
    init_for_test(config, Arc::clone(&mock) as Arc<dyn super::bridge::VaultProvider>)
        .expect("runtime singleton (single scenario test per process)");
    let rt = runtime().expect("global handle");

    // 软确认事件捕获
    let events: Arc<Mutex<Vec<(u64, String, u64, String)>>> = Arc::new(Mutex::new(Vec::new()));
    let sink = Arc::clone(&events);
    super::runtime::set_soft_confirm_listener(Box::new(move |frame, root, wm, level| {
        sink.lock().unwrap().push((frame, root.to_string(), wm, level.to_string()));
    }));

    let wallets: [[u8; 32]; 3] = [
        [0xA0; 32],
        [0xA1; 32],
        {
            let mut w = [0u8; 32];
            w[31] = 0xA2;
            w
        },
    ];

    // ===== (a) 存款桥：事件 → REAL note 铸出；重复事件幂等 =====
    let w0 = keys::owner_key_of(&wallets[0]).public_bytes();
    let w1 = keys::owner_key_of(&wallets[1]).public_bytes();
    let w2 = keys::owner_key_of(&wallets[2]).public_bytes();
    mock.push_deposit(deposit_event(1, wallets[0], BUY_IN));
    mock.push_deposit(deposit_event(2, wallets[1], BUY_IN));
    mock.push_deposit(deposit_event(3, wallets[2], FOLDER_NOTE));
    let processed = process_deposits_once(rt).expect("deposit bridge run");
    assert_eq!(processed, 3, "3 events processed");
    let balance = |owner: &[u8; 33]| -> u128 {
        rt.with_seq(|seq| seq.state().balances_of(owner).0)
    };
    assert_eq!(balance(&w0), u128::from(BUY_IN));
    assert_eq!(balance(&w1), u128::from(BUY_IN));
    assert_eq!(balance(&w2), u128::from(FOLDER_NOTE));
    assert_eq!(rt.metrics.counter("bridge_deposits_total"), 3);
    // 幂等：同一 (tx, index) 事件再次投递（新游标位）→ 只推游标不铸币
    mock.push_duplicate(deposit_event(1, wallets[0], BUY_IN));
    let processed_again = process_deposits_once(rt).expect("duplicate run");
    assert_eq!(processed_again, 0, "duplicate deposit must be idempotent");
    assert_eq!(balance(&w0), u128::from(BUY_IN), "no double mint");
    assert_eq!(rt.metrics.counter("bridge_deposits_total"), 3);

    // ===== (b) 一手牌：真实 STARK 出证 → Appchain 出口结算 =====
    // 真实 stwo 出证（独立验证器在 prover.prove 内再跑一次全量验证）。
    let archive = prove_canonical_tagged_batch(&full_hand_witnesses())
        .expect("canonical batch proof (real stwo)");
    assert_eq!(archive.table_id, u64::from(TABLE_ID));
    let archive_bytes = borsh::to_vec(&archive).expect("archive encoding");
    let hand_proof = poker_appchain::settlement::HandProofBinding {
        archive_bytes,
        post_state_commitment: archive.post_state_commitment,
        pre_state_root: archive.pre_state_root,
        post_state_root: archive.post_state_root,
    };
    let receipt = settle_from_projection(
        rt,
        TABLE_ID,
        1,
        scenario_projection(&wallets),
        RAKE,
        Some(hand_proof),
    )
    .expect("appchain exit settles the hand");
    assert!(receipt.proven, "settle must be proven within timeout");
    let settle_op = receipt.settle_op_index;
    // 水位推进 + 批次根记录（§5.4 finality 证据齐备）
    assert!(rt.with_seq(|seq| seq.proven_watermark()) >= settle_op);
    assert_eq!(rt.with_seq(|seq| seq.batch_covered_through()), Some(settle_op));
    assert_eq!(
        rt.with_seq(|seq| seq.batch_root_at(settle_op)),
        receipt.batch_root
    );
    // 资金转移：赢家 payout note + rake 分账 note
    assert_eq!(balance(&w1), u128::from(AWARD), "winner payout note");
    let treasury = rt.treasury_key().public_bytes();
    let operator = rt.operator_key().public_bytes();
    assert_eq!(balance(&treasury), u128::from(TREASURY_OUT));
    assert_eq!(balance(&operator), u128::from(OPERATOR_OUT));
    // 手不可重放（同 binding 二次 Settle 必拒——sequencer settled_bindings）
    assert_ne!(receipt.hand_binding, [0u8; 32]);

    // 软确认事件载荷：soft（每帧）+ proven（批次后）两级齐备
    let events = events.lock().unwrap();
    assert!(
        events.iter().any(|(_, _, _, level)| level == "soft"),
        "soft-level events emitted per frame"
    );
    let proven_event = events
        .iter()
        .find(|(frame, _, _, level)| *frame == settle_op && level == "proven")
        .expect("proven-level event for settle op");
    let (frame, root_hex, watermark, _) = proven_event;
    assert_eq!(*frame, settle_op);
    assert!(root_hex.starts_with("0x") && root_hex.len() == 66, "state_root_hex format");
    assert!(*watermark >= settle_op, "watermark covers settle op");
    drop(events);

    // ===== (c) 提现闭环：finality 门放行 → mock pay → mark_paid =====
    let request_id = {
        let mut r = [0u8; 32];
        r[0] = 0x5A;
        r
    };
    rt.request_withdrawal(&wallets[1], AWARD, request_id, [0xEE; 32])
        .expect("finalized REAL withdrawal enqueued");
    assert_eq!(rt.custody.lock().unwrap().queued_withdrawals(), 1);
    assert_eq!(balance(&w1), 0, "payout note burned");
    let paid = process_withdrawals_once(rt);
    assert_eq!(paid, 1, "one payout executed");
    assert_eq!(rt.custody.lock().unwrap().queued_withdrawals(), 0);
    let mock_paid = mock.paid();
    assert_eq!(mock_paid.len(), 1);
    assert_eq!(mock_paid[0].0, request_id);
    assert_eq!(mock_paid[0].1, AWARD);
    // 幂等重复申请（同 id 同载荷）不冲突、不重复打款——note 已烧毁，
    // 二次申请在"无 exact 面额 note"处拒绝
    rt.request_withdrawal(&wallets[1], AWARD, request_id, [0xEE; 32])
        .expect_err("note already burned — second request has no note");
    assert_eq!(process_withdrawals_once(rt), 0);

    // ===== (d) 对账：零差异 → 储备少记注入 → 告警触发 =====
    let report = reconcile_once(rt).expect("first reconciliation");
    assert_eq!(report.delta, 0, "balanced: issued == snapshot + paid-back");
    assert_eq!(
        u64::try_from(report.issued_real_total).unwrap(),
        GROSS_POT,
        "issued = live(52) + burned(998)"
    );
    assert_eq!(
        u64::try_from(report.pending_withdrawal_total).unwrap(),
        0,
        "no queued withdrawals after payout"
    );
    // 注入：**真·少记储备**（托管覆盖不了已发行 REAL）→ 差异为负 → ERROR
    // 计数。注意回冲项：`reserved_effective = snapshot + paid-back`，所以要
    // 造赤字必须把 snapshot 压到 `issued − paid-back` 以下——旧断言写死的
    // `set_reserve(100)` 得到的是 +48 **超额**（不是赤字），只是那时 delta != 0
    // 一律 ERROR 才碰巧通过（见 [`reconcile_once`] 的分级口径）。这里按快照
    // 实际读数算，场景前后若多出烧币/打款也不会悄悄失配。
    let mismatch_before = rt.metrics.counter("reconciliation_mismatch_total");
    let covered_by_paid_back = report.paid_out_total;
    let need_on_chain = report
        .issued_real_total
        .saturating_sub(covered_by_paid_back); // 必须由链上余额盖住的那块发行
    assert!(need_on_chain > 42, "scenario must leave on-chain coverage, got {need_on_chain}");
    mock.set_reserve(need_on_chain - 42);
    let bad = reconcile_once(rt).expect("second reconciliation");
    assert_eq!(bad.delta, -42, "少记 42 wei → 赤字 −42（不是超额）");
    assert!(bad.delta < 0, "under-reserved custody must read as a deficit");
    assert!(
        rt.metrics.counter("reconciliation_mismatch_total") > mismatch_before,
        "mismatch alert counter must fire (M7-ACC-4)"
    );
    // 反向：托管**多于** REAL 发行（超额）→ 数额照登但不算 mismatch。
    let mismatch_after = rt.metrics.counter("reconciliation_mismatch_total");
    mock.set_reserve(need_on_chain + 42);
    let surplus = reconcile_once(rt).expect("third reconciliation");
    assert_eq!(surplus.delta, 42, "等额超额 → delta +42");
    assert!(surplus.delta > 0, "over-funded reserve reads as a surplus");
    assert_eq!(
        rt.metrics.counter("reconciliation_mismatch_total"),
        mismatch_after,
        "surplus is reported, not paged as custody shortfall"
    );
    assert!(
        rt.metrics.counter("reconciliation_surplus_total") > 0,
        "surplus must be counted under its own metric"
    );
    // ===== (e) 托管覆盖门见下方独立测试 =====
    // `custody_coverage_gate_refuses_before_burn`：这里不便再叠一步——本场景
    // 用全局 runtime 单例 + REAL 资产类（§5.4 finality 门依赖批次证明进度），
    // 覆盖门的拒绝会被 finality 门抢先在并发跑全量测试时（实测 op 9 未进已证
    // 批次，水位 7），断言就变成测调度顺序而不是测钱的安全性。
    assert!(runtime().is_some());
}

/// dev faucet（发现 5/11 统一通道，e2e 语料线 M3-2）：PLAY 面直铸
/// owner 可见余额 note、重复领取靠 nonce 区分幂等键、REAL 面拒绝
/// （绝不无储备铸 REAL）。局部 build_for_test 实例——不触全局单例，
/// 与上方场景测试无 OnceLock 争用。
/// 钱损回归（2026-10-09 实测）：提现的**托管覆盖门必须在烧 note 之前**拒绝。
///
/// 线上现象：某钱包 7,000 chips 申请出金 → note 受理瞬间销毁并入托管队列 →
/// 打款腿被"桥里没这么多钱"（`bridge reserve … wei < payout … wei`）确定性拒绝
/// → 5 次重试后死信，重启后连队列记录都没留下（托管队列纯内存），筹码已烧、
/// 钱未付。储备不足不是重试能解决的中转错误，所以它是**受理条件**。
///
/// 用局部 runtime + PLAY 资产类跑：PLAY 豁免 §5.4 finality 门（见
/// `burn_and_enqueue`），因此不依赖批次证明进度，断言只测钱的安全性。
///
/// 暂时 #[ignore]（2026-10-09）：`request_withdrawal` 的 note 查找走的是
/// **全局 runtime 单例**的资产类口径（报错固定为 "no exact N-wei REAL note"），
/// 局部 build_for_test 实例铸的 note 它不认，所以覆盖门在这条路径上根本走不到。
/// → 已解除（2026-10-10）：`AppchainRuntime::request_withdrawal` 改为按
/// `self.config.asset_class` 选面，覆盖门抽成
/// `runtime::ensure_custody_coverage`（与 HTTP 受理共用同一段判据），
/// PLAY 局部实例因此能真正走到门口。
#[test]
fn custody_coverage_gate_refuses_before_burn() {
    use super::payout_journal::{journal_path, paid_ids};
    use super::runtime::build_for_test;

    let wal = "/tmp/texas-appchain-coverage-test";
    let _ = std::fs::remove_dir_all(wal);
    let mock = Arc::new(MockVaultProvider::new());
    let config = AppchainConfig {
        enabled: true,
        wal_dir: wal.into(),
        sequencer_seed: [0x5E; 32],
        attestor_seed: [0xA7; 32],
        asset_class: AssetClass::Play,
        treasury_bps: 2_000,
        provider: "mock".into(),
        poll_ms: 200,
        reconcile_secs: 300,
        prove_timeout_secs: 900,
        rake_bps: 500,
        rake_cap: 1_000,
    };
    let rt = build_for_test(
        config,
        Arc::clone(&mock) as Arc<dyn super::bridge::VaultProvider>,
    );

    let wallet = [0xC1u8; 32];
    let owner = keys::owner_key_of(&wallet).public_bytes();
    let amount: u64 = 1_000;
    // 用存款桥铸 note（不是 faucet）：桥按 runtime 的资产类铸币，
    // 铸出来的就是 `spendable_notes` 会认的那一类；faucet 走的是另一套
    // owner 可见余额路径，在这里会撞上"no exact note"而测不到覆盖门。
    mock.push_deposit(deposit_event(0x7C, wallet, amount));
    assert_eq!(
        process_deposits_once(&rt).expect("deposit bridge run"),
        1,
        "fixture deposit minted one note"
    );
    // 直接数 owner 名下的 note：`note_balance_wei` 读的是全局 runtime 单例
    // （REST 侧口径），本测试故意用局部实例，不碰那个单例。
    let live_notes = || -> Vec<u64> {
        rt.with_seq(|seq| {
            seq
                .state()
                .notes
                .values()
                .filter(|e| e.note.owner == owner)
                .map(|e| e.note.amount)
                .collect()
        })
    };
    assert_eq!(live_notes(), vec![amount], "fixture note present");

    // 储备差一wei → 受理前拒绝，且拒绝必须"三不动"：note 不烧、队列不入、链上不打。
    mock.set_reserve(u128::from(amount) - 1);
    let mut short_id = [0u8; 32];
    short_id[0] = 0x5B;
    let err = rt
        .request_withdrawal(&wallet, amount, short_id, [0xEF; 32])
        .expect_err("one wei of missing reserve must be refused at intake");
    assert!(
        err.contains("托管储备不足"),
        "intake refusal must name the custody-coverage reason, got: {err}"
    );
    assert_eq!(
        live_notes(),
        vec![amount],
        "a refused withdrawal must NOT burn the note"
    );
    assert!(
        !rt.with_seq(|seq| seq.state().withdrawal_ids.contains(&short_id)),
        "a refused request must not be recorded as accepted (its idempotency key stays free)"
    );
    assert_eq!(rt.custody.lock().unwrap().queued_withdrawals(), 0, "no queued payout");
    assert!(mock.paid().is_empty(), "no payout executed");

    // 补齐储备 → 同一余额正常受理，烧 note 只发生在受理之后；打款后流水落盘。
    mock.set_reserve(u128::from(amount));
    let mut ok_id = [0u8; 32];
    ok_id[0] = 0x5C;
    rt.request_withdrawal(&wallet, amount, ok_id, [0xEF; 32])
        .expect("covered request is accepted once reserve suffices");
    assert_eq!(
        rt.custody.lock().unwrap().queued_withdrawals(),
        1,
        "the accepted request is what queues the payout (burn happens at intake, after coverage)"
    );
    assert_eq!(process_withdrawals_once(&rt), 1, "payout executes");
    assert_eq!(mock.paid().len(), 1, "exactly one payout");
    let ids = paid_ids(wal);
    assert!(
        ids.contains(&ok_id),
        "the payout must be durable in the journal (this is what the startup audit diffs against)"
    );

    // 启动审计口径：已打款的不再告警；把流水删掉就该点名这一笔。
    assert_eq!(super::payout_journal::audit_unpaid(&rt), 0, "paid → nothing owed");
    let _ = std::fs::remove_file(journal_path(wal));
    assert_eq!(
        super::payout_journal::audit_unpaid(&rt),
        1,
        "an accepted withdrawal with no journal line must be named as accepted-but-unpaid"
    );

    // 负债必须**带着可重放的材料**回来：note 已被销毁，但 provenance 仍可从
    // `note_origins`（消费后保留）重建——这正是旧注释里"尚未验证"的那一步，
    // 没有它就没有任何自动补付的可能（payout_journal::rehydrate_unpaid）。
    let owed = super::payout_journal::unpaid_obligations(&rt);
    assert_eq!(owed.len(), 1, "the burned-but-unrecorded payout is one obligation");
    let ob = &owed[0];
    assert_eq!(ob.request_id, ok_id);
    assert_eq!(ob.amount, amount, "obligation size is the burned note face value");
    assert!(
        ob.provenance.is_some(),
        "provenance must survive note destruction, otherwise the custody ledger can never \
         be re-fed and the money is unpayable by construction"
    );

    // 处置门（同进程场景）：托管账已经认识这张单 → **绝不重复入队**。
    // 重启场景下托管账是空的、走 requeue 分支；这里钉的是更危险的那一侧——
    // 自动重付的实现若不加这道门，就会给一笔已付的款再排一次队。
    let report = super::payout_journal::rehydrate_unpaid(&rt);
    assert!(report.requeued.is_empty(), "custody already holds this request → no re-queue");
    assert_eq!(report.quarantined, vec![ok_id]);
    assert_eq!(report.owed_wei, u128::from(amount));
    assert_eq!(
        rt.custody.lock().unwrap().queued_withdrawals(),
        0,
        "rehydrate must not put a paid withdrawal back in the pay queue"
    );
    assert_eq!(mock.paid().len(), 1, "exactly one payout executed, ever");

    let _ = std::fs::remove_dir_all(wal);
}

/// 自动重付的资格判定：只有**不会移动真钱**的打款腿能被自动重放。
///
/// `L1Bridge.payoutNative` 没有 request_id 幂等键，所以这条判定的缺省必须是
/// "能动真钱"（保守 → 只告警）。provider 想享受自愈，就得显式声明自己是账本腿。
#[test]
fn only_ledger_only_payout_legs_are_eligible_for_auto_repay() {
    use crate::starknet::appchain::bridge::{DepositEvent, VaultProvider};
    use std::sync::atomic::{AtomicBool, Ordering};

    /// 未覆写 `payout_moves_real_funds` 的 provider：走 trait 缺省。
    struct DefaultProvider {
        real: AtomicBool,
    }
    impl VaultProvider for DefaultProvider {
        fn poll_deposits(&self, _last_seq: u64) -> Result<Vec<DepositEvent>, String> {
            Ok(vec![])
        }
        fn pay_withdrawal(
            &self,
            _payout_address: &[u8; 32],
            _amount: u64,
            _request_id: &[u8; 32],
        ) -> Result<[u8; 32], String> {
            Err("not part of this test".into())
        }
        fn reserve_snapshot(&self) -> Result<u128, String> {
            Ok(0)
        }
    }

    let mock = MockVaultProvider::new();
    assert!(
        !mock.payout_moves_real_funds(),
        "the in-process mock never leaves the ledger, so it is eligible for auto-repay"
    );
    let fresh: DefaultProvider = DefaultProvider {
        real: AtomicBool::new(false),
    };
    assert!(
        fresh.payout_moves_real_funds(),
        "a provider that says nothing is treated as capable of moving real funds (fail-closed)"
    );
}

#[test]
fn dev_faucet_credits_play_and_refuses_real() {
    use super::runtime::{build_for_test, faucet_submit};

    let mock = Arc::new(MockVaultProvider::new());
    let play_config = AppchainConfig {
        enabled: true,
        wal_dir: "/tmp/texas-appchain-faucet-test".into(),
        sequencer_seed: [0x5E; 32],
        attestor_seed: [0xA7; 32],
        asset_class: AssetClass::Play,
        treasury_bps: 2_000,
        provider: "mock".into(),
        poll_ms: 200,
        reconcile_secs: 300,
        prove_timeout_secs: 900,
        rake_bps: 500,
        rake_cap: 1_000,
    };
    let rt =
        build_for_test(play_config.clone(), Arc::clone(&mock) as Arc<dyn super::bridge::VaultProvider>);

    let wallet = [0xA1u8; 32];
    // 首铸：owner 名下出现对应 PLAY 余额 note（无桌绑定）。
    let frame = faucet_submit(&rt, wallet, 5_000, 7).expect("PLAY 面铸入成功");
    let owner = super::keys::owner_key_of(&wallet).public_bytes();
    let found = rt.with_seq(|seq| {
        seq.state()
            .notes
            .values()
            .any(|e| {
                e.note.owner == owner
                    && e.note.asset_class == AssetClass::Play
                    && e.note.amount == 5_000
                    && e.note.table_id.is_none()
            })
    });
    assert!(found, "faucet 后 owner 应有 PLAY 余额 note（frame={frame}）");

    // 同钱包同额度重复领取（nonce=0 → 时间派生 deposit_id）不撞幂等键。
    faucet_submit(&rt, wallet, 5_000, 0).expect("重复领取成功（nonce 区分）");

    // 零额仍走同一路径（Operation::Deposit amount=0 由 sequencer 裁决——
    // 这里只钉 faucet 层不 panic；拒绝语义归 sequencer）。
    let _ = faucet_submit(&rt, wallet, 0, 9);

    // REAL 面：拒绝（绝不无储备铸 REAL）。
    let real_config = AppchainConfig {
        asset_class: AssetClass::Real,
        ..play_config
    };
    let rt_real = build_for_test(real_config, Arc::clone(&mock) as Arc<dyn super::bridge::VaultProvider>);
    let err = faucet_submit(&rt_real, wallet, 5_000, 7).unwrap_err();
    assert!(err.contains("REAL"), "{err}");
}

/// 与 `crate::withdrawal::burn_and_enqueue` 同构的烧币（PLAY note 版，测试
/// 直投 sequencer，不经 REST/托管队列）。
#[cfg(test)]
fn burn_play_note(
    rt: &super::runtime::AppchainRuntime,
    wallet: &[u8; 32],
    amount: u64,
    request_id: [u8; 32],
) {
    let key = super::keys::owner_key_of(wallet);
    let secret = super::keys::spend_secret_of(wallet);
    let owner = key.public_bytes();
    let note = rt
        .with_seq(|seq| {
            seq.state().notes.values().find(|e| {
                e.note.owner == owner
                    && e.note.amount == amount
                    && e.note.table_id.is_none()
                    && e.note.asset_class == AssetClass::Play
            })
            .map(|e| e.note.clone())
        })
        .expect("owner 名下应有该面额的 PLAY 余额 note");
    let draft = poker_appchain::ops::Operation::WithdrawRequest {
        spend: poker_appchain::settlement::SpendAuth {
            commitment: [0; 32],
            nullifier: [0; 32],
            sig: poker_appchain::keys::EcdsaSig { bytes: [0; 64] },
        },
        note: note.clone(),
        request_id,
        payout_recipient: [0xEE; 32],
    };
    let effect = draft.effect_digest();
    let nf = poker_appchain::felt::felt_to_bytes32(&note.nullifier(&secret));
    let d = poker_appchain::keys::spend_digest(
        &note.commitment_bytes(),
        &nf,
        poker_appchain::ops::scope::WITHDRAW,
        &effect,
    );
    rt.submit_operation(poker_appchain::ops::Operation::WithdrawRequest {
        spend: poker_appchain::settlement::SpendAuth {
            commitment: note.commitment_bytes(),
            nullifier: nf,
            sig: key.sign(&d),
        },
        note,
        request_id,
        payout_recipient: [0xEE; 32],
    })
    .expect("PLAY note 烧毁应被 sequencer 接受");
}

/// 对账口径回归（2026-10-09 dev 实录 `issued 3000 chips vs reserved 2100
/// chips → delta -900 chips` 的 ERROR）：**PLAY 提现烧毁绝不进 REAL 发行**。
///
/// 复盘事实（逐帧读 dev WAL /tmp/texas-appchain/sequencer.wal：首读 121 帧，
/// 三十分钟后涨到 152 帧）：桌面资产类 PLAY，38 笔 Deposit **全是 PLAY**、
/// 账上 0 张 REAL note，4 笔 WithdrawRequest 烧的也全是 PLAY note（累计
/// 10,000 chips）；储备是 L1Bridge 的真实余额（首读时 2.1 MON = 5,900 chips
/// 充值 − 3,800 chips 打款）。旧实现把只筛 REAL 的存续侧和不筛类的
/// `state.burned` 整表毛额相加，于是"REAL 发行"等于**历次 PLAY 提现毛额**，
/// ERROR 的数额随提现线性膨胀（烧毁 3,000 chips 时报 −900，涨到 10,000
/// chips 时报 −7,900）——跟托管动没动过无关。账上其实一枚 REAL 筹码都没有。
///
/// 本测试钉三件事：(a) PLAY 烧毁与 dev 无锚铸出都不再产生假 mismatch；
/// (b) 真·托管赤字（REAL 发行 > 储备）仍然 ERROR；(c) 超额/敞口数额照登，
/// 绝不静默归零。
#[test]
fn reconcile_keeps_play_burns_out_of_real_issuance() {
    use super::runtime::{build_for_test, faucet_submit};

    let mock = Arc::new(MockVaultProvider::new());
    let play_config = AppchainConfig {
        enabled: true,
        wal_dir: "/tmp/texas-appchain-reconcile-play-test".into(),
        sequencer_seed: [0x5E; 32],
        attestor_seed: [0xA7; 32],
        asset_class: AssetClass::Play,
        treasury_bps: 2_000,
        provider: "mock".into(),
        poll_ms: 200,
        reconcile_secs: 300,
        prove_timeout_secs: 900,
        rake_bps: 500,
        rake_cap: 1_000,
    };
    let rt = build_for_test(
        play_config.clone(),
        Arc::clone(&mock) as Arc<dyn super::bridge::VaultProvider>,
    );

    // 1) 链上充值 1000 → PLAY 桌面铸 PLAY（存款桥跟随桌面配置），储备 +1000。
    let wallet = [0xA1u8; 32];
    mock.push_deposit(deposit_event(1, wallet, 1_000));
    assert_eq!(process_deposits_once(&rt).expect("存款桥一轮"), 1);
    let owner = keys::owner_key_of(&wallet).public_bytes();
    assert!(
        rt.with_seq(|seq| {
            seq.state().notes.values().any(|e| {
                e.note.owner == owner
                    && e.note.asset_class == AssetClass::Play
                    && e.note.amount == 1_000
            })
        }),
        "PLAY 桌面存款桥铸的应是 PLAY note"
    );

    // 2) 未烧毁：REAL 发行 0，储备多于发行 = 结构性超额（不是背离）。
    let before = reconcile_once(&rt).expect("对账一轮");
    assert_eq!(before.issued_real_total, 0, "PLAY 桌面没有 REAL 负债");
    assert_eq!(before.live_play_total, 1_000);
    assert_eq!(before.unbacked_live_total, 0, "储备 1000 覆盖存续 PLAY 1000");
    assert_eq!(before.delta, 1_000, "超额数额照登（不归零）");
    assert_eq!(
        rt.metrics.counter("reconciliation_mismatch_total"),
        0,
        "超额不得算作托管背离 ERROR"
    );

    // 3) 提现烧毁这张 PLAY note —— 旧口径在这里把 1000 记成 REAL 发行。
    burn_play_note(&rt, &wallet, 1_000, [0x5A; 32]);
    let after = reconcile_once(&rt).expect("烧毁后对账");
    assert_eq!(after.issued_real_total, 0, "PLAY 烧毁绝不进 REAL 发行（旧值 1000）");
    assert_eq!(after.burned_real_total, 0, "REAL 销毁毛额归位");
    assert_eq!(after.burned_play_total, 1_000, "PLAY 销毁毛额进 PLAY 侧");
    assert_eq!(after.live_play_total, 0);
    assert_eq!(after.delta, 1_000);
    assert_eq!(
        rt.metrics.counter("reconciliation_mismatch_total"),
        0,
        "烧 PLAY note 不触发 mismatch ERROR（旧实现在此假报警）"
    );
    assert!(
        rt.metrics.counter("reconciliation_surplus_total") > 0,
        "超额走自己的计数，不混进 mismatch"
    );

    // 4) dev faucet 无锚铸出：敞口单列标注，REAL 恒等式不动。
    faucet_submit(&rt, [0xB2u8; 32], 5_000, 7).expect("dev faucet PLAY 铸入");
    let granted = reconcile_once(&rt).expect("dev 铸出后对账");
    assert_eq!(granted.issued_real_total, 0, "dev 无锚铸出不进 REAL 发行");
    assert_eq!(granted.live_play_total, 5_000);
    assert_eq!(
        granted.minted_play_total,
        6_000,
        "累计 PLAY 铸出 = 存款桥 1000 + faucet 5000"
    );
    assert_eq!(
        granted.unbacked_live_total, 4_000,
        "存续 5000 − 储备 1000 = 无托管锚敞口（照登，不归零）"
    );
    assert_eq!(granted.delta, 1_000);
    assert_eq!(
        rt.metrics.counter("reconciliation_mismatch_total"),
        0,
        "dev 垫资/无锚铸出不产生假 ERROR"
    );
    assert!(
        rt.metrics.counter("custody_unbacked_live_reports_total") > 0,
        "dev 无锚敞口必须另行计数落日志（不静默、不并入 REAL 差异）"
    );

    // 5) 真背离仍然要响：REAL 桌面同一笔充值铸 REAL，抽走储备 → 赤字 ERROR。
    let real_config = AppchainConfig {
        asset_class: AssetClass::Real,
        ..play_config
    };
    let rt_real = build_for_test(
        real_config,
        Arc::clone(&mock) as Arc<dyn super::bridge::VaultProvider>,
    );
    assert_eq!(process_deposits_once(&rt_real).expect("REAL 桌面存款桥"), 1);
    let balanced = reconcile_once(&rt_real).expect("REAL 对账");
    assert_eq!(balanced.issued_real_total, 1_000, "REAL 桌面存款桥铸 REAL");
    assert_eq!(balanced.delta, 0, "1:1 托管对平");
    mock.set_reserve(300); // 托管被抽走 700（无对应销毁 = 真背离）
    let deficit_before = rt_real.metrics.counter("reconciliation_mismatch_total");
    let broke = reconcile_once(&rt_real).expect("赤字对账");
    assert_eq!(broke.delta, -700, "已发行 REAL > 有效储备 → 赤字");
    assert!(broke.issued_real_total > broke.reserved_effective);
    assert_eq!(
        rt_real.metrics.counter("reconciliation_mismatch_total"),
        deficit_before + 1,
        "真背离必须计入 mismatch（ERROR 级别不降级）"
    );
}
