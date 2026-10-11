pub use handlers::register_handlers;

pub mod broadcast;
pub mod game_loop;
pub mod handlers;
pub mod table_events;

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::OnceLock;
use tokio::sync::RwLock;

use serde::{Deserialize, Serialize};
use socketioxide::{SocketIo, extract::SocketRef};

use crate::config::Config;
use crate::models::Database;
use crate::pokergame::actions;
use crate::pokergame::deck::Card;
use crate::pokergame::game_state::{ElGamalCiphertextJson, MaskAndShuffleRoundJson, ShuffleProofJson, PlayerResidualCarriersJson,
    PkProofJson, ReconstructionStatementJson, ReconstructProofJson, RevealPhase, ShufflePublicState, LeaveGameRoundJson, SubmitRevealTokenJson};
use crate::pokergame::player::{Player, WalletAddress, GamePkHex};
use crate::pokergame::table::{ActionRequest, ClientTable, JoinError, JoinResult, RoundState, Table};
use poker_protocol::crypto::EcPoint;
use poker_protocol::z_poker::convert::{ecpoint_to_hex, hex_to_ecpoint, scalar_to_hex};

pub(crate) const MIN_START_NUM: u32 = 2;

pub(crate) fn table_room_name(table_id: u32) -> String {
    format!("table_{}", table_id)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LobbyInfo {
    pub tables: Vec<TableSummary>,
    pub players: Vec<PlayerInfo>,
    pub socket_id: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct JoinTablePayload {
    pub table_id: u32,
    pub pk_hex: GamePkHex,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LeaveTablePayload {
    pub table_id: u32,
    pub pk_hex: GamePkHex,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TableSummary {
    pub id: u32,
    pub name: String,
    pub limit: u64,
    pub max_players: u32,
    pub current_number_players: usize,
    /// 盲注**金额**（小盲 = min_bet、大盲 = 2×min_bet）——与牌桌快照
    /// `ClientTable.smallBlind/bigBlind` 同源（`Table::blind_amounts`），
    /// 两头各自推导过一次（曾出现大厅 50/100、牌桌报座位号的分歧）。
    pub small_blind: u64,
    pub big_blind: u64,
    /// 买入区间（与 `ClientTable.minBuyIn/maxBuyIn` 同源）：大厅渲染买入
    /// 引导、新 UI 数座位点（maxPlayers）都读这里。
    pub min_buy_in: u64,
    pub max_buy_in: u64,
    /// 桌台已关闭（终态）：大厅据此置灰入口，客户端不再引导入座。
    pub closed: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PlayerInfo {
    pub socket_id: String,
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TableLeftPayload {
    pub tables: Vec<TableSummary>,
    pub table_id: u32,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LeaveDeferredPayload {
    pub table_id: u32,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TableUpdatePayload {
    pub table: ClientTable,
    pub message: Option<String>,
    pub from: Option<String>,
    /// 重连单次快照扩展：该玩家自己的可读底牌 + 牌组明文（仅重连定向
    /// 推送携带，普通 TABLE_UPDATED 不序列化）。数据形状与
    /// HandRevealResultPayload 同源，客户端走同一条处理路径。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub readable_cards: Option<Vec<ElGamalCiphertextJson>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deck_plaintext: Option<Vec<String>>,
    /// 结构化动作事件（本手**最新一条** action_log 条目 + 该座位显示名）：
    /// 让客户端按界面语言自己渲染行动文案，而不是把服务端英文散文再翻一遍。
    /// 以前 TABLE_UPDATED 只带 `message: String`，中文界面上就常年显示
    /// "bot-5 calls 50 chips" 这种英文行（2026-10-10 走查发现）。
    /// 数据源是 `Table.action_log`（回执/审计链同源），这里只是把它推给在线端。
    /// 缺省时不序列化，围观/快照等旧路径零影响。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action_event: Option<serde_json::Value>,
    /// 结构化**桌况**事件：`{ kind, playerName }`，kind 是闭合枚举
    /// `joined` / `left` / `sitting_out`。
    ///
    /// 与 `action_event` 同一个思路：这一类广播以前只有服务端英文散文
    /// （"{n} joined the table."、"player joined"、"{n} is sitting out."、
    /// "{n} left the table."），客户端拿到就原样进事件流，于是中文/德文界面
    /// 里混着一排英文行，而 "player joined" 连主语都没有。结构化后客户端
    /// 按界面语言自己拼；`message` 继续下发，作为日志与旧客户端兜底。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub table_event: Option<serde_json::Value>,
}

/// 构造一条桌况事件（见 `TableUpdatePayload::table_event`）。
pub(crate) fn table_event(kind: &str, player_name: Option<String>) -> serde_json::Value {
    serde_json::json!({ "kind": kind, "playerName": player_name })
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RaisePayload {
    pub table_id: u32,
    pub amount: u64,
    /// #16 动作签名（迁移期可选：None = 未签名）
    #[serde(default)]
    pub seq: Option<u64>,
    #[serde(default)]
    pub sig: Option<ActionSigPayload>,
}

/// #16 动作签名的传输形状（r/s 为 StarkCurve 压缩/标量 hex）。
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ActionSigPayload {
    pub r_hex: String,
    pub s_hex: String,
}

/// FOLD/CHECK/CALL 的载荷（迁移期 sig/seq 可选）。
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SimpleActionPayload {
    pub table_id: u32,
    #[serde(default)]
    pub seq: Option<u64>,
    #[serde(default)]
    pub sig: Option<ActionSigPayload>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TableMessagePayload {
    pub message: String,
    pub from: String,
    pub table_id: u32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
/// 已废弃的 v1 入座消息：只用于识别并提示改用 SIT_DOWN_V2。
pub(crate) struct SitDownPayload {
    pub table_id: u32,
    pub seat_id: u32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SitDownV2Payload {
    pub token: String,
    pub table_id: u32,
    pub seat_id: u32,
    pub amount: u64,
    pub pk_hex: GamePkHex,
    pub pk_proof: PkProofJson,
    /// 入座模式（服务端权威决定，客户端值仅作参考提示）：
    /// Some = join_and_shuffle（牌桌 waiting/shuffle 阶段）；None = plain join
    /// （牌局进行中买入，waiting 身份入座，下一手参与洗牌）。
    #[serde(default)]
    pub mask_and_shuffle_round: Option<MaskAndShuffleRoundJson>,
    /// Starknet 买入：PokerVault.deposit 交易哈希（前端钱包执行 approve+deposit 后回传）。
    #[serde(default)]
    pub deposit_tx_hash: Option<String>,
    /// 玩家 Starknet 钱包地址（买入校验与结算参与者地址来源）。缺省回退 token 中的用户地址。
    #[serde(default)]
    pub wallet_address: Option<String>,
    /// P1-2 会话委托：客户端声明的会话交易公钥（Stark Schnorr 32B 压缩点
    /// hex，64 字符）。服务端经 vault `active_session_tx_pk` view 对拍核验
    /// 后随 join 缓冲登记——它是该座位 VM 层交易签名的验证锚。买入时与
    /// deposit 同一笔 multicall 完成链上登记（私密路径由 anonymizer 在
    /// 同笔私交易 `set_session_tx_pk_for` 完成）。
    #[serde(default)]
    pub session_tx_pk: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StandUpPayload {
    pub table_id: u32,
    pub pk_hex: GamePkHex,
    /// 链上模式下，若客户端已直接提交
    /// leave_with_proof_verified 交易，则 leave_round 为 None。
    /// 此时后端跳过本地 proof 验证和 PTB 构建，仅清理 socket 状态，
    /// 实际玩家移除由 relayer 从 PlayerLeft 事件同步。
    pub leave_round: Option<LeaveGameRoundJson>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RebuyPayload {
    pub table_id: u32,
    pub seat_id: u32,
    pub amount: u64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SittingPayload {
    pub table_id: u32,
    pub seat_id: u32,
}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct ShuffleSubmitPayload {
    pub table_id: u32,
    pub pk_hex: GamePkHex,
    #[serde(default)]
    pub output_cards: Vec<ElGamalCiphertextJson>,
    /// 纯 re_encrypt 路径必填；join 语义路径（携带 mask_and_shuffle_round）可省。
    #[serde(default)]
    pub shuffle_proof: Option<ShuffleProofJson>,
    /// join 语义洗牌（waiting 入座玩家补层）：remask 自身层 + shuffle。
    /// 与 needs_join_layer=true 的 SHUFFLE_NOTICE/快照配套；缺省走纯 re_encrypt 路径。
    #[serde(default)]
    pub mask_and_shuffle_round: Option<MaskAndShuffleRoundJson>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RevealSubmitPayload {
    pub table_id: u32,
    /// Task 5: 可选 pk_hex（向后兼容旧客户端不传该字段）
    pub pk_hex: Option<GamePkHex>,
    /// Task 5: 可选 reveal_tokens（向后兼容旧客户端不传该字段）
    /// 若提供则在 on-chain 模式下构建 PTB，本地模式下走 submit_reveal_tokens_for_pk
    pub reveal_tokens: Option<Vec<SubmitRevealTokenJson>>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RedealRequestPayload {
    pub table_id: u32,
    pub player_pk: GamePkHex,
    pub failed_card_indices: Vec<usize>,
}

#[derive(Debug, Clone, Deserialize)]
pub(crate) struct ReconstructSubmitPayload {
    pub table_id: u32,
    pub pk_hex: GamePkHex,
    /// 新协议 reconstruction statement（服务端逐字段校验绑定）。
    pub statement: ReconstructionStatementJson,
    pub proof: ReconstructProofJson,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct HandRevealResultPayload {
    pub table_id: u32,
    pub player_pk: GamePkHex,
    pub readable_cards: Vec<ElGamalCiphertextJson>,
    pub deck_plaintext: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CommunityRevealResultPayload {
    pub table_id: u32,
    pub community_cards: Vec<Card>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ReconstructInitiatePayload {
    pub table_id: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ShuffleNoticePayload {
    pub table_id: u32,
    pub shuffle_state: Option<ShufflePublicState>,
}

#[derive(Debug, Clone, Serialize)]
pub(crate) struct RevealNoticePayload {
    pub table_id: u32,
    pub phase: RevealPhase,
    pub pending_players: Vec<GamePkHex>,
    pub completed_players: Vec<GamePkHex>,
    pub player_assignments: HashMap<GamePkHex, crate::pokergame::game_state::PlayerRevealAssignment>,
}

#[derive(Debug, Clone, Serialize)]
pub(crate) struct ReconstructNoticePayload {
    pub table_id: u32,
    pub completed_players: Vec<GamePkHex>,
    pub pending_players: Vec<GamePkHex>,
    pub cards: Vec<String>,
    /// 桌 epoch 聚合公钥（statement 绑定用）。
    pub aggregate_pk: String,
    /// 应用域摘要（statement.context_digest 回填用）。
    pub context_digest: String,
    /// 本轮 reconstruct epoch（statement.reconstruction_epoch 回填用）。
    pub reconstruction_epoch: u64,
    /// 玩家 → 上一轮 residual-carrier 状态摘要（statement.prior_state_digest 回填用）。
    pub prior_state_digests: HashMap<GamePkHex, String>,
    pub player_residual_carriers: HashMap<GamePkHex, PlayerResidualCarriersJson>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ReconstructResultPayload {
    pub table_id: u32,
    pub completed_players: Vec<GamePkHex>,
    pub reconstructed: bool,
}

pub(crate) struct GameLoopEntry {
    pub _handle: tokio::task::JoinHandle<()>,
    pub action_sender: tokio::sync::mpsc::Sender<ActionRequest>,
    pub stop_sender: tokio::sync::watch::Sender<bool>,
    /// 每次 start_game_loop 递增；watchdog 清理残留 entry 时凭它避免误删
    /// stop+restart 产生的新一代条目。
    pub generation: u64,
}

pub(crate) struct GameLoopRegistry {
    pub entries: HashMap<u32, GameLoopEntry>,
    next_gen: u64,
}

impl GameLoopRegistry {
    pub fn new() -> Self {
        Self { entries: HashMap::new(), next_gen: 0 }
    }

    fn next_generation(&mut self) -> u64 {
        self.next_gen = self.next_gen.wrapping_add(1);
        self.next_gen
    }

    pub fn contains(&self, table_id: u32) -> bool {
        self.entries.contains_key(&table_id)
    }

    pub fn get_sender(&self, table_id: u32) -> Option<tokio::sync::mpsc::Sender<ActionRequest>> {
        self.entries.get(&table_id).map(|e| e.action_sender.clone())
    }

    pub fn insert(&mut self, table_id: u32, entry: GameLoopEntry) {
        self.entries.insert(table_id, entry);
    }

    pub fn remove(&mut self, table_id: u32) {
        if let Some(entry) = self.entries.remove(&table_id) {
            let _ = entry.stop_sender.send(true);
        }
    }
}

static SOCKET_IO: OnceLock<SocketIo> = OnceLock::new();

/// 按桌记录最近一次 SHUFFLE_NOTICE 推送签名（双通道去重，见
/// send_shuffle_notice 内注释）。
fn shuffle_notice_dedup()
-> &'static std::sync::Mutex<HashMap<u32, (String, std::time::Instant)>> {
    static S: OnceLock<std::sync::Mutex<HashMap<u32, (String, std::time::Instant)>>> =
        OnceLock::new();
    S.get_or_init(|| std::sync::Mutex::new(HashMap::new()))
}

fn last_shuffle_notice(table_id: u32) -> Option<(String, std::time::Instant)> {
    shuffle_notice_dedup().lock().ok()?.get(&table_id).cloned()
}

fn record_shuffle_notice(table_id: u32, sig: String) {
    if let Ok(mut g) = shuffle_notice_dedup().lock() {
        g.insert(table_id, (sig, std::time::Instant::now()));
    }
}

pub fn set_socket_io(io: SocketIo) {
    let _ = SOCKET_IO.set(io);
}

pub(crate) fn get_socket_io() -> Option<SocketIo> {
    SOCKET_IO.get().cloned()
}

pub(crate) struct GameState {
    pub tables: HashMap<u32, Table>,
    pub players: HashMap<String, Player>,
    pub disconnect_cancellers: HashMap<String, tokio::sync::watch::Sender<bool>>,
}

pub struct SocketState {
    pub db: Database,
    pub state: RwLock<GameState>,
    pub config: Config,
    pub game_loop_registry: RwLock<GameLoopRegistry>,
    /// C2 防重放：已接受的玩家动作 `(table_id, pk, seq)` 去重缓存。
    /// 覆盖 seq 强制校验关闭的迁移窗口——该窗口内同 seq 的签名重放
    /// 本会被二次接受；接受点标记 + 入口查重封堵此缺口。
    pub processed_actions: std::sync::Arc<std::sync::RwLock<HashMap<String, ()>>>,
    /// 逐桌**入座串行锁**（按 table_id 惰性创建）：入座的「读牌组 → 出 remask+
    /// shuffle 轮 → 提交」整段必须一次只跑一个 join——两个并发 join 会读到同一
    /// 份 `deck_encrypted`、对同一个聚合公钥出证明，先提交者把牌组前移，后提交者
    /// 的 remask proof 与 `input_cards` 对不上，被 `Table::join_player_and_shuffle`
    /// 判 `InvalidRemaskProof`（pokergame/table/shuffle.rs:259-269）。
    /// 纯排他，不改任何密码学行为。
    join_locks: std::sync::Mutex<HashMap<u32, Arc<tokio::sync::Mutex<()>>>>,
}

impl SocketState {
    pub fn new(db: Database, tables: HashMap<u32, Table>, config: Config) -> Self {
        Self {
            db,
            state: RwLock::new(GameState {
                tables,
                players: HashMap::new(),
                disconnect_cancellers: HashMap::new(),
            }),
            config,
            game_loop_registry: RwLock::new(GameLoopRegistry::new()),
            processed_actions: std::sync::Arc::new(std::sync::RwLock::new(HashMap::new())),
            join_locks: std::sync::Mutex::new(HashMap::new()),
        }
    }

    /// 取该桌的入座串行锁（惰性创建，按 table_id 分桌互不阻塞）。
    ///
    /// 用法：持有返回的 guard 跨越「读牌组 → 出 join 轮 → 提交」整段，
    /// 然后释放再去做广播等副作用。`join_player_and_shuffle` 本身不取该锁
    /// （调用方已在锁内，tokio Mutex 不可重入），由调用方在锁内调用。
    pub async fn table_join_lock(&self, table_id: u32) -> Arc<tokio::sync::Mutex<()>> {
        // 临界区只有 map 读写（无 await），std Mutex 足够且不会跨 await 持有。
        let mut locks = self.join_locks.lock().unwrap_or_else(|e| e.into_inner());
        locks
            .entry(table_id)
            .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())))
            .clone()
    }

    /// C2：该 `(table_id, pk, seq)` 的动作是否已被接受过（入口查重）。
    pub fn is_action_processed(&self, table_id: u32, pk: &str, seq: u64) -> bool {
        let key = format!("{table_id}_{pk}_{seq}");
        self.processed_actions
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .contains_key(&key)
    }

    /// C2：在动作接受点标记 `(table_id, pk, seq)`。超过 [`MAX_PROCESSED_ACTIONS`]
    /// 时整体清空（防无界增长；清空后的残余重放仍被 seq 单调校验兜底）。
    pub fn mark_action_processed(&self, table_id: u32, pk: &str, seq: u64) {
        const MAX_PROCESSED_ACTIONS: usize = 10000;
        let key = format!("{table_id}_{pk}_{seq}");
        let mut processed = self
            .processed_actions
            .write()
            .unwrap_or_else(|e| e.into_inner());
        if processed.len() >= MAX_PROCESSED_ACTIONS {
            tracing::warn!("dedup cache overflow, clearing all entries");
            processed.clear();
        }
        processed.insert(key, ());
    }

    /// 为所有已注册的 table 创建事件 channel 并 spawn consumer 任务。
    ///
    /// 在 `main.rs` 中 `SocketIo` 实例创建后调用。对每个 table：
    /// 1. 创建 `mpsc::channel::<TableEvent>(256)`
    /// 2. 调用 `table.set_event_sender(tx)` 注入 sender
    /// 3. spawn `table_event_consumer` 任务消费事件并执行 socket 广播
    pub async fn init_table_event_channels(self: &Arc<Self>, io: SocketIo) {
        // 写锁块内只做 channel 创建与 sender 注入，consumer 的 spawn 必须在
        // 锁释放后进行：多线程 runtime 上 spawn 的任务可能在其他 worker
        // 立即运行，若 consumer 将来在开头读取 state 锁，持锁 spawn 即自锁
        // （与 39a390e 修复的持锁广播同类，tokio RwLock 不可重入）。
        let consumers: Vec<(u32, tokio::sync::mpsc::Receiver<crate::pokergame::table::events::TableEvent>)> = {
            let mut gs = self.state.write().await;
            let mut consumers = Vec::new();
            for table_id in gs.tables.keys().copied().collect::<Vec<_>>() {
                if let Some(table) = gs.tables.get_mut(&table_id) {
                    let (tx, rx) = tokio::sync::mpsc::channel::<crate::pokergame::table::events::TableEvent>(256);
                    table.set_event_sender(tx);
                    tracing::info!("[TABLE-EVENTS] Initialized event channel for table {}", table_id);
                    consumers.push((table_id, rx));
                }
            }
            consumers
        };
        for (table_id, rx) in consumers {
            tokio::spawn(crate::socket::table_events::table_event_consumer(
                io.clone(),
                self.clone(),
                table_id,
                rx,
            ));
        }
    }

    pub(crate) async fn get_current_tables(&self) -> Vec<TableSummary> {
        let gs = self.state.read().await;
        gs.tables
            .values()
            .map(|t| {
                // 盲注/买入区间与牌桌快照（`Table::to_client`）同一个推导源，
                // 两端不再有量纲分歧。
                let (small_blind, big_blind) = t.blind_amounts();
                TableSummary {
                    id: t.summary.id,
                    name: t.name().to_string(),
                    limit: t.summary.limit,
                    max_players: t.max_players(),
                    current_number_players: t.players().len(),
                    small_blind,
                    big_blind,
                    min_buy_in: t.min_buy_in(),
                    max_buy_in: t.max_buy_in(),
                    closed: t.is_closed(),
                }
            })
            .collect()
    }

    pub(crate) async fn get_current_players(&self) -> Vec<PlayerInfo> {
        let gs = self.state.read().await;
        gs.players
            .values()
            .map(|p| PlayerInfo {
                socket_id: p.socket_id.clone(),
                id: p.id.clone(),
                name: p.name.clone(),
            })
            .collect()
    }

    /// 关桌（终态，"关桌后不开新手"的服务端权威执行点）：
    /// 写锁内置 closed 标志（幂等）→ 广播终态视图 → 异步释放所有在座
    /// 玩家的 vault 会话锁 + 链上注册表关桌写链。
    /// 返回 `Ok(false)` = 桌台此前已关闭（幂等重复调用）。
    pub async fn close_table(self: &Arc<Self>, table_id: u32, reason: &str) -> Result<bool, String> {
        let (seated_wallets, registry_id) = {
            let mut gs = self.state.write().await;
            let Some(table) = gs.tables.get_mut(&table_id) else {
                return Err(format!("table {table_id} not found"));
            };
            if !table.close_table() {
                return Ok(false);
            }
            let wallets: Vec<String> =
                table.players().values().map(|w| w.0.clone()).collect();
            (wallets, table.registry_table_id)
        };
        tracing::info!(
            "[TABLE-CLOSE] table {table_id} closed (reason={reason}); releasing {} seated player lock(s)",
            seated_wallets.len()
        );

        // 终态视图广播（客户端据此禁用入座并提示）
        if let Some(io) = get_socket_io() {
            broadcast::broadcast_to_table(
                &io,
                self,
                table_id,
                Some("Table closed — no new hands will start"),
            )
            .await;
        }

        // 副作用异步化：锁释放/链上写不阻塞管理端点；本地 closed 标志已生效
        tokio::spawn(async move {
            for wallet in seated_wallets {
                crate::starknet::lock::release_player_lock(&wallet).await;
            }
            if let Some(registry_id) = registry_id {
                crate::starknet::table_registry::close_table(registry_id).await;
            }
        });
        Ok(true)
    }

    pub async fn get_action_sender(&self, table_id: u32) -> Option<tokio::sync::mpsc::Sender<ActionRequest>> {
        let registry = self.game_loop_registry.read().await;
        registry.get_sender(table_id)
    }

    pub async fn start_game_loop(&self, io: SocketIo, state: Arc<SocketState>, table_id: u32) {
        let mut registry = self.game_loop_registry.write().await;
        if registry.contains(table_id) {
            return;
        }
        let (tx, rx) = tokio::sync::mpsc::channel::<ActionRequest>(100);
        let (stop_tx, stop_rx) = tokio::sync::watch::channel(false);
        let generation = registry.next_generation();
        let handle = tokio::spawn(game_loop::game_loop_task(io, state.clone(), table_id, rx, stop_rx));
        // watchdog：game_loop_task panic 时，其结尾的 registry 清理不会执行，
        // 残留 entry 会让本函数的 contains() 永远拒绝重启（该桌永久冻结，
        // 动作通道也变成无人消费的死通道）。兜底：panic 可见 + 立即清理残留
        // 条目；generation 校验防止误删 stop+restart 产生的新一代条目。
        // 正常退出时 game_loop_task 已自行 remove，此处 handle.await 为 Ok。
        let watchdog = tokio::spawn({
            let supervisor = state.clone();
            async move {
                if let Err(join_err) = handle.await {
                    tracing::error!(
                        "[GAME-LOOP] task for table {table_id} failed: {join_err} — cleaning stale registry entry"
                    );
                    let mut registry = supervisor.game_loop_registry.write().await;
                    if registry.entries.get(&table_id).map(|e| e.generation) == Some(generation) {
                        registry.remove(table_id);
                    }
                }
            }
        });
        registry.insert(table_id, GameLoopEntry {
            _handle: watchdog,
            action_sender: tx,
            stop_sender: stop_tx,
            generation,
        });
    }

    pub async fn stop_game_loop(&self, table_id: u32) {
        // tracing::info!("stop_game_loop: {}", table_id);
        let mut registry = self.game_loop_registry.write().await;
        registry.remove(table_id);
    }

    /// Resolve socket_id from a pk_hex for a given table
    pub async fn send_shuffle_notice(&self, table_id: u32) {
        let io = match get_socket_io() {
            Some(io) => io,
            None => return,
        };

        let shuffle_notice_data = {
            let gs = self.state.read().await;
            if let Some(table) = gs.tables.get(&table_id) {
                // 诊断日志：记录 deck 来源信息
                let mp_deck_len = table.mental_poker_game.deck_encrypted.len();
                let summary_deck_len = table.summary.crypto.deck_encrypted.len();
                let shuffle_active = table.shuffle_state.is_active();
                let shuffle_phase = format!("{:?}", table.shuffle_state.phase);
                tracing::info!(
                    "[send_shuffle_notice] table={} mental_poker_deck_len={} summary_crypto_deck_len={} shuffle_active={} shuffle_phase={}",
                    table_id, mp_deck_len, summary_deck_len, shuffle_active, shuffle_phase
                );

                let shuffle_state = table.get_shuffle_public_state();
                let current_pk = table.shuffle_state.current_player_pk.clone();
                let socket_id = if let Some(pk) = &current_pk {
                    if let Some(wallet_address) = table.players().get(pk) {
                        // 同一钱包可能残留多条 players 条目（页面重载后旧
                        // socket 未清理）。必须投递"活 socket"：命中死条目时
                        // notice 静默进死管道，玩家永远等不到洗牌轮转（实测
                        // 长跑死循环根因之一）。
                        let candidates: Vec<String> = gs.players.values()
                            .filter(|p| &p.wallet_address == wallet_address)
                            .map(|p| p.socket_id.clone())
                            .collect();
                        let live = candidates.iter().find_map(|sid| {
                            sid.parse::<socketioxide::socket::Sid>()
                                .ok()
                                .and_then(|s| io.get_socket(s))
                                .map(|_| sid.clone())
                        });
                        if live.is_none() {
                            tracing::warn!(
                                "send_shuffle_notice: table {} pk {} wallet {} has {} player entr(y/ies) but no live socket (wallet_addr mismatch or stale entries)",
                                table_id,
                                pk,
                                wallet_address.0,
                                candidates.len()
                            );
                        }
                        live
                    } else {
                        None
                    }
                } else {
                    None
                };
                shuffle_state.zip(socket_id)
            } else {
                None
            }
        };

        if let Some((shuffle_state, socket_id)) = shuffle_notice_data {
            let deck_len = shuffle_state.deck_encrypted.len();
            let first_c1 = shuffle_state.deck_encrypted.first().map(|c| c.c1_hex.as_str()).unwrap_or("none");
            let first_c2 = shuffle_state.deck_encrypted.first().map(|c| c.c2_hex.as_str()).unwrap_or("none");
            // 双通道去重（2026-09-07）：同一次洗牌状态会经 TableEvent 消费者
            // 与各处直接调用两条路径推送（game_loop 重构完成/超时、handlers
            // SHUFFLE_SUBMIT/RECONSTRUCT_SUBMIT），曾出现同毫秒双发 → 客户端
            // 双重洗牌提交（第二次被状态机拒绝，zk 面板误报"证明失败"）。
            // 签名 = 当前洗牌者 + 首张密牌承诺：状态真变（轮转/换牌）必然
            // 改签名；同签名 250ms 内视为重复推送，跳过 emit。
            let sig = format!(
                "{:?}|{}|{}",
                shuffle_state.current_player_pk, deck_len, first_c1
            );
            if let Some((last_sig, at)) = last_shuffle_notice(table_id) {
                if last_sig == sig && at.elapsed() < std::time::Duration::from_millis(250) {
                    tracing::debug!(
                        "[send_shuffle_notice] table={} duplicate push suppressed (same state within 250ms)",
                        table_id
                    );
                    return;
                }
            }
            record_shuffle_notice(table_id, sig);
            tracing::info!(
                "[send_shuffle_notice] table={} deck_len={} first_c1={}... first_c2={}... current_pk={:?}",
                table_id,
                deck_len,
                &first_c1[..std::cmp::min(16, first_c1.len())],
                &first_c2[..std::cmp::min(16, first_c2.len())],
                shuffle_state.current_player_pk
            );
            if let Ok(sid) = socket_id.parse::<socketioxide::socket::Sid>() {
                if let Some(socket) = io.get_socket(sid) {
                    let notice = ShuffleNoticePayload { table_id, shuffle_state: Some(shuffle_state) };
                    let _ = socket.emit(actions::SHUFFLE_NOTICE, &notice);
                }
            } else {
                tracing::warn!(
                    "[send_shuffle_notice] table={} failed to parse socket_id={:?} or socket not found",
                    table_id, socket_id
                );
            }
        } else {
            tracing::warn!(
                "[send_shuffle_notice] table={} no shuffle_notice_data (shuffle_state inactive or no socket)",
                table_id
            );
        }
    }

    pub async fn mark_player_sitting_out(&self, table_id: u32, wallet_address: &WalletAddress) {
        let mut gs = self.state.write().await;
        if let Some(table) = gs.tables.get_mut(&table_id) {
            for seat in table.local_seats.values_mut() {
                if seat.player.as_ref().map_or(false, |p| &p.wallet_address == wallet_address) {
                    seat.sitting_out = true;
                }
            }
        }
    }

    /// 由座位牌局公钥反查钱包地址（socket→player 映射不可用时的权威来源）。
    ///
    /// 离桌路径上的资金动作必须以**座位**为锚：`players[socket_id]` 在玩家导航
    /// 离开 / 重连换 sid 后会落空（2026-10-09 实测 `leave_table: … None` 分支），
    /// 只靠它会把解锁整段跳过。
    pub async fn seat_wallet_by_pk(&self, table_id: u32, pk_hex: &GamePkHex) -> Option<WalletAddress> {
        let gs = self.state.read().await;
        gs.tables.get(&table_id).and_then(|t| t.players().get(pk_hex).cloned())
    }

    /// 承诺离桌时弃掉手里的活牌（服务端权威，见 `Table::fold_for_leave`）。
    ///
    /// 与 `mark_player_sitting_out` 配套：先弃牌、再标坐观，座位保留到本手结束
    /// 供边池计算，手尾清理负责移除与解锁。返回 true = 实际执行了弃牌。
    pub async fn fold_live_hand_for_leave(&self, table_id: u32, pk_hex: &GamePkHex) -> bool {
        let mut gs = self.state.write().await;
        match gs.tables.get_mut(&table_id) {
            Some(table) => table.fold_for_leave(pk_hex).is_some(),
            None => false,
        }
    }

    /// 离桌资金释放（#33 在 appchain/note 记账模式下的等价路径）。
    ///
    /// 买入时 `db.lock_chips(uid, amount)` 把买入额记成「在座持有」，`/api/auth`
    /// 的 `chipsAmount` = 余额（note 账 / vault）− `locked_chips`。离桌必须按
    /// **买入额**（`seat.buyin`）释放：按离桌瞬间的余 stack 释放会把输掉的那截
    /// 永久锁成幽灵额度（实测买入 1000 / 余 425 → 只解 425，575 再也还不回来）。
    ///
    /// 用户 id 解析顺序：socket → 在线玩家按钱包 → DB 按钱包地址反查；三者都
    /// 落空才放弃（并 warn），否则就是「座位移除了、钱没回来」。
    ///
    /// 收尾兜底：该钱包已不在任何座位上时把 `locked_chips` 清零——这是它唯一的
    /// 不变量（锁定额只覆盖在座筹码），残留一律视为漏解并修复。
    ///
    /// 返回 `(user_id, 释放额)`；None = 无法定位用户（调用方无需处理，已告警）。
    pub async fn release_leave_locks(
        &self,
        table_id: u32,
        wallet: &str,
        socket_id: Option<&str>,
        seat_buyin: i64,
        seat_stack: i64,
    ) -> Option<(String, i64)> {
        let want = if seat_buyin > 0 { seat_buyin } else { seat_stack };
        // 锁内只取身份，DB await 全部在锁外（state 是全局单锁，跨 await 持写/读
        // 锁会冻结全服 tick 与其他 socket handler）。
        let resolved = {
            let gs = self.state.read().await;
            let by_socket = socket_id
                .and_then(|sid| gs.players.get(sid))
                .filter(|p| p.wallet_address.0 == wallet)
                .map(|p| p.id.clone());
            let by_online = gs
                .players
                .values()
                .find(|p| p.wallet_address.0 == wallet)
                .map(|p| p.id.clone());
            by_socket.or(by_online)
        };
        let uid = match resolved {
            Some(id) => id,
            None => match self.db.find_user_by_address(wallet).await {
                Some(u) => u.id,
                None => {
                    tracing::warn!(
                        "[leave-release] table {table_id} wallet {wallet}: no user record — lock NOT released"
                    );
                    return None;
                }
            },
        };
        // 只释放本座位该还的那截，且不超过用户当前锁定总额（同钱包可能还坐在
        // 另一张桌上，超额释放会吃掉那张桌的持有）。
        //
        // 这里**故意**不用 `session_user`：那是会话读（缺行按已验签 JWT 补），
        // 这是资金账读——`locked_chips` 是服务端记的"已被座位占用的筹码"，
        // 为一笔释放动作凭空造一行会把它读成 0 之外还留下行，把不存在的
        // 持有当成事实。缺行 = 该钱包在本进程没有锁定额，release 走 0，
        // 下面的 unseated 清账分支照跑，仍是如实口径。
        let locked_now = self
            .db
            .find_user_by_id(&uid)
            .await
            .map(|u| u.locked_chips.max(0))
            .unwrap_or(0);
        let release = want.min(locked_now).max(0);
        let mut released = 0i64;
        if release > 0 {
            self.db.unlock_chips(&uid, release).await;
            released = release;
        }
        // 座位移除已由调用方完成：此刻起若该钱包不在任何座位，剩余锁定额即幽灵。
        let seated_elsewhere = {
            let gs = self.state.read().await;
            gs.tables.values().any(|t| t.find_player_by_wallet(wallet).is_some())
        };
        let mut cleared = 0i64;
        if !seated_elsewhere {
            cleared = self.db.clear_locked_chips(&uid).await;
        }
        tracing::info!(
            "[leave-release] table {table_id} user {uid}: released {released} chips (buyin={seat_buyin}, stack={seat_stack}){}",
            if cleared > 0 {
                format!(" + cleared {cleared} residual locked chips (unseated invariant)")
            } else {
                String::new()
            }
        );
        Some((uid, released + cleared))
    }

    pub async fn is_player_in_seat(&self, pk_hex: &GamePkHex) -> bool {
        let gs = self.state.read().await;
        gs.tables.values().any(|table| {
            table.seats().values().any(|seat| {
                seat.player.as_ref().map_or(false, |p| &p.pk_hex == pk_hex)
            })
        })
    }

    pub async fn find_player_by_pk(&self, table_id: u32, pk_hex: &GamePkHex) -> Option<Player> {
        let gs = self.state.read().await;
        let wallet_address = gs.tables.get(&table_id).and_then(|table| table.players().get(pk_hex).cloned());
        if let Some(wallet_addr) = wallet_address {
            gs.players.iter().find(|(_, p)| &p.wallet_address == &wallet_addr).map(|(_, p)| p.clone())
        } else {
            None
        }
    }

    pub async fn get_client_table(&self, table_id: u32) -> Option<ClientTable> {
        let gs = self.state.read().await;
        gs.tables.get(&table_id).map(|t| t.to_client())
    }

    pub async fn add_player_to_table(&self, table_id: u32, player: Player, pk_hex: &GamePkHex) -> Result<usize, String> {
        let mut gs = self.state.write().await;
        gs.players.insert(player.socket_id.clone(), player.clone());
        if let Some(table) = gs.tables.get_mut(&table_id) {
            let _ = table.add_player(pk_hex.clone(), player.wallet_address.clone());
            Ok(table.active_players().len())
        } else {
            Err("Table not found".to_string())
        }
    }

    /// 入座提交（牌桌层 `Table::join_player_and_shuffle` 的状态层包装）。
    ///
    /// 并发约束：**并发入口（WS `SIT_DOWN_V2`、dev bot 注入）的调用方必须先取该桌的
    /// [`SocketState::table_join_lock`] 守卫**，并让守卫覆盖「读牌组 → 出 join 轮 →
    /// 本调用」整段——本函数不自己取锁（tokio Mutex 不可重入，调用方已持锁时再取即
    /// 死锁）。两个 join 并发读同一 `deck_encrypted` 出轮时，后提交者会被判
    /// `InvalidRemaskProof`。顺序驱动的测试路径（starknet::e2e_tests 逐个 join）
    /// 没有并发，不需要取锁。
    pub async fn join_player_and_shuffle(
        &self,
        table_id: u32,
        player: Player,
        player_pk: EcPoint,
        pk_proof_json: PkProofJson,
        round_json: Option<MaskAndShuffleRoundJson>,
        seat_id: u32,
        amount: u64,
    ) -> Result<(bool, JoinResult), JoinError> {
        let pk_proof_bytes = pk_proof_json.to_proof()
            .map(|p| crate::relayer::proof_bytes::serialize_pk_ownership_proof(&p))
            .unwrap_or_default();
        // 权威覆写用的证明字节副本（下方预写会 move 原值；入座成功后
        // 在写锁内覆写 join 缓冲为实际在座 pk，见 JoinedAndShuffled/
        // JoinedWaiting 分支）。
        let pk_proof_bytes_auth = pk_proof_bytes.clone();
        let socket_id = player.socket_id.clone();
        let pk_hex = GamePkHex::new(ecpoint_to_hex(&player_pk));
        let player_wallet_address = player.wallet_address.clone();

        let player_name = player.name.clone();
        let player_id = player.id.clone();
        let player_bankroll = player.bankroll;

                // #20 Phase 2：缓冲 join 证明（下一手 HandStart 消费）。
                // 会话交易公钥经 SIT_DOWN_V2 接受点核验后随 join 缓冲
                // 传递（见 socket/handlers.rs）；本路径（重连/机器人等
                // 次级 join）不携带——None = 未登记。
                crate::starknet::prove_log::record_join(
                    table_id,
                    &player_wallet_address,
                    pk_hex.clone().0.as_str(),
                    pk_proof_bytes,
                    None,
                );


        let result = {
            let mut gs = self.state.write().await;
            if let Some(table) = gs.tables.get_mut(&table_id) {
                table.join_player_and_shuffle(player, player_pk, pk_proof_json, round_json, seat_id, amount)
            } else {
                Err(JoinError::Crypto("Table not found".to_string()))
            }
        };

        match &result {
            Ok(JoinResult::JoinedAndShuffled) => {
                let mut gs = self.state.write().await;
                // 权威覆写（2026-09-20 竞态终局修复）：入座已在同一写锁内
                // 落定，此刻把 join 缓冲覆写为「实际在座 pk + 证明」。上方
                // 预写发生在入座之前，重注入并发任务（后续 SeatAlready-
                // Occupied / PlayerAlreadyInGame 失败退出）会留下与座位不
                // 一致的预写 → 计划↔座位/揭示分叉（VM "reveal from
                // unknown pk" 风暴 + 失配踢座活锁）。座位与缓冲同锁落定
                // 后，record_hand_start 读到的恒为对齐值。
                crate::starknet::prove_log::record_join(
                    table_id,
                    &player_wallet_address,
                    pk_hex.0.as_str(),
                    pk_proof_bytes_auth.clone(),
                    None,
                );
                let already_exists = gs.players.values().any(|p| p.wallet_address == player_wallet_address);
                if !already_exists {
                    gs.players.insert(socket_id.clone(), Player {
                        socket_id: socket_id.clone(),
                        id: player_id,
                        name: player_name,
                        bankroll: player_bankroll,
                        wallet_address: player_wallet_address.clone(),
                    });
                }

                if let Some(table) = gs.tables.get_mut(&table_id) {
                    if table.is_pending_shuffle_player_empty() && table.complete_shuffle_player_count() >= MIN_START_NUM as usize  {
                        table.shuffle_state.phase = crate::pokergame::game_state::ShufflePhase::None;
                        tracing::info!("[SHUFFLE] Player {} joined and shuffled, all players shuffled {:?}", pk_hex,table.shuffle_state.completed_players);
                        return Ok((true, JoinResult::JoinedAndShuffled));
                    } else {
                        tracing::info!("[SHUFFLE] Player {} joined and shuffled, but not enough players to start,shuffle cnt {}", pk_hex, table.complete_shuffle_player_count());
                        table.advance_turn_pointer_only();
                    }
                }
                Ok((false, JoinResult::JoinedAndShuffled))
            }
            Ok(JoinResult::JoinedWaiting) => {
                let mut gs = self.state.write().await;
                // 权威覆写（2026-09-20 竞态终局修复）：入座已在同一写锁内
                // 落定，此刻把 join 缓冲覆写为「实际在座 pk + 证明」。上方
                // 预写发生在入座之前，重注入并发任务（后续 SeatAlready-
                // Occupied / PlayerAlreadyInGame 失败退出）会留下与座位不
                // 一致的预写 → 计划↔座位/揭示分叉（VM "reveal from
                // unknown pk" 风暴 + 失配踢座活锁）。座位与缓冲同锁落定
                // 后，record_hand_start 读到的恒为对齐值。
                crate::starknet::prove_log::record_join(
                    table_id,
                    &player_wallet_address,
                    pk_hex.0.as_str(),
                    pk_proof_bytes_auth.clone(),
                    None,
                );
                let already_exists = gs.players.values().any(|p| p.wallet_address.0 == player_wallet_address.0);
                if !already_exists {
                    gs.players.insert(socket_id.clone(), Player {
                        socket_id: socket_id.clone(),
                        id: player_id,
                        name: player_name,
                        bankroll: player_bankroll,
                        wallet_address: player_wallet_address,
                    });
                }
                Ok((false, JoinResult::JoinedWaiting))
            }
            Err(e) => Err(e.clone()),
        }
    }

    /// 返回 Ok(true) 表示洗牌完成且 reveal phase 已启动（需外部 broadcast reveal）。
    pub async fn submit_verified_shuffle_for_pk(
        &self,
        table_id: u32,
        pk_hex: &GamePkHex,
        _player: Player,
        output_cards: Vec<ElGamalCiphertextJson>,
        shuffle_proof: Option<ShuffleProofJson>,
        join_round: Option<MaskAndShuffleRoundJson>,
    ) -> Result<bool, String> {
        let mut gs = self.state.write().await;
        if let Some(table) = gs.tables.get_mut(&table_id) {
                    let verified = match &join_round {
                        // join 语义：waiting 入座玩家补自身层（remask+shuffle）
                        Some(round) => table.submit_join_shuffle(pk_hex, round.clone()),
                        None => match shuffle_proof {
                            Some(proof) => {
                                table.submit_verified_shuffle(pk_hex, output_cards.clone(), proof)
                            }
                            None => Err("missing shuffle_proof (plain path)".to_string()),
                        },
                    };
                    match verified {
                        Ok(()) => {
                            // 方案A：洗牌不再转发 mirror（deck 由游戏层验证后
                            // 在 advance_shuffle 终局点整体注入）。
                            if table.is_all_players_shuffled()
                                && table.complete_shuffle_player_count() >= MIN_START_NUM as usize
                            {
                                // 所有玩家完成洗牌 → advance_shuffle 推进流程
                                // (on_shuffle_complete + on_before_preflop_shuffle_complete + transition_to(PreFlop) + start_preflop_reveal_phase)
                                table.advance_shuffle();
                                // advance_shuffle 内部可能启动 reveal phase，
                                // 外部调用方需据此 broadcast reveal notice
                                Ok(table.reveal_token_state.is_active())
                            } else {
                                table.advance_turn_pointer_only();
                                Ok(false)
                            }
                        }
                        Err(e) => Err(e),
                    }
                } else {
            Err("Table not found".to_string())
        }
    }

    pub async fn mark_reveal_complete_for_pk(&self, table_id: u32, pk_hex: &GamePkHex) -> Result<bool, String> {
        let mut gs = self.state.write().await;
        if let Some(table) = gs.tables.get_mut(&table_id) {
            Ok(table.mark_player_reveal_complete(pk_hex))
        } else {
            Err("Table not found".to_string())
        }
    }

    pub async fn submit_reveal_tokens_for_pk(
        &self,
        table_id: u32,
        pk_hex: &GamePkHex,
        tokens: Vec<poker_protocol::z_poker::protocol::RevealToken>,
    ) -> Result<(), String> {
        let mut gs = self.state.write().await;
        if let Some(table) = gs.tables.get_mut(&table_id) {
            // reveal 喂食在 Table::submit_player_reveal_tokens 内统一完成。
            table.submit_player_reveal_tokens(pk_hex, tokens.clone())
        } else {
            Err("Table not found".to_string())
        }
    }

    pub async fn get_reveal_phase_for_table(&self, table_id: u32) -> Option<crate::pokergame::game_state::RevealPhase> {
        let gs = self.state.read().await;
        gs.tables.get(&table_id).map(|t| t.reveal_token_state.phase)
    }
}

pub(crate) fn hide_opponent_cards(base: &ClientTable, wallet_address: &WalletAddress) -> ClientTable {
    let mut copy = base.clone();
    let hidden_card = Card { suit: "hidden".to_string(), rank: "hidden".to_string() };
    let hidden_hand = vec![hidden_card.clone(), hidden_card];

    let cards_dealt = !matches!(
        copy.round_state,
        RoundState::Waiting
    );

    for seat in copy.seats.values_mut() {
        let is_opponent = seat.player.as_ref().map_or(true, |p| &p.wallet_address != wallet_address);
        // 摊牌时所有未弃牌玩家都应亮牌；非摊牌时仅赢家亮牌
        let should_show = if copy.went_to_showdown {
            !seat.folded
        } else {
            seat.last_action.as_deref() == Some(actions::WINNER)
        };

        if is_opponent && !should_show {
            if seat.hand.len() > 0 {
                seat.hand = hidden_hand.clone();
            } else if cards_dealt && !seat.folded && !seat.sitting_out && seat.player.is_some() {
                seat.hand = hidden_hand.clone();
            }
        }
    }
    copy
}

/// 动作通道发送带超时。通道容量 100（见 `start_game_loop`），game loop
/// 卡死时 `send().await` 会永久悬挂，socket handler / HTTP 请求全部冻结
/// ——这是"无超时等待一个可能永不消费的通道"的死锁形态。超时或通道
/// 关闭视为 game loop 无响应，调用方向客户端返回可读错误。
pub(crate) async fn send_action_with_timeout(
    sender: &tokio::sync::mpsc::Sender<ActionRequest>,
    req: ActionRequest,
) -> Result<(), &'static str> {
    const ACTION_SEND_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(5);
    match tokio::time::timeout(ACTION_SEND_TIMEOUT, sender.send(req)).await {
        Ok(Ok(())) => Ok(()),
        Ok(Err(_)) => Err("game loop not running"),
        Err(_) => Err("game loop not responding (send timeout)"),
    }
}

/// #16：带（可选）动作签名的简单动作发送。
/// 动作进游戏循环通道的唯一入口（FOLD/CHECK/CALL/RAISE 共用）。
/// `amount` 只有 raise 用得到，其余传 None；三条丢弃路径各自留痕并回 `error`，
/// 调用方不再自己复制这套 if-let（RAISE 原先就是复制版，且连 WARN 都没有）。
pub(crate) async fn send_simple_action_signed(
    socket: &SocketRef,
    state: &Arc<SocketState>,
    table_id: u32,
    action: &str,
    amount: Option<u64>,
    seq: Option<u64>,
    sig: Option<ActionSigPayload>,
) {
    let socket_id = socket.id.to_string();
    let pk_hex = {
        let gs = state.state.read().await;
        gs.players.get(&socket_id)
            .and_then(|p| gs.tables.get(&table_id).and_then(|t| t.get_pk_hex_by_wallet_address(&p.wallet_address.0)))
    };
    // 三条丢弃路径必须全部留痕：原来 `if let (Some, Some)` 没有 else 分支，
    // pk 查不到 / 游戏循环通道为 None 时动作被静默吞掉——服务端与客户端
    // 双方都查不到任何痕迹（2026-10-09 实机走查：浏览器点 Check，客户端
    // `[action-sig] signed action=check seq=111` 已产出，服务端 0 条记录）。
    let sender = state.get_action_sender(table_id).await;
    match (pk_hex, sender) {
        (Some(pk), Some(sender)) => {
            let req = build_action_request(pk, action, amount, seq, sig);
            if let Err(reason) = send_action_with_timeout(&sender, req).await {
                tracing::warn!("[ACTION] {action} dropped: game loop {reason} (table {table_id})");
                let _ = socket.emit("error", &serde_json::json!({
                    "code": "GAME_LOOP_UNRESPONSIVE",
                    "msg": "桌面无响应，请稍后重试",
                    "detail": reason,
                    "action": action,
                    "table_id": table_id
                }));
            }
            return;
        }
        (None, _) => {
            tracing::warn!(
                "[ACTION] {action} dropped: no seat for socket {socket_id} (table {table_id})"
            );
            let _ = socket.emit("error", &serde_json::json!({
                "code": "NOT_SEATED",
                "msg": "该桌面上没有你的座位，动作未提交",
                "action": action,
                "table_id": table_id
            }));
            return;
        }
        (Some(_), None) => {
            tracing::warn!("[ACTION] {action} dropped: no game-loop channel (table {table_id})");
            let _ = socket.emit("error", &serde_json::json!({
                "code": "GAME_LOOP_NOT_RUNNING",
                "msg": "牌桌未在运行（换局间隙），动作未提交，请稍后重试",
                "action": action,
                "table_id": table_id
            }));
            return;
        }
    };
}

/// 动作请求构造（从 `send_simple_action_signed` 抽出来，好让 RAISE 的
/// amount/seq/sig 映射有单测可钉——socket 层本身没法在单测里造 SocketRef）。
fn build_action_request(
    pk_hex: GamePkHex,
    action: &str,
    amount: Option<u64>,
    seq: Option<u64>,
    sig: Option<ActionSigPayload>,
) -> ActionRequest {
    ActionRequest {
        pk_hex,
        action: action.to_string(),
        amount,
        seq,
        sig: sig.map(|s| crate::pokergame::actions::ActionSig { r_hex: s.r_hex, s_hex: s.s_hex }),
    }
}

#[cfg(test)]
/// 状态层下发面（socket 视图）钉板：入座串行锁 + 大厅/牌桌快照同源 +
/// TABLE_JOINED 载荷形状。
mod socket_surface_tests {
    use super::*;
    use crate::config::Config;
    use crate::models::Database;

    fn fresh_state() -> Arc<SocketState> {
        // Rust 2024 下 set_var 是 unsafe；测试进程独占环境（同 starknet::e2e_tests）。
        unsafe { std::env::set_var("JWT_SECRET", "test-secret") };
        Arc::new(SocketState::new(Database::new(), HashMap::new(), Config::from_env()))
    }

    #[test]
    fn action_request_keeps_raise_amount_and_drops_it_for_the_rest() {
        // 四个动作共用一条出口后，唯一的差别就是 amount：raise 必须带上，
        // fold/check/call 必须为 None（服务端按 amount 判非法加注）。
        let pk = GamePkHex("00".repeat(32));
        let sig = Some(ActionSigPayload { r_hex: "0x1".into(), s_hex: "0x2".into() });
        let r = build_action_request(pk.clone(), "raise", Some(250), Some(7), sig.clone());
        assert_eq!(r.amount, Some(250));
        assert_eq!(r.seq, Some(7));
        assert_eq!(r.action, "raise");
        assert_eq!(r.sig.as_ref().map(|s| (s.r_hex.as_str(), s.s_hex.as_str())), Some(("0x1", "0x2")));
        for a in ["fold", "check", "call"] {
            let q = build_action_request(pk.clone(), a, None, Some(8), None);
            assert_eq!(q.amount, None, "{a} must not carry an amount");
            assert!(q.sig.is_none(), "{a} without a client sig stays unsigned");
        }
    }

    /// 逐桌入座锁：同表复用同一把、异表互相独立；持锁期间第二个 join 必须
    /// 排队——这是 InvalidRemaskProof 竞态（两个 join 读同一 `deck_encrypted`
    /// 各出一轮 remask）的闸门。
    #[tokio::test]
    async fn table_join_lock_is_per_table_and_exclusive() {
        let state = fresh_state();
        let a = state.table_join_lock(1).await;
        let again = state.table_join_lock(1).await;
        assert!(Arc::ptr_eq(&a, &again), "同表拿到同一把锁");
        let other = state.table_join_lock(2).await;
        assert!(!Arc::ptr_eq(&a, &other), "逐桌独立加锁，桌间不互阻");

        let guard = a.lock().await;
        assert!(a.try_lock().is_err(), "持锁期间后续 join 排队");
        assert!(other.try_lock().is_ok(), "别的桌不受影响");
        drop(guard);
        assert!(a.try_lock().is_ok(), "释放后可再次入座");
    }

    /// 大厅（RECEIVE_LOBBY_INFO）与牌桌快照（GET /api/tables/:id、
    /// TABLE_UPDATED）的盲注/买入/人数两头同源，且不随 `set_blinds` 把
    /// meta 盲注字段改写成座位号而漂移。
    #[tokio::test]
    async fn lobby_and_table_snapshot_agree() {
        use crate::pokergame::table::Table;
        let state = fresh_state();
        {
            let mut gs = state.state.write().await;
            gs.tables.insert(
                1,
                Table::new(1, "Table 1".to_string(), 10000, 9, String::new()),
            );
        }
        let check = |lobby: Vec<TableSummary>, view: ClientTable| {
            let t = &lobby[0];
            assert_eq!((t.small_blind, t.big_blind), (50, 100), "盲注金额口径");
            assert_eq!(view.small_blind, Some(50));
            assert_eq!(view.big_blind, Some(100));
            assert_eq!(t.max_players, view.max_players);
            assert_eq!(t.min_buy_in, view.min_buy_in);
            assert_eq!(t.max_buy_in, view.max_buy_in);
        };
        check(state.get_current_tables().await, state.get_client_table(1).await.unwrap());

        // 模拟 set_blinds 之后（phases.rs 把 meta 盲注写成交盲座位号）：
        // 两头仍必须报 50/100——这正是旧 to_client 报 smallBlind:1 的那类漂移。
        {
            let mut gs = state.state.write().await;
            let table = gs.tables.get_mut(&1).unwrap();
            table.set_small_blind(Some(1));
            table.set_big_blind(Some(2));
        }
        check(state.get_current_tables().await, state.get_client_table(1).await.unwrap());

        // 线格式：新 UI 数座位点要 maxPlayers，买入引导要 min/maxBuyIn。
        let json = serde_json::to_value(LobbyInfo {
            tables: state.get_current_tables().await,
            players: Vec::new(),
            socket_id: "sid".to_string(),
        })
        .unwrap();
        assert_eq!(json["tables"][0]["maxPlayers"], serde_json::json!(9));
        assert_eq!(json["tables"][0]["smallBlind"], serde_json::json!(50));
        assert_eq!(json["tables"][0]["bigBlind"], serde_json::json!(100));
        assert_eq!(json["tables"][0]["minBuyIn"], serde_json::json!(1000));
        assert_eq!(json["tables"][0]["maxBuyIn"], serde_json::json!(10000));
    }

    /// TABLE_JOINED 载荷 = 客户端 `TableJoinedPayload { table, message, from }`
    /// （client/src/context/game/gameInternal.ts:81、常量名 client/src/pokergame/
    /// actions.ts:10），与 TABLE_UPDATED 共用同一 struct（camelCase）。
    #[test]
    fn table_joined_payload_shape_matches_client() {
        use crate::pokergame::table::Table;
        assert_eq!(actions::TABLE_JOINED, "TABLE_JOINED");
        let table = Table::new(1, "Table 1".to_string(), 10000, 9, String::new());
        let payload = TableUpdatePayload {
            table: table.to_client(),
            message: Some("bot-2 joined the table.".to_string()),
            from: None,
            readable_cards: None,
            deck_plaintext: None,
            action_event: None,
            table_event: None,
        };
        let v = serde_json::to_value(&payload).unwrap();
        for key in ["table", "message", "from"] {
            assert!(v.get(key).is_some(), "客户端读 {key}");
        }
        assert!(v.get("readableCards").is_none() && v.get("deckPlaintext").is_none(),
            "私人快照缺省不上线（skip_serializing_if）");
        assert!(v.get("actionEvent").is_none(), "行动事件缺省不上线");
        assert!(v.get("tableEvent").is_none(), "桌况事件缺省不上线");
        assert!(v["table"].get("winEvents").is_some(),
            "winEvents 是表快照的常规字段（缺省也上线，客户端按数组读）");
        assert_eq!(v["table"]["maxPlayers"], serde_json::json!(9));

        // 结构化行动事件的线上契约（客户端 actionEventLine 就吃这几个字段）：
        // 有值时以 camelCase `actionEvent` 出现，且带渲染所需的原料。
        let with_event = TableUpdatePayload {
            action_event: Some(serde_json::json!({
                "seat": 5,
                "seq": 12,
                "action": "call",
                "amount": 100,
                "auto": false,
                "playerName": "bot-5",
            })),
            // 桌况事件由 `table_event()` 统一构造，形状在这里钉住：
            // kind 是闭合枚举（joined/left/sitting_out），playerName 可以为
            // null（围观者进桌没有座位名）。
            table_event: Some(table_event("joined", Some("bot-9".to_string()))),
            ..payload
        };
        let wire = serde_json::to_value(&with_event).unwrap();
        let e = wire["actionEvent"].clone();
        for key in ["seat", "seq", "action", "amount", "auto", "playerName"] {
            assert!(e.get(key).is_some(), "actionEvent.{key} 是客户端渲染原料，必须在");
        }
        assert_eq!(e["action"], serde_json::json!("call"));
        assert_eq!(e["playerName"], serde_json::json!("bot-5"));
        assert_eq!(wire["tableEvent"]["kind"], serde_json::json!("joined"));
        assert_eq!(wire["tableEvent"]["playerName"], serde_json::json!("bot-9"));

        // 无名加入者（进桌未买入）：playerName 上线为 null，客户端据此选
        // 「有人加入了牌桌」这条文案，而不是拼出一个没有主语的句子。
        let nameless = serde_json::to_value(table_event("left", None)).unwrap();
        assert_eq!(nameless["kind"], serde_json::json!("left"));
        assert_eq!(nameless["playerName"], serde_json::Value::Null);
    }
}

#[cfg(test)]
/// 离桌解锁（#33 在 note 记账模式下的等价路径）钉板：2026-10-09 验收缺陷
/// (a)/(b) 的两个失败模式——
/// 1. 身份只从 `players[socket_id]` 取，玩家导航离开后是 None → 一次都不解锁；
/// 2. 解锁额按离桌瞬间的余 stack 算 → 买入与余额之差永久压在 `locked_chips`
///    里（幽灵锁定，`/api/auth` 的 chipsAmount 永远回不来）。
mod leave_release_tests {
    use super::*;
    use crate::config::Config;
    use crate::models::{Database, User};
    use crate::pokergame::player::GamePlayer;

    const WALLET_CHECKSUM: &str = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
    const WALLET_LOWER: &str = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";

    fn fresh() -> Arc<SocketState> {
        // Rust 2024 下 set_var 是 unsafe；测试进程独占环境（同 socket_surface_tests）。
        unsafe { std::env::set_var("JWT_SECRET", "test-secret") };
        Arc::new(SocketState::new(Database::new(), HashMap::new(), Config::from_env()))
    }

    /// 建一张带一个座位的桌：`buyin` = 该座位的买入锁，`stack` = 此刻余码。
    async fn seeded_table(state: &Arc<SocketState>, table_id: u32, seat_id: u32, buyin: u64, stack: u64) -> GamePkHex {
        let mut table = Table::new(table_id, "leave".to_string(), 10_000, 9, String::new());
        let pk = GamePkHex::new(format!("pk-{table_id}-{seat_id}"));
        table.sit_player(
            GamePlayer {
                name: format!("p{seat_id}"),
                bankroll: stack as i64,
                pk_hex: pk.clone(),
                readable_hands: vec![],
                wallet_address: WalletAddress::new(WALLET_LOWER),
            },
            seat_id,
            buyin,
            false,
        );
        if let Some(seat) = table.local_seats.get_mut(&seat_id) {
            seat.stack = stack;
        }
        state.state.write().await.tables.insert(table_id, table);
        pk
    }

    /// 离桌流程里的"移除座位"那一步（解锁必须排在它之后，否则
    /// seated-elsewhere 判定会把本座算进去）。
    async fn drop_seat(state: &Arc<SocketState>, table_id: u32, pk: &GamePkHex) {
        state
            .state
            .write()
            .await
            .tables
            .get_mut(&table_id)
            .unwrap_or_else(|| panic!("table {table_id} missing"))
            .leave_talbe_and_clear_shuffle(pk);
    }

    async fn seed_user(state: &Arc<SocketState>, locked: i64) {
        state
            .db
            .save_user(&User {
                id: format!("wallet:{WALLET_CHECKSUM}"),
                name: "hero".to_string(),
                address: WALLET_CHECKSUM.to_string(),
                created: String::new(),
                locked_chips: 0,
            })
            .await
            .expect("用户入库");
        if locked > 0 {
            state.db.lock_chips(&format!("wallet:{WALLET_CHECKSUM}"), locked).await;
        }
    }

    async fn locked_of(state: &Arc<SocketState>) -> i64 {
        state
            .db
            .find_user_by_address(WALLET_LOWER)
            .await
            .expect("小写钱包也查得到（大小写不敏感）")
            .locked_chips
    }

    /// (a) 的实锤复现：socket 已不在会话表（`players[socket_id]` = None）时，
    /// 买入锁必须照样释放，且释放额 = 买入 1000（不是余码 425）。
    #[tokio::test]
    async fn releases_full_buy_in_without_the_socket_session() {
        let state = fresh();
        seed_user(&state, 1_000).await;
        let pk = seeded_table(&state, 1, 1, 1_000, 425).await;
        drop_seat(&state, 1, &pk).await;

        let released = state
            .release_leave_locks(1, WALLET_LOWER, Some("stale-socket-id"), 1_000, 425)
            .await
            .expect("按座位钱包解析到了用户");
        assert_eq!(released.1, 1_000, "释放整笔买入锁");
        assert_eq!(locked_of(&state).await, 0, "不再持有任何锁定额");
    }

    /// 旧口径（按余 stack 解）会把买入与余额之差永久锁住；新口径一次解干净。
    #[tokio::test]
    async fn never_leaves_the_buy_in_minus_stack_phantom() {
        let state = fresh();
        seed_user(&state, 1_000).await;
        let pk = seeded_table(&state, 2, 3, 1_000, 100).await;
        drop_seat(&state, 2, &pk).await;
        state.release_leave_locks(2, WALLET_LOWER, None, 1_000, 100).await.expect("释放");
        assert_eq!(locked_of(&state).await, 0, "900 那截不能留在锁里");
    }

    /// (b) 的账实修复：历史漏解留下的残留锁定（两笔买入 2000，其中一桌从未
    /// 解锁）。玩家离开最后一张桌后必须归零——不在座就不该有任何锁定。
    #[tokio::test]
    async fn sweeps_phantom_locks_once_the_player_is_unseated() {
        let state = fresh();
        seed_user(&state, 2_000).await;
        let pk = seeded_table(&state, 4, 1, 1_000, 900).await;
        drop_seat(&state, 4, &pk).await;
        let released = state
            .release_leave_locks(4, WALLET_LOWER, None, 1_000, 900)
            .await
            .expect("释放");
        assert_eq!(released.1, 2_000, "本座 1000 + 幽灵 1000 全部归还");
        assert_eq!(locked_of(&state).await, 0);
    }

    /// 同钱包还坐在别的桌：只放本桌这一截，别桌的持有必须留着。
    #[tokio::test]
    async fn releases_only_this_seat_when_still_seated_elsewhere() {
        let state = fresh();
        seed_user(&state, 1_300).await;
        let leaving = seeded_table(&state, 5, 1, 1_000, 425).await;
        // 另一张桌的座位（买入 300）继续持锁。
        seeded_table(&state, 6, 1, 300, 300).await;
        drop_seat(&state, 5, &leaving).await;
        state.release_leave_locks(5, WALLET_LOWER, None, 1_000, 425).await.expect("释放");
        assert_eq!(locked_of(&state).await, 300, "另一桌的 300 仍在锁内");
    }

    /// 被打空（stack 0）的座位同样释放整笔买入锁。
    #[tokio::test]
    async fn felted_seat_releases_full_buy_in() {
        let state = fresh();
        seed_user(&state, 800).await;
        let pk = seeded_table(&state, 7, 2, 800, 0).await;
        drop_seat(&state, 7, &pk).await;
        state.release_leave_locks(7, WALLET_LOWER, None, 800, 0).await.expect("释放");
        assert_eq!(locked_of(&state).await, 0, "破产离桌同样解锁");
    }

    /// 历史座位没有 buyin 记账 → 兜底按余码释放，且不误伤别的桌的持有
    /// （而不是静默跳过）。
    #[tokio::test]
    async fn zero_buyin_falls_back_to_stack_and_keeps_other_seat_holding() {
        let state = fresh();
        seed_user(&state, 500).await;
        let pk = seeded_table(&state, 8, 1, 0, 300).await;
        seeded_table(&state, 9, 1, 200, 200).await;
        drop_seat(&state, 8, &pk).await;
        state.release_leave_locks(8, WALLET_LOWER, None, 0, 300).await.expect("兜底释放");
        assert_eq!(locked_of(&state).await, 200, "只兜底解 300，另一桌的 200 仍在锁内");
    }

    /// 钱包对不上任何用户记录 → 明确报失败，不假装已解锁。
    #[tokio::test]
    async fn unknown_wallet_reports_failure_instead_of_silently_skipping() {
        let state = fresh();
        seed_user(&state, 1_000).await;
        let released = state.release_leave_locks(10, "0xdeadbeef", None, 1_000, 100).await;
        assert!(released.is_none(), "查不到用户必须报出来");
        assert_eq!(locked_of(&state).await, 1_000, "别人的锁定额不受影响");
    }
}
