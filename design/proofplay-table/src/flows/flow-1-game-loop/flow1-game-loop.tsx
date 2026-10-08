// =============================================
// FLOW: Game Table Loop (5 screens / 同页状态机)
// 视觉：board.json C 玻璃实验室 · 验证绿仅表「已验证」
// =============================================
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  BadgeCheck,
  ChevronRight,
  MoreVertical,
  Timer,
  WifiOff,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { Slider } from '@/components/ui/slider'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  MOCK_COMMUNITY,
  MOCK_ME,
  MOCK_PROOFS,
  MOCK_TABLE,
  fmt,
  seatedMock,
} from '../shared/mock-data'
import { DealerFigure } from '../shared/dealer-figure'
import type { Card as PlayingCard, Phase, Seat } from '../shared/types'

const PHASE_STEPS = ['翻前', '翻牌', '转牌', '河牌', '摊牌'] as const

const SUIT_GLYPH: Record<PlayingCard['suit'], string> = {
  spades: '♠',
  hearts: '♥',
  diamonds: '♦',
  clubs: '♣',
}
const suitColor = (s: PlayingCard['suit']) =>
  s === 'hearts' || s === 'diamonds' ? 'text-red-500' : 'text-slate-900'

/** 标准 pip 排布（德式扑克经典点阵）：[x%, y%, 底半区旋转180°] */
const PIP_LAYOUT: Record<string, [number, number, boolean][]> = {
  A: [[50, 50, false]],
  '2': [[50, 18, false], [50, 82, true]],
  '3': [[50, 18, false], [50, 50, false], [50, 82, true]],
  '4': [[28, 18, false], [72, 18, false], [28, 82, true], [72, 82, true]],
  '5': [[28, 18, false], [72, 18, false], [50, 50, false], [28, 82, true], [72, 82, true]],
  '6': [[28, 18, false], [72, 18, false], [28, 50, false], [72, 50, false], [28, 82, true], [72, 82, true]],
  '7': [[28, 18, false], [72, 18, false], [50, 34, false], [28, 50, false], [72, 50, false], [28, 82, true], [72, 82, true]],
  '8': [[28, 18, false], [72, 18, false], [50, 34, false], [28, 50, false], [72, 50, false], [50, 66, true], [28, 82, true], [72, 82, true]],
  '9': [[28, 18, false], [72, 18, false], [28, 39, false], [72, 39, false], [50, 50, false], [28, 61, true], [72, 61, true], [28, 82, true], [72, 82, true]],
  '10': [[28, 18, false], [72, 18, false], [50, 29, false], [28, 39, false], [72, 39, false], [28, 61, true], [72, 61, true], [50, 71, true], [28, 82, true], [72, 82, true]],
}

/** 玻璃扑克牌（精致牌面：角标 ×2 + 标准 pip 点阵；J/Q/K 框式；sealed = 花纹背面） */
function PokerCard({
  card,
  size = 'md',
  dealDelay = 0,
}: {
  card: PlayingCard
  size?: 'sm' | 'md'
  dealDelay?: number
}) {
  const dims = size === 'sm' ? 'h-[52px] w-[37px]' : 'h-[62px] w-[44px]'
  const anim = dealDelay
    ? 'animate-in fade-in-0 slide-in-from-bottom-2 duration-500'
    : ''
  const animStyle = dealDelay
    ? { animationDelay: `${dealDelay}ms`, animationFillMode: 'backwards' as const }
    : undefined
  if (card.sealed) {
    return (
      <div
        className={`card-back-lattice shrink-0 rounded-[6px] ${dims} ${anim}`}
        style={animStyle}
        aria-label="加密牌"
      />
    )
  }
  const face = size === 'sm' ? 'text-[9px]' : 'text-[11px]'
  const pipSize = size === 'sm' ? 'text-[9px]' : 'text-[11px]'
  const isFace = ['J', 'Q', 'K'].includes(card.rank)
  return (
    <div
      className={`relative flex shrink-0 flex-col justify-between overflow-hidden rounded-[6px] border border-black/5 bg-white px-[3px] py-[2px] shadow-[0_1px_2px_rgb(15_23_42/0.18),0_3px_8px_rgb(15_23_42/0.10)] ${dims} ${anim}`}
      style={animStyle}
    >
      {/* 角标 ×2（上正下倒） */}
      <span className={`z-10 flex flex-col items-center leading-none font-semibold ${face} ${suitColor(card.suit)}`}>
        {card.rank}
        <span className="text-[9px]">{SUIT_GLYPH[card.suit]}</span>
      </span>
      <span className={`absolute inset-0 flex rotate-180 flex-col items-center justify-end leading-none font-semibold ${face} ${suitColor(card.suit)}`}>
        {card.rank}
        <span className="text-[9px]">{SUIT_GLYPH[card.suit]}</span>
      </span>

      {/* 中央：数字牌 = pip 点阵；J/Q/K = 框式字母 */}
      {isFace ? (
        <span className="absolute inset-[9px] flex items-center justify-center rounded-sm border border-slate-300">
          <span className={`flex flex-col items-center leading-none font-bold ${size === 'sm' ? 'text-sm' : 'text-base'} ${suitColor(card.suit)}`}>
            {card.rank}
            <span className="text-[8px]">{SUIT_GLYPH[card.suit]}</span>
          </span>
        </span>
      ) : (
        <span className="absolute inset-x-[15%] inset-y-[13%]">
          {(PIP_LAYOUT[card.rank] ?? PIP_LAYOUT.A).map(([x, y, flip], i) => (
            <span
              key={i}
              className={`absolute font-semibold ${pipSize} ${suitColor(card.suit)}`}
              style={{
                left: `${x}%`,
                top: `${y}%`,
                transform: `translate(-50%, -50%) ${flip ? 'rotate(180deg)' : ''}`,
              }}
            >
              {SUIT_GLYPH[card.suit]}
            </span>
          ))}
        </span>
      )}
    </div>
  )
}

/** 筹码面额色环（娱乐向配色；验证绿不入筹码——绿只表验证） */
const CHIP_DENOMS: { v: number; color: string }[] = [
  { v: 1000, color: '#C9A227' },
  { v: 500, color: '#3B82F6' },
  { v: 100, color: '#475569' },
]

function greedyChips(amount: number): { v: number; color: string; rot: number }[] {
  const out: { v: number; color: string; rot: number }[] = []
  let rest = amount
  for (const d of CHIP_DENOMS) {
    while (rest >= d.v && out.length < 3) {
      out.push({ v: d.v, color: d.color, rot: ((out.length * 7) % 15) - 7 })
      rest -= d.v
    }
    if (out.length >= 3) break
  }
  if (out.length === 0 && amount > 0)
    out.push({ v: 100, color: CHIP_DENOMS[2].color, rot: 0 })
  return out
}

/** 玻璃筹码：面额色环 + 边距纹 + 内盘面额字，微错位堆叠（Three.js 替换挂载点） */
function ChipStack({ amount }: { amount: number }) {
  if (amount <= 0) return null
  const chips = greedyChips(amount)
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <div className="relative h-7 w-11" aria-label={`彩池 ${fmt(amount)}`}>
            {chips.map((c, i) => (
              <span
                key={i}
                className="absolute left-0.5 flex h-[18px] w-[38px] items-center justify-center rounded-full"
                style={{
                  bottom: i * 6,
                  transform: `rotate(${c.rot}deg)`,
                  background: `radial-gradient(circle at 50% 42%, #FFFFFF 0 34%, transparent 35%), conic-gradient(from 0deg, ${c.color} 0deg 24deg, #FFFFFF 24deg 40deg, ${c.color} 40deg 64deg, #FFFFFF 64deg 80deg, ${c.color} 80deg 104deg, #FFFFFF 104deg 120deg, ${c.color} 120deg 144deg, #FFFFFF 144deg 160deg, ${c.color} 160deg 184deg, #FFFFFF 184deg 200deg, ${c.color} 200deg 224deg, #FFFFFF 224deg 240deg, ${c.color} 240deg 264deg, #FFFFFF 264deg 280deg, ${c.color} 280deg 304deg, #FFFFFF 304deg 320deg, ${c.color} 320deg 344deg, #FFFFFF 344deg 360deg)`,
                  boxShadow:
                    '0 1px 2px rgb(15 23 42 / 0.35), inset 0 -1px 2px rgb(15 23 42 / 0.25)',
                }}
              >
                <span className="font-heading text-[8px] font-bold" style={{ color: c.color }}>
                  {c.v}
                </span>
              </span>
            ))}
          </div>
        </TooltipTrigger>
        <TooltipContent>{fmt(amount)} chips</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

/** 玻璃座位牌（空位 / 占用两态） */
function SeatCard({ seat, phase }: { seat: Seat; phase: Phase }) {
  const navigate = useNavigate()
  if (!seat.player) {
    return (
      <Card className="glass w-36 border-dashed">
        <CardContent className="flex flex-col items-center gap-1 p-3">
          <span className="text-[10px] tracking-widest text-muted-foreground">
            SEAT {seat.id} · 空置
          </span>
          {phase === 'Waiting' && (
            <Button size="sm" className="h-7 px-3 text-xs" onClick={() => navigate('/buyin/seat')}>
              Sit Down
            </Button>
          )}
        </CardContent>
      </Card>
    )
  }
  const p = seat.player
  return (
    <Card
      className={`glass w-40 ${p.isTurn ? 'ring-2 ring-primary' : ''} ${
        p.status === 'folded' ? 'opacity-50' : ''
      }`}
    >
      <CardContent className="flex flex-col gap-1 p-3">
        <div className="flex items-center gap-1">
          {seat.isDealer && (
            <Badge variant="outline" className="h-4 px-1 font-heading text-[9px]">
              D
            </Badge>
          )}
          {seat.isSmallBlind && (
            <Badge variant="secondary" className="h-4 px-1 text-[9px]">
              SB
            </Badge>
          )}
          {seat.isBigBlind && (
            <Badge variant="secondary" className="h-4 px-1 text-[9px]">
              BB
            </Badge>
          )}
          <span className="truncate text-xs font-semibold">{p.name}</span>
        </div>
        <div className="flex items-baseline justify-between">
          <span className="text-[10px] text-muted-foreground">{p.addressShort}</span>
          <span className="font-heading text-sm font-semibold">{fmt(p.chips)}</span>
        </div>
        {p.betThisRound > 0 && (
          <div className="flex items-center justify-between">
            <ChipStack amount={p.betThisRound} />
            <span className="text-[10px] text-muted-foreground">投入 {fmt(p.betThisRound)}</span>
          </div>
        )}
        {p.handName && (
          <Badge className="w-fit bg-verification text-[9px] text-white">
            <BadgeCheck className="mr-0.5 h-3 w-3" />
            {p.handName}
          </Badge>
        )}
      </CardContent>
    </Card>
  )
}

/** 共享页骨架：顶部浮层 + 牌桌 + 侧件插槽 */
function TableShell({
  phase,
  children,
  rightSlot,
}: {
  phase: Phase
  children: React.ReactNode
  rightSlot?: React.ReactNode
}) {
  const activeStep =
    phase === 'PreFlop' ? 0 : phase === 'Flop' ? 1 : phase === 'Turn' ? 2 : phase === 'River' ? 3 : phase === 'Showdown' || phase === 'HandComplete' ? 4 : -1
  return (
    <div className="relative min-h-screen overflow-hidden bg-aurora">
      {/* 顶部浮层 */}
      <header className="glass-strong absolute inset-x-0 top-0 z-20 flex items-center justify-between px-5 py-3">
        <div className="flex items-center gap-3">
          <span className="font-heading text-sm font-bold">
            ProofPlay <span className="text-muted-foreground">Poker</span>
          </span>
          <Separator orientation="vertical" className="h-4" />
          <span className="text-xs text-muted-foreground">
            Table {MOCK_TABLE.tableId} · 手 #
            {MOCK_TABLE.handNo}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <div className="glass flex items-center gap-1.5 rounded-full px-3 py-1">
            <span className="text-[10px] text-muted-foreground">chips</span>
            <span className="font-heading text-xs font-semibold">
              {fmt(MOCK_ME.chips)}
            </span>
          </div>
          {/* Flow ③ 证明徽标入口（本 flow 占位） */}
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon" className="h-8 w-8">
                  <BadgeCheck className="h-4 w-4 text-verification" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>本手证明 n/m · 点击展开</TooltipContent>
            </Tooltip>
          </TooltipProvider>
          <Button variant="ghost" size="icon" className="h-8 w-8">
            <MoreVertical className="h-4 w-4" />
          </Button>
        </div>
      </header>

      {/* 阶段进度条 */}
      <div className="absolute inset-x-0 top-14 z-10 flex justify-center">
        <div className="glass flex items-center gap-1 rounded-full px-2 py-1">
          {PHASE_STEPS.map((s, i) => (
            <span
              key={s}
              className={`rounded-full px-2.5 py-0.5 text-[10px] ${
                i === activeStep
                  ? 'bg-primary font-semibold text-primary-foreground'
                  : i < activeStep
                    ? 'text-muted-foreground'
                    : 'text-muted-foreground/50'
              }`}
            >
              {s}
            </span>
          ))}
        </div>
      </div>

      {/* 牌桌 */}
      <main className="flex min-h-screen items-center justify-center px-6 pt-24 pb-28">
        <div className="relative">{children}</div>
      </main>

      {/* 右侧件插槽（证明侧条等） */}
      {rightSlot}

      {/* 底部行动栏插槽由各屏自行渲染 */}
    </div>
  )
}

/** 9 座环布坐标（相对桌面中心的偏移 px）：环序 1 底中(我) → 2 底右 → 3 右下 → 4 右上 → 5 顶右 → 6 顶左 → 7 左上 → 8 左下 → 9 底左 */
const SEAT_OFFSETS: Record<number, [number, number]> = {
  1: [0, 198], // 底中 · 主视角位
  2: [230, 198], // 底右
  3: [412, 132], // 右下
  4: [412, -92], // 右上
  5: [230, -176], // 顶右
  6: [-230, -176], // 顶左
  7: [-412, -92], // 左上
  8: [-412, 132], // 左下
  9: [-230, 198], // 底左
}

/** 牌桌台面（胶囊玻璃台 + 9 座沿台缘环布：顶 2 / 侧 4 / 底 3，顶部中央留庄位；窄屏整体等比缩放） */
function TableOval({ seats, phase, center }: { seats: Seat[]; phase: Phase; center: React.ReactNode }) {
  return (
    <div className="relative h-[640px] w-[1120px] max-w-full origin-center max-xl:scale-[0.85] max-lg:scale-[0.6]">
      {/* 庄位立绘：顶部中央坐台后（先于皮轨渲染，腕部以下被台面遮挡） */}
      <div
        className="pointer-events-none absolute left-1/2 -translate-x-1/2 -translate-y-full"
        style={{ top: 'calc(50% - 128px)' }}
      >
        <DealerFigure className="h-[170px] w-[140px] drop-shadow-[0_10px_18px_rgb(15_23_42/0.18)]" />
      </div>
      {/* 皮轨（深色包边）+ 绒面台心：垂直居中 */}
      <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
        <div className="rounded-[999px] bg-gradient-to-b from-slate-600 via-slate-800 to-slate-950 p-[9px] shadow-[0_14px_36px_rgb(15_23_42/0.28),inset_0_1px_0_rgb(255_255_255/0.18)]">
          <div className="glass relative flex h-72 w-[900px] flex-col items-center justify-center overflow-hidden rounded-[999px] p-1">
            <div className="table-felt absolute inset-1 rounded-[999px] shadow-[inset_0_1px_0_rgb(255_255_255/0.8),inset_0_-6px_16px_rgb(15_23_42/0.08)]" />
            <div className="pointer-events-none absolute inset-4 rounded-[999px] border border-white/70" />
            <div className="relative z-10 flex flex-col items-center gap-4">{center}</div>
          </div>
        </div>
      </div>
      {/* 座位环布：绝对定位锚在台缘（环序见 SEAT_OFFSETS） */}
      {seats.map((s) => {
        const [dx, dy] = SEAT_OFFSETS[s.id] ?? [0, 0]
        return (
          <div
            key={s.id}
            className="absolute -translate-x-1/2 -translate-y-1/2"
            style={{ left: `calc(50% + ${dx}px)`, top: `calc(50% + ${dy}px)` }}
          >
            <SeatCard seat={s} phase={phase} />
          </div>
        )
      })}
    </div>
  )
}

/** 彩池胶囊 */
function PotPill({ total }: { total: number }) {
  return (
    <div className="glass-strong flex items-center gap-2 rounded-full px-4 py-1.5">
      <span className="text-[10px] tracking-widest text-muted-foreground">TOTAL POT</span>
      <span className="font-heading text-sm font-bold">{fmt(total)}</span>
      <ChipStack amount={total} />
    </div>
  )
}

/** 证明侧条 mini（Flow③ 完整版在 flow-3；置于右下角，避开右上/右侧座位） */
function ProofMiniRail() {
  const verified = MOCK_PROOFS.events.filter((e) => e.status === 'verified').length
  return (
    <aside className="glass absolute right-4 bottom-6 z-10 w-60 rounded-xl p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="font-heading text-[11px] font-semibold tracking-wide">
          ZK CRYPTO EVENTS
        </span>
        <Badge variant="secondary" className="h-4 px-1.5 text-[9px]">
          {verified}/{MOCK_PROOFS.events.length}
        </Badge>
      </div>
      <ScrollArea className="h-40">
        <div className="flex flex-col gap-1.5 pr-2">
          {MOCK_PROOFS.events.map((e) => (
            <div key={e.id} className="flex items-center justify-between text-[10px]">
              <span className="flex items-center gap-1">
                {e.status === 'verified' ? (
                  <BadgeCheck className="h-3 w-3 text-verification" />
                ) : (
                  <Timer className="h-3 w-3 animate-pulse text-muted-foreground" />
                )}
                <span className="text-muted-foreground">
                  {e.kind}/{e.actor}
                </span>
              </span>
              <span className={e.status === 'verified' ? 'text-verification' : 'text-muted-foreground'}>
                {e.status === 'verified' ? `${e.durationMs}ms` : '…'}
              </span>
            </div>
          ))}
        </div>
      </ScrollArea>
    </aside>
  )
}

/* ================================================
   FLOW: Game Table Loop
   SCREEN 1 of 5: Waiting（等候入座/开局）
   ------------------------------------------------
   ENTRY:  大厅 JOIN TABLE → 进入牌桌
   EXIT:   座位满 → SCREEN 2: Shuffling
   BRANCH: Leave Table → 大厅（无进行中手牌，直接退出）
   ================================================ */
export function Screen1_Waiting() {
  const navigate = useNavigate()
  return (
    <TableShell phase="Waiting">
      <TableOval
        seats={MOCK_TABLE.seats}
        phase="Waiting"
        center={
          <div className="flex flex-col items-center gap-3">
            <span className="text-xs text-muted-foreground">
              盲注 {MOCK_TABLE.smallBlind} / {MOCK_TABLE.bigBlind} · 最小买入 1,000
            </span>
            <div className="font-heading text-sm text-muted-foreground">
              等待玩家入座…
            </div>
            <Button className="gap-1" onClick={() => navigate('/loop/shuffling')}>
              快速开局 <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        }
      />
    </TableShell>
  )
}

{/* → 座位满 / 开局 → SCREEN 2: Shuffling */}

/* ================================================
   FLOW: Game Table Loop
   SCREEN 2 of 5: Shuffling（联合洗牌）
   ------------------------------------------------
   ENTRY:  座位满，开局信号
   EXIT:   全员洗牌完成（σ 证明 verified）→ SCREEN 3: Betting
   STATE:  shuffling — 逐玩家进度；error — 某条洗牌证明校验失败（红条+举报）
   ================================================ */
export function Screen2_Shuffling() {
  const fail = false // STATE: error 演示开关
  return (
    <TableShell
      phase="Shuffling"
      rightSlot={<ProofMiniRail />}
    >
      <TableOval
        seats={seatedMock()}
        phase="Shuffling"
        center={
          <div className="flex flex-col items-center gap-3">
            <span className="font-heading text-sm text-muted-foreground">
              联合洗牌 · 每人洗一次，没人知道牌序
            </span>
            <div className="flex items-center gap-4">
              <div className="flex items-center gap-1.5 text-xs">
                <BadgeCheck className="h-4 w-4 text-verification" /> 你 · 11ms
              </div>
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Timer className="h-4 w-4 animate-pulse" /> bot-2 洗牌中…
              </div>
            </div>
            {fail && (
              <Badge variant="destructive" className="gap-1">
                <WifiOff className="h-3 w-3" /> 洗牌证明校验失败 · 立即举报
              </Badge>
            )}
          </div>
        }
      />
    </TableShell>
  )
}

{/* → 全员洗牌 verified → SCREEN 3: Betting */}

/* ================================================
   FLOW: Game Table Loop
   SCREEN 3 of 5: Betting（下注轮 PreFlop→River）
   ------------------------------------------------
   ENTRY:  洗牌完成，盲注就位
   EXIT:   河牌后仍有玩家 → SCREEN 4: Showdown；全员弃牌 → SCREEN 5
   BRANCH: Raise 滑杆自定义金额；超时 → 自动 Check/Fold（error 横幅）
   STATE:  default — 未轮到我；my-turn — 行动栏激活；error — 超时自动弃牌横幅
   ================================================ */
export function Screen3_Betting() {
  const [raise, setRaise] = useState(300)
  const timeoutFold = false // STATE: error 演示开关
  const seats = seatedMock()
  seats[0].player!.isTurn = true
  return (
    <TableShell phase="PreFlop" rightSlot={<ProofMiniRail />}>
      {timeoutFold && (
        <div className="glass-strong absolute top-24 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-full px-4 py-1.5 text-xs">
          <WifiOff className="h-3.5 w-3.5 text-destructive" />
          行动超时，已自动弃牌
        </div>
      )}
      <TableOval
        seats={seats}
        phase="PreFlop"
        center={
          <div className="flex flex-col items-center gap-4">
            <div className="animate-in fade-in-0 zoom-in-95 duration-500">
              <PotPill total={200} />
            </div>
            <div className="flex gap-2">
              {MOCK_COMMUNITY.slice(0, 3).map((c, i) => (
                <PokerCard key={i} card={{ ...c, sealed: true }} dealDelay={i * 90} />
              ))}
              {[0, 1].map((i) => (
                <div key={i} className="h-[62px] w-11 rounded-[6px] border border-dashed border-border/60" />
              ))}
            </div>
            <span className="text-[10px] text-muted-foreground">
              公共牌 0 / 5 · 未发
            </span>
          </div>
        }
      />
      {/* 我的座位手牌 + 行动栏（STATE: my-turn；文档流排在桌下，不遮座位卡） */}
      <div className="glass-strong mx-auto mt-4 flex w-fit items-center gap-2 rounded-2xl px-4 py-3">
        {seats[0].player!.holeCards!.map((c, i) => (
          <PokerCard key={i} card={c} />
        ))}
        <Separator orientation="vertical" className="mx-2 h-10" />
        <Button variant="destructive" size="sm">
          Fold
        </Button>
        <Button variant="secondary" size="sm">
          Check
        </Button>
        <Button variant="outline" size="sm">
          Call 100
        </Button>
        <div className="flex w-44 flex-col gap-1">
          <Slider
            value={[raise]}
            min={200}
            max={1900}
            step={100}
            onValueChange={(v) => setRaise(v[0])}
          />
          <div className="flex items-center gap-2">
            <Input
              readOnly
              value={`Raise ${fmt(raise)}`}
              className="h-7 text-xs"
            />
            <Button size="sm">Raise</Button>
          </div>
        </div>
        <div className="ml-1 flex items-center gap-1 text-[10px] text-muted-foreground">
          <Timer className="h-3.5 w-3.5 animate-pulse text-primary" />
          12s
        </div>
      </div>
    </TableShell>
  )
}

{/* → 河牌轮结束 → SCREEN 4: Showdown */}

/* ================================================
   FLOW: Game Table Loop
   SCREEN 4 of 5: Showdown（摊牌）
   ------------------------------------------------
   ENTRY:  河牌轮结束，剩余玩家进入摊牌
   EXIT:   彩池划转完成 → SCREEN 5: Hand Complete
   STATE:  default — 手牌揭示 + 赢家光环；error — 证明校验失败红条
   ================================================ */
export function Screen4_Showdown() {
  const seats = seatedMock()
  seats[0].player!.holeCards = [
    { rank: 'A', suit: 'hearts', sealed: false },
    { rank: 'K', suit: 'diamonds', sealed: false },
  ]
  seats[0].player!.handName = 'A High'
  seats[1].player!.holeCards = [
    { rank: '9', suit: 'clubs', sealed: false },
    { rank: '9', suit: 'spades', sealed: false },
  ]
  seats[1].player!.handName = 'Two Pair'
  return (
    <TableShell phase="Showdown" rightSlot={<ProofMiniRail />}>
      <TableOval
        seats={seats}
        phase="Showdown"
        center={
          <div className="flex flex-col items-center gap-3">
            <div className="animate-in fade-in-0 zoom-in-95 duration-500">
              <PotPill total={400} />
            </div>
            <div className="flex gap-2">
              {MOCK_COMMUNITY.map((c, i) => (
                <PokerCard key={i} card={c} size="sm" dealDelay={i * 90} />
              ))}
            </div>
            <div className="glass-strong flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px]">
              <BadgeCheck className="h-3.5 w-3.5 text-verification" />
              本手证明 6/7 · 结算事实出证中
            </div>
          </div>
        }
      />
    </TableShell>
  )
}

{/* → 彩池划转 → SCREEN 5: Hand Complete */}

/* ================================================
   FLOW: Game Table Loop
   SCREEN 5 of 5: Hand Complete（结算）
   ------------------------------------------------
   ENTRY:  摊牌结算完成
   EXIT:   「继续」→ SCREEN 2（下一手 Shuffling）；「查看凭证」→ Flow ③ / 手牌凭证
   STATE:  default — 赢家高亮 + 盈亏数字；error — 结算证明 failed（fail-closed 红条）
   ================================================ */
export function Screen5_HandComplete() {
  const navigate = useNavigate()
  return (
    <TableShell phase="HandComplete" rightSlot={<ProofMiniRail />}>
      <TableOval
        seats={seatedMock()}
        phase="HandComplete"
        center={
          <div className="flex flex-col items-center gap-3">
            {/* 全绿印章：验证语义唯一绿点亮时刻 */}
            <div className="glass-strong flex items-center gap-2 rounded-full px-4 py-1.5">
              <BadgeCheck className="h-4 w-4 text-verification" />
              <span className="font-heading text-xs font-semibold text-verification">
                本手已验证 7/7
              </span>
            </div>
            <div className="font-heading text-lg font-bold">
              bot-2 赢得彩池 <span className="text-funds-gold">400</span>
            </div>
            <div className="text-xs text-muted-foreground">你 −200 · Two Pair &lt; 你的 A High？以结算事实为准</div>
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="sm" onClick={() => navigate('/loop/shuffling')}>
                继续下一手 · 5s
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="gap-1"
                onClick={() => navigate('/receipt/hand')}
              >
                查看手牌凭证 <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
            <Progress value={40} className="mt-1 h-1 w-40" />
          </div>
        }
      />
    </TableShell>
  )
}

{/* → 「继续下一手」→ SCREEN 2: Shuffling（新一手） */}
{/* → 「查看手牌凭证」→ L3 凭证弹层（Flow ③ Screen 4 CTA 同源） */}

/* ================================================
   Exit State（Flow ①）
   ✅ Success: 摊牌→结算→「本手已验证 n/n」→ 下一手循环
   ❌ Error:   行动超时自动弃牌（横幅提示）/ 证明校验失败（fail-closed 红条+举报）
   ↩ Abandon:  Leave Table → 手牌进行中弹 deferred 确认；空闲直接回大厅
   ================================================ */
