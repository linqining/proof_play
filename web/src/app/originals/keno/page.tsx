"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Gem,
  Grid3X3,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wand2,
  Zap,
} from "lucide-react";
import { usePlatform } from "@/context/PlatformContext";
import { ProofReceipt } from "@/lib/cryptoEngine";
import {
  computeKenoHitProbabilityPct,
  deriveKenoDraw,
  getKenoMultiplier,
  getKenoPayoutRow,
  KENO_DRAW_COUNT,
  KENO_MAX_PICKS,
  KENO_TOTAL_TILES,
  KenoRisk,
} from "@/lib/newGamesMath";
import { playSfx } from "@/lib/soundFx";

const TILE_NUMBERS = Array.from({ length: KENO_TOTAL_TILES }, (_, i) => i + 1);
const STAGGER_MS = 90;

export default function KenoGamePage() {
  const {
    balanceMon,
    kellyMaxPayoutMon,
    activeServerSeed,
    clientSeed,
    consumeNonce,
    recordGameSettlement,
    inspectReceipt,
  } = usePlatform();

  const [wager, setWager] = useState<string>("10");
  const [risk, setRisk] = useState<KenoRisk>("medium");
  const [picks, setPicks] = useState<number[]>([3, 7, 14, 21, 28, 35]);
  const [instantMode, setInstantMode] = useState<boolean>(false);

  const [drawing, setDrawing] = useState<boolean>(false);
  const [revealedBalls, setRevealedBalls] = useState<number[]>([]);
  const [roundFinished, setRoundFinished] = useState<boolean>(false);
  const [lastSummary, setLastSummary] = useState<{
    hits: number;
    multiplier: number;
    payoutMon: number;
  } | null>(null);
  const [lastReceipt, setLastReceipt] = useState<ProofReceipt | null>(null);

  const timersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);

  const clearScheduledTimers = useCallback(() => {
    for (const t of timersRef.current) clearTimeout(t);
    timersRef.current = [];
  }, []);

  useEffect(() => {
    return () => clearScheduledTimers();
  }, [clearScheduledTimers]);

  const pickSet = useMemo(() => new Set(picks), [picks]);
  const revealedSet = useMemo(() => new Set(revealedBalls), [revealedBalls]);

  const liveHits = useMemo(() => {
    let count = 0;
    for (const ball of revealedBalls) {
      if (pickSet.has(ball)) count++;
    }
    return count;
  }, [pickSet, revealedBalls]);

  const payoutRow = useMemo(
    () => (picks.length > 0 ? getKenoPayoutRow(risk, picks.length) : []),
    [picks.length, risk]
  );

  const maxRowMult = payoutRow.length > 0 ? payoutRow[payoutRow.length - 1] : 0;
  const numericWager = Number(wager) || 0;

  const toggleTile = (num: number) => {
    if (drawing) return;
    if (roundFinished) {
      setRevealedBalls([]);
      setRoundFinished(false);
      setLastSummary(null);
    }

    if (pickSet.has(num)) {
      playSfx("click", 0.9);
      setPicks((prev) => prev.filter((n) => n !== num));
    } else {
      if (picks.length >= KENO_MAX_PICKS) return;
      playSfx("click", 1 + picks.length * 0.035);
      setPicks((prev) => [...prev, num].sort((a, b) => a - b));
    }
  };

  const handleAutoPick = () => {
    if (drawing) return;
    playSfx("click", 1.12);
    const targetCount =
      picks.length > 0 && picks.length < KENO_MAX_PICKS
        ? picks.length
        : KENO_MAX_PICKS;
    const pool = [...TILE_NUMBERS];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = pool[i];
      pool[i] = pool[j];
      pool[j] = tmp;
    }
    setPicks(pool.slice(0, targetCount).sort((a, b) => a - b));
    setRevealedBalls([]);
    setRoundFinished(false);
    setLastSummary(null);
  };

  const handleClear = () => {
    if (drawing) return;
    playSfx("click", 0.85);
    setPicks([]);
    setRevealedBalls([]);
    setRoundFinished(false);
    setLastSummary(null);
  };

  const executeDraw = async () => {
    const bet = Number(wager);
    if (
      drawing ||
      picks.length === 0 ||
      !Number.isFinite(bet) ||
      bet <= 0 ||
      bet > balanceMon
    ) {
      return;
    }

    clearScheduledTimers();
    playSfx("click");
    setDrawing(true);
    setRevealedBalls([]);
    setRoundFinished(false);
    setLastSummary(null);

    const activePicks = [...picks];
    const activePickSet = new Set(activePicks);
    const activeRisk = risk;

    const n = consumeNonce();
    const drawnBalls = await deriveKenoDraw(activeServerSeed, clientSeed, n);

    const finalizeRound = async (finalHits: number) => {
      const mult = getKenoMultiplier(activeRisk, activePicks.length, finalHits);
      const payout =
        mult > 0
          ? Math.min(bet + kellyMaxPayoutMon, Number((bet * mult).toFixed(4)))
          : 0;

      setRoundFinished(true);
      setDrawing(false);
      setLastSummary({ hits: finalHits, multiplier: mult, payoutMon: payout });

      if (mult >= 10) {
        playSfx("bigwin");
      } else if (mult >= 1) {
        playSfx("win");
      } else if (payout === 0) {
        playSfx("mine");
      }

      const receipt = await recordGameSettlement({
        domain: "originals",
        gameKey: "keno",
        gameName: `ZK Keno (${activeRisk.toUpperCase()})`,
        wagerMon: bet,
        payoutMon: payout,
        multiplier: mult,
        usedNonce: n,
        summaryDetail: `${finalHits}/${activePicks.length} hits on ${activeRisk} risk · Drawn [${drawnBalls.join(", ")}] -> ${mult}x`,
      });
      setLastReceipt(receipt);
    };

    if (instantMode) {
      setRevealedBalls(drawnBalls);
      const finalHits = drawnBalls.filter((b) => activePickSet.has(b)).length;
      if (finalHits > 0) {
        playSfx("gem", 1 + finalHits * 0.08);
      } else {
        playSfx("ball");
      }
      await finalizeRound(finalHits);
      return;
    }

    // Sequential staggered 10-ball draw (~90ms per ball) with ascending gem pitch on hits
    let runningHits = 0;
    drawnBalls.forEach((ball, idx) => {
      const timer = setTimeout(() => {
        const isHit = activePickSet.has(ball);
        if (isHit) {
          runningHits += 1;
          playSfx("gem", 1 + runningHits * 0.08);
        } else {
          playSfx("ball", 0.94 + idx * 0.02);
        }

        setRevealedBalls((prev) => [...prev, ball]);

        if (idx === drawnBalls.length - 1) {
          const settleTimer = setTimeout(() => {
            finalizeRound(runningHits);
          }, 120);
          timersRef.current.push(settleTimer);
        }
      }, idx * STAGGER_MS);
      timersRef.current.push(timer);
    });
  };

  const adjustWager = (fn: (cur: number) => number) => {
    if (drawing) return;
    playSfx("click");
    const next = Math.max(0.5, Math.min(balanceMon, fn(Number(wager) || 0)));
    setWager(Number(next.toFixed(2)).toString());
  };

  const hasDrawProgress = revealedBalls.length > 0 || roundFinished;

  return (
    <div className="space-y-4">
      <style>{`
        @keyframes keno-gem-pop {
          0% { transform: scale(0.75); }
          55% { transform: scale(1.1); }
          100% { transform: scale(1); }
        }
        .keno-gem-pop {
          animation: keno-gem-pop 0.28s cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
      `}</style>

      {/* Top Header */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="w-8 h-8 rounded-xl bg-[#6E54FF]/20 border border-[#6E54FF]/45 flex items-center justify-center">
            <Grid3X3 className="w-4 h-4 text-[#8A73FF]" />
          </div>
          <h1 className="font-display font-extrabold text-xl text-white">
            ZK Keno
          </h1>
          <span className="px-2 py-0.5 rounded bg-[#12B76A]/15 border border-[#12B76A]/35 text-[#12B76A] text-[10px] font-bold">
            40-Tile · 10-Ball Fisher-Yates · Zero Seed-Leak ZK
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span className="px-2.5 py-1 rounded-lg bg-[#161B2A] border border-white/[0.08] font-mono-num text-xs text-[#9AA4BF]">
            Picks: <b className="text-white">{picks.length}</b>/{KENO_MAX_PICKS}
          </span>
          <button
            type="button"
            disabled={drawing}
            onClick={() => {
              playSfx("click");
              setInstantMode((v) => !v);
            }}
            className={`px-2.5 py-1 rounded-lg text-xs font-bold border flex items-center gap-1 cursor-pointer ${
              instantMode
                ? "bg-[#6E54FF]/20 border-[#6E54FF] text-[#8A73FF]"
                : "bg-[#161B2A] border-white/[0.08] text-[#9AA4BF] hover:text-white"
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            <span>Instant: {instantMode ? "ON" : "OFF"}</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left Bet Controls */}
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
                disabled={drawing}
                value={wager}
                onChange={(e) => setWager(e.target.value)}
                className="w-full bg-transparent font-mono-num font-bold text-sm text-white focus:outline-none"
              />
              <button
                type="button"
                disabled={drawing}
                onClick={() => adjustWager((cur) => cur / 2)}
                className="px-2 py-1 rounded bg-[#1C2336] text-[11px] font-bold text-[#9AA4BF] hover:text-white cursor-pointer"
              >
                1/2
              </button>
              <button
                type="button"
                disabled={drawing}
                onClick={() => adjustWager((cur) => cur * 2)}
                className="px-2 py-1 rounded bg-[#1C2336] text-[11px] font-bold text-[#9AA4BF] hover:text-white cursor-pointer"
              >
                2x
              </button>
              <button
                type="button"
                disabled={drawing}
                onClick={() => adjustWager(() => balanceMon)}
                className="px-2 py-1 rounded bg-[#1C2336] text-[11px] font-bold text-[#F5A623] hover:text-white cursor-pointer"
              >
                Max
              </button>
            </div>
          </div>

          {/* Risk Selector */}
          <div>
            <div className="flex justify-between text-xs text-[#9AA4BF] mb-1.5">
              <span>Risk Level</span>
              <span className="font-mono-num text-[#00D4FF] font-bold">
                Max {maxRowMult}x
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {(["low", "medium", "high"] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  disabled={drawing}
                  onClick={() => {
                    playSfx("click");
                    setRisk(r);
                  }}
                  className={`py-2 rounded-xl text-xs font-bold uppercase border transition-colors cursor-pointer ${
                    risk === r
                      ? "bg-[#6E54FF] border-[#8A73FF] text-white shadow-[0_0_12px_rgba(110,84,255,0.35)]"
                      : "bg-[#0B0D14] border-white/[0.06] text-[#9AA4BF] hover:text-white"
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          {/* Auto Pick & Clear Buttons */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={drawing}
              onClick={handleAutoPick}
              className="py-2.5 rounded-xl bg-[#1C2336] hover:bg-[#26304A] disabled:opacity-45 border border-white/[0.08] text-xs font-bold text-white flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Wand2 className="w-3.5 h-3.5 text-[#00D4FF]" />
              <span>Auto Pick</span>
            </button>
            <button
              type="button"
              disabled={drawing || picks.length === 0}
              onClick={handleClear}
              className="py-2.5 rounded-xl bg-[#0B0D14] hover:bg-[#1C2336] disabled:opacity-40 border border-white/[0.08] text-xs font-bold text-[#9AA4BF] hover:text-white flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5 text-[#FF4D6D]" />
              <span>Clear</span>
            </button>
          </div>

          {/* Live Status Summary Box */}
          <div className="p-3 rounded-xl bg-[#0B0D14] border border-white/[0.06] flex items-center justify-between">
            <div>
              <div className="text-[11px] text-[#9AA4BF]">
                {hasDrawProgress
                  ? `Live Hits (${revealedBalls.length}/${KENO_DRAW_COUNT} drawn)`
                  : "Max Potential Win"}
              </div>
              <div className="font-mono-num font-bold text-base text-[#F5A623] mt-0.5">
                {lastSummary
                  ? `${lastSummary.payoutMon.toFixed(3)} MON`
                  : hasDrawProgress
                    ? `${liveHits} / ${picks.length} Matched`
                    : `${Math.min(numericWager + kellyMaxPayoutMon, numericWager * maxRowMult).toFixed(2)} MON`}
              </div>
            </div>
            {lastSummary ? (
              <div className="text-right">
                <div className="text-[11px] text-[#9AA4BF]">Multiplier</div>
                <div
                  className={`font-mono-num font-extrabold text-base mt-0.5 ${
                    lastSummary.multiplier >= 10
                      ? "text-[#F5A623]"
                      : lastSummary.multiplier > 0
                        ? "text-[#00D4FF]"
                        : "text-[#FF4D6D]"
                  }`}
                >
                  {lastSummary.multiplier}x
                </div>
              </div>
            ) : null}
          </div>

          {/* Primary Play Button */}
          <button
            type="button"
            disabled={
              drawing ||
              picks.length === 0 ||
              numericWager <= 0 ||
              numericWager > balanceMon
            }
            onClick={executeDraw}
            className="w-full py-3.5 rounded-xl bg-[#6E54FF] hover:bg-[#826BFF] disabled:opacity-45 text-white font-display font-extrabold text-base shadow-[0_0_24px_rgba(110,84,255,0.4)] flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <Sparkles className="w-4 h-4" />
            <span>
              {drawing
                ? `Drawing Ball ${Math.min(KENO_DRAW_COUNT, revealedBalls.length + 1)}/10...`
                : picks.length === 0
                  ? "Select 1–10 Tiles"
                  : `Draw 10 Balls (${picks.length} Picks)`}
            </span>
          </button>

          {lastReceipt ? (
            <button
              type="button"
              onClick={() => inspectReceipt(lastReceipt)}
              className="w-full p-2.5 rounded-xl bg-[#12B76A]/15 hover:bg-[#12B76A]/25 border border-[#12B76A]/35 text-[#12B76A] text-xs font-bold flex items-center justify-between cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4" />
                ZK Proof {lastReceipt.id}
              </span>
              <span className="font-mono-num">Verify in WASM →</span>
            </button>
          ) : null}
        </div>

        {/* Right 8x5 Interactive Neon Grid + Dynamic Payout Bar */}
        <div className="lg:col-span-8 rounded-2xl bg-[#121622] border border-white/[0.08] p-4 sm:p-6 flex flex-col justify-between gap-5">
          {/* 8x5 Grid (1..40) */}
          <div className="grid grid-cols-8 gap-2 sm:gap-2.5">
            {TILE_NUMBERS.map((num) => {
              const isPicked = pickSet.has(num);
              const isDrawn = revealedSet.has(num);
              const isMatch = isPicked && isDrawn;
              const isGoldMatch = isMatch && liveHits >= Math.max(4, picks.length - 1);

              return (
                <button
                  key={num}
                  type="button"
                  disabled={drawing}
                  onClick={() => toggleTile(num)}
                  aria-label={`Keno tile ${num}`}
                  className={`relative aspect-square rounded-xl border font-mono-num font-extrabold text-sm sm:text-base flex flex-col items-center justify-center transition-all duration-150 select-none cursor-pointer ${
                    isMatch
                      ? isGoldMatch
                        ? "bg-[#F5A623]/25 border-[#F5A623] text-[#F5A623] shadow-[0_0_22px_rgba(245,166,35,0.5)] keno-gem-pop"
                        : "bg-[#00D4FF]/22 border-[#00D4FF] text-[#00D4FF] shadow-[0_0_20px_rgba(0,212,255,0.45)] keno-gem-pop"
                      : isPicked
                        ? "bg-[#6E54FF] border-[#8A73FF] text-white shadow-[0_0_16px_rgba(110,84,255,0.45)] -translate-y-0.5"
                        : isDrawn
                          ? "bg-[#0B0D14] border-[#FF4D6D]/50 text-[#FF4D6D] shadow-[inset_0_0_12px_rgba(255,77,109,0.2)]"
                          : "bg-[#1C2336] hover:bg-[#26304A] border-white/[0.08] text-[#9AA4BF] hover:text-white hover:-translate-y-0.5"
                  }`}
                >
                  {isMatch ? (
                    <>
                      <Gem
                        className={`w-4 h-4 sm:w-5 sm:h-5 mb-0.5 ${
                          isGoldMatch ? "text-[#F5A623]" : "text-[#00D4FF]"
                        }`}
                      />
                      <span className="text-[11px] sm:text-xs leading-none">
                        {num}
                      </span>
                    </>
                  ) : (
                    <span>{num}</span>
                  )}
                  {isDrawn && !isPicked ? (
                    <span className="absolute bottom-1 w-1.5 h-1.5 rounded-full bg-[#FF4D6D]" />
                  ) : null}
                </button>
              );
            })}
          </div>

          {/* Dynamic Hit-Count Multiplier Payout Bar */}
          <div className="space-y-2">
            {picks.length === 0 ? (
              <div className="p-4 rounded-xl bg-[#0B0D14] border border-white/[0.07] text-center text-xs text-[#636D8A] font-mono-num">
                Select 1 to 10 numbers on the 8x5 board to preview live hit-count multipliers
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between text-[11px] font-mono-num text-[#9AA4BF]">
                  <span>
                    Hit-Count Payout Ladder ({risk.toUpperCase()} Risk · {picks.length}{" "}
                    Picks)
                  </span>
                  {hasDrawProgress ? (
                    <span className="text-[#00D4FF] font-bold">
                      Current: {liveHits} {liveHits === 1 ? "Hit" : "Hits"} (
                      {getKenoMultiplier(risk, picks.length, liveHits)}x)
                    </span>
                  ) : null}
                </div>

                <div
                  className="grid gap-1.5"
                  style={{
                    gridTemplateColumns: `repeat(${payoutRow.length}, minmax(0, 1fr))`,
                  }}
                >
                  {payoutRow.map((mult, hitCount) => {
                    const isActiveHit = hasDrawProgress && liveHits === hitCount;
                    const prob = computeKenoHitProbabilityPct(
                      picks.length,
                      hitCount
                    );
                    const isJackpot = mult >= 50;

                    return (
                      <div
                        key={hitCount}
                        title={`${hitCount} Hits · ${mult}x · Chance ${prob.toFixed(3)}%`}
                        className={`rounded-xl px-1.5 py-2 border text-center transition-all duration-150 ${
                          isActiveHit
                            ? mult > 0
                              ? isJackpot
                                ? "bg-[#F5A623]/25 border-[#F5A623] ring-1 ring-[#F5A623] shadow-[0_0_18px_rgba(245,166,35,0.45)] -translate-y-0.5"
                                : "bg-[#00D4FF]/20 border-[#00D4FF] ring-1 ring-[#00D4FF] shadow-[0_0_16px_rgba(0,212,255,0.4)] -translate-y-0.5"
                              : "bg-[#FF4D6D]/15 border-[#FF4D6D]/60"
                            : "bg-[#0B0D14] border-white/[0.07]"
                        }`}
                      >
                        <div
                          className={`font-mono-num font-extrabold text-[11px] sm:text-xs truncate ${
                            mult === 0
                              ? "text-[#636D8A]"
                              : isJackpot
                                ? "text-[#F5A623]"
                                : "text-[#00D4FF]"
                          }`}
                        >
                          {mult}x
                        </div>
                        <div
                          className={`text-[10px] font-mono-num mt-0.5 ${
                            isActiveHit ? "text-white font-bold" : "text-[#9AA4BF]"
                          }`}
                        >
                          {hitCount}x
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
