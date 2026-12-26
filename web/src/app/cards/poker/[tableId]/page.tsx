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
  "bottom-8 left-[16%]", // 1
  "top-1/2 -translate-y-1/2 left-3", // 2
  "top-8 left-[14%]", // 3
  "top-2 left-[31%]", // 4
  "top-2 right-[31%]", // 5
  "top-8 right-[14%]", // 6
  "top-1/2 -translate-y-1/2 right-3", // 7
  "bottom-8 right-[16%]", // 8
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
      const payout = heroWon ? Number((finalPot * 0.975).toFixed(2)) : 0; // 2.5% table rake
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

  // 15s Clockwise Radial Countdown Ring on Hero's Turn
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

  // Keyboard shortcuts: F = Fold, C = Check/Call, R = Raise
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
  // 12-o'clock clockwise sweep: violet -> tangerine -> red
  const timerColor =
    timerRatio > 0.5 ? "#8A73FF" : timerRatio > 0.25 ? "#F97316" : "#FF4D6D";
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
            className="p-2 rounded-xl bg-[#161B2A] hover:bg-[#222A40] border border-white/10 text-xs text-[#9AA4BF] hover:text-white flex items-center gap-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Lobby</span>
          </Link>
          <div>
            <h1 className="font-display font-bold text-base sm:text-lg text-white">
              Table: {tableId} · Hand #{handNumber}
            </h1>
            <div className="text-[11px] text-[#9AA4BF] font-mono-num">
              9-Max NLHE · Blinds 5/10 MON · Hero Strength:{" "}
              <span className="text-[#00D4FF] font-semibold">
                {heroEval.label}
              </span>
            </div>
          </div>
        </div>

        {/* Mental Poker 4-Node Cryptographic Progress Rail */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {PROTOCOL_STEPS.map((st) => (
            <span
              key={st.label}
              className={`px-2.5 py-1 rounded-lg text-[10px] font-mono-num font-bold border flex items-center gap-1 ${
                st.active
                  ? "bg-[#12B76A]/15 border-[#12B76A]/40 text-[#12B76A]"
                  : "bg-[#161B2A] border-white/[0.06] text-[#636D8A]"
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

      {/* 9-Max Stadium Felt Stage */}
      <div className="relative w-full min-h-[480px] sm:min-h-[530px] rounded-3xl bg-[#0F131F] border border-white/[0.08] p-4 flex items-center justify-center overflow-hidden">
        {/* Stadium Outer Rail + Inner Felt */}
        <div className="relative w-full max-w-[920px] h-[360px] sm:h-[400px] rounded-[999px] bg-gradient-to-b from-[#2B2463] to-[#1A163B] p-3.5 shadow-[0_24px_70px_rgba(0,0,0,0.75)] border-2 border-[#6E54FF]/50">
          <div className="w-full h-full rounded-[999px] bg-[radial-gradient(ellipse_at_center,_#1D3C34_0%,_#112420_65%,_#0B1815_100%)] border-2 border-white/15 flex flex-col items-center justify-center relative">
            {/* Animated Pot Plaque */}
            <div className="relative mb-3">
              {potPulseKey > 0 ? (
                <span
                  key={potPulseKey}
                  className="pointer-events-none absolute -inset-1.5 rounded-full border-2 border-[#F5A623]/75 animate-pp-win-burst"
                />
              ) : null}
              <div
                key={`pot-${potPulseKey}`}
                className="relative px-4 py-1.5 rounded-full bg-[#0B0D14]/90 border border-[#F5A623]/45 text-xs font-mono-num font-bold text-white shadow-lg transition-transform"
              >
                POT:{" "}
                <span className="text-[#F5A623]">{pot.toFixed(1)} MON</span>{" "}
                <span className="text-[10px] text-[#9AA4BF] uppercase ml-1">
                  ({street})
                </span>
              </div>
            </div>

            {/* Community 5-Card Board with Staggered Entrance */}
            <div className="flex items-center gap-1.5 sm:gap-2.5">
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
              <div className="mt-3 px-4 py-1.5 rounded-xl bg-[#0B0D14]/90 border border-[#F5A623]/55 text-[#F5A623] text-xs font-bold text-center max-w-md animate-pp-deal-in">
                ★ {winnerBanner}
              </div>
            ) : null}
          </div>
        </div>

        {/* 9 Anchored Perimeter Seats */}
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
              {/* Hole Cards with Staggered Deal Animation */}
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

              {/* Seat Plate (Hero includes 12-o'clock Clockwise Radial Action Timer Ring) */}
              <div
                className={`px-2.5 py-1 rounded-xl border text-[11px] min-w-[116px] shadow-lg flex items-center gap-2 ${
                  seat.isHero
                    ? "bg-[#1A2036] border-[#6E54FF] shadow-[0_0_20px_rgba(110,84,255,0.3)]"
                    : "bg-[#121622]/95 border-white/15 justify-center"
                }`}
              >
                {heroActing ? (
                  <div
                    className="relative w-10 h-10 shrink-0 flex items-center justify-center"
                    title="Hero Action Clock (15s)"
                  >
                    <svg
                      viewBox="0 0 44 44"
                      className="w-10 h-10 -rotate-90"
                    >
                      <circle
                        cx="22"
                        cy="22"
                        r={RING_RADIUS}
                        fill="none"
                        stroke="rgba(255,255,255,0.12)"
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
                ) : null}

                <div className="text-center min-w-0 flex-1">
                  <div className="flex items-center justify-center gap-1 font-bold text-white truncate">
                    <span className="text-[9px] px-1 rounded bg-[#6E54FF]/25 text-[#9F8BFF]">
                      {seat.mbti}
                    </span>
                    <span className="truncate">{seat.name}</span>
                  </div>
                  <div className="font-mono-num text-[10px] text-[#F5A623]">
                    {seat.isHero ? balanceMon.toFixed(0) : seat.stack} MON
                  </div>
                  {seat.lastAction ? (
                    <div className="text-[9px] font-mono-num font-bold text-[#00D4FF]">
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
      <div className="rounded-2xl bg-[#161B2A] border border-white/[0.08] p-4 flex flex-wrap items-center justify-between gap-3">
        {street !== "showdown" ? (
          <>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => handleHeroAction("fold")}
                className="px-4 py-2.5 rounded-xl bg-[#1C2336] hover:bg-[#FF4D6D]/20 border border-white/10 hover:border-[#FF4D6D]/50 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <span>Fold</span>
                <kbd className="px-1.5 py-0.5 rounded bg-[#0B0D14] text-[10px] font-mono-num text-[#9AA4BF]">
                  F
                </kbd>
              </button>
              <button
                type="button"
                onClick={() => handleHeroAction("call")}
                className="px-4 py-2.5 rounded-xl bg-[#1C2336] hover:bg-[#27314B] border border-white/15 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <span>
                  {currentBet > hero.bet
                    ? `Call ${(currentBet - hero.bet).toFixed(0)} MON`
                    : "Check"}
                </span>
                <kbd className="px-1.5 py-0.5 rounded bg-[#0B0D14] text-[10px] font-mono-num text-[#9AA4BF]">
                  C
                </kbd>
              </button>
              <button
                type="button"
                onClick={() => handleHeroAction("raise")}
                className="px-4 py-2.5 rounded-xl bg-[#6E54FF] hover:bg-[#826BFF] text-white font-bold text-xs shadow-[0_0_16px_rgba(110,84,255,0.4)] flex items-center gap-1.5 cursor-pointer"
              >
                <span>Bet / Raise +{raiseAmount} MON</span>
                <kbd className="px-1.5 py-0.5 rounded bg-white/15 text-[10px] font-mono-num">
                  R
                </kbd>
              </button>
            </div>

            <div className="flex items-center gap-2 flex-1 max-w-md">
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
                  className="px-2.5 py-1 rounded-lg bg-[#0B0D14] border border-white/10 text-[11px] font-mono-num text-[#9AA4BF] hover:text-white cursor-pointer"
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
              className="px-6 py-3 rounded-xl bg-[#6E54FF] hover:bg-[#826BFF] text-white font-display font-bold text-sm flex items-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Shuffle &amp; Deal Next Mental-Poker Hand</span>
            </button>

            {lastReceipt ? (
              <button
                type="button"
                onClick={() => inspectReceipt(lastReceipt)}
                className="px-4 py-2.5 rounded-xl bg-[#12B76A]/15 hover:bg-[#12B76A]/25 border border-[#12B76A]/40 text-[#12B76A] text-xs font-bold flex items-center gap-2 cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" />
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
