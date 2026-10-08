// =============================================
// FLOW: Table Lobby (2 screens / 大厅选桌)
// 语义纪律：验证绿仅用于「已验证手数」状态灯；金仅用于 MON 余额
// =============================================
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  BadgeCheck,
  ChevronRight,
  CircleDashed,
  MoreVertical,
  Plus,
  Users,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { MOCK_LOBBY_BALANCE, MOCK_LOBBY_TABLES, fmt } from '../shared/mock-data'
import type { LobbyTable } from '../shared/types'

const BLIND_LEVELS = ['Micro', 'Low', 'Mid'] as const
type BlindLevel = (typeof BLIND_LEVELS)[number]

const STATUS_META: Record<LobbyTable['status'], { label: string; className: string }> = {
  running: { label: 'Running', className: 'bg-secondary text-secondary-foreground' },
  'almost-full': { label: 'Almost full', className: 'bg-primary text-primary-foreground' },
  waiting: { label: 'Waiting', className: 'border border-dashed text-muted-foreground' },
}

/** 大厅骨架：顶栏与 TableShell 同视觉（glass-strong 浮层 + 余额摘要） */
function LobbyShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative min-h-screen overflow-hidden bg-aurora">
      <header className="glass-strong absolute inset-x-0 top-0 z-20 flex items-center justify-between px-5 py-3">
        <div className="flex items-center gap-3">
          <span className="font-heading text-sm font-bold">
            ProofPlay <span className="text-muted-foreground">Poker</span>
          </span>
          <Separator orientation="vertical" className="h-4" />
          <span className="text-xs text-muted-foreground">Lobby</span>
        </div>
        {/* 玩家余额摘要条：chips = 游戏积分（中性色）；MON = 真钱（唯一金色） */}
        <div className="flex items-center gap-2">
          <div className="glass flex items-center gap-1.5 rounded-full px-3 py-1">
            <span className="text-[10px] text-muted-foreground">chips</span>
            <span className="font-heading text-xs font-semibold">
              {fmt(MOCK_LOBBY_BALANCE.noteChips)}
            </span>
          </div>
          <div className="glass flex items-center gap-1.5 rounded-full px-3 py-1">
            <span className="text-[10px] text-muted-foreground">MON</span>
            <span className="font-heading text-xs font-semibold text-funds-gold">
              {fmt(MOCK_LOBBY_BALANCE.monBalance)}
            </span>
          </div>
          <Button variant="ghost" size="icon" className="h-8 w-8">
            <MoreVertical className="h-4 w-4" />
          </Button>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-6 pt-24 pb-16">{children}</main>
    </div>
  )
}

/** 座位占用指示：6 个小圆点，实色 = 已坐 */
function SeatDots({ taken, total }: { taken: number; total: number }) {
  return (
    <span className="flex items-center gap-1" aria-label={`${taken}/${total} seats taken`}>
      {Array.from({ length: total }).map((_, i) => (
        <span
          key={i}
          className={`h-2 w-2 rounded-full ${
            i < taken ? 'bg-primary' : 'border border-slate-300 bg-transparent'
          }`}
        />
      ))}
    </span>
  )
}

/** 桌卡（玻璃卡；cover 卡演示封面图，其余纯 UI） */
function TableCard({ table, index }: { table: LobbyTable; index: number }) {
  const navigate = useNavigate()
  const meta = STATUS_META[table.status]
  const full = table.seatsTaken >= table.seatsTotal
  return (
    <Card
      className="glass animate-in fade-in-0 slide-in-from-bottom-2 overflow-hidden rounded-xl p-0 duration-500"
      style={{ animationDelay: `${index * 70}ms`, animationFillMode: 'backwards' }}
    >
      {table.cover && (
        <img
          src={table.cover}
          alt={`${table.name} cover`}
          className="h-28 w-full object-cover"
        />
      )}
      <CardContent className="flex flex-col gap-3 p-4">
        <div className="flex items-center justify-between">
          <span className="font-heading text-sm font-semibold">{table.name}</span>
          <Badge className={`h-5 px-1.5 text-[9px] ${meta.className}`} variant="secondary">
            {table.status === 'almost-full'
              ? `${table.seatsTaken}/${table.seatsTotal} · ${meta.label}`
              : meta.label}
          </Badge>
        </div>

        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
          <span>
            Blinds <span className="font-heading font-semibold text-foreground">{table.smallBlind} / {table.bigBlind}</span>
          </span>
          <span>
            Buy-in <span className="font-heading font-semibold text-foreground">{fmt(table.buyinMin)}–{fmt(table.buyinMax)}</span> chips
          </span>
        </div>

        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Users className="h-3.5 w-3.5" />
            {table.seatsTotal}-max
          </span>
          <SeatDots taken={table.seatsTaken} total={table.seatsTotal} />
        </div>

        {/* 证明状态灯：本桌已验证手数 n/m（视觉语言同 ProofMiniRail；绿仅表已验证） */}
        <div className="flex items-center gap-1.5 text-[11px]">
          {table.totalHands > 0 ? (
            <>
              <BadgeCheck className="h-3.5 w-3.5 text-verification" />
              <span className="text-verification">
                {table.verifiedHands}/{table.totalHands} hands verified
              </span>
            </>
          ) : (
            <>
              <CircleDashed className="h-3.5 w-3.5 text-muted-foreground" />
              <span className="text-muted-foreground">No hands dealt yet</span>
            </>
          )}
        </div>

        {/* CTA → Flow ② Screen 1: Seat Pick（真实跳转，进入德州扑克入座流程） */}
        <Button
          size="sm"
          className="w-full gap-1"
          disabled={full}
          onClick={() => navigate('/buyin/seat')}
        >
          {table.status === 'waiting' ? 'Open this table' : 'Take a seat'}
          <ChevronRight className="h-3.5 w-3.5" />
        </Button>
      </CardContent>
    </Card>
  )
}

/* ================================================
   FLOW: Table Lobby
   SCREEN 1 of 2: Tables（桌列表）
   ------------------------------------------------
   ENTRY:  平台站「Play Poker」/ 牌桌 Leave Table
   EXIT:   桌卡「Take a seat」→ Flow ② SCREEN 1: Seat Pick
   BRANCH: 盲注级别筛选（Micro/Low/Mid，原型仅视觉，不真实过滤）；
           Mid 无桌 → SCREEN 2: Empty Filter
   STATE:  default — 桌卡 stagger 入场；cover — 首卡封面图演示
   ================================================ */
export function Screen1_Lobby() {
  const [level, setLevel] = useState<BlindLevel>('Micro')
  return (
    <LobbyShell>
      <div className="mb-5 flex flex-col gap-3">
        <div className="flex items-end justify-between">
          <div className="flex flex-col gap-1">
            <h1 className="font-heading text-2xl font-bold">Tables</h1>
            <span className="text-xs text-muted-foreground">
              Every hand provably fair — pick a table and take a seat.
            </span>
          </div>
          {/* 盲注级别筛选（原型仅视觉） */}
          <Tabs value={level} onValueChange={(v) => setLevel(v as BlindLevel)}>
            <TabsList className="glass h-8">
              {BLIND_LEVELS.map((l) => (
                <TabsTrigger key={l} value={l} className="px-3 text-xs">
                  {l}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {MOCK_LOBBY_TABLES.map((t, i) => (
          <TableCard key={t.id} table={t} index={i} />
        ))}
      </div>
    </LobbyShell>
  )
}

{/* → 桌卡「Take a seat」→ Flow ② SCREEN 1: Seat Pick */}

/* ================================================
   FLOW: Table Lobby
   SCREEN 2 of 2: Empty Filter（筛选空态）
   ------------------------------------------------
   ENTRY:  SCREEN 1 切到「Mid」级别（该级别暂无桌）
   EXIT:   「Create a table」→ 建桌流程（出原型范围）；切回其它级别 → SCREEN 1
   STATE:  empty — 空态插画位 + 建桌 CTA
   ================================================ */
export function Screen2_LobbyEmpty() {
  const [level, setLevel] = useState<BlindLevel>('Mid')
  return (
    <LobbyShell>
      <div className="mb-5 flex items-end justify-between">
        <div className="flex flex-col gap-1">
          <h1 className="font-heading text-2xl font-bold">Tables</h1>
          <span className="text-xs text-muted-foreground">
            Every hand provably fair — pick a table and take a seat.
          </span>
        </div>
        <Tabs value={level} onValueChange={(v) => setLevel(v as BlindLevel)}>
          <TabsList className="glass h-8">
            {BLIND_LEVELS.map((l) => (
              <TabsTrigger key={l} value={l} className="px-3 text-xs">
                {l}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>

      <div className="glass flex animate-in fade-in-0 zoom-in-95 flex-col items-center gap-3 rounded-xl border-dashed px-6 py-16 duration-300">
        <CircleDashed className="h-8 w-8 text-muted-foreground" />
        <span className="font-heading text-sm font-semibold">
          No {level}-stakes tables yet
        </span>
        <span className="text-xs text-muted-foreground">
          Be the first to open one — the shuffle proof starts with you.
        </span>
        <Button size="sm" className="mt-1 gap-1">
          <Plus className="h-3.5 w-3.5" /> Create a table
        </Button>
      </div>
    </LobbyShell>
  )
}

{/* → 「Create a table」→ 建桌流程（出原型范围） */}

/* ================================================
   Exit State（Flow ④）
   ✅ Success: 选中桌 → Flow ② 入座买入
   ❌ Error:   无（列表加载失败出原型范围；真实产品走骨架屏+重试）
   ↩ Abandon:  回平台站 /games；余额不足先入 Flow ② 差额买入
   ================================================ */
