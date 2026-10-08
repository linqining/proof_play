// P1 · Landing — 设计依据 PROOFPLAY-DESIGN-PLAN.md §3.2 P1
// 玻璃实验室：aurora 底 + glass 浮层；验证绿仅表「已验证」
import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  ArrowRight,
  BadgeCheck,
  Check,
  Copy,
  Layers,
  ShieldCheck,
  Users,
  Zap,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Separator } from '@/components/ui/separator'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { PokerCard, type PlayingCard } from '@/components/poker-card'

const BOARD: PlayingCard[] = [
  { rank: 'A', suit: 'spades', sealed: false },
  { rank: 'K', suit: 'hearts', sealed: false },
  { rank: '10', suit: 'clubs', sealed: false },
  { rank: '7', suit: 'diamonds', sealed: false },
  { rank: '3', suit: 'spades', sealed: false },
]

const RECEIPT = {
  hand: '#48291',
  event: 'Shuffle commitment',
  hash: '0x7f3a91c4e2b8d05f6a14c93e7b2d48f0a1c6e5b9d3072f8a4c1e9b6d25f083a7',
  method: 'circle-STARK (stwo) · σ-protocol',
  curve: 'P-256',
  verifiedMs: 83,
}

const PROOF_STREAM = [
  { label: 'Shuffle #1791262433' },
  { label: 'Deal' },
  { label: 'Reveal' },
  { label: 'Settle' },
]

function shortHash(h: string) {
  return `${h.slice(0, 12)}…${h.slice(-8)}`
}

/* ── Hero ─────────────────────────────────────────────── */
function Hero() {
  const [receiptOpen, setReceiptOpen] = useState(false)
  const [copied, setCopied] = useState(false)

  const copyHash = async () => {
    try {
      await navigator.clipboard.writeText(RECEIPT.hash)
      setCopied(true)
      setTimeout(() => setCopied(false), 1200)
    } catch {
      /* clipboard unavailable — 静默 */
    }
  }

  return (
    <section className="bg-aurora">
      <div className="mx-auto max-w-6xl px-4 pt-16 pb-14 sm:px-6 lg:pt-24">
        <div className="grid items-center gap-12 lg:grid-cols-2">
          {/* 左：文案 */}
          <div className="flex flex-col items-start gap-5">
            <span className="glass inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium text-muted-foreground">
              <ShieldCheck className="h-3.5 w-3.5 text-primary" />
              Zero-knowledge proofs × Monad
            </span>
            <h1 className="font-heading text-4xl leading-[1.08] font-bold tracking-tight sm:text-5xl lg:text-6xl">
              Every hand.
              <br />
              Provably fair.
            </h1>
            <p className="max-w-md text-base leading-relaxed text-muted-foreground sm:text-lg">
              ProofPlay is an on-chain gaming platform where every shuffle, deal,
              reveal and settlement carries a zero-knowledge proof — verified in
              your browser, settled on Monad in under a second.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Button asChild size="lg" className="font-heading">
                <Link to="/#games">
                  Play Poker <ArrowRight className="ml-1 h-4 w-4" />
                </Link>
              </Button>
              <Button asChild size="lg" variant="outline" className="glass font-heading">
                <Link to="/fairness">Verify a Hand</Link>
              </Button>
            </div>
          </div>

          {/* 右：hero 主视觉 */}
          <div className="glass rounded-3xl p-2.5">
            <img
              src="/images/hero-cards-glass.png"
              alt="Glass playing cards with a verification ring"
              className="w-full rounded-2xl"
              width={1792}
              height={928}
            />
          </div>
        </div>

        {/* 迷你牌局演示：真实公共牌 + 可点开的证明回执 */}
        <div className="mt-12 flex justify-center">
          <div className="glass-strong flex flex-col items-center gap-4 rounded-3xl px-6 py-5 sm:px-10">
            <div className="flex items-center gap-3">
              <span className="text-[11px] font-medium tracking-widest text-muted-foreground">
                LIVE HAND {RECEIPT.hand} · BOARD
              </span>
              <button
                type="button"
                onClick={() => setReceiptOpen(true)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-verification px-2.5 py-0.5 text-[11px] font-semibold text-white transition-opacity duration-150 hover:opacity-85"
              >
                <BadgeCheck className="h-3.5 w-3.5" />
                Shuffle verified
              </button>
            </div>
            {/* 台面条：毛毡质感 + 真 pip 公共牌（stagger 入场） */}
            <div className="table-felt flex items-center gap-2 rounded-2xl px-5 py-4 shadow-[inset_0_1px_0_rgb(255_255_255/0.8),inset_0_-4px_10px_rgb(15_23_42/0.06)] sm:gap-3 sm:px-8">
              {BOARD.map((c, i) => (
                <PokerCard key={`${c.rank}${c.suit}`} card={c} size="lg" dealDelay={i * 80} />
              ))}
            </div>
            <span className="text-[11px] text-muted-foreground">
              Static demo — click the badge to inspect the proof receipt
            </span>
          </div>
        </div>
      </div>

      {/* 证明回执对话框 */}
      <Dialog open={receiptOpen} onOpenChange={setReceiptOpen}>
        <DialogContent className="glass-strong sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-heading">Proof Receipt · Hand {RECEIPT.hand}</DialogTitle>
            <DialogDescription>
              Re-verified locally. No server involved.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2.5 text-sm">
            <div className="flex items-center justify-between gap-4">
              <span className="text-muted-foreground">Event</span>
              <span className="font-medium">{RECEIPT.event}</span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-muted-foreground">Commitment</span>
              <span className="flex items-center gap-1.5 font-mono text-xs">
                {shortHash(RECEIPT.hash)}
                <button
                  type="button"
                  onClick={copyHash}
                  aria-label="Copy commitment hash"
                  className="cursor-pointer text-primary transition-opacity hover:opacity-70"
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
              </span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-muted-foreground">Method</span>
              <span className="font-mono text-xs">{RECEIPT.method}</span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-muted-foreground">Curve</span>
              <span className="font-mono text-xs">{RECEIPT.curve}</span>
            </div>
            <Separator />
            <div className="flex items-center gap-1.5 text-sm font-medium text-verification">
              <BadgeCheck className="h-4 w-4" />
              verified in your browser · {RECEIPT.verifiedMs}ms
            </div>
            <div className="rounded-md bg-muted p-2.5 font-mono text-[10px] leading-relaxed text-muted-foreground">
              {'{ "kind": "shuffle", "verified": true, "scheme": "sigma / stwo", "curve": "P-256" }'}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  )
}

/* ── 证明带 ───────────────────────────────────────────── */
function ProofBand() {
  return (
    <section className="border-y border-border bg-background">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-center gap-x-3 gap-y-2 px-4 py-4 sm:px-6">
        <span className="mr-2 text-[11px] font-medium tracking-widest text-muted-foreground">
          PROOF STREAM
        </span>
        {PROOF_STREAM.map((p, i) => (
          <span key={p.label} className="flex items-center gap-3">
            <span className="glass inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs text-muted-foreground">
              {p.label}
              <BadgeCheck className="h-3.5 w-3.5 text-verification" />
            </span>
            {i < PROOF_STREAM.length - 1 && (
              <span className="hidden text-border sm:inline">·</span>
            )}
          </span>
        ))}
      </div>
    </section>
  )
}

/* ── 三支柱 ───────────────────────────────────────────── */
const PILLARS = [
  {
    icon: ShieldCheck,
    title: 'Zero-Knowledge Proofs',
    body: 'Every shuffle, deal, reveal and settlement ships with a proof you can re-verify in your browser — in milliseconds.',
    link: { to: '/fairness', label: 'Explore fairness' },
  },
  {
    icon: Layers,
    title: 'Decentralized Protocol',
    body: 'A purpose-built poker protocol: 19 method AIRs, σ-protocols and DLEQ reveals. Open source, game-agnostic.',
    soon: true,
  },
  {
    icon: Zap,
    title: 'Monad Performance',
    body: 'Sub-second finality turns buy-in to seated into one smooth flow. No waiting rooms, no pending anxiety.',
    link: { to: 'https://monad.xyz', label: 'monad.xyz', external: true },
  },
]

function Pillars() {
  return (
    <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-20">
      <div className="mb-10 flex flex-col gap-2">
        <h2 className="font-heading text-2xl font-bold tracking-tight sm:text-3xl">
          Three things make ProofPlay different
        </h2>
        <p className="text-muted-foreground">
          Not slogans — mechanisms you can inspect.
        </p>
      </div>
      <div className="grid gap-5 md:grid-cols-3">
        {PILLARS.map((p) => (
          <div key={p.title} className="glass flex flex-col gap-3 rounded-2xl p-6">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent text-accent-foreground">
              <p.icon className="h-5 w-5" />
            </span>
            <h3 className="font-heading text-base font-semibold">{p.title}</h3>
            <p className="flex-1 text-sm leading-relaxed text-muted-foreground">{p.body}</p>
            {p.link ? (
              p.link.external ? (
                <a
                  href={p.link.to}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
                >
                  {p.link.label} <ArrowRight className="h-3.5 w-3.5" />
                </a>
              ) : (
                <Link
                  to={p.link.to}
                  className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
                >
                  {p.link.label} <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              )
            ) : (
              <span className="text-sm text-muted-foreground/60">Coming soon</span>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}

/* ── 游戏目录预览 ─────────────────────────────────────── */
function GamesPreview() {
  return (
    <section id="games" className="scroll-mt-20 border-t border-border bg-secondary/40">
      <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-20">
        <div className="mb-10 flex flex-col gap-2">
          <h2 className="font-heading text-2xl font-bold tracking-tight sm:text-3xl">
            One protocol, many games
          </h2>
          <p className="text-muted-foreground">
            Texas Hold'em is first. Anything with hidden information can be proven the same way.
          </p>
        </div>
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {/* 德州扑克 — 唯一可用 */}
          <div className="glass-strong group overflow-hidden rounded-2xl">
            <div className="relative">
              <img
                src="/images/cover-texas-holdem.png"
                alt="Texas Hold'em — ace and king with chips"
                className="h-44 w-full object-cover"
                width={1536}
                height={928}
              />
              <span className="absolute top-3 left-3 inline-flex items-center gap-1 rounded-full bg-verification px-2.5 py-0.5 text-[11px] font-semibold text-white">
                <BadgeCheck className="h-3.5 w-3.5" />
                Provably Fair
              </span>
            </div>
            <div className="flex flex-col gap-3 p-5">
              <div className="flex items-center justify-between">
                <h3 className="font-heading text-base font-semibold">Texas Hold'em</h3>
                <span className="text-xs text-muted-foreground">No-limit · 6-max</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Users className="h-3.5 w-3.5" />
                  12 tables live · 68 players online
                </span>
                <Button size="sm" className="font-heading">
                  Play
                </Button>
              </div>
            </div>
          </div>

          {/* Coming soon ×2 */}
          {[
            { img: '/images/cover-coming-soon-chess.png', alt: 'Coming soon — strategy game' },
            { img: '/images/cover-coming-soon-mystery.png', alt: 'Coming soon — mystery game' },
          ].map((g) => (
            <div key={g.img} className="glass relative overflow-hidden rounded-2xl">
              <img
                src={g.img}
                alt={g.alt}
                className="h-44 w-full object-cover opacity-80"
                width={1536}
                height={928}
              />
              <Badge variant="secondary" className="absolute top-3 right-3 text-[11px]">
                Protocol-ready
              </Badge>
              <div className="flex flex-col gap-3 p-5">
                <h3 className="font-heading text-base font-semibold text-muted-foreground">
                  Coming soon
                </h3>
                <p className="text-xs text-muted-foreground">
                  Same proofs, new rules. The protocol is generic — poker is only the first game.
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}

/* ── Monad 窄带（唯一使用 Monad 紫的位置） ────────────── */
function MonadBand() {
  return (
    <section className="bg-slate-900">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-center gap-x-3 gap-y-1 px-4 py-4 sm:px-6">
        <span
          className="h-2 w-2 rounded-full"
          style={{ backgroundColor: 'var(--monad-purple)' }}
        />
        <span className="font-heading text-sm font-medium text-slate-200">
          Built on <span style={{ color: 'var(--monad-purple)' }}>Monad</span>
        </span>
        <span className="text-sm text-slate-400">· Chain ID 143 · Sub-second finality</span>
      </div>
    </section>
  )
}

/* ── 页面 ─────────────────────────────────────────────── */
export default function Landing() {
  const { hash } = useLocation()
  useEffect(() => {
    if (hash === '#games') {
      // 等一帧让布局稳定
      requestAnimationFrame(() => {
        document.getElementById('games')?.scrollIntoView({ behavior: 'smooth' })
      })
    }
  }, [hash])

  return (
    <TooltipProvider>
      <Hero />
      <ProofBand />
      <Pillars />
      <GamesPreview />
      <MonadBand />
      {/* 底部 CTA */}
      <section className="bg-aurora">
        <div className="mx-auto flex max-w-6xl flex-col items-center gap-4 px-4 py-16 text-center sm:px-6">
          <h2 className="font-heading text-2xl font-bold tracking-tight sm:text-3xl">
            Sit down. The math has your back.
          </h2>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Button asChild size="lg" className="font-heading">
              <Link to="/#games">
                Play Poker <ArrowRight className="ml-1 h-4 w-4" />
              </Link>
            </Button>
            <Tooltip>
              <TooltipTrigger asChild>
                <span>
                  <Button size="lg" variant="outline" disabled className="font-heading">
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
