//! Monad（EVM）L1Bridge 出入金 provider——proof_play 的 L1 切换件。
//!
//! Starknet PokerVault（Cairo）→ Monad `L1Bridge`（Solidity，contracts/monad）：
//! 玩家 `depositNative(to)` 锁 MON → `DepositInitiated(nonce, token, to, amount)`
//! 事件 → 本 provider 经 `eth_getLogs` 拉取 → 既有存款桥幂等铸 appchain note
//! （与 StarknetVaultProvider 同一 [`VaultProvider`] seam，引擎零改动）。
//!
//! 环境面：
//! - `MONAD_RPC_URL`——EVM JSON-RPC（Monad testnet `https://testnet-rpc.monad.xyz`
//!   / 本地 anvil `http://127.0.0.1:8545 --chain-id 10143`）
//! - `MONAD_L1BRIDGE_ADDRESS`——L1Bridge 合约（0x + 20B hex）
//! - `MONAD_DEPOSIT_FROM_BLOCK`——事件扫描起始块（缺省 0；生产按部署块设，
//!   重启后重放由 deposit_id 幂等兜底）
//!
//! 启用：`TEXAS_APPCHAIN_PROVIDER=monad`。
//!
//! 出金腿（[`VaultProvider::pay_withdrawal`]，`MONAD_PAYOUT_MODE`）：
//! - `real`——运营方解锁 EOA（`MONAD_PAYOUT_OPERATOR`，缺省回落
//!   `STARKNET_OPERATOR_ADDRESS`）经 `eth_sendTransaction` 调 L1Bridge
//!   `payoutNative(to, amount)`，等回执并核对 `status == 0x1`，返回真实
//!   交易哈希；任何失败一律报错（托管队列有界重试），绝不降级成假交易。
//!   L1Bridge 的支付口是 `onlyOutbox`（生产 = L1Outbox 持 Merkle 证明），
//!   本地 devnet 上 outbox 未接线时，**仅当 RPC 是回环地址且 operator 正是
//!   bridge authority** 才代接一次 `setOutbox(operator)`（一次性、不可逆，
//!   公网测试网绝不代接）。
//! - `simulate`（`auto` 的降级面）——不碰链，返回带 [`SIM_TX_DOMAIN`] 域
//!   标签的合成哈希；[`is_simulated_tx`] 让打款执行器把该笔记成 simulated，
//!   出金 REST 与日志据此明示"托管账已付、链上未动"。
//! - `auto`（缺省）——配置齐备走 real；**配置不足**（无 operator / 非本地
//!   链且 outbox 未接线）降级 simulate 并 `warn`；**执行失败**（revert、
//!   储备不足、RPC 故障）仍按 real 报错，提现留在托管队列重试。

use std::time::{Duration, Instant};

use sha3::digest::Digest;

use super::bridge::{DepositEvent, VaultProvider};

/// L1Bridge `DepositInitiated(uint256 indexed nonce, address indexed token,
/// address indexed to, uint256 amount)` 的事件主题。
fn deposit_topic0() -> [u8; 32] {
    let mut h = sha3::Keccak256::new();
    h.update(b"DepositInitiated(uint256,address,address,uint256)");
    h.finalize().into()
}

/// EVM 选择子：`keccak256(signature)[0..4]`（与 foundry 工件
/// `methodIdentifiers` 同值——单测 [`tests::payout_selectors_match_artifact`]
/// 钉死，杜绝手抄 selector 的老问题：2026-10 实测存款 selector 为
/// `0x33bb7f91`，naive keccak 猜错过一次，故一律由签名串派生）。
fn selector(signature: &str) -> [u8; 4] {
    let h = sha3::Keccak256::digest(signature.as_bytes());
    let mut s = [0u8; 4];
    s.copy_from_slice(&h[..4]);
    s
}

/// 打款/接线调用的签名串（唯一事实源，selector 由 [`selector`] 派生）。
const SIG_PAYOUT_NATIVE: &str = "payoutNative(address,uint256)";
const SIG_SET_OUTBOX: &str = "setOutbox(address)";
const SIG_OUTBOX: &str = "outbox()";
const SIG_AUTHORITY: &str = "authority()";

/// 模拟打款哈希的域标签（前 8 字节 `"SIMULAT1"`）。
///
/// 合成哈希**不能**也不会被当成交易哈希查到——[`is_simulated_tx`] 是执行器
/// 与出金 REST 读侧的判别入口（`VaultProvider::payout_is_simulated`）。
pub const SIM_TX_DOMAIN: &[u8] = b"texas-appchain.monad-payout.simulated.v1";
const SIM_TX_TAG: [u8; 8] = *b"SIMULAT1";

/// 模拟打款的合成 tx 哈希（域分离自 request_id：同一请求恒得同一标识，
/// 可当关联号用，但它不是交易）。
#[must_use]
pub fn simulated_tx_hash(request_id: &[u8; 32]) -> [u8; 32] {
    let mut tx = poker_appchain::keys::blake2s32(&[SIM_TX_DOMAIN, request_id]);
    tx[..SIM_TX_TAG.len()].copy_from_slice(&SIM_TX_TAG);
    tx
}

/// tx 哈希是否为 [`simulated_tx_hash`] 产物（即：账本记付、链上未动）。
#[must_use]
pub fn is_simulated_tx(tx_hash: &[u8; 32]) -> bool {
    tx_hash.len() == 32 && tx_hash[..SIM_TX_TAG.len()] == SIM_TX_TAG
}

/// 出金打款形态（`MONAD_PAYOUT_MODE`，缺省 `auto`）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PayoutMode {
    /// 真实本地链打款（anvil 解锁账户代签）。失败即报错，不降级。
    Real,
    /// 只推进托管账状态机，链上零交易；读侧标注 simulated。
    Simulate,
    /// 配置齐备 → Real；配置不足 → Simulate + warn；执行失败 → 报错。
    Auto,
}

impl PayoutMode {
    /// 大小写不敏感解析；未知值回落 `auto`（缺省语义，不静默变严/变松）。
    #[must_use]
    pub fn parse(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "real" | "onchain" | "on_chain" => Self::Real,
            "simulate" | "mock" | "off" | "none" => Self::Simulate,
            _ => Self::Auto,
        }
    }

    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Real => "real",
            Self::Simulate => "simulate",
            Self::Auto => "auto",
        }
    }
}

/// RPC 地址是否回环（本地 devnet）。只有回环链才允许代接 outbox——
/// 公网测试网/主网的合约配置绝不由服务端写。
#[must_use]
pub fn is_loopback_rpc(rpc_url: &str) -> bool {
    let rest = rpc_url
        .trim()
        .trim_start_matches("http://")
        .trim_start_matches("https://");
    let host = rest.split([':', '/']).next().unwrap_or(rest).trim_matches('"');
    host == "localhost" || host == "127.0.0.1" || host == "::1" || host.starts_with("127.")
}

/// EVM 地址 hex（0x 前缀，大小写不限）→ 20 字节。
fn parse_address(s: &str) -> Option<[u8; 20]> {
    let hex = s.trim().trim_start_matches("0x");
    if hex.len() != 40 {
        return None;
    }
    let bytes = hex::decode(hex).ok()?;
    bytes.try_into().ok()
}

/// 事件 indexed address topic（32B 左补零）→ 20 字节（高 12B 非零拒绝）。
fn address_from_topic(topic: &str) -> Option<[u8; 20]> {
    let digits = topic.trim().trim_start_matches("0x");
    if digits.len() != 64 {
        return None;
    }
    let bytes = hex::decode(digits).ok()?;
    if bytes[..12].iter().any(|&b| b != 0) {
        return None;
    }
    Some(bytes[12..].try_into().expect("20 bytes"))
}

/// `u256`/任意长度大端 → u128（高位非零饱和；不足 16 字节左补零——
/// JSON-RPC quantity/uint256 的紧凑 hex 解码后长度不固定）。
fn u128_from_be(bytes: &[u8]) -> u128 {
    if bytes.len() > 16 {
        if bytes[..bytes.len() - 16].iter().any(|&b| b != 0) {
            return u128::MAX;
        }
        return u128::from_be_bytes(
            bytes[bytes.len() - 16..].try_into().expect("16 bytes"),
        );
    }
    let mut buf = [0u8; 16];
    buf[16 - bytes.len()..].copy_from_slice(bytes);
    u128::from_be_bytes(buf)
}

pub struct MonadVaultProvider {
    rpc_url: String,
    bridge: [u8; 20],
    from_block: u64,
    source_chain: u64,
    http: reqwest::Client,
    /// 出金打款形态（`MONAD_PAYOUT_MODE`）。
    payout_mode: PayoutMode,
    /// 打款发起账户（解锁 EOA；`MONAD_PAYOUT_OPERATOR` → 回落
    /// `STARKNET_OPERATOR_ADDRESS`）；None = 无法发起真实打款。
    payout_operator: Option<[u8; 20]>,
    /// 链重置告警去重：记录最近一次已告警的链头，避免同一停滞游标每 2s 刷屏。
    rewind_warned_head: std::sync::atomic::AtomicU64,
}

/// 游标越过链头超过这个块数，就不再是「刚处理完最新一块」的正常领先（那种只有
/// 1 块），也不是普通 reorg（anvil/devnet 深度为 0，主网远小于此），而是**链被
/// 重置或换链**。2026-10-09 本地实测：anvil 重启后链头从 150+ 回到 1，游标永远
/// 领先 → 新的 `depositNative` 存款**永远不会被扫到**，买入流程无声卡死。
/// 检测到就退回 `from_block` 重扫；重复事件由 sequencer 的 `deposit_id`
/// （tx_hash + event_index）幂等层丢弃、只推游标，因此重扫不会双铸。
const CHAIN_RESET_MARGIN: u64 = 64;

/// 存款扫描起点决策（纯函数，便于单测）。
///
/// 返回 `Some((起点, 是否链重置))`；`None` = 本轮无事可做（游标已追平链头）。
fn deposit_scan_start(from_block: u64, cursor: u64, latest: u64) -> Option<(u64, bool)> {
    if cursor.saturating_sub(latest) > CHAIN_RESET_MARGIN {
        return Some((from_block, true));
    }
    let nominal = from_block.max(cursor);
    if nominal > latest {
        None
    } else {
        Some((nominal, false))
    }
}

/// 打款失败分类：`Config` = 配置/接线不足（`auto` 可降级 simulate），
/// `Chain` = 真实执行失败（revert/储备不足/RPC 故障——一律上抛重试）。
enum PayoutFail {
    Config(String),
    Chain(String),
}

impl From<PayoutFail> for String {
    fn from(e: PayoutFail) -> Self {
        match e {
            PayoutFail::Config(m) | PayoutFail::Chain(m) => m,
        }
    }
}

impl MonadVaultProvider {
    /// 从环境构造；`MONAD_RPC_URL`/`MONAD_L1BRIDGE_ADDRESS` 缺失即报错
    /// （provider 选择处已按 env 前置判断，走到这里说明配置不完整）。
    pub fn from_env() -> Result<Self, String> {
        let rpc_url = std::env::var("MONAD_RPC_URL").map_err(|_| "MONAD_RPC_URL not set".to_string())?;
        let bridge = parse_address(
            &std::env::var("MONAD_L1BRIDGE_ADDRESS")
                .map_err(|_| "MONAD_L1BRIDGE_ADDRESS not set".to_string())?,
        )
        .ok_or_else(|| "MONAD_L1BRIDGE_ADDRESS invalid (expect 0x + 40 hex)".to_string())?;
        let from_block = std::env::var("MONAD_DEPOSIT_FROM_BLOCK")
            .ok()
            .and_then(|s| s.parse().ok())
            .unwrap_or(0);
        // source_chain 仅作 deposit_id 幂等键原料；取 RPC 实际 chainId，
        // 取不到时用 0（幂等键仍然含 tx_hash + event_index，不失效）。
        let http = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(15))
            .build()
            .map_err(|e| format!("http client: {e}"))?;
        let payout_mode = PayoutMode::parse(
            &std::env::var("MONAD_PAYOUT_MODE").unwrap_or_else(|_| "auto".to_string()),
        );
        // 打款账户：出金专用 env 优先，回落既有的运营方地址（.env.smoke 里
        // 就是 anvil 预置解锁账户 #0）。
        let payout_operator = std::env::var("MONAD_PAYOUT_OPERATOR")
            .or_else(|_| std::env::var("STARKNET_OPERATOR_ADDRESS"))
            .ok()
            .and_then(|s| parse_address(&s));
        if payout_mode != PayoutMode::Simulate && payout_operator.is_none() {
            tracing::warn!(
                "[monad-payout] no payout operator EOA (MONAD_PAYOUT_OPERATOR / STARKNET_OPERATOR_ADDRESS) — \
                 money-out payouts will be marked SIMULATED (ledger only, no on-chain tx)"
            );
        }
        Ok(Self {
            rpc_url,
            bridge,
            from_block,
            source_chain: 0,
            http,
            payout_mode,
            payout_operator,
            rewind_warned_head: std::sync::atomic::AtomicU64::new(u64::MAX),
        })
    }

    /// 启动日志用（不含密钥面）。
    pub fn rpc_url_for_log(&self) -> &str {
        &self.rpc_url
    }

    pub fn bridge_for_log(&self) -> [u8; 20] {
        self.bridge
    }

    /// 出金腿配置（观测/REST 文案用）。
    #[must_use]
    pub fn payout_mode_for_log(&self) -> &'static str {
        self.payout_mode.as_str()
    }

    /// 同步 JSON-RPC POST（VaultProvider 为同步 trait；与 StarknetVaultProvider
    /// 相同的 block_in_place 模式——桥循环在 tokio worker 上跑）。
    fn rpc(&self, method: &str, params: serde_json::Value) -> Result<serde_json::Value, String> {        let body = serde_json::json!({
            "jsonrpc": "2.0", "id": 1, "method": method, "params": params
        });
        tokio::task::block_in_place(|| {
            tokio::runtime::Handle::current().block_on(async {
                let resp = self
                    .http
                    .post(&self.rpc_url)
                    .json(&body)
                    .send()
                    .await
                    .map_err(|e| format!("rpc http: {e}"))?;
                let v: serde_json::Value =
                    resp.json().await.map_err(|e| format!("rpc json: {e}"))?;
                if let Some(err) = v.get("error") {
                    return Err(format!("rpc {method}: {err}"));
                }
                Ok(v["result"].clone())
            })
        })
    }

    /// 单条日志 → DepositEvent。topics = [topic0, nonce, token, to]，
    /// data = amount（非索引 uint256）。
    fn decode_log(&self, log: &serde_json::Value) -> Option<DepositEvent> {
        let addr_hex = log.get("address")?.as_str()?;
        if parse_address(addr_hex)? != self.bridge {
            return None;
        }
        let topics = log.get("topics")?.as_array()?;
        let topic0 = format!("0x{}", hex::encode(deposit_topic0()));
        if topics.len() < 4
            || !topics[0]
                .as_str()?
                .eq_ignore_ascii_case(&topic0)
        {
            return None;
        }
        let to_topic = topics[3].as_str()?;
        let to20 = address_from_topic(to_topic)?;
        // felt 形态 32B（与 dev faucet / Starknet 事件同一 owner 编码）。
        let mut owner = [0u8; 32];
        owner[12..].copy_from_slice(&to20);

        let tx_hash: [u8; 32] = hex::decode(log.get("transactionHash")?.as_str()?.trim_start_matches("0x"))
            .ok()?
            .try_into()
            .ok()?;
        let block = u64::from_str_radix(
            log.get("blockNumber")?.as_str()?.trim_start_matches("0x"),
            16,
        )
        .ok()?;
        let event_index = log
            .get("logIndex")
            .and_then(|v| v.as_str())
            .and_then(|s| u64::from_str_radix(s.trim_start_matches("0x"), 16).ok())
            .unwrap_or(0);
        let amount = log
            .get("data")
            .and_then(|v| v.as_str())
            .map(|s| hex::decode(s.trim_start_matches("0x")).unwrap_or_default())
            .filter(|d| !d.is_empty())
            .map(|d| u128_from_be(&d))
            .unwrap_or(0);
        let mut vault = [0u8; 32];
        vault[12..].copy_from_slice(&self.bridge);
        Some(DepositEvent {
            source_chain: self.source_chain,
            vault,
            tx_hash,
            event_index,
            owner,
            amount: u64::try_from(amount).unwrap_or(u64::MAX),
            seq: block,
        })
    }
}

// ===== 出金腿（pay_withdrawal 的实现体）=====

impl MonadVaultProvider {
    /// felt 形态收款地址（32B 大端，EVM 地址高 12 字节为零）→ 20 字节。
    fn evm_recipient(payout_address: &[u8; 32]) -> Result<[u8; 20], String> {
        if payout_address[..12].iter().any(|&b| b != 0) {
            return Err(format!(
                "payout address 0x{} is not an EVM address (12 leading bytes must be zero)",
                hex::encode(payout_address)
            ));
        }
        Ok(payout_address[12..].try_into().expect("20 bytes"))
    }

    /// address → ABI 字（32B 左补零）。
    fn word_address(addr: &[u8; 20]) -> [u8; 32] {
        let mut w = [0u8; 32];
        w[12..].copy_from_slice(addr);
        w
    }

    /// u64 → ABI 字（32B 左补零）。
    fn word_u64(v: u64) -> [u8; 32] {
        let mut w = [0u8; 32];
        w[24..].copy_from_slice(&v.to_be_bytes());
        w
    }

    /// 静态参数 calldata：selector ‖ 每个 32B 字（address/uint256 都是
    /// 单字内联编码，无 offset 头表）。
    fn encode_call(sel: [u8; 4], args: &[[u8; 32]]) -> String {
        let mut out = format!("0x{}", hex::encode(sel));
        for a in args {
            out.push_str(&hex::encode(a));
        }
        out
    }

    /// EIP-1193 quantity（0x hex，可能剥前导零）→ u128。
    fn quantity(value: &serde_json::Value) -> Option<u128> {
        let digits = value.as_str()?.trim_start_matches("0x");
        if digits.is_empty() {
            return Some(0);
        }
        let padded = if digits.len() % 2 == 1 {
            format!("0{digits}")
        } else {
            digits.to_string()
        };
        let bytes = hex::decode(&padded).ok()?;
        Some(u128_from_be(&bytes))
    }

    /// 公开 view 读一个 address 槽（`outbox()` / `authority()`）。
    fn read_address_slot(&self, signature: &str) -> Result<[u8; 20], PayoutFail> {
        let data = format!("0x{}", hex::encode(selector(signature)));
        let params = serde_json::json!([
            { "to": format!("0x{}", hex::encode(self.bridge)), "data": data },
            "latest"
        ]);
        let v = self.rpc("eth_call", params).map_err(PayoutFail::Chain)?;
        let hex_str = v.as_str().unwrap_or("0x");
        let digits = hex_str.trim_start_matches("0x");
        // 32B 字的后 20 字节 = address；全零 = 未设置。
        let bytes = hex::decode(if digits.len() % 2 == 1 {
            format!("0{digits}")
        } else {
            digits.to_string()
        })
        .map_err(|e| PayoutFail::Chain(format!("{signature} hex: {e}")))?;
        if bytes.len() < 20 {
            return Err(PayoutFail::Chain(format!("{signature}: short result")));
        }
        Ok(bytes[bytes.len() - 20..].try_into().expect("20 bytes"))
    }

    /// 发一笔合约调用（estimateGas → limit×11/10+1 → eth_sendTransaction →
    /// 等回执核对 status==0x1），返回 32B 交易哈希。
    ///
    /// anvil 对解锁账户代签（本地 devnet 无 keystore 面）；Monad 测试网按
    /// limit 计费，gas 余量口径与 `client/src/starknet/monadWallet.ts`
    /// (`buildMonadTxParams`) 与部署脚本一致（×11/10+1）。
    fn send_tx(&self, from: &[u8; 20], data: &str) -> Result<[u8; 32], PayoutFail> {
        let from_hex = format!("0x{}", hex::encode(from));
        let to_hex = format!("0x{}", hex::encode(self.bridge));
        let tx = serde_json::json!({ "from": from_hex, "to": to_hex, "data": data, "value": "0x0" });
        let est = self
            .rpc("eth_estimateGas", serde_json::json!([tx]))
            .map_err(PayoutFail::Chain)?;
        let est = Self::quantity(&est).ok_or_else(|| {
            PayoutFail::Chain("eth_estimateGas: unexpected result".to_string())
        })?;
        let est = u64::try_from(est).unwrap_or(u64::MAX);
        if est == 0 {
            return Err(PayoutFail::Chain("eth_estimateGas returned 0".into()));
        }
        let gas_price = self
            .rpc("eth_gasPrice", serde_json::json!([]))
            .map_err(PayoutFail::Chain)?;
        let gp = Self::quantity(&gas_price).unwrap_or(1_000_000_000);
        let gp = u64::try_from(gp).unwrap_or(1_000_000_000);
        let gas = est.saturating_mul(11) / 10 + 1;
        let params = serde_json::json!([{
            "from": from_hex,
            "to": to_hex,
            "data": data,
            "value": "0x0",
            "gas": format!("0x{gas:x}"),
            "gasPrice": format!("0x{gp:x}"),
        }]);
        let hash = self
            .rpc("eth_sendTransaction", params)
            .map_err(PayoutFail::Chain)?;
        let tx_hex = hash
            .as_str()
            .ok_or_else(|| PayoutFail::Chain("eth_sendTransaction: no tx hash".to_string()))?
            .to_string();
        // 回执等待：30s 上限（anvil 即时，公网有出块延迟）——与
        // fetch_deposit_proof 的存款侧同口径。
        let deadline = Instant::now() + Duration::from_secs(30);
        loop {
            let receipt = self
                .rpc(
                    "eth_getTransactionReceipt",
                    serde_json::json!([tx_hex.clone()]),
                )
                .map_err(PayoutFail::Chain)?;
            if !receipt.is_null() {
                let status = receipt["status"].as_str().unwrap_or_default();
                if status != "0x1" {
                    return Err(PayoutFail::Chain(format!(
                        "bridge payout tx {tx_hex} status={status} (reverted)"
                    )));
                }
                let bytes = hex::decode(tx_hex.trim_start_matches("0x"))
                    .map_err(|e| PayoutFail::Chain(format!("tx hash hex: {e}")))?;
                return bytes
                    .try_into()
                    .map_err(|_| PayoutFail::Chain("tx hash not 32 bytes".to_string()));
            }
            if Instant::now() >= deadline {
                return Err(PayoutFail::Chain(format!(
                    "bridge payout tx {tx_hex} not confirmed within 30s"
                )));
            }
            std::thread::sleep(Duration::from_millis(300));
        }
    }

    /// 真实出金一笔：托管合约 `payoutNative(recipient, amount)`。
    ///
    /// 三道前置门：储备（合约余额）、支付口（outbox == 发起账户）、回执
    /// 状态。任一不过都是真失败——提现留在托管队列里有界重试，绝不
    /// 在失败路径上伪造已付。
    fn payout_native(&self, recipient: &[u8; 20], amount: u64) -> Result<[u8; 32], PayoutFail> {
        let operator = self.payout_operator.ok_or_else(|| {
            PayoutFail::Config(
                "no payout operator EOA (MONAD_PAYOUT_OPERATOR / STARKNET_OPERATOR_ADDRESS unset)"
                    .to_string(),
            )
        })?;
        if recipient == &[0u8; 20] {
            return Err(PayoutFail::Config("payout recipient is zero address".into()));
        }
        // 1. 储备门：合约余额不足时 payoutNative 的 call.value 必 revert，
        //    先读一次给可诊断的错。
        let reserve = self.reserve_snapshot().map_err(PayoutFail::Chain)?;
        if reserve < u128::from(amount) {
            return Err(PayoutFail::Chain(format!(
                "bridge reserve {reserve} wei < payout {amount} wei"
            )));
        }
        // 2. 支付口门：payoutNative 是 onlyOutbox。
        let outbox = self.read_address_slot(SIG_OUTBOX)?;
        if outbox != operator {
            if outbox != [0u8; 20] {
                return Err(PayoutFail::Config(format!(
                    "L1Bridge.outbox = 0x{} ≠ payout operator 0x{} (payoutNative would revert NotOutbox)",
                    hex::encode(outbox),
                    hex::encode(operator)
                )));
            }
            // 未接线：仅本地 devnet + operator 正是 bridge authority 时代接
            // 一次（setOutbox 一次性、不可逆；公网链绝不代接）。
            if !is_loopback_rpc(&self.rpc_url) {
                return Err(PayoutFail::Config(
                    "L1Bridge.outbox not wired and RPC is not a local devnet — refusing to auto-wire"
                        .to_string(),
                ));
            }
            let authority = self.read_address_slot(SIG_AUTHORITY)?;
            if authority != operator {
                return Err(PayoutFail::Config(format!(
                    "L1Bridge.outbox unset and operator 0x{} is not bridge authority 0x{}",
                    hex::encode(operator),
                    hex::encode(authority)
                )));
            }
            let wire = Self::encode_call(
                selector(SIG_SET_OUTBOX),
                &[Self::word_address(&operator)],
            );
            let tx = self.send_tx(&operator, &wire)?;
            tracing::warn!(
                "[monad-payout] DEV WIRING (local devnet only): setOutbox(operator 0x{}) accepted, tx 0x{} \
                 — production must wire a real L1Outbox (Merkle-proof gated), not an EOA",
                hex::encode(operator),
                hex::encode(tx)
            );
        }
        // 3. payoutNative(to, amount)。
        let data = Self::encode_call(
            selector(SIG_PAYOUT_NATIVE),
            &[Self::word_address(recipient), Self::word_u64(amount)],
        );
        self.send_tx(&operator, &data)
    }
}

impl VaultProvider for MonadVaultProvider {
    fn poll_deposits(&self, last_seq: u64) -> Result<Vec<DepositEvent>, String> {
        // 链头决定本轮能扫哪儿：正常领先 → 空轮询等下一块；
        // 越过安全垫 → 视为链重置，退回 from_block 重扫（幂等层防双铸）。
        let latest = self
            .rpc("eth_blockNumber", serde_json::json!([]))
            .ok()
            .and_then(|v| v.as_str().map(str::to_owned))
            .and_then(|hexn| u64::from_str_radix(hexn.trim_start_matches("0x"), 16).ok());
        let from = match latest.and_then(|latest| deposit_scan_start(self.from_block, last_seq, latest)) {
            Some((start, rewind)) => {
                if rewind
                    && self
                        .rewind_warned_head
                        .swap(latest.unwrap_or(u64::MAX), std::sync::atomic::Ordering::Relaxed)
                        != latest.unwrap_or(u64::MAX)
                {
                    tracing::warn!(
                        "[monad-deposit] 检测到链重置/换链：存款游标 {last_seq} 越过链头 {} 超过 {CHAIN_RESET_MARGIN} 块，\
                         已退回 from_block {start} 重扫（重复存款由 deposit_id 幂等层丢弃，不会双铸）",
                        latest.unwrap_or(0)
                    );
                }
                start
            }
            // 游标已追平链头（处理过最新一块后 cursor = latest+1）：静默空轮询，
            // 等下一个块再扫。anvil 等节点对 fromBlock > latest 会直接报错。
            None => return Ok(Vec::new()),
        };
        let params = serde_json::json!([{
            "fromBlock": format!("0x{from:x}"),
            "toBlock": "latest",
            "address": format!("0x{}", hex::encode(self.bridge)),
            "topics": [format!("0x{}", hex::encode(deposit_topic0()))],
        }]);
        let result = self.rpc("eth_getLogs", params)?;
        let logs = result
            .as_array()
            .cloned()
            .unwrap_or_default();
        let mut out: Vec<DepositEvent> = logs.iter().filter_map(|l| self.decode_log(l)).collect();
        // 同块内按 logIndex 排序（铸币顺序稳定 → 幂等键稳定）。
        out.sort_by_key(|e| (e.seq, e.event_index));
        Ok(out)
    }

    fn reserve_snapshot(&self) -> Result<u128, String> {
        let result = self.rpc(
            "eth_getBalance",
            serde_json::json!([
                format!("0x{}", hex::encode(self.bridge)),
                "latest"
            ]),
        )?;
        let wei_hex = result
            .as_str()
            .ok_or_else(|| "eth_getBalance: unexpected response".to_string())?;
        // EVM quantity 会剥前导零（奇数长度），hex::decode 只吃偶数位——左补零。
        let digits = wei_hex.trim_start_matches("0x");
        let digits = if digits.len() % 2 == 1 {
            format!("0{digits}")
        } else {
            digits.to_string()
        };
        let bytes = hex::decode(&digits).map_err(|e| format!("eth_getBalance hex: {e}"))?;
        Ok(u128_from_be(&bytes))
    }

    fn pay_withdrawal(
        &self,
        payout_address: &[u8; 32],
        amount: u64,
        request_id: &[u8; 32],
    ) -> Result<[u8; 32], String> {
        if amount == 0 {
            return Err("monad payout amount must be > 0".into());
        }
        let recipient = Self::evm_recipient(payout_address)?;
        if self.payout_mode == PayoutMode::Simulate {
            let tx = simulated_tx_hash(request_id);
            tracing::warn!(
                "[monad-payout] SIMULATED payout (MONAD_PAYOUT_MODE=simulate): {} wei → 0x{} \
                 request 0x{} — ledger advanced, NO on-chain transaction",
                amount,
                hex::encode(recipient),
                hex::encode(request_id)
            );
            return Ok(tx);
        }
        match self.payout_native(&recipient, amount) {
            Ok(tx) => {
                tracing::info!(
                    "[monad-payout] on-chain payout: {} wei → 0x{} (tx 0x{}, request 0x{})",
                    amount,
                    hex::encode(recipient),
                    hex::encode(tx),
                    hex::encode(request_id)
                );
                Ok(tx)
            }
            Err(PayoutFail::Chain(msg)) => {
                // 真实执行失败：上抛，托管执行器按 MAX_PAY_ATTEMPTS 有界重试
                // （note 已销毁、款未付——这是诚实的"待人工/待重试"态）。
                Err(format!("monad payout failed: {msg}"))
            }
            Err(PayoutFail::Config(msg)) => {
                if self.payout_mode == PayoutMode::Real {
                    return Err(format!("monad payout rejected (mode=real): {msg}"));
                }
                tracing::warn!(
                    "[monad-payout] real payout unavailable ({msg}) — paying SIMULATED {} wei → 0x{} \
                     for request 0x{}; payout leg is NOT on-chain",
                    amount,
                    hex::encode(recipient),
                    hex::encode(request_id)
                );
                Ok(simulated_tx_hash(request_id))
            }
        }
    }

    /// 合成哈希 = 模拟打款（账本已付、链上未动）。
    fn payout_is_simulated(&self, tx_hash: &[u8; 32]) -> bool {
        is_simulated_tx(tx_hash)
    }

    /// 只有 `MONAD_PAYOUT_MODE=simulate` 能承诺"绝不出链"。
    /// `auto` 会在运行时按配置优劣二选一（可能走 `payoutNative` 真交易），
    /// `real` 更是必出链——两者都必须按"能移动真钱"对待，因此启动负债重放
    /// 对它们只告警不自动重付（`payoutNative` 无 request_id 幂等键）。
    fn payout_moves_real_funds(&self) -> bool {
        self.payout_mode != PayoutMode::Simulate
    }
}

// ===== 买入存证核验（SIT_DOWN_V2 携带 EVM tx hash 时） =====

/// 解码后的买入存证。
struct DepositProof {
    to: [u8; 20],
    amount: u128,
}

/// `eth_getTransactionReceipt` → 交易成功 + 找到本 bridge 的
/// DepositInitiated 日志。REVERTED 即拒。
async fn fetch_deposit_proof(
    provider: &MonadVaultProvider,
    tx_hash: &str,
) -> Result<DepositProof, String> {
    let body = serde_json::json!({
        "jsonrpc": "2.0", "id": 1,
        "method": "eth_getTransactionReceipt",
        "params": [tx_hash]
    });
    let http = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|e| format!("http client: {e}"))?;
    // 回执未上链时轮询（anvil 即时；公网有 ~1s 延迟），30s 上限——
    // 与 Starknet 路径同一验收口径（钱包返回哈希 ≠ 上链确认）。
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(30);
    loop {
        let v: serde_json::Value = http
            .post(&provider.rpc_url)
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("receipt http: {e}"))?
            .json()
            .await
            .map_err(|e| format!("receipt json: {e}"))?;
        if let Some(err) = v.get("error") {
            return Err(format!("receipt rpc: {err}"));
        }
        let result = &v["result"];
        if !result.is_null() {
            let status = result["status"].as_str().unwrap_or_default();
            if status != "0x1" {
                return Err(format!("monad deposit tx {tx_hash} status={status} (not success)"));
            }
            // 地址/topic 比较统一到字节/小写（anvil 回执地址是 EIP-55 大小写）。
            let bridge20 = provider.bridge_for_log();
            let topic0 = format!("0x{}", hex::encode(deposit_topic0()));
            if let Some(logs) = result["logs"].as_array() {
                for log in logs {
                    let addr_ok = log["address"]
                        .as_str()
                        .and_then(parse_address)
                        .is_some_and(|a| a == bridge20);
                    let topic_ok = log["topics"]
                        .as_array()
                        .and_then(|t| t.first())
                        .and_then(|t| t.as_str())
                        .is_some_and(|t| t.eq_ignore_ascii_case(&topic0));
                    if !addr_ok || !topic_ok {
                        continue;
                    }
                    // decode_log 复用（provider 已持有 bridge/topic 校验）。
                    if let Some(ev) = provider.decode_log(log) {
                        let mut to = [0u8; 20];
                        to.copy_from_slice(&ev.owner[12..]);
                        let data = log["data"].as_str().unwrap_or("0x0");
                        let amount = hex::decode(data.trim_start_matches("0x"))
                            .map(|d| u128_from_be(&d))
                            .unwrap_or(0);
                        return Ok(DepositProof { to, amount });
                    }
                }
            }
            return Err(format!(
                "monad deposit tx {tx_hash} has no L1Bridge DepositInitiated event"
            ));
        }
        if tokio::time::Instant::now() >= deadline {
            return Err(format!("monad deposit tx {tx_hash} not confirmed within 30s"));
        }
        tokio::time::sleep(std::time::Duration::from_millis(1000)).await;
    }
}

/// SIT_DOWN_V2 存证核验 + 即时铸 note：
/// 1. 回执成功且 DepositInitiated.to == 玩家钱包、
///    `已可用余额 + 存款面额 ≥ chips×WEI_PER_CHIP`（客户端只补差额上链，
///    已有 note 余额的部分不重复锁仓）；
/// 2. 直接推一轮存款桥（process_deposits_once 同步提交 Deposit op），
///    不等 200ms 桥循环——入座前的余额读数即含新铸 note。
///
/// 仅在 `TEXAS_APPCHAIN_PROVIDER=monad` 时由入座校验调用（Starknet 哈希
/// 与 zchain-buyin: 前缀哈希都不进这里）。
pub async fn verify_deposit_and_mint(
    tx_hash: &str,
    buyer: &str,
    chips: i64,
    already_available_chips: i64,
) -> Result<(), String> {
    let provider = MonadVaultProvider::from_env()?;
    let proof = fetch_deposit_proof(&provider, tx_hash).await?;
    let buyer20 = parse_address(buyer)
        .ok_or_else(|| format!("buyer address invalid: {buyer}"))?;
    if proof.to != buyer20 {
        return Err(format!(
            "monad deposit recipient {} != buyer {}",
            hex::encode(proof.to),
            hex::encode(buyer20)
        ));
    }
    let required = (chips.max(0) as u128)
        .checked_mul(crate::starknet::config::WEI_PER_CHIP)
        .ok_or("chip amount overflow")?;
    let covered = (already_available_chips.max(0) as u128)
        .saturating_mul(crate::starknet::config::WEI_PER_CHIP)
        .saturating_add(proof.amount);
    if covered < required {
        return Err(format!(
            "monad deposit {} wei + available balance < required {} wei",
            proof.amount, required
        ));
    }
    // 即时铸 note（同步；幂等由 deposit_id 兜底——桥循环重放无害）。
    let rt = super::runtime::runtime()
        .ok_or_else(|| "appchain runtime not enabled".to_string())?;
    super::bridge::process_deposits_once(rt)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 存款游标决策：正常领先空转、追平后继续扫、链重置退回 from_block。
    #[test]
    fn deposit_scan_start_handles_normal_advance_and_chain_reset() {
        // from_block=7（桥部署块）
        // ① 游标刚好在链头之后 1 块：典型「已处理最新块」→ 本轮无事可做。
        assert_eq!(deposit_scan_start(7, 151, 150), None);
        // ② 领先但不超安全垫（例如节点落后几块）：仍空转，不重扫历史。
        assert_eq!(deposit_scan_start(7, 200, 150), None);
        // ③ 游标落后链头：从游标继续扫。
        assert_eq!(deposit_scan_start(7, 100, 150), Some((100, false)));
        // ④ 游标低于 from_block：never before the bridge existed。
        assert_eq!(deposit_scan_start(120, 3, 150), Some((120, false)));
        // ⑤ 链重置（anvil 重启：游标 151、链头 1）→ 退回 from_block 并标记 rewind。
        assert_eq!(deposit_scan_start(7, 151, 1), Some((7, true)));
        // ⑥ 边界：正好等于安全垫不算重置（保守：宁可等链长回来）。
        assert_eq!(deposit_scan_start(7, 151, 87), None);
        assert_eq!(deposit_scan_start(7, 152, 87), Some((7, true)));
    }

    #[test]
    fn topic_and_address_parsing() {
        // 主题锚定 cast keccak "DepositInitiated(uint256,address,address,uint256)"
        // （2026-10-06 anvil 实链事件核对值）。
        assert_eq!(
            hex::encode(deposit_topic0()),
            "7142c1446622b71fb14ba6808d8d08a5973a86e4433f33546e133c1d6cfa86bc"
        );
        // 主题是 keccak256 签名哈希（前缀已知值自校验长度与确定性）。
        let t = deposit_topic0();
        assert_eq!(t, deposit_topic0());
        assert_eq!(t.len(), 32);
        assert_eq!(
            parse_address("0x8626f6940e2eb28930efb4cef49b2d1f2c9c1199"),
            Some([
                0x86, 0x26, 0xf6, 0x94, 0x0e, 0x2e, 0xb2, 0x89, 0x30, 0xef, 0xb4, 0xce, 0xf4, 0x9b,
                0x2d, 0x1f, 0x2c, 0x9c, 0x11, 0x99
            ])
        );
        assert_eq!(parse_address("0x123"), None);
        assert_eq!(parse_address("nothex"), None);
    }

    #[test]
    fn u128_saturation() {
        assert_eq!(u128_from_be(&[1u8]), 1);
        assert_eq!(u128_from_be(&[0xffu8; 32]), u128::MAX);
        assert_eq!(
            u128_from_be(&[1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]),
            u128::MAX
        );
    }

    #[test]
    fn decode_anvil_deposit_log() {
        // 2026-10-06 anvil 实链事件（地址 EIP-55 大小写、紧凑 quantity）。
        let provider = MonadVaultProvider {
            rpc_url: "http://127.0.0.1:8545".into(),
            bridge: parse_address("0x5FbDB2315678afecb367f032d93F642f64180aa3").unwrap(),
            from_block: 0,
            source_chain: 0,
            http: reqwest::Client::new(),
            payout_mode: PayoutMode::Simulate,
            payout_operator: None,
            rewind_warned_head: std::sync::atomic::AtomicU64::new(u64::MAX),
        };
        let log: serde_json::Value = serde_json::json!({
            "address": "0x5FbDB2315678afecb367f032d93F642f64180aa3",
            "topics": [
                "0x7142c1446622b71fb14ba6808d8d08a5973a86e4433f33546e133c1d6cfa86bc",
                "0x0000000000000000000000000000000000000000000000000000000000000000",
                "0x0000000000000000000000000000000000000000000000000000000000000000",
                "0x000000000000000000000000f39fd6e51aad88f6f4ce6ab8827279cfffb92266"
            ],
            "data": "0x0000000000000000000000000000000000000000000000000de0b6b3a7640000",
            "blockNumber": "0x2",
            "transactionHash": "0x96f3a1f6d73b7949c29af265b4f7a7ae168a06fad97a12d3d1b108b4f5fbd223",
            "logIndex": "0x0"
        });
        let ev = provider.decode_log(&log).expect("decode anvil deposit log");
        assert_eq!(ev.amount, 1_000_000_000_000_000_000);
        assert_eq!(&ev.owner[12..], &parse_address("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266").unwrap()[..]);
        assert_eq!(ev.seq, 2);
    }

    /// selector 由签名串派生，且与 foundry 工件 `methodIdentifiers`
    /// （contracts/monad/out/L1Bridge.sol/L1Bridge.json，2026-10-09 核对）
    /// 逐字节全等——手抄 selector 曾错过（存款 selector 实为 0x33bb7f91）。
    #[test]
    fn payout_selectors_match_artifact() {
        assert_eq!(hex::encode(selector("depositNative(address)")), "33bb7f91");
        assert_eq!(hex::encode(selector(SIG_PAYOUT_NATIVE)), "a6a11ee7");
        assert_eq!(hex::encode(selector(SIG_SET_OUTBOX)), "ff204f3b");
        assert_eq!(hex::encode(selector(SIG_OUTBOX)), "ce11e6ab");
        assert_eq!(hex::encode(selector(SIG_AUTHORITY)), "bf7e214f");
    }

    /// 静态参数 calldata 编码：selector + 32B 左对齐字。
    #[test]
    fn payout_calldata_encoding() {
        let op = parse_address("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266").unwrap();
        let data = MonadVaultProvider::encode_call(
            selector(SIG_PAYOUT_NATIVE),
            &[
                MonadVaultProvider::word_address(&op),
                MonadVaultProvider::word_u64(100_000_000_000_000_000),
            ],
        );
        assert_eq!(
            data,
            "0xa6a11ee7000000000000000000000000f39fd6e51aad88f6f4ce6ab8827279cfffb92266000000000000000000000000000000000000000000000000016345785d8a0000"
        );
    }

    /// 模拟哈希：确定性、带 SIMULAT1 域标签、可判别；真实哈希不会误判。
    #[test]
    fn simulated_tx_hash_is_marked_and_deterministic() {
        let rid = [0xABu8; 32];
        let a = simulated_tx_hash(&rid);
        assert_eq!(a, simulated_tx_hash(&rid), "同请求同标识（关联号语义）");
        assert!(is_simulated_tx(&a));
        assert_ne!(a, simulated_tx_hash(&[0xACu8; 32]), "异请求异标识");
        // 真 EVM 交易哈希（首字节非 S）绝不判成模拟。
        let real: [u8; 32] = <[u8; 32]>::try_from(
            hex::decode("96f3a1f6d73b7949c29af265b4f7a7ae168a06fad97a12d3d1b108b4f5fbd223").unwrap(),
        )
        .unwrap();
        assert!(!is_simulated_tx(&real));
    }

    /// felt → EVM 地址门：高 12 字节非零（Starknet 形态 felt）拒。
    #[test]
    fn evm_recipient_requires_felt_padding() {
        let mut felt = [0u8; 32];
        felt[12..].copy_from_slice(
            &parse_address("0x70997970C51812dc3A010C7d01b50e0d17dc79C8").unwrap(),
        );
        assert_eq!(
            MonadVaultProvider::evm_recipient(&felt).unwrap(),
            parse_address("0x70997970C51812dc3A010C7d01b50e0d17dc79C8").unwrap()
        );
        felt[0] = 1;
        assert!(MonadVaultProvider::evm_recipient(&felt).is_err());
    }

    /// 只有回环 RPC 才允许代接 outbox（公网链绝不写配置）。
    #[test]
    fn loopback_rpc_detection_gates_dev_wiring() {
        assert!(is_loopback_rpc("http://127.0.0.1:8545"));
        assert!(is_loopback_rpc("http://localhost:8545/"));
        assert!(!is_loopback_rpc("https://testnet-rpc.monad.xyz"));
    }

    /// PayoutMode 解析：未知值回落 auto（缺省语义不变）。
    #[test]
    fn payout_mode_parsing() {
        assert_eq!(PayoutMode::parse("REAL"), PayoutMode::Real);
        assert_eq!(PayoutMode::parse("simulate"), PayoutMode::Simulate);
        assert_eq!(PayoutMode::parse(""), PayoutMode::Auto);
        assert_eq!(PayoutMode::parse("garbage"), PayoutMode::Auto);
    }

    /// simulate 模式：不碰链，返回带标记的合成哈希（payout_is_simulated 真）。
    #[test]
    fn simulate_mode_pays_marked_tx_without_chain() {
        let provider = MonadVaultProvider {
            rpc_url: "http://127.0.0.1:1".into(), // 不可达也不该被调用
            bridge: parse_address("0x5FbDB2315678afecb367f032d93F642f64180aa3").unwrap(),
            from_block: 0,
            source_chain: 0,
            http: reqwest::Client::new(),
            payout_mode: PayoutMode::Simulate,
            payout_operator: None,
            rewind_warned_head: std::sync::atomic::AtomicU64::new(u64::MAX),
        };
        let mut recipient = [0u8; 32];
        recipient[12..].copy_from_slice(
            &parse_address("0x70997970C51812dc3A010C7d01b50e0d17dc79C8").unwrap(),
        );
        let tx = provider
            .pay_withdrawal(&recipient, 1_000, &[0x11; 32])
            .expect("simulate payout");
        assert!(is_simulated_tx(&tx));
        use super::super::bridge::VaultProvider;
        assert!(provider.payout_is_simulated(&tx));
        // 零额与非法收款人 fail-closed（不产生"已付"记录）。
        assert!(provider.pay_withdrawal(&recipient, 0, &[0x11; 32]).is_err());
        assert!(provider.pay_withdrawal(&[0x99; 32], 1, &[0x11; 32]).is_err());
    }
}
