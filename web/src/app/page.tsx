"use client";

import React from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Cpu,
  Flame,
  ShieldCheck,
  Spade,
  Vault,
  Zap,
} from "lucide-react";
import { usePlatform } from "@/context/PlatformContext";
import { BrandLogo } from "@/components/ui/BrandLogo";
import { ChipStack3D } from "@/components/ui/ChipStack3D";
import { GameArtwork } from "@/components/ui/GameArtwork";

const ORIGINALS_CARDS = [
  {
    key: "mines",
    title: "Mental Mines",
    subtitle: "Gls254 Dual-Blind Shuffle · DLEQ Reveal",
    href: "/originals/mines",
    tag: "GLS254 MPC",
    maxWin: "99% RTP",
  },
  {
    key: "crash",
    title: "Crash",
    subtitle: "Reverse Hash-Chain + Monad Block Salt",
    href: "/originals/crash",
    tag: "MULTIPLAYER",
    maxWin: "10,000x",
  },
  {
    key: "plinko",
    title: "Plinko",
    subtitle: "8–16 Rows · 60fps Multi-Ball Physics",
    href: "/originals/plinko",
    tag: "1000X",
    maxWin: "1,000x",
  },
  {
    key: "dice",
    title: "Dice",
    subtitle: "Sub-15ms Precision Roll · Auto-Burst",
    href: "/originals/dice",
    tag: "99% RTP",
    maxWin: "99.00x",
  },
  {
    key: "coinflip",
    title: "Coinflip",
    subtitle: "3D Brass & Carbon Streak Duel",
    href: "/originals/coinflip",
    tag: "STREAK",
    maxWin: "Unlimited",
  },
  {
    key: "roulette",
    title: "X-Roulette",
    subtitle: "15-Slot Crimson / Ink / 14x Brass Reel",
    href: "/originals/roulette",
    tag: "14X",
    maxWin: "14.00x",
  },
  {
    key: "limbo",
    title: "Limbo",
    subtitle: "Target Multiplier Shot · Instant ZK Curve",
    href: "/originals/limbo",
    tag: "10000X",
    maxWin: "10,000x",
  },
  {
    key: "keno",
    title: "Keno",
    subtitle: "Pick 1–10 Numbers · 40-Tile Risk Grid",
    href: "/originals/keno",
    tag: "40-TILE",
    maxWin: "1,000x",
  },
  {
    key: "towers",
    title: "Towers",
    subtitle: "9-Floor ZK Climb · Easy / Med / Hard",
    href: "/originals/towers",
    tag: "9 FLOORS",
    maxWin: "500x+",
  },
  {
    key: "cases",
    title: "ZK Cases",
    subtitle: "Provably Fair Loot Reels · Mythic Drops",
    href: "/originals/cases",
    tag: "LOOT REEL",
    maxWin: "250x",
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
    chipAmount: 250,
  },
  {
    key: "blackjack",
    title: "ZK Blackjack",
    subtitle: "21 vs Dealer · Split, Double & Insurance",
    href: "/cards/blackjack",
    tag: "3:2 PAYOUT",
    meta: "99.5% Optimal RTP",
    chipAmount: 100,
  },
  {
    key: "hilo",
    title: "ZK HiLo",
    subtitle: "Predict Higher or Lower · Compounding Deck",
    href: "/cards/hilo",
    tag: "STREAK",
    meta: "Cashout Anytime",
    chipAmount: 25,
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

  const [lobbyFilter, setLobbyFilter] = React.useState<
    "all" | "originals" | "cards" | "futures"
  >("all");
  const latestReceipt = receipts[0];

  return (
    <div className="space-y-6">
      {/* Live ZK Proof Ledger Ticker */}
      <div className="pp-surface rounded-xl py-2 px-3 overflow-hidden flex items-center gap-3">
        <span
          style={{
            backgroundColor: "var(--semantic-verified-bg)",
            borderColor: "var(--semantic-verified-border)",
            color: "var(--semantic-verified)",
          }}
          className="shrink-0 px-2.5 py-0.5 rounded-md border text-[10px] font-mono-num font-bold tracking-wider flex items-center gap-1.5"
        >
          <ShieldCheck className="w-3 h-3" />
          LIVE ZK LEDGER
        </span>
        <div className="overflow-hidden flex-1">
          <div className="animate-proof-marquee gap-2.5">
            {[...receipts, ...receipts].map((r, idx) => (
              <button
                key={`${r.id}-${idx}`}
                type="button"
                onClick={() => inspectReceipt(r)}
                className="pp-well inline-flex items-center gap-2 px-2.5 py-1 rounded-lg hover:border-[var(--border-strong)] text-[11px] whitespace-nowrap transition-colors cursor-pointer mr-2"
              >
                <span className="font-semibold text-[var(--text-primary)]">
                  {r.gameName}
                </span>
                <span className="font-mono-num text-[var(--text-secondary)] font-bold">
                  {r.multiplier.toFixed(2)}x
                </span>
                <span
                  style={{ color: "var(--semantic-gold)" }}
                  className="font-mono-num font-semibold"
                >
                  {r.payoutMon.toFixed(1)} MON
                </span>
                <span
                  style={{ color: "var(--semantic-verified)" }}
                  className="font-mono-num font-bold"
                >
                  ✓ {r.proveTimeMs}ms
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Hero Editorial Ledger + House Solvency */}
      <div className="grid grid-cols-1 2xl:grid-cols-12 gap-4">
        <div className="2xl:col-span-8 pp-panel pp-ledger-grid rounded-2xl p-6 sm:p-7 flex flex-col justify-between relative overflow-hidden">
          <BrandLogo
            variant="emboss"
            size={180}
            className="text-[var(--text-primary)] opacity-[0.03] absolute -right-6 -bottom-8 pointer-events-none"
          />

          <div className="grid grid-cols-1 2xl:grid-cols-12 gap-6 items-start relative z-10">
            <div className="2xl:col-span-7 space-y-3.5">
              <div className="pp-well inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs">
                <ShieldCheck
                  style={{ color: "var(--semantic-verified)" }}
                  className="w-3.5 h-3.5"
                />
                <span
                  style={{ color: "var(--semantic-verified)" }}
                  className="font-bold"
                >
                  MagnetarVM 120-bit ZK + poker_protocol
                </span>
                <span className="text-[var(--text-secondary)]">
                  · Anti-Abort Bonded
                </span>
              </div>

              <h1 className="font-display font-extrabold text-2xl sm:text-4xl tracking-tight text-[var(--text-primary)] leading-[1.1]">
                The game proves itself.{" "}
                <span
                  style={{ color: "var(--brand-accent)" }}
                  className="block sm:inline"
                >
                  Every round, proven.
                </span>
              </h1>

              <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed max-w-xl">
                Zero black-box servers and zero abort censorship. Active boards
                stay encrypted via{" "}
                <span className="font-mono-num text-[var(--text-primary)] font-semibold">
                  Gls254Curve MPC
                </span>{" "}
                while every payout, 9-max poker hand, and 1000x liquidation
                verifies inside your browser in{" "}
                <span
                  style={{ color: "var(--semantic-verified)" }}
                  className="font-mono-num font-semibold"
                >
                  ~140ms
                </span>{" "}
                via{" "}
                <span className="font-mono-num text-[var(--text-primary)]">
                  magnetar_verifier.wasm
                </span>
                .
              </p>
            </div>

            {/* Signature Warm Ivory Paper ZK Receipt Preview */}
            {latestReceipt ? (
              <div className="2xl:col-span-5">
                <button
                  type="button"
                  onClick={() => inspectReceipt(latestReceipt)}
                  className="pp-receipt w-full rounded-xl p-3.5 text-left space-y-2 transition-transform hover:-translate-y-0.5 cursor-pointer"
                >
                  <div className="flex items-center justify-between border-b border-[var(--receipt-border)] pb-2">
                    <span className="font-mono-num text-[10px] font-bold uppercase tracking-wider text-[var(--receipt-muted)]">
                      ZK ROUND RECEIPT · {latestReceipt.id}
                    </span>
                    <span
                      style={{ color: "var(--receipt-verified)" }}
                      className="font-mono-num text-[10px] font-bold flex items-center gap-1"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      120-BIT VERIFIED
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between">
                    <div>
                      <div className="font-display font-extrabold text-sm text-[var(--receipt-fg)]">
                        {latestReceipt.gameName}
                      </div>
                      <div className="font-mono-num text-[10px] text-[var(--receipt-muted)]">
                        {latestReceipt.summaryDetail}
                      </div>
                    </div>
                    <div className="text-right">
                      <div
                        style={{ color: "var(--receipt-gold)" }}
                        className="font-mono-num font-extrabold text-sm"
                      >
                        {latestReceipt.payoutMon.toFixed(2)} MON
                      </div>
                      <div className="font-mono-num text-[10px] text-[var(--receipt-muted)]">
                        Prove {latestReceipt.proveTimeMs}ms · Audit →
                      </div>
                    </div>
                  </div>
                </button>
              </div>
            ) : null}
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 sm:gap-2.5 pt-5 sm:pt-6 relative z-10">
            <Link
              href="/originals/mines"
              className="col-span-2 sm:w-auto pp-btn-primary px-5 py-2.5 rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-2"
            >
              <Zap className="w-4 h-4" />
              <span>Play Mental Mines</span>
            </Link>
            <Link
              href="/cards/poker/monad-main"
              className="pp-btn-secondary px-3.5 sm:px-4 py-2.5 rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-1.5 sm:gap-2"
            >
              <Spade className="w-4 h-4 text-[var(--brand-accent)] shrink-0" />
              <span className="truncate">9-Max Poker</span>
            </Link>
            <Link
              href="/futures"
              className="pp-btn-secondary px-3.5 sm:px-4 py-2.5 rounded-xl font-bold text-xs sm:text-sm flex items-center justify-center gap-1.5 sm:gap-2"
            >
              <Flame
                style={{ color: "var(--semantic-danger)" }}
                className="w-4 h-4 shrink-0"
              />
              <span className="truncate">1000x Arena</span>
            </Link>
            <button
              type="button"
              onClick={() => setDepositModalOpen(true)}
              className="col-span-2 sm:w-auto pp-btn-gold px-4 py-2.5 rounded-xl font-bold text-xs sm:text-sm cursor-pointer"
            >
              + Deposit MON
            </button>
          </div>
        </div>

        {/* Right KPI & House Solvency Ledger */}
        <div className="2xl:col-span-4 pp-panel rounded-2xl p-5 flex flex-col justify-between space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Vault
                style={{ color: "var(--semantic-gold)" }}
                className="w-4 h-4"
              />
              <span className="font-display font-bold text-sm text-[var(--text-primary)]">
                House Solvency Ledger
              </span>
            </div>
            <Link
              href="/vault"
              className="text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-0.5 transition-colors"
            >
              Stake ppLP <ArrowUpRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 2xl:grid-cols-2 gap-2.5">
            <div
              style={{ borderColor: "var(--semantic-gold-border)" }}
              className="pp-well p-3 rounded-xl border"
            >
              <div className="text-[11px] text-[var(--text-secondary)]">
                House Bankroll
              </div>
              <div
                style={{ color: "var(--semantic-gold)" }}
                className="font-mono-num font-bold text-sm sm:text-base mt-0.5 truncate"
              >
                {Math.round(vaultTvlMon).toLocaleString()} MON
              </div>
              <div
                style={{ color: "var(--semantic-verified)" }}
                className="text-[10px] font-mono-num mt-0.5"
              >
                {vaultApy}% Real Yield APY
              </div>
            </div>
            <div className="pp-well p-3 rounded-xl">
              <div className="text-[11px] text-[var(--text-secondary)]">
                Kelly Max Win/Bet
              </div>
              <div className="font-mono-num font-bold text-sm sm:text-base text-[var(--text-primary)] mt-0.5 truncate">
                {Math.round(kellyMaxPayoutMon).toLocaleString()} MON
              </div>
              <div className="text-[10px] text-[var(--text-muted)] mt-0.5">
                1.5% Vault Cap in zkVM
              </div>
            </div>
            <div className="pp-well p-3 rounded-xl">
              <div className="text-[11px] text-[var(--text-secondary)]">
                Total ZK Volume
              </div>
              <div className="font-mono-num font-bold text-sm text-[var(--text-primary)] mt-0.5">
                {(totalVolumeMon / 1_000_000).toFixed(2)}M MON
              </div>
            </div>
            <div className="pp-well p-3 rounded-xl">
              <div className="text-[11px] text-[var(--text-secondary)]">
                $PPLAY Retired
              </div>
              <div className="font-mono-num font-bold text-sm text-[var(--text-primary)] mt-0.5">
                {Math.round(pplayBurned).toLocaleString()}
              </div>
            </div>
          </div>

          <Link
            href="/fairness"
            style={{
              backgroundColor: "var(--semantic-verified-bg)",
              borderColor: "var(--semantic-verified-border)",
              color: "var(--semantic-verified)",
            }}
            className="w-full py-2.5 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 hover:brightness-110 transition-all"
          >
            <Cpu className="w-4 h-4" />
            <span>Open Browser Dual-WASM Verifier Lab</span>
          </Link>
        </div>
      </div>

      {/* Tactile Category Filter Rail (Mobile & Desktop) */}
      <div className="flex items-center justify-between gap-2 overflow-x-auto no-scrollbar">
        <div className="inline-flex items-center gap-1 pp-surface p-1 rounded-xl shrink-0">
          {(
            [
              { id: "all", label: "All Arenas (14)" },
              { id: "originals", label: "Originals (10)" },
              { id: "cards", label: "Encrypted Cards (3)" },
              { id: "futures", label: "1000x Perps" },
            ] as const
          ).map((f) => {
            const active = lobbyFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setLobbyFilter(f.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                  active
                    ? "pp-btn-primary"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>

        <span
          style={{
            backgroundColor: "var(--semantic-verified-bg)",
            borderColor: "var(--semantic-verified-border)",
            color: "var(--semantic-verified)",
          }}
          className="hidden sm:inline-flex px-2.5 py-1 rounded-lg border text-[11px] font-mono-num font-bold shrink-0"
        >
          ✓ ~65ms ZK Proof / Bet
        </span>
      </div>

      {/* Section 1: Provably Fair Originals (2-Col Mobile / 5-Col Desktop Tactile Emblem Cards) */}
      {lobbyFilter === "all" || lobbyFilter === "originals" ? (
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display font-bold text-base sm:text-lg text-[var(--text-primary)]">
              ProofPlay Originals{" "}
              <span className="text-xs font-mono-num text-[var(--text-muted)] align-middle ml-1.5">
                10 GAMES
              </span>
            </h2>
            <p className="text-[11px] sm:text-xs text-[var(--text-secondary)]">
              Tactile low-latency execution · Active board hidden via MagnetarVM{" "}
              <code className="font-mono-num text-[var(--text-primary)]">
                SYS_HINT
              </code>{" "}
              &amp;{" "}
              <code className="font-mono-num text-[var(--text-primary)]">
                Gls254Curve
              </code>
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-3">
          {ORIGINALS_CARDS.map((g) => (
            <Link
              key={g.key}
              href={g.href}
              className="pp-panel pp-shine-card group rounded-2xl p-3 sm:p-4 flex flex-col justify-between min-h-[156px] sm:min-h-[184px] transition-all duration-200 hover:-translate-y-1 hover:border-[var(--border-strong)]"
            >
              <div className="flex items-start justify-between gap-1.5">
                <span className="pp-well px-1.5 sm:px-2 py-0.5 rounded text-[9px] sm:text-[10px] font-mono-num font-bold text-[var(--text-secondary)] tracking-wider truncate">
                  {g.tag}
                </span>
                <div className="pp-emblem-well w-10 h-10 sm:w-12 sm:h-12 rounded-xl p-1 sm:p-1.5 flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105">
                  <GameArtwork gameKey={g.key} className="w-full h-full" />
                </div>
              </div>

              <div className="space-y-0.5 sm:space-y-1 my-2">
                <div className="font-display font-extrabold text-sm sm:text-base text-[var(--text-primary)] flex items-center justify-between">
                  <span className="truncate">{g.title}</span>
                  <ArrowUpRight className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[var(--brand-accent)] opacity-60 sm:opacity-0 sm:-translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all shrink-0" />
                </div>
                <p className="text-[10px] sm:text-[11px] text-[var(--text-secondary)] leading-snug line-clamp-2">
                  {g.subtitle}
                </p>
              </div>

              <div className="flex items-center justify-between text-[10px] sm:text-[11px] pt-2 border-t border-[var(--border-subtle)]">
                <span className="font-mono-num text-[var(--text-primary)] font-semibold truncate">
                  {g.maxWin}
                </span>
                <span
                  style={{ color: "var(--semantic-verified)" }}
                  className="font-mono-num font-bold shrink-0"
                >
                  ZK ✓
                </span>
              </div>
            </Link>
          ))}
        </div>
      </section>
      ) : null}

      {/* Section 1.5: Encrypted Card Games (3 Felt & Emblem Cards) */}
      {lobbyFilter === "all" || lobbyFilter === "cards" ? (
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display font-bold text-base sm:text-lg text-[var(--text-primary)]">
              Encrypted Card Tables{" "}
              <span className="text-xs font-mono-num text-[var(--text-muted)] align-middle ml-1.5">
                3 TABLES
              </span>
            </h2>
            <p className="text-[11px] sm:text-xs text-[var(--text-secondary)]">
              Zero-knowledge shuffled 52-card decks · Poker, Blackjack &amp; HiLo
              verified in-browser
            </p>
          </div>
          <Link
            href="/cards/poker"
            className="text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-1 transition-colors"
          >
            Browse Card Lobby <ArrowUpRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {CARD_GAMES_CARDS.map((c) => (
            <Link
              key={c.key}
              href={c.href}
              className="pp-panel pp-shine-card group rounded-2xl p-4 flex flex-col justify-between min-h-[148px] sm:min-h-[158px] transition-all duration-200 hover:-translate-y-1 hover:border-[var(--border-strong)]"
            >
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-2">
                  <span className="pp-well px-2 py-0.5 rounded text-[10px] font-mono-num font-bold text-[var(--text-secondary)] tracking-wider">
                    {c.tag}
                  </span>
                  <ChipStack3D amountMon={c.chipAmount} size="xs" />
                </div>
                <div className="pp-emblem-well w-12 h-12 rounded-xl p-1.5 flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105">
                  <GameArtwork gameKey={c.key} className="w-full h-full" />
                </div>
              </div>

              <div className="space-y-1 my-2">
                <div className="font-display font-extrabold text-lg text-[var(--text-primary)] flex items-center justify-between">
                  <span>{c.title}</span>
                  <span className="text-[11px] font-bold text-[var(--brand-accent)] flex items-center gap-0.5">
                    Enter <ArrowUpRight className="w-3.5 h-3.5" />
                  </span>
                </div>
                <p className="text-[11px] text-[var(--text-secondary)] leading-snug">
                  {c.subtitle}
                </p>
              </div>

              <div className="flex items-center justify-between text-[11px] pt-2 border-t border-[var(--border-subtle)]">
                <span className="font-mono-num text-[var(--text-primary)] font-semibold">
                  {c.meta}
                </span>
                <span
                  style={{ color: "var(--semantic-verified)" }}
                  className="font-mono-num font-bold"
                >
                  ZK Deck ✓
                </span>
              </div>
            </Link>
          ))}
        </div>
      </section>
      ) : null}

      {/* Section 2: Split Grid — PvP Mental Poker + 1000x Crypto Futures Arena */}
      {lobbyFilter === "all" ||
      lobbyFilter === "cards" ||
      lobbyFilter === "futures" ? (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* PvP Encrypted Card Rooms */}
        <div className="lg:col-span-6 pp-panel rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-display font-bold text-base text-[var(--text-primary)] flex items-center gap-2">
                <Spade className="w-4 h-4 text-[var(--brand-accent)]" />
                PvP Mental-Poker Rooms
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                Powered by{" "}
                <code className="font-mono-num text-[var(--text-primary)]">
                  poker_protocol
                </code>{" "}
                · Server never sees hole cards
              </p>
            </div>
            <Link
              href="/cards/poker"
              className="pp-btn-secondary px-3 py-1.5 rounded-xl text-xs font-bold"
            >
              All Tables
            </Link>
          </div>

          <div className="space-y-2">
            {[
              {
                id: "monad-main",
                name: "Proof Ledger Main #1",
                stakes: "5 / 10 MON",
                seats: "7 / 9",
                handsVerified: 1428,
                chipTier: 100,
              },
              {
                id: "high-roller",
                name: "Ivory High Roller",
                stakes: "25 / 50 MON",
                seats: "5 / 9",
                handsVerified: 612,
                chipTier: 500,
              },
              {
                id: "micro-fast",
                name: "Turbo Grinder 6-Max",
                stakes: "1 / 2 MON",
                seats: "6 / 6",
                handsVerified: 3891,
                chipTier: 20,
              },
            ].map((tb) => (
              <Link
                key={tb.id}
                href={`/cards/poker/${tb.id}`}
                className="pp-well hover:border-[var(--border-strong)] p-3 rounded-xl flex items-center justify-between transition-colors"
              >
                <div className="flex items-center gap-3">
                  <ChipStack3D amountMon={tb.chipTier} size="xs" />
                  <div>
                    <div className="text-xs font-bold text-[var(--text-primary)]">
                      {tb.name}
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)] font-mono-num">
                      Blinds{" "}
                      <span
                        style={{ color: "var(--semantic-gold)" }}
                        className="font-semibold"
                      >
                        {tb.stakes}
                      </span>{" "}
                      · Seats {tb.seats}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    style={{
                      backgroundColor: "var(--semantic-verified-bg)",
                      color: "var(--semantic-verified)",
                    }}
                    className="px-2 py-1 rounded font-mono-num text-[10px] font-bold"
                  >
                    ✓ {tb.handsVerified} Hands
                  </span>
                  <span className="pp-btn-primary px-2.5 py-1 rounded-lg text-xs font-bold">
                    Join
                  </span>
                </div>
              </Link>
            ))}
          </div>
        </div>

        {/* 1000x Crypto Futures Live Markets */}
        <div className="lg:col-span-6 pp-panel rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-display font-bold text-base text-[var(--text-primary)] flex items-center gap-2">
                <Flame
                  style={{ color: "var(--semantic-danger)" }}
                  className="w-4 h-4"
                />
                1000x Crypto Futures Arena
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                Zero slippage · 0% Entry Fee option · Bust price proven in
                MagnetarVM
              </p>
            </div>
            <Link
              href="/futures"
              className="pp-btn-primary px-3 py-1.5 rounded-xl text-xs font-bold"
            >
              Trade 1000x
            </Link>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 2xl:grid-cols-2 gap-2.5">
            {(["MON", "BTC", "ETH", "SOL"] as const).map((sym) => {
              const t = tickers[sym];
              return (
                <Link
                  key={sym}
                  href={`/futures?asset=${sym}`}
                  className="pp-well hover:border-[var(--border-strong)] p-3 rounded-xl flex flex-col justify-between transition-colors"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-display font-bold text-sm text-[var(--text-primary)]">
                      {sym}/USD
                    </span>
                    <span
                      style={{
                        backgroundColor: "var(--semantic-verified-bg)",
                        color: "var(--semantic-verified)",
                      }}
                      className="px-1.5 py-0.5 rounded font-mono-num text-[10px] font-bold"
                    >
                      +{t.change24h}%
                    </span>
                  </div>
                  <div className="font-mono-num font-bold text-base text-[var(--text-primary)] mt-2">
                    $
                    {t.price.toLocaleString("en-US", {
                      minimumFractionDigits: t.price < 20 ? 4 : 2,
                      maximumFractionDigits: t.price < 20 ? 4 : 2,
                    })}
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)] mt-1 flex items-center justify-between">
                    <span>Up to 1000x</span>
                    <span
                      style={{ color: "var(--semantic-verified)" }}
                      className="font-mono-num font-semibold"
                    >
                      ZK Bust ✓
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      </div>
      ) : null}

      {/* Monochrome Settlement Infrastructure Bar */}
      <div className="pp-surface rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-num text-[var(--text-muted)]">
        <span>PROOFPLAY DUAL-ENGINE ROLLUP · MAGNETARVM RV64IM + POKER_PROTOCOL GLS254</span>
        <span>SETTLED ON MONAD · CHAIN ID 10143 · 400MS BLOCK FINALITY</span>
      </div>
    </div>
  );
}
