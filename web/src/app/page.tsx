"use client";

import React from "react";
import Link from "next/link";
import {
  ArrowUpDown,
  ArrowUpRight,
  Bomb,
  Building2,
  Coins,
  Cpu,
  Dice5,
  Disc,
  Flame,
  Layers,
  LayoutGrid,
  Package,
  Rocket,
  ShieldCheck,
  Spade,
  TrendingUp,
  Vault,
  Zap,
} from "lucide-react";
import { usePlatform } from "@/context/PlatformContext";
import { PlayingCard } from "@/components/ui/PlayingCard";

const ORIGINALS_CARDS = [
  {
    key: "crash",
    title: "Crash",
    subtitle: "Reverse Hash-Chain + Monad Block Salt",
    href: "/originals/crash",
    tag: "MULTIPLAYER",
    maxWin: "10,000x",
    accent: "from-[#6E54FF]/35 via-[#181F36] to-[#121622]",
    icon: TrendingUp,
  },
  {
    key: "mines",
    title: "Mines",
    subtitle: "5×5 ZK Hidden Board · Instant Cashout",
    href: "/originals/mines",
    tag: "MOST PLAYED",
    maxWin: "99% RTP",
    accent: "from-[#00D4FF]/25 via-[#181F36] to-[#121622]",
    icon: Bomb,
  },
  {
    key: "dice",
    title: "Dice",
    subtitle: "Sub-15ms Precision Roll · Auto-Burst",
    href: "/originals/dice",
    tag: "99% RTP",
    maxWin: "99.00x",
    accent: "from-[#14B8A6]/25 via-[#181F36] to-[#121622]",
    icon: Dice5,
  },
  {
    key: "plinko",
    title: "Plinko",
    subtitle: "8–16 Rows · 60fps Multi-Ball Physics",
    href: "/originals/plinko",
    tag: "1000X",
    maxWin: "1,000x",
    accent: "from-[#FF4D6D]/25 via-[#181F36] to-[#121622]",
    icon: Layers,
  },
  {
    key: "coinflip",
    title: "Coinflip",
    subtitle: "3D Metallic Streak Duel",
    href: "/originals/coinflip",
    tag: "STREAK",
    maxWin: "Unlimited",
    accent: "from-[#F5A623]/22 via-[#181F36] to-[#121622]",
    icon: Coins,
  },
  {
    key: "roulette",
    title: "X-Roulette",
    subtitle: "15-Slot Red / Black / 14x Gold Reel",
    href: "/originals/roulette",
    tag: "14X",
    maxWin: "14.00x",
    accent: "from-[#E11D48]/30 via-[#181F36] to-[#121622]",
    icon: Disc,
  },
  {
    key: "limbo",
    title: "Limbo",
    subtitle: "Target Multiplier Shot · Instant ZK Curve",
    href: "/originals/limbo",
    tag: "10000X",
    maxWin: "10,000x",
    accent: "from-[#8A73FF]/30 via-[#181F36] to-[#121622]",
    icon: Rocket,
  },
  {
    key: "keno",
    title: "Keno",
    subtitle: "Pick 1–10 Numbers · 40-Tile Risk Grid",
    href: "/originals/keno",
    tag: "RISK TIERS",
    maxWin: "1,000x",
    accent: "from-[#06B6D4]/25 via-[#181F36] to-[#121622]",
    icon: LayoutGrid,
  },
  {
    key: "towers",
    title: "Towers",
    subtitle: "9-Floor ZK Climb · Easy / Med / Hard",
    href: "/originals/towers",
    tag: "CLIMB",
    maxWin: "500x+",
    accent: "from-[#A855F7]/28 via-[#181F36] to-[#121622]",
    icon: Building2,
  },
  {
    key: "cases",
    title: "ZK Cases",
    subtitle: "Provably Fair Loot Reels · Mythic Drops",
    href: "/originals/cases",
    tag: "NEW",
    maxWin: "250x",
    accent: "from-[#6E54FF]/30 via-[#251A48] to-[#121622]",
    icon: Package,
  },
];

const CARD_GAMES_CARDS = [
  {
    key: "poker",
    title: "Texas Hold'em",
    subtitle: "9-Max Mental Poker · Encrypted Hole Cards",
    href: "/cards/poker/monad-main",
    tag: "9-MAX PVP",
    meta: "Blinds 5 / 10 MON",
    accent: "from-[#6E54FF]/30 via-[#161D33] to-[#121622]",
    icon: Spade,
  },
  {
    key: "blackjack",
    title: "ZK Blackjack",
    subtitle: "21 vs Dealer · Split, Double & Insurance",
    href: "/cards/blackjack",
    tag: "3:2 PAYOUT",
    meta: "99.5% Optimal RTP",
    accent: "from-[#00D4FF]/24 via-[#161D33] to-[#121622]",
    icon: Spade,
  },
  {
    key: "hilo",
    title: "ZK HiLo",
    subtitle: "Predict Higher or Lower · Compounding Deck",
    href: "/cards/hilo",
    tag: "STREAK",
    meta: "Cashout Anytime",
    accent: "from-[#14B8A6]/24 via-[#161D33] to-[#121622]",
    icon: ArrowUpDown,
  },
];

export default function LobbyPage() {
  const {
    receipts,
    inspectReceipt,
    vaultTvlMon,
    vaultApy,
    kellyMaxPayoutMon,
    pplayBurned,
    totalVolumeMon,
    tickers,
    setDepositModalOpen,
  } = usePlatform();

  return (
    <div className="space-y-6">
      {/* Live ZK Proof Marquee Strip */}
      <div className="rounded-xl bg-[#121622] border border-white/[0.07] py-2 px-3 overflow-hidden flex items-center gap-3">
        <span className="shrink-0 px-2 py-0.5 rounded-md bg-[#12B76A]/15 border border-[#12B76A]/35 text-[#12B76A] text-[10px] font-bold flex items-center gap-1">
          <ShieldCheck className="w-3 h-3" />
          LIVE ZK STREAM
        </span>
        <div className="overflow-hidden flex-1">
          <div className="animate-proof-marquee gap-2.5">
            {[...receipts, ...receipts].map((r, idx) => (
              <button
                key={`${r.id}-${idx}`}
                type="button"
                onClick={() => inspectReceipt(r)}
                className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[#0B0D14] hover:bg-[#1C2336] border border-white/[0.07] text-[11px] whitespace-nowrap transition-colors cursor-pointer mr-2"
              >
                <span className="font-semibold text-white">{r.gameName}</span>
                <span className="font-mono-num text-[#00D4FF] font-bold">
                  {r.multiplier.toFixed(2)}x
                </span>
                <span className="font-mono-num text-[#F5A623]">
                  {r.payoutMon.toFixed(1)} MON
                </span>
                <span className="text-[#12B76A] font-mono-num font-bold">
                  ✓ {r.proveTimeMs}ms
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Hero Bento Banner */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-8 rounded-2xl bg-gradient-to-br from-[#231C52] via-[#151A2C] to-[#111522] border border-[#6E54FF]/35 p-6 sm:p-7 flex flex-col justify-between relative overflow-hidden">
          <div className="space-y-3 max-w-2xl 2xl:pr-44 relative z-10">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#0B0D14]/80 border border-[#12B76A]/40 text-xs">
              <ShieldCheck className="w-3.5 h-3.5 text-[#12B76A]" />
              <span className="text-[#12B76A] font-bold">
                MagnetarVM 120-bit ZK + poker_protocol
              </span>
              <span className="text-[#9AA4BF]">· Settled on Monad</span>
            </div>

            <h1 className="font-display font-extrabold text-2xl sm:text-4xl tracking-tight text-white leading-[1.12]">
              Every Bet, Poker Hand & 1000x Trade —{" "}
              <span className="bg-gradient-to-r from-[#9F8BFF] via-[#00D4FF] to-[#12B76A] bg-clip-text text-transparent">
                Mathematically Proven.
              </span>
            </h1>

            <p className="text-xs sm:text-sm text-[#B4BED8] leading-relaxed max-w-xl">
              Zero black-box servers. Active seeds stay 120-bit ZK hidden while
              every payout, 9-max card shuffle, and 1000x liquidation verifies
              inside your browser in{" "}
              <span className="font-mono-num text-white font-semibold">
                ~140ms
              </span>{" "}
              via{" "}
              <span className="font-mono-num text-[#12B76A]">
                magnetar_verifier.wasm
              </span>
              .
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-6 relative z-10">
            <Link
              href="/originals/mines"
              className="px-5 py-2.5 rounded-xl bg-[#6E54FF] hover:bg-[#826BFF] text-white font-bold text-xs sm:text-sm shadow-[0_0_24px_rgba(110,84,255,0.45)] transition-all flex items-center gap-2"
            >
              <Zap className="w-4 h-4" />
              <span>Play ZK Originals</span>
            </Link>
            <Link
              href="/cards/poker/monad-main"
              className="px-4 py-2.5 rounded-xl bg-[#1C2336] hover:bg-[#26304A] border border-white/15 text-white font-bold text-xs sm:text-sm transition-colors flex items-center gap-2"
            >
              <Spade className="w-4 h-4 text-[#00D4FF]" />
              <span>9-Max Mental Poker</span>
            </Link>
            <Link
              href="/futures"
              className="px-4 py-2.5 rounded-xl bg-[#1C2336] hover:bg-[#26304A] border border-white/15 text-white font-bold text-xs sm:text-sm transition-colors flex items-center gap-2"
            >
              <Flame className="w-4 h-4 text-[#FF4D6D]" />
              <span>1000x Arena</span>
            </Link>
            <button
              type="button"
              onClick={() => setDepositModalOpen(true)}
              className="px-4 py-2.5 rounded-xl bg-[#F5A623]/15 hover:bg-[#F5A623]/25 border border-[#F5A623]/40 text-[#F5A623] font-bold text-xs sm:text-sm transition-colors cursor-pointer"
            >
              + Instant Monad Deposit
            </button>
          </div>

          {/* Decorative Floating Royal Flush Preview (non-overlapping on wide viewports) */}
          <div className="hidden 2xl:flex items-center gap-1.5 absolute right-6 top-6 opacity-90 pointer-events-none">
            <PlayingCard card="A♠" size="sm" className="-rotate-6" />
            <PlayingCard card="K♠" size="sm" className="-rotate-2" />
            <PlayingCard card="Q♥" size="sm" highlighted className="rotate-3" />
          </div>
        </div>

        {/* Right KPI & House Vault Snapshot Card */}
        <div className="xl:col-span-4 rounded-2xl bg-[#121622] border border-white/[0.08] p-5 flex flex-col justify-between space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Vault className="w-4 h-4 text-[#F5A623]" />
              <span className="font-display font-bold text-sm text-white">
                House Vault & Solvency
              </span>
            </div>
            <Link
              href="/vault"
              className="text-xs font-semibold text-[#8A73FF] hover:underline flex items-center gap-0.5"
            >
              Stake ppLP <ArrowUpRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="p-3 rounded-xl bg-[#0B0D14] border border-[#F5A623]/25">
              <div className="text-[11px] text-[#9AA4BF]">House Bankroll</div>
              <div className="font-mono-num font-bold text-base text-[#F5A623] mt-0.5">
                {vaultTvlMon.toLocaleString()} MON
              </div>
              <div className="text-[10px] font-mono-num text-[#14B8A6] mt-0.5">
                {vaultApy}% Real Yield APY
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[#0B0D14] border border-white/[0.06]">
              <div className="text-[11px] text-[#9AA4BF]">Kelly Max Win/Bet</div>
              <div className="font-mono-num font-bold text-base text-white mt-0.5">
                {kellyMaxPayoutMon.toLocaleString()} MON
              </div>
              <div className="text-[10px] text-[#636D8A] mt-0.5">
                1.5% Vault Cap in zkVM
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[#0B0D14] border border-white/[0.06]">
              <div className="text-[11px] text-[#9AA4BF]">Total ZK Volume</div>
              <div className="font-mono-num font-bold text-sm text-white mt-0.5">
                {(totalVolumeMon / 1_000_000).toFixed(2)}M MON
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[#0B0D14] border border-white/[0.06]">
              <div className="text-[11px] text-[#9AA4BF]">$PPLAY Burned</div>
              <div className="font-mono-num font-bold text-sm text-white mt-0.5">
                {Math.round(pplayBurned).toLocaleString()}
              </div>
            </div>
          </div>

          <Link
            href="/fairness"
            className="w-full py-2.5 px-3 rounded-xl bg-[#12B76A]/15 hover:bg-[#12B76A]/25 border border-[#12B76A]/35 text-[#12B76A] text-xs font-bold flex items-center justify-center gap-2 transition-colors"
          >
            <Cpu className="w-4 h-4" />
            <span>Open Browser Dual-WASM Verifier Lab</span>
          </Link>
        </div>
      </div>

      {/* Section 1: Provably Fair Originals (10 Games Bento Grid) */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display font-bold text-lg text-white">
              ProofPlay Originals{" "}
              <span className="text-xs font-mono-num text-[#8A73FF] align-middle ml-1">
                10 GAMES
              </span>
            </h2>
            <p className="text-xs text-[#9AA4BF]">
              Instant soft-confirm gameplay · Active seed hidden via MagnetarVM{" "}
              <code className="text-[#00D4FF]">SYS_HINT</code>
            </p>
          </div>
          <span className="px-2.5 py-1 rounded-lg bg-[#12B76A]/15 border border-[#12B76A]/30 text-[#12B76A] text-[11px] font-bold">
            ~65ms CPU ZK Proof / Bet
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
          {ORIGINALS_CARDS.map((g) => {
            const Icon = g.icon;
            return (
              <Link
                key={g.key}
                href={g.href}
                className={`pp-shine-card group rounded-2xl bg-gradient-to-br ${g.accent} border border-white/[0.08] hover:border-[#6E54FF]/65 p-4 flex flex-col justify-between min-h-[156px] transition-all duration-200 hover:-translate-y-1 hover:shadow-[0_12px_30px_rgba(110,84,255,0.2)]`}
              >
                <div className="flex items-center justify-between">
                  <span className="px-2 py-0.5 rounded bg-[#0B0D14]/75 text-[10px] font-mono-num font-bold text-[#00D4FF]">
                    {g.tag}
                  </span>
                  <Icon className="w-5 h-5 text-white/80 group-hover:text-[#8A73FF] group-hover:scale-110 transition-all" />
                </div>

                <div className="space-y-1 my-3">
                  <div className="font-display font-extrabold text-lg text-white flex items-center justify-between">
                    <span>{g.title}</span>
                    <ArrowUpRight className="w-4 h-4 text-[#8A73FF] opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all" />
                  </div>
                  <p className="text-[11px] text-[#9AA4BF] leading-snug">
                    {g.subtitle}
                  </p>
                </div>

                <div className="flex items-center justify-between text-[11px] pt-2 border-t border-white/[0.06]">
                  <span className="font-mono-num text-white/90 font-semibold">
                    Max {g.maxWin}
                  </span>
                  <span className="text-[#12B76A] font-bold">ZK ✓</span>
                </div>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Section 1.5: Encrypted Card Games Bento (3 Games) */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display font-bold text-lg text-white">
              ZK Encrypted Card Games{" "}
              <span className="text-xs font-mono-num text-[#00D4FF] align-middle ml-1">
                3 GAMES
              </span>
            </h2>
            <p className="text-xs text-[#9AA4BF]">
              Zero-knowledge shuffled decks · Poker, Blackjack &amp; HiLo verified in-browser
            </p>
          </div>
          <Link
            href="/cards/poker"
            className="text-xs font-semibold text-[#8A73FF] hover:underline flex items-center gap-1"
          >
            Browse Card Lobby <ArrowUpRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {CARD_GAMES_CARDS.map((c) => {
            const Icon = c.icon;
            return (
              <Link
                key={c.key}
                href={c.href}
                className={`pp-shine-card group rounded-2xl bg-gradient-to-br ${c.accent} border border-white/[0.08] hover:border-[#00D4FF]/55 p-4 flex flex-col justify-between min-h-[136px] transition-all duration-200 hover:-translate-y-1 hover:shadow-[0_12px_28px_rgba(0,212,255,0.14)]`}
              >
                <div className="flex items-center justify-between">
                  <span className="px-2 py-0.5 rounded bg-[#0B0D14]/75 text-[10px] font-mono-num font-bold text-[#00D4FF]">
                    {c.tag}
                  </span>
                  <Icon className="w-5 h-5 text-white/80 group-hover:text-[#00D4FF] group-hover:scale-110 transition-all" />
                </div>

                <div className="space-y-1 my-2.5">
                  <div className="font-display font-extrabold text-lg text-white flex items-center justify-between">
                    <span>{c.title}</span>
                    <span className="text-[11px] font-bold text-[#8A73FF] opacity-80 group-hover:opacity-100 flex items-center gap-0.5">
                      Play <ArrowUpRight className="w-3.5 h-3.5" />
                    </span>
                  </div>
                  <p className="text-[11px] text-[#9AA4BF] leading-snug">
                    {c.subtitle}
                  </p>
                </div>

                <div className="flex items-center justify-between text-[11px] pt-2 border-t border-white/[0.06]">
                  <span className="font-mono-num text-white/90 font-semibold">
                    {c.meta}
                  </span>
                  <span className="text-[#12B76A] font-bold">ZK Deck ✓</span>
                </div>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Section 2: Split Grid — PvP Mental Poker + 1000x Crypto Futures Arena */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* PvP Encrypted Card Rooms */}
        <div className="lg:col-span-6 rounded-2xl bg-[#121622] border border-white/[0.08] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-display font-bold text-base text-white flex items-center gap-2">
                <Spade className="w-4 h-4 text-[#8A73FF]" />
                PvP Mental-Poker Rooms
              </h3>
              <p className="text-xs text-[#9AA4BF]">
                Powered by <code className="text-white">poker_protocol</code> ·
                Server never sees hole cards
              </p>
            </div>
            <Link
              href="/cards/poker"
              className="px-3 py-1.5 rounded-xl bg-[#1C2336] hover:bg-[#26304A] text-xs font-bold text-white"
            >
              All Tables
            </Link>
          </div>

          <div className="space-y-2">
            {[
              {
                id: "monad-main",
                name: "Monad Metropolis #1",
                stakes: "5 / 10 MON",
                seats: "7 / 9",
                handsVerified: 1428,
              },
              {
                id: "high-roller",
                name: "Obsidian High Roller",
                stakes: "25 / 50 MON",
                seats: "5 / 9",
                handsVerified: 612,
              },
              {
                id: "micro-fast",
                name: "Turbo Grinder 6-Max",
                stakes: "1 / 2 MON",
                seats: "6 / 6",
                handsVerified: 3891,
              },
            ].map((tb) => (
              <Link
                key={tb.id}
                href={`/cards/poker/${tb.id}`}
                className="p-3 rounded-xl bg-[#0B0D14] hover:bg-[#171C2D] border border-white/[0.06] flex items-center justify-between transition-colors"
              >
                <div>
                  <div className="text-xs font-bold text-white">{tb.name}</div>
                  <div className="text-[11px] text-[#9AA4BF] font-mono-num">
                    Blinds{" "}
                    <span className="text-[#F5A623] font-semibold">
                      {tb.stakes}
                    </span>{" "}
                    · Seats {tb.seats}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="px-2 py-1 rounded bg-[#12B76A]/15 text-[#12B76A] font-mono-num text-[10px] font-bold">
                    ✓ {tb.handsVerified} Hands
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-[#6E54FF] text-white text-xs font-bold">
                    Join
                  </span>
                </div>
              </Link>
            ))}
          </div>
        </div>

        {/* 1000x Crypto Futures Live Markets */}
        <div className="lg:col-span-6 rounded-2xl bg-[#121622] border border-white/[0.08] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-display font-bold text-base text-white flex items-center gap-2">
                <Flame className="w-4 h-4 text-[#FF4D6D]" />
                1000x Crypto Futures Arena
              </h3>
              <p className="text-xs text-[#9AA4BF]">
                Zero slippage · 0% Entry Fee option · Bust price proven in
                MagnetarVM
              </p>
            </div>
            <Link
              href="/futures"
              className="px-3 py-1.5 rounded-xl bg-[#6E54FF] hover:bg-[#826BFF] text-xs font-bold text-white"
            >
              Trade 1000x
            </Link>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {(["MON", "BTC", "ETH", "SOL"] as const).map((sym) => {
              const t = tickers[sym];
              return (
                <Link
                  key={sym}
                  href={`/futures?asset=${sym}`}
                  className="p-3 rounded-xl bg-[#0B0D14] hover:bg-[#171C2D] border border-white/[0.06] flex flex-col justify-between transition-colors"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-display font-bold text-sm text-white">
                      {sym}/USD
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-[#14B8A6]/15 text-[#14B8A6] font-mono-num text-[10px] font-bold">
                      +{t.change24h}%
                    </span>
                  </div>
                  <div className="font-mono-num font-bold text-base text-white mt-2">
                    $
                    {t.price.toLocaleString("en-US", {
                      minimumFractionDigits: t.price < 20 ? 4 : 2,
                      maximumFractionDigits: t.price < 20 ? 4 : 2,
                    })}
                  </div>
                  <div className="text-[10px] text-[#636D8A] mt-1 flex items-center justify-between">
                    <span>Up to 1000x</span>
                    <span className="text-[#12B76A]">ZK Bust Proof ✓</span>
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
