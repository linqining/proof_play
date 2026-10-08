// ProofPlay 牌桌原型 · Mock 数据（无后端可交互；字段严格对齐 types.ts）
import type {
  Card,
  DepositTx,
  HandProofSummary,
  LobbyBalance,
  LobbyTable,
  Phase,
  PotInfo,
  Seat,
  TableSnapshot,
} from './types'

export const MOCK_TABLE: TableSnapshot = {
  tableId: 1,
  handNo: 1791262433,
  phase: 'Waiting',
  smallBlind: 50,
  bigBlind: 100,
  mySeatId: null,
  myTurnCountdown: null,
  communityCards: [],
  pot: { total: 0, main: 0, rake: 0 } satisfies PotInfo,
  seats: [
    { id: 1, player: null, isDealer: false, isSmallBlind: false, isBigBlind: false },
    { id: 2, player: null, isDealer: false, isSmallBlind: false, isBigBlind: false },
    { id: 3, player: null, isDealer: false, isSmallBlind: false, isBigBlind: false },
    { id: 4, player: null, isDealer: false, isSmallBlind: false, isBigBlind: false },
    { id: 5, player: null, isDealer: false, isSmallBlind: false, isBigBlind: false },
    { id: 6, player: null, isDealer: false, isSmallBlind: false, isBigBlind: false },
    { id: 7, player: null, isDealer: false, isSmallBlind: false, isBigBlind: false },
    { id: 8, player: null, isDealer: false, isSmallBlind: false, isBigBlind: false },
    { id: 9, player: null, isDealer: false, isSmallBlind: false, isBigBlind: false },
  ] satisfies Seat[],
}

export const MOCK_ME = {
  name: 'You',
  addressShort: '0xf39F…2266',
  chips: 2_000,
}

export function seatedMock(): Seat[] {
  const seats = MOCK_TABLE.seats.map((s) => ({ ...s }))
  seats[0] = {
    id: 1,
    isDealer: false,
    isSmallBlind: false,
    isBigBlind: true,
    player: {
      name: 'You',
      addressShort: '0xf39F…2266',
      chips: 1_900,
      betThisRound: 100,
      isTurn: false,
      status: 'online',
      isMe: true,
      holeCards: [
        { rank: 'A', suit: 'hearts', sealed: false },
        { rank: 'K', suit: 'diamonds', sealed: false },
      ],
    },
  }
  seats[1] = {
    id: 2,
    isDealer: true,
    isSmallBlind: true,
    isBigBlind: false,
    player: {
      name: 'bot-2',
      addressShort: '0xd028…c4c4',
      chips: 1_850,
      betThisRound: 50,
      isTurn: true,
      status: 'online',
    },
  }
  return seats
}

/** 公共牌逐张解锁用（SEALED 态在桌面渲染成牌背） */
export const MOCK_COMMUNITY: Card[] = [
  { rank: 'Q', suit: 'spades', sealed: false },
  { rank: '7', suit: 'hearts', sealed: false },
  { rank: '2', suit: 'clubs', sealed: false },
  { rank: 'J', suit: 'diamonds', sealed: false },
  { rank: 'A', suit: 'clubs', sealed: false },
]

export const PHASE_ORDER: Phase[] = [
  'Waiting',
  'Shuffling',
  'PreFlop',
  'Flop',
  'Turn',
  'River',
  'Showdown',
  'HandComplete',
]

// ---------- 证明事件（Flow ③） ----------

const h = (n: number): string =>
  `0x${n.toString(16).padStart(4, '0')}${'a3f19c7d2e5b8046'.repeat(4)}`.slice(0, 66)

export const MOCK_PROOFS: HandProofSummary = {
  handNo: 1791262433,
  events: [
    { id: 'p1', kind: 'shuffle', actor: 'You', status: 'verified', durationMs: 11, commitmentHex: h(1) },
    { id: 'p2', kind: 'shuffle', actor: 'bot-2', status: 'verified', durationMs: 9, commitmentHex: h(2) },
    { id: 'p3', kind: 'deal_encrypt', actor: 'operator', status: 'verified', durationMs: 14, commitmentHex: h(3) },
    { id: 'p4', kind: 'reveal', actor: 'You', status: 'verified', durationMs: 8, commitmentHex: h(4) },
    { id: 'p5', kind: 'reveal', actor: 'bot-2', status: 'verified', durationMs: 8, commitmentHex: h(5) },
    { id: 'p6', kind: 'reveal', actor: 'operator', status: 'verified', durationMs: 10, commitmentHex: h(6), detail: '公共牌揭示 ×5' },
    { id: 'p7', kind: 'settle', actor: 'operator', status: 'pending', durationMs: 0, commitmentHex: h(7), detail: '结算事实待 proven' },
  ],
}

// ---------- 买入（Flow ②） ----------

export const MOCK_BUYIN = {
  seatId: 1,
  min: 1_000,
  max: 10_000,
  step: 1_000,
  noteChips: 0, // 入座前 note 余额（本原型演示差额上链全路径）
  monBalance: 9_998.998,
}

export const MOCK_DEPOSIT_PENDING: DepositTx = {
  hash: '0x98c3971d09a22763fc74c020fa6ddf72857b836a3db7a6e2137073be1a30c360',
  phase: 'verifying',
  shortfallChips: 1_000,
}

export const fmt = (n: number): string => n.toLocaleString('en-US')

// ---------- 牌桌大厅（Flow ④） ----------

export const MOCK_LOBBY_BALANCE: LobbyBalance = {
  noteChips: 1_900, // 与 seatedMock 入座后筹码一致
  monBalance: 9_998.998,
}

export const MOCK_LOBBY_TABLES: LobbyTable[] = [
  {
    id: 1,
    name: 'Monad Mesa #1',
    smallBlind: 10,
    bigBlind: 20,
    seatsTotal: 9,
    seatsTaken: 5,
    buyinMin: 400,
    buyinMax: 2_000,
    verifiedHands: 128,
    totalHands: 130,
    status: 'running',
    cover: '/images/cover-texas-holdem.png', // 封面演示卡（其余卡保持纯 UI）
  },
  {
    id: 2,
    name: 'Monad Mesa #2',
    smallBlind: 10,
    bigBlind: 20,
    seatsTotal: 9,
    seatsTaken: 8,
    buyinMin: 400,
    buyinMax: 2_000,
    verifiedHands: 96,
    totalHands: 96,
    status: 'almost-full',
  },
  {
    id: 3,
    name: 'Ice Canyon #1',
    smallBlind: 25,
    bigBlind: 50,
    seatsTotal: 9,
    seatsTaken: 6,
    buyinMin: 1_000,
    buyinMax: 5_000,
    verifiedHands: 204,
    totalHands: 206,
    status: 'running',
  },
  {
    id: 4,
    name: 'Slate Flats',
    smallBlind: 50,
    bigBlind: 100,
    seatsTotal: 9,
    seatsTaken: 3,
    buyinMin: 2_000,
    buyinMax: 10_000,
    verifiedHands: 88,
    totalHands: 90,
    status: 'running',
  },
  {
    id: 5,
    name: 'Aurora Ring',
    smallBlind: 5,
    bigBlind: 10,
    seatsTotal: 9,
    seatsTaken: 0,
    buyinMin: 200,
    buyinMax: 1_000,
    verifiedHands: 0,
    totalHands: 0,
    status: 'waiting',
  },
]
