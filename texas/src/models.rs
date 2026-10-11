use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::RwLock;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct User {
    pub id: String,
    pub name: String,
    pub address: String,
    pub created: String,
    /// 已锁定筹码（入座时扣除，离开时返还）。实际余额由链上（PokerVault）余额决定。
    pub locked_chips: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserResponse {
    #[serde(rename = "_id")]
    pub id: String,
    pub name: String,
    pub address: String,
    /// 可用筹码 = PokerVault 链上筹码余额 - locked_chips
    pub chips_amount: i64,
    /// PokerVault 链上筹码余额（1 chip = WEI_PER_CHIP wei，Starknet STRK20）
    pub vault_chips: i64,
    pub created: String,
}

#[derive(Clone)]
pub struct Database {
    users: Arc<RwLock<HashMap<String, User>>>,
}

impl Database {
    pub fn new() -> Self {
        Self {
            users: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    pub async fn find_user_by_id(&self, id: &str) -> Option<User> {
        self.users.read().await.get(id).cloned()
    }

    /// 按**已验签 JWT 的 user id** 取会话用户；行缺失时按 `wallet_login` 的
    /// 完全相同形状补一行。
    ///
    /// 为什么需要：`users` 是纯内存 HashMap（不落盘），而 JWT 用固定 HS256
    /// secret 签名，重启后老 token 照样验得过——于是"已登录"与"库里有这行"
    /// 在服务端每次重启时分叉，`/api/auth` 返回 404 把客户端判成未登录
    /// （实机：重启后访问 `/play` 被重定向到首页，必须重新点一次钱包），
    /// `SIT_DOWN_V2` 则静默拒绝入座。这里补的是**会话映射**，不是资金事实：
    /// 筹码权威在链上 note 余额（`fetch_vault_chips` / `get_available_chips`），
    /// `locked_chips` 重启后归零本就是事实，地址由已验签的 id 反解，
    /// 所以这是如实重建而不是伪造身份。只对 `wallet:` 命名空间补。
    pub async fn session_user(&self, id: &str) -> Option<User> {
        if let Some(user) = self.users.read().await.get(id).cloned() {
            return Some(user);
        }
        let address = id.strip_prefix("wallet:")?;
        if address.is_empty() {
            tracing::warn!("[session] refusing to re-provision {id}: claim carries no wallet address");
            return None;
        }
        let user = User {
            id: id.to_string(),
            name: address.to_string(),
            address: address.to_string(),
            created: chrono::Utc::now().to_rfc3339(),
            locked_chips: 0,
        };
        tracing::warn!(
            "[session] user row missing for {id} (in-memory user table lost it on restart) \u{2014} \
             re-provisioned from the verified JWT; chips authority stays on-chain"
        );
        let mut users = self.users.write().await;
        users.insert(user.id.clone(), user.clone());
        Some(user)
    }

    pub async fn save_user(&self, user: &User) -> Result<(), String> {
        let mut users = self.users.write().await;
        users.insert(user.id.clone(), user.clone());
        Ok(())
    }

    pub async fn update_address(&self, id: &str, address: &str) -> bool {
        let mut users = self.users.write().await;
        if let Some(user) = users.get_mut(id) {
            user.address = address.to_string();
            true
        } else {
            false
        }
    }

    /// 锁定筹码（入座时调用）
    pub async fn lock_chips(&self, id: &str, amount: i64) -> Option<User> {
        let mut users = self.users.write().await;
        if let Some(user) = users.get_mut(id) {
            user.locked_chips += amount;
            return Some(user.clone());
        }
        None
    }

    /// 解锁筹码（离开时调用）
    pub async fn unlock_chips(&self, id: &str, amount: i64) -> Option<User> {
        let mut users = self.users.write().await;
        if let Some(user) = users.get_mut(id) {
            user.locked_chips = (user.locked_chips - amount).max(0);
            return Some(user.clone());
        }
        None
    }

    /// 清空该用户的全部锁定额，返回清掉的额度。
    ///
    /// `locked_chips` 的不变量是「**只**覆盖此刻坐在某个座位上的筹码」——玩家
    /// 不在任何座位时它必须为 0，任何残留都是幽灵锁定（会永久压住可提现额，
    /// 见 `/api/auth` 的 `chipsAmount = 余额 − locked_chips`）。离桌收尾时按
    /// 该不变量做一次兜底清理，同时修复历史漏解（老版本只在离桌时按余 stack
    /// 解锁，输掉的那截永远留在 locked 里）。
    pub async fn clear_locked_chips(&self, id: &str) -> i64 {
        let mut users = self.users.write().await;
        if let Some(user) = users.get_mut(id) {
            let cleared = user.locked_chips.max(0);
            user.locked_chips = 0;
            cleared
        } else {
            0
        }
    }

    /// 按钱包地址查用户（大小写不敏感）。
    ///
    /// DB 里的 `address` 是登录时的 EVM checksum 形式（`0xf39F…`），而座位 /
    /// 链上事件用的是小写（`WalletAddress::new` 一律 lowercase），直接字符串
    /// 相等查不到。socket→player 映射缺失时（玩家导航离开/重连换 sid）必须由
    /// 座位钱包反查用户 id，否则离桌解锁连调用都发不出去（实测 leave_table 的
    /// `wallet_address=None` 分支 → 一次都没解锁）。
    pub async fn find_user_by_address(&self, address: &str) -> Option<User> {
        let needle = address.trim().to_lowercase();
        if needle.is_empty() {
            return None;
        }
        let users = self.users.read().await;
        users
            .values()
            .find(|u| u.address.trim().to_lowercase() == needle)
            .cloned()
    }

}

impl Default for Database {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
/// `session_user` 现在是**唯一**的会话补行实现（#46 的 SIT_DOWN 内联块、
/// #50 的 REST 读点、on_connect 的首次连接/重连两条路径、REBUY 的余额预检
/// 都改成调它）。所以这里钉死三条契约——一旦有人再把补行规则改回"直接造行"
/// 或"顺手清零 locked_chips"，这三条就红。
mod session_user_tests {
    use super::*;

    const ADDR: &str = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

    /// ① 已验签 JWT 的 `wallet:` id 缺行 → 按 id 反解地址补一行，并且**真的
    /// 落库**（第二次读必须走命中分支，不再刷 WARN）。
    #[tokio::test]
    async fn re_provisions_missing_wallet_row_from_the_verified_claim() {
        let db = Database::new();
        let id = format!("wallet:{ADDR}");
        assert!(db.find_user_by_id(&id).await.is_none(), "前提：库里没有这行");

        let user = db.session_user(&id).await.expect("wallet: 命名空间应补行");
        assert_eq!(user.id, id);
        assert_eq!(user.address, ADDR, "地址只能由已验签的 id 反解");
        assert_eq!(user.name, ADDR);
        assert_eq!(user.locked_chips, 0, "重启后归零本就是事实，不能凭空造持有");

        // 补的行是持久的：后续读命中同一行，不再重复补。
        let again = db.session_user(&id).await.unwrap();
        assert_eq!(again.created, user.created);
        assert!(db.find_user_by_id(&id).await.is_some());
    }

    /// ② 非 `wallet:` 命名空间**不补**——这条是拒绝路径（SIT_DOWN 回
    /// SESSION_NOT_FOUND、REBUY fail-closed）的前提，不能因为"看起来更宽松"
    /// 就顺手放开。
    #[tokio::test]
    async fn refuses_to_provision_any_other_id_namespace() {
        let db = Database::new();
        for id in ["some-user-id", "starknet:0x1", "", "wallet:", "user:wallet:x"] {
            assert!(
                db.session_user(id).await.is_none(),
                "只对 `wallet:` 补行：{id:?} 必须返回 None"
            );
        }
        assert!(
            db.find_user_by_id("wallet:").await.is_none(),
            "拒绝路径不得留下半行"
        );
    }

    /// ③ 已有行**原样返回**：`locked_chips` 是服务端记的座位占用额，
    /// 若 session_user 把它当"重启自愈"顺手清零，玩家离桌时就没有东西可解，
    /// 而 re-buy 预检会读到虚高的可用额——所以这一条是资金语义，不是观感。
    #[tokio::test]
    async fn never_overwrites_an_existing_row() {
        let db = Database::new();
        let id = format!("wallet:{ADDR}");
        db.save_user(&User {
            id: id.clone(),
            name: "kept".to_string(),
            address: ADDR.to_string(),
            created: "2026-01-01T00:00:00Z".to_string(),
            locked_chips: 700,
        })
        .await
        .unwrap();

        let user = db.session_user(&id).await.unwrap();
        assert_eq!(user.name, "kept");
        assert_eq!(user.created, "2026-01-01T00:00:00Z");
        assert_eq!(user.locked_chips, 700, "命中已有行时不得改动任何字段");
    }
}
