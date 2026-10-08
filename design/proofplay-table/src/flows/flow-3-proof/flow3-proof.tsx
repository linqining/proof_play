// =============================================
// FLOW: Proof Panel (4 screens / 徽标→抽屉→详情→全绿)
// 语义纪律：本 flow 是验证绿唯一大面积出现的舞台
// =============================================
import { useState } from 'react'
import {
  BadgeCheck,
  ChevronRight,
  Copy,
  Flag,
  Layers,
  Lock,
  ScrollText,
  ShieldQuestion,
  Signature,
  Timer,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import {
  MOCK_PROOFS,
} from '../shared/mock-data'
import { verifiedCount } from '../shared/types'
import type { ProofEvent, ProofKind } from '../shared/types'

const KIND_META: Record<ProofKind, { label: string; icon: typeof Layers }> = {
  shuffle: { label: '联合洗牌 σ', icon: Layers },
  deal_encrypt: { label: '发牌加密', icon: Lock },
  reveal: { label: '揭示 token', icon: Signature },
  settle: { label: '结算事实', icon: ScrollText },
}

const shortHash = (hex: string) =>
  `${hex.slice(0, 10)}…${hex.slice(-8)}`

/* ================================================
   FLOW: Proof Panel
   SCREEN 1 of 4: Badge Collapsed（收起徽标态）
   ------------------------------------------------
   ENTRY:  进入牌桌（常驻右下）
   EXIT:   点徽标 → SCREEN 2: Timeline Drawer
   STATE:  idle — 进度 n/m 绿点脉动；error — 有 failed 事件时徽标转红点
   ================================================ */
export function Screen1_ProofBadge() {
  const verified = verifiedCount(MOCK_PROOFS.events)
  const total = MOCK_PROOFS.events.length
  const hasFailed = MOCK_PROOFS.events.some((e) => e.status === 'failed')
  const allGreen = verified === total
  return (
    <div className="flex min-h-screen items-center justify-center bg-background">
      <div className="flex flex-col items-center gap-3 text-xs text-muted-foreground">
        <span>牌桌右下角常驻 ↓</span>
        <button className="glass-strong flex items-center gap-2 rounded-full px-4 py-2">
          {hasFailed ? (
            <ShieldQuestion className="h-4 w-4 text-destructive" />
          ) : (
            <BadgeCheck
              className={`h-4 w-4 ${allGreen ? 'text-verification' : 'animate-pulse text-verification'}`}
            />
          )}
          <span className="font-heading text-xs font-semibold">
            本手验证 {verified}/{total}
          </span>
          <Progress value={(verified / total) * 100} className="h-1 w-16" />
          <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
        </button>
      </div>
    </div>
  )
}

{/* → 点徽标 → SCREEN 2: Timeline Drawer */}

/* ================================================
   FLOW: Proof Panel
   SCREEN 2 of 4: Timeline Drawer（时间线抽屉）
   ------------------------------------------------
   ENTRY:  点右下徽标
   EXIT:   点单条 → SCREEN 3: Event Detail；收起 → SCREEN 1
   BRANCH: 摊牌全绿 → SCREEN 4: All Green Stamp
   STATE:  default — 逐条 verified；pending — 尾条等待；error — failed 红条+举报
   ================================================ */
export function Screen2_TimelineDrawer() {
  const [selected, setSelected] = useState<ProofEvent | null>(null)
  const verified = verifiedCount(MOCK_PROOFS.events)
  const failed = MOCK_PROOFS.events.find((e) => e.status === 'failed')
  return (
    <div className="relative min-h-screen bg-background">
      {/* 牌桌占位（抽屉下层） */}
      <div className="absolute inset-0 opacity-30" />
      <Sheet open onOpenChange={() => setSelected(null)}>
        <SheetContent side="right" className="glass-strong w-[360px] border-l">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2 font-heading text-sm">
              ZK CRYPTO EVENTS
              <Badge variant="secondary" className="text-[9px]">
                手 #{MOCK_PROOFS.handNo}
              </Badge>
            </SheetTitle>
          </SheetHeader>
          <div className="flex flex-col gap-3 px-4">
            <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
              <span>{verified}/{MOCK_PROOFS.events.length} verified</span>
              <Progress
                value={(verified / MOCK_PROOFS.events.length) * 100}
                className="h-1 flex-1"
              />
            </div>

            {/* STATE: error — fail-closed 红条 */}
            {failed && (
              <Card className="border-destructive/40 bg-destructive/5">
                <CardContent className="flex items-center justify-between p-3 text-[11px]">
                  <span className="flex items-center gap-1.5 text-destructive">
                    <ShieldQuestion className="h-3.5 w-3.5" />
                    {failed.kind} 证明校验失败
                  </span>
                  <Button variant="destructive" size="sm" className="h-6 px-2 text-[10px]">
                    <Flag className="mr-1 h-3 w-3" /> 举报
                  </Button>
                </CardContent>
              </Card>
            )}

            <ScrollArea className="h-[calc(100vh-220px)]">
              <div className="flex flex-col gap-1.5 pr-3">
                {MOCK_PROOFS.events.map((e) => {
                  const meta = KIND_META[e.kind]
                  return (
                    <button
                      key={e.id}
                      onClick={() => setSelected(e)}
                      className="glass flex items-center justify-between rounded-lg px-3 py-2 text-left transition-colors hover:bg-accent/40"
                    >
                      <span className="flex items-center gap-2">
                        {e.status === 'verified' ? (
                          <BadgeCheck className="h-4 w-4 text-verification" />
                        ) : e.status === 'failed' ? (
                          <ShieldQuestion className="h-4 w-4 text-destructive" />
                        ) : (
                          <Timer className="h-4 w-4 animate-pulse text-muted-foreground" />
                        )}
                        <span className="flex flex-col">
                          <span className="text-xs font-medium">{meta.label}</span>
                          <span className="text-[10px] text-muted-foreground">{e.actor}</span>
                        </span>
                      </span>
                      <span className="flex items-center gap-2">
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {shortHash(e.commitmentHex)}
                        </span>
                        <span
                          className={`font-heading text-[10px] ${
                            e.status === 'verified' ? 'text-verification' : 'text-muted-foreground'
                          }`}
                        >
                          {e.status === 'verified' ? `${e.durationMs}ms` : '…'}
                        </span>
                      </span>
                    </button>
                  )
                })}
              </div>
            </ScrollArea>
          </div>

          {/* 单条详情（选中即展示，返回即收起） */}
          {selected && (
            <div className="absolute inset-0 z-10 flex flex-col bg-background/80 p-4 backdrop-blur-sm">
              <div className="mb-2 flex items-center justify-between">
                <span className="font-heading text-sm font-semibold">
                  {KIND_META[selected.kind].label} · 详情
                </span>
                <Button variant="ghost" size="sm" onClick={() => setSelected(null)}>
                  返回
                </Button>
              </div>
              <Card className="glass">
                <CardContent className="flex flex-col gap-2 p-4 text-[11px]">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">发起方</span>
                    <span>{selected.actor}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">本地校验耗时</span>
                    <span className="font-heading text-verification">
                      {selected.durationMs}ms
                    </span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-muted-foreground">承诺哈希</span>
                    <span className="flex items-center gap-1 font-mono">
                      {shortHash(selected.commitmentHex)}
                      <Copy className="h-3 w-3 cursor-pointer text-primary" />
                    </span>
                  </div>
                  {selected.detail && (
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">备注</span>
                      <span>{selected.detail}</span>
                    </div>
                  )}
                  <SeparatorFallback />
                  <div className="rounded bg-muted p-2 font-mono text-[10px] text-muted-foreground">
                    {'{ "kind": "' + selected.kind + '", "verified": ' + (selected.status === 'verified') + ', "scheme": "sigma / stwo", "curved": "P-256" }'}
                  </div>
                </CardContent>
              </Card>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </div>
  )
}

function SeparatorFallback() {
  return <div className="h-px w-full bg-border" />
}

{/* → 收起抽屉 → SCREEN 1 */}

/* ================================================
   FLOW: Proof Panel
   SCREEN 3 of 4: All Green Stamp（全绿时刻）
   ------------------------------------------------
   ENTRY:  摊牌结算，本手全部 verified（Flow① S4→S5 触发）
   EXIT:   「查看手牌凭证」→ L3 凭证弹层；关闭 → SCREEN 1（下一手重置）
   STATE:  default — n/n 印章；error — 不可能（有 failed 不进此屏，走 S2 error）
   ================================================ */
export function Screen3_AllGreen() {
  const total = MOCK_PROOFS.events.length
  return (
    <div className="flex min-h-screen items-center justify-center bg-background">
      <div className="glass-strong flex flex-col items-center gap-4 rounded-3xl px-12 py-10">
        {/* 印章：旋转 -12deg 盖章（动效规范见 /动效规划） */}
        <div className="flex h-20 w-20 rotate-[-12deg] items-center justify-center rounded-full border-4 border-verification bg-verification/10">
          <BadgeCheck className="h-10 w-10 text-verification" />
        </div>
        <div className="flex flex-col items-center gap-1">
          <span className="font-heading text-base font-bold text-verification">
            本手已验证 {total}/{total}
          </span>
          <span className="text-xs text-muted-foreground">
            洗牌 · 加密 · 揭示 · 结算 —— 全部通过本地校验
          </span>
        </div>
        <Button className="gap-1">
          查看手牌凭证 <ChevronRight className="h-4 w-4" />
        </Button>
        <span className="text-[10px] text-muted-foreground">
          凭证留存链上锚点，随时回看任意历史手
        </span>
      </div>
    </div>
  )
}

{/* → 「查看手牌凭证」→ L3 凭证弹层 */}
{/* → 关闭 → SCREEN 1（下一手重置计数） */}

/* ================================================
   Exit State（Flow ③）
   ✅ Success: 全绿印章 → 凭证留存，可回看任意历史手
   ❌ Error:   单条校验失败 → 抽屉红条 + 举报 CTA（fail-closed，UI 必须诚实）
   ↩ Abandon:  收起抽屉 → 徽标后台继续计数，不打断牌局
   ================================================ */
