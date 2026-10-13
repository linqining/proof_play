/**
 * 服务端枚举 → locale 标签。
 *
 * 牌桌的街段名、动作名、摊牌牌型是服务端下发的**英文枚举**（`PreFlop` /
 * `raise` / `Two Pair`），凭证与座位卡直接把它们渲染出来，于是中文/德文界面
 * 的审计流水里夹着一排英文技术串（2026-10-09 实机走查）。
 *
 * 纪律：认不出来的值**原样回显**——宁可露出服务端真实枚举，也不要映射到
 * 一个看起来对但可能错的说法；同时原样回显让 QA 一眼看出"这个值没登记"。
 */

type T = (key: string) => string;

const STREET_KEYS: Record<string, string> = {
  preflop: 'game_rail_preflop',
  pre_flop: 'game_rail_preflop',
  preflopbetting: 'game_street_preflop',
  flop: 'game_rail_flop',
  turn: 'game_rail_turn',
  river: 'game_rail_river',
  showdown: 'game_rail_showdown',
};

const ACTION_KEYS: Record<string, string> = {
  fold: 'game_ui_fold',
  check: 'game_ui_check',
  call: 'game_ui_call',
  bet: 'game_ui_bet',
  raise: 'game_act_raise',
  allin: 'game_ui_all-in',
  'all-in': 'game_ui_all-in',
  post: 'game_act_post',
  win: 'game_act_win',
};

const RANK_KEYS: Record<string, string> = {
  'high card': 'game_handrank_high-card',
  'one pair': 'game_handrank_one-pair',
  'a pair': 'game_handrank_one-pair',
  'two pair': 'game_handrank_two-pair',
  'three of a kind': 'game_handrank_three-of-a-kind',
  trips: 'game_handrank_three-of-a-kind',
  straight: 'game_handrank_straight',
  flush: 'game_handrank_flush',
  'full house': 'game_handrank_full-house',
  boat: 'game_handrank_full-house',
  'four of a kind': 'game_handrank_four-of-a-kind',
  quads: 'game_handrank_four-of-a-kind',
  'straight flush': 'game_handrank_straight-flush',
  'royal flush': 'game_handrank_royal-flush',
};

const lookup = (raw: string | null | undefined, table: Record<string, string>, t: T) => {
  const key = raw?.trim();
  if (!key) return '';
  const mapped = table[key.toLowerCase()];
  return mapped ? t(mapped) : key;
};

export const streetLabel = (raw: string | null | undefined, t: T): string =>
  lookup(raw, STREET_KEYS, t);

export const actionLabel = (raw: string | null | undefined, t: T): string =>
  lookup(raw, ACTION_KEYS, t);

export const showdownRankLabel = (raw: string | null | undefined, t: T): string =>
  lookup(raw, RANK_KEYS, t);

const SETTLEMENT_KEYS: Record<string, string> = {
  settled: 'settlement_settled-stamp',
  pending: 'settlement_pending-stamp',
  failed: 'settlement_failed-stamp',
  refused: 'settlement_refused-stamp',
};

/**
 * 结算状态 → 文案。以前直接把服务端枚举印在界面上，得到的是
 * "Settlement settled" 这种「标签 + 原词」的重复英文（2026-10-10 实机 DOM 里看到）。
 * 未知枚举**原样返回**，让新状态在 QA 眼里显形而不是被翻译掩盖。
 */
export const settlementStatusLabel = (
  raw: string | null | undefined,
  t: (key: string) => string,
): string => {
  if (!raw) return t('game_rc_no-settlement');
  const key = SETTLEMENT_KEYS[raw];
  return key ? t(key) : raw;
};

/** 服务端 `actionEvent`（TABLE_UPDATED 携带的最新一条 action_log）。 */
export interface ActionEventLike {
  action: string;
  amount?: number;
  auto?: boolean;
  playerName?: string | null;
}

/**
 * 行动文案由**结构化事件**在客户端渲染，而不是显示服务端英文散文。
 * 以前中文界面上常年是 "bot-5 calls 50 chips"——服务端只发 `message: String`，
 * 客户端没有可本地化的原料（2026-10-10 走查）。现在原料有了（seat/seq/action/
 * amount/auto/playerName），这里只负责把它拼成本地化一行；未知动作枚举由
 * `actionLabel` 原样透出，数字用与回执同一套千分位口径。
 */
export const actionEventLine = (
  e: ActionEventLike,
  t: (key: string) => string,
): string => {
  const who = (e.playerName || '').trim();
  const act = actionLabel(e.action, t);
  const amt =
    e.amount && e.amount > 0
      ? ` ${e.amount.toLocaleString('en-US')} ${t('game_shell_chips-unit')}`
      : '';
  const auto = e.auto ? ` · ${t('game_rc_auto')}` : '';
  return `${who} ${act}${amt}${auto}`.replace(/\s{2,}/g, ' ').trim();
};

/**
 * 结构化桌况事件（服务端 `crate::socket::table_event`）：
 * `{ kind: 'joined' | 'left' | 'sitting_out', playerName?: string | null }`。
 */
export interface TableEventLike {
  kind: string;
  playerName?: string | null;
}

const TABLE_EVENT_KEYS: Record<string, { named: string; anon: string }> = {
  joined: { named: 'game_evt_joined', anon: 'game_evt_joined-anon' },
  left: { named: 'game_evt_left', anon: 'game_evt_left-anon' },
  sitting_out: { named: 'game_evt_sitting-out', anon: 'game_evt_sitting-out-anon' },
};

/**
 * 桌况文案（谁进桌/离桌/暂离）本地化渲染。
 *
 * 服务端这一类广播以前只发英文散文，其中加入桌的那条连主语都没有
 * （`message: "player joined"`）。`getLocalizedString` 不支持插值，所以短语
 * 本身收进 locale、人名由这里拼在前面；**没有人名时换一条无主语措辞**，
 * 免得生成 " joined the table" 这种半截句子。未登记的 kind 原样透出，
 * 让新事件类型在 QA 眼里显形（与 actionLabel 同一纪律）。
 */
export const tableEventLine = (
  e: TableEventLike,
  t: (key: string) => string,
): string => {
  const who = (e.playerName || '').trim();
  const entry = TABLE_EVENT_KEYS[e.kind];
  if (!entry) return who ? `${who} \u00b7 ${e.kind}` : e.kind;
  if (!who) return t(entry.anon);
  return `${who} ${t(entry.named)}`;
};

/** 服务端 `winEvents`（Table::record_win_display，与 winMessages 同源同序）。 */
export interface WinEventLike {
  seat?: number;
  playerName?: string;
  amount?: number;
  handRank?: string | null;
  showdown?: boolean;
}

/**
 * 赢池文案本地化渲染。金额单位与口径保持和服务端散文一致（**净额 + chips**），
 * 牌型名是服务端英文枚举，经 `showdownRankLabel` 映射到 game_handrank_*。
 * 不经摊牌获胜（其余人全弃）不声称牌型 —— 那一手没有可比的面，写一个牌型
 * 就是把不存在的事实印进界面。
 */
export const winEventLine = (
  e: WinEventLike,
  t: (key: string) => string,
): string => {
  const who = (e.playerName || '').trim() || t('game_evt_someone');
  const amount = (e.amount ?? 0).toLocaleString('en-US');
  const chips = t('game_shell_chips-unit');
  const rank = e.handRank ? ` \u00b7 ${showdownRankLabel(e.handRank, t)}` : '';
  return `${who} ${t('game_evt_wins')} ${amount} ${chips}${rank}`;
};

/** 赢池事件里取某座位的派奖净额（替代以前对 winMessages 首条做正则解析）。 */
export const winAmountForSeat = (
  events: WinEventLike[] | undefined,
  seat: number,
): number | null => {
  const hit = events?.find((e) => e.seat === seat);
  return hit && typeof hit.amount === 'number' ? hit.amount : null;
};

/** 服务端 `settlement_result`（`HandSettleReceipt`，D4 终局事件）。 */
export interface SettlementEventLike {
  handSeq?: number | null;
  status?: string | null;
  exit?: string | null;
  handBinding?: string | null;
  blockNumber?: number | null;
}

/**
 * 结算终局行的本地化渲染（原先在 `GameState` 里是硬编码英文模板，于是
 * 牌桌消息条上出现 `Hand #…: settlement settled (appchain · binding …)`——
 * 「settlement」标签紧跟服务端原词 `settled`，与 2026-10-10 修掉的凭证印章
 * 是同一个缺陷的另一条腿：同一映射只在一个渲染点被用）。
 *
 * 两个口径决策：
 * - **手号缺失就不写号**。`handSeq` 由服务端在历史落账后回填，终局事件常常
 *   先于落账到达（`Option::None`）；以前直接退回 `handId`，而那是个 unix
 *   时间戳，玩家看到的是 `Hand #1791779585`（2026-10-12 实机 DOM）。
 * - `exit`（`appchain` / `dual` / `legacy` / `legacy(dev)`）**保持原样不译**：
 *   它是结算出口的协议身份串，和 `local settlement prover (dev)` 同一口径，
 *   翻译它等于改证明元数据。
 */
export const settlementEventLine = (
  r: SettlementEventLike,
  t: (key: string) => string,
): string => {
  const hand =
    typeof r.handSeq === 'number'
      ? `${t('game_hd_hand-lbl')} #${r.handSeq}`
      : t('game_evt_settlement-this-hand');
  const status = settlementStatusLabel(r.status, t);
  const exit = r.exit ? ` · ${r.exit}` : '';
  const binding = r.handBinding
    ? ` · ${t('game_rc_binding')} ${r.handBinding.slice(0, 12)}…`
    : '';
  const block =
    typeof r.blockNumber === 'number' && r.blockNumber > 0
      ? ` · ${t('game_rc_block')} #${r.blockNumber}`
      : '';
  return `${hand}: ${status}${exit}${binding}${block}`;
};
