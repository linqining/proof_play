//! 结算回执注册表（D2/D3/D4：牌桌设计稿链上元数据下发，
//! `design/table/data-gaps-onchain.md`）。
//!
//! 三条结算出口（appchain / dual / legacy）的成功、拒绝与终局失败都在
//! 此落一条 [`HandSettleReceipt`]，供：
//!
//! - REST 证明通道 `/api/tables/:id/hands/:seq/proof` 的 `settlement` 段
//!   （T4「已上链结算」印章 / T6 托管提示）；
//! - WS `settlement_result` 实时广播（印章免刷新翻面，FAILED 可展开原因）；
//! - D2：starknet 出口成功后异步拉 `starknet_getTransactionReceipt`
//!   回填 `block_number` + `gas_fee`（STRK 十进制串）；链下/appchain 出口
//!   无 L1 receipt，两行由前端按空省略；
//! - D3：回执携带本手结算走的合约地址 + 验证者展示标签（以服务端下发
//!   为准，客户端 env 只留 fallback）；
//! - D4：`hand_binding` ↔ (table_id, hand_id) 映射的服务端权威落点
//!   （方案 1：texas 落 binding，客户端不再直查 gateway 过滤 table）。
//!
//! 注册表进程内有界（每桌 [`CAPACITY_PER_TABLE`] 条 FIFO）；重启即空与
//! history store 同语义（in-memory 看板）。
//!
//! ## dev/本地模式的"已结算"（诚实标注）
//!
//! 未配置 settlement/dual 合约时，链上提交腿无法真跑（owner 明确允许模拟
//! 跑不了的部分），但结算事实本身是真实的：终局对账、VM 证明、聚合摘要、
//! register/settle calldata 都已产出。这条终态以
//! [`SettleStatus::Settled`] + `exit = "legacy(dev)" | "dual(dev)"` +
//! [`HandSettleReceipt::simulated`] `= true` 落账，`tx_digests` 携带**域分离
//! 的合成标识**（[`simulated_settle_tx_hash`]，前 8 字节 `SIMSETT1`），
//! 与 [`super::appchain::monad_bridge::simulated_tx_hash`] 同一纪律：
//! 标识由本手 calldata 承诺确定性派生（任何人可重算核对），但前缀保证它
//! 永远不会被误读成可在浏览器查到的交易哈希。绝不静默假装上链。

use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};
use starknet::providers::Provider as _;

/// 每桌保留的结算回执条数。
pub const CAPACITY_PER_TABLE: usize = 200;

/// WS 事件名（`pokergame::actions::SETTLEMENT_RESULT` 的规范常量）。
pub const SETTLEMENT_RESULT_EVENT: &str = crate::pokergame::actions::SETTLEMENT_RESULT;

/// dev 模式合成结算标识的域标签（与打款腿 `SIM_TX_DOMAIN` 同纪律）。
pub const SIM_SETTLE_TX_DOMAIN: &[u8] = b"texas-settle.dev-simulated.v1";
/// 合成标识前缀标记（8 字节 ASCII）：占位真实 tx 哈希的前 8 字节，使它
/// 既是合法的 32 字节 0x-hex、又不可能与链上交易同值、且可被判别。
const SIM_SETTLE_TX_TAG: [u8; 8] = *b"SIMSETT1";

/// 结算出口标签（[`HandSettleReceipt::exit`] 的取值域）。
///
/// 无后缀三个值是"提交腿真跑过"的出口；`(dev)` 后缀是**同一结算事实 +
/// 模拟提交**的诚实标注（本地模式无 settlement/dual 合约可投递）。
pub const EXIT_APPCHAIN: &str = "appchain";
pub const EXIT_DUAL: &str = "dual";
pub const EXIT_LEGACY: &str = "legacy";
pub const EXIT_LEGACY_DEV: &str = "legacy(dev)";
pub const EXIT_DUAL_DEV: &str = "dual(dev)";

/// dev 模式合成结算标识：`SIMSETT1` 前缀 + blake2s(域标签 ‖ 锚)。
///
/// 锚由调用方从**真实结算产物**派生（register/settle calldata 的 Poseidon
/// 承诺 + 聚合摘要 + (table, hand)），因此同一手重算恒得同一标识（可当
/// 关联号用），但它不是交易。
#[must_use]
pub fn simulated_settle_tx_hash(anchor: &[u8; 32]) -> [u8; 32] {
    let mut tx = poker_appchain::keys::blake2s32(&[SIM_SETTLE_TX_DOMAIN, anchor]);
    tx[..SIM_SETTLE_TX_TAG.len()].copy_from_slice(&SIM_SETTLE_TX_TAG);
    tx
}

/// 结算标识是否为 [`simulated_settle_tx_hash`] 产物（记账已结算、链上未动）。
#[must_use]
pub fn is_simulated_settle_tx(tx: &str) -> bool {
    let Some(bytes) = hex_tx_bytes(tx) else {
        return false;
    };
    bytes[..SIM_SETTLE_TX_TAG.len()] == SIM_SETTLE_TX_TAG
}

/// `0x`-hex 交易标识 → 32 字节（非 0x-hex/长度不符 → None）。
fn hex_tx_bytes(tx: &str) -> Option<[u8; 32]> {
    let raw = tx.strip_prefix("0x")?;
    let bytes = hex::decode(raw).ok()?;
    <[u8; 32]>::try_from(bytes).ok()
}

/// 结算终态。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SettleStatus {
    /// 已上链 / 已入 appchain 软确认链（T4 印章绿态）。
    Settled,
    /// 对账拒绝（确定性失败：镜像分歧 / 守恒破坏 / 交叉校验不过）。
    Refused,
    /// 构建/提交终局失败（重试上限后放弃）。
    Failed,
}

impl SettleStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Settled => "settled",
            Self::Refused => "refused",
            Self::Failed => "failed",
        }
    }
}

/// 单手结算回执（REST `settlement` 段 + WS `settlement_result` 载荷）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HandSettleReceipt {
    pub table_id: u32,
    /// 本手 id（与证明留存 / history.hand_id 同源）。
    pub hand_id: u32,
    /// 对应 history hand_seq（下发时回填；终局记录尚未落时为 None）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hand_seq: Option<u64>,
    /// 结算终态。
    pub status: &'static str,
    /// 结算出口：`"appchain" | "dual" | "legacy"`（提交腿真跑）或
    /// `"legacy(dev)" | "dual(dev)"`（本地模式：结算事实已落账、提交腿模拟，
    /// 见 [`EXIT_LEGACY_DEV`]）。
    pub exit: &'static str,
    /// 手绑定（32 字节 0x-hex）。appchain = 归档 batch/派生域摘要；
    /// dual = `compute_hand_binding`；legacy = None（以 aggregate digest
    /// 锚定，见 `aggregate_digest`）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hand_binding: Option<String>,
    /// legacy 出口的聚合摘要（0x-hex；链上 register/settle 的锚）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub aggregate_digest: Option<String>,
    /// 结算交易标识（register / settle 两腿；0x-hex）。真实出口的腿是链上
    /// 交易哈希；appchain 出口是 sequencer 签名帧哈希（+ 覆盖批次根）；
    /// dev 出口是 [`simulated_settle_tx_hash`] 合成标识（`simulated = true`
    /// 配套，判别入口 [`is_simulated_settle_tx`]）。
    pub tx_digests: Vec<String>,
    /// 首个交易所在区块号（D2，starknet 出口回填）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub block_number: Option<u64>,
    /// gas 费展示串（D2，如 "0.0031 STRK"；多笔为合计）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gas_fee: Option<String>,
    /// 本手结算合约地址（D3；appchain 出口为 None）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub contract: Option<String>,
    /// 验证者展示标签（D3）：按结算拓扑给出，客户端只展示不解释。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub verifier: Option<String>,
    /// appchain：settle 操作帧链序号。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub settle_op_index: Option<u64>,
    /// appchain：覆盖本手的批次根（proven 时有）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub batch_root: Option<String>,
    /// appchain：是否已落批出证。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub proven: Option<bool>,
    /// 拒绝/失败原因（FAILED 态面板展开）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    /// 诚实标注：`true` = 本手的**提交腿被模拟**（本地模式未配置可投递的
    /// 结算合约；对账/证明/聚合摘要/calldata 都是真实产物，链上无交易）。
    /// 缺省不产出（= 提交腿真跑），前端可据此把"已上链"降级成"本地已结算
    /// （模拟提交）"。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub simulated: Option<bool>,
    /// 模拟说明（`simulated = true` 时给出：合成标识的派生来源与缺口）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub simulated_note: Option<String>,
    pub ts_ms: u64,
}

fn registry() -> &'static Mutex<HashMap<u32, VecDeque<HandSettleReceipt>>> {
    static REGISTRY: OnceLock<Mutex<HashMap<u32, VecDeque<HandSettleReceipt>>>> = OnceLock::new();
    REGISTRY.get_or_init(|| Mutex::new(HashMap::new()))
}

/// 当前毫秒时间戳（与 relayer::util::now_ms 同源语义）。
fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// 落一条回执（upsert：同 (table, hand) 覆盖，保留已有 block/gas 元数据
/// 除非新回执自带）。同时做 history hand_seq 对账回填。
///
/// 终态优先级：**已 settled 的手不会被后到的 refused/failed 覆盖**——
/// 游戏层的同一手终局通知可能重复到达（实测同毫秒两次 fold-win 终结），
/// 迟到的重复通知在镜像已被首次结算接管后取不到镜像，其 "no live hand
/// mirror" 拒绝只反映了重复，不是结算分歧（结算本身早已成功落账）。
pub fn record(mut receipt: HandSettleReceipt) {
    // hand_seq 对账：终局记录已落时给出映射（证明通道 / WS 都消费）。
    receipt.hand_seq = crate::pokergame::history_store::global_store()
        .find_seq_by_hand_id(receipt.table_id, receipt.hand_id)
        .or(receipt.hand_seq);
    let mut map = match registry().lock() {
        Ok(g) => g,
        Err(poisoned) => poisoned.into_inner(),
    };
    let queue = map.entry(receipt.table_id).or_default();
    // upsert：tx meta 异步回填后重写时保留先前的区块/gas。
    if let Some(existing) = queue.iter_mut().find(|r| r.hand_id == receipt.hand_id) {
        if receipt.block_number.is_none() {
            receipt.block_number = existing.block_number;
        }
        if receipt.gas_fee.is_none() {
            receipt.gas_fee = existing.gas_fee.clone();
        }
        if existing.status == SettleStatus::Settled.as_str()
            && receipt.status != SettleStatus::Settled.as_str()
        {
            tracing::warn!(
                "[settle-receipt] table {} hand {} 迟到的 {} 回执不覆盖已 settled 终态：{}",
                receipt.table_id,
                receipt.hand_id,
                receipt.status,
                receipt.reason.as_deref().unwrap_or("(无原因)"),
            );
            return;
        }
    }
    queue.retain(|r| r.hand_id != receipt.hand_id);
    queue.push_back(receipt);
    while queue.len() > CAPACITY_PER_TABLE {
        queue.pop_front();
    }
}

/// 查单手回执。
pub fn get(table_id: u32, hand_id: u32) -> Option<HandSettleReceipt> {
    let map = match registry().lock() {
        Ok(g) => g,
        Err(poisoned) => poisoned.into_inner(),
    };
    map.get(&table_id)?
        .iter()
        .rev()
        .find(|r| r.hand_id == hand_id)
        .cloned()
}

/// D2：starknet 出口成功后异步回填 block/gas（best-effort，失败仅告警——
/// 两行展示数据绝不阻塞结算主流程）。回填后重写注册表并补播 WS 事件。
///
/// dev 模式的合成标识（[`is_simulated_settle_tx`]）直接跳过：它们不是交易，
/// 逐条轮询 RPC 只会白等 30×2s 并刷出"no tx receipt observed"的误导告警。
pub async fn attach_tx_meta(table_id: u32, hand_id: u32, tx_hashes: &[String]) {
    let Some(chain) = super::chain() else { return };
    if tx_hashes.iter().all(|t| is_simulated_settle_tx(t)) {
        tracing::debug!(
            "[settle-receipt] table {table_id} hand {hand_id}: synthetic (simulated) tx ids — \
             no RPC receipt lookup"
        );
        return;
    }
    let mut block_number: Option<u64> = None;
    let mut total_fee: Option<u128> = None;
    for hash in tx_hashes {
        let Ok(felt) = starknet::core::types::Felt::from_hex(hash) else { continue };
        // 有界等待：公共 RPC 秒级出块，30×2s 足够 accepted 交易出现回执。
        for _ in 0..30 {
            match chain.provider().get_transaction_receipt(felt).await {
                Ok(receipt) => {
                    use starknet::core::types::TransactionReceipt as R;
                    let fee = match &receipt.receipt {
                        R::Invoke(t) => Some(t.actual_fee.amount),
                        R::L1Handler(t) => Some(t.actual_fee.amount),
                        R::Declare(t) => Some(t.actual_fee.amount),
                        R::Deploy(t) => Some(t.actual_fee.amount),
                        R::DeployAccount(t) => Some(t.actual_fee.amount),
                    };
                    if let Some(fee) = fee {
                        // FRI（STRK）18 位小数；u128 足够（fee 上界 2^128 内）。
                        let bytes = fee.to_bytes_be();
                        let amount = u128::from_be_bytes(bytes[16..32].try_into().expect("16 bytes"));
                        let high = &bytes[..16];
                        let amount = if high.iter().all(|b| *b == 0) {
                            amount
                        } else {
                            u128::MAX // 超精度上界，展示层饱和
                        };
                        total_fee = Some(total_fee.map_or(amount, |acc| acc.saturating_add(amount)));
                    }
                    if block_number.is_none() {
                        block_number = Some(receipt.block.block_number());
                    }
                    break;
                }
                Err(_) => {
                    tokio::time::sleep(std::time::Duration::from_secs(2)).await;
                }
            }
        }
    }
    if block_number.is_none() && total_fee.is_none() {
        tracing::warn!("[settle-receipt] table {table_id} hand {hand_id}: no tx receipt observed for {tx_hashes:?}");
        return;
    }
    let mut updated = get(table_id, hand_id).map(|mut r| {
        r.block_number = block_number;
        r.gas_fee = total_fee.map(|fee| format_fee_strk(fee));
        r
    });
    if let Some(receipt) = updated.take() {
        record(receipt.clone());
        broadcast(table_id, &receipt).await;
    }
}

/// gas 费整数（FRI/STRK 18 位小数）→ 十进制串。
fn format_fee_strk(amount: u128) -> String {
    let digits = amount.to_string();
    let (int_part, frac_part) = if digits.len() > 18 {
        let split = digits.len() - 18;
        (digits[..split].to_owned(), digits[split..].to_owned())
    } else {
        ("0".to_owned(), format!("{digits:0>18}"))
    };
    let frac = frac_part.trim_end_matches('0');
    if frac.is_empty() {
        format!("{int_part} STRK")
    } else {
        format!("{int_part}.{frac} STRK")
    }
}

/// 广播 `settlement_result` 给该桌（观测事件：失败只记日志，不传播错误）。
pub async fn broadcast(table_id: u32, receipt: &HandSettleReceipt) {
    let Some(io) = crate::socket::get_socket_io() else { return };
    let room = crate::socket::table_room_name(table_id);
    if let Err(e) = io.to(room).emit(SETTLEMENT_RESULT_EVENT, receipt).await {
        tracing::warn!(
            "[settle-receipt] broadcast failed: table={table_id} hand={} error={e:?}",
            receipt.hand_id
        );
    }
}

/// 落回执并广播（成功路径组合入口）。
pub async fn record_and_broadcast(receipt: HandSettleReceipt) {
    record(receipt.clone());
    broadcast(receipt.table_id, &receipt).await;
}

/// D3：链上元数据（随证明通道下发；以服务端配置为准）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChainMeta {
    /// 生效结算出口："appchain" | "starknet"。
    pub exit: String,
    /// 本手相关结算合约（dual 优先，回退 legacy settlement；空 = 未配置）。
    pub contract: Option<String>,
    pub dual_settlement: Option<String>,
    pub settlement: Option<String>,
    pub vault: Option<String>,
    /// 验证者展示标签（D3：按拓扑给的静态标签）。
    pub verifier: Option<String>,
    /// explorer gateway 基址（配置了才有；`/api/v1/settlement/{binding}`
    /// 详情 / `/api/v1/proof/{binding_hex}` attestation 的前缀）。
    pub gateway: Option<String>,
    /// 本环境是否存在真实可投递的链上结算合约（`Some(false)` = 无：
    /// 结算只可能在 appchain 嵌入账或 dev 模拟腿里落地，绝不宣称上链）。
    pub onchain_submission_available: bool,
}

impl ChainMeta {
    pub fn from_config() -> Self {
        let Some(chain) = super::chain() else {
            return Self {
                exit: "appchain".to_owned(),
                contract: None,
                dual_settlement: None,
                settlement: None,
                vault: None,
                verifier: None,
                gateway: None,
                onchain_submission_available: false,
            };
        };
        let cfg = &chain.config;
        let dual = non_empty(cfg.dual_settlement_address.clone());
        let settlement = non_empty(cfg.settlement_address.clone());
        let contract = dual.clone().or(settlement.clone());
        let onchain_submission_available = cfg.settlement_enabled() || dual.is_some();
        let verifier = if contract.is_some() {
            Some("starknet verifier".to_owned())
        } else {
            Some("appchain attestor".to_owned())
        };
        Self {
            exit: if cfg.settlement_exit_appchain() { "appchain".to_owned() } else { "starknet".to_owned() },
            contract,
            dual_settlement: dual,
            settlement,
            vault: non_empty(cfg.vault_address.clone()),
            verifier,
            gateway: non_empty(cfg.gateway_base_url.clone()),
            onchain_submission_available,
        }
    }
}

fn non_empty(s: String) -> Option<String> {
    if s.trim().is_empty() { None } else { Some(s) }
}

/// 便捷构造：appchain 出口成功。
///
/// `tx_digests`：sequencer 签名帧哈希（本手 settle 操作的 durable 标识，
/// WAL 里可重放核验）+ 覆盖本手的批次根（proven 时）。嵌入式账本的
/// note/帧都是真产物，故 `simulated` 不产出。
pub fn appchain_settled(
    table_id: u32,
    hand_id: u32,
    hand_binding: [u8; 32],
    settle_op_index: u64,
    proven: bool,
    batch_root: Option<[u8; 32]>,
    settle_frame_hash: Option<[u8; 32]>,
) -> HandSettleReceipt {
    let mut tx_digests = Vec::new();
    if let Some(h) = settle_frame_hash {
        tx_digests.push(format!("0x{}", hex::encode(h)));
    }
    if let Some(root) = batch_root {
        let root_hex = format!("0x{}", hex::encode(root));
        if !tx_digests.contains(&root_hex) {
            tx_digests.push(root_hex);
        }
    }
    HandSettleReceipt {
        table_id,
        hand_id,
        hand_seq: None,
        status: SettleStatus::Settled.as_str(),
        exit: EXIT_APPCHAIN,
        hand_binding: Some(format!("0x{}", hex::encode(hand_binding))),
        aggregate_digest: None,
        tx_digests,
        block_number: None,
        gas_fee: None,
        contract: None,
        verifier: Some("appchain attestor".to_owned()),
        settle_op_index: Some(settle_op_index),
        batch_root: batch_root.map(|r| format!("0x{}", hex::encode(r))),
        proven: Some(proven),
        reason: None,
        simulated: None,
        simulated_note: None,
        ts_ms: now_ms(),
    }
}

/// 便捷构造：dev/本地模式——结算事实已产出并落账，**提交腿模拟**。
///
/// 调用方（hooks）传入由真实结算产物派生的锚：聚合摘要 + register/settle
/// calldata 的 Poseidon 承诺 → [`simulated_settle_tx_hash`] 合成两腿标识。
/// `exit` 取 [`EXIT_LEGACY_DEV`] / [`EXIT_DUAL_DEV`]，`simulated = true` +
/// 说明文本，读侧（REST/WS/面板）一眼可辨"本地已结算，链上未动"。
pub fn dev_simulated_settled(
    table_id: u32,
    hand_id: u32,
    exit: &'static str,
    aggregate_digest: [u8; 32],
    hand_binding: Option<String>,
    tx_digests: Vec<String>,
    verifier: &str,
    note: String,
) -> HandSettleReceipt {
    HandSettleReceipt {
        table_id,
        hand_id,
        hand_seq: None,
        status: SettleStatus::Settled.as_str(),
        exit,
        hand_binding,
        aggregate_digest: Some(format!("0x{}", hex::encode(aggregate_digest))),
        tx_digests,
        block_number: None,
        gas_fee: None,
        contract: None,
        verifier: Some(verifier.to_owned()),
        settle_op_index: None,
        batch_root: None,
        proven: None,
        reason: None,
        simulated: Some(true),
        simulated_note: Some(note),
        ts_ms: now_ms(),
    }
}

/// 便捷构造：starknet 出口（dual / legacy）成功。
pub fn starknet_settled(table_id: u32, hand_id: u32, exit: &'static str, hand_binding: Option<String>, aggregate_digest: Option<String>, tx_digests: Vec<String>, contract: Option<String>) -> HandSettleReceipt {
    HandSettleReceipt {
        table_id,
        hand_id,
        hand_seq: None,
        status: SettleStatus::Settled.as_str(),
        exit,
        hand_binding,
        aggregate_digest,
        tx_digests,
        block_number: None,
        gas_fee: None,
        contract,
        verifier: Some("starknet verifier".to_owned()),
        settle_op_index: None,
        batch_root: None,
        proven: None,
        reason: None,
        simulated: None,
        simulated_note: None,
        ts_ms: now_ms(),
    }
}

/// 便捷构造：拒绝 / 终局失败。
pub fn terminal_failure(table_id: u32, hand_id: u32, status: SettleStatus, exit: &'static str, reason: String) -> HandSettleReceipt {
    HandSettleReceipt {
        table_id,
        hand_id,
        hand_seq: None,
        status: status.as_str(),
        exit,
        hand_binding: None,
        aggregate_digest: None,
        tx_digests: Vec::new(),
        block_number: None,
        gas_fee: None,
        contract: None,
        verifier: None,
        settle_op_index: None,
        batch_root: None,
        proven: None,
        reason: Some(reason),
        simulated: None,
        simulated_note: None,
        ts_ms: now_ms(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settled(table: u32, hand: u32) -> HandSettleReceipt {
        starknet_settled(
            table,
            hand,
            "dual",
            Some("0xab".to_owned()),
            None,
            vec!["0x1".to_owned(), "0x2".to_owned()],
            Some("0xcontract".to_owned()),
        )
    }

    #[test]
    fn upsert_overrides_and_keeps_tx_meta() {
        record(settled(101, 5));
        record(settled(101, 5));
        let got = get(101, 5).expect("upserted");
        assert_eq!(got.tx_digests.len(), 2);
        // 覆盖后保留异步回填的 block/gas
        let mut with_meta = settled(101, 5);
        with_meta.block_number = Some(842_119);
        with_meta.gas_fee = Some("0.0031 STRK".to_owned());
        record(with_meta);
        let plain = settled(101, 5);
        record(plain);
        assert_eq!(get(101, 5).unwrap().block_number, Some(842_119), "重写保留 block");
        assert_eq!(get(101, 5).unwrap().gas_fee.as_deref(), Some("0.0031 STRK"));
    }

    #[test]
    fn capacity_per_table_bounded() {
        for hand in 0..(CAPACITY_PER_TABLE as u32 + 10) {
            record(settled(102, hand));
        }
        assert!(get(102, 0).is_none(), "最旧被淘汰");
        assert!(get(102, CAPACITY_PER_TABLE as u32 + 9).is_some());
    }

    #[test]
    fn fee_formatting() {
        assert_eq!(format_fee_strk(3_100_000_000_000_000), "0.0031 STRK");
        assert_eq!(format_fee_strk(0), "0 STRK");
        assert_eq!(format_fee_strk(1_000_000_000_000_000_000), "1 STRK");
        assert_eq!(format_fee_strk(2_500_000_000_000_000_000), "2.5 STRK");
    }

    /// dev 合成标识：域分离 + `SIMSETT1` 前缀可判别、同锚恒等、异锚异值，
    /// 且绝不与真实交易哈希/打款合成哈希混淆（三个域各自独立）。
    #[test]
    fn simulated_settle_tx_ids_are_marked_deterministic_and_domain_separated() {
        let anchor = [0xAB; 32];
        let a = simulated_settle_tx_hash(&anchor);
        assert_eq!(a, simulated_settle_tx_hash(&anchor), "同锚恒等（关联号语义）");
        assert_ne!(a, simulated_settle_tx_hash(&[0xAC; 32]), "异锚异值");
        let hex_id = format!("0x{}", hex::encode(a));
        assert!(is_simulated_settle_tx(&hex_id));
        // 形态：64 hex 字符的 0x 标识（读侧展示/拼接不因形状崩），但首 8
        // 字节是 ASCII 标记 → 必然落在 felt252 域外，**不可能**与真实
        // Starknet 交易哈希同值，也无法被当成交易提交/查询。
        assert_eq!(hex_id.len(), 66);
        assert!(
            starknet::core::types::Felt::from_hex(&hex_id).is_err(),
            "合成标识必须在 felt252 域外（不可与链上交易哈希混淆）"
        );
        // 真实交易哈希不是合成标识。
        assert!(!is_simulated_settle_tx(
            "0x049d9bd6121f9f1bb5d9e8f40cbcfa84bd4c59f7f8cabd8f6bd9f88ca0f9e1e3"
        ));
        assert!(!is_simulated_settle_tx("not-a-tx"));
        // 与打款腿的 SIMULAT1 标记互斥（不同域标签，前缀亦不同）。
        let payout_sim = super::super::appchain::monad_bridge::simulated_tx_hash(&anchor);
        assert!(!is_simulated_settle_tx(&format!("0x{}", hex::encode(payout_sim))));
        assert!(!super::super::appchain::monad_bridge::is_simulated_tx(&a));
    }

    /// 终态优先级：已 settled 的手不被迟到的 refused/failed 遮蔽（游戏层
    /// 同一手终局通知会重复到达，镜像只会被首次通知取走）。
    #[test]
    fn settled_terminal_is_not_overwritten_by_late_refusal() {
        let (table, hand) = (109u32, 9001u32);
        record(settled(table, hand));
        record(terminal_failure(
            table,
            hand,
            SettleStatus::Refused,
            "appchain",
            "no live hand mirror — hand unprovable".to_string(),
        ));
        let kept = get(table, hand).expect("settled 终态保留");
        assert_eq!(kept.status, SettleStatus::Settled.as_str());
        assert_eq!(kept.tx_digests.len(), 2, "txDigests 不被清空");
        assert!(kept.reason.is_none());
    }

    /// dev 落账回执的 JSON 形状 = 客户端凭证面板读的形状（camelCase、
    /// status/exit/verifier/txDigests/simulated 齐备）。
    #[test]
    fn dev_simulated_receipt_serializes_the_client_shape() {
        let receipt = dev_simulated_settled(
            110,
            9002,
            EXIT_LEGACY_DEV,
            [0x11; 32],
            None,
            vec![format!(
                "0x{}",
                hex::encode(simulated_settle_tx_hash(&[0x01; 32]))
            )],
            "local settlement prover (dev)",
            "链上提交腿为模拟".to_string(),
        );
        let v = serde_json::to_value(&receipt).expect("serializable");
        assert_eq!(v["status"].as_str(), Some("settled"));
        assert_eq!(v["exit"].as_str(), Some("legacy(dev)"));
        assert_eq!(v["simulated"].as_bool(), Some(true));
        assert_eq!(v["txDigests"].as_array().map(|a| a.len()), Some(1));
        assert_eq!(
            v["aggregateDigest"].as_str(),
            Some(format!("0x{}", "11".repeat(32)).as_str())
        );
        assert!(v["simulatedNote"].is_string());
        assert!(v["tsMs"].as_u64().unwrap() > 0);
        // 未模拟的出口不产出 simulated 字段（不下"没上链"的误导结论）。
        let real = serde_json::to_value(settled(110, 9003)).unwrap();
        assert!(real.get("simulated").is_none());
    }
}
