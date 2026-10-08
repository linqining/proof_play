// ProofPlay 牌桌原型 · 共享类型（3 Flow 共用）
// 数据口径对齐真 client：texas/src（座位/阶段/证明事件/买入）

// ---------- 对局主循环 ----------

export type Phase =
  | 'Waiting'
  | 'Shuffling'
  | 'PreFlop'
  | 'Flop'
  | 'Turn'
  | 'River'
  | 'Showdown'
  | 'HandComplete'

/** 五个阶段进度条（翻前→摊牌）；Waiting/Shuffling 时全部未点亮 */
export const PHASE_STEPS = ['翻前', '翻牌', '转牌', '河牌', '摊牌'] as const

export interface Seat {
  /** 1–9（9-max 全环桌） */
  id: number
  /** null = 空位 VACANT */
  player: PlayerInfo | null
  isDealer: boolean
  isSmallBlind: boolean
  isBigBlind: boolean
}

export interface PlayerInfo {
  name: string
  /** 0xf39F…2266 形式的钱包短址 */
  addressShort: string
  chips: number
  /** 本轮已投入 */
  betThisRound: number
  /** 是否轮到此人行动 */
  isTurn: boolean
  /** 已弃牌/All-in 等终局态 */
  status: 'online' | 'folded' | 'allin' | 'acted'
  /** 摊牌后：两张手牌（仅自己/摊牌时有值） */
  holeCards?: [Card, Card]
  /** 摊牌后：牌型名（如 Two Pair） */
  handName?: string
  isMe?: boolean
}

export interface Card {
  /** A K Q J 10 9 … 2 */
  rank: 'A' | 'K' | 'Q' | 'J' | '10' | '9' | '8' | '7' | '6' | '5' | '4' | '3' | '2'
  suit: 'spades' | 'hearts' | 'diamonds' | 'clubs'
  /** 加密背面态（SEALED #n）——发牌后揭示前 */
  sealed: boolean
}

export interface PotInfo {
  total: number
  main: number
  /** 5% 上限 1,000，摊牌时收 */
  rake: number
}

export interface TableSnapshot {
  tableId: number
  handNo: number
  phase: Phase
  seats: Seat[]
  communityCards: Card[]
  pot: PotInfo
  smallBlind: number
  bigBlind: number
  /** 我的座位 id（未入座 = null） */
  mySeatId: number | null
  /** 行动倒计时（秒）；null = 不在我 */
  myTurnCountdown: number | null
}

export type PlayerAction = 'fold' | 'check' | 'call' | 'raise'

// ---------- 入座买入 ----------

export interface BuyinDraft {
  seatId: number
  amount: number
  min: number
  max: number
  step: number
  /** 服务端 note 余额（已可用筹码） */
  noteChips: number
  /** 钱包原生 MON 余额（wei 字符串转 number 展示用） */
  monBalance: number
}

export type WalletTxPhase =
  | 'idle' // 差额为 0，无需上链
  | 'confirming' // 钱包弹窗签名中
  | 'pending' // 交易已广播，等待回执
  | 'verifying' // 服务端核验回执 + DepositInitiated 事件
  | 'verified'
  | 'rejected' // 用户拒绝签名
  | 'failed' // revert / 核验失败

export interface DepositTx {
  hash: string
  phase: WalletTxPhase
  /** 差额部分（chips），= max(0, amount - noteChips) */
  shortfallChips: number
  errorMsg?: string
}

// ---------- 证明核验面板 ----------

export type ProofKind = 'shuffle' | 'deal_encrypt' | 'reveal' | 'settle'

export interface ProofEvent {
  id: string
  kind: ProofKind
  /** 发起玩家名（settle 为 operator） */
  actor: string
  status: 'pending' | 'verified' | 'failed'
  /** 本地校验耗时 ms（真产品 ~9ms 级） */
  durationMs: number
  /** 承诺哈希（截断展示 + 可复制） */
  commitmentHex: string
  detail?: string
}

export interface HandProofSummary {
  handNo: number
  events: ProofEvent[]
}

/** verified 数（工具函数，账面口径 = events 里 status==='verified' 的条数） */
export function verifiedCount(events: ProofEvent[]): number {
  return events.filter((e) => e.status === 'verified').length
}

// ---------- 牌桌大厅（Flow ④） ----------

export type LobbyTableStatus = 'running' | 'almost-full' | 'waiting'

export interface LobbyTable {
  id: number
  name: string
  smallBlind: number
  bigBlind: number
  /** 9-max 全环桌 */
  seatsTotal: number
  seatsTaken: number
  buyinMin: number
  buyinMax: number
  /** 本桌已验证手数 n/m（证明状态灯） */
  verifiedHands: number
  totalHands: number
  status: LobbyTableStatus
  /** 封面图路径（演示卡用，缺省 = 纯 UI 卡） */
  cover?: string
}

export interface LobbyBalance {
  /** 服务端 note 余额（已可用筹码） */
  noteChips: number
  /** 钱包 MON 余额（真钱，金色语义唯一使用处） */
  monBalance: number
}
