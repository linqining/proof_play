"use client";

import React, { use, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  CheckCircle2,
  Lock,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { BrandLogo } from "@/components/ui/BrandLogo";
import { ChipStack3D } from "@/components/ui/ChipStack3D";
import { PlayerAvatar } from "@/components/ui/PlayerAvatar";
import { PlayingCard } from "@/components/ui/PlayingCard";
import { usePlatform } from "@/context/PlatformContext";
import { hmacSha256Bytes, ProofReceipt } from "@/lib/cryptoEngine";
import { playSfx } from "@/lib/soundFx";

const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
const SUITS = ["♠", "♥", "♦", "♣"];
const FULL_DECK = RANKS.flatMap((r) => SUITS.map((s) => `${r}${s}`));

const TURN_DURATION_SEC = 15;
const RING_RADIUS = 19;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

interface PokerSeat {
  seatIndex: number;
  name: string;
  mbti: string;
  stack: number;
  bet: number;
  folded: boolean;
  cards: [string, string];
  lastAction?: string;
  isHero?: boolean;
  posStyle: string;
}

const SEAT_ANCHORS = [
  "bottom-2 left-1/2 -translate-x-1/2", // 0: Hero
  "bottom-8 left-[13%]", // 1
  "top-1/2 -translate-y-1/2 left-2.5", // 2
  "top-14 left-[7%]", // 3
  "top-2 left-[29%]", // 4
  "top-2 right-[29%]", // 5
  "top-14 right-[7%]", // 6
  "top-1/2 -translate-y-1/2 right-2.5", // 7
  "bottom-8 right-[13%]", // 8
];

const BOT_PROFILES = [
  { name: "You (Monad)", mbti: "INTJ" },
  { name: "0x82A...19C", mbti: "ENTP" },
  { name: "CipherShark", mbti: "ISTP" },
  { name: "MonadWhale", mbti: "ENTJ" },
  { name: "ZkGrinder", mbti: "INTP" },
  { name: "Ligerito_99", mbti: "ENFP" },
  { name: "0x41F...E02", mbti: "ESTP" },
  { name: "StarkAce", mbti: "INFJ" },
  { name: "BayerGroth", mbti: "ISTJ" },
];

function evaluate7CardScore(cards: string[]): { score: number; label: string } {
  const vals = cards.map((c) => {
    const rankStr = c.slice(0, -1);
    return RANKS.indexOf(rankStr) + 2;
  });
  const suits = cards.map((c) => c.slice(-1));
  const counts = new Map<number, number>();
  vals.forEach((v) => counts.set(v, (counts.get(v) || 0) + 1));

  const suitCounts = new Map<string, number>();
  suits.forEach((s) => suitCounts.set(s, (suitCounts.get(s) || 0) + 1));
  const hasFlush = Array.from(suitCounts.values()).some((cnt) => cnt >= 5);

  const uniqueDesc = Array.from(new Set(vals)).sort((a, b) => b - a);
  let straightHigh = 0;
  for (let i = 0; i <= uniqueDesc.length - 5; i++) {
    if (uniqueDesc[i] - uniqueDesc[i + 4] === 4) {
      straightHigh = uniqueDesc[i];
      break;
    }
  }
  if (
    !straightHigh &&
    uniqueDesc.includes(14) &&
    uniqueDesc.includes(5) &&
    uniqueDesc.includes(4) &&
    uniqueDesc.includes(3) &&
    uniqueDesc.includes(2)
  ) {
    straightHigh = 5;
  }

  const groups = Array.from(counts.entries()).sort(
    (a, b) => b[1] - a[1] || b[0] - a[0],
  );

  if (hasFlush && straightHigh > 0) {
    return { score: 8_000_000 + straightHigh, label: "Straight Flush" };
  }
  if (groups[0][1] === 4) {
    return {
      score: 7_000_000 + groups[0][0] * 100 + (groups[1]?.[0] || 0),
      label: "Four of a Kind",
    };
  }
  if (groups[0][1] === 3 && (groups[1]?.[1] || 0) >= 2) {
    return {
      score: 6_000_000 + groups[0][0] * 100 + groups[1][0],
      label: "Full House",
    };
  }
  if (hasFlush) {
    return { score: 5_000_000 + uniqueDesc[0] * 100, label: "Flush" };
  }
  if (straightHigh > 0) {
    return { score: 4_000_000 + straightHigh, label: "Straight" };
  }
  if (groups[0][1] === 3) {
    return { score: 3_000_000 + groups[0][0] * 100, label: "Three of a Kind" };
  }
  if (groups[0][1] === 2 && (groups[1]?.[1] || 0) === 2) {
    return {
      score: 2_000_000 + groups[0][0] * 100 + groups[1][0],
      label: "Two Pair",
    };
  }
  if (groups[0][1] === 2) {
    return {
      score: 1_000_000 + groups[0][0] * 100 + (groups[1]?.[0] || 0),
      label: "One Pair",
    };
  }
  return {
    score: uniqueDesc[0] * 100 + (uniqueDesc[1] || 0),
    label: "High Card",
  };
}

export default function PokerTablePage({
  params,
}: {
  params: Promise<{ tableId: string }>;
}) {
  const { tableId } = use(params);
  const {
    balanceMon,
    activeServerSeed,
    clientSeed,
    consumeNonce,
    recordGameSettlement,
    inspectReceipt,
  } = usePlatform();

  const [handNumber, setHandNumber] = useState<number>(4822);
  const [street, setStreet] = useState<
    "preflop" | "flop" | "turn" | "river" | "showdown"
  >("flop");
  const [deck, setDeck] = useState<string[]>(FULL_DECK);
  const [community, setCommunity] = useState<string[]>([
    "A♠",
    "J♠",
    "10♥",
    "4♣",
    "2♠",
  ]);
  const [pot, setPot] = useState<number>(65);
  const [potPulseKey, setPotPulseKey] = useState<number>(0);
  const [currentBet, setCurrentBet] = useState<number>(10);
  const [raiseAmount, setRaiseAmount] = useState<number>(30);
  const [winnerBanner, setWinnerBanner] = useState<string | null>(null);
  const [lastReceipt, setLastReceipt] = useState<ProofReceipt | null>(null);
  const [turnRemaining, setTurnRemaining] = useState<number>(TURN_DURATION_SEC);

  const [seats, setSeats] = useState<PokerSeat[]>(() =>
    BOT_PROFILES.map((p, idx) => ({
      seatIndex: idx,
      name: p.name,
      mbti: p.mbti,
      stack: idx === 0 ? 500 : 380 + idx * 45,
      bet: idx === 0 ? 10 : idx <= 4 ? 10 : 0,
      folded: idx > 4,
      cards:
        idx === 0
          ? ["K♠", "Q♠"]
          : idx === 1
            ? ["A♥", "Q♦"]
            : idx === 2
              ? ["10♠", "10♦"]
              : ["7♣", "8♣"],
      lastAction: idx === 0 ? "YOUR TURN" : idx <= 4 ? "CALL 10" : "FOLD",
      isHero: idx === 0,
      posStyle: SEAT_ANCHORS[idx],
    })),
  );

  const visibleBoard =
    street === "preflop"
      ? []
      : street === "flop"
        ? community.slice(0, 3)
        : street === "turn"
          ? community.slice(0, 4)
          : community.slice(0, 5);

  const hero = seats[0];
  const heroEval =
    visibleBoard.length >= 3
      ? evaluate7CardScore([...hero.cards, ...visibleBoard])
      : { score: 0, label: "Encrypted Pocket Cards" };

  const settleShowdown = useCallback(
    async (heroFolded: boolean, finalPot: number, heroInvested: number) => {
      setStreet("showdown");
      const activeContenders = seats
        .map((s, i) => (i === 0 && heroFolded ? { ...s, folded: true } : s))
        .filter((s) => !s.folded);

      let bestSeat = activeContenders[0];
      let bestEval = evaluate7CardScore([...bestSeat.cards, ...community]);
      for (const contender of activeContenders.slice(1)) {
        const ev = evaluate7CardScore([...contender.cards, ...community]);
        if (ev.score > bestEval.score) {
          bestSeat = contender;
          bestEval = ev;
        }
      }

      const heroWon = bestSeat.seatIndex === 0 && !heroFolded;
      const payout = heroWon ? Number((finalPot * 0.975).toFixed(2)) : 0;
      setWinnerBanner(
        `${bestSeat.name} wins ${finalPot.toFixed(1)} MON with ${bestEval.label} (${bestSeat.cards.join(" ")})`,
      );
      if (heroWon) {
        playSfx("bigwin");
      } else {
        playSfx("card", 0.85);
      }

      const receipt = await recordGameSettlement({
        domain: "cards",
        gameKey: "poker",
        gameName: `Texas Hold'em #${handNumber}`,
        wagerMon: heroInvested,
        payoutMon: payout,
        multiplier: heroInvested > 0 ? payout / heroInvested : 0,
        proofSource: "poker-mental-protocol",
        summaryDetail: `Hand #${handNumber} (${tableId}) · Board ${community.join(" ")} · ${bestSeat.name} won with ${bestEval.label}`,
      });
      setLastReceipt(receipt);
    },
    [seats, community, recordGameSettlement, handNumber, tableId],
  );

  const handleHeroAction = useCallback(
    async (action: "fold" | "call" | "raise") => {
      if (street === "showdown") return;
      if (action === "fold") {
        playSfx("card", 0.78);
        setSeats((prev) =>
          prev.map((s, i) =>
            i === 0 ? { ...s, folded: true, lastAction: "FOLD" } : s,
          ),
        );
        await settleShowdown(true, pot, Math.max(5, hero.bet));
        return;
      }

      const addedHero =
        action === "raise"
          ? Math.min(balanceMon, Math.max(10, raiseAmount))
          : Math.max(0, currentBet - hero.bet);
      const newPot = pot + addedHero + (action === "raise" ? addedHero * 2 : 10);

      playSfx(action === "raise" ? "coin" : "card");
      setPot(newPot);
      setPotPulseKey((k) => k + 1);
      setCurrentBet(0);
      setSeats((prev) =>
        prev.map((s, i) => {
          if (s.folded) return s;
          if (i === 0) {
            return {
              ...s,
              bet: 0,
              lastAction:
                action === "raise" ? `RAISE +${addedHero}` : "CHECK / CALL",
            };
          }
          return {
            ...s,
            bet: 0,
            lastAction: action === "raise" ? "CALL" : "CHECK",
          };
        }),
      );

      if (street === "preflop") {
        setStreet("flop");
        playSfx("card", 1.05);
      } else if (street === "flop") {
        setStreet("turn");
        playSfx("card", 1.12);
      } else if (street === "turn") {
        setStreet("river");
        playSfx("card", 1.2);
      } else if (street === "river") {
        await settleShowdown(false, newPot, Math.max(10, addedHero + 10));
      }
      void deck;
    },
    [
      street,
      settleShowdown,
      pot,
      hero.bet,
      balanceMon,
      raiseAmount,
      currentBet,
      deck,
    ],
  );

  const actionRef = useRef(handleHeroAction);
  actionRef.current = handleHeroAction;

  useEffect(() => {
    if (street === "showdown") {
      setTurnRemaining(TURN_DURATION_SEC);
      return;
    }
    const startTs = performance.now();
    setTurnRemaining(TURN_DURATION_SEC);
    const interval = setInterval(() => {
      const elapsed = (performance.now() - startTs) / 1000;
      const rem = Math.max(0, TURN_DURATION_SEC - elapsed);
      setTurnRemaining(rem);
      if (rem <= 0) {
        clearInterval(interval);
        void actionRef.current("call");
      }
    }, 100);
    return () => clearInterval(interval);
  }, [street, handNumber]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (street === "showdown") return;
      const targetEl = e.target as HTMLElement | null;
      if (
        targetEl &&
        (targetEl.tagName === "INPUT" ||
          targetEl.tagName === "TEXTAREA" ||
          targetEl.tagName === "SELECT" ||
          targetEl.isContentEditable)
      ) {
        return;
      }
      const key = e.key.toLowerCase();
      if (key === "f") {
        e.preventDefault();
        void handleHeroAction("fold");
      } else if (key === "c") {
        e.preventDefault();
        void handleHeroAction("call");
      } else if (key === "r") {
        e.preventDefault();
        void handleHeroAction("raise");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [street, handleHeroAction]);

  const dealNewHand = async () => {
    playSfx("card", 1.1);
    const n = consumeNonce();
    const shuffled = [...FULL_DECK];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const h = await hmacSha256Bytes(
        activeServerSeed,
        `poker:${tableId}:${clientSeed}:${n}:${i}`,
      );
      const j = ((h[0] << 8) | h[1]) % (i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

    const board = shuffled.slice(18, 23);
    setDeck(shuffled);
    setCommunity(board);
    setHandNumber((h) => h + 1);
    setStreet("preflop");
    setPot(35);
    setPotPulseKey((k) => k + 1);
    setCurrentBet(10);
    setRaiseAmount(30);
    setWinnerBanner(null);

    setSeats((prev) =>
      prev.map((s, idx) => {
        const active = idx <= 5;
        return {
          ...s,
          cards: [shuffled[idx * 2], shuffled[idx * 2 + 1]],
          folded: !active,
          bet: idx === 0 ? 5 : active ? 10 : 0,
          lastAction: idx === 0 ? "SB 5" : active ? "CALL 10" : "FOLD",
        };
      }),
    );
  };

  const timerRatio = Math.max(0, Math.min(1, turnRemaining / TURN_DURATION_SEC));
  const timerColor =
    timerRatio > 0.5 ? "#18A66A" : timerRatio > 0.25 ? "#D49A2A" : "#D94841";
  const ringOffset = RING_CIRCUMFERENCE * (1 - timerRatio);

  const PROTOCOL_STEPS = [
    { label: "9-Party Shuffle σ", active: true },
    { label: "ElGamal / RLWE Deal", active: true },
    {
      label: "Threshold DLEQ Reveal",
      active: street !== "preflop",
    },
    {
      label: "MagnetarVM Pot Settle",
      active: street === "showdown",
    },
  ];

  return (
    <div className="space-y-4">
      {/* Top Bar: Back + Mental Poker 4-Step Proof Rail */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <Link
            href="/cards/poker"
            className="pp-btn-secondary p-2 rounded-xl text-xs flex items-center gap-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Lobby</span>
          </Link>
          <div>
            <h1 className="font-display font-bold text-base sm:text-lg text-[var(--text-primary)]">
              Table: {tableId} · Hand #{handNumber}
            </h1>
            <div className="text-[11px] text-[var(--text-secondary)] font-mono-num">
              9-Max NLHE · Blinds 5/10 MON · Hero Strength:{" "}
              <span className="text-[var(--brand-accent)] font-semibold">
                {heroEval.label}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full pb-0.5 sm:pb-0 sm:flex-wrap">
          {PROTOCOL_STEPS.map((st) => (
            <span
              key={st.label}
              style={
                st.active
                  ? {
                      backgroundColor: "var(--semantic-verified-bg)",
                      borderColor: "var(--semantic-verified-border)",
                      color: "var(--semantic-verified)",
                    }
                  : undefined
              }
              className={`shrink-0 whitespace-nowrap px-2.5 py-1 rounded-lg text-[10px] font-mono-num font-bold border flex items-center gap-1 ${
                st.active ? "" : "pp-well text-[var(--text-muted)]"
              }`}
            >
              {st.active ? (
                <CheckCircle2 className="w-3 h-3" />
              ) : (
                <Lock className="w-3 h-3" />
              )}
              {st.label}
            </span>
          ))}
        </div>
      </div>

      {/* MOBILE PORTRAIT 9-MAX POKER ARENA (<768px) — Zero Seat Overlap */}
      <div className="md:hidden space-y-2.5">
        {/* 8 Opponents Compact 4x2 Grid */}
        <div className="grid grid-cols-4 gap-1.5">
          {seats.slice(1).map((seat) => {
            const showOppCards = street === "showdown" && !seat.folded;
            return (
              <div
                key={seat.seatIndex}
                className={`pp-panel rounded-xl p-1.5 flex flex-col justify-between gap-1 transition-opacity ${
                  seat.folded ? "opacity-45" : "opacity-100"
                }`}
              >
                <div className="flex items-center gap-1 min-w-0">
                  <PlayerAvatar seed={seat.name} mbti={seat.mbti} size={20} />
                  <span className="text-[10px] font-bold text-[var(--text-primary)] truncate">
                    {seat.name}
                  </span>
                </div>
                {showOppCards ? (
                  <div className="flex items-center justify-center gap-0.5 py-0.5">
                    <PlayingCard card={seat.cards[0]} size="xs" />
                    <PlayingCard card={seat.cards[1]} size="xs" />
                  </div>
                ) : null}
                <div className="flex items-center justify-between text-[9px] font-mono-num">
                  <span
                    style={{ color: "var(--semantic-gold)" }}
                    className="font-semibold"
                  >
                    {seat.stack}M
                  </span>
                  <span className="text-[var(--brand-accent)] font-bold truncate ml-1">
                    {seat.lastAction ?? ""}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Center Stitched Felt Community Board */}
        <div className="pp-felt-stage relative rounded-3xl px-3 py-5 flex flex-col items-center justify-center gap-3 overflow-hidden">
          <div className="pointer-events-none absolute inset-2.5 rounded-[20px] border border-dashed border-[rgba(243,240,231,0.16)]" />
          <BrandLogo
            variant="emboss"
            size={96}
            className="text-[#F3F0E7] opacity-[0.045] absolute pointer-events-none"
          />

          <div className="relative flex items-center gap-2 z-10">
            <ChipStack3D amountMon={pot} size="xs" />
            <div
              style={{ borderColor: "var(--semantic-gold-border)" }}
              className="pp-well px-3 py-1 rounded-full border text-[11px] font-mono-num font-bold text-[var(--text-primary)]"
            >
              POT:{" "}
              <span style={{ color: "var(--semantic-gold)" }}>
                {pot.toFixed(1)} MON
              </span>{" "}
              <span className="text-[9px] text-[var(--text-secondary)] uppercase">
                ({street})
              </span>
            </div>
          </div>

          <div className="flex items-center justify-center gap-1.5 relative z-10">
            {Array.from({ length: 5 }, (_, idx) => {
              const c = visibleBoard[idx];
              return c ? (
                <div
                  key={`m-${handNumber}-board-${idx}-${c}`}
                  className="animate-pp-deal-in"
                  style={{ animationDelay: `${idx * 75}ms` }}
                >
                  <PlayingCard card={c} size="sm" />
                </div>
              ) : (
                <PlayingCard
                  key={`m-back-${idx}`}
                  faceDown
                  size="sm"
                  className="opacity-45"
                />
              );
            })}
          </div>

          {winnerBanner ? (
            <div
              style={{
                borderColor: "var(--semantic-gold-border)",
                color: "var(--semantic-gold-bright)",
              }}
              className="pp-well px-3 py-1.5 rounded-xl border text-[11px] font-bold text-center relative z-10"
            >
              ★ {winnerBanner}
            </div>
          ) : null}
        </div>

        {/* Hero Pocket Hand + 15s Radial Timer Dock */}
        <div
          style={{
            backgroundColor: "var(--bg-elevated)",
            borderColor: "var(--brand-primary)",
          }}
          className="rounded-2xl border p-3 flex items-center justify-between gap-3 shadow-md"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {street !== "showdown" ? (
              <div className="relative w-10 h-10 shrink-0 flex items-center justify-center">
                <svg viewBox="0 0 44 44" className="w-10 h-10 -rotate-90">
                  <circle
                    cx="22"
                    cy="22"
                    r={RING_RADIUS}
                    fill="none"
                    stroke="rgba(243,240,231,0.14)"
                    strokeWidth="3.5"
                  />
                  <circle
                    cx="22"
                    cy="22"
                    r={RING_RADIUS}
                    fill="none"
                    stroke={timerColor}
                    strokeWidth="3.5"
                    strokeLinecap="round"
                    strokeDasharray={RING_CIRCUMFERENCE}
                    strokeDashoffset={ringOffset}
                  />
                </svg>
                <span
                  className="absolute font-mono-num text-[10px] font-extrabold"
                  style={{ color: timerColor }}
                >
                  {Math.ceil(turnRemaining)}s
                </span>
              </div>
            ) : (
              <PlayerAvatar seed={hero.name} mbti={hero.mbti} size={36} />
            )}

            <div className="min-w-0">
              <div className="text-xs font-bold text-[var(--text-primary)] truncate">
                {hero.name}
              </div>
              <div
                style={{ color: "var(--semantic-gold)" }}
                className="font-mono-num text-[11px] font-bold"
              >
                {balanceMon.toFixed(0)} MON
              </div>
              <div className="text-[10px] font-mono-num text-[var(--brand-accent)] font-semibold truncate">
                {heroEval.label}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <PlayingCard
              card={hero.cards[0]}
              size="sm"
              highlighted={!hero.folded}
            />
            <PlayingCard
              card={hero.cards[1]}
              size="sm"
              highlighted={!hero.folded}
            />
          </div>
        </div>
      </div>

      {/* DESKTOP/TABLET 9-Max Double-Stitched Physical Felt Stage (md+) */}
      <div className="hidden md:flex pp-panel pp-ledger-grid relative w-full min-h-[490px] sm:min-h-[540px] rounded-3xl p-4 items-center justify-center overflow-hidden">
        {/* Double-Stitched Stadium Leather Rail + Emerald Casino Felt */}
        <div className="pp-felt-stage relative w-full max-w-[920px] h-[360px] sm:h-[400px] rounded-[999px] p-4 flex flex-col items-center justify-center">
          {/* Inner Gold/Ivory Stitch Line */}
          <div className="pointer-events-none absolute inset-4 rounded-[999px] border border-dashed border-[rgba(243,240,231,0.16)]" />

          {/* Subtle Embossed Double-P Prism Center Felt Stamp */}
          <BrandLogo
            variant="emboss"
            size={140}
            className="text-[#F3F0E7] opacity-[0.045] absolute pointer-events-none"
          />

          {/* 3D Chip Stack + Pot Plaque */}
          <div className="relative mb-3 flex items-center gap-2.5 z-10">
            <ChipStack3D amountMon={pot} size="sm" />
            <div className="relative">
              {potPulseKey > 0 ? (
                <span
                  key={potPulseKey}
                  style={{ borderColor: "var(--semantic-gold)" }}
                  className="pointer-events-none absolute -inset-1.5 rounded-full border-2 animate-pp-win-burst"
                />
              ) : null}
              <div
                key={`pot-${potPulseKey}`}
                style={{ borderColor: "var(--semantic-gold-border)" }}
                className="pp-well relative px-4 py-1.5 rounded-full border text-xs font-mono-num font-bold text-[var(--text-primary)] shadow-lg"
              >
                POT:{" "}
                <span style={{ color: "var(--semantic-gold)" }}>
                  {pot.toFixed(1)} MON
                </span>{" "}
                <span className="text-[10px] text-[var(--text-secondary)] uppercase ml-1">
                  ({street})
                </span>
              </div>
            </div>
          </div>

          {/* Community 5-Card Board */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 relative z-10">
            {Array.from({ length: 5 }, (_, idx) => {
              const c = visibleBoard[idx];
              return c ? (
                <div
                  key={`${handNumber}-board-${idx}-${c}`}
                  className="animate-pp-deal-in"
                  style={{ animationDelay: `${idx * 75}ms` }}
                >
                  <PlayingCard card={c} size="md" />
                </div>
              ) : (
                <PlayingCard
                  key={`back-${idx}`}
                  faceDown
                  size="md"
                  className="opacity-45"
                />
              );
            })}
          </div>

          {winnerBanner ? (
            <div
              style={{
                borderColor: "var(--semantic-gold-border)",
                color: "var(--semantic-gold-bright)",
              }}
              className="pp-well mt-3 px-4 py-1.5 rounded-xl border text-xs font-bold text-center max-w-md animate-pp-deal-in relative z-10"
            >
              ★ {winnerBanner}
            </div>
          ) : null}
        </div>

        {/* 9 Anchored Perimeter Seats with Real 16-MBTI SVG Avatars */}
        {seats.map((seat) => {
          const showCards =
            seat.isHero || (street === "showdown" && !seat.folded);
          const heroActing = seat.isHero && street !== "showdown";

          return (
            <div
              key={seat.seatIndex}
              className={`absolute ${seat.posStyle} flex flex-col items-center gap-1 transition-opacity ${
                seat.folded ? "opacity-40" : "opacity-100"
              }`}
            >
              <div className="flex items-center -space-x-2">
                {[0, 1].map((cardIdx) => (
                  <div
                    key={`${handNumber}-${seat.seatIndex}-${cardIdx}-${showCards ? seat.cards[cardIdx] : "back"}`}
                    className="animate-pp-deal-in"
                    style={{ animationDelay: `${cardIdx * 90}ms` }}
                  >
                    <PlayingCard
                      card={seat.cards[cardIdx]}
                      faceDown={!showCards}
                      size={seat.isHero ? "sm" : "xs"}
                      highlighted={seat.isHero && !seat.folded}
                    />
                  </div>
                ))}
              </div>

              {/* Seat Plate with MBTI SVG Avatar */}
              <div
                style={
                  seat.isHero
                    ? {
                        backgroundColor: "var(--bg-elevated)",
                        borderColor: "var(--brand-primary)",
                      }
                    : undefined
                }
                className={`px-2 py-1 rounded-xl border text-[10px] shadow-lg flex items-center gap-1.5 ${
                  seat.isHero
                    ? "min-w-[136px]"
                    : "pp-panel min-w-[106px] max-w-[126px]"
                }`}
              >
                {heroActing ? (
                  <div
                    className="relative w-10 h-10 shrink-0 flex items-center justify-center"
                    title="Hero Action Clock (15s)"
                  >
                    <svg viewBox="0 0 44 44" className="w-10 h-10 -rotate-90">
                      <circle
                        cx="22"
                        cy="22"
                        r={RING_RADIUS}
                        fill="none"
                        stroke="rgba(243,240,231,0.14)"
                        strokeWidth="3.5"
                      />
                      <circle
                        cx="22"
                        cy="22"
                        r={RING_RADIUS}
                        fill="none"
                        stroke={timerColor}
                        strokeWidth="3.5"
                        strokeLinecap="round"
                        strokeDasharray={RING_CIRCUMFERENCE}
                        strokeDashoffset={ringOffset}
                        className="transition-[stroke-dashoffset,stroke] duration-100 ease-linear"
                      />
                    </svg>
                    <span
                      className="absolute font-mono-num text-[10px] font-extrabold"
                      style={{ color: timerColor }}
                    >
                      {Math.ceil(turnRemaining)}s
                    </span>
                  </div>
                ) : (
                  <PlayerAvatar
                    seed={seat.name}
                    mbti={seat.mbti}
                    size={seat.isHero ? 32 : 28}
                  />
                )}

                <div className="text-left min-w-0 flex-1">
                  <div className="flex items-center gap-1 font-bold text-[var(--text-primary)] truncate">
                    <span className="pp-well text-[8px] px-1 rounded font-mono-num text-[var(--text-secondary)]">
                      {seat.mbti}
                    </span>
                    <span className="truncate">{seat.name}</span>
                  </div>
                  <div
                    style={{ color: "var(--semantic-gold)" }}
                    className="font-mono-num text-[10px] font-semibold"
                  >
                    {seat.isHero ? balanceMon.toFixed(0) : seat.stack} MON
                  </div>
                  {seat.lastAction ? (
                    <div className="text-[9px] font-mono-num font-bold text-[var(--brand-accent)]">
                      {seat.lastAction}
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Bottom Action Control Bar */}
      <div className="pp-panel rounded-2xl p-3 sm:p-4 flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-between gap-3">
        {street !== "showdown" ? (
          <>
            <div className="grid grid-cols-3 sm:flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleHeroAction("fold")}
                className="pp-btn-secondary px-3 sm:px-4 py-2.5 rounded-xl hover:border-[var(--semantic-danger)] font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span>Fold</span>
                <kbd className="hidden sm:inline pp-well px-1.5 py-0.5 rounded text-[10px] font-mono-num text-[var(--text-secondary)]">
                  F
                </kbd>
              </button>
              <button
                type="button"
                onClick={() => handleHeroAction("call")}
                className="pp-btn-secondary px-3 sm:px-4 py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span>
                  {currentBet > hero.bet
                    ? `Call ${(currentBet - hero.bet).toFixed(0)}`
                    : "Check"}
                </span>
                <kbd className="hidden sm:inline pp-well px-1.5 py-0.5 rounded text-[10px] font-mono-num text-[var(--text-secondary)]">
                  C
                </kbd>
              </button>
              <button
                type="button"
                onClick={() => handleHeroAction("raise")}
                className="pp-btn-primary px-3 sm:px-4 py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span>Raise +{raiseAmount}</span>
                <kbd className="hidden sm:inline px-1.5 py-0.5 rounded bg-black/15 text-[10px] font-mono-num">
                  R
                </kbd>
              </button>
            </div>

            <div className="flex items-center gap-2 flex-1 sm:max-w-md">
              <input
                type="range"
                min={10}
                max={250}
                step={5}
                value={raiseAmount}
                onChange={(e) => setRaiseAmount(Number(e.target.value))}
                className="flex-1 cursor-pointer"
              />
              {[
                { label: "1/2 Pot", val: Math.max(10, Math.round(pot * 0.5)) },
                { label: "Pot", val: Math.max(15, Math.round(pot)) },
                { label: "2x Pot", val: Math.min(250, Math.round(pot * 2)) },
              ].map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    playSfx("click");
                    setRaiseAmount(p.val);
                  }}
                  className="pp-well px-2.5 py-1 rounded-lg text-[11px] font-mono-num text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </>
        ) : (
          <div className="flex items-center justify-between w-full flex-wrap gap-3">
            <button
              type="button"
              onClick={dealNewHand}
              className="pp-btn-primary px-6 py-3 rounded-xl font-display font-bold text-sm flex items-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Shuffle &amp; Deal Next Mental-Poker Hand</span>
            </button>

            {lastReceipt ? (
              <button
                type="button"
                onClick={() => inspectReceipt(lastReceipt)}
                className="pp-receipt px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer"
              >
                <ShieldCheck
                  style={{ color: "var(--receipt-verified)" }}
                  className="w-4 h-4"
                />
                <span>
                  Inspect Hand Receipt ({lastReceipt.id}) in Browser WASM →
                </span>
              </button>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
