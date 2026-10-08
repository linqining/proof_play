// =============================================
// FLOW: Hand Receipt (2 screens / 可分享的手牌回执)
// 黑客松演示的「真的能验证」时刻：浏览器内一键重验全部证明 → 全绿印章
// 语义纪律：绿仅在本地重验通过后点亮；金不出现（chips 是游戏积分）
// =============================================
import { useRef, useState } from 'react'
import {
  BadgeCheck,
  Check,
  CircleDashed,
  Copy,
  Layers,
  Loader2,
  Lock,
  ScrollText,
  Share2,
  Signature,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { MOCK_COMMUNITY, MOCK_PROOFS, MOCK_TABLE } from '../shared/mock-data'
import { PokerCard } from '../shared/poker-card'
import type { Card as PlayingCard, ProofKind } from '../shared/types'

const KIND_META: Record<ProofKind, { label: string; icon: typeof Layers }> = {
  shuffle: { label: 'Joint shuffle σ', icon: Layers },
  deal_encrypt: { label: 'Encrypted deal', icon: Lock },
  reveal: { label: 'Reveal token', icon: Signature },
  settle: { label: 'Settlement fact', icon: ScrollText },
}

const shortHash = (hex: string) => `${hex.slice(0, 10)}…${hex.slice(-8)}`

/** 逐条模拟验证节奏：300–600ms/条，合计 ≈2.4s */
const VERIFY_DELAYS = [350, 300, 400, 300, 350, 320, 380]

const WINNER = {
  name: 'bot-2',
  addressShort: '0xd028…c4c4',
  holeCards: [
    { rank: '9', suit: 'clubs', sealed: false },
    { rank: '9', suit: 'spades', sealed: false },
  ] as [PlayingCard, PlayingCard],
  handName: 'Two Pair',
  delta: '+200',
}
const ME = {
  name: 'You',
  addressShort: '0xf39F…2266',
  holeCards: [
    { rank: 'A', suit: 'hearts', sealed: false },
    { rank: 'K', suit: 'diamonds', sealed: false },
  ] as [PlayingCard, PlayingCard],
  handName: 'A High',
  delta: '−200',
}

function DashedRule() {
  return <div className="border-t border-dashed border-border" />
}

/** 回执内一行玩家记录（赢家/你） */
function PlayerLine({
  p,
  isWinner,
}: {
  p: typeof WINNER
  isWinner: boolean
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex flex-col">
        <span className="text-xs font-semibold">
          {p.name}
          {isWinner && (
            <span className="ml-1.5 text-[10px] font-medium text-muted-foreground">
              · winner
            </span>
          )}
        </span>
        <span className="font-mono text-[10px] text-muted-foreground">{p.addressShort}</span>
      </div>
      <div className="flex items-center gap-2">
        <div className="flex gap-1">
          {p.holeCards.map((c, i) => (
            <PokerCard key={i} card={c} size="sm" />
          ))}
        </div>
        <div className="flex w-16 flex-col items-end">
          <span className="text-[10px] text-muted-foreground">{p.handName}</span>
          <span
            className={`font-heading text-xs font-semibold ${
              isWinner ? '' : 'text-muted-foreground'
            }`}
          >
            {p.delta}
          </span>
        </div>
      </div>
    </div>
  )
}

/** 回执卡（initialVerified = 直接呈现「验证完成」态，供 Screen 2 路由） */
function ReceiptCard({ initialVerified = false }: { initialVerified?: boolean }) {
  const events = MOCK_PROOFS.events
  const [verifiedIds, setVerifiedIds] = useState<string[]>(
    initialVerified ? events.map((e) => e.id) : [],
  )
  const [running, setRunning] = useState(false)
  const [done, setDone] = useState(initialVerified)
  const [elapsed, setElapsed] = useState(initialVerified ? '2.4' : '')
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])

  const showToast = (msg: string) => {
    setToast(msg)
    timers.current.push(setTimeout(() => setToast(null), 1800))
  }

  const copyText = (text: string, key: string, toastMsg?: string) => {
    void navigator.clipboard?.writeText(text).catch(() => {})
    setCopiedKey(key)
    timers.current.push(setTimeout(() => setCopiedKey(null), 1200))
    if (toastMsg) showToast(toastMsg)
  }

  /** 「Verify all in browser」：逐条点亮（300–600ms/条），全过 → 全绿印章 */
  const startVerify = () => {
    if (running || done) return
    setRunning(true)
    const t0 = performance.now()
    let acc = 0
    events.forEach((e, i) => {
      acc += VERIFY_DELAYS[i % VERIFY_DELAYS.length]
      timers.current.push(
        setTimeout(() => {
          setVerifiedIds((prev) => [...prev, e.id])
          if (i === events.length - 1) {
            setRunning(false)
            setDone(true)
            setElapsed(((performance.now() - t0) / 1000).toFixed(1))
          }
        }, acc),
      )
    })
  }

  const nextIndex = verifiedIds.length

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-aurora p-6">
      {/* 轻量 toast（复制链接/哈希反馈） */}
      {toast && (
        <div className="glass-strong animate-in fade-in-0 slide-in-from-top-2 fixed top-4 left-1/2 z-50 -translate-x-1/2 rounded-full px-4 py-1.5 text-xs duration-300">
          {toast}
        </div>
      )}

      <div className="relative w-[430px] max-w-full">
        {/* 全绿印章：全部本地重验通过后盖章（-12°，做法同 Flow ③ AllGreen） */}
        {done && (
          <div className="animate-in zoom-in-50 absolute -top-5 -right-4 z-20 flex h-16 w-16 rotate-[-12deg] items-center justify-center rounded-full border-4 border-verification bg-verification/10 duration-300">
            <BadgeCheck className="h-8 w-8 text-verification" />
          </div>
        )}

        {/* 回执本体：纸质收据的纵向构图，玻璃质感 */}
        <div className="glass-strong flex flex-col gap-4 rounded-2xl px-6 py-6">
          {/* 标头 */}
          <div className="flex flex-col items-center gap-1 text-center">
            <span className="font-heading text-sm font-bold">
              ProofPlay <span className="text-muted-foreground">Poker</span>
            </span>
            <span className="text-[10px] tracking-[0.3em] text-muted-foreground">
              HAND RECEIPT
            </span>
            <span className="font-mono text-[11px] text-muted-foreground">
              hand #{MOCK_PROOFS.handNo} · Table {MOCK_TABLE.tableId} · 6-max
            </span>
          </div>

          <DashedRule />

          {/* 牌局摘要 */}
          <div className="flex flex-col gap-3">
            <div className="flex flex-col items-center gap-1.5">
              <span className="text-[10px] tracking-widest text-muted-foreground">
                COMMUNITY CARDS
              </span>
              <div className="flex gap-1.5">
                {MOCK_COMMUNITY.map((c, i) => (
                  <PokerCard key={i} card={c} size="sm" />
                ))}
              </div>
            </div>
            <PlayerLine p={WINNER} isWinner />
            <PlayerLine p={ME} isWinner={false} />
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>Total pot</span>
              <span className="font-heading text-sm font-bold text-foreground">400 chips</span>
            </div>
          </div>

          <DashedRule />

          {/* 完整证明事件列表（MOCK_PROOFS 7 条） */}
          <div className="flex flex-col gap-1.5">
            <span className="text-[10px] tracking-widest text-muted-foreground">
              ZK PROOF EVENTS · {events.length}
            </span>
            {events.map((e, i) => {
              const meta = KIND_META[e.kind]
              const Icon = meta.icon
              const isVerified = verifiedIds.includes(e.id)
              const isCurrent = running && i === nextIndex
              return (
                <div
                  key={e.id}
                  className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5"
                >
                  <span className="flex items-center gap-2">
                    <Icon className="h-3.5 w-3.5 text-muted-foreground" />
                    <span className="flex flex-col">
                      <span className="text-[11px] font-medium">{meta.label}</span>
                      <span className="text-[9px] text-muted-foreground">{e.actor}</span>
                    </span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {shortHash(e.commitmentHex)}
                    </span>
                    <button
                      aria-label="Copy commitment hash"
                      className="text-primary transition-colors hover:text-accent-foreground"
                      onClick={() => copyText(e.commitmentHex, e.id)}
                    >
                      {copiedKey === e.id ? (
                        <Check className="h-3 w-3" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                    </button>
                    {isVerified ? (
                      <span className="flex w-12 items-center justify-end gap-0.5 text-[10px] text-verification">
                        <BadgeCheck className="h-3.5 w-3.5" />
                        {e.durationMs}ms
                      </span>
                    ) : isCurrent ? (
                      <span className="flex w-12 items-center justify-end">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                      </span>
                    ) : (
                      <span className="flex w-12 items-center justify-end">
                        <CircleDashed className="h-3.5 w-3.5 text-muted-foreground/60" />
                      </span>
                    )}
                  </span>
                </div>
              )
            })}
          </div>

          {/* 主操作：浏览器内一键重验 */}
          {done ? (
            <div className="flex items-center justify-center gap-1.5 rounded-lg bg-verification/10 px-3 py-2 text-[11px] text-verification">
              <BadgeCheck className="h-4 w-4" />
              All {events.length} proofs verified in your browser · {elapsed}s
            </div>
          ) : (
            <Button className="w-full gap-1.5" disabled={running} onClick={startVerify}>
              {running ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Verifying {Math.min(nextIndex + 1, events.length)}/{events.length}…
                </>
              ) : (
                'Verify all in browser'
              )}
            </Button>
          )}

          <Separator />

          {/* 分享 */}
          <div className="flex flex-col gap-2">
            <Button
              variant="outline"
              size="sm"
              className="w-full gap-1.5"
              onClick={() =>
                copyText(
                  `https://play.proofplay.gg/receipt/${MOCK_PROOFS.handNo}`,
                  'share',
                  'Link copied — share this hand',
                )
              }
            >
              <Share2 className="h-3.5 w-3.5" /> Share hand
            </Button>
            <span className="text-center text-[10px] text-muted-foreground">
              Anyone with this link can re-verify every proof — no trust required.
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}

/* ================================================
   FLOW: Hand Receipt
   SCREEN 1 of 2: Receipt（回执 · 验证前默认态）
   ------------------------------------------------
   ENTRY:  Flow① S5「查看手牌凭证」/ 分享链接直达
   EXIT:   「Share hand」→ 复制链接（toast）；「Verify all」→ 本屏内状态推进
   STATE:  default — 证明列表未点亮（本地未重验）；
           verifying — 逐条点亮（300–600ms/条，总 ≈2.4s）；
           done — 全过 → 全绿印章（-12°）盖在回执右上角
   ================================================ */
export function Screen1_Receipt() {
  return <ReceiptCard />
}

{/* → 「Verify all in browser」→ 本屏 done 态（= SCREEN 2 静态呈现） */}

/* ================================================
   FLOW: Hand Receipt
   SCREEN 2 of 2: Receipt Verified（验证完成态 · 静态路由）
   ------------------------------------------------
   ENTRY:  原型导航直达（= SCREEN 1 点完 Verify all 后的稳定态）
   EXIT:   「Share hand」→ 复制链接（toast）
   STATE:  done — 7/7 绿勾 + 总耗时 + 全绿印章
   ================================================ */
export function Screen2_ReceiptVerified() {
  return <ReceiptCard initialVerified />
}

/* ================================================
   Exit State（Flow ⑤）
   ✅ Success: 7/7 本地重验通过 → 全绿印章 → 分享链接传播
   ❌ Error:   任一条重验失败 → 该条红态 + 举报入口（沿用 Flow③ fail-closed，原型未演示）
   ↩ Abandon:  不验证直接分享 —— 接收方仍可自行重验，信任不依赖本平台
   ================================================ */
