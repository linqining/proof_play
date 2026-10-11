//! 出金（money-OUT）REST 通道：把「筹码 → 真钱」这半环接进既有托管账。
//!
//! ## 路由（`main.rs` 注册在 `/api` 下，与其余端点同款 `x-auth-token` JWT 鉴权）
//!
//! - `POST /api/withdrawal/request` — `{amountChips, address?, idempotencyKey?}`
//!   → 校验 note 余额 → 选 note / 拆分 → 烧毁（`Operation::WithdrawRequest`）
//!   → 入队 `CustodyLedger` → 返回提现单（id + status）
//! - `GET /api/withdrawal/:id` — 当前用户的单笔状态（pending/queued → paid）
//! - `GET /api/withdrawals` — 当前用户的提现单列表（新→旧）
//!
//! ## 状态机住在哪儿（不另起一本账）
//!
//! 余额权威 = appchain note 账（[`runtime::note_balance_wei`]，与
//! `get_available_chips` / `/api/auth` 的 `chipsAmount` 同口径）。出金**不
//! 新建账本**：本模块只做「HTTP 受理 + note 选面 + 烧毁」，把事实交给既有
//! 的两件资产——
//!
//! 1. **sequencer**（`poker_appchain::sequencer::Sequencer`）：
//!    `Operation::WithdrawRequest` 销毁 note，`withdrawal_ids` 集合是
//!    request_id 幂等的最终防线（同一 id 二次提交 → `duplicate request id`），
//!    note 的 nullifier 是二次防双花（同一张 note 不能既提现又买入）；
//! 2. **托管账** [`poker_appchain::vault::CustodyLedger`]：
//!    `enqueue_withdrawal`（§5.4 finality 门：PLAY 软确认即可提，REAL 须
//!    来源 op 已证明 + 批次根覆盖）→ `Queued`，打款执行器
//!    [`bridge::process_withdrawals_once`]（`bridge.rs:88`，后台
//!    `spawn_bridge_tasks` 每 `TEXAS_APPCHAIN_POLL_MS` 轮一次）调
//!    `VaultProvider::pay_withdrawal` → `mark_paid` → `Paid`。
//!
//! 也就是说 **requested → queued → paid 这条状态机是既有 B7 出金管线**，本
//! 模块是它的 HTTP 受理入口 + 读侧渲染，打款腿由 provider 决定形态：
//!
//! - `TEXAS_APPCHAIN_PROVIDER=monad` + 本地 anvil → 真打款
//!   （`L1Bridge.payoutNative`，解锁运营账户 `eth_sendTransaction`，见
//!   [`monad_bridge::MonadVaultProvider::pay_withdrawal`]）；
//! - 配置不足（`MONAD_PAYOUT_MODE=auto` 降级 / `simulate`）或 `mock` provider
//!   → **记账式打款**：托管账照样推到 Paid，但回执带 SIMULAT1 域标签，
//!   REST 响应与日志逐笔标注 `simulated: true`、`onChain: false`，
//!   绝不静默假装上链（`BridgeState::paid_payouts` 是这份形态台账）。
//!
//! ## 面额选择（note 不能部分花费）
//!
//! `apply_withdraw` 一次只销毁一张 note，且托管侧受理额必须与 note 面额
//! 全等（`WithdrawalRequest::ensure_matches_op` 纪律）。所以任意额度走
//! 「先拆后烧」：`Operation::Transfer` 把选中的余额 note 合成
//! `[want, rest]` 两张（同 owner、同资产类、守恒），再烧 `want` 那张。
//! 桌内 note（`table_id.is_some()`，即 `locked_chips` 对应的在局筹码）
//! 绝不进选择池——入座中的筹码不可出金。
//!
//! ## 幂等与双花
//!
//! `request_id = blake2s("texas-appchain.withdrawal-http.v1" ‖ wallet ‖
//! amount ‖ idempotencyKey)`。同一 key 重放：命中进程内台账 → 返回同一张
//! 提现单（`duplicate: true`）；台账丢失（重启）→ sequencer `withdrawal_ids`
//! 先于烧毁检出，返回 409。换 key 的真二次提现只能在**剩余**余额内发生
//! （烧毁的 note 已进 nullifier 集）。

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

use axum::{
    body::Body,
    extract::{Extension, Path},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};
use axum::http::Request;

use poker_appchain::felt::felt_to_bytes32;
use poker_appchain::keys::spend_digest;
use poker_appchain::note::{Note, NoteSpec};
use poker_appchain::ops::scope;
use poker_appchain::ops::Operation;
use poker_appchain::settlement::SpendAuth;
use poker_appchain::vault::WithdrawalRequest;

use crate::auth;
use crate::handlers::{get_token_from_headers, AppState};
use crate::starknet::appchain::bridge::MAX_PAY_ATTEMPTS;
use crate::starknet::appchain::keys;
use crate::starknet::appchain::runtime::{AppchainRuntime, PaidPayout};
use crate::starknet::config::WEI_PER_CHIP;

/// 提现单幂等键域标签（与存款桥 `texas-appchain.deposit.v1` 同风格）。
const WITHDRAWAL_ID_DOMAIN: &[u8] = b"texas-appchain.withdrawal-http.v1";

/// 进程内提现单台账（受理事实源：用户归属 / 幂等键 / 额度 / 收款地址）。
///
/// 资金事实**不在这里**（在 sequencer 账本 + CustodyLedger）；本表只补
/// 两者都不持有的「这张单属于哪个登录用户、用了什么幂等键」映射。
#[derive(Clone)]
struct WithdrawalFacts {
    /// 提现单 id（= 托管账 request_id，32B）。
    id: [u8; 32],
    /// 归属用户（`users.id = "wallet:<address>"`）。
    user_id: String,
    /// 登录钱包（余额所在 appchain 身份）。
    wallet: String,
    /// 收款地址（响应展示形态；账本内是 32B felt）。
    payout_address_hex: String,
    /// 提现单收款地址 felt 字节。
    payout_address: [u8; 32],
    amount_chips: i64,
    amount_wei: u64,
    idempotency_key: String,
    /// 烧毁 op 的帧链序号（对账可追到具体 note 销毁）。
    burn_op: u64,
    /// 受理时刻（RFC3339 秒）。
    created_at: String,
}

#[derive(Default)]
struct Registry {
    by_id: HashMap<[u8; 32], Arc<WithdrawalFacts>>,
    /// 幂等键（`user_id ‖ key`）→ 提现单 id。
    by_key: HashMap<String, [u8; 32]>,
    by_user: HashMap<String, Vec<[u8; 32]>>,
}

static REGISTRY: OnceLock<Mutex<Registry>> = OnceLock::new();

/// 烧毁+入队的串行锁：选面与烧毁必须原子（并发两笔同额请求不能都选中
/// 同一张 note——sequencer 的 nullifier 门会拒第二笔，但错误信息会变成
/// 难读的账本拒绝，这里先串行化 HTTP 路径）。
static BURN_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

fn registry() -> &'static Mutex<Registry> {
    REGISTRY.get_or_init(Mutex::default)
}

fn burn_lock() -> &'static Mutex<()> {
    BURN_LOCK.get_or_init(|| Mutex::new(()))
}

/// 提现单 id 的稳定 hex 形态（GET 路径参数同规则）。
fn id_hex(id: &[u8; 32]) -> String {
    format!("0x{}", hex::encode(id))
}

fn parse_id(raw: &str) -> Option<[u8; 32]> {
    let digits = raw.trim().trim_start_matches("0x");
    if digits.len() != 64 {
        return None;
    }
    let bytes = hex::decode(digits).ok()?;
    bytes.try_into().ok()
}

/// 幂等键 → 提现单 id（域分离，同键同 id：重启后台账丢失也不会有两个 id）。
fn derive_request_id(wallet: &[u8; 32], amount_wei: u64, idempotency_key: &str) -> [u8; 32] {
    poker_appchain::keys::blake2s32(&[
        WITHDRAWAL_ID_DOMAIN,
        wallet,
        &amount_wei.to_be_bytes(),
        idempotency_key.as_bytes(),
    ])
}

/// 服务端生成幂等键（客户端未提供时；单调计数 + 纳秒，避免同纳秒撞键）。
fn server_generated_key() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("srv-{nanos:x}-{n:x}-{}", std::process::id())
}

// ===== 请求/响应形状 =====

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct RequestJson {
    /// 提现筹码数（1 chip = `WEI_PER_CHIP` wei），必须 > 0。
    amount_chips: i64,
    /// 收款地址（缺省 = 登录钱包地址）。monad 会话须是 0x + 20B EVM 地址。
    #[serde(default)]
    address: Option<String>,
    /// 幂等键（缺省服务端生成；同一 key 重放返回同一张单）。
    #[serde(default)]
    idempotency_key: Option<String>,
}

fn err(code: StatusCode, msg: &str) -> Response {
    (code, axum::Json(serde_json::json!({ "error": msg }))).into_response()
}

/// 鉴权并取回用户（与 `handlers::verify_auth` 同语义；那边是私有函数，
/// 本模块自带一份，避免为出金去改游戏侧 handler）。
async fn authed_user(
    headers: &HeaderMap,
    state: &Arc<AppState>,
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

// ===== 账本侧：状态机读数 =====

/// 一笔提现单的账本视图（托管账 + 形态台账 + 重试计数合成）。
struct LedgerView {
    /// 状态：`queued`（已入队待打款）/ `paid`（打款完成）/
    /// `processing`（烧毁已落、托管账已付但回执形态缺失）/
    /// `accepted`（受理成功但尚不可见——理论不出现，兜底显示）。
    status: &'static str,
    paid: Option<PaidPayout>,
    queued: bool,
    /// 托管账是否认识这个 request_id（Paid 或 Queued 都为 true）。
    known: bool,
    attempts: u32,
}

fn ledger_view(rt: &AppchainRuntime, id: &[u8; 32]) -> LedgerView {
    let (queued, known) = {
        let custody = rt.custody.lock().expect("custody lock");
        (
            custody
                .queued_requests()
                .iter()
                .any(|r| &r.request_id == id),
            custody.payout_amount_of(id).is_some(),
        )
    };
    let bridge = rt.bridge.lock().expect("bridge lock");
    let paid = bridge.paid_payouts.get(id).cloned();
    let attempts = bridge.pay_attempts.get(id).copied().unwrap_or(0);
    drop(bridge);
    let status = if paid.is_some() {
        "paid"
    } else if known && !queued {
        // 托管账已是 Paid、形态台账却无明细：mark_paid 与台账写入之间的窄窗口
        // （托管账与形态台账都是内存态，重启后两者一起清空 → 走 404，不是这里）。
        "paid"
    } else if queued {
        "queued"
    } else {
        "accepted"
    };
    LedgerView {
        status,
        paid,
        queued,
        known,
        attempts,
    }
}

/// 提现单 → JSON（读侧唯一渲染口；单笔与列表共用）。
fn render(rt: &AppchainRuntime, f: &WithdrawalFacts, duplicate: bool) -> serde_json::Value {
    let view = ledger_view(rt, &f.id);
    let simulated = view.paid.as_ref().is_some_and(|p| p.simulated);
    let completed = view.status == "paid";
    // 打款腿形态：真交易哈希 / 模拟标识 / 待打款。
    let (tx_hash, simulated_ref, detail) = match &view.paid {
        Some(p) if p.simulated => (
            serde_json::Value::Null,
            serde_json::Value::String(id_hex(&p.tx_hash)),
            format!(
                "payout leg SIMULATED (provider={}, ledger Paid, no on-chain transaction; \
                 note burned at op {}) — this is NOT a transfer of real funds on-chain",
                rt.config.provider, f.burn_op
            ),
        ),
        Some(p) => (
            serde_json::Value::String(id_hex(&p.tx_hash)),
            serde_json::Value::Null,
            format!(
                "paid on-chain via provider={} (tx verifiable against the EVM RPC)",
                rt.config.provider
            ),
        ),
        None if completed => (
            serde_json::Value::Null,
            serde_json::Value::Null,
            format!(
                "ledger Paid but the receipt is not readable from this process \
                 (mark_paid 与形态台账写入之间的窗口，或托管账内存态已被重启清空；\
                 burned at op {}, provider={})",
                f.burn_op, rt.config.provider
            ),
        ),
        None => (
            serde_json::Value::Null,
            serde_json::Value::Null,
            format!(
                "payout pending: queued in the custody ledger, executor retries every {} ms \
                 (attempts {} of {MAX_PAY_ATTEMPTS})",
                rt.config.poll_ms.max(200),
                view.attempts
            ),
        ),
    };
    serde_json::json!({
        "id": id_hex(&f.id),
        "status": view.status,
        "amountChips": f.amount_chips,
        // wei 用字符串（u64 全精度，JS number 会截 2^53 以上）。
        "amountWei": f.amount_wei.to_string(),
        "weiPerChip": WEI_PER_CHIP.to_string(),
        "assetClass": rt.config.asset_class.name(),
        "payoutAddress": f.payout_address_hex,
        "wallet": f.wallet,
        "idempotencyKey": f.idempotency_key,
        "duplicate": duplicate,
        "burnOpIndex": f.burn_op,
        "createdAt": f.created_at,
        "payAttempts": view.attempts,
        // 有界重试超限（MAX_PAY_ATTEMPTS）：仍是 Queued，但执行器已停手，
        // 需要人工处置——如实暴露给客户端而不是显示"处理中"。
        "payExhausted": view.attempts > MAX_PAY_ATTEMPTS,
        // 托管账原始读数（读侧渲染 status 的两件事实，原样透出便于核对）。
        "custodyQueued": view.queued,
        "custodyKnown": view.known,
        "payout": {
            "channel": rt.config.provider,
            "completed": completed,
            "onChain": completed && !simulated,
            "simulated": simulated,
            "txHash": tx_hash,
            "simulatedRef": simulated_ref,
            "paidAmountWei": view.paid.as_ref().map(|p| p.amount.to_string()),
            "paidAtMs": view.paid.as_ref().map(|p| p.paid_at_ms).unwrap_or(0),
            "detail": detail,
        },
    })
}

// ===== 烧毁 + 入队（同步段，BURN_LOCK 内）=====

/// 账本受理失败：额度类（客户端可自纠）与账本拒绝类（透出原因）。
enum BurnError {
    /// 可出金余额（未锁定、桌外 note）不足。
    Insufficient(String),
    /// sequencer / 托管账拒绝。
    Rejected(String),
}

/// 该钱包可出金的余额 note（桌外、runtime 资产类），确定性排序：
/// 面额降序 → 承诺升序（同额时选择唯一，重放/并发不分叉）。
fn spendable_notes(rt: &AppchainRuntime, owner: &[u8; 33]) -> Vec<Note> {
    let asset = rt.config.asset_class;
    let mut notes = rt.with_seq(|seq| {
        seq
            .state()
            .notes_of(owner)
            .into_iter()
            .filter(|n| n.table_id.is_none() && n.asset_class == asset)
            .collect::<Vec<Note>>()
    });
    notes.sort_by(|a, b| {
        b.amount
            .cmp(&a.amount)
            .then_with(|| a.commitment_bytes().cmp(&b.commitment_bytes()))
    });
    notes
}

/// 花费授权（owner 密钥对 (承诺, nullifier, scope, 效果) 签名）。
/// 与 `appchain::exit::auth` 同式。
fn spend_auth(
    key: &poker_appchain::keys::OwnerKey,
    secret: &[u8; 32],
    note: &Note,
    scope_tag: &[u8],
    effect: &[u8; 32],
) -> SpendAuth {
    let nf = felt_to_bytes32(&note.nullifier(secret));
    let d = spend_digest(&note.commitment_bytes(), &nf, scope_tag, effect);
    SpendAuth {
        commitment: note.commitment_bytes(),
        nullifier: nf,
        sig: key.sign(&d),
    }
}

/// 烧毁一张精确面额的余额 note 并入托管队列（既有 B7 状态机的入口）。
///
/// 与 [`AppchainRuntime::request_withdrawal`] 同一套构造（effect → spend
/// digest → `Operation::WithdrawRequest` → provenance + finality →
/// `enqueue_withdrawal`），差别只在：note 由调用方选定（面额已对齐），
/// 且 REAL 资产类在烧毁**之前**过 finality 预检——避免"note 已销毁、
/// 队列却没进去"的半状态（那是资金冻结 bug，不是可重试错误）。
///
/// # Errors
/// finality 未达 / sequencer 拒绝 / 托管账拒绝 → [`BurnError::Rejected`]。
fn burn_and_enqueue(
    rt: &AppchainRuntime,
    key: &poker_appchain::keys::OwnerKey,
    secret: &[u8; 32],
    note: &Note,
    request_id: [u8; 32],
    payout_address: [u8; 32],
) -> Result<u64, BurnError> {
    // 托管覆盖门（**必须在烧 note 之前**）：与 `AppchainRuntime::request_withdrawal`
    // 共用同一段判据（`runtime::ensure_custody_coverage` 的模块注释里记着它
    // 为什么是受理条件而不是执行细节——2026-10-09 那笔 7,000 chips 的死信）。
    rt.ensure_custody_coverage(note.amount)
        .map_err(BurnError::Rejected)?;
    let draft = Operation::WithdrawRequest {
        spend: SpendAuth {
            commitment: [0; 32],
            nullifier: [0; 32],
            sig: poker_appchain::keys::EcdsaSig { bytes: [0; 64] },
        },
        note: note.clone(),
        request_id,
        payout_recipient: payout_address,
    };
    let effect = draft.effect_digest();
    // REAL 的 §5.4 finality 门先在烧前判一次（PLAY 豁免，见 vault 文档）。
    let (provenance, finality) = rt.with_seq(|seq| {
        (seq.withdrawal_provenance(note), seq.finality_evidence())
    });
    let provenance = provenance.ok_or_else(|| {
        BurnError::Rejected("withdrawn note has no ledger provenance".into())
    })?;
    if rt.custody.lock().expect("custody lock").finality_required()
        && provenance.asset_class == rt.config.asset_class
        && provenance.asset_class == poker_appchain::note::AssetClass::Real
        && !finality.covers(provenance.source_op_index)
    {
        return Err(BurnError::Rejected(format!(
            "withdrawal not finalized yet (source op {} above proven watermark {} / batch root {:?}) — retry shortly",
            provenance.source_op_index,
            finality.proven_watermark,
            finality.batch_covered_through
        )));
    }
    let nf = felt_to_bytes32(&note.nullifier(secret));
    let d = spend_digest(&note.commitment_bytes(), &nf, scope::WITHDRAW, &effect);
    let frame = rt
        .submit_operation(Operation::WithdrawRequest {
            spend: SpendAuth {
                commitment: note.commitment_bytes(),
                nullifier: nf,
                sig: key.sign(&d),
            },
            note: note.clone(),
            request_id,
            payout_recipient: payout_address,
        })
        .map_err(|e| BurnError::Rejected(format!("withdraw burn rejected: {e}")))?;
    // provenance/finality 重取（烧毁后 note 离开 live 表，origins 映射保留）。
    let (provenance, finality) = rt.with_seq(|seq| {
        (seq.withdrawal_provenance(note), seq.finality_evidence())
    });
    let provenance = provenance.ok_or_else(|| {
        BurnError::Rejected("burned note lost provenance (ledger bug)".into())
    })?;
    rt.custody
        .lock()
        .expect("custody lock")
        .enqueue_withdrawal(
            WithdrawalRequest {
                request_id,
                payout_address,
                amount: note.amount,
            },
            provenance,
            finality,
        )
        .map_err(|e| BurnError::Rejected(format!("custody enqueue: {e}")))?;
    tracing::info!(
        "[withdrawal] queued: {} wei ({} chips) → {} at burn op {} (request {})",
        note.amount,
        note.amount as u128 / WEI_PER_CHIP,
        id_hex(&payout_address),
        frame.frame.index,
        id_hex(&request_id)
    );
    Ok(frame.frame.index)
}

/// 选面 → （按需）拆分 → 烧毁入队。返回烧毁 op 序号。
///
/// 三条路径（都在 `BURN_LOCK` 内，对同一钱包的并发受理串行）：
/// 1. 恰有等面额 note → 直接烧；
/// 2. 只有大额 note / 多张拼额 → `Operation::Transfer` 拆成
///    `[want, rest]`（守恒，同 owner 同资产类），再烧 `want`。
fn request_burn(
    rt: &AppchainRuntime,
    wallet: &[u8; 32],
    amount_wei: u64,
    request_id: [u8; 32],
    payout_address: [u8; 32],
) -> Result<u64, BurnError> {
    if rt
        .with_seq(|seq| seq.state().withdrawal_ids.contains(&request_id))
    {
        return Err(BurnError::Rejected(
            "duplicate request id (this withdrawal was already accepted)".into(),
        ));
    }
    let key = keys::owner_key_of(wallet);
    let secret = keys::spend_secret_of(wallet);
    let owner = key.public_bytes();
    let notes = spendable_notes(rt, &owner);
    let pool_wei: u128 = notes.iter().map(|n| u128::from(n.amount)).sum();
    if pool_wei < u128::from(amount_wei) {
        return Err(BurnError::Insufficient(format!(
            "withdrawable note balance {pool_wei} wei < requested {amount_wei} wei \
             (in-play seat notes and locked chips are not withdrawable)"
        )));
    }
    // 1. 精确面额。
    if let Some(note) = notes.iter().find(|n| n.amount == amount_wei) {
        return burn_and_enqueue(rt, &key, &secret, note, request_id, payout_address);
    }
    // 2. 贪心选面（大额优先）凑够 want，然后一次 Transfer 拆出 want。
    let mut selected: Vec<Note> = Vec::new();
    let mut sum: u128 = 0;
    for note in &notes {
        if sum >= u128::from(amount_wei) {
            break;
        }
        sum += u128::from(note.amount);
        selected.push(note.clone());
    }
    let rest = sum
        .checked_sub(u128::from(amount_wei))
        .ok_or_else(|| BurnError::Rejected("internal: selection underflow".into()))?;
    let rest = u64::try_from(rest).map_err(|_| BurnError::Rejected("change overflow".into()))?;
    let asset = rt.config.asset_class;
    let mut outputs: Vec<NoteSpec> = vec![NoteSpec {
        asset_class: asset,
        amount: amount_wei,
        owner,
        table_id: None,
        pot_index: 0,
        runout_index: 0,
    }];
    if rest > 0 {
        outputs.push(NoteSpec {
            asset_class: asset,
            amount: rest,
            owner,
            table_id: None,
            pot_index: 0,
            runout_index: 0,
        });
    }
    let effect = Operation::Transfer {
        spends: vec![],
        notes: vec![],
        outputs: outputs.clone(),
    }
    .effect_digest();
    let spends = selected
        .iter()
        .map(|n| spend_auth(&key, &secret, n, scope::TRANSFER, &effect))
        .collect();
    let split = rt
        .submit_operation(Operation::Transfer {
            spends,
            notes: selected,
            outputs,
        })
        .map_err(|e| BurnError::Rejected(format!("balance split rejected: {e}")))?;
    // 拆分帧立即证明化（与 exit.rs 的余额拆分同语义；连续前缀语义下绝不
    // 越过未证明的结算 op）。
    rt.with_seq(|seq| seq.mark_proven(split.frame.index));
    let target = rt
        .with_seq(|seq| {
            seq
                .state()
                .notes
                .values()
                .find(|e| e.created_at_op == split.frame.index && e.note.amount == amount_wei)
                .map(|e| e.note.clone())
        })
        .ok_or_else(|| BurnError::Rejected("split withdrawal note not found".into()))?;
    burn_and_enqueue(rt, &key, &secret, &target, request_id, payout_address)
        .map(|burn_op| {
            tracing::debug!(
                "[withdrawal] split {amount_wei} wei out of {} note(s) at op {} then burned at op {burn_op}",
                target.asset_class.name(),
                split.frame.index
            );
            burn_op
        })
}

// ===== handlers =====

/// 当前可出金筹码（与 `socket::handlers::get_available_chips` /
/// `/api/auth` 的 `chipsAmount` 同口径：note 余额 − locked_chips）。
/// 受理/重放响应都**重读**一次，避免把请求前的旧值当余额返回。
fn available_chips_of(wallet: &[u8; 32], locked_chips: i64) -> i64 {
    let total = crate::starknet::appchain::runtime::note_balance_wei(wallet).unwrap_or(0);
    let locked = (i64::max(locked_chips, 0) as u128).saturating_mul(WEI_PER_CHIP);
    i64::try_from((total.saturating_sub(locked)) / WEI_PER_CHIP).unwrap_or(i64::MAX)
}

/// `POST /api/withdrawal/request`。
pub async fn request_withdrawal(
    headers: HeaderMap,
    Extension(state): Extension<Arc<AppState>>,
    req: Request<Body>,
) -> Response {
    let user = match authed_user(&headers, &state).await {
        Ok(u) => u,
        Err(resp) => return resp,
    };
    let bytes = match axum::body::to_bytes(req.into_body(), 1024 * 64).await {
        Ok(b) => b,
        Err(_) => return err(StatusCode::BAD_REQUEST, "Invalid request body"),
    };
    let body: RequestJson = match serde_json::from_slice(&bytes) {
        Ok(v) => v,
        Err(e) => return err(StatusCode::BAD_REQUEST, &format!("Invalid JSON: {e}")),
    };

    // 1. 额度校验（chips → wei，1 chip = WEI_PER_CHIP）。
    if body.amount_chips <= 0 {
        return err(StatusCode::BAD_REQUEST, "amountChips must be > 0");
    }
    let want_wei_128 = match (body.amount_chips as u128).checked_mul(WEI_PER_CHIP) {
        Some(v) => v,
        None => return err(StatusCode::BAD_REQUEST, "amountChips overflow"),
    };

    // 2. 会话必须是 appchain（monad/嵌入式）会话；Starknet 桌面走 strk20
    //    私密领取路径（本通道不参与，避免开第二条出金口）。
    let Some(rt) = crate::starknet::appchain::runtime::runtime() else {
        return err(
            StatusCode::SERVICE_UNAVAILABLE,
            "appchain runtime disabled — withdrawal channel unavailable (Starknet sessions claim via the vault)",
        );
    };
    let Some(wallet_felt) = crate::starknet::chain::parse_wallet_felt(&user.address)
        .map(|f| f.to_bytes_be())
    else {
        return err(StatusCode::BAD_REQUEST, &format!("wallet address unparsable: {}", user.address));
    };

    // 3. 收款地址：缺省 = 登录钱包；显式提供必须与钱包同形态（EVM 会话
    //    必须 0x+20B），且落成 felt 字节。
    let payout_raw = body
        .address
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(user.address.as_str())
        .to_string();
    let Some(payout_felt) = crate::starknet::chain::parse_wallet_felt(&payout_raw)
        .map(|f| f.to_bytes_be())
    else {
        return err(StatusCode::BAD_REQUEST, &format!("invalid payout address: {payout_raw}"));
    };
    if rt.config.provider == "monad" && payout_felt[..12].iter().any(|&b| b != 0) {
        return err(
            StatusCode::BAD_REQUEST,
            "monad session: payout address must be an EVM address (0x + 40 hex)",
        );
    }

    // 4. 余额门：note 余额（含在局）− locked_chips ≥ 提现额。
    let total_wei = crate::starknet::appchain::runtime::note_balance_wei(&wallet_felt)
        .unwrap_or(0);
    let locked_wei = (i64::max(user.locked_chips, 0) as u128).saturating_mul(WEI_PER_CHIP);
    let available_wei = total_wei.saturating_sub(locked_wei);
    if want_wei_128 > available_wei {
        let available_chips = (available_wei / WEI_PER_CHIP) as i64;
        return err(
            StatusCode::BAD_REQUEST,
            &format!(
                "amount exceeds available chips: requested {} chips, available {available_chips} chips \
                 (note balance {} wei − locked {} wei)",
                body.amount_chips, total_wei, locked_wei
            ),
        );
    }
    // 过了余额门才做 u64 落地（note 面额是 u64）：任何"额度太大"的请求先
    // 拿到可读的"超出可用"提示，而不是内部的数值域报错。
    let Ok(amount_wei) = u64::try_from(want_wei_128) else {
        return err(StatusCode::BAD_REQUEST, "amountChips exceeds u64 wei range");
    };

    // 5. 幂等键 → request_id → 台账命中即返回原单。
    let idempotency_key = match body.idempotency_key.as_deref().map(str::trim) {
        Some(k) if !k.is_empty() => {
            if k.len() > 128 {
                return err(StatusCode::BAD_REQUEST, "idempotencyKey too long (max 128 chars)");
            }
            k.to_string()
        }
        _ => server_generated_key(),
    };
    let request_id = derive_request_id(&wallet_felt, amount_wei, &idempotency_key);
    let key_slot = format!("{}\u{1}{idempotency_key}", user.id);

    let existing = registry().lock().expect("registry lock").by_key.get(&key_slot).copied();
    if let Some(id) = existing {
        let facts = registry()
            .lock()
            .expect("registry lock")
            .by_id
            .get(&id)
            .cloned();
        if let Some(f) = facts {
            if f.amount_wei != amount_wei || f.payout_address != payout_felt {
                return err(
                    StatusCode::CONFLICT,
                    &format!(
                        "idempotencyKey already used with a different payload (withdrawal {})",
                        id_hex(&f.id)
                    ),
                );
            }
            tracing::info!(
                "[withdrawal] idempotent replay of {} (user {}, key {})",
                id_hex(&f.id),
                user.id,
                idempotency_key
            );
            return (
                StatusCode::OK,
                axum::Json(serde_json::json!({
                    "withdrawal": render(rt, &f, true),
                    "availableChips": available_chips_of(&wallet_felt, user.locked_chips),
                })),
            )
                .into_response();
        }
    }

    // 6. 烧毁 + 入队（串行段，全同步无 await）。
    let _guard = match burn_lock().lock() {
        Ok(g) => g,
        Err(_) => {
            return err(
                StatusCode::INTERNAL_SERVER_ERROR,
                "withdrawal lock poisoned (retry)",
            )
        }
    };
    // 锁内二次查（并发同键的两个请求只有一个能进烧毁路径）。
    if registry().lock().expect("registry lock").by_key.contains_key(&key_slot) {
        drop(_guard);
        return err(
            StatusCode::CONFLICT,
            "the same withdrawal request is being processed concurrently (retry shortly)",
        );
    }
    // sequencer 侧既有的 request_id（进程重启后台账丢失的兜底）——绝不重烧。
    if rt.with_seq(|seq| seq.state().withdrawal_ids.contains(&request_id)) {
        return err(
            StatusCode::CONFLICT,
            &format!(
                "duplicate request id {} (already accepted before this process; \
                 its note is already burned)",
                id_hex(&request_id)
            ),
        );
    }
    let burn_op = match request_burn(rt, &wallet_felt, amount_wei, request_id, payout_felt) {
        Ok(op) => op,
        Err(BurnError::Insufficient(m)) => return err(StatusCode::BAD_REQUEST, &m),
        Err(BurnError::Rejected(m)) => {
            let code = if m.contains("duplicate request id") {
                StatusCode::CONFLICT
            } else {
                StatusCode::INTERNAL_SERVER_ERROR
            };
            tracing::warn!("[withdrawal] request rejected (user {}): {m}", user.id);
            return err(code, &m);
        }
    };
    let facts = Arc::new(WithdrawalFacts {
        id: request_id,
        user_id: user.id.clone(),
        wallet: user.address.clone(),
        payout_address_hex: payout_raw,
        payout_address: payout_felt,
        amount_chips: body.amount_chips,
        amount_wei,
        idempotency_key: idempotency_key.clone(),
        burn_op,
        created_at: chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
    });
    {
        let mut reg = registry().lock().expect("registry lock");
        reg.by_id.insert(request_id, Arc::clone(&facts));
        reg.by_key.insert(key_slot, request_id);
        reg.by_user.entry(user.id.clone()).or_default().push(request_id);
    }
    drop(_guard);
    tracing::info!(
        "[withdrawal] accepted {} : {} chips ({} wei) → {} for user {} (note burned at op {}, payout leg provider={})",
        id_hex(&request_id),
        body.amount_chips,
        amount_wei,
        facts.payout_address_hex,
        user.id,
        burn_op,
        rt.config.provider,
    );
    let json = render(rt, &facts, false);
    (
        StatusCode::OK,
        axum::Json(serde_json::json!({
            "withdrawal": json,
            "availableChips": available_chips_of(&wallet_felt, user.locked_chips),
        })),
    )
        .into_response()
}

/// `GET /api/withdrawal/:id`（只认当前登录用户的单）。
pub async fn get_withdrawal(
    headers: HeaderMap,
    Extension(state): Extension<Arc<AppState>>,
    Path(id): Path<String>,
) -> Response {
    let user = match authed_user(&headers, &state).await {
        Ok(u) => u,
        Err(resp) => return resp,
    };
    let Some(rt) = crate::starknet::appchain::runtime::runtime() else {
        return err(StatusCode::SERVICE_UNAVAILABLE, "appchain runtime disabled");
    };
    let Some(parsed) = parse_id(&id) else {
        return err(StatusCode::BAD_REQUEST, "invalid withdrawal id (expect 0x + 64 hex)");
    };
    let facts = registry()
        .lock()
        .expect("registry lock")
        .by_id
        .get(&parsed)
        .filter(|f| f.user_id == user.id)
        .cloned();
    match facts {
        Some(f) => (
            StatusCode::OK,
            axum::Json(serde_json::json!({ "withdrawal": render(rt, &f, false) })),
        )
            .into_response(),
        None => err(StatusCode::NOT_FOUND, "withdrawal not found for this account"),
    }
}

/// `GET /api/withdrawals`（当前用户，新→旧）。
pub async fn list_withdrawals(
    headers: HeaderMap,
    Extension(state): Extension<Arc<AppState>>,
) -> Response {
    let user = match authed_user(&headers, &state).await {
        Ok(u) => u,
        Err(resp) => return resp,
    };
    let Some(rt) = crate::starknet::appchain::runtime::runtime() else {
        return err(StatusCode::SERVICE_UNAVAILABLE, "appchain runtime disabled");
    };
    let ids: Vec<[u8; 32]> = registry()
        .lock()
        .expect("registry lock")
        .by_user
        .get(&user.id)
        .cloned()
        .unwrap_or_default();
    let mut items: Vec<serde_json::Value> = Vec::with_capacity(ids.len());
    {
        let reg = registry().lock().expect("registry lock");
        for id in ids.iter().rev() {
            if let Some(f) = reg.by_id.get(id) {
                items.push(render(rt, f, false));
            }
        }
    }
    let queued = items
        .iter()
        .filter(|v| v["status"].as_str() == Some("queued"))
        .count();
    (
        StatusCode::OK,
        axum::Json(serde_json::json!({
            "withdrawals": items,
            "total": items.len(),
            "queued": queued,
        })),
    )
        .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 幂等键派生：域分离 + 全要素敏感（同键同额同钱包 → 同 id，任一变化
    /// → 不同 id）。这是"重放不重复花钱"的第一道数学保证。
    #[test]
    fn request_id_is_deterministic_and_binding() {
        let wallet = [0x11u8; 32];
        let a = derive_request_id(&wallet, 1_000, "k1");
        assert_eq!(a, derive_request_id(&wallet, 1_000, "k1"));
        assert_ne!(a, derive_request_id(&wallet, 1_001, "k1"), "金额变 → id 变");
        assert_ne!(a, derive_request_id(&wallet, 1_000, "k2"), "键变 → id 变");
        assert_ne!(a, derive_request_id(&[0x12u8; 32], 1_000, "k1"), "钱包变 → id 变");
        assert_eq!(a.len(), 32);
    }

    /// id hex ↔ bytes 往返（GET 路径参数口径）。
    #[test]
    fn id_hex_roundtrip() {
        let id = [0xab; 32];
        let s = id_hex(&id);
        assert_eq!(s.len(), 66);
        assert_eq!(parse_id(&s), Some(id));
        assert_eq!(parse_id(&s[2..]), Some(id));
        assert_eq!(parse_id("0x12"), None);
        assert_eq!(parse_id("not hex at all ....................."), None);
    }

    /// 服务端幂等键唯一（同纳秒内两次生成不同键）。
    #[test]
    fn server_generated_keys_are_unique() {
        assert_ne!(server_generated_key(), server_generated_key());
    }

    /// 1 chip = 1e15 wei 口径下 chips → wei 不漂移。
    #[test]
    fn chips_wei_conversion_matches_client() {
        assert_eq!(WEI_PER_CHIP, 1_000_000_000_000_000);
        assert_eq!(1_000_i64 as u128 * WEI_PER_CHIP, 1_000_000_000_000_000_000);
    }
}
