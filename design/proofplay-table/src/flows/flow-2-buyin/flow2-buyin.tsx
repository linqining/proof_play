// =============================================
// FLOW: Seat & Buy-in (4 screens)
// 差异点：Monad L1Bridge.depositNative 差额买入
// 资金语义 = 香槟金 --funds-gold；验证绿只在 verified & minted 点亮
// =============================================
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  BadgeCheck,
  ChevronRight,
  CircleDashed,
  Loader2,
  Minus,
  Plus,
  ShieldQuestion,
  X,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import {
  MOCK_BUYIN,
  MOCK_DEPOSIT_PENDING,
  MOCK_ME,
  MOCK_TABLE,
  fmt,
  seatedMock,
} from '../shared/mock-data'
import type { WalletTxPhase } from '../shared/types'

/** 背景：暗化的牌桌（覆盖层下透出） */
function DimmedTable() {
  const seats = seatedMock()
  seats[0] = { ...seats[0], player: null }
  return (
    <div className="pointer-events-none absolute inset-0 opacity-40 blur-[2px]">
      <div className="flex min-h-screen flex-col items-center justify-center gap-3">
        <div className="glass relative flex h-64 w-[720px] items-center justify-center rounded-[999px]">
          <span className="text-xs text-muted-foreground">
            Table {MOCK_TABLE.tableId}
          </span>
        </div>
      </div>
    </div>
  )
}

/** 居中玻璃单据容器 */
function Sheet({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-screen items-center justify-center p-6">
      <DimmedTable />
      <Card className="glass-strong relative z-10 w-[400px] rounded-2xl">{children}</Card>
    </div>
  )
}

function SheetHeader({ title, onClose }: { title: string; onClose?: boolean }) {
  return (
    <div className="flex items-center justify-between px-5 pt-5">
      <span className="font-heading text-sm font-semibold">{title}</span>
      {onClose && (
        <Button variant="ghost" size="icon" className="h-6 w-6">
          <X className="h-3.5 w-3.5" />
        </Button>
      )}
    </div>
  )
}

/* ================================================
   FLOW: Seat & Buy-in
   SCREEN 1 of 4: Seat Pick（选座）
   ------------------------------------------------
   ENTRY:  牌桌空位「Sit Down」点击（Flow① S1）
   EXIT:   座位选中 → SCREEN 2: Buyin Sheet
   BRANCH: 取消 → 回牌桌（座位保留空位）
   STATE:  hover — 空位放大呼吸；selected — 高亮锁定 SEAT n
   ================================================ */
export function Screen1_SeatPick() {
  const navigate = useNavigate()
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center gap-6 bg-background">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <CircleDashed className="h-4 w-4 animate-spin text-primary" />
        已锁定 SEAT 1 · Table {MOCK_TABLE.tableId}
      </div>
      <div className="glass flex h-40 w-40 flex-col items-center justify-center gap-2 rounded-3xl ring-2 ring-primary">
        <span className="text-[10px] tracking-widest text-muted-foreground">SEAT 1</span>
        <span className="font-heading text-2xl font-bold text-primary">1,000–10,000</span>
        <span className="text-[10px] text-muted-foreground">买入区间 · 步进 1,000</span>
      </div>
      <Button className="gap-1" onClick={() => navigate('/buyin/sheet')}>
        打开买入单据 <ChevronRight className="h-4 w-4" />
      </Button>
    </div>
  )
}

{/* → 「打开买入单据」→ SCREEN 2: Buyin Sheet */}

/* ================================================
   FLOW: Seat & Buy-in
   SCREEN 2 of 4: Buyin Sheet（买入单据）
   ------------------------------------------------
   ENTRY:  SEAT 1 锁定 → 打开单据
   EXIT:   「入座」→ SCREEN 3: Wallet Confirm
   BRANCH: 取消 → 回牌桌；余额不足 → 本屏 error 态
   STATE:  default — 金额=min；filled — 金额合法，CTA enabled；
           error — 超余额/低于最小买入，CTA disabled + 原因
   ================================================ */
export function Screen2_BuyinSheet() {
  const navigate = useNavigate()
  const [amount, setAmount] = useState(MOCK_BUYIN.min)
  const insufficient = amount > MOCK_BUYIN.monBalance * 1000 + MOCK_BUYIN.noteChips
  const belowMin = amount < MOCK_BUYIN.min
  const invalid = insufficient || belowMin
  const shortfall = Math.max(0, amount - MOCK_BUYIN.noteChips)
  return (
    <Sheet>
      <SheetHeader title="BUY-IN · 链上托管" onClose />
      <CardContent className="flex flex-col gap-3 p-5">
        {/* 余额区（资金语义 = 金） */}
        <div className="flex items-center justify-between text-xs">
          <span className="text-muted-foreground">钱包地址</span>
          <span className="font-heading">{MOCK_ME.addressShort}</span>
        </div>
        <div className="flex items-center justify-between text-xs">
          <span className="text-muted-foreground">MON 余额</span>
          <span className="font-heading text-funds-gold">
            {MOCK_BUYIN.monBalance.toLocaleString()} MON
          </span>
        </div>
        <div className="flex items-center justify-between text-xs">
          <span className="text-muted-foreground">可购筹码（note）</span>
          <span className="font-heading">{fmt(MOCK_BUYIN.noteChips)}</span>
        </div>

        <Separator />

        {/* 金额步进 */}
        <div className="flex flex-col gap-2">
          <span className="text-[10px] tracking-widest text-muted-foreground">
            买入金额（chips）
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="icon"
              className="h-9 w-9"
              onClick={() => setAmount((a) => Math.max(MOCK_BUYIN.min, a - MOCK_BUYIN.step))}
            >
              <Minus className="h-4 w-4" />
            </Button>
            <Input
              className="text-center font-heading text-lg"
              value={fmt(amount)}
              readOnly
            />
            <Button
              variant="outline"
              size="icon"
              className="h-9 w-9"
              onClick={() => setAmount((a) => Math.min(MOCK_BUYIN.max, a + MOCK_BUYIN.step))}
            >
              <Plus className="h-4 w-4" />
            </Button>
          </div>
          {/* STATE: error — 余额不足 */}
          {invalid && (
            <Badge variant="destructive" className="w-fit text-[10px]">
              余额不足：请降低买入额或先充值 MON
            </Badge>
          )}
        </div>

        <Separator />

        {/* 差额上链提示（Monad 差异点） */}
        <div className="rounded-lg bg-muted px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
          {shortfall > 0 ? (
            <>
              差额 <span className="font-heading text-funds-gold">{fmt(shortfall)}</span> chips
              将经 <span className="font-medium text-foreground">L1Bridge.depositNative</span>{' '}
              锁仓上链，服务端核验回执后铸筹码；已有 note 余额优先抵扣，零多余交易。
            </>
          ) : (
            <>note 余额已覆盖买入额，本笔零链上交易，直接入座。</>
          )}
        </div>

        <Button disabled={invalid} className="mt-1" onClick={() => navigate('/buyin/confirm')}>
          入座（确认 {fmt(amount)} chips）
        </Button>
        <p className="text-center text-[10px] leading-relaxed text-muted-foreground">
          入座即锁定买入，回执核验通过前不扣款。真实资金，请二次确认。
        </p>
      </CardContent>
    </Sheet>
  )
}

{/* → 「入座」→ SCREEN 3: Wallet Confirm */}
{/* → 「取消/关闭」→ 回牌桌（座位保留） */}

/* ================================================
   FLOW: Seat & Buy-in
   SCREEN 3 of 4: Wallet Confirm（钱包确认与链上核验）
   ------------------------------------------------
   ENTRY:  买入单据确认
   EXIT:   verified → SCREEN 4: Seated；rejected/failed → SCREEN 2（带错误原因）
   STATE:  confirming — 钱包弹窗等待；pending — 已广播；
           verifying — 服务端回执+事件核验；verified — 成功；
           error — rejected（用户拒绝）/ failed（revert 或核验失败）
   ================================================ */
export function Screen3_WalletConfirm() {
  const navigate = useNavigate()
  const [phase, setPhase] = useState<WalletTxPhase>('verifying')
  const tx = MOCK_DEPOSIT_PENDING
  const steps: { key: WalletTxPhase; label: string }[] = [
    { key: 'confirming', label: '钱包签名' },
    { key: 'pending', label: '交易广播' },
    { key: 'verifying', label: '回执与事件核验' },
    { key: 'verified', label: '筹码到账' },
  ]
  const idx = steps.findIndex((s) => s.key === phase)
  const failed = phase === 'rejected' || phase === 'failed'
  return (
    <Sheet>
      <SheetHeader title="链上买入确认" onClose />
      <CardContent className="flex flex-col gap-4 p-5">
        <div className="flex flex-col items-center gap-2 py-2">
          {failed ? (
            <ShieldQuestion className="h-8 w-8 text-destructive" />
          ) : phase === 'verified' ? (
            <BadgeCheck className="h-8 w-8 text-verification" />
          ) : (
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
          )}
          <div className="font-heading text-sm font-semibold">
            {phase === 'confirming' && '请在钱包中确认签名…'}
            {phase === 'pending' && '交易已广播，等待出块…'}
            {phase === 'verifying' && '服务端核验回执与 DepositInitiated 事件…'}
            {phase === 'verified' && '已验证并铸造筹码'}
            {phase === 'rejected' && '你在钱包中拒绝了本次签名'}
            {phase === 'failed' && (tx.phase === 'failed' ? '交易失败或核验未通过' : '')}
          </div>
        </div>

        {/* 四步进度 */}
        <div className="flex items-center justify-between">
          {steps.map((s, i) => (
            <div key={s.key} className="flex flex-1 flex-col items-center gap-1">
              <span
                className={`flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-semibold ${
                  failed && i === idx
                    ? 'bg-destructive text-white'
                    : i < idx || phase === 'verified'
                      ? 'bg-verification text-white'
                      : i === idx
                        ? 'bg-primary text-white'
                        : 'bg-muted text-muted-foreground'
                }`}
              >
                {i + 1}
              </span>
              <span className="text-center text-[9px] leading-tight text-muted-foreground">
                {s.label}
              </span>
            </div>
          ))}
        </div>

        {/* 链上凭证（截断哈希 + 事件名） */}
        <div className="rounded-lg bg-muted px-3 py-2 font-mono text-[10px] leading-relaxed text-muted-foreground">
          <div className="truncate">tx {tx.hash}</div>
          <div>call L1Bridge.depositNative({MOCK_ME.addressShort})</div>
          <div className="text-funds-gold">
            value {(tx.shortfallChips / 1000).toFixed(3)} MON → {fmt(tx.shortfallChips)} chips
          </div>
        </div>

        {/* 原型演示推进：真实产品由服务端核验事件自动驱动此状态机 */}
        {phase === 'verifying' && (
          <Button
            variant="ghost"
            size="sm"
            className="w-full text-[11px] text-muted-foreground"
            onClick={() => setPhase('verified')}
          >
            演示 · 模拟核验通过
          </Button>
        )}
        {phase === 'verified' && (
          <Button className="w-full gap-1" onClick={() => navigate('/buyin/seated')}>
            进入座位 <ChevronRight className="h-4 w-4" />
          </Button>
        )}
        {failed && (
          <Button variant="outline" className="w-full" onClick={() => navigate('/buyin/sheet')}>
            返回单据修改
          </Button>
        )}
      </CardContent>
    </Sheet>
  )
}

{/* → verified → SCREEN 4: Seated */}
{/* → rejected / failed → SCREEN 2（错误原因回填） */}

/* ================================================
   FLOW: Seat & Buy-in
   SCREEN 4 of 4: Seated（入座成功）
   ------------------------------------------------
   ENTRY:  服务端 verified & minted
   EXIT:   「就座等待」→ Flow① Screen 1（Waiting，已在座）
   STATE:  default — 座位点亮 + chips 到账
   ================================================ */
export function Screen4_Seated() {
  const navigate = useNavigate()
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center gap-5 bg-background">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <BadgeCheck className="h-4 w-4 text-verification" />
        monad deposit verified &amp; minted
      </div>
      <Card className="glass-strong w-40 ring-2 ring-verification">
        <CardContent className="flex flex-col items-center gap-1 p-4">
          <span className="text-[10px] tracking-widest text-muted-foreground">SEAT 1</span>
          <span className="font-heading text-lg font-bold">{MOCK_ME.name}</span>
          <span className="text-[10px] text-muted-foreground">{MOCK_ME.addressShort}</span>
          <Separator className="my-1" />
          <span className="font-heading text-sm font-semibold text-funds-gold">
            {fmt(2_000)} chips
          </span>
        </CardContent>
      </Card>
      <Button className="gap-1" onClick={() => navigate('/loop/waiting')}>
        就座等待开局 <ChevronRight className="h-4 w-4" />
      </Button>
      <span className="text-[10px] text-muted-foreground">
        下一手开始时自动参与联合洗牌
      </span>
    </div>
  )
}

{/* → 「就座等待开局」→ Flow① Screen 1: Waiting（已在座） */}

/* ================================================
   Exit State（Flow ②）
   ✅ Success: 回执核验通过 → note 铸造 → 座位点亮 → 进 Waiting
   ❌ Error:   钱包拒绝（返回单据，原因=拒绝）/ revert 或核验失败（fail-closed，金额不扣）
   ↩ Abandon:  关单据 → 座位保留空位，无任何链上动作
   ================================================ */
