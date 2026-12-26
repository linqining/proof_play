//! dev faucet —— 给**已登录会话**直铸测试网 PLAY 筹码（`POST /api/funding/dev-faucet`）。
//!
//! 为什么存在：apex 这台是 `TEXAS_APPCHAIN_PROVIDER=mock` + 公网测试网**没有已部署的
//! L1Bridge**（runbook §5g/§4m），所以"钱包锁 MON → 桥铸 note"这条买入腿在演示环境里
//! 根本走不通，判分者连坐下都做不到。faucet 是这条腿的**测试网替身**：服务端直接铸
//! PLAY 资产类的 note，不动任何真钱。
//!
//! 从 `main.rs` 的内联 handler 搬出来时一并加固了三条（旧形状在公网**不可开**）：
//!   1. **必须带会话 token**（旧实现匿名）；
//!   2. **收款方恒为会话钱包**，请求体不提供地址也不提供金额（旧实现 `{"wallet","amountWei"}`
//!      随便填 ⇒ 任何人给任何地址铸任意 PLAY）；
//!   3. **额度与上限都是服务端 env**：单次 `TEXAS_DEV_FAUCET_CHIPS`（缺省 10,000 chips =
//!      一张桌的最大买入），每地址终身上限 `TEXAS_DEV_FAUCET_CEILING_CHIPS`（缺省 50,000）。
//!      上限按**当前 note 余额**判，所以是幂等的：反复点只会停在天花板上，刷不出更多。
//!
//! 资产类纪律不在本模块重复实现：[`starknet::appchain::runtime::dev_faucet_credit`]
//! 自己 fail-closed（非嵌入 runtime 拒、REAL 桌面拒），这里只把它的 Err 透出成 503。

use std::sync::Arc;

use axum::{
    extract::Extension,
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};
use starknet_types_core::felt::Felt;

use crate::auth;
use crate::handlers::{get_token_from_headers, AppState};
use crate::starknet::appchain::runtime;
use crate::starknet::config::WEI_PER_CHIP;

const DEFAULT_CHIPS: u64 = 10_000;
const DEFAULT_CEILING_CHIPS: u64 = 50_000;

/// 服务端定好的发放计划（金额与终身天花板，单位都是 wei）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Plan {
    pub amount_wei: u64,
    pub ceiling_wei: u128,
}

fn chips_to_wei(chips: u64) -> Result<u128, String> {
    u128::try_from(chips)
        .map_err(|_| "chips overflow".to_string())?
        .checked_mul(WEI_PER_CHIP)
        .ok_or_else(|| "chips × WEI_PER_CHIP overflow".to_string())
}

/// 从 env 读计划。形状不对（非数字、0、金额>天花板）直接 Err —— 宁可不注册路由，
/// 也不带着"缺省即无上限"的配置上线。
pub fn plan_from_env() -> Result<Plan, String> {
    plan_from(|k| std::env::var(k).ok())
}

/// 计划的可测内核：环境变量只从这一个注入点进来（edition 2024 里 `set_var` 是
/// unsafe，测试不去动全局 env，也就不需要 unsafe，也不会互相串）。
pub fn plan_from(lookup: impl Fn(&str) -> Option<String>) -> Result<Plan, String> {
    let chips = read_u64("TEXAS_DEV_FAUCET_CHIPS", DEFAULT_CHIPS, &lookup)?;
    let ceiling = read_u64("TEXAS_DEV_FAUCET_CEILING_CHIPS", DEFAULT_CEILING_CHIPS, &lookup)?;
    if chips == 0 || ceiling == 0 {
        return Err("faucet chips/ceiling must be > 0".to_string());
    }
    if chips > ceiling {
        return Err(format!(
            "TEXAS_DEV_FAUCET_CHIPS ({chips}) exceeds ceiling ({ceiling})"
        ));
    }
    Ok(Plan {
        amount_wei: u64::try_from(chips_to_wei(chips)?)
            .map_err(|_| "amount overflow u64".to_string())?,
        ceiling_wei: chips_to_wei(ceiling)?,
    })
}

fn read_u64(key: &str, default: u64, lookup: impl Fn(&str) -> Option<String>) -> Result<u64, String> {
    match lookup(key) {
        Some(v) if !v.trim().is_empty() => v
            .trim()
            .parse::<u64>()
            .map_err(|_| format!("{key} must be an integer, got {v:?}")),
        _ => Ok(default),
    }
}

/// 天花板闸：`balance + amount > ceiling` 即拒。已接近天花板时**不补差额**
/// （宁可少发，也不发一笔"刚好顶满"的怪额度让台账口径变复杂）。
pub fn guard(balance_wei: u128, plan: &Plan) -> Result<(), String> {
    let next = balance_wei
        .checked_add(u128::from(plan.amount_wei))
        .ok_or_else(|| "balance + amount overflow".to_string())?;
    if next > plan.ceiling_wei {
        return Err(format!(
            "faucet ceiling reached: balance {} + amount {} > ceiling {} wei",
            balance_wei, plan.amount_wei, plan.ceiling_wei
        ));
    }
    Ok(())
}

/// 会话钱包 → note 所有者的 felt 字节。**只接受 EVM 形状**（`0x` + 40 hex）：
/// Starknet 会话的 64-hex 地址在这里必须 None，否则会把 SN 账户当 EVM 账户铸。
pub fn session_wallet_felt(address: &str) -> Option<[u8; 32]> {
    let t = address.trim().trim_start_matches("0x");
    if t.len() != 40 || !t.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    Felt::from_hex(t).ok().map(|f| f.to_bytes_be())
}

fn err(status: StatusCode, msg: impl Into<String>) -> Response {
    (status, msg.into()).into_response()
}

/// 鉴权并取回会话用户（与 `airdrop::authed_user` 同语义；那边是本模块私货）。
async fn authed_user(headers: &HeaderMap, state: &Arc<AppState>) -> Result<crate::models::User, Response> {
    let Some(token) = get_token_from_headers(headers) else {
        return Err(err(
            StatusCode::UNAUTHORIZED,
            "Unauthorized request! (x-auth-token required)",
        ));
    };
    let Ok(claims) = auth::verify_token(&token, &state.config.jwt_secret) else {
        return Err(err(StatusCode::UNAUTHORIZED, "Unauthorized request!"));
    };
    state
        .db
        .session_user(&claims.user.id)
        .await
        .ok_or_else(|| err(StatusCode::UNAUTHORIZED, "User not found"))
}

/// `POST /api/funding/dev-faucet`。**没有请求体参数**：收款方 = 会话钱包，
/// 金额/天花板 = 服务端 env。
pub async fn dev_faucet(headers: HeaderMap, Extension(state): Extension<Arc<AppState>>) -> Response {
    let user = match authed_user(&headers, &state).await {
        Ok(u) => u,
        Err(r) => return r,
    };
    let plan = match plan_from_env() {
        Ok(p) => p,
        Err(e) => return err(StatusCode::SERVICE_UNAVAILABLE, format!("faucet misconfigured: {e}")),
    };
    let Some(felt) = session_wallet_felt(&user.address) else {
        return err(
            StatusCode::BAD_REQUEST,
            "session wallet is not an EVM (0x + 40 hex) address — dev faucet is EVM-session only",
        );
    };
    let balance = runtime::note_balance_wei_of_address(&user.address).unwrap_or(0);
    if let Err(e) = guard(balance, &plan) {
        return err(StatusCode::CONFLICT, e);
    }
    match runtime::dev_faucet_credit(felt, plan.amount_wei, 0) {
        Ok(frame) => {
            let after = balance + u128::from(plan.amount_wei);
            axum::Json(serde_json::json!({
                "credited": plan.amount_wei,
                "creditedChips": plan.amount_wei / (WEI_PER_CHIP as u64),
                "asset": "play",
                "balanceWei": after.to_string(),
                "ceilingWei": plan.ceiling_wei.to_string(),
                "frame": frame,
            }))
            .into_response()
        }
        // 非嵌入 runtime / REAL 桌面：runtime 自己拒（绝不无储备铸 REAL），原样透出。
        Err(e) => err(StatusCode::SERVICE_UNAVAILABLE, e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const CHIPS: u128 = WEI_PER_CHIP;

    /// 空 env ⇒ 走缺省；注入点就是查表，不碰全局。
    fn plan_from_empty_env() -> Plan {
        plan_from(|_| None).expect("defaults")
    }

    #[test]
    fn plan_defaults_are_sane_and_amount_never_exceeds_ceiling() {
        let p = plan_from_empty_env();
        assert_eq!(p.amount_wei as u128, DEFAULT_CHIPS as u128 * CHIPS);
        assert_eq!(p.ceiling_wei, DEFAULT_CEILING_CHIPS as u128 * CHIPS);
        assert!((p.amount_wei as u128) <= p.ceiling_wei);
    }

    #[test]
    fn plan_rejects_amount_above_ceiling_and_garbage() {
        let bad = |v: &'static str| plan_from(|k| (k == "TEXAS_DEV_FAUCET_CHIPS").then(|| v.to_string()));
        let e = plan_from(|k| match k {
            "TEXAS_DEV_FAUCET_CHIPS" => Some("100".into()),
            "TEXAS_DEV_FAUCET_CEILING_CHIPS" => Some("50".into()),
            _ => None,
        })
        .unwrap_err();
        assert!(e.contains("exceeds ceiling"), "{e}");
        assert!(bad("abc").unwrap_err().contains("must be an integer"));
        assert!(bad("0").unwrap_err().contains("> 0"));
        // 空串按"没配"处理，走缺省（部署里 `KEY=` 是常见写法，不该因此拒启）
        assert!(plan_from(|k| (k == "TEXAS_DEV_FAUCET_CHIPS").then(String::new))
            .unwrap()
            .amount_wei
            > 0);
    }

    #[test]
    fn guard_stops_at_the_ceiling_and_is_idempotent() {
        let p = plan_from_empty_env(); // 10k / 50k
        assert!(guard(0, &p).is_ok());
        assert!(guard(40_000 * CHIPS, &p).is_ok()); // 正好顶满
        let e = guard(45_000 * CHIPS, &p).unwrap_err();
        assert!(e.contains("ceiling reached"), "{e}");
        // 反例形状：没有这道闸，反复调用永远放行 ⇒ 无上限铸币。
        assert!(guard(u128::MAX / 2, &p).is_err());
    }

    #[test]
    fn recipient_is_evm_session_shape_only() {
        assert!(session_wallet_felt("0x77Ccfd13aB4f0d8Fc0B6e0F0f4b2f6b9c1234567").is_some());
        assert!(session_wallet_felt(" 0x77ccfd13ab4f0d8fc0b6e0f0f4b2f6b9c1234567 ").is_some());
        // Starknet 会话（64-hex）与垃圾串都必须 None
        assert!(session_wallet_felt("0x049d36570d4e46f48e99674bd3fcc8464ddd6d9c7b56ecb2f1e5a1b0c0d1e2f3").is_none());
        assert!(session_wallet_felt("0x1234").is_none());
        assert!(session_wallet_felt("").is_none());
        assert!(session_wallet_felt("wallet").is_none());
    }

    /// 收款方与金额都必须来自会话/服务端，不许从请求体读——这条钉住"接口形状"。
    /// 只截 **handler 那一段** 来查：整份文件里这些字面量会出现在本测试自己的
    /// 断言串里，全文件查必然自我误报（2026-10-14 第一版就踩了这个）。
    #[test]
    fn handler_takes_no_body_parameters() {
        let src = include_str!("dev_faucet.rs");
        let start = src
            .find("pub async fn dev_faucet(")
            .expect("handler present");
        let rest = &src[start..];
        let end = rest
            .find("\n}\n")
            .expect("handler end brace at column 0");
        let handler = &rest[..end];
        for forbidden in ["Body", "Deserialize", "from_slice", "from_str", "Json<", "wallet:"] {
            assert!(
                !handler.contains(forbidden),
                "handler must not read a request payload; found {forbidden:?} in:\n{handler}"
            );
        }
        // 正向对照：收款方确实是从会话用户身上取的，不是从参数里。
        assert!(handler.contains("session_wallet_felt(&user.address)"), "{handler}");
    }
}
