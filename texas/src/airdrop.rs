//! 测试网 MON 空投（testnet-only、服务端代付的"新户第一笔 gas 钱"）。
//!
//! ## 为什么存在
//! 新用户在 Monad 测试网拿不到 MON（没有支持 MON 的法币入口），也就付不起
//! 买入。本模块给一个 **只允许在 Monad 测试网（chainId 10143）生效**的免费
//! 原生转账口：登录用户每次部署环境下每地址一次性领取固定 wei，来自一把
//! 专用服务端钥匙（`MONAD_TESTNET_AIRDROP_KEY_FILE`），与出金运营钥匙隔离。
//!
//! ## REST（注册在 `main.rs` 的 `/api` nest，鉴权与 `/api/withdrawal/request`
//! 同款 `x-auth-token` JWT）
//!
//! `POST /api/funding/testnet-airdrop`，body `{}`：
//! - 200 `{"sent":true,"txHash":"0x…","amountWei":"<decimal>","address":"0x…"}`
//! - 409 `{"sent":false,"reason":"already_claimed","txHash":"0x…"|null}`
//! - 503 `{"sent":false,"reason":"disabled"|"wrong_network"|"no_key"|"chain",
//!   "detail":…}`（`chain` = 链拒绝/广播失败）
//!
//! ## 三条安全性质（顺序即防线）
//! 1. **收款人恒等于会话钱包**：请求体不提供地址通道（显式提供 = 400 拒绝）。
//!    这是本端点最重要的性质——任何调用方都不能把空投指到任意地址；
//! 2. **网络门在任何签名/广播之前**：`eth_chainId` 必须 == 10143。哪怕
//!    `MONAD_TESTNET_AIRDROP=1` 被错误地配在主网 RPC（chainId 143）上，
//!    这一条也在签出第一个字节之前拦死——这是我们最在意的失败模式；
//! 3. **额度硬顶**：`MONAD_TESTNET_AIRDROP_WEI` 必须落在 `1..=1e18`
//!    （0.05 MON 缺省 / 1 MON 上限）；越界 = 配置事故（如 0.05 手滑成 50），
//!    宁可整体拒绝服务也不误撒钱。
//!
//! ## 一次性领取的持久化（为什么不复用既有账）
//! 领取记录是「地址 → 首投回执」的键值事实，既有三件持久化载体都不持有：
//! sequencer WAL 是 note op 帧链（空投不铸 note，塞进去污染结算对账口径）；
//! `CustodyLedger`/`BridgeState.paid_payouts` 是内存态、明确不落 WAL
//! （`runtime.rs` 模块注释）；出金 REST 的幂等台账同为内存态。
//! **可复用的是机制**——`payout_journal` 的「状态目录下 append-only JSONL、
//! 读回去重、坏行跳过」模式。本模块照此新增 `<TEXAS_APPCHAIN_WAL_DIR>/
//! airdrop_claims.jsonl`（生产 = systemd StateDirectory `/var/lib/proof-play/
//! appchain`，与打款流水同一持久性假设），0600，一行一条记录，重启不重置。
//!
//! ## 密钥面纪律
//! 私钥只经 [`EvmSigner::from_key_file`] 从文件读（含 0600 权限门）；日志只
//! 出现文件路径 / 派生地址 / tx 哈希，绝不出现密钥材料。

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use axum::{
    body::Body,
    extract::{Extension},
    http::{HeaderMap, Request, StatusCode},
    response::{IntoResponse, Response},
};

use crate::auth;
use crate::handlers::{get_token_from_headers, AppState};
use crate::starknet::appchain::evm_signer::EvmSigner;
use crate::starknet::appchain::monad_bridge::{parse_address, MonadVaultProvider};

/// 总开关 env（唯一合法开启值 `"1"`；缺省关）。
pub const ENV_ENABLED: &str = "MONAD_TESTNET_AIRDROP";
/// 专用测试钥匙文件 env（裸 hex 私钥，与打款钥匙文件格式一致）。
pub const ENV_KEY_FILE: &str = "MONAD_TESTNET_AIRDROP_KEY_FILE";
/// 每次领取 wei env（十进制；缺省 [`DEFAULT_AIRDROP_WEI`]）。
pub const ENV_WEI: &str = "MONAD_TESTNET_AIRDROP_WEI";

/// 缺省额度 0.05 MON（够一笔买入 + gas，不值得脚本号反复薅）。
pub const DEFAULT_AIRDROP_WEI: u128 = 50_000_000_000_000_000;
/// 硬顶 1 MON：`ENV_WEI` 越界（多半是手滑）整体拒绝，见模块头性质 3。
pub const MAX_AIRDROP_WEI: u128 = 1_000_000_000_000_000_000;
/// 唯一允许广播的链 = Monad 测试网（0x279f）。主网 143 与本地 anvil 31337
/// 都只是"非 10143"的实例——门是等值判定，不是黑名单。
pub const TESTNET_CHAIN_ID: u64 = 10143;

/// 领取台账文件名（挂在 `TEXAS_APPCHAIN_WAL_DIR` 下，与 payouts.jsonl 同机制）。
const STORE_FILE: &str = "airdrop_claims.jsonl";

/// 受理前置检查的失败面（与 503 reason 一一对应）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AirdropFail {
    /// 开关未开 / wei 配置越界（越界日志会点名原因）。
    Disabled,
    /// 钥匙未配置 / 文件缺失或不可用（detail = 不含密钥材料的修法提示）。
    NoKey(String),
    /// RPC 报回的 chainId 不是 10143 —— **未签名、未广播**。
    WrongNetwork { got: u64 },
    /// RPC 不通 / 交易被链拒绝（detail 透出节点原因）。
    Chain(String),
}

/// 通过全部配置门后的执行计划。
#[derive(Debug)]
pub struct Plan {
    pub rpc_url: String,
    pub wei: u128,
    pub signer: EvmSigner,
}

/// 领取结果（成功面）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    Sent {
        tx_hash: String,
        amount_wei: u128,
        /// 小写 0x+40hex；恒等于会话钱包。
        address: String,
    },
    AlreadyClaimed {
        /// 首投回执（台账行缺/坏时 null，但绝不因此重投）。
        tx_hash: Option<String>,
    },
}

/// 一条领取记录（JSONL 一行；address 为小写 0x+40hex）。
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaimRecord {
    pub address: String,
    pub tx_hash: String,
    pub amount_wei: String,
    pub claimed_at_ms: u64,
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn store_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

/// 台账路径：`TEXAS_APPCHAIN_WAL_DIR`（生产为 StateDirectory 下的持久目录）
/// / `airdrop_claims.jsonl`。与 `AppchainConfig::from_env` 的 wal_dir 同一
/// env 口径，不另立配置项。
pub(crate) fn default_store_path() -> PathBuf {
    let dir = std::env::var("TEXAS_APPCHAIN_WAL_DIR")
        .unwrap_or_else(|_| "/tmp/texas-appchain".to_string());
    Path::new(&dir).join(STORE_FILE)
}

/// 读回领取台账（文件不存在 = 空表，正常首启；坏行跳过不炸读侧，同
/// payout_journal 口径；同地址后行覆盖前行——正常只会追加一次，防御性去重）。
pub(crate) fn load_claims(path: &Path) -> HashMap<String, ClaimRecord> {
    let mut map = HashMap::new();
    let Ok(text) = std::fs::read_to_string(path) else {
        return map;
    };
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        match serde_json::from_str::<ClaimRecord>(line) {
            Ok(rec) => {
                // 键 = 小写 20B EVM 地址 hex；解析失败的行视同坏行。
                if let Some(addr) = parse_address(&rec.address) {
                    map.insert(hex::encode(addr), rec);
                } else {
                    tracing::warn!("[airdrop] skipping record with unparsable address in {}", path.display());
                }
            }
            Err(e) => tracing::warn!(
                "[airdrop] skipping unparseable line in {}: {e}",
                path.display()
            ),
        }
    }
    map
}

/// 追加一条领取记录（0600：台账不含密钥，但含"谁领过钱"——与钱包登录台账
/// 同纪律）。失败由调用方在"钱已出链"的上下文里降级为 ERROR 日志。
fn append_claim(path: &Path, rec: &ClaimRecord) -> Result<(), String> {
    use std::io::Write as _;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    }
    let line = serde_json::to_string(rec).map_err(|e| format!("serialize: {e}"))?;
    let mut opts = std::fs::OpenOptions::new();
    opts.create(true).append(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts
        .open(path)
        .map_err(|e| format!("{}: {e}", path.display()))?;
    writeln!(f, "{line}")
        .and_then(|_| f.flush().map_err(|e| e))
        .map_err(|e| format!("{}: {e}", path.display()))
}

/// 配置门（env → Plan）。检查顺序 = 开关 → wei → 钥匙 → RPC 配置；
/// wei 越界按"disabled 式 503"处理并在日志点名（见模块头性质 3）。
pub(crate) fn plan_from_env() -> Result<Plan, AirdropFail> {
    // 总开关：仅显式 "1" 生效；缺省/其他值整体禁用（feature 默认惰性）。
    if std::env::var(ENV_ENABLED).map(|s| s.trim().to_string()).unwrap_or_default() != "1" {
        return Err(AirdropFail::Disabled);
    }
    let wei = match std::env::var(ENV_WEI) {
        Err(_) => DEFAULT_AIRDROP_WEI,
        Ok(raw) => match raw.trim().parse::<u128>() {
            Ok(v) if v > 0 && v <= MAX_AIRDROP_WEI => v,
            Ok(v) => {
                tracing::error!(
                    "[airdrop] {ENV_WEI}={v} out of range (must be 1..={MAX_AIRDROP_WEI} wei) — \
                     refusing to serve until the config is fixed"
                );
                return Err(AirdropFail::Disabled);
            }
            Err(e) => {
                tracing::error!("[airdrop] {ENV_WEI} not a decimal wei amount ({e}) — refusing to serve");
                return Err(AirdropFail::Disabled);
            }
        },
    };
    let key_path = match std::env::var(ENV_KEY_FILE) {
        Ok(s) if !s.trim().is_empty() => PathBuf::from(s.trim()),
        _ => return Err(AirdropFail::NoKey(format!("{ENV_KEY_FILE} is not set"))),
    };
    if !key_path.exists() {
        return Err(AirdropFail::NoKey(format!("key file {} does not exist", key_path.display())));
    }
    // from_key_file 自带 0600 权限门；它的错误串只含路径与原因，不含密钥材料。
    let signer = EvmSigner::from_key_file(&key_path)
        .map_err(|e| {
            tracing::error!("[airdrop] key file unusable: {e}");
            AirdropFail::NoKey(e)
        })?;
    tracing::info!(
        "[airdrop] funder key loaded from {}: 0x{}",
        key_path.display(),
        hex::encode(signer.address())
    );
    let rpc_url = match std::env::var("MONAD_RPC_URL") {
        Ok(s) if !s.trim().is_empty() => s.trim().to_string(),
        _ => return Err(AirdropFail::Chain("MONAD_RPC_URL is not set".to_string())),
    };
    Ok(Plan { rpc_url, wei, signer })
}

/// 执行一次领取（同步；内部走 `block_in_place` 的 RPC 腿，须在 tokio 多线程
/// worker 上调用——与 monad provider 其余同步腿同口径）。
pub(crate) fn claim(
    recipient: &[u8; 20],
    plan: &Plan,
    store: &Path,
) -> Result<Outcome, AirdropFail> {
    // 串行锁：查台账与广播必须原子——并发两次同地址请求若都过了台账门，
    // 空投会发两笔（nonce 账本会串行化它们，链上没有任何东西互相否决），
    // 而台账只记一条，"一次性"就成了假话。
    let _guard = store_lock().lock().unwrap_or_else(|p| p.into_inner());
    let key = hex::encode(recipient);
    if let Some(rec) = load_claims(store).get(&key) {
        let tx = (!rec.tx_hash.is_empty()).then(|| rec.tx_hash.clone());
        tracing::info!("[airdrop] already_claimed 0x{key} (first tx {:?})", tx);
        return Ok(Outcome::AlreadyClaimed { tx_hash: tx });
    }
    let provider = MonadVaultProvider::rpc_only(&plan.rpc_url).map_err(AirdropFail::Chain)?;
    // 网络门（先于一切签名/广播）：即使 MONAD_TESTNET_AIRDROP=1 被误配到
    // 主网 RPC，也要在签出第一个字节之前停死。读不到链 ID 同样不出门。
    match provider.eth_chain_id() {
        Err(e) => return Err(AirdropFail::Chain(format!("eth_chainId: {e}"))),
        Ok(got) if got != TESTNET_CHAIN_ID => {
            tracing::error!(
                "[airdrop] REFUSED: RPC {} reports chainId {got} ≠ Monad testnet \
                 {TESTNET_CHAIN_ID} — no transaction was signed or sent",
                plan.rpc_url
            );
            return Err(AirdropFail::WrongNetwork { got });
        }
        Ok(_) => {}
    }
    match provider.send_signed_value(&plan.signer, recipient, plan.wei) {
        Err(e) => Err(AirdropFail::Chain(e)),
        Ok(hash) => {
            let rec = ClaimRecord {
                address: format!("0x{key}"),
                tx_hash: format!("0x{}", hex::encode(hash)),
                amount_wei: plan.wei.to_string(),
                claimed_at_ms: now_ms(),
            };
            if let Err(e) = append_claim(store, &rec) {
                // 钱已经出链而台账没落盘：下次重启/重试会再发一笔。这里唯一
                // 诚实的做法是把缺口点名到 ERROR（人工删除该地址的重发资格前
                // 先补记这一行），绝不静默。
                tracing::error!(
                    "[airdrop] CLAIM SENT {} wei → 0x{key} (tx {}) BUT the claim store append \
                     FAILED ({e}) — record this line manually in {} before allowing another claim",
                    plan.wei,
                    rec.tx_hash,
                    store.display()
                );
            }
            tracing::info!(
                "[airdrop] claimed {} wei → 0x{key} (tx {}, funder 0x{})",
                plan.wei,
                rec.tx_hash,
                hex::encode(plan.signer.address())
            );
            Ok(Outcome::Sent { tx_hash: rec.tx_hash, amount_wei: plan.wei, address: rec.address })
        }
    }
}

// ===== HTTP =====

#[derive(Debug, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct BodyJson {
    /// 永远不允许出现的字段——留在这儿只为了**显式拒绝**它（防抽干性质的
    /// 可测试形态）：收款人只来自会话，客户端给地址 = 400。
    #[serde(default)]
    address: Option<String>,
}

fn err(code: StatusCode, msg: &str) -> Response {
    (code, axum::Json(serde_json::json!({ "error": msg }))).into_response()
}

/// 请求体检查（纯函数，可测）。空体按 `{}` 接受；**任何**非空 `address`
/// 字段一律 400——哪怕它等于会话自己的地址（拒绝而非忽略：静默忽略会
/// 纵容前端把"给用户选收款地址"做成一个从未被本端点接受的假功能）。
fn check_body(bytes: &[u8]) -> Result<(), String> {
    if bytes.iter().all(|b| b.is_ascii_whitespace()) {
        return Ok(());
    }
    let body: BodyJson = serde_json::from_slice(bytes).map_err(|e| format!("Invalid JSON: {e}"))?;
    if let Some(addr) = body.address.as_deref().map(str::trim) {
        if !addr.is_empty() {
            return Err(
                "recipient is ALWAYS the authenticated session wallet; the airdrop endpoint \
                 rejects any client-supplied address field"
                    .to_string(),
            );
        }
    }
    Ok(())
}

/// 收款人唯一来源：JWT 会话地址 → 20B EVM（纯函数，可测）。Starknet 会话
/// （64 hex felt）在这里得 None——本端点只对 EVM 会话成立。
pub(crate) fn session_recipient(raw: &str) -> Option<[u8; 20]> {
    parse_address(raw.trim())
}

/// 结果 → REST 契约形状（纯函数，可测）。
fn outcome_http(outcome: &Outcome) -> (StatusCode, serde_json::Value) {
    match outcome {
        Outcome::Sent { tx_hash, amount_wei, address } => (
            StatusCode::OK,
            serde_json::json!({
                "sent": true,
                "txHash": tx_hash,
                "amountWei": amount_wei.to_string(),
                "address": address,
            }),
        ),
        Outcome::AlreadyClaimed { tx_hash } => (
            StatusCode::CONFLICT,
            serde_json::json!({
                "sent": false,
                "reason": "already_claimed",
                "txHash": tx_hash,
            }),
        ),
    }
}

fn fail_http(f: &AirdropFail) -> (StatusCode, serde_json::Value) {
    let (reason, detail): (&str, Option<String>) = match f {
        AirdropFail::Disabled => ("disabled", None),
        AirdropFail::NoKey(d) => ("no_key", Some(d.clone())),
        AirdropFail::WrongNetwork { got } => (
            "wrong_network",
            Some(format!(
                "RPC reports eth_chainId {got}, expected Monad testnet {TESTNET_CHAIN_ID} — \
                 nothing was signed or sent"
            )),
        ),
        AirdropFail::Chain(d) => ("chain", Some(d.clone())),
    };
    let mut v = serde_json::json!({ "sent": false, "reason": reason });
    if let Some(d) = detail {
        v["detail"] = serde_json::Value::String(d);
    }
    (StatusCode::SERVICE_UNAVAILABLE, v)
}

/// 鉴权并取回用户（与 `withdrawal::authed_user` 同语义；那边是本模块私货，
/// 不为其改游戏侧/出金侧文件）。
async fn authed_user(
    headers: &HeaderMap,
    state: &Arc<crate::handlers::AppState>,
) -> Result<crate::models::User, Response> {
    let Some(token) = get_token_from_headers(headers) else {
        return Err(err(
            StatusCode::UNAUTHORIZED,
            "Unauthorized request! (x-auth-token required)",
        ));
    };
    let Ok(claims) = auth::verify_token(&token, &state.config.jwt_secret) else {
        return Err(err(StatusCode::UNAUTHORIZED, "Unauthorized request!"));
    };
    match state.db.session_user(&claims.user.id).await {
        Some(user) => Ok(user),
        None => Err(err(StatusCode::UNAUTHORIZED, "User not found")),
    }
}

/// `POST /api/funding/testnet-airdrop`。
pub async fn testnet_airdrop(
    headers: HeaderMap,
    Extension(state): Extension<Arc<AppState>>,
    req: Request<Body>,
) -> Response {
    let user = match authed_user(&headers, &state).await {
        Ok(u) => u,
        Err(resp) => return resp,
    };
    let bytes = match axum::body::to_bytes(req.into_body(), 4096).await {
        Ok(b) => b,
        Err(_) => return err(StatusCode::BAD_REQUEST, "Invalid request body"),
    };
    if let Err(m) = check_body(&bytes) {
        return err(StatusCode::BAD_REQUEST, &m);
    }
    let plan = match plan_from_env() {
        Ok(p) => p,
        Err(f) => {
            let (code, body) = fail_http(&f);
            return (code, axum::Json(body)).into_response();
        }
    };
    // 收款人取会话钱包——注意这里从头到尾没有 `plan`/body 参与 recipient。
    let Some(recipient) = session_recipient(&user.address) else {
        return err(
            StatusCode::BAD_REQUEST,
            "session wallet is not an EVM (0x + 40 hex) address — testnet airdrop is EVM-session only",
        );
    };
    let store = default_store_path();
    let (code, body) = match claim(&recipient, &plan, &store) {
        Ok(outcome) => outcome_http(&outcome),
        Err(f) => fail_http(&f),
    };
    (code, axum::Json(body)).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// EIP-155 示例钥匙（evm_signer 测试同款公开文档值，绝非真实密钥）。
    const EXAMPLE_KEY: &str = "4646464646464646464646464646464646464646464646464646464646464646";
    /// 会话收款人样例（anvil 预置账户 #2，EIP-55 大小写混合形态）。
    const SESSION_ADDR: &str = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

    fn session_bytes() -> [u8; 20] {
        parse_address(SESSION_ADDR).unwrap()
    }

    // ---- env 夹具：--test-threads=1 下串行改全局 env，Drop 时逐一还原 ----

    struct EnvFixture {
        saved: Vec<(&'static str, Option<String>)>,
    }
    impl EnvFixture {
        fn new() -> Self {
            Self { saved: Vec::new() }
        }
        fn track(&mut self, k: &'static str) {
            if !self.saved.iter().any(|(key, _)| *key == k) {
                self.saved.push((k, std::env::var(k).ok()));
            }
        }
        /// 单线程测试（--test-threads=1，项目铁律）内改 env 是既定纪律。
        fn set(&mut self, k: &'static str, v: &str) {
            self.track(k);
            unsafe { std::env::set_var(k, v) };
        }
        fn remove(&mut self, k: &'static str) {
            self.track(k);
            unsafe { std::env::remove_var(k) };
        }
    }
    impl Drop for EnvFixture {
        fn drop(&mut self) {
            for (k, old) in self.saved.iter().rev() {
                unsafe {
                    match old {
                        Some(v) => std::env::set_var(k, v),
                        None => std::env::remove_var(k),
                    }
                }
            }
        }
    }

    fn temp_dir(tag: &str) -> PathBuf {
        static SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let n = SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("pp-airdrop-{tag}-{}-{n}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// 0600 写一把测试钥匙（EvmSigner 权限门与生产同口径，夹具必须合规）。
    fn key_file(dir: &Path) -> PathBuf {
        let p = dir.join("airdrop_test.key");
        std::fs::write(&p, format!("{EXAMPLE_KEY}\n")).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o600)).unwrap();
        }
        p
    }

    fn example_signer() -> EvmSigner {
        EvmSigner::from_key_hex(EXAMPLE_KEY).unwrap()
    }

    // ---- fake JSON-RPC：链门/tx 腿不碰真网 ----

    /// 极简 EVM JSON-RPC 夹具：记录每次调用的 method + params[0]，按方法
    /// 应答。`eth_sendRawTransaction` 回 keccak(raw)（本地自算哈希对拍因此
    /// **真能通过**——被调用的次数才是"有没有试图发交易"的断言对象）。
    struct FakeRpc {
        url: String,
        calls: Arc<Mutex<Vec<(String, String)>>>,
    }
    impl FakeRpc {
        fn start(chain_id: u64) -> Self {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let addr = listener.local_addr().unwrap();
            let calls: Arc<Mutex<Vec<(String, String)>>> = Arc::new(Mutex::new(Vec::new()));
            let sink = Arc::clone(&calls);
            std::thread::spawn(move || {
                use std::io::{BufRead as _, BufReader, Read as _, Write as _};
                for stream in listener.incoming().flatten() {
                    let mut reader = BufReader::new(match stream.try_clone() {
                        Ok(s) => s,
                        Err(_) => continue,
                    });
                    let mut content_len = 0usize;
                    loop {
                        let mut line = String::new();
                        if reader.read_line(&mut line).unwrap_or(0) == 0 {
                            break;
                        }
                        let t = line.trim_end();
                        if t.is_empty() {
                            break;
                        }
                        if t.to_ascii_lowercase().starts_with("content-length:") {
                            content_len = t[15..].trim().parse().unwrap_or(0);
                        }
                    }
                    let mut body = vec![0u8; content_len];
                    if reader.read_exact(&mut body).is_err() {
                        continue;
                    }
                    let Ok(req) = serde_json::from_slice::<serde_json::Value>(&body) else {
                        continue;
                    };
                    let method = req["method"].as_str().unwrap_or_default().to_string();
                    let param0 = req["params"]
                        .as_array()
                        .and_then(|p| p.first())
                        .and_then(|v| v.as_str())
                        .unwrap_or_default()
                        .to_string();
                    sink.lock().unwrap().push((method.clone(), param0.clone()));
                    let result: serde_json::Value = match method.as_str() {
                        "eth_chainId" => format!("0x{chain_id:x}").into(),
                        "eth_getTransactionCount" => "0x7".into(),
                        "eth_estimateGas" => "0x5208".into(), // 21000
                        "eth_gasPrice" => "0x4a817c800".into(), // 20 gwei
                        "eth_sendRawTransaction" => {
                            let raw = hex::decode(param0.trim_start_matches("0x")).unwrap_or_default();
                            let h: [u8; 32] = <sha3::Keccak256 as sha3::Digest>::digest(&raw).into();
                            format!("0x{}", hex::encode(h)).into()
                        }
                        "eth_getTransactionReceipt" => {
                            serde_json::json!({ "status": "0x1", "blockNumber": "0x10" })
                        }
                        _ => serde_json::Value::Null,
                    };
                    let resp = serde_json::json!({"jsonrpc":"2.0","id":req["id"].clone(),"result":result});
                    let text = resp.to_string();
                    let mut sock = stream;
                    let _ = write!(
                        sock,
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}",
                        text.len()
                    );
                    let _ = sock.flush();
                }
            });
            Self { url: format!("http://{addr}"), calls }
        }
        fn methods(&self) -> Vec<String> {
            self.calls.lock().unwrap().iter().map(|(m, _)| m.clone()).collect()
        }
        fn raw_broadcasts(&self) -> Vec<String> {
            self.calls
                .lock()
                .unwrap()
                .iter()
                .filter(|(m, _)| m == "eth_sendRawTransaction")
                .map(|(_, p)| p.clone())
                .collect()
        }
    }

    // ---- 1. 总开关 ----

    #[test]
    fn master_switch_off_means_disabled() {
        let dir = temp_dir("switch");
        let kf = key_file(&dir);
        let mut env = EnvFixture::new();
        // 其余配置全部齐备——只有开关能决定生死。
        env.set(ENV_KEY_FILE, &kf.display().to_string());
        env.set("MONAD_RPC_URL", "http://127.0.0.1:1");
        for off in ["", "0", "2", "yes", "1 "] {
            if off.trim().is_empty() {
                env.remove(ENV_ENABLED);
            } else {
                env.set(ENV_ENABLED, off);
            }
            // "1 " 去空白后是 "1"——按 trim 口径它**应该**开启，不在禁用断言里。
            if off.trim() == "1" {
                assert!(plan_from_env().is_ok(), "trimmed \"1\" must enable");
                continue;
            }
            assert_eq!(plan_from_env().unwrap_err(), AirdropFail::Disabled, "off value {off:?}");
        }
        // 缺省（env 完全不存在）同样 disabled，且 503 体形状按契约。
        env.remove(ENV_ENABLED);
        let (code, body) = fail_http(&AirdropFail::Disabled);
        assert_eq!(code, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(body, serde_json::json!({"sent": false, "reason": "disabled"}));
        let _ = std::fs::remove_dir_all(&dir);
    }

    // ---- 2. 链门：非 10143 一律 wrong_network，且绝不试图发交易 ----

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn chain_gate_refuses_any_other_chain_id_before_signing() {
        // 主网 143（最在意的误配场景）与 anvil 31337（本地调试残留）都要拒。
        for wrong_chain in [143u64, 31337] {
            let fake = FakeRpc::start(wrong_chain);
            let dir = temp_dir(&format!("gate{wrong_chain}"));
            let store = dir.join(STORE_FILE);
            let plan = Plan {
                rpc_url: fake.url.clone(),
                wei: DEFAULT_AIRDROP_WEI,
                signer: example_signer(),
            };
            let err = claim(&session_bytes(), &plan, &store)
                .expect_err(&format!("chain {wrong_chain} must be refused"));
            assert_eq!(err, AirdropFail::WrongNetwork { got: wrong_chain });
            let methods = fake.methods();
            assert!(methods.contains(&"eth_chainId".to_string()), "gate must ask the node: {methods:?}");
            // "no transaction was attempted" 的可执行形态：广播、nonce、gas
            // 三类调用一次都没发生（签名前的每一步都不许碰）。
            for forbidden in ["eth_sendRawTransaction", "eth_getTransactionCount", "eth_estimateGas"] {
                assert!(!methods.contains(&forbidden.to_string()), "chain {wrong_chain}: {forbidden} must NOT be called, got {methods:?}");
            }
            // 台账也没写——被拒的领取不留"半条记录"。
            assert!(!store.exists(), "rejected claim must not touch the store");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    // ---- 3. 一地址一次：409 带回首投哈希 ----

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn one_claim_per_address_and_repeat_returns_first_tx() {
        let fake = FakeRpc::start(TESTNET_CHAIN_ID);
        let dir = temp_dir("once");
        let store = dir.join(STORE_FILE);
        let plan = Plan {
            rpc_url: fake.url.clone(),
            wei: DEFAULT_AIRDROP_WEI,
            signer: example_signer(),
        };
        let first = claim(&session_bytes(), &plan, &store).expect("first claim sends");
        let (code, body) = outcome_http(&first);
        assert_eq!(code, StatusCode::OK);
        let tx_hash = body["txHash"].as_str().unwrap().to_string();
        assert!(tx_hash.starts_with("0x") && tx_hash.len() == 66, "{tx_hash}");
        assert_eq!(body["address"].as_str().unwrap(), SESSION_ADDR.to_ascii_lowercase());
        assert_eq!(body["amountWei"].as_str().unwrap(), DEFAULT_AIRDROP_WEI.to_string());
        assert!(body["sent"].as_bool().unwrap());

        // 广播进节点的 raw tx 里钉着会话收款人（to 字段 = 0x94 ++ 20B）。
        let raws = fake.raw_broadcasts();
        assert_eq!(raws.len(), 1, "exactly one broadcast: {raws:?}");
        let raw = hex::decode(raws[0].trim_start_matches("0x")).unwrap();
        let mut to_marker = vec![0x94u8];
        to_marker.extend_from_slice(&session_bytes());
        assert!(raw.windows(21).any(|w| w == to_marker), "recipient not pinned in raw tx");

        // 第二次领取：409 + 首投哈希；不得再发一笔交易。
        let second = claim(&session_bytes(), &plan, &store).expect("repeat resolves");
        let (code, body) = outcome_http(&second);
        assert_eq!(code, StatusCode::CONFLICT);
        assert_eq!(body["sent"], serde_json::json!(false));
        assert_eq!(body["reason"], serde_json::json!("already_claimed"));
        assert_eq!(body["txHash"], serde_json::json!(tx_hash), "409 must carry the FIRST tx hash");
        assert_eq!(fake.raw_broadcasts().len(), 1, "repeat must not rebroadcast");
        assert_eq!(
            fake.methods().iter().filter(|m| *m == "eth_chainId").count(),
            1,
            "already_claimed short-circuits before even the chain gate"
        );

        // 重启语义：claim 每次都从文件 load_claims，进程内没有任何缓存——
        // 换一个"新进程"（这里 = 再一次直接读文件）看到同一份事实。
        let reloaded = load_claims(&store);
        assert_eq!(reloaded.len(), 1);
        let rec = reloaded.get(&hex::encode(session_bytes())).unwrap();
        assert_eq!(rec.tx_hash, tx_hash);
        assert_eq!(rec.amount_wei, DEFAULT_AIRDROP_WEI.to_string());
        assert_eq!(
            std::fs::read_to_string(&store).unwrap().lines().count(),
            1,
            "one line per claim"
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&store).unwrap().permissions().mode() & 0o777,
                0o600,
                "claim store must be 0600"
            );
        }
        // 别的地址不受影响（键是地址，不是全局一次性）。
        let other = parse_address("0x3729F2b22d79A023f282Afd9779D4C7821415C5A").unwrap();
        assert!(matches!(claim(&other, &plan, &store), Ok(Outcome::Sent { .. })));
        assert_eq!(load_claims(&store).len(), 2);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // ---- 4. 防抽干：收款人只来自会话；body 地址被拒 ----

    #[test]
    fn body_supplied_address_is_rejected_not_consumed() {
        // 空体与 `{}` 通过。
        assert!(check_body(b"").is_ok());
        assert!(check_body(b"{}").is_ok());
        assert!(check_body(b"{ \"anythingElse\": 1 }").is_ok(), "无关字段忽略即可");
        // 任何非空 address（哪怕 == 会话地址本身）= 400。
        let e = check_body(format!("{{\"address\":\"{SESSION_ADDR}\"}}").as_bytes())
            .expect_err("address field must be refused");
        assert!(e.contains("ALWAYS the authenticated session wallet"), "{e}");
        assert!(check_body(b"{\"address\":\"  \"}").is_ok(), "空串视同未提供");
        // 坏 JSON 明确报错而不是被吞。
        assert!(check_body(b"{oops").unwrap_err().contains("Invalid JSON"));
    }

    #[test]
    fn recipient_derivation_is_session_side_only() {
        // EIP-55 混合大小写归一为同字节（键 = 小写 hex）。
        assert_eq!(session_recipient(SESSION_ADDR).unwrap(), session_bytes());
        assert_eq!(
            hex::encode(session_recipient(&format!("0x{}", hex::encode(session_bytes()))).unwrap()),
            hex::encode(session_bytes())
        );
        // Starknet felt（64 hex）与残废输入都得 None。
        assert!(session_recipient("0xe5736dc65ee19df22daa13c8218ad42c28c31cb5b1f174e73740858371664b33").is_none());
        assert!(session_recipient("0x123").is_none());
        assert!(session_recipient("").is_none());
    }

    // ---- 5. wei 上限与钥匙门 ----

    #[test]
    fn wei_above_hard_cap_is_refused_as_disabled() {
        let dir = temp_dir("cap");
        let kf = key_file(&dir);
        let mut env = EnvFixture::new();
        env.set(ENV_ENABLED, "1");
        env.set(ENV_KEY_FILE, &kf.display().to_string());
        env.set("MONAD_RPC_URL", "http://127.0.0.1:1");
        for bad in [
            "2000000000000000000",           // 2 MON > 1 MON 硬顶
            "1000000000000000001",           // 顶 + 1 wei（边界外一格的哨兵）
            "0",                              // 零额没意义
            "not-a-number", "5e16",          // 非法形状
        ] {
            env.set(ENV_WEI, bad);
            assert_eq!(plan_from_env().unwrap_err(), AirdropFail::Disabled, "bad wei {bad}");
        }
        // 合法：缺省、顶格（cap 含等号）。
        env.remove(ENV_WEI);
        assert_eq!(plan_from_env().unwrap().wei, DEFAULT_AIRDROP_WEI);
        env.set(ENV_WEI, &MAX_AIRDROP_WEI.to_string());
        assert_eq!(plan_from_env().unwrap().wei, MAX_AIRDROP_WEI);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn key_gates_report_no_key_without_leaking_material() {
        let dir = temp_dir("key");
        let mut env = EnvFixture::new();
        env.set(ENV_ENABLED, "1");
        env.set("MONAD_RPC_URL", "http://127.0.0.1:1");
        env.remove(ENV_WEI);

        // ① 没配路径 → no_key；detail 只点名 env 名。
        env.remove(ENV_KEY_FILE);
        let e = plan_from_env().unwrap_err();
        assert!(matches!(&e, AirdropFail::NoKey(d) if d.contains(ENV_KEY_FILE)), "{e:?}");

        // ② 路径不存在 → no_key（detail 是路径，不是内容）。
        env.set(ENV_KEY_FILE, &dir.join("absent.key").display().to_string());
        assert!(matches!(plan_from_env().unwrap_err(), AirdropFail::NoKey(_)));

        // ③ 文件在但组可读 → no_key（EvmSigner 的 0600 权限门继承）。
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let loose = dir.join("loose.key");
            std::fs::write(&loose, format!("{EXAMPLE_KEY}\n")).unwrap();
            std::fs::set_permissions(&loose, std::fs::Permissions::from_mode(0o644)).unwrap();
            env.set(ENV_KEY_FILE, &loose.display().to_string());
            let e = plan_from_env().expect_err("group-readable key must be refused");
            match &e {
                AirdropFail::NoKey(d) => {
                    assert!(d.contains("group/world-readable"), "{d}");
                    // 密钥面纪律：错误串（会进 REST detail 与日志）不含私钥。
                    assert!(!d.contains(EXAMPLE_KEY), "no_key detail leaked the key");
                }
                other => panic!("expected NoKey, got {other:?}"),
            }
        }

        // ④ 齐备但没有 RPC 配置 → chain（附 MONAD_RPC_URL 字样），且绝不出交易。
        let kf = key_file(&dir);
        env.set(ENV_KEY_FILE, &kf.display().to_string());
        env.remove("MONAD_RPC_URL");
        assert!(matches!(plan_from_env().unwrap_err(), AirdropFail::Chain(d) if d.contains("MONAD_RPC_URL")));
        let _ = std::fs::remove_dir_all(&dir);
    }

    // ---- 台账读写（重启不重置的机制本体） ----

    #[test]
    fn claim_store_appends_dedupe_lines_and_skips_junk() {
        use std::io::Write as _;
        let dir = temp_dir("store");
        let store = dir.join(STORE_FILE);
        assert!(load_claims(&store).is_empty(), "missing file = empty table");
        let rec = |addr: [u8; 20], tx: u8| ClaimRecord {
            address: format!("0x{}", hex::encode(addr)),
            tx_hash: format!("0x{}", hex::encode([tx; 32])),
            amount_wei: "1".into(),
            claimed_at_ms: 0,
        };
        let a = session_bytes();
        append_claim(&store, &rec(a, 0xaa)).unwrap();
        append_claim(&store, &rec(a, 0xbb)).unwrap(); // 同行重放（防御）：后行覆盖
        let mut f = std::fs::OpenOptions::new().append(true).open(&store).unwrap();
        f.write_all(b"{junk\n").unwrap();
        f.flush().unwrap();
        let map = load_claims(&store);
        assert_eq!(map.len(), 1, "dup + junk collapse to one live record");
        assert_eq!(map[&hex::encode(a)].tx_hash, format!("0x{}", hex::encode([0xbb; 32])));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
