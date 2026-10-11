//! 打款流水（durable "已打款"证据）。
//!
//! # 为什么需要这个文件
//! note 账本是持久的（启动走 `Sequencer::replay`），**托管队列却不是**：
//! `CustodyLedger` 的 `withdrawals`/`paid` 只在内存里，`LedgerState` 也只有
//! `withdrawal_ids`（已受理）而没有"已打款"集合。于是一次重启就把
//! "note 已烧 / 钱未打"的中间态**连同它的记录一起抹掉**——
//! 2026-10-09 实测：某钱包 7,000 chips 的提现被 `bridge reserve … < payout …`
//! 连拒 5 次进入死信，重启后队列空、日志无一行提及这笔提现，筹码已销毁而
//! 链上从未付款，事后连"该找谁补"都查不出来。这是钱损里最坏的一类：不可见。
//!
//! 本模块补上缺失的那一半事实：**每笔真正打出去的款都落一行 JSONL**
//! （`<wal_dir>/payouts.jsonl`，与 note 账本同目录、同一持久性假设）。
//! 有了它，"已受理但未打款"就是一条可计算的差集
//! （链上 WithdrawRequest − 流水里的 request_id），启动时逐条 ERROR 告警。
//!
//! # 自动重付的边界（[`rehydrate_unpaid`]）
//! 差集算出来之后，"要不要自动补付"取决于打款腿会不会移动真钱：
//! mock / `MONAD_PAYOUT_MODE=simulate` 的腿只推账本，重复执行无双花风险，
//! 启动时直接把负债重新入队让执行器自愈（dev 与演示环境因此不再需要人工）。
//! 真实腿（`L1Bridge.payoutNative`）**没有 request_id 幂等键**，而"tx 已上链、
//! 流水行还没落盘"之间有一窄窗——在那里自动重付就是双花，所以一律只点名告警、
//! 交人工：**重复打款比漏打款更贵**，这条不放松。
//! provenance 对已烧 note 是否仍可查已在钉扎的 `appchain-sdk-v0.1`
//! （`sequencer.rs:1444` + `note_origins` 消费后保留）读码确认。
#![allow(dead_code)] // 差集/读侧 API 供启动审计与后续 ops 工具消费

use std::collections::HashSet;
use std::io::Write as _;
use std::path::{Path, PathBuf};

use poker_appchain::ops::Operation;
use poker_appchain::vault::WithdrawalRequest;

use super::runtime::AppchainRuntime;

/// 流水文件名（挂在 `config.wal_dir` 下，与 note WAL 同生共死）。
pub const PAYOUT_JOURNAL_FILE: &str = "payouts.jsonl";

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PaidEntry {
    /// 提现幂等键（= 链上 WithdrawRequest.request_id）。
    pub request_id: String,
    /// 打款回执（真实链上 tx 或模拟腿的标记哈希，按 simulated 区分）。
    pub tx_hash: String,
    /// 打款金额（wei）。
    pub amount: u64,
    /// 打款腿是否本地模拟（`PayoutMode::Simulate`）——绝不伪装成链上回执。
    #[serde(default)]
    pub simulated: bool,
    /// 受理时刻（unix ms）。
    pub paid_at_ms: u64,
}

pub fn journal_path(wal_dir: &str) -> PathBuf {
    Path::new(wal_dir).join(PAYOUT_JOURNAL_FILE)
}

/// 32 字节的定长小写 hex（无 0x），与 crate 内其它 hex 口径一致。
pub fn hex32(b: &[u8; 32]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn unhex32(s: &str) -> Option<[u8; 32]> {
    let s = s.strip_prefix("0x").unwrap_or(s);
    if s.len() != 64 {
        return None;
    }
    let mut out = [0u8; 32];
    for (i, byte) in out.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&s[i * 2..i * 2 + 2], 16).ok()?;
    }
    Some(out)
}

/// 追加一行打款流水（读回时按 request_id 去重，最后一次写为准）。
///
/// 失败**不阻断打款**：钱已经在链上付出去了，这里报错只能降级为 ERROR 日志
/// （但必须报——流水缺行意味着下次重启这笔会被当成"未打款"而误告警）。
pub fn record_paid(rt: &AppchainRuntime, request_id: &[u8; 32], entry: &PaidEntry) {
    let path = journal_path(&rt.config.wal_dir);
    if let Some(dir) = path.parent() {
        if let Err(e) = std::fs::create_dir_all(dir) {
            tracing::error!(
                "[payout-journal] cannot create {} for withdrawal {}: {e}",
                dir.display(),
                hex32(request_id)
            );
            return;
        }
    }
    let line = match serde_json::to_string(entry) {
        Ok(l) => l,
        Err(e) => {
            tracing::error!("[payout-journal] serialize failed for {}: {e}", hex32(request_id));
            return;
        }
    };
    match std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        Ok(mut f) => {
            if let Err(e) = writeln!(f, "{line}").and_then(|_| f.flush().map_err(|e| e)) {
                tracing::error!(
                    "[payout-journal] append failed for {}: {e}",
                    hex32(request_id)
                );
            }
        }
        Err(e) => tracing::error!(
            "[payout-journal] open {} failed: {e}",
            path.display()
        ),
    }
}

/// 读回全部已打款 request_id（文件不存在 = 空集，正常首启状态）。
pub fn paid_ids(wal_dir: &str) -> HashSet<[u8; 32]> {
    let path = journal_path(wal_dir);
    let mut set = HashSet::new();
    let Ok(text) = std::fs::read_to_string(&path) else {
        return set;
    };
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        match serde_json::from_str::<PaidEntry>(line) {
            Ok(e) => {
                if let Some(id) = unhex32(&e.request_id) {
                    set.insert(id);
                }
            }
            Err(err) => tracing::warn!(
                "[payout-journal] skipping unparseable line in {}: {err}",
                path.display()
            ),
        }
    }
    set
}

/// 一条「链上已受理（note 已销毁）但流水里没有打款记录」的资金负债。
///
/// 事实来源是**帧链本身**（`Operation::WithdrawRequest` 携带 note 与
/// `payout_recipient`），所以它天然持久——本结构只是把差集读出来，不另建
/// 一本账。`burn_op` 让人工处置时能直接定位到销毁那一步。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Obligation {
    pub request_id: [u8; 32],
    /// 应打款额（wei，= 被烧 note 面额）。
    pub amount: u64,
    pub payout_address: [u8; 32],
    /// 烧毁所在帧链序号。
    pub burn_op: u64,
    pub asset_class: poker_appchain::note::AssetClass,
    /// 重建出的托管入队材料（note 已被销毁，但 `note_origins` 消费后保留，
    /// 所以 provenance 对已烧 note 依然可查——2026-10-09 在钉扎版本
    /// `appchain-sdk-v0.1`（`sequencer.rs:1444`）读码确认，不是推测）。
    pub provenance: Option<poker_appchain::real_policy::WithdrawalProvenance>,
    pub finality: poker_appchain::real_policy::FinalityEvidence,
}

/// 纯读：链上已受理 − 流水已打款 = 负债清单（不做任何处置、不打告警）。
pub fn unpaid_obligations(rt: &AppchainRuntime) -> Vec<Obligation> {
    let paid = paid_ids(&rt.config.wal_dir);
    rt.with_seq(|seq| {
        let finality = seq.finality_evidence();
        seq.chain()
            .iter()
            .filter_map(|f| match &f.frame.op {
                Operation::WithdrawRequest {
                    request_id,
                    note,
                    payout_recipient,
                    ..
                } => Some((f.frame.index, *request_id, note.clone(), *payout_recipient)),
                _ => None,
            })
            .filter(|(_, request_id, ..)| !paid.contains(request_id))
            .map(|(burn_op, request_id, note, payout_recipient)| Obligation {
                request_id,
                amount: note.amount,
                payout_address: payout_recipient,
                burn_op,
                asset_class: note.asset_class,
                provenance: seq.withdrawal_provenance(&note),
                finality: finality.clone(),
            })
            .collect()
    })
}

/// 逐条点名告警（request_id / 金额 / 收款地址），因为这类缺口在
/// note 账本里表现为"余额已烧毁"，用户侧只剩一个再也变不回来的 0。
fn alert_unpaid(rt: &AppchainRuntime, o: &Obligation, reason: &str) {
    tracing::error!(
        "[payout-journal] ACCEPTED-BUT-UNPAID withdrawal {} ({} wei → {}, burned at op {}): \
         {reason} note 已销毁而流水无打款记录——重复打款比漏打款更贵，本次不自动重付；\
         人工确认后用同一 request_id 打款，并追加一行到 {}",
        hex32(&o.request_id),
        o.amount,
        hex32(&o.payout_address),
        o.burn_op,
        journal_path(&rt.config.wal_dir).display(),
    );
}

/// 启动审计：链上已受理的 WithdrawRequest − 流水已打款 = **钱该付而没付**。
///
/// 只读 + 告警，不改状态（处置见 [`rehydrate_unpaid`]）。返回告警条数。
pub fn audit_unpaid(rt: &AppchainRuntime) -> usize {
    let obligations = unpaid_obligations(rt);
    let alerts = obligations.len();
    for o in &obligations {
        alert_unpaid(rt, o, "startup audit:");
    }
    if alerts > 0 {
        tracing::error!(
            "[payout-journal] startup audit: {alerts} accepted-but-unpaid withdrawal(s) — \
             these are real money obligations, not log noise"
        );
    }
    alerts
}

/// [`rehydrate_unpaid`] 的处置结果。
#[derive(Debug, Default)]
pub struct RehydrateReport {
    /// 重新入队、交给打款执行器的负债（仅限**不会移动真钱**的打款腿）。
    pub requeued: Vec<[u8; 32]>,
    /// 只告警不入队的负债（真实打款腿 / 材料不全 / 托管账拒绝）。
    pub quarantined: Vec<[u8; 32]>,
    /// 扫描到的负债总额（wei，含已重新入队部分）。
    pub owed_wei: u128,
}

/// 启动处置：把"已受理未打款"的负债从**只有日志**升级成**要么自动补付、
/// 要么显式隔离**。
///
/// 2026-10-09 的原始故障形态：托管队列是内存态，一次重启就把
/// "note 已烧 / 钱未付"连记录一起抹掉，用户余额变成再也变不回来的 0，
/// 事后连"该找谁补"都查不出来。`audit_unpaid` 只解决了"看得见"，
/// 这一层解决"能不能自己好起来"：
///
/// - [`VaultProvider::payout_moves_real_funds`] 为 `false`（mock /
///   `MONAD_PAYOUT_MODE=simulate`）→ 重新入队。这类腿重复执行**不移动真钱**，
///   自动补付没有双花风险，dev 与演示环境因此能自愈。
/// - 为 `true`（真实 `L1Bridge.payoutNative`）→ **不自动重付**。该函数没有
///   request_id 幂等键（`contracts/monad/src/L1Bridge.sol:153`），"已上链但
///   流水未落盘"的那一窄窗里自动重付就是双花。逐条 ERROR 点名 +
///   `withdrawal_unpaid_quarantined_total` 指标，交人工确认。
///
/// 两条路径都不静默改 note、不重铸筹码：烧毁事实留在帧链里，补的是**打款腿**。
#[must_use]
pub fn rehydrate_unpaid(rt: &AppchainRuntime) -> RehydrateReport {
    let obligations = unpaid_obligations(rt);
    let real_leg = rt.provider.payout_moves_real_funds();
    let mut report = RehydrateReport::default();
    for o in obligations {
        report.owed_wei += u128::from(o.amount);
        // 托管账已认识这张单（同一进程内重复调用）→ 不重复入队。
        if rt
            .custody
            .lock()
            .expect("custody lock")
            .payout_amount_of(&o.request_id)
            .is_some()
        {
            tracing::info!(
                "[payout-journal] withdrawal {} already in the custody ledger — no rehydrate",
                hex32(&o.request_id)
            );
            report.quarantined.push(o.request_id);
            continue;
        }
        if real_leg {
            alert_unpaid(
                rt,
                &o,
                "provider pays on-chain and payoutNative has no request-id idempotency key —",
            );
            report.quarantined.push(o.request_id);
            continue;
        }
        let Some(provenance) = o.provenance else {
            alert_unpaid(
                rt,
                &o,
                "ledger provenance for the burned note is unavailable —",
            );
            report.quarantined.push(o.request_id);
            continue;
        };
        // enqueue 返回托管账内部引用的 &mut 结果，守卫必须先绑定再出作用域
        // （直接链式调用会把临时锁借给返回值）。
        let result = {
            let mut custody = rt.custody.lock().expect("custody lock");
            custody
                .enqueue_withdrawal(
                    WithdrawalRequest {
                        request_id: o.request_id,
                        payout_address: o.payout_address,
                        amount: o.amount,
                    },
                    provenance,
                    o.finality,
                )
                .map(|_| ())
                .map_err(|e| format!("{e}"))
        };
        match result {
            Ok(_) => {
                tracing::warn!(
                    "[payout-journal] RE-HYDRATED obligation {} ({} wei → {}, burned at op {}, {}) \
                     re-queued for payout — the provider leg is ledger-only, so a repeat pay \
                     cannot move real funds and auto-repay is safe",
                    hex32(&o.request_id),
                    o.amount,
                    hex32(&o.payout_address),
                    o.burn_op,
                    o.asset_class.name(),
                );
                report.requeued.push(o.request_id);
            }
            Err(e) => {
                // finality 门没过（REAL 且来源 op 未证明）等：如实隔离并说明
                // 拒绝原因，而不是假装补付成功。
                alert_unpaid(
                    rt,
                    &o,
                    &format!("custody refused the rehydrate enqueue ({e}) —"),
                );
                report.quarantined.push(o.request_id);
            }
        }
    }
    if !report.requeued.is_empty() {
        tracing::warn!(
            "[payout-journal] rehydrate: {} obligation(s) re-queued, {} quarantined, owed {} wei",
            report.requeued.len(),
            report.quarantined.len(),
            report.owed_wei
        );
    }
    report
}


/// 仅供测试：在临时目录里跑一遍"写 → 读回 → 去重"。
#[cfg(test)]
pub(crate) fn roundtrip_probe(wal_dir: &str, ids: &[[u8; 32]]) -> std::io::Result<()> {
    let path = journal_path(wal_dir);
    let mut f = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)?;
    for id in ids {
        let e = PaidEntry {
            request_id: hex32(id),
            tx_hash: hex32(id),
            amount: 1,
            simulated: true,
            paid_at_ms: 0,
        };
        writeln!(f, "{}", serde_json::to_string(&e).unwrap())?;
    }
    f.flush()
}

#[cfg(test)]
mod payout_journal_tests {
    use super::*;

    /// 流水读回 = 写过的 request_id 集合；缺失的就是"该付未付"的依据。
    #[test]
    fn journal_roundtrips_and_dedupes_by_request_id() {
        let dir = std::env::temp_dir().join(format!("pp-payout-journal-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("tmpdir");
        let wal = dir.to_str().unwrap();
        assert!(paid_ids(wal).is_empty(), "missing file reads as empty set");

        let a = [0xAAu8; 32];
        let b = [0xBBu8; 32];
        roundtrip_probe(wal, &[a, b, a]).expect("append");
        let set = paid_ids(wal);
        assert_eq!(set.len(), 2, "duplicate request_id collapses");
        assert!(set.contains(&a) && set.contains(&b));

        // 坏行只跳过，不炸整个读侧（日志会点名）。
        std::fs::OpenOptions::new()
            .append(true)
            .open(journal_path(wal))
            .and_then(|mut f| writeln!(f, "{{not json").and_then(|_| f.flush()))
            .expect("append junk");
        assert_eq!(paid_ids(wal).len(), 2, "unparseable line must not lose the good ones");

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// hex 编解码是 32 字节定长口径（写坏一次就会让某笔打款永远对不上号）。
    #[test]
    fn hex32_roundtrip_is_fixed_width() {
        let id = [0x01u8; 32];
        let s = hex32(&id);
        assert_eq!(s.len(), 64);
        assert_eq!(unhex32(&s), Some(id));
        assert_eq!(unhex32(&s[..62]), None, "wrong length must be rejected");
    }
}
