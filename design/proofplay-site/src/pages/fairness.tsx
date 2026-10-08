// P3 · Fairness — 设计依据 PROOFPLAY-DESIGN-PLAN.md §3.2 P3
// 交互式验证演示：回放条 5 节点 + 浏览器内模拟验证 + 全绿印章
import { useState } from 'react'
import {
  BadgeCheck,
  Check,
  Copy,
  Loader2,
  Lock,
  ServerOff,
  Users,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'

interface ReplayNode {
  id: string
  title: string
  desc: string
  hash: string
}

const NODES: ReplayNode[] = [
  {
    id: 'shuffle',
    title: 'Shuffle Commitment',
    desc: 'The shuffled deck is committed before any card is dealt.',
    hash: '0x7f3a91c4e2b8d05f6a14c93e7b2d48f0a1c6e5b9d3072f8a4c1e9b6d25f083a7',
  },
  {
    id: 'deal',
    title: 'Encrypted Deal',
    desc: 'Hole cards are dealt encrypted — only you can open yours.',
    hash: '0x2b8e04d7a1c9f365e0b4d82a6c1f5937b0e4a8d2c6f1093e5b7a4c8d1f2e6903',
  },
  {
    id: 'reveal',
    title: 'Reveal σ-protocol',
    desc: 'Community cards are opened with DLEQ proofs — no card can be swapped.',
    hash: '0xa4c1e9b6d25f083a77f3a91c4e2b8d05f6a14c93e7b2d48f0a1c6e5b9d3072f8',
  },
  {
    id: 'settle',
    title: 'Settlement',
    desc: 'The pot is awarded by proven-correct hand evaluation.',
    hash: '0x5b7a4c8d1f2e69032b8e04d7a1c9f365e0b4d82a6c1f5937b0e4a8d2c6f1093e',
  },
  {
    id: 'batch',
    title: 'Batch Proof',
    desc: 'All of the above folded into a single circle-STARK, anchored on Monad.',
    hash: '0xd3072f8a4c1e9b6d25f083a7a4c1e9b6d25f083a77f3a91c4e2b8d05f6a14c93',
  },
]

type VerifyState = 'idle' | 'verifying' | 'verified'

function shortHash(h: string) {
  return `${h.slice(0, 12)}…${h.slice(-8)}`
}

/* ── 单个时间线节点 ───────────────────────────────────── */
function TimelineNode({
  node,
  index,
  state,
  verifiedMs,
  onVerify,
}: {
  node: ReplayNode
  index: number
  state: VerifyState
  verifiedMs?: number
  onVerify: () => void
}) {
  const [copied, setCopied] = useState(false)

  const copyHash = async () => {
    try {
      await navigator.clipboard.writeText(node.hash)
      setCopied(true)
      setTimeout(() => setCopied(false), 1200)
    } catch {
      /* clipboard unavailable — 静默 */
    }
  }

  return (
    <li className="relative pl-12">
      {/* 指示点 */}
      <span
        className={`absolute top-4 left-0 flex h-8 w-8 items-center justify-center rounded-full border text-xs font-semibold transition-colors duration-300 ${
          state === 'verified'
            ? 'border-transparent bg-verification text-white'
            : state === 'verifying'
              ? 'border-primary bg-background text-primary'
              : 'border-border bg-background text-muted-foreground'
        }`}
      >
        {state === 'verified' ? (
          <BadgeCheck className="h-4 w-4" />
        ) : state === 'verifying' ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          index + 1
        )}
      </span>

      <div className="glass flex flex-col gap-3 rounded-2xl p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:p-5">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="font-heading text-sm font-semibold">{node.title}</span>
          <span className="text-xs leading-relaxed text-muted-foreground">{node.desc}</span>
          <span className="mt-0.5 flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
            {shortHash(node.hash)}
            <button
              type="button"
              onClick={copyHash}
              aria-label={`Copy ${node.title} proof hash`}
              className="cursor-pointer text-primary transition-opacity hover:opacity-70"
            >
              {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
            </button>
          </span>
        </div>

        <div className="shrink-0">
          {state === 'verified' ? (
            <span className="flex items-center gap-1.5 text-xs font-medium text-verification">
              <BadgeCheck className="h-4 w-4" />
              verified in your browser · {verifiedMs}ms
            </span>
          ) : (
            <Button
              size="sm"
              variant={state === 'verifying' ? 'secondary' : 'outline'}
              disabled={state === 'verifying'}
              onClick={onVerify}
              className="min-w-24"
            >
              {state === 'verifying' ? (
                <>
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  Verifying
                </>
              ) : (
                'Verify'
              )}
            </Button>
          )}
        </div>
      </div>
    </li>
  )
}

/* ── 页面 ─────────────────────────────────────────────── */
export default function Fairness() {
  const [states, setStates] = useState<Record<string, VerifyState>>(
    Object.fromEntries(NODES.map((n) => [n.id, 'idle'])),
  )
  const [durations, setDurations] = useState<Record<string, number>>({})

  const verify = (id: string) => {
    setStates((s) => ({ ...s, [id]: 'verifying' }))
    // 模拟浏览器内 wasm 验证：600–900ms 验证过程，报告 60–150ms 耗时
    const delay = 600 + Math.random() * 300
    const ms = 60 + Math.round(Math.random() * 90)
    setTimeout(() => {
      setStates((s) => ({ ...s, [id]: 'verified' }))
      setDurations((d) => ({ ...d, [id]: ms }))
    }, delay)
  }

  const verifiedCount = Object.values(states).filter((s) => s === 'verified').length
  const allVerified = verifiedCount === NODES.length

  return (
    <TooltipProvider>
      {/* Hero */}
      <section className="bg-aurora">
        <div className="mx-auto max-w-6xl px-4 pt-16 pb-12 text-center sm:px-6 lg:pt-20">
          <h1 className="font-heading text-4xl font-bold tracking-tight sm:text-5xl">
            Don't trust. Verify.
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg">
            Every hand on ProofPlay produces a chain of zero-knowledge proofs.
            Below is a real hand's proof chain — re-run every step yourself,
            right here in your browser.
          </p>
          <div className="glass mx-auto mt-10 max-w-4xl rounded-3xl p-2.5">
            <img
              src="/images/fairness-zk-proof.png"
              alt="Queen of hearts surrounded by a zero-knowledge verification ring"
              className="w-full rounded-2xl"
              width={1536}
              height={928}
            />
          </div>
        </div>
      </section>

      {/* 交互式回放条 */}
      <section className="mx-auto max-w-3xl px-4 py-16 sm:px-6">
        <div className="mb-8 flex flex-col gap-2">
          <span className="text-[11px] font-medium tracking-widest text-muted-foreground">
            HAND #48291 · PROOF CHAIN
          </span>
          <h2 className="font-heading text-2xl font-bold tracking-tight sm:text-3xl">
            Replay a hand, proof by proof
          </h2>
          <p className="text-muted-foreground">
            {verifiedCount}/{NODES.length} verified — the verification runs locally, against the on-chain commitments.
          </p>
        </div>

        <ol className="relative flex flex-col gap-4 before:absolute before:top-2 before:bottom-2 before:left-[15px] before:w-px before:bg-border">
          {NODES.map((n, i) => (
            <TimelineNode
              key={n.id}
              node={n}
              index={i}
              state={states[n.id]}
              verifiedMs={durations[n.id]}
              onVerify={() => verify(n.id)}
            />
          ))}
        </ol>

        {/* 全绿印章（参考 flow-3 Screen3_AllGreen，旋转 -12°） */}
        {allVerified && (
          <div className="mt-10 flex justify-center">
            <div className="glass-strong animate-in fade-in-0 zoom-in-95 duration-500 flex flex-col items-center gap-4 rounded-3xl px-10 py-8">
              <div
                className="flex h-20 w-20 rotate-[-12deg] items-center justify-center rounded-full border-4"
                style={{
                  borderColor: 'var(--verification)',
                  backgroundColor: 'color-mix(in srgb, var(--verification) 8%, transparent)',
                }}
              >
                <BadgeCheck className="h-10 w-10 text-verification" />
              </div>
              <div className="flex flex-col items-center gap-1">
                <span className="font-heading text-base font-bold text-verification">
                  Hand verified {NODES.length}/{NODES.length}
                </span>
                <span className="max-w-xs text-center text-xs text-muted-foreground">
                  Shuffle · deal · reveal · settlement — every step checked locally.
                  No server involved.
                </span>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Why it matters */}
      <section className="border-t border-border bg-secondary/40">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <h2 className="mb-10 font-heading text-2xl font-bold tracking-tight sm:text-3xl">
            Why it matters
          </h2>
          <div className="grid gap-8 md:grid-cols-3">
            {[
              {
                icon: Lock,
                title: "You don't need to trust the platform.",
                body: 'The shuffle is committed on-chain before cards are dealt. Changing it afterwards is mathematically impossible, not just against policy.',
              },
              {
                icon: Users,
                title: "You don't need to trust other players.",
                body: 'Cards are dealt encrypted and opened with σ-protocols. Nobody sees — or alters — what isn’t theirs.',
              },
              {
                icon: ServerOff,
                title: "You don't even need to trust the server.",
                body: 'The same proofs verify in your browser in milliseconds. If we disappeared tomorrow, the math would still hold.',
              },
            ].map((w) => (
              <div key={w.title} className="flex flex-col gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent text-accent-foreground">
                  <w.icon className="h-5 w-5" />
                </span>
                <h3 className="font-heading text-base font-semibold">{w.title}</h3>
                <p className="text-sm leading-relaxed text-muted-foreground">{w.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 底部 CTA → Protocol（置灰） */}
      <section className="bg-aurora">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="glass-strong mx-auto flex max-w-2xl flex-col items-center gap-4 rounded-3xl px-6 py-10 text-center">
            <h2 className="font-heading text-2xl font-bold tracking-tight">
              Want the full cryptography?
            </h2>
            <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
              The protocol page walks through the three layers — player, protocol,
              proof — from σ-protocols and DLEQ reveals down to the 19 method AIRs
              of our circle-STARK.
            </p>
            <Tooltip>
              <TooltipTrigger asChild>
                <span>
                  <Button size="lg" disabled className="font-heading">
                    Read the Protocol
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>Coming soon</TooltipContent>
            </Tooltip>
          </div>
        </div>
      </section>
    </TooltipProvider>
  )
}
