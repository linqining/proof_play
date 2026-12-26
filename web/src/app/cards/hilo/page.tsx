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
import { BrandLogo } from "@/components/ui/BrandLogo";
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
  evalHi: (nextVal: number) => boolean;
  evalLo: (nextVal: number) => boolean;
}

function computeHiLoOdds(card: string): HiLoOdds {
  const v = rankValue(card);

  if (v === 1) {
    const hiCount = 12;
    const loCount = 1;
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
    const hiCount = 1;
    const loCount = 12;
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

  const hiCount = 14 - v;
  const loCount = v;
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

  const drawDeterministicCard = async (
    nonceVal: number,
    stepIdx: number,
  ): Promise<string> => {
    const h = await hmacSha256Bytes(
      activeServerSeed,
      `hilo:${clientSeed}:${nonceVal}:${stepIdx}`,
    );
    const idx = ((h[0] << 8) | h[1]) % FULL_DECK.length;
    return FULL_DECK[idx];
  };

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
      Number((activeBet * streakMult).toFixed(4)),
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
    Number((activeBet * streakMult).toFixed(2)),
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
          <Spade className="w-5 h-5 text-[var(--brand-accent)]" />
          <h1 className="font-display font-extrabold text-xl text-[var(--text-primary)]">
            ZK HiLo
          </h1>
          <span
            style={{
              backgroundColor: "var(--semantic-verified-bg)",
              borderColor: "var(--semantic-verified-border)",
              color: "var(--semantic-verified)",
            }}
            className="px-2 py-0.5 rounded border text-[10px] font-bold"
          >
            poker_protocol HMAC-SHA256 Shoe
          </span>
        </div>

        <div className="flex items-center gap-2 text-xs font-mono-num">
          <span className="pp-panel px-2.5 py-1 rounded-lg text-[var(--text-secondary)]">
            A = <b className="text-[var(--text-primary)]">1 Low</b> · K ={" "}
            <b className="text-[var(--text-primary)]">13 High</b>
          </span>
          <span className="pp-panel px-2.5 py-1 rounded-lg text-[var(--text-secondary)]">
            Streak:{" "}
            <b className="text-[var(--brand-accent)]">
              {streakMult.toFixed(2)}x
            </b>
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left Control Panel (Below stage on mobile) */}
        <div className="order-2 lg:order-1 lg:col-span-4 pp-panel rounded-2xl p-4 space-y-4">
          <div>
            <div className="flex justify-between text-xs text-[var(--text-secondary)] mb-1.5">
              <span>Wager (MON)</span>
              <span
                style={{ color: "var(--semantic-gold)" }}
                className="font-mono-num font-semibold"
              >
                {balanceMon.toFixed(2)} MON
              </span>
            </div>
            <div className="pp-well flex items-center gap-1.5 rounded-xl px-3 py-2">
              <input
                type="number"
                min="0.5"
                step="1"
                disabled={phase === "playing"}
                value={wager}
                onChange={(e) => setWager(e.target.value)}
                className="w-full bg-transparent font-mono-num font-bold text-sm text-[var(--text-primary)] focus:outline-none disabled:opacity-55"
              />
              <button
                type="button"
                disabled={phase === "playing"}
                onClick={() => {
                  playSfx("click");
                  setWager(String(Math.max(1, Number(wager) / 2).toFixed(1)));
                }}
                className="pp-btn-secondary px-2 py-1 rounded text-[11px] font-bold cursor-pointer disabled:opacity-40"
              >
                1/2
              </button>
              <button
                type="button"
                disabled={phase === "playing"}
                onClick={() => {
                  playSfx("click");
                  setWager(
                    String(Math.min(balanceMon, Number(wager) * 2).toFixed(1)),
                  );
                }}
                className="pp-btn-secondary px-2 py-1 rounded text-[11px] font-bold cursor-pointer disabled:opacity-40"
              >
                2x
              </button>
            </div>
          </div>

          {phase === "playing" ? (
            <div className="space-y-2.5">
              <button
                type="button"
                disabled={isFlipping}
                onClick={() => handleGuess("hi")}
                className="pp-tile-key w-full p-3 rounded-xl flex items-center justify-between cursor-pointer disabled:opacity-50"
              >
                <div className="flex items-center gap-2 text-left">
                  <div
                    style={{
                      backgroundColor: "var(--semantic-verified-bg)",
                      color: "var(--semantic-verified)",
                    }}
                    className="w-8 h-8 rounded-lg flex items-center justify-center"
                  >
                    <ArrowUp className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs font-extrabold text-[var(--text-primary)]">
                      {odds.hiLabel}
                    </div>
                    <div
                      style={{ color: "var(--semantic-verified)" }}
                      className="font-mono-num text-[11px]"
                    >
                      {odds.hiProbPct.toFixed(1)}% Win Chance
                    </div>
                  </div>
                </div>
                <div className="text-right font-mono-num">
                  <div className="text-sm font-extrabold text-[var(--text-primary)]">
                    {odds.hiMult.toFixed(2)}x
                  </div>
                  <div className="text-[10px] text-[var(--text-secondary)]">
                    → {(streakMult * odds.hiMult).toFixed(2)}x
                  </div>
                </div>
              </button>

              <button
                type="button"
                disabled={isFlipping}
                onClick={() => handleGuess("lo")}
                className="pp-tile-key w-full p-3 rounded-xl flex items-center justify-between cursor-pointer disabled:opacity-50"
              >
                <div className="flex items-center gap-2 text-left">
                  <div
                    style={{
                      backgroundColor: "var(--semantic-gold-bg)",
                      color: "var(--semantic-gold)",
                    }}
                    className="w-8 h-8 rounded-lg flex items-center justify-center"
                  >
                    <ArrowDown className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs font-extrabold text-[var(--text-primary)]">
                      {odds.loLabel}
                    </div>
                    <div
                      style={{ color: "var(--semantic-gold)" }}
                      className="font-mono-num text-[11px]"
                    >
                      {odds.loProbPct.toFixed(1)}% Win Chance
                    </div>
                  </div>
                </div>
                <div className="text-right font-mono-num">
                  <div className="text-sm font-extrabold text-[var(--text-primary)]">
                    {odds.loMult.toFixed(2)}x
                  </div>
                  <div className="text-[10px] text-[var(--text-secondary)]">
                    → {(streakMult * odds.loMult).toFixed(2)}x
                  </div>
                </div>
              </button>

              <button
                type="button"
                disabled={skipsRemaining <= 0 || isFlipping}
                onClick={handleSkip}
                className="pp-btn-secondary w-full py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-between disabled:opacity-40 cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  <FastForward className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                  <span>Skip Card (Free)</span>
                </span>
                <span className="font-mono-num text-[11px] text-[var(--brand-accent)]">
                  {skipsRemaining} / {MAX_SKIPS} left
                </span>
              </button>

              <button
                type="button"
                disabled={correctCount === 0 || isFlipping}
                onClick={handleCashout}
                className="pp-btn-gold w-full py-3.5 rounded-xl font-display font-extrabold text-sm disabled:opacity-35 flex items-center justify-center gap-2 cursor-pointer"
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
              <div className="pp-well p-3 rounded-xl space-y-1 text-xs text-[var(--text-secondary)]">
                <div className="flex justify-between">
                  <span>Free Card Skips</span>
                  <span className="font-mono-num text-[var(--text-primary)] font-bold">
                    Up to {MAX_SKIPS} / Round
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Rank Order</span>
                  <span className="font-mono-num text-[var(--brand-accent)] font-bold">
                    A (1) → K (13)
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>House Edge</span>
                  <span className="font-mono-num text-[var(--text-primary)] font-bold">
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
                className="pp-btn-primary w-full py-3.5 rounded-xl font-display font-extrabold text-base disabled:opacity-40 cursor-pointer"
              >
                Deal Opening Card (
                {Number.isFinite(parsedWager) ? parsedWager : 0} MON)
              </button>
            </div>
          )}

          {lastReceipt ? (
            <button
              type="button"
              onClick={() => inspectReceipt(lastReceipt)}
              className="pp-receipt w-full p-2.5 rounded-xl text-xs font-bold flex items-center justify-between cursor-pointer"
            >
              <span
                style={{ color: "var(--receipt-verified)" }}
                className="flex items-center gap-1.5"
              >
                <ShieldCheck className="w-4 h-4" />
                ZK Proof {lastReceipt.id}
              </span>
              <span className="font-mono-num text-[var(--receipt-fg)]">
                Verify in WASM →
              </span>
            </button>
          ) : null}
        </div>

        {/* Right Felt Table Arena (On top on mobile) */}
        <div className="order-1 lg:order-2 lg:col-span-8 pp-felt-stage relative rounded-3xl p-4 sm:p-6 flex flex-col justify-between min-h-[340px] sm:min-h-[430px] gap-4 sm:gap-6 overflow-hidden">
          <BrandLogo
            variant="emboss"
            size={150}
            className="text-[#F3F0E7] opacity-[0.04] absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none"
          />

          <div className="grid grid-cols-3 gap-2.5 relative z-10">
            <div className="pp-well rounded-xl px-3 py-2.5">
              <div className="text-[10px] uppercase text-[var(--text-muted)] font-bold">
                Compounding Streak
              </div>
              <div className="font-mono-num font-extrabold text-base text-[var(--brand-accent)]">
                {streakMult.toFixed(2)}x
              </div>
            </div>
            <div className="pp-well rounded-xl px-3 py-2.5">
              <div className="text-[10px] uppercase text-[var(--text-muted)] font-bold">
                Current Payout
              </div>
              <div
                style={{ color: "var(--semantic-gold)" }}
                className="font-mono-num font-extrabold text-base"
              >
                {phase === "playing"
                  ? `${potentialCashout.toFixed(2)} MON`
                  : "0.00 MON"}
              </div>
            </div>
            <div className="pp-well rounded-xl px-3 py-2.5">
              <div className="text-[10px] uppercase text-[var(--text-muted)] font-bold">
                Cards Cleared
              </div>
              <div className="font-mono-num font-extrabold text-base text-[var(--text-primary)]">
                {correctCount}{" "}
                <span className="text-xs text-[var(--text-muted)]">
                  · {skipsRemaining} skips
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-6 py-2 relative z-10">
            <div className="hidden sm:flex flex-col items-center gap-1.5 w-28 text-center opacity-90">
              <div
                style={{
                  backgroundColor: "var(--semantic-gold-bg)",
                  borderColor: "var(--semantic-gold-border)",
                  color: "var(--semantic-gold)",
                }}
                className="px-2.5 py-1 rounded-lg border text-[10px] font-bold"
              >
                LOWEST · A (1)
              </div>
              <div className="font-mono-num text-xs font-bold text-[#F3F0E7]">
                {odds.loLabel}
              </div>
              <div
                style={{ color: "var(--semantic-gold-bright)" }}
                className="font-mono-num text-sm font-extrabold"
              >
                {odds.loProbPct.toFixed(1)}% · {odds.loMult.toFixed(2)}x
              </div>
            </div>

            <div className="flex flex-col items-center gap-3">
              <div className="relative">
                <div className="absolute -left-2 -top-1.5 opacity-35 rotate-[-5deg] pointer-events-none">
                  <PlayingCard faceDown size="lg" />
                </div>
                <div className="absolute -right-2 -top-1 opacity-25 rotate-[4deg] pointer-events-none">
                  <PlayingCard faceDown size="lg" />
                </div>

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
                            ? "ring-2 ring-[#D94841]"
                            : statusBanner.kind === "win"
                              ? "ring-2 ring-[#18A66A]"
                              : ""
                        }`}
                      />
                    </div>
                    <div className="hilo-card-face hilo-card-back">
                      <PlayingCard faceDown size="lg" className="scale-110" />
                    </div>
                  </div>
                </div>
              </div>

              <div className="pp-well mt-2 px-3.5 py-1 rounded-full text-[11px] font-mono-num text-[var(--text-secondary)]">
                Current Value:{" "}
                <b className="text-[var(--text-primary)]">
                  {currentCard} (Rank {rankValue(currentCard)} / 13)
                </b>
              </div>

              {/* Mobile Compact Odds Summary Strip (<640px) */}
              <div className="sm:hidden grid grid-cols-2 gap-2 w-full pt-1 text-[11px] font-mono-num">
                <div className="pp-well px-2.5 py-1.5 rounded-lg text-center">
                  <span style={{ color: "var(--semantic-gold)" }} className="font-bold">
                    ↓ {odds.loMult.toFixed(2)}x
                  </span>{" "}
                  <span className="text-[var(--text-secondary)]">
                    ({odds.loProbPct.toFixed(0)}%)
                  </span>
                </div>
                <div className="pp-well px-2.5 py-1.5 rounded-lg text-center">
                  <span style={{ color: "var(--semantic-verified)" }} className="font-bold">
                    ↑ {odds.hiMult.toFixed(2)}x
                  </span>{" "}
                  <span className="text-[var(--text-secondary)]">
                    ({odds.hiProbPct.toFixed(0)}%)
                  </span>
                </div>
              </div>
            </div>

            <div className="hidden sm:flex flex-col items-center gap-1.5 w-28 text-center opacity-90">
              <div
                style={{
                  backgroundColor: "var(--semantic-verified-bg)",
                  borderColor: "var(--semantic-verified-border)",
                  color: "var(--semantic-verified)",
                }}
                className="px-2.5 py-1 rounded-lg border text-[10px] font-bold"
              >
                HIGHEST · K (13)
              </div>
              <div className="font-mono-num text-xs font-bold text-[#F3F0E7]">
                {odds.hiLabel}
              </div>
              <div
                style={{ color: "var(--semantic-verified)" }}
                className="font-mono-num text-sm font-extrabold"
              >
                {odds.hiProbPct.toFixed(1)}% · {odds.hiMult.toFixed(2)}x
              </div>
            </div>
          </div>

          <div className="flex justify-center relative z-10">
            <div
              style={
                statusBanner.kind === "win"
                  ? {
                      backgroundColor: "var(--semantic-verified-bg)",
                      borderColor: "var(--semantic-verified-border)",
                      color: "var(--semantic-verified)",
                    }
                  : statusBanner.kind === "loss"
                    ? {
                        backgroundColor: "rgba(217,72,65,0.16)",
                        borderColor: "rgba(217,72,65,0.45)",
                        color: "var(--semantic-danger)",
                      }
                    : undefined
              }
              className={`px-4 py-1.5 rounded-full border text-xs font-bold flex items-center gap-1.5 ${
                statusBanner.kind === "neutral"
                  ? "pp-well text-[var(--text-primary)]"
                  : ""
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>{statusBanner.text}</span>
            </div>
          </div>

          <div className="pp-well rounded-xl p-3 relative z-10">
            <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)] mb-2">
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
                        ? "ring-2 ring-[#D94841]"
                        : entry.tag === "WIN"
                          ? "ring-1 ring-[#18A66A]"
                          : entry.tag === "SKIP"
                            ? "opacity-60"
                            : ""
                    }
                  />
                  <span
                    style={
                      entry.tag === "WIN"
                        ? {
                            backgroundColor: "var(--semantic-verified-bg)",
                            color: "var(--semantic-verified)",
                          }
                        : entry.tag === "MISS"
                          ? {
                              backgroundColor: "rgba(217,72,65,0.2)",
                              color: "var(--semantic-danger)",
                            }
                          : undefined
                    }
                    className={`px-1.5 py-0.5 rounded font-mono-num text-[9px] font-bold ${
                      entry.tag === "START" || entry.tag === "SKIP"
                        ? "bg-white/10 text-[var(--text-secondary)]"
                        : ""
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
