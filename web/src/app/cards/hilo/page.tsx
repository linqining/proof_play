"use client";

import React, { useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Coins,
  FastForward,
  ShieldCheck,
  Spade,
  Sparkles,
} from "lucide-react";
import {
  parseCardSpec,
  PlayingCard,
  Rank,
  Suit,
} from "@/components/ui/PlayingCard";
import { usePlatform } from "@/context/PlatformContext";
import { hmacSha256Bytes, ProofReceipt } from "@/lib/cryptoEngine";
import { playSfx } from "@/lib/soundFx";

const RANKS: Rank[] = [
  "A",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "10",
  "J",
  "Q",
  "K",
];
const SUITS: Suit[] = ["♠", "♥", "♦", "♣"];
const FULL_DECK: string[] = RANKS.flatMap((r) => SUITS.map((s) => `${r}${s}`));
const MAX_SKIPS = 3;

/** Ace = 1 (Low), 2..10 = face value, J = 11, Q = 12, K = 13 (High) */
function rankValue(card: string): number {
  const parsed = parseCardSpec(card);
  if (!parsed) return 7;
  const idx = RANKS.indexOf(parsed.rank);
  return idx >= 0 ? idx + 1 : 7;
}

interface HiLoOdds {
  hiLabel: string;
  loLabel: string;
  hiProbPct: number;
  loProbPct: number;
  hiMult: number;
  loMult: number;
  /** Whether a "hi" guess wins on nextValue */
  evalHi: (nextVal: number) => boolean;
  /** Whether a "lo" guess wins on nextValue */
  evalLo: (nextVal: number) => boolean;
}

/**
 * Exact 99% RTP HiLo probabilities & multipliers:
 * - Ace (1, lowest): Higher (> A, 12/13) vs Same (= A, 1/13)
 * - King (13, highest): Same (= K, 1/13) vs Lower (< K, 12/13)
 * - 2..Q: Higher or Same (>= v) vs Lower or Same (<= v)
 */
function computeHiLoOdds(card: string): HiLoOdds {
  const v = rankValue(card);

  if (v === 1) {
    // Ace is lowest (1)
    const hiCount = 12; // 2..K
    const loCount = 1; // A
    return {
      hiLabel: "Higher (2–K)",
      loLabel: "Same (Ace)",
      hiProbPct: Number(((hiCount / 13) * 100).toFixed(2)),
      loProbPct: Number(((loCount / 13) * 100).toFixed(2)),
      hiMult: Number(((0.99 * 13) / hiCount).toFixed(4)),
      loMult: Number(((0.99 * 13) / loCount).toFixed(4)),
      evalHi: (nv) => nv > 1,
      evalLo: (nv) => nv === 1,
    };
  }

  if (v === 13) {
    // King is highest (13)
    const hiCount = 1; // K
    const loCount = 12; // A..Q
    return {
      hiLabel: "Same (King)",
      loLabel: "Lower (A–Q)",
      hiProbPct: Number(((hiCount / 13) * 100).toFixed(2)),
      loProbPct: Number(((loCount / 13) * 100).toFixed(2)),
      hiMult: Number(((0.99 * 13) / hiCount).toFixed(4)),
      loMult: Number(((0.99 * 13) / loCount).toFixed(4)),
      evalHi: (nv) => nv === 13,
      evalLo: (nv) => nv < 13,
    };
  }

  const hiCount = 14 - v; // v..13
  const loCount = v; // 1..v
  return {
    hiLabel: "Higher or Same",
    loLabel: "Lower or Same",
    hiProbPct: Number(((hiCount / 13) * 100).toFixed(2)),
    loProbPct: Number(((loCount / 13) * 100).toFixed(2)),
    hiMult: Number(((0.99 * 13) / hiCount).toFixed(4)),
    loMult: Number(((0.99 * 13) / loCount).toFixed(4)),
    evalHi: (nv) => nv >= v,
    evalLo: (nv) => nv <= v,
  };
}

interface RibbonEntry {
  step: number;
  card: string;
  tag: "START" | "SKIP" | "WIN" | "MISS";
  direction?: "hi" | "lo";
  stepMult?: number;
}

export default function HiLoGamePage() {
  const {
    balanceMon,
    kellyMaxPayoutMon,
    activeServerSeed,
    clientSeed,
    consumeNonce,
    recordGameSettlement,
    inspectReceipt,
  } = usePlatform();

  const [wager, setWager] = useState<string>("15");
  const [phase, setPhase] = useState<"idle" | "playing" | "settled">("idle");
  const [activeBet, setActiveBet] = useState<number>(0);
  const [roundNonce, setRoundNonce] = useState<number>(0);
  const [drawStep, setDrawStep] = useState<number>(0);

  const [currentCard, setCurrentCard] = useState<string>("7♠");
  const [isFlipping, setIsFlipping] = useState<boolean>(false);
  const [streakMult, setStreakMult] = useState<number>(1.0);
  const [correctCount, setCorrectCount] = useState<number>(0);
  const [skipsRemaining, setSkipsRemaining] = useState<number>(MAX_SKIPS);
  const [ribbon, setRibbon] = useState<RibbonEntry[]>([
    { step: 0, card: "7♠", tag: "START" },
  ]);
  const [statusBanner, setStatusBanner] = useState<{
    kind: "neutral" | "win" | "loss";
    text: string;
  }>({
    kind: "neutral",
    text: "Ace = 1 (Low) · King = 13 (High) · Deal from HMAC-SHA256 Shoe",
  });
  const [lastReceipt, setLastReceipt] = useState<ProofReceipt | null>(null);

  const odds = useMemo(() => computeHiLoOdds(currentCard), [currentCard]);

  /** Deterministic card draw from HMAC-SHA256 infinite shoe */
  const drawDeterministicCard = async (
    nonceVal: number,
    stepIdx: number
  ): Promise<string> => {
    const h = await hmacSha256Bytes(
      activeServerSeed,
      `hilo:${clientSeed}:${nonceVal}:${stepIdx}`
    );
    const idx = ((h[0] << 8) | h[1]) % FULL_DECK.length;
    return FULL_DECK[idx];
  };

  /** Smooth 3D card flip transition helper */
  const flipToCard = (nextCard: string, onFlipped?: () => void) => {
    setIsFlipping(true);
    playSfx("card");
    setTimeout(() => {
      setCurrentCard(nextCard);
      setIsFlipping(false);
      onFlipped?.();
    }, 170);
  };

  const startRound = async () => {
    const bet = Number(wager);
    if (!Number.isFinite(bet) || bet <= 0 || bet > balanceMon || isFlipping) {
      return;
    }

    playSfx("click");
    const n = consumeNonce();
    const openingCard = await drawDeterministicCard(n, 0);

    setActiveBet(bet);
    setRoundNonce(n);
    setDrawStep(0);
    setStreakMult(1.0);
    setCorrectCount(0);
    setSkipsRemaining(MAX_SKIPS);
    setPhase("playing");
    setStatusBanner({
      kind: "neutral",
      text: `Opening card ${openingCard} dealt · Predict Higher or Lower`,
    });

    flipToCard(openingCard, () => {
      setRibbon([{ step: 0, card: openingCard, tag: "START" }]);
    });
  };

  const handleGuess = async (direction: "hi" | "lo") => {
    if (phase !== "playing" || isFlipping) return;

    const nextStep = drawStep + 1;
    const nextCard = await drawDeterministicCard(roundNonce, nextStep);
    const nextVal = rankValue(nextCard);
    const wonStep =
      direction === "hi" ? odds.evalHi(nextVal) : odds.evalLo(nextVal);
    const stepMult = direction === "hi" ? odds.hiMult : odds.loMult;

    setDrawStep(nextStep);

    flipToCard(nextCard, async () => {
      if (wonStep) {
        const nextStreak = Number((streakMult * stepMult).toFixed(4));
        const nextCorrect = correctCount + 1;
        setStreakMult(nextStreak);
        setCorrectCount(nextCorrect);
        playSfx("gem", 1 + Math.min(8, nextCorrect) * 0.08);
        setRibbon((prev) => [
          ...prev,
          {
            step: nextStep,
            card: nextCard,
            tag: "WIN",
            direction,
            stepMult,
          },
        ]);
        setStatusBanner({
          kind: "win",
          text: `HIT ${nextCard}! Streak compounding at ${nextStreak.toFixed(2)}x (${(activeBet * nextStreak).toFixed(2)} MON)`,
        });
      } else {
        playSfx("mine");
        setPhase("settled");
        setRibbon((prev) => [
          ...prev,
          {
            step: nextStep,
            card: nextCard,
            tag: "MISS",
            direction,
          },
        ]);
        setStatusBanner({
          kind: "loss",
          text: `Missed! Drew ${nextCard} after ${correctCount} correct prediction${correctCount === 1 ? "" : "s"}`,
        });

        const receipt = await recordGameSettlement({
          domain: "cards",
          gameKey: "hilo",
          gameName: "ZK HiLo Streak",
          wagerMon: activeBet,
          payoutMon: 0,
          multiplier: 0,
          usedNonce: roundNonce,
          proofSource: "poker-mental-protocol",
          summaryDetail: `Missed ${direction === "hi" ? odds.hiLabel : odds.loLabel} on ${currentCard} -> ${nextCard} (streak ${correctCount})`,
        });
        setLastReceipt(receipt);
      }
    });
  };

  const handleSkip = async () => {
    if (phase !== "playing" || skipsRemaining <= 0 || isFlipping) return;

    const nextStep = drawStep + 1;
    const nextCard = await drawDeterministicCard(roundNonce, nextStep);
    setDrawStep(nextStep);
    setSkipsRemaining((s) => s - 1);

    flipToCard(nextCard, () => {
      setRibbon((prev) => [
        ...prev,
        {
          step: nextStep,
          card: nextCard,
          tag: "SKIP",
        },
      ]);
      setStatusBanner({
        kind: "neutral",
        text: `Skipped to ${nextCard} (${skipsRemaining - 1} free skip${skipsRemaining - 1 === 1 ? "" : "s"} left)`,
      });
    });
  };

  const handleCashout = async () => {
    if (phase !== "playing" || correctCount === 0 || isFlipping) return;

    const payout = Math.min(
      activeBet + kellyMaxPayoutMon,
      Number((activeBet * streakMult).toFixed(4))
    );
    playSfx(streakMult >= 4 ? "bigwin" : "win");
    setPhase("settled");
    setStatusBanner({
      kind: "win",
      text: `CASHED OUT ${payout.toFixed(2)} MON @ ${streakMult.toFixed(2)}x (${correctCount}-card streak)!`,
    });

    const receipt = await recordGameSettlement({
      domain: "cards",
      gameKey: "hilo",
      gameName: "ZK HiLo Streak",
      wagerMon: activeBet,
      payoutMon: payout,
      multiplier: streakMult,
      usedNonce: roundNonce,
      proofSource: "poker-mental-protocol",
      summaryDetail: `HiLo ${correctCount}-card streak cashed out @ ${streakMult.toFixed(2)}x (${ribbon.map((r) => r.card).join(" → ")})`,
    });
    setLastReceipt(receipt);
  };

  const parsedWager = Number(wager);
  const potentialCashout = Math.min(
    activeBet + kellyMaxPayoutMon,
    Number((activeBet * streakMult).toFixed(2))
  );

  return (
    <div className="space-y-4">
      <style jsx>{`
        .hilo-card-stage {
          perspective: 1100px;
        }
        .hilo-card-inner {
          position: relative;
          transform-style: preserve-3d;
          transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1);
        }
        .hilo-card-inner.is-flipping {
          transform: rotateY(180deg) scale(0.95);
        }
        .hilo-card-face {
          backface-visibility: hidden;
          -webkit-backface-visibility: hidden;
        }
        .hilo-card-back {
          position: absolute;
          inset: 0;
          transform: rotateY(180deg);
        }
      `}</style>

      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <Spade className="w-5 h-5 text-[#8A73FF]" />
          <h1 className="font-display font-extrabold text-xl text-white">
            ZK HiLo
          </h1>
          <span className="px-2 py-0.5 rounded bg-[#12B76A]/15 border border-[#12B76A]/35 text-[#12B76A] text-[10px] font-bold">
            poker_protocol HMAC-SHA256 Shoe
          </span>
        </div>

        <div className="flex items-center gap-2 text-xs font-mono-num">
          <span className="px-2.5 py-1 rounded-lg bg-[#161B2A] border border-white/[0.07] text-[#9AA4BF]">
            A = <b className="text-white">1 Low</b> · K ={" "}
            <b className="text-white">13 High</b>
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-[#161B2A] border border-white/[0.07] text-[#9AA4BF]">
            Streak:{" "}
            <b className="text-[#00D4FF]">{streakMult.toFixed(2)}x</b>
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left Control Panel */}
        <div className="lg:col-span-4 rounded-2xl bg-[#161B2A] border border-white/[0.08] p-4 space-y-4">
          {/* Wager */}
          <div>
            <div className="flex justify-between text-xs text-[#9AA4BF] mb-1.5">
              <span>Wager (MON)</span>
              <span className="font-mono-num text-[#F5A623]">
                {balanceMon.toFixed(2)} MON
              </span>
            </div>
            <div className="flex items-center gap-1.5 bg-[#0B0D14] border border-white/10 rounded-xl px-3 py-2">
              <input
                type="number"
                min="0.5"
                step="1"
                disabled={phase === "playing"}
                value={wager}
                onChange={(e) => setWager(e.target.value)}
                className="w-full bg-transparent font-mono-num font-bold text-sm text-white focus:outline-none disabled:opacity-55"
              />
              <button
                type="button"
                disabled={phase === "playing"}
                onClick={() => {
                  playSfx("click");
                  setWager(String(Math.max(1, Number(wager) / 2).toFixed(1)));
                }}
                className="px-2 py-1 rounded bg-[#1C2336] text-[11px] font-bold text-[#9AA4BF] hover:text-white cursor-pointer disabled:opacity-40"
              >
                1/2
              </button>
              <button
                type="button"
                disabled={phase === "playing"}
                onClick={() => {
                  playSfx("click");
                  setWager(
                    String(Math.min(balanceMon, Number(wager) * 2).toFixed(1))
                  );
                }}
                className="px-2 py-1 rounded bg-[#1C2336] text-[11px] font-bold text-[#9AA4BF] hover:text-white cursor-pointer disabled:opacity-40"
              >
                2x
              </button>
            </div>
          </div>

          {phase === "playing" ? (
            <div className="space-y-2.5">
              {/* Higher / Same Button */}
              <button
                type="button"
                disabled={isFlipping}
                onClick={() => handleGuess("hi")}
                className="w-full p-3 rounded-xl bg-[#00D4FF]/14 hover:bg-[#00D4FF]/22 border border-[#00D4FF]/50 transition-all flex items-center justify-between cursor-pointer disabled:opacity-50"
              >
                <div className="flex items-center gap-2 text-left">
                  <div className="w-8 h-8 rounded-lg bg-[#00D4FF]/20 flex items-center justify-center text-[#00D4FF]">
                    <ArrowUp className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs font-extrabold text-white">
                      {odds.hiLabel}
                    </div>
                    <div className="font-mono-num text-[11px] text-[#00D4FF]">
                      {odds.hiProbPct.toFixed(1)}% Win Chance
                    </div>
                  </div>
                </div>
                <div className="text-right font-mono-num">
                  <div className="text-sm font-extrabold text-white">
                    {odds.hiMult.toFixed(2)}x
                  </div>
                  <div className="text-[10px] text-[#9AA4BF]">
                    → {(streakMult * odds.hiMult).toFixed(2)}x
                  </div>
                </div>
              </button>

              {/* Lower / Same Button */}
              <button
                type="button"
                disabled={isFlipping}
                onClick={() => handleGuess("lo")}
                className="w-full p-3 rounded-xl bg-[#6E54FF]/16 hover:bg-[#6E54FF]/26 border border-[#8A73FF]/55 transition-all flex items-center justify-between cursor-pointer disabled:opacity-50"
              >
                <div className="flex items-center gap-2 text-left">
                  <div className="w-8 h-8 rounded-lg bg-[#6E54FF]/25 flex items-center justify-center text-[#8A73FF]">
                    <ArrowDown className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs font-extrabold text-white">
                      {odds.loLabel}
                    </div>
                    <div className="font-mono-num text-[11px] text-[#8A73FF]">
                      {odds.loProbPct.toFixed(1)}% Win Chance
                    </div>
                  </div>
                </div>
                <div className="text-right font-mono-num">
                  <div className="text-sm font-extrabold text-white">
                    {odds.loMult.toFixed(2)}x
                  </div>
                  <div className="text-[10px] text-[#9AA4BF]">
                    → {(streakMult * odds.loMult).toFixed(2)}x
                  </div>
                </div>
              </button>

              {/* Skip Card */}
              <button
                type="button"
                disabled={skipsRemaining <= 0 || isFlipping}
                onClick={handleSkip}
                className="w-full py-2.5 px-3 rounded-xl bg-[#1C2336] hover:bg-[#26304A] border border-white/[0.08] text-xs font-bold text-white flex items-center justify-between disabled:opacity-40 cursor-pointer transition-colors"
              >
                <span className="flex items-center gap-1.5">
                  <FastForward className="w-3.5 h-3.5 text-[#9AA4BF]" />
                  <span>Skip Card (Free)</span>
                </span>
                <span className="font-mono-num text-[11px] text-[#00D4FF]">
                  {skipsRemaining} / {MAX_SKIPS} left
                </span>
              </button>

              {/* Cash Out */}
              <button
                type="button"
                disabled={correctCount === 0 || isFlipping}
                onClick={handleCashout}
                className="w-full py-3.5 rounded-xl bg-[#F5A623] hover:bg-[#FFB739] text-[#0B0D14] font-display font-extrabold text-sm shadow-[0_0_22px_rgba(245,166,35,0.38)] disabled:opacity-35 transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                <Coins className="w-4 h-4" />
                <span>
                  {correctCount === 0
                    ? "Win 1 Prediction to Cash Out"
                    : `Cash Out ${potentialCashout.toFixed(2)} MON (${streakMult.toFixed(2)}x)`}
                </span>
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="p-3 rounded-xl bg-[#0B0D14] border border-white/[0.06] space-y-1 text-xs text-[#9AA4BF]">
                <div className="flex justify-between">
                  <span>Free Card Skips</span>
                  <span className="font-mono-num text-white font-bold">
                    Up to {MAX_SKIPS} / Round
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Rank Order</span>
                  <span className="font-mono-num text-[#00D4FF] font-bold">
                    A (1) → K (13)
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>House Edge</span>
                  <span className="font-mono-num text-white font-bold">
                    1.00% (99% RTP)
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={startRound}
                disabled={
                  !Number.isFinite(parsedWager) ||
                  parsedWager <= 0 ||
                  parsedWager > balanceMon
                }
                className="w-full py-3.5 rounded-xl bg-[#6E54FF] hover:bg-[#826BFF] text-white font-display font-extrabold text-base shadow-[0_0_24px_rgba(110,84,255,0.42)] disabled:opacity-40 transition-all cursor-pointer"
              >
                Deal Opening Card ({Number.isFinite(parsedWager) ? parsedWager : 0} MON)
              </button>
            </div>
          )}

          {lastReceipt ? (
            <button
              type="button"
              onClick={() => inspectReceipt(lastReceipt)}
              className="w-full p-2.5 rounded-xl bg-[#12B76A]/15 hover:bg-[#12B76A]/25 border border-[#12B76A]/35 text-[#12B76A] text-xs font-bold flex items-center justify-between cursor-pointer transition-colors"
            >
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4" />
                ZK Proof {lastReceipt.id}
              </span>
              <span className="font-mono-num">Verify in WASM →</span>
            </button>
          ) : null}
        </div>

        {/* Right Table Arena */}
        <div className="lg:col-span-8 rounded-2xl bg-[radial-gradient(ellipse_at_top,_#1C243D_0%,_#121622_62%,_#0B0D14_100%)] border border-white/[0.08] p-5 sm:p-6 flex flex-col justify-between min-h-[430px] gap-6">
          {/* Top KPI Ribbon */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-xl bg-[#0B0D14]/75 border border-white/[0.07] px-3 py-2.5">
              <div className="text-[10px] uppercase text-[#636D8A] font-bold">
                Compounding Streak
              </div>
              <div className="font-mono-num font-extrabold text-base text-[#00D4FF]">
                {streakMult.toFixed(2)}x
              </div>
            </div>
            <div className="rounded-xl bg-[#0B0D14]/75 border border-white/[0.07] px-3 py-2.5">
              <div className="text-[10px] uppercase text-[#636D8A] font-bold">
                Current Payout
              </div>
              <div className="font-mono-num font-extrabold text-base text-[#F5A623]">
                {phase === "playing"
                  ? `${potentialCashout.toFixed(2)} MON`
                  : "0.00 MON"}
              </div>
            </div>
            <div className="rounded-xl bg-[#0B0D14]/75 border border-white/[0.07] px-3 py-2.5">
              <div className="text-[10px] uppercase text-[#636D8A] font-bold">
                Cards Cleared
              </div>
              <div className="font-mono-num font-extrabold text-base text-white">
                {correctCount}{" "}
                <span className="text-xs text-[#636D8A]">
                  · {skipsRemaining} skips
                </span>
              </div>
            </div>
          </div>

          {/* Center Card Pedestal with Side Odds Wings */}
          <div className="flex flex-col sm:flex-row items-center justify-center gap-6 py-2">
            {/* Low Anchor */}
            <div className="hidden sm:flex flex-col items-center gap-1.5 w-28 text-center opacity-85">
              <div className="px-2.5 py-1 rounded-lg bg-[#6E54FF]/15 border border-[#8A73FF]/35 text-[10px] font-bold text-[#8A73FF]">
                LOWEST · A (1)
              </div>
              <div className="font-mono-num text-xs font-bold text-white">
                {odds.loLabel}
              </div>
              <div className="font-mono-num text-sm font-extrabold text-[#8A73FF]">
                {odds.loProbPct.toFixed(1)}% · {odds.loMult.toFixed(2)}x
              </div>
            </div>

            {/* 3D Flipping Center PlayingCard */}
            <div className="flex flex-col items-center gap-3">
              <div className="relative">
                {/* Stacked Deck Shadow Effect */}
                <div className="absolute -left-2 -top-1.5 opacity-35 rotate-[-5deg] pointer-events-none">
                  <PlayingCard faceDown size="lg" />
                </div>
                <div className="absolute -right-2 -top-1 opacity-25 rotate-[4deg] pointer-events-none">
                  <PlayingCard faceDown size="lg" />
                </div>

                {/* Main 3D Flipping Card */}
                <div className="hilo-card-stage relative z-10">
                  <div
                    className={`hilo-card-inner ${
                      isFlipping ? "is-flipping" : ""
                    }`}
                  >
                    <div className="hilo-card-face">
                      <PlayingCard
                        card={currentCard}
                        size="lg"
                        className={`scale-110 ${
                          statusBanner.kind === "loss"
                            ? "ring-2 ring-[#FF4D6D] shadow-[0_0_24px_rgba(255,77,109,0.5)]"
                            : statusBanner.kind === "win"
                              ? "ring-2 ring-[#00D4FF] shadow-[0_0_24px_rgba(0,212,255,0.45)]"
                              : "shadow-[0_14px_32px_rgba(0,0,0,0.65)]"
                        }`}
                      />
                    </div>
                    <div className="hilo-card-face hilo-card-back">
                      <PlayingCard faceDown size="lg" className="scale-110" />
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-2 px-3.5 py-1 rounded-full bg-[#0B0D14]/85 border border-white/10 text-[11px] font-mono-num text-[#9AA4BF]">
                Current Value:{" "}
                <b className="text-white">
                  {currentCard} (Rank {rankValue(currentCard)} / 13)
                </b>
              </div>
            </div>

            {/* High Anchor */}
            <div className="hidden sm:flex flex-col items-center gap-1.5 w-28 text-center opacity-85">
              <div className="px-2.5 py-1 rounded-lg bg-[#00D4FF]/15 border border-[#00D4FF]/35 text-[10px] font-bold text-[#00D4FF]">
                HIGHEST · K (13)
              </div>
              <div className="font-mono-num text-xs font-bold text-white">
                {odds.hiLabel}
              </div>
              <div className="font-mono-num text-sm font-extrabold text-[#00D4FF]">
                {odds.hiProbPct.toFixed(1)}% · {odds.hiMult.toFixed(2)}x
              </div>
            </div>
          </div>

          {/* Status Banner */}
          <div className="flex justify-center">
            <div
              className={`px-4 py-1.5 rounded-full border text-xs font-bold flex items-center gap-1.5 ${
                statusBanner.kind === "win"
                  ? "bg-[#00D4FF]/14 border-[#00D4FF]/45 text-[#00D4FF]"
                  : statusBanner.kind === "loss"
                    ? "bg-[#FF4D6D]/15 border-[#FF4D6D]/45 text-[#FF4D6D]"
                    : "bg-[#0B0D14]/85 border-white/15 text-white"
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>{statusBanner.text}</span>
            </div>
          </div>

          {/* Bottom History Ribbon of Mini PlayingCard size="xs" */}
          <div className="rounded-xl bg-[#0B0D14]/80 border border-white/[0.07] p-3">
            <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-[#636D8A] mb-2">
              <span>Revealed Shoe Chain</span>
              <span className="font-mono-num">
                {ribbon.length} Card{ribbon.length === 1 ? "" : "s"} Drawn
              </span>
            </div>
            <div className="flex items-center gap-2.5 overflow-x-auto pb-1">
              {ribbon.map((entry, idx) => (
                <div
                  key={`${entry.step}-${idx}`}
                  className="shrink-0 flex flex-col items-center gap-1"
                >
                  <PlayingCard
                    card={entry.card}
                    size="xs"
                    className={
                      entry.tag === "MISS"
                        ? "ring-2 ring-[#FF4D6D]"
                        : entry.tag === "WIN"
                          ? "ring-1 ring-[#00D4FF]/70"
                          : entry.tag === "SKIP"
                            ? "opacity-60"
                            : ""
                    }
                  />
                  <span
                    className={`px-1.5 py-0.5 rounded font-mono-num text-[9px] font-bold ${
                      entry.tag === "START"
                        ? "bg-white/10 text-[#9AA4BF]"
                        : entry.tag === "SKIP"
                          ? "bg-[#1C2336] text-[#9AA4BF]"
                          : entry.tag === "WIN"
                            ? "bg-[#00D4FF]/15 text-[#00D4FF]"
                            : "bg-[#FF4D6D]/20 text-[#FF4D6D]"
                    }`}
                  >
                    {entry.tag === "START"
                      ? "START"
                      : entry.tag === "SKIP"
                        ? "SKIP"
                        : entry.tag === "WIN"
                          ? `${entry.direction === "hi" ? "↑" : "↓"} ${entry.stepMult?.toFixed(2)}x`
                          : "MISS"}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
