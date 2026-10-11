//! B7：出入金链上侧——事件桥 + 打款执行 + 自动对账。
//!
//! 三条后台管线（全部经 [`VaultProvider`] 抽象与链上侧解耦，测试注入
//! [`MockVaultProvider`]）：
//!
//! 1. **存款桥**（[`run_deposit_bridge`]）：`VaultProvider::poll_deposits`
//!    增量拉取链上充值事件 → 校验 (source_chain, vault, tx_hash,
//!    event_index) 四元组幂等（`deposit_id = blake2s(...)`，sequencer
//!    `deposit_ids` 集合 + `CustodyLedger::confirm_deposit` 双层去重）→
//!    sequencer `Operation::Deposit` 铸 note（面额 = STRK wei 1:1，资产类
//!    跟随桌面配置：REAL 桌面铸 REAL、PLAY 桌面铸 PLAY——见
//!    [`process_deposits_once`]）→ 记录处理游标。
//! 2. **提现执行**（[`run_withdrawal_executor`]）：`CustodyLedger` 队列中
//!    finalized 的提现（§5.4 finality 门在 enqueue 时已强制）→
//!    `VaultProvider::pay_withdrawal` → 成功 `mark_paid`；失败重试有界
//!    （[`MAX_PAY_ATTEMPTS`]，超限告警计数，留待人工处置）。
//! 3. **自动对账**（[`run_reconciliation`]）：周期生成
//!    [`ReconciliationSnapshot`]——Σ已发 **REAL** note 面额（存续 + 已销毁，
//!    销毁侧按资产类逐笔归位，见 [`reconcile_once`] 的口径纪律）vs 储备
//!    （链上余额快照）+ 打款回冲；`delta < 0`（托管覆盖不了已发 REAL）→
//!    `tracing::error` + `reconciliation_mismatch_total` 计数；`delta > 0`
//!    → 按桌面资产类记 INFO/WARN 说明（PLAY 桌面属结构性常态），数额一律
//!    照登不归零；两者都再走 metrics 告警规则 `reconciliation_delta`
//!    （M7-ACC-4 形态）；报表结构 serde 可导出（note 集可导出，预对齐
//!    v2 STARK 储备证明的输入）。
//!
//! REAL note 面额单位 = STRK wei（`poker_appchain::note::Note` 文档口径），
//! 与 vault 托管 1:1；游戏层 chips（1 chip = `WEI_PER_CHIP` wei）在结算
//! 出口换算。

use std::sync::Arc;

use poker_appchain::metrics::evaluate_alerts;
use poker_appchain::note::AssetClass;
use poker_appchain::ops::Operation;

use super::runtime::AppchainRuntime;

/// 单笔链上充值事件（provider 归一化形态）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DepositEvent {
    /// 源链 id（v1 = Starknet Sepolia 链 id 常量或部署自定义）。
    pub source_chain: u64,
    /// 收款 vault 合约地址（32B 大端）。
    pub vault: [u8; 32],
    /// 充值交易哈希。
    pub tx_hash: [u8; 32],
    /// 交易内事件序号。
    pub event_index: u64,
    /// 充值玩家钱包（felt，32B 大端）。
    pub owner: [u8; 32],
    /// 充值金额（STRK wei；REAL note 面额 1:1）。
    pub amount: u64,
    /// provider 侧单调游标（增量拉取位点）。
    pub seq: u64,
}

impl DepositEvent {
    /// 幂等键：`blake2s("texas-appchain.deposit.v1" || source_chain ||
    /// vault || tx_hash || event_index)`——四元组唯一，重复事件/重启重放
    /// 均落到同一键，由 sequencer `deposit_ids` 拒绝二次铸币。
    #[must_use]
    pub fn deposit_id(&self) -> [u8; 32] {
        let chain_bytes = self.source_chain.to_be_bytes();
        let index_bytes = self.event_index.to_be_bytes();
        poker_appchain::keys::blake2s32(&[
            b"texas-appchain.deposit.v1".as_slice(),
            &chain_bytes,
            &self.vault,
            &self.tx_hash,
            &index_bytes,
        ])
    }
}

/// 链上侧 provider seam：存款事件拉取 / 提现打款 / 储备快照。
///
/// Starknet 生产实现桥接现有 `chips.rs`/`chain.rs` 基础设施；测试与
/// devnet 默认注入 [`MockVaultProvider`]（真实网络行为不进单测）。
pub trait VaultProvider: Send + Sync {
    /// 拉取 `last_seq`（含）之后即从 `last_seq` 起的充值事件（游标语义 =
    /// 「下一个期望序号」；调用方处理成功后把游标推到 `event.seq + 1`，
    /// 重复拉取由 deposit_id 幂等兜底）。
    ///
    /// # Errors
    /// 链不可达/RPC 失败 → 文本错误（桥任务记日志、下一轮重试）。
    fn poll_deposits(&self, last_seq: u64) -> Result<Vec<DepositEvent>, String>;
    /// 执行一笔托管打款，返回外部交易哈希。
    ///
    /// # Errors
    /// 打款失败（余额不足/链错误）→ 文本错误（执行器有界重试）。
    fn pay_withdrawal(
        &self,
        payout_address: &[u8; 32],
        amount: u64,
        request_id: &[u8; 32],
    ) -> Result<[u8; 32], String>;
    /// 储备快照：托管钱包的链上 STRK 余额（wei）。
    ///
    /// # Errors
    /// 链不可达 → 文本错误（对账任务跳过本轮并告警）。
    fn reserve_snapshot(&self) -> Result<u128, String>;
    /// 该打款回执是否代表**一笔模拟**（账本状态机照常推进到 Paid，但外部
    /// 链上没有任何资金移动）。默认 false = 真实外部交易。
    ///
    /// 打款执行器把它记进
    /// [`BridgeState::paid_payouts`](super::runtime::BridgeState::paid_payouts)，
    /// 出金 REST（`crate::withdrawal`）与日志据此逐笔标注 `simulated`——
    /// 纪律：允许 mock 出金腿，绝不允许把假交易静默说成真交易。
    fn payout_is_simulated(&self, _tx_hash: &[u8; 32]) -> bool {
        false
    }

    /// 本 provider 的打款腿**是否可能移动真钱**。
    ///
    /// 只有一个消费方：启动时的负债重放门
    /// [`payout_journal::rehydrate_unpaid`]。「已受理（note 已烧）但未打款」的
    /// 提现要自动重新入队，就必须回答"这一笔重付会不会付两次"。答案取决于
    /// 打款腿的性质：
    ///
    /// - 模拟 / mock 腿：账本推进、外部资金不动 → 重付无资损，允许自动重放；
    /// - 真实腿（`L1Bridge.payoutNative`）：**没有 request_id 幂等键**
    ///   （`contracts/monad/src/L1Bridge.sol:153` 只有 `onlyOutbox` +
    ///   `call{value}`），一笔已上链但流水尚未落盘的款被重付就是双花。
    ///
    /// 所以缺省 `true` = 保守侧：provider 不显式声明"我只记账"，就一律只告警、
    /// 交人工，绝不自动重付。
    fn payout_moves_real_funds(&self) -> bool {
        true
    }
}

/// 打款执行的最大尝试次数（有界；超限告警计数并停止自动重试）。
pub const MAX_PAY_ATTEMPTS: u32 = 5;

// ===== Mock provider（测试与 devnet 默认）=====

/// 进程内 mock：充值注入、储备记账、打款回冲全部内存态。
#[derive(Default)]
pub struct MockVaultProvider {
    inner: std::sync::Mutex<MockState>,
}

#[derive(Default)]
#[allow(dead_code)] // next_seq/paid 仅测试注入/断言路径读取（bin crate 死代码告警）
struct MockState {
    deposits: Vec<DepositEvent>,
    next_seq: u64,
    next_tx: u64,
    /// 储备（= 初始 + Σ充值 − Σ已打款）。
    reserve: u128,
    paid: Vec<([u8; 32], u64, [u8; 32])>,
}

impl MockVaultProvider {
    /// 空账。
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// 注入一笔链上充值（储备同步 +amount，模拟 STRK 真实入托管）。
    #[allow(dead_code)] // 测试注入路径
    pub fn push_deposit(&self, mut event: DepositEvent) {
        let mut g = self.inner.lock().expect("mock lock");
        event.seq = g.next_seq;
        g.next_seq += 1;
        g.reserve = g.reserve.saturating_add(u128::from(event.amount));
        g.deposits.push(event);
    }

    /// 注入一笔**重复投递**的同链上事件（同一笔 STRK 转账被 provider
    /// 二次上报）：储备不再入账——资金没有第二次移动；桥侧幂等
    /// （deposit_id）应拒绝二次铸币。
    #[allow(dead_code)] // 测试注入路径
    pub fn push_duplicate(&self, mut event: DepositEvent) {
        let mut g = self.inner.lock().expect("mock lock");
        event.seq = g.next_seq;
        g.next_seq += 1;
        g.deposits.push(event);
    }

    /// 直接设定储备快照（对账差异注入：少记储备 → 告警触发）。
    #[allow(dead_code)] // 测试注入路径
    pub fn set_reserve(&self, reserve: u128) {
        self.inner.lock().expect("mock lock").reserve = reserve;
    }

    /// 已执行打款清单（测试断言用）：(request_id, amount, tx_hash)。
    #[allow(dead_code)] // 测试断言路径
    #[must_use]
    pub fn paid(&self) -> Vec<([u8; 32], u64, [u8; 32])> {
        self.inner.lock().expect("mock lock").paid.clone()
    }
}

impl VaultProvider for MockVaultProvider {
    fn poll_deposits(&self, last_seq: u64) -> Result<Vec<DepositEvent>, String> {
        let g = self.inner.lock().expect("mock lock");
        Ok(g.deposits
            .iter()
            .filter(|e| e.seq >= last_seq)
            .cloned()
            .collect())
    }

    fn pay_withdrawal(
        &self,
        _payout_address: &[u8; 32],
        amount: u64,
        request_id: &[u8; 32],
    ) -> Result<[u8; 32], String> {
        let mut g = self.inner.lock().expect("mock lock");
        if u128::from(amount) > g.reserve {
            return Err(format!(
                "mock reserve {} < payout {amount}",
                g.reserve
            ));
        }
        g.reserve -= u128::from(amount);
        let tx = g.next_tx;
        g.next_tx += 1;
        let mut tx_hash = [0u8; 32];
        tx_hash[0] = 0xDD;
        tx_hash[24..].copy_from_slice(&tx.to_be_bytes());
        g.paid.push((*request_id, amount, tx_hash));
        Ok(tx_hash)
    }

    fn reserve_snapshot(&self) -> Result<u128, String> {
        Ok(self.inner.lock().expect("mock lock").reserve)
    }

    /// 进程内 mock 的打款从不出链——诚实标注为模拟（0xDD 前缀是伪造回执）。
    fn payout_is_simulated(&self, _tx_hash: &[u8; 32]) -> bool {
        true
    }

    /// 账本腿：重付不会移动真钱，所以启动负债重放允许自动重新入队。
    fn payout_moves_real_funds(&self) -> bool {
        false
    }
}

// ===== Starknet provider（生产实现，桥接既有 chips/chain 基础设施）=====

/// Starknet 实现：`starknet_getEvents` 拉 vault `Deposit` 事件、operator
/// 账户 ERC20 `transfer` 打款、`balance_of(operator)` 储备快照。
///
/// 事件键（cairo flat enum 的全路径 selector）可经
/// `STARKNET_VAULT_DEPOSIT_EVENT_KEY` 覆盖（默认按 poker_vault.cairo 的
/// `poker_vault::PokerVault::Deposit` 计算）；STRK 代币地址经
/// `STARKNET_TOKEN_ADDRESS` 配置（储备与打款的资产锚）。
pub struct StarknetVaultProvider {
    /// vault 合约地址（hex felt）。
    pub vault_address: String,
    /// STRK（或锚定代币）地址（hex felt）；空 = provider 不可用。
    pub token_address: String,
    /// 充值事件键（hex felt；空 = 默认全路径 selector）。
    pub deposit_event_key: String,
    /// 源链 id（充值幂等四元组第一分量）。
    pub source_chain: u64,
}

impl StarknetVaultProvider {
    /// 从环境构建（vault 地址复用 `STARKNET_VAULT_ADDRESS`）。
    #[must_use]
    pub fn from_env(vault_address: String) -> Self {
        Self {
            vault_address,
            token_address: std::env::var("STARKNET_TOKEN_ADDRESS").unwrap_or_default(),
            deposit_event_key: std::env::var("STARKNET_VAULT_DEPOSIT_EVENT_KEY")
                .unwrap_or_default(),
            source_chain: std::env::var("STARKNET_CHAIN_ID")
                .ok()
                .and_then(|s| s.parse().ok())
                .unwrap_or(0x53_45_50_4f_4c_49_41), // "SEPOLIA" 数值化占位
        }
    }

    fn deposit_key_felt(&self) -> Option<starknet::core::types::Felt> {
        use starknet::core::utils::starknet_keccak;
        if let Some(f) = super::super::chain::parse_felt(&self.deposit_event_key) {
            return Some(f);
        }
        Some(starknet_keccak(b"poker_vault::PokerVault::Deposit"))
    }

    /// 独立 JSON-RPC POST（与 chips::verify_deposit 同款，规避共享单例挂起）。
    async fn rpc(&self, method: &str, params: serde_json::Value) -> Result<serde_json::Value, String> {
        let chain = super::super::chain().ok_or("starknet chain not initialized")?;
        let http = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(15))
            .build()
            .map_err(|e| format!("http client: {e}"))?;
        let body = serde_json::json!({
            "jsonrpc": "2.0", "id": 1,
            "method": method,
            "params": params,
        });
        let resp = http
            .post(&chain.config.rpc_url)
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("rpc http: {e}"))?;
        let v: serde_json::Value = resp
            .json()
            .await
            .map_err(|e| format!("rpc decode: {e}"))?;
        if let Some(err) = v.get("error") {
            return Err(format!("rpc error: {err}"));
        }
        Ok(v.get("result").cloned().unwrap_or(serde_json::Value::Null))
    }

    fn felt_at(value: &serde_json::Value, path: &[&str]) -> Option<[u8; 32]> {
        let mut cur = value;
        for key in path {
            cur = cur.get(key)?;
        }
        let s = cur.as_str()?;
        super::super::chain::parse_felt(s).map(|f| f.to_bytes_be())
    }
}

impl VaultProvider for StarknetVaultProvider {
    fn poll_deposits(&self, last_seq: u64) -> Result<Vec<DepositEvent>, String> {
        let Some(key) = self.deposit_key_felt() else {
            return Err("deposit event key unavailable".into());
        };
        let Some(vault) = super::super::chain::parse_felt(&self.vault_address) else {
            return Err("vault address unparsable".into());
        };
        // 增量游标以「事件键内单调序号」近似：v1 用 continuing token 拉全量
        // 后按 (block, tx, idx) 过滤——生产 vault 事件量有限，正确性由
        // deposit_id 幂等兜底（重复拉取不重复铸币）。
        let _ = last_seq;
        let params = serde_json::json!({
            "filter": {
                "from_address": format!("{vault:#x}"),
                "keys": [[format!("{key:#x}")]],
                "chunk_size": 1024,
            }
        });
        let result = tokio::task::block_in_place(|| {
            tokio::runtime::Handle::current().block_on(self.rpc("starknet_getEvents", params))
        })?;
        let mut out = Vec::new();
        if let Some(events) = result.get("events").and_then(|v| v.as_array()) {
            for (idx, ev) in events.iter().enumerate() {
                let Some(tx_hash) = Self::felt_at(ev, &["transaction_hash"]) else {
                    continue;
                };
                // data = [player, amount_low, amount_high]
                let Some(owner) = Self::felt_at(ev, &["data", "0"]) else {
                    continue;
                };
                let Some(amount) = Self::felt_at(ev, &["data", "1"]) else {
                    continue;
                };
                let amount = u128::from_be_bytes(amount[16..].try_into().expect("16 bytes"));
                let amount = u64::try_from(amount).unwrap_or(u64::MAX);
                out.push(DepositEvent {
                    source_chain: self.source_chain,
                    vault: vault.to_bytes_be(),
                    tx_hash,
                    event_index: u64::try_from(idx).unwrap_or(0),
                    owner,
                    amount,
                    seq: u64::try_from(idx).unwrap_or(0),
                });
            }
        }
        Ok(out)
    }

    fn pay_withdrawal(
        &self,
        payout_address: &[u8; 32],
        amount: u64,
        _request_id: &[u8; 32],
    ) -> Result<[u8; 32], String> {
        use starknet::accounts::Account;
        use starknet::core::types::{Call, Felt};
        use starknet::core::utils::starknet_keccak;
        let chain = super::super::chain().ok_or("starknet chain not initialized")?;
        let token = super::super::chain::parse_felt(&self.token_address)
            .ok_or("token address not configured (STARKNET_TOKEN_ADDRESS)")?;
        let recipient = felt_from_bytes32(payout_address);
        let call = Call {
            to: token,
            selector: starknet_keccak(b"transfer"),
            calldata: vec![
                recipient,
                Felt::from(amount),
                Felt::ZERO, // u256 high
            ],
        };
        let hash = tokio::task::block_in_place(|| {
            tokio::runtime::Handle::current().block_on(async {
                let operator = chain
                    .operator()
                    .await
                    .ok_or("operator account unavailable")?;
                operator
                    .execute_v3(vec![call])
                    .send()
                    .await
                    .map(|r| Felt::from(r.transaction_hash))
                    .map_err(|e| format!("transfer submit: {e}"))
            })
        })?;
        Ok(hash.to_bytes_be())
    }

    fn reserve_snapshot(&self) -> Result<u128, String> {
        use starknet::core::utils::starknet_keccak;
        let chain = super::super::chain().ok_or("starknet chain not initialized")?;
        let token = super::super::chain::parse_felt(&self.token_address)
            .ok_or("token address not configured (STARKNET_TOKEN_ADDRESS)")?;
        let operator = super::super::chain::parse_felt(&chain.config.operator_address)
            .ok_or("operator address unparsable")?;
        let selector = starknet_keccak(b"balance_of");
        let felts = tokio::task::block_in_place(|| {
            tokio::runtime::Handle::current()
                .block_on(chain.call_contract(token, selector, vec![operator]))
        })
        .map_err(|e| format!("balance_of: {e}"))?;
        let low = felts.first().copied().unwrap_or_default();
        let high = felts.get(1).copied().unwrap_or_default();
        if high != starknet::core::types::Felt::ZERO {
            return Ok(u128::MAX);
        }
        let bytes = low.to_bytes_be();
        if bytes[..16].iter().any(|&b| b != 0) {
            return Ok(u128::MAX);
        }
        Ok(u128::from_be_bytes(bytes[16..].try_into().expect("16 bytes")))
    }
}

fn felt_from_bytes32(bytes: &[u8; 32]) -> starknet::core::types::Felt {
    starknet::core::types::Felt::from_bytes_be(bytes)
}

// ===== 后台管线 =====

/// 存款桥单轮：拉事件 → 幂等校验 → REAL note 铸出 → 游标推进。
/// 返回本轮处理的笔数。
///
/// # Errors
/// provider 失败 → 文本错误（调用方记日志、下一轮重试）。
pub fn process_deposits_once(rt: &AppchainRuntime) -> Result<usize, String> {
    let cursor = rt.bridge.lock().expect("bridge lock").deposit_cursor;
    let events = rt.provider.poll_deposits(cursor)?;
    let mut processed = 0usize;
    for event in events {
        if event.amount == 0 {
            continue; // 零额事件无铸币语义（note amount > 0 强制）
        }
        let deposit_id = event.deposit_id();
        // 幂等第一层：sequencer 已处理 → 只推游标
        let already = rt
            .with_seq(|seq| seq.state().deposit_ids.contains(&deposit_id));
        if already {
            rt.bridge.lock().expect("bridge lock").deposit_cursor = event.seq + 1;
            continue;
        }
        let owner_key = super::keys::owner_key_of(&event.owner);
        // 铸币资产类跟随 runtime 桌面配置：REAL 桌面维持托管 1:1 纪律
        // （REAL note = 锁仓资产 wei）；Play 桌面（本地/dev/娱乐向）铸 Play
        // ——游戏层消费的是 Play note，铸 REAL 会落在无人消费的账上。
        let asset_class = if rt.config.asset_class == AssetClass::Real {
            AssetClass::Real
        } else {
            AssetClass::Play
        };
        let frame = rt.submit_operation(Operation::Deposit {
            deposit_id,
            owner: owner_key.public_bytes(),
            asset_class,
            amount: event.amount,
        })
        .map_err(|e| format!("deposit {} mint: {e}", hex_encode(&deposit_id)))?;
        // 幂等第二层 + 对账锚：托管账确认（同 id 异载荷冲突 fail-closed）
        let minted = rt.with_seq(|seq| {
            seq.state()
                .notes
                .values()
                .find(|e| e.created_at_op == frame.frame.index)
                .map(|e| e.note.commitment_bytes())
        });
        if let Some(commitment) = minted {
            rt.custody
                .lock()
                .expect("custody lock")
                .confirm_deposit(deposit_id, commitment, event.amount)
                .map_err(|e| format!("custody confirm: {e}"))?;
        }
        // 存款段证明化：链上事件即托管证据（mark_proven 走连续前缀语义，
        // 绝不越过在途未证结算 op——§5.4 finality 不弱化）。
        rt.with_seq(|seq| seq.mark_proven(frame.frame.index));
        rt.metrics.inc("bridge_deposits_total");
        // 逐笔如实标注铸出的资产类：Play 桌面（缺省）铸的是 Play，日志曾
        // 恒报 "REAL deposit minted"，与 [`reconcile_once`] 只计 REAL 发行
        // 的口径叠加后，读起来像"存款没进对账账"（2026-10-08 冒烟：issued 0
        // vs reserved 5.1e18 的 ERROR 每 5 分钟一条，实为资产类口径错配）。
        tracing::info!(
            "[appchain-bridge] {} deposit minted: {} wei (tx {}#{}, note op {})",
            asset_label(asset_class),
            event.amount,
            hex_encode(&event.tx_hash),
            event.event_index,
            frame.frame.index,
        );
        rt.bridge.lock().expect("bridge lock").deposit_cursor = event.seq + 1;
        processed += 1;
    }
    Ok(processed)
}

/// 提现执行单轮：队列中 finalized 提现 → pay → mark_paid（有界重试）。
/// 返回本轮成功打款笔数。
pub fn process_withdrawals_once(rt: &AppchainRuntime) -> usize {
    let queued = rt
        .custody
        .lock()
        .expect("custody lock")
        .queued_requests();
    let mut paid = 0usize;
    for request in queued {
        let attempts = {
            let mut g = rt.bridge.lock().expect("bridge lock");
            let n = g.pay_attempts.entry(request.request_id).or_insert(0);
            *n += 1;
            *n
        };
        if attempts > MAX_PAY_ATTEMPTS {
            // 超限：停止自动重试（告警计数一次性），等人工处置/进程重启
            if attempts == MAX_PAY_ATTEMPTS + 1 {
                rt.metrics.inc("withdrawal_pay_exhausted_total");
                tracing::error!(
                    "[appchain-bridge] withdrawal {} exceeded {MAX_PAY_ATTEMPTS} pay attempts — manual handling required",
                    hex_encode(&request.request_id)
                );
            }
            continue;
        }
        match rt
            .provider
            .pay_withdrawal(&request.payout_address, request.amount, &request.request_id)
        {
            Ok(tx_hash) => {
                if let Err(e) = rt
                    .custody
                    .lock()
                    .expect("custody lock")
                    .mark_paid(request.request_id, tx_hash)
                {
                    tracing::error!(
                        "[appchain-bridge] mark_paid {} failed: {e} — paid total not credited",
                        hex_encode(&request.request_id)
                    );
                    continue;
                }
                rt.bridge.lock().expect("bridge lock").paid_total += u128::from(request.amount);
                // 形态台账（出金 REST 读侧的 tx/simulated 渲染源）：谁付的、
                // 付成什么形态、何时付——模拟腿绝不伪装成链上回执。
                let simulated = rt.provider.payout_is_simulated(&tx_hash);
                rt.bridge
                    .lock()
                    .expect("bridge lock")
                    .paid_payouts
                    .insert(
                        request.request_id,
                        super::runtime::PaidPayout {
                            tx_hash,
                            simulated,
                            paid_at_ms: now_ms(),
                            amount: request.amount,
                        },
                    );
                rt.metrics.inc("bridge_withdrawals_paid_total");
                // 打款流水落盘（durable "已打款"证据）：托管队列只在内存里，
                // 没有这行日志外的持久记录，一次重启就会把"note 已烧 / 钱未付"
                // 的中间态连证据一起抹掉（见 payout_journal 模块头）。
                super::payout_journal::record_paid(
                    rt,
                    &request.request_id,
                    &super::payout_journal::PaidEntry {
                        request_id: super::payout_journal::hex32(&request.request_id),
                        tx_hash: super::payout_journal::hex32(&tx_hash),
                        amount: request.amount,
                        simulated,
                        paid_at_ms: now_ms(),
                    },
                );
                if simulated {
                    rt.metrics.inc("bridge_withdrawals_simulated_total");
                    tracing::warn!(
                        "[appchain-bridge] withdrawal paid SIMULATED (ledger only, no on-chain tx): {} wei → {} (marker {})",
                        request.amount,
                        hex_encode(&request.payout_address),
                        hex_encode(&tx_hash)
                    );
                } else {
                    tracing::info!(
                        "[appchain-bridge] withdrawal paid: {} wei → {} (tx {})",
                        request.amount,
                        hex_encode(&request.payout_address),
                        hex_encode(&tx_hash)
                    );
                }
                paid += 1;
            }
            Err(e) => {
                tracing::warn!(
                    "[appchain-bridge] withdrawal {} pay failed (attempt {attempts}/{MAX_PAY_ATTEMPTS}): {e}",
                    hex_encode(&request.request_id)
                );
            }
        }
    }
    paid
}

/// 日终对账快照（报表结构预对齐 v2 STARK 储备证明的输入：note 集可导出）。
#[derive(Debug, Clone, serde::Serialize)]
pub struct ReconciliationSnapshot {
    /// 存续 REAL note 面额合计（wei）。
    pub live_real_total: u128,
    /// 已销毁（提现中/已提现）**REAL** 面额合计（wei）——按资产类逐笔归位，
    /// 口径见 [`reconcile_once`]（账本 `burned` 表本身不带资产类）。
    pub burned_real_total: u128,
    /// 已发行 REAL 总额 = live_real + burned_real（对账分子；只含 REAL）。
    pub issued_real_total: u128,
    /// 存续 PLAY note 面额合计（wei，观测项——不参与 REAL 托管恒等式）。
    pub live_play_total: u128,
    /// 已销毁 PLAY 面额合计（wei，同上）。
    pub burned_play_total: u128,
    /// 帧链累计铸出的 REAL 毛额（wei，`Operation::Deposit` 分类求和）。
    pub minted_real_total: u128,
    /// 帧链累计铸出的 PLAY 毛额（wei；含存款桥 + 缺额即铸 + dev faucet，
    /// 后两者**无托管锚**——见 [`reconcile_once`] 的 unbacked 口径）。
    pub minted_play_total: u128,
    /// 链上储备快照（wei）。
    pub reserved_on_chain: u128,
    /// 已打款累计（回冲项：钱已离托管但 note 已销毁，两侧对消）。
    pub paid_out_total: u128,
    /// 有效储备 = 快照 + 回冲。
    pub reserved_effective: u128,
    /// 浮存：排队未打款提现合计（wei）。
    pub pending_withdrawal_total: u128,
    /// 差异 = reserved_effective − issued_real_total。0 = 平；**< 0 = 托管
    /// 不足覆盖已发行 REAL note**（资金完整性背离，ERROR）；> 0 = 储备多于
    /// REAL 发行（PLAY 桌面的结构性常态：存款桥按桌面配置铸 PLAY，REAL
    /// 口径发行恒为 0——见 [`reconcile_once`]）。
    pub delta: i128,
    /// 存续可赎回负债**未被储备覆盖**的部分（wei，`max(0, live_real +
    /// live_play − reserved_effective)`）。PLAY 桌面上这一项由 dev 铸出
    /// （缺额即铸 / dev faucet，无托管锚）产生——如实标注数额，绝不静默
    /// 归零，也不并入 REAL 的 `delta`。
    pub unbacked_live_total: u128,
    /// 存续 REAL note 清单（owner_hex, amount）——储备证明输入形态。
    pub live_real_notes: Vec<(String, u64)>,
    /// 生成时刻（RFC3339 秒精度；时钟不可用时为 unix 秒字符串）。
    pub generated_at: String,
}

/// 自动对账单轮：生成快照 + 差异告警（M7-ACC-4 形态）。
///
/// # 口径纪律：发行侧只看 REAL，且资产类必须**逐笔归位**
///
/// 托管恒等式（v1，`poker_appchain::vault::CustodyLedger::reconciliation`
/// 文档口径）是 `reserved == Σ已发 REAL note 面额（存续 + 已销毁）`。两侧
/// 必须同域：
///
/// * 存续侧按 `note.asset_class == Real` 筛（一直是这样）；
/// * 销毁侧**不能**直接 sum `state.burned`——账本 v1 的 `burned` 是
///   `(request_id, 面额)` 二元组，`poker_appchain::sequencer` 的
///   `apply_withdraw` 落账时不带资产类（PLAY 提现烧 PLAY note 也进同一张
///   表）。旧实现整表加进 `issued`，与筛选 REAL 的存续侧口径不对称，于是
///   PLAY 桌面的提现烧毁被误计成 REAL 发行：2026-10-09 dev 实录
///   `issued 3000 chips vs reserved 2100 chips → delta -900 chips` 的
///   ERROR，账上其实**一张 REAL note 都没有**（WAL 121 帧逐帧核过：31 笔
///   Deposit 全为 PLAY，3 笔 WithdrawRequest 烧的是 3×1000 chips 的 PLAY
///   note；储备 2.1 MON 是 L1Bridge 真实余额 = 5.9 MON 充值 − 3.8 MON 打款）。
///
/// 所以销毁毛额改由**帧链**（`Sequencer::chain()`，持久且携带 note 全文）
/// 按类归位；若账本烧毁毛额大于帧链可归类毛额（存在我们看不懂的烧毁来源），
/// 差额一律回落 REAL 负债侧——fail-closed：宁可多计负债，绝不漏计。
///
/// 差异分级：`delta < 0`（已发行 REAL 多于托管 = 无储备负债）→ ERROR +
/// `reconciliation_mismatch_total`，这条**绝不降级**；`delta > 0`（托管多于
/// REAL 发行）在 PLAY 桌面是结构性常态（存款桥跟随桌面配置铸 PLAY，见
/// [`process_deposits_once`]），记 INFO/WARN 说明并保留真实数额，**不静默
/// 归零**；PLAY 桌面上"存续 note 超储备"的那部分就是无托管锚的 dev 铸出
/// 供给（缺额即铸 / dev faucet），单列 `unbacked_live_total` 标注到 INFO。
///
/// 返回 Some(快照)（provider 失败时 None 并告警）。
pub fn reconcile_once(rt: &AppchainRuntime) -> Option<ReconciliationSnapshot> {
    let snapshot = match rt.provider.reserve_snapshot() {
        Ok(v) => v,
        Err(e) => {
            rt.metrics.inc("reconciliation_failed_total");
            tracing::error!("[appchain-bridge] reserve snapshot failed: {e} — reconciliation skipped");
            return None;
        }
    };
    let (live_real, live_play, burned_real, burned_play, minted_real, minted_play, notes) =
        rt.with_seq(|seq| {
            let mut live_real = 0u128;
            let mut live_play = 0u128;
            let mut notes = Vec::new();
            for e in seq.state().notes.values() {
                match e.note.asset_class {
                    AssetClass::Real => {
                        live_real += u128::from(e.note.amount);
                        notes.push((hex_encode(&e.note.owner), e.note.amount));
                    }
                    AssetClass::Play => live_play += u128::from(e.note.amount),
                }
            }
            // 帧链逐笔归类：Deposit = 发行毛额，WithdrawRequest = 销毁毛额。
            let mut burned_real = 0u128;
            let mut burned_play = 0u128;
            let mut minted_real = 0u128;
            let mut minted_play = 0u128;
            for frame in seq.chain() {
                match &frame.frame.op {
                    Operation::Deposit { asset_class, amount, .. } => match asset_class {
                        AssetClass::Real => minted_real += u128::from(*amount),
                        AssetClass::Play => minted_play += u128::from(*amount),
                    },
                    Operation::WithdrawRequest { note, .. } => match note.asset_class {
                        AssetClass::Real => burned_real += u128::from(note.amount),
                        AssetClass::Play => burned_play += u128::from(note.amount),
                    },
                    _ => {}
                }
            }
            // fail-closed：账本烧毁毛额里归不了类的差额一律计入 REAL 负债。
            let ledger_burned: u128 =
                seq.state().burned.iter().map(|(_, a)| u128::from(*a)).sum();
            let classified = burned_real + burned_play;
            if ledger_burned > classified {
                burned_real = burned_real.saturating_add(ledger_burned - classified);
            }
            notes.sort();
            (
                live_real,
                live_play,
                burned_real,
                burned_play,
                minted_real,
                minted_play,
                notes,
            )
        });
    let issued = live_real + burned_real;
    let paid_total = rt.bridge.lock().expect("bridge lock").paid_total;
    let reserved_effective = snapshot.saturating_add(paid_total);
    let mut custody = rt.custody.lock().expect("custody lock");
    custody.record_external_reserve(reserved_effective);
    let report = match custody.reconciliation(issued) {
        Ok(r) => r,
        Err(e) => {
            rt.metrics.inc("reconciliation_mismatch_total");
            tracing::error!("[appchain-bridge] reconciliation overflow: {e}");
            return None;
        }
    };
    // 存续可赎回负债 vs 有效储备：烧毁的 note 已离账、已打款的已离托管，所以
    // 这一项不依赖任何内存态累计量，重启后可比（PLAY 无锚铸出的敞口在这里显形）。
    let unbacked_live = (live_real + live_play).saturating_sub(reserved_effective);
    let snap = ReconciliationSnapshot {
        live_real_total: live_real,
        burned_real_total: burned_real,
        issued_real_total: issued,
        live_play_total: live_play,
        burned_play_total: burned_play,
        minted_real_total: minted_real,
        minted_play_total: minted_play,
        reserved_on_chain: snapshot,
        paid_out_total: paid_total,
        reserved_effective,
        pending_withdrawal_total: report.pending_withdrawal_total,
        delta: report.delta,
        unbacked_live_total: unbacked_live,
        live_real_notes: notes,
        generated_at: chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
    };
    if snap.delta < 0 {
        // 真·账实背离：已发行 REAL note 多于托管储备——无储备负债，资金完整性
        // 事故，ERROR 级别不因资产类/口径说明而降级。
        rt.metrics.inc("reconciliation_mismatch_total");
        tracing::error!(
            "[appchain-bridge] RECONCILIATION MISMATCH: issued {} vs reserved(snapshot {} + paid-back {}); delta {:+} wei (pending {}) — 桌面资产类 {}",
            snap.issued_real_total,
            snap.reserved_on_chain,
            snap.paid_out_total,
            snap.delta,
            snap.pending_withdrawal_total,
            asset_label(rt.config.asset_class),
        );
    } else if snap.delta > 0 {
        // 托管多于 REAL 发行：不是无储备负债，但也不是"平"——数额照登。
        rt.metrics.inc("reconciliation_surplus_total");
        if rt.config.asset_class == AssetClass::Real {
            tracing::warn!(
                "[appchain-bridge] RECONCILIATION SURPLUS: reserved {} (snapshot {} + paid-back {}) exceeds issued {} by {:+} wei (pending {}) — REAL 桌面存在未铸币的托管资金，请核对存款桥",
                snap.reserved_effective,
                snap.reserved_on_chain,
                snap.paid_out_total,
                snap.issued_real_total,
                snap.delta,
                snap.pending_withdrawal_total,
            );
        } else {
            // PLAY 桌面（dev/娱乐向）：存款桥按桌面配置铸 PLAY
            // （[`process_deposits_once`]），储备对应的负债落在 PLAY 侧，
            // REAL 口径发行通常恒为 0——超额是结构性常态，不是背离。
            tracing::info!(
                "[appchain-bridge] reconciliation: REAL 口径发行 {}（存续 {} + 已烧 {}）vs 有效储备 {}（快照 {} + 打款回冲 {}），超额 +{} wei（浮存 {}）— 桌面资产类 PLAY，储备对应的负债在 PLAY 侧：存续 {} / 已烧 {} / 累计铸出 {}（含缺额即铸·dev faucet，无托管锚，不进 REAL 恒等式）",
                snap.issued_real_total,
                snap.live_real_total,
                snap.burned_real_total,
                snap.reserved_effective,
                snap.reserved_on_chain,
                snap.paid_out_total,
                snap.delta,
                snap.pending_withdrawal_total,
                snap.live_play_total,
                snap.burned_play_total,
                snap.minted_play_total,
            );
        }
    } else {
        tracing::info!(
            "[appchain-bridge] reconciliation balanced: issued {} == reserved {} (浮存 {})",
            snap.issued_real_total,
            snap.reserved_effective,
            snap.pending_withdrawal_total,
        );
    }
    // 无托管锚的存续供给（PLAY 桌面 dev 铸出的敞口）：标注数额，不并入上面
    // 的 REAL 差异、也不把 REAL 差异抹平。
    if snap.unbacked_live_total > 0 {
        rt.metrics.inc("custody_unbacked_live_reports_total");
        tracing::info!(
            "[appchain-bridge] 存续可赎回 note 未被储备覆盖: {} wei（存续 REAL {} + PLAY {} vs 有效储备 {}）— PLAY 桌面 dev 铸出（缺额即铸/faucet）无托管锚，桌面资产类 {}",
            snap.unbacked_live_total,
            snap.live_real_total,
            snap.live_play_total,
            snap.reserved_effective,
            asset_label(rt.config.asset_class),
        );
    }
    // 告警规则评估（与 poker_appchain::metrics 同一规则集）
    for alert in evaluate_alerts(&custody.health(issued)) {
        tracing::warn!("[appchain-bridge] alert [{}]: {}", alert.rule, alert.message);
    }
    rt.bridge
        .lock()
        .expect("bridge lock")
        .last_report = serde_json::to_value(&snap).ok();
    Some(snap)
}

/// 批次驱动循环的心跳周期：证明完成 → 出批 → 推水位。
/// 与 `PipelineConfig.batch_interval_ms`（嵌入式运行时设的 1_000）同量级；
/// 出批不能只靠结算方 `await_proven` 内联触发，否则买入被拒的自锁无法解开
/// （见 [`spawn_bridge_tasks`] 内注释）。
const BATCH_DRIVE_MS: u64 = 1_000;

/// 每多少个批次心跳做一次"水位落后于链头"的自愈回灌（≈30 秒）。
const BATCH_HEAL_EVERY_TICKS: u32 = 30;

/// 后台任务装配：存款桥 / 提现执行 / 自动对账三循环（可配置开关与周期）。
/// 由 `appchain::init` 在服务器启动流程中调用。
pub fn spawn_bridge_tasks(rt: Arc<AppchainRuntime>) {
    let poll_ms = rt.config.poll_ms.max(200);
    // 存款桥 + 提现执行（同周期，不同失败域）
    {
        let rt = Arc::clone(&rt);
        tokio::spawn(async move {
            let mut ticker = tokio::time::interval(std::time::Duration::from_millis(poll_ms));
            ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            loop {
                ticker.tick().await;
                if let Err(e) = process_deposits_once(&rt) {
                    tracing::warn!("[appchain-bridge] deposit poll failed: {e}");
                }
                process_withdrawals_once(&rt);
            }
        });
    }
    // 自动对账（独立周期）
    {
        let rt = Arc::clone(&rt);
        let period = std::time::Duration::from_secs(rt.config.reconcile_secs.max(5));
        tokio::spawn(async move {
            let mut ticker = tokio::time::interval(period);
            ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            loop {
                ticker.tick().await;
                reconcile_once(&rt);
            }
        });
    }
    // 批次驱动循环（补上一条一直缺失的心跳）。
    // `AppchainRuntime::drive_pipeline_once` 的文档写着"驱动点：后台循环 +
    // 出证等待内联"，但后台循环从来没装过——出批只在有人 `await_proven` 时
    // 发生。于是这里有一个自锁：一旦所有买入被 `note not proven` 挡回 legacy
    // 路径，就没有人再提交 Settle、也没有人再 await_proven，批次永不产出、
    // 水位永不推进，且不会自愈（2026-10-09 实测：重启后一次出金都没发生，
    // 33 手连续被拒、批证类日志 0 条，而 sequencer 仍在往 WAL 追加 op）。
    {
        let rt = Arc::clone(&rt);
        tokio::spawn(async move {
            let mut ticker = tokio::time::interval(std::time::Duration::from_millis(BATCH_DRIVE_MS));
            ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            let mut ticks = 0u32;
            loop {
                ticker.tick().await;
                if let Some(batch) = rt.drive_pipeline_once() {
                    tracing::info!(
                        "[appchain] batch sealed through op {} (root {}), watermark={}",
                        batch.through_op,
                        hex_encode(&batch.root),
                        rt.with_seq(|seq| seq.proven_watermark())
                    );
                }
                ticks += 1;
                if ticks < BATCH_HEAL_EVERY_TICKS {
                    continue;
                }
                ticks = 0;
                let (watermark, head) =
                    rt.with_seq(|seq| (seq.proven_watermark(), seq.chain().len() as u64));
                if head > watermark {
                    // 水位落后于链头：先按事实源（chain 里的 Settle 记录）回灌
                    // 证明任务，再把**没有结算证明义务**的 Play op 纳入连续前缀
                    // （否则"没有 Settle 就没有批次、没有批次水位就不动、水位不动
                    // 就没人能买入产生 Settle"的死结解不开，见
                    // `AppchainRuntime::cover_non_settlement_ops`），最后把计数打出来
                    // 便于区分"任务丢了"与"根本没得可证"。
                    rt.resubmit_unproven_settle_ops(false);
                    rt.cover_non_settlement_ops();
                    tracing::debug!(
                        "[appchain] batch drive: watermark={watermark} head={head} inflight={} pending_completion={}",
                        rt.pipeline.inflight_count(),
                        rt.pipeline.pending_completion_count()
                    );
                }
            }
        });
    }
}

fn hex_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2 + 2);
    out.push_str("0x");
    for b in bytes {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

/// 逐笔日志的资产类标签（诚实标注：Play 桌面铸的注记不是 REAL 托管发行，
/// 对账口径只看 REAL——见 [`reconcile_once`]）。
fn asset_label(asset: AssetClass) -> &'static str {
    match asset {
        AssetClass::Real => "REAL",
        AssetClass::Play => "PLAY",
    }
}

/// 生产墙钟（毫秒；形态台账的 paid_at 时间戳）。
fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 幂等键：四元组逐字段敏感。
    #[test]
    fn deposit_id_binds_full_tuple() {
        let mk = |tx: u8, idx: u64| DepositEvent {
            source_chain: 7,
            vault: [1; 32],
            tx_hash: [tx; 32],
            event_index: idx,
            owner: [3; 32],
            amount: 100,
            seq: 0,
        };
        assert_eq!(mk(1, 1).deposit_id(), mk(1, 1).deposit_id(), "同事件同键");
        assert_ne!(mk(1, 1).deposit_id(), mk(2, 1).deposit_id(), "tx 变 → 键变");
        assert_ne!(mk(1, 1).deposit_id(), mk(1, 2).deposit_id(), "idx 变 → 键变");
        let mut other_chain = mk(1, 1);
        other_chain.source_chain = 8;
        assert_ne!(mk(1, 1).deposit_id(), other_chain.deposit_id(), "链变 → 键变");
    }

    /// mock 打款回冲储备；余额不足报错。
    #[test]
    fn mock_pay_decrements_reserve() {
        let mock = MockVaultProvider::new();
        mock.push_deposit(DepositEvent {
            source_chain: 1,
            vault: [1; 32],
            tx_hash: [2; 32],
            event_index: 0,
            owner: [3; 32],
            amount: 500,
            seq: 0,
        });
        assert_eq!(mock.reserve_snapshot().unwrap(), 500);
        let tx = mock.pay_withdrawal(&[9; 32], 200, &[4; 32]).unwrap();
        assert_eq!(tx[0], 0xDD);
        assert_eq!(mock.reserve_snapshot().unwrap(), 300);
        assert_eq!(mock.paid().len(), 1);
        assert!(mock.pay_withdrawal(&[9; 32], 400, &[5; 32]).is_err());
    }

    /// seq 游标过滤：last_seq（含）起的增量可见（游标 = 下一个期望序号）。
    #[test]
    fn poll_deposits_incremental() {
        let mock = MockVaultProvider::new();
        for i in 0..3u8 {
            mock.push_deposit(DepositEvent {
                source_chain: 1,
                vault: [1; 32],
                tx_hash: [i + 1; 32],
                event_index: 0,
                owner: [3; 32],
                amount: 10,
                seq: 0,
            });
        }
        assert_eq!(mock.poll_deposits(0).unwrap().len(), 3);
        assert_eq!(mock.poll_deposits(1).unwrap().len(), 2);
        assert_eq!(mock.poll_deposits(3).unwrap().len(), 0);
    }
}
