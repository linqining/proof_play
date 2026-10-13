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
//! - `real`——运营方 EOA（`MONAD_PAYOUT_OPERATOR`，缺省回落
//!   `STARKNET_OPERATOR_ADDRESS`）调 L1Bridge `payoutNative(to, amount)`，等回执并
//!   核对 `status == 0x1`，返回真实交易哈希；任何失败一律报错（托管队列有界重试），
//!   绝不降级成假交易。**签名分两条腿**（见 [`super::evm_signer`]）：配了本地私钥
//!   （`MONAD_PAYOUT_KEY_FILE`）就自签走 `eth_sendRawTransaction`——这是公共测试网
//!   唯一可行的路（实测该 RPC `eth_accounts` = []、`eth_sendTransaction` = -32601）；
//!   没配则退回节点代签，仅在本地 devnet 成立。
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
use super::evm_signer::{
    DEFAULT_OPERATOR_KEY_PATH, EvmSigner, KEY_FILE_ENV, LegacyTx,
};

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
pub(crate) fn parse_address(s: &str) -> Option<[u8; 20]> {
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
    /// 本地签名钥匙（`MONAD_PAYOUT_KEY_FILE`）。**公共测试网节点不签**
    /// （实测 `eth_accounts` = []、`eth_sendTransaction` = -32601），所以
    /// None 时在公网链上真实打款腿根本发不出去——`auto` 据此降级 simulate，
    /// 而不是发一笔必被拒的交易再让托管队列空转重试。
    signer: Option<EvmSigner>,
    /// `eth_chainId` 缓存（0 = 未解析）。EIP-155 摘要域必须绑链 ID，
    /// 拿配置值猜而不问节点，等于给重放留口子。
    chain_id: std::sync::atomic::AtomicU64,
    /// 链重置告警去重：记录最近一次已告警的链头，避免同一停滞游标每 2s 刷屏。
    rewind_warned_head: std::sync::atomic::AtomicU64,
}

/// 出金签名腿三态（**纯函数**判据）：`payout_native` 的签名能力门与启动日志
/// 共用它，避免"日志说能用、真要打款时才发现不能用"这种两套口径。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SigningLeg {
    /// 本地自签 → `eth_sendRawTransaction`（公网链唯一可行路）。
    LocalKey,
    /// 节点代签 → `eth_sendTransaction`（只有本地 devnet 成立）。
    NodeSideDevnet,
    /// 公网链 + 没有钥匙：这笔钱出不了链。
    Unavailable,
}

#[must_use]
fn signing_leg(rpc_url: &str, has_local_key: bool) -> SigningLeg {
    if has_local_key {
        SigningLeg::LocalKey
    } else if is_loopback_rpc(rpc_url) {
        SigningLeg::NodeSideDevnet
    } else {
        SigningLeg::Unavailable
    }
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
        // 本地签名钥匙。三条口径：
        // ① 文件不存在 = 没配（不是错误；出金腿按 payout_native 的签名能力门降级）；
        // ② 文件存在但读坏/权限过松，或派生地址 ≠ 打款账户 = **只废签名腿**。
        //    存款腿不需要这把钥匙，绝不为这个把整个 provider 退回 mock——
        //    from_env 返回 Err 的既有后果就是 fallback 到 MockVaultProvider
        //    （runtime.rs:814），那会连链上买入存款都扫不到，把一笔钱的问题
        //    放大成整条资金链不可用；
        // ③ 废签名腿时打 ERROR 并写明怎么修：随后 `real` 模式硬失败、
        //    `auto` 走 simulate，两者都在日志里点名，不静默。
        let signer = match EvmSigner::from_env() {
            Ok(None) => None,
            Ok(Some(candidate)) => match payout_operator {
                Some(operator) => match candidate.assert_signer_is(&operator) {
                    Ok(()) => {
                        tracing::info!(
                            "[monad-payout] local signing key loaded: operator 0x{} signs raw txs \
                             (eth_sendRawTransaction) — works on public RPC",
                            hex::encode(operator)
                        );
                        Some(candidate)
                    }
                    Err(e) => {
                        tracing::error!("[monad-payout] PAYOUT SIGNING LEG DISABLED: {e}");
                        None
                    }
                },
                // 有钥匙没账户：把钥匙对应的地址告诉运维，而不是自己猜一个
                None => {
                    tracing::error!(
                        "[monad-payout] PAYOUT SIGNING LEG DISABLED: signing key loaded for \
                         0x{} but no payout operator is configured — set \
                         MONAD_PAYOUT_OPERATOR=0x{}",
                        hex::encode(candidate.address()),
                        hex::encode(candidate.address())
                    );
                    None
                }
            },
            Err(e) => {
                tracing::error!(
                    "[monad-payout] PAYOUT SIGNING LEG DISABLED: {e} — fix the key file \
                     ({KEY_FILE_ENV}, 缺省 {DEFAULT_OPERATOR_KEY_PATH})"
                );
                None
            }
        };
        if payout_mode != PayoutMode::Simulate && signer.is_none() {
            match payout_operator {
                Some(operator) => {
                    let chain_note = if is_loopback_rpc(&rpc_url) {
                        "local devnet only — node-side signing (eth_sendTransaction) works here, \
                         a public RPC will refuse it"
                    } else {
                        "public RPC has no node-side signing (measured: eth_accounts=[], \
                         eth_sendTransaction=-32601) — real payouts cannot be sent on this chain"
                    };
                    tracing::warn!(
                        "[monad-payout] no usable local signing key ({}): operator 0x{} — {chain_note}; \
                         set {} if payouts must move real funds",
                        DEFAULT_OPERATOR_KEY_PATH,
                        hex::encode(operator),
                        KEY_FILE_ENV
                    );
                }
                None => tracing::warn!(
                    "[monad-payout] no payout operator EOA (MONAD_PAYOUT_OPERATOR / STARKNET_OPERATOR_ADDRESS) — \
                     money-out payouts will be marked SIMULATED (ledger only, no on-chain tx)"
                ),
            }
        }
        Ok(Self {
            rpc_url,
            bridge,
            from_block,
            source_chain: 0,
            http,
            payout_mode,
            payout_operator,
            signer,
            chain_id: std::sync::atomic::AtomicU64::new(0),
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

    /// 出金**签名腿**（启动日志用；不含任何密钥材料）。一行就能看出这笔钱
    /// 到底能不能出链：本地自签 / 节点代签（仅 devnet）/ 不可用（公网链）。
    #[must_use]
    pub fn payout_signing_for_log(&self) -> &'static str {
        match signing_leg(&self.rpc_url, self.signer.is_some()) {
            SigningLeg::LocalKey => "local-key(raw-tx)",
            SigningLeg::NodeSideDevnet => "node-side(devnet)",
            SigningLeg::Unavailable => "unavailable(public-rpc)",
        }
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
    /// 只用到 RPC 腿的最小装配（testnet airdrop，`crate::airdrop`）：不读桥
    /// 配置、不带打款状态机——`eth_chainId` / 自签原生转账 / 回执核对就够。
    /// `bridge` 为零地址：这些腿从不触碰合约调用，别把它当可用 provider 扩散
    /// 到出入金路径（那些必须走 `from_env` 的完整配置门）。
    pub(crate) fn rpc_only(rpc_url: &str) -> Result<Self, String> {
        Ok(Self {
            rpc_url: rpc_url.to_string(),
            bridge: [0u8; 20],
            from_block: 0,
            source_chain: 0,
            http: reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(15))
                .build()
                .map_err(|e| format!("http client: {e}"))?,
            payout_mode: PayoutMode::Simulate,
            payout_operator: None,
            signer: None,
            chain_id: std::sync::atomic::AtomicU64::new(0),
            rewind_warned_head: std::sync::atomic::AtomicU64::new(u64::MAX),
        })
    }

    /// 网络门用的链 ID 读数（[`Self::resolve_chain_id`] 的对外口，缓存同源：
    /// 门判过的链与随后签名用的 EIP-155 域不可能分叉）。
    pub(crate) fn eth_chain_id(&self) -> Result<u64, String> {
        self.resolve_chain_id()
            .map_err(|e| match e { PayoutFail::Config(m) | PayoutFail::Chain(m) => m })
    }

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

    /// 发一笔合约调用：有本地签名钥匙走 `eth_sendRawTransaction`（公网链的
    /// 唯一可行路，见 [`super::evm_signer`] 模块头实测口径），否则交给节点
    /// 代签（`eth_sendTransaction`，只有本地 devnet 支持）。两条腿共用同一
    /// 「estimate → limit×11/10+1 → 发送 → 等回执核对 status==0x1」口径。
    fn send_tx(&self, from: &[u8; 20], data: &str) -> Result<[u8; 32], PayoutFail> {
        if let Some(signer) = &self.signer {
            return self.send_signed_tx(signer, from, data);
        }
        self.send_node_tx(from, data)
    }

    /// gas 上限：`eth_estimateGas` ×11/10 + 1（与
    /// `client/src/starknet/monadWallet.ts` (`buildMonadTxParams`) 及部署脚本
    /// 同口径）。必须带 `from`：节点缺 `from` 时按零地址估算会 OutOfFunds 报错。
    fn estimate_gas(&self, from_hex: &str, data: &str) -> Result<u64, PayoutFail> {
        let tx = serde_json::json!({
            "from": from_hex,
            "to": format!("0x{}", hex::encode(self.bridge)),
            "data": data,
            "value": "0x0",
        });
        let est = self
            .rpc("eth_estimateGas", serde_json::json!([tx]))
            .map_err(PayoutFail::Chain)?;
        Self::gas_with_headroom(est)
    }

    /// 原生转账腿的 gas 估算（testnet airdrop）：任意 `to` + 非零 `value`、
    /// 空 calldata；余量纪律与 [`Self::estimate_gas`] 全等（同一
    /// [`Self::gas_with_headroom`]，杜绝两处漂移）。
    fn estimate_gas_value(&self, from_hex: &str, to_hex: &str, value_wei: u128) -> Result<u64, PayoutFail> {
        let tx = serde_json::json!({
            "from": from_hex,
            "to": to_hex,
            "data": "0x",
            "value": format!("0x{value_wei:x}"),
        });
        let est = self
            .rpc("eth_estimateGas", serde_json::json!([tx]))
            .map_err(PayoutFail::Chain)?;
        Self::gas_with_headroom(est)
    }

    /// `eth_estimateGas` 结果 → 实际上限（×11/10 + 1；0 与溢出都是硬失败）。
    fn gas_with_headroom(est: serde_json::Value) -> Result<u64, PayoutFail> {
        let est = Self::quantity(&est).ok_or_else(|| {
            PayoutFail::Chain("eth_estimateGas: unexpected result".to_string())
        })?;
        let est = u64::try_from(est).map_err(|_| PayoutFail::Chain("eth_estimateGas overflow".into()))?;
        if est == 0 {
            return Err(PayoutFail::Chain("eth_estimateGas returned 0".into()));
        }
        Ok(est.saturating_mul(11) / 10 + 1)
    }

    /// 节点建议 gasPrice（wei）。取不到时按 1 gwei 兜底——真实打款腿宁可
    /// 报价偏低被节点拒（Chain 错误、托管重试），也不要静默塞一个 0。
    fn gas_price(&self) -> Result<u128, PayoutFail> {
        let v = self
            .rpc("eth_gasPrice", serde_json::json!([]))
            .map_err(PayoutFail::Chain)?;
        Ok(Self::quantity(&v).unwrap_or(1_000_000_000).max(1))
    }

    /// 链 ID（EIP-155 摘要域）：向节点要并缓存。绝不拿配置猜——同一把钥匙
    /// 既在测试网又在主网时，猜错就是把资金签名放到另一条链上。
    fn resolve_chain_id(&self) -> Result<u64, PayoutFail> {
        use std::sync::atomic::Ordering;
        let cached = self.chain_id.load(Ordering::Relaxed);
        if cached != 0 {
            return Ok(cached);
        }
        let v = self
            .rpc("eth_chainId", serde_json::json!([]))
            .map_err(PayoutFail::Chain)?;
        let raw = Self::quantity(&v)
            .ok_or_else(|| PayoutFail::Chain("eth_chainId: unexpected result".into()))?;
        let id = u64::try_from(raw).map_err(|_| PayoutFail::Chain("eth_chainId overflow".into()))?;
        if id == 0 {
            return Err(PayoutFail::Chain("eth_chainId returned 0".into()));
        }
        self.chain_id.store(id, Ordering::Relaxed);
        Ok(id)
    }

    /// 账户 nonce（latest）。
    fn account_nonce(&self, from_hex: &str) -> Result<u64, PayoutFail> {
        let v = self
            .rpc(
                "eth_getTransactionCount",
                serde_json::json!([from_hex, "latest"]),
            )
            .map_err(PayoutFail::Chain)?;
        let raw = Self::quantity(&v)
            .ok_or_else(|| PayoutFail::Chain("eth_getTransactionCount: unexpected result".into()))?;
        u64::try_from(raw).map_err(|_| PayoutFail::Chain("nonce overflow".into()))
    }

    /// 本地签名腿（公网链）：组 EIP-155 交易 → secp256k1 自签 →
    /// `eth_sendRawTransaction` → 等回执。
    fn send_signed_tx(
        &self,
        signer: &EvmSigner,
        from: &[u8; 20],
        data: &str,
    ) -> Result<[u8; 32], PayoutFail> {
        // 钥匙与账户不符 = 配置错，不是链上失败：按 Config 走降级口径，
        // 绝不拿另一把钥匙替别人签出金。
        signer.assert_signer_is(from).map_err(PayoutFail::Config)?;
        let chain_id = self.resolve_chain_id()?;
        let from_hex = format!("0x{}", hex::encode(from));
        let nonce = signer.next_nonce(self.account_nonce(&from_hex)?);
        let gas_limit = self.estimate_gas(&from_hex, data)?;
        let gas_price = self.gas_price()?;
        let tx = LegacyTx {
            nonce,
            gas_price,
            gas_limit,
            to: self.bridge,
            value: 0,
            data: hex::decode(data.trim_start_matches("0x"))
                .map_err(|e| PayoutFail::Chain(format!("calldata hex: {e}")))?,
            chain_id,
        };
        let signed = signer.sign(&tx).map_err(PayoutFail::Chain)?;
        let raw_hex = format!("0x{}", hex::encode(&signed.raw));
        let accepted = self.rpc("eth_sendRawTransaction", serde_json::json!([raw_hex]));
        let tx_hex = match accepted {
            Ok(v) => v
                .as_str()
                .map(str::to_owned)
                .ok_or_else(|| PayoutFail::Chain("eth_sendRawTransaction: no tx hash".to_string()))?,
            Err(e) => {
                // 节点拒收（nonce 太旧 / 费用不足 / 余额不够）：本地 nonce 账本
                // 必须作废，否则下一笔继续踩同一个 nonce 永远出不去。
                signer.forget_nonce();
                return Err(PayoutFail::Chain(e));
            }
        };
        // 自算 tx 哈希（keccak(raw)）与节点返回必须一致：不一致就是编码或签名
        // 域有偏差，绝不能把这笔当成功推进托管账。
        let self_hash = format!("0x{}", hex::encode(signed.hash));
        if !tx_hex.eq_ignore_ascii_case(&self_hash) {
            signer.forget_nonce();
            return Err(PayoutFail::Chain(format!(
                "raw tx hash mismatch: node {tx_hex} ≠ local {self_hash} (encoding divergence)"
            )));
        }
        match self.await_receipt(&tx_hex) {
            Ok(hash) => {
                tracing::info!(
                    "[monad-payout] locally signed payout accepted: chain {chain_id} nonce {nonce} \
                     gas {gas_limit} @ {gas_price} wei, tx {tx_hex}"
                );
                Ok(hash)
            }
            Err(e) => {
                signer.forget_nonce();
                Err(e)
            }
        }
    }

    /// 原生 MON 值转移的**兄弟腿**（testnet airdrop，`crate::airdrop`）：与
    /// [`Self::send_signed_tx`] 同一 nonce 账本 / gas 口径 / 自算 tx-hash 对拍 /
    /// 失败 `forget_nonce` 纪律，差别只在 `to` 是任意 20 字节地址、data 为空。
    /// 既有合约调用腿（`payoutNative`）的 `to: self.bridge, value: 0` 语义
    /// 不受影响。
    ///
    /// ⚠ 本函数**能把钱发给任何地址**——安全性质完全由调用方保证：收款人
    /// 必须取自认证会话（见 `crate::airdrop::session_recipient`），且链门
    /// （`eth_chain_id() == MONAD 测试网 10143`）必须先由调用方把过。
    pub(crate) fn send_signed_value(
        &self,
        signer: &EvmSigner,
        to: &[u8; 20],
        value_wei: u128,
    ) -> Result<[u8; 32], String> {
        self.send_signed_value_inner(signer, to, value_wei)
            .map_err(String::from)
    }

    fn send_signed_value_inner(
        &self,
        signer: &EvmSigner,
        to: &[u8; 20],
        value_wei: u128,
    ) -> Result<[u8; 32], PayoutFail> {
        if value_wei == 0 {
            return Err(PayoutFail::Config("native value transfer must be > 0".into()));
        }
        if to == &[0u8; 20] {
            return Err(PayoutFail::Config("native value transfer recipient is zero address".into()));
        }
        // from 恒等于签名钥匙自身地址——"替别人签"在构造上不存在，
        // 出金腿那种 assert_signer_is(外部账户) 的核对在这里是恒真的，略去。
        let from = signer.address();
        let chain_id = self.resolve_chain_id()?;
        let from_hex = format!("0x{}", hex::encode(from));
        let to_hex = format!("0x{}", hex::encode(to));
        let nonce = signer.next_nonce(self.account_nonce(&from_hex)?);
        let gas_limit = self.estimate_gas_value(&from_hex, &to_hex, value_wei)?;
        let gas_price = self.gas_price()?;
        let tx = LegacyTx {
            nonce,
            gas_price,
            gas_limit,
            to: *to,
            value: value_wei,
            data: Vec::new(),
            chain_id,
        };
        let signed = signer.sign(&tx).map_err(PayoutFail::Chain)?;
        let raw_hex = format!("0x{}", hex::encode(&signed.raw));
        let accepted = self.rpc("eth_sendRawTransaction", serde_json::json!([raw_hex]));
        let tx_hex = match accepted {
            Ok(v) => v
                .as_str()
                .map(str::to_owned)
                .ok_or_else(|| PayoutFail::Chain("eth_sendRawTransaction: no tx hash".to_string()))?,
            Err(e) => {
                // 与 send_signed_tx 同纪律：节点拒收必须作废本地 nonce 账本。
                signer.forget_nonce();
                return Err(PayoutFail::Chain(e));
            }
        };
        // 自算 keccak(raw) 与节点返回全等才认成功（同 send_signed_tx，不放松）。
        let self_hash = format!("0x{}", hex::encode(signed.hash));
        if !tx_hex.eq_ignore_ascii_case(&self_hash) {
            signer.forget_nonce();
            return Err(PayoutFail::Chain(format!(
                "raw tx hash mismatch: node {tx_hex} ≠ local {self_hash} (encoding divergence)"
            )));
        }
        match self.await_receipt(&tx_hex) {
            Ok(hash) => {
                tracing::info!(
                    "[monad-value] locally signed native transfer: chain {chain_id} nonce {nonce} \
                     {value_wei} wei → {to_hex}, tx {tx_hex}"
                );
                Ok(hash)
            }
            Err(e) => {
                signer.forget_nonce();
                Err(e)
            }
        }
    }

    /// 节点代签腿（仅本地 devnet 有意义：公共 RPC 不提供该方法）。
    fn send_node_tx(&self, from: &[u8; 20], data: &str) -> Result<[u8; 32], PayoutFail> {
        let from_hex = format!("0x{}", hex::encode(from));
        let gas = self.estimate_gas(&from_hex, data)?;
        let gp = self.gas_price()?;
        let gp = u64::try_from(gp).unwrap_or(u64::MAX);
        let params = serde_json::json!([{
            "from": from_hex,
            "to": format!("0x{}", hex::encode(self.bridge)),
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
        self.await_receipt(&tx_hex)
    }

    /// 回执等待：30s 上限（anvil 即时，公网有出块延迟）——与
    /// fetch_deposit_proof 的存款侧同口径。
    fn await_receipt(&self, tx_hex: &str) -> Result<[u8; 32], PayoutFail> {
        let deadline = Instant::now() + Duration::from_secs(30);
        loop {
            let receipt = self
                .rpc(
                    "eth_getTransactionReceipt",
                    serde_json::json!([tx_hex]),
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
        // 签名能力门（2026-10-12 实测：公共 Monad 测试网 `eth_accounts` = []、
        // `eth_sendTransaction` = -32601 Method not found）——公网链上没有本地
        // 钥匙就是"配置不足"，按 auto 的口径降级并点名，而不是发一笔必被节点
        // 拒绝的交易、把已烧 note 的提现挂在托管队列里无界重试。
        if signing_leg(&self.rpc_url, self.signer.is_some()) == SigningLeg::Unavailable {
            return Err(PayoutFail::Config(format!(
                "RPC {} offers no node-side signing and no local key is configured \
                 ({} / {} absent) — payouts cannot move on-chain here",
                self.rpc_url, DEFAULT_OPERATOR_KEY_PATH, KEY_FILE_ENV
            )));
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

    /// 测试用 provider：默认不碰链（rpc 指向不可达回环端口，只有真去 RPC 才会失败）。
    fn test_provider(
        rpc_url: &str,
        payout_mode: PayoutMode,
        payout_operator: Option<[u8; 20]>,
        signer: Option<EvmSigner>,
    ) -> MonadVaultProvider {
        MonadVaultProvider {
            rpc_url: rpc_url.into(),
            bridge: parse_address("0x5FbDB2315678afecb367f032d93F642f64180aa3").unwrap(),
            from_block: 0,
            source_chain: 0,
            http: reqwest::Client::new(),
            payout_mode,
            payout_operator,
            signer,
            chain_id: std::sync::atomic::AtomicU64::new(0),
            rewind_warned_head: std::sync::atomic::AtomicU64::new(u64::MAX),
        }
    }

    /// 2026-10-12 实测的公共测试网 RPC（本模块头那条 -32601 结论的来源）。
    const PUBLIC_RPC: &str = "https://testnet-rpc.monad.xyz";
    /// 不可达回环端口：任何"本该不碰链"的路径一旦碰了就会立刻报错，测试可判别。
    const DEAD_RPC: &str = "http://127.0.0.1:1";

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
        let provider = test_provider(
            "http://127.0.0.1:8545",
            PayoutMode::Simulate,
            None,
            None,
        );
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
        let provider = test_provider(DEAD_RPC, PayoutMode::Simulate, None, None);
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

    // ===== 签名能力门（2026-10-12 事故：公共 RPC 无 eth_sendTransaction）=====

    fn recipient_felt(addr: &str) -> [u8; 32] {
        let mut felt = [0u8; 32];
        felt[12..].copy_from_slice(&parse_address(addr).unwrap());
        felt
    }

    /// 公网 RPC + 没有本地钥匙 = 配置不足：`payout_native` 必须在**任何 RPC
    /// 调用之前**判定并返回 Config（否则就是发一笔必被拒的交易，把已烧 note
    /// 的提现挂在托管队列里无界重试）。
    #[test]
    fn public_rpc_without_signing_key_is_config_refusal_not_chain_failure() {
        let operator = parse_address("0x3729F2b22d79A023f282Afd9779D4C7821415C5A");
        let provider = test_provider(PUBLIC_RPC, PayoutMode::Real, operator, None);
        let err = provider
            .payout_native(&operator.unwrap(), 1_000)
            .expect_err("must refuse");
        match err {
            PayoutFail::Config(m) => {
                assert!(m.contains("no node-side signing"), "{m}");
                assert!(m.contains(PUBLIC_RPC), "{m}");
            }
            PayoutFail::Chain(m) => panic!("should be Config (pre-RPC), got Chain: {m}"),
        }
    }

    /// 同一配置走 `auto`：降级为 simulated 并在 REST/日志标注"链上未动"，
    /// 而不是让托管执行器重试到耗尽。`real` 则硬失败（绝不假装付过）。
    #[test]
    fn auto_downgrades_and_real_refuses_on_public_rpc_without_key() {
        use super::super::bridge::VaultProvider;
        let operator = parse_address("0x3729F2b22d79A023f282Afd9779D4C7821415C5A").unwrap();
        let recipient = recipient_felt("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

        let auto = test_provider(PUBLIC_RPC, PayoutMode::Auto, Some(operator), None);
        let tx = auto
            .pay_withdrawal(&recipient, 1_000, &[0x22; 32])
            .expect("auto degrades to simulated");
        assert!(is_simulated_tx(&tx));
        assert!(auto.payout_is_simulated(&tx));
        // 记账式腿：启动负债重放据此自动重付（见 payout_moves_real_funds）
        assert!(auto.payout_moves_real_funds()); // mode=auto 仍按"可能动真钱"对待
        assert!(auto.payout_is_simulated(&tx)); // 而这一笔实测确实没出链

        let real = test_provider(PUBLIC_RPC, PayoutMode::Real, Some(operator), None);
        let err = real
            .pay_withdrawal(&recipient, 1_000, &[0x22; 32])
            .expect_err("real must refuse");
        assert!(err.contains("mode=real"), "{err}");
    }

    /// 签名腿判据（纯函数）：有钥匙一律自签；没钥匙只看链。
    #[test]
    fn signing_leg_decision_is_chain_and_key_aware() {
        assert_eq!(signing_leg(PUBLIC_RPC, true), SigningLeg::LocalKey);
        assert_eq!(signing_leg(DEAD_RPC, true), SigningLeg::LocalKey);
        assert_eq!(signing_leg(PUBLIC_RPC, false), SigningLeg::Unavailable);
        assert_eq!(signing_leg(DEAD_RPC, false), SigningLeg::NodeSideDevnet);
        assert_eq!(
            signing_leg("http://localhost:8545", false),
            SigningLeg::NodeSideDevnet
        );
    }

    /// 本地 devnet 不受这条门影响（节点代签本来就成立）：没钥匙时也不该在门前
    /// 被拦，要真去发一次 RPC——这里用不可达端口证明"门没拦、是链不通"
    /// （Chain 错误而非 Config）。需要 tokio 多线程运行时：`rpc()` 走
    /// `block_in_place`。
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn loopback_rpc_still_uses_node_side_signing() {
        let operator = parse_address("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266").unwrap();
        let provider = test_provider(DEAD_RPC, PayoutMode::Real, Some(operator), None);
        let err = provider
            .payout_native(&operator, 1_000)
            .expect_err("unreachable node");
        match err {
            PayoutFail::Chain(m) => assert!(m.contains("rpc http"), "{m}"),
            PayoutFail::Config(m) => panic!("loopback must not hit the public-rpc gate: {m}"),
        }
    }

    /// 有钥匙但账户对不上：签名腿必须拒绝，且是在任何 RPC 之前——
    /// 拿别人的钥匙签出金等于把 onlyOutbox 指向没人认领的地址。
    #[test]
    fn signing_key_mismatch_refuses_before_any_rpc() {
        const KEY: &str = "4646464646464646464646464646464646464646464646464646464646464646";
        let wrong_operator = parse_address("0x3729F2b22d79A023f282Afd9779D4C7821415C5A").unwrap();
        // rpc 指向不可达端口：一旦实现顺序变成"先问节点"，这里会得到 Chain 错误
        let provider = test_provider(
            DEAD_RPC,
            PayoutMode::Real,
            Some(wrong_operator),
            Some(EvmSigner::from_key_hex(KEY).expect("example key")),
        );
        let caller = EvmSigner::from_key_hex(KEY).expect("example key");
        let err = provider
            .send_signed_tx(&caller, &wrong_operator, "0x")
            .expect_err("must refuse the wrong key");
        match err {
            PayoutFail::Config(m) => {
                assert!(m.contains("refusing to sign payouts with the wrong key"), "{m}")
            }
            PayoutFail::Chain(m) => panic!("must be Config before RPC, got Chain: {m}"),
        }
        // 同钥匙对自己地址不拒（evm_signer::assert_signer_is 的正例）
        assert!(caller.assert_signer_is(&caller.address()).is_ok());
    }

    /// 签名腿存在时，启动日志口径应报 local-key（运维看一行就知道钱能不能出链）。
    #[test]
    fn payout_signing_leg_is_reported_for_log() {
        let signer = EvmSigner::from_key_hex(
            "4646464646464646464646464646464646464646464646464646464646464646",
        )
        .expect("example key");
        let with_key = test_provider(PUBLIC_RPC, PayoutMode::Auto, None, Some(signer));
        assert_eq!(with_key.payout_signing_for_log(), "local-key(raw-tx)");
        let node_side = test_provider(DEAD_RPC, PayoutMode::Auto, None, None);
        assert_eq!(node_side.payout_signing_for_log(), "node-side(devnet)");
        let none = test_provider(PUBLIC_RPC, PayoutMode::Auto, None, None);
        assert_eq!(none.payout_signing_for_log(), "unavailable(public-rpc)");
    }
}
