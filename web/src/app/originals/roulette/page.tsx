"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Crown,
  Flame,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";
import { usePlatform } from "@/context/PlatformContext";
import { ProofReceipt } from "@/lib/cryptoEngine";
import {
  deriveRouletteSpin,
  getRouletteColor,
  isRouletteBait,
  ROULETTE_MULTIPLIERS,
  ROULETTE_TAPE_ORDER,
  RouletteColor,
} from "@/lib/newGamesMath";
import { playSfx } from "@/lib/soundFx";

const TILE_WIDTH = 76;
const TILE_GAP = 8;
const TILE_STRIDE = TILE_WIDTH + TILE_GAP;
const TAPE_CYCLES = 10;
const SLOTS_PER_CYCLE = ROULETTE_TAPE_ORDER.length; // 15

interface HistoryEntry {
  slot: number;
  color: RouletteColor;
  isBait: boolean;
}

const INITIAL_HISTORY: HistoryEntry[] = [
  { slot: 0, color: "gold", isBait: false },
  { slot: 11, color: "black", isBait: true },
  { slot: 3, color: "red", isBait: false },
  { slot: 14, color: "black", isBait: false },
  { slot: 6, color: "red", isBait: false },
  { slot: 4, color: "red", isBait: true },
  { slot: 9, color: "black", isBait: false },
  { slot: 2, color: "red", isBait: false },
  { slot: 12, color: "black", isBait: false },
  { slot: 7, color: "red", isBait: false },
  { slot: 8, color: "black", isBait: false },
  { slot: 5, color: "red", isBait: false },
  { slot: 10, color: "black", isBait: false },
  { slot: 1, color: "red", isBait: false },
  { slot: 13, color: "black", isBait: false },
];

export default function RouletteGamePage() {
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
  const [selectedLane, setSelectedLane] = useState<RouletteColor>("red");
  const [instantSpin, setInstantSpin] = useState<boolean>(false);
  const [spinning, setSpinning] = useState<boolean>(false);
  const [history, setHistory] = useState<HistoryEntry[]>(INITIAL_HISTORY);
  const [landedSlot, setLandedSlot] = useState<number>(0);
  const [landedTileIdx, setLandedTileIdx] = useState<number>(
    SLOTS_PER_CYCLE + ROULETTE_TAPE_ORDER.indexOf(0)
  );
  const [winBanner, setWinBanner] = useState<{
    won: boolean;
    slot: number;
    color: RouletteColor;
    isBait: boolean;
    payoutMon: number;
    multiplier: number;
  } | null>(null);
  const [lastReceipt, setLastReceipt] = useState<ProofReceipt | null>(null);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const currentSlotIndexRef = useRef<number>(ROULETTE_TAPE_ORDER.indexOf(0));
  const currentSubOffsetRef = useRef<number>(0);
  const activeTranslateRef = useRef<number>(0);

  const tapeTiles = useMemo(() => {
    const out: Array<{ key: number; slot: number; color: RouletteColor; isBait: boolean }> = [];
    for (let c = 0; c < TAPE_CYCLES; c++) {
      for (let i = 0; i < SLOTS_PER_CYCLE; i++) {
        const slot = ROULETTE_TAPE_ORDER[i];
        out.push({
          key: c * SLOTS_PER_CYCLE + i,
          slot,
          color: getRouletteColor(slot),
          isBait: isRouletteBait(slot),
        });
      }
    }
    return out;
  }, []);

  const computeTranslateForIndex = useCallback(
    (tileIdx: number, subOffset: number) => {
      const vpWidth = viewportRef.current?.clientWidth ?? 720;
      const tileCenter = tileIdx * TILE_STRIDE + TILE_WIDTH / 2 + subOffset * TILE_WIDTH;
      return vpWidth / 2 - tileCenter;
    },
    []
  );

  const applyTransform = useCallback((x: number) => {
    activeTranslateRef.current = x;
    if (trackRef.current) {
      trackRef.current.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0)`;
    }
  }, []);

  // Center initial tile on mount and on viewport resize (when idle)
  useEffect(() => {
    const recenter = () => {
      if (spinning) return;
      const restIdx = SLOTS_PER_CYCLE + currentSlotIndexRef.current;
      const x = computeTranslateForIndex(restIdx, currentSubOffsetRef.current);
      applyTransform(x);
    };
    recenter();
    window.addEventListener("resize", recenter);
    return () => {
      window.removeEventListener("resize", recenter);
    };
  }, [applyTransform, computeTranslateForIndex, spinning]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const numericWager = Number(wager) || 0;
  const laneMultiplier = ROULETTE_MULTIPLIERS[selectedLane];
  const potentialPayout = Math.min(
    numericWager + kellyMaxPayoutMon,
    numericWager * laneMultiplier
  );

  const ribbonCounts = useMemo(() => {
    let red = 0;
    let gold = 0;
    let black = 0;
    let bait = 0;
    for (const h of history) {
      if (h.color === "red") red++;
      else if (h.color === "gold") gold++;
      else black++;
      if (h.isBait) bait++;
    }
    return { red, gold, black, bait };
  }, [history]);

  const executeSpin = useCallback(
    async (overrideLane?: RouletteColor) => {
      const betLane = overrideLane ?? selectedLane;
      if (overrideLane) setSelectedLane(overrideLane);

      const bet = Number(wager);
      if (!Number.isFinite(bet) || bet <= 0 || bet > balanceMon || spinning) {
        return;
      }

      playSfx("click");
      setSpinning(true);
      setWinBanner(null);

      try {
        const n = consumeNonce();
        const outcome = await deriveRouletteSpin(activeServerSeed, clientSeed, n);
        const targetSlotIdx = ROULETTE_TAPE_ORDER.indexOf(outcome.slot);

        const startIdx = SLOTS_PER_CYCLE + currentSlotIndexRef.current;
        const spinCycles = instantSpin ? 2 : 6;
        const endIdx = (1 + spinCycles) * SLOTS_PER_CYCLE + targetSlotIdx;

        const startX = computeTranslateForIndex(
          startIdx,
          currentSubOffsetRef.current
        );
        const endX = computeTranslateForIndex(endIdx, outcome.subOffset);

        applyTransform(startX);

        const durationMs = instantSpin ? 260 : 2850;
        const vpWidth = viewportRef.current?.clientWidth ?? 720;

        await new Promise<void>((resolve) => {
          const startTime = performance.now();
          let lastTickTile = Math.floor((vpWidth / 2 - startX) / TILE_STRIDE);
          let lastTickAt = 0;

          const stepFrame = (now: number) => {
            const elapsed = now - startTime;
            const t = Math.min(1, elapsed / durationMs);
            // Smooth cubic-quartic deceleration mimicking authentic mechanical friction
            const eased = 1 - Math.pow(1 - t, 4.15);
            const currentX = startX + (endX - startX) * eased;
            applyTransform(currentX);

            const passedTile = Math.floor(
              (vpWidth / 2 - currentX) / TILE_STRIDE
            );
            if (passedTile !== lastTickTile) {
              lastTickTile = passedTile;
              if (!instantSpin && now - lastTickAt >= 34) {
                lastTickAt = now;
                const pitch = Math.max(0.78, 1.18 - eased * 0.36);
                playSfx("tick", pitch);
              }
            }

            if (t < 1) {
              rafRef.current = requestAnimationFrame(stepFrame);
            } else {
              rafRef.current = null;
              resolve();
            }
          };

          rafRef.current = requestAnimationFrame(stepFrame);
        });

        // Snap seamlessly to cycle 1 equivalent offset so infinite spins never drift out of range
        currentSlotIndexRef.current = targetSlotIdx;
        currentSubOffsetRef.current = outcome.subOffset;
        const settledRestIdx = SLOTS_PER_CYCLE + targetSlotIdx;
        applyTransform(
          computeTranslateForIndex(settledRestIdx, outcome.subOffset)
        );
        setLandedTileIdx(settledRestIdx);
        setLandedSlot(outcome.slot);

        const won = outcome.color === betLane;
        const mult = won ? ROULETTE_MULTIPLIERS[betLane] : 0;
        const payout = won
          ? Math.min(
              bet + kellyMaxPayoutMon,
              Number((bet * mult).toFixed(4))
            )
          : 0;

        if (won) {
          playSfx(betLane === "gold" ? "bigwin" : "win");
        } else {
          playSfx("mine");
        }

        setHistory((prev) => [
          {
            slot: outcome.slot,
            color: outcome.color,
            isBait: outcome.isBait,
          },
          ...prev.slice(0, 14),
        ]);

        setWinBanner({
          won,
          slot: outcome.slot,
          color: outcome.color,
          isBait: outcome.isBait,
          payoutMon: payout,
          multiplier: mult,
        });

        const receipt = await recordGameSettlement({
          domain: "originals",
          gameKey: "roulette",
          gameName: "X-Roulette",
          wagerMon: bet,
          payoutMon: payout,
          multiplier: mult,
          usedNonce: n,
          summaryDetail: `Landed #${outcome.slot} (${outcome.color.toUpperCase()}${outcome.isBait ? " · BAIT" : ""}) vs Bet ${betLane.toUpperCase()} -> ${won ? `${mult}x WIN` : "MISS"}`,
        });
        setLastReceipt(receipt);
      } finally {
        setSpinning(false);
      }
    },
    [
      activeServerSeed,
      applyTransform,
      balanceMon,
      clientSeed,
      computeTranslateForIndex,
      consumeNonce,
      instantSpin,
      kellyMaxPayoutMon,
      recordGameSettlement,
      selectedLane,
      spinning,
      wager,
    ]
  );

  const adjustWager = (fn: (cur: number) => number) => {
    if (spinning) return;
    playSfx("click");
    const next = Math.max(0.5, Math.min(balanceMon, fn(Number(wager) || 0)));
    setWager(Number(next.toFixed(2)).toString());
  };

  return (
    <div className="space-y-4">
      {/* Header + 15-Roll Color Ribbon */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="w-8 h-8 rounded-xl bg-[#FF4D6D]/15 border border-[#FF4D6D]/35 flex items-center justify-center">
            <Flame className="w-4 h-4 text-[#FF4D6D]" />
          </div>
          <h1 className="font-display font-extrabold text-xl text-white">
            X-Roulette
          </h1>
          <span className="px-2 py-0.5 rounded bg-[#12B76A]/15 border border-[#12B76A]/35 text-[#12B76A] text-[10px] font-bold">
            15-Slot · 14x Gold · Zero Seed-Leak ZK
          </span>
        </div>

        {/* Recent 15-Roll Ribbon */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="hidden sm:flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[#161B2A] border border-white/[0.07] text-[11px] font-mono-num">
            <span className="text-[#FF4D6D] font-bold">R {ribbonCounts.red}</span>
            <span className="text-[#F5A623] font-bold">G {ribbonCounts.gold}</span>
            <span className="text-[#9AA4BF] font-bold">B {ribbonCounts.black}</span>
            <span className="text-[#00D4FF] font-bold">
              BAIT {ribbonCounts.bait}
            </span>
          </div>
          <div className="flex items-center gap-1">
            {history.slice(0, 15).map((item, idx) => (
              <div
                key={`${idx}-${item.slot}`}
                title={`#${item.slot} ${item.color.toUpperCase()}${item.isBait ? " (Bait)" : ""}`}
                className={`relative w-7 h-7 rounded-lg font-mono-num text-[11px] font-bold flex items-center justify-center border transition-transform ${
                  idx === 0 ? "scale-105 ring-1 ring-white/40" : "opacity-85"
                } ${
                  item.color === "gold"
                    ? "bg-[#F5A623]/20 border-[#F5A623]/70 text-[#F5A623] shadow-[0_0_10px_rgba(245,166,35,0.3)]"
                    : item.color === "red"
                      ? "bg-[#FF4D6D]/20 border-[#FF4D6D]/55 text-[#FF4D6D]"
                      : "bg-[#161B2A] border-white/[0.12] text-[#9AA4BF]"
                }`}
              >
                {item.slot}
                {item.isBait ? (
                  <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-[#00D4FF] shadow-[0_0_6px_#00D4FF]" />
                ) : null}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Main Decelerating Tape Arena */}
      <div className="rounded-2xl bg-[#121622] border border-white/[0.08] p-4 sm:p-6 space-y-5 relative overflow-hidden">
        {/* Top Status Bar inside Arena */}
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2 text-xs">
            <span className="px-2.5 py-1 rounded-lg bg-[#0B0D14] border border-white/[0.07] font-mono-num text-[#9AA4BF]">
              Last Slot:{" "}
              <strong
                className={
                  getRouletteColor(landedSlot) === "gold"
                    ? "text-[#F5A623]"
                    : getRouletteColor(landedSlot) === "red"
                      ? "text-[#FF4D6D]"
                      : "text-white"
                }
              >
                #{landedSlot} ({getRouletteColor(landedSlot).toUpperCase()})
              </strong>
            </span>
            {isRouletteBait(landedSlot) ? (
              <span className="px-2 py-1 rounded-lg bg-[#00D4FF]/15 border border-[#00D4FF]/40 text-[#00D4FF] text-[10px] font-bold uppercase tracking-wider flex items-center gap-1">
                <Sparkles className="w-3 h-3" />
                Bait Flank (#4 / #11)
              </span>
            ) : null}
          </div>

          <button
            type="button"
            disabled={spinning}
            onClick={() => {
              playSfx("click");
              setInstantSpin((v) => !v);
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold border flex items-center gap-1.5 transition-colors cursor-pointer ${
              instantSpin
                ? "bg-[#6E54FF]/20 border-[#6E54FF] text-[#8A73FF]"
                : "bg-[#0B0D14] border-white/[0.08] text-[#9AA4BF] hover:text-white"
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            <span>Instant Spin: {instantSpin ? "ON" : "OFF"}</span>
          </button>
        </div>

        {/* Horizontal Wheel Viewport */}
        <div
          ref={viewportRef}
          className="relative h-[132px] rounded-2xl bg-[#0B0D14] border border-white/[0.09] overflow-hidden flex items-center select-none"
        >
          {/* Left & Right Obsidian Vignettes */}
          <div
            className="pointer-events-none absolute inset-y-0 left-0 w-24 z-20"
            style={{
              background:
                "linear-gradient(90deg, #0B0D14 0%, rgba(11,13,20,0.82) 45%, transparent 100%)",
            }}
          />
          <div
            className="pointer-events-none absolute inset-y-0 right-0 w-24 z-20"
            style={{
              background:
                "linear-gradient(270deg, #0B0D14 0%, rgba(11,13,20,0.82) 45%, transparent 100%)",
            }}
          />

          {/* Center Laser Pointer */}
          <div className="pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 z-30 flex flex-col items-center justify-between">
            <div className="w-0 h-0 border-l-[7px] border-r-[7px] border-t-[9px] border-l-transparent border-r-transparent border-t-[#00D4FF] drop-shadow-[0_0_8px_#00D4FF]" />
            <div className="w-[2px] flex-1 bg-gradient-to-b from-[#00D4FF] via-white to-[#00D4FF] shadow-[0_0_14px_rgba(0,212,255,0.9)]" />
            <div className="w-0 h-0 border-l-[7px] border-r-[7px] border-b-[9px] border-l-transparent border-r-transparent border-b-[#00D4FF] drop-shadow-[0_0_8px_#00D4FF]" />
          </div>

          {/* Win Shockwave Overlay */}
          {winBanner?.won && !spinning ? (
            <div
              className="pointer-events-none absolute inset-0 z-10 animate-pulse"
              style={{
                background:
                  winBanner.color === "gold"
                    ? "radial-gradient(circle at 50% 50%, rgba(245,166,35,0.22), transparent 62%)"
                    : "radial-gradient(circle at 50% 50%, rgba(0,212,255,0.16), transparent 62%)",
              }}
            />
          ) : null}

          {/* Moving Tape Track */}
          <div
            ref={trackRef}
            className="flex items-center will-change-transform"
            style={{ gap: `${TILE_GAP}px` }}
          >
            {tapeTiles.map((tile) => {
              const isHighlighted = !spinning && tile.key === landedTileIdx;
              return (
                <div
                  key={tile.key}
                  style={{ width: `${TILE_WIDTH}px`, height: "86px" }}
                  className={`relative shrink-0 rounded-xl border flex flex-col items-center justify-center transition-shadow ${
                    tile.color === "gold"
                      ? "bg-gradient-to-b from-[#F5A623]/30 via-[#F5A623]/15 to-[#0B0D14] border-[#F5A623]/70 text-[#F5A623]"
                      : tile.color === "red"
                        ? "bg-gradient-to-b from-[#FF4D6D]/30 via-[#FF4D6D]/15 to-[#0B0D14] border-[#FF4D6D]/55 text-[#FF4D6D]"
                        : "bg-gradient-to-b from-[#1C2336] via-[#161B2A] to-[#0B0D14] border-white/[0.12] text-[#F5F7FF]"
                  } ${
                    isHighlighted
                      ? tile.color === "gold"
                        ? "ring-2 ring-[#F5A623] shadow-[0_0_26px_rgba(245,166,35,0.55)]"
                        : tile.color === "red"
                          ? "ring-2 ring-[#FF4D6D] shadow-[0_0_22px_rgba(255,77,109,0.45)]"
                          : "ring-2 ring-[#00D4FF] shadow-[0_0_22px_rgba(0,212,255,0.4)]"
                      : ""
                  }`}
                >
                  {tile.color === "gold" ? (
                    <Crown className="w-5 h-5 mb-0.5 text-[#F5A623]" />
                  ) : null}
                  <span className="font-display font-extrabold font-mono-num text-2xl leading-none">
                    {tile.slot}
                  </span>
                  <span className="text-[9px] font-mono-num uppercase tracking-wider opacity-75 mt-1">
                    {tile.color === "gold" ? "14x" : "2x"}
                  </span>
                  {tile.isBait ? (
                    <span className="absolute top-1 right-1 px-1 py-0.2 rounded bg-[#00D4FF]/20 text-[#00D4FF] text-[8px] font-bold tracking-tight">
                      BAIT
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>

        {/* Result Banner */}
        <div className="min-h-[44px] flex items-center justify-between flex-wrap gap-2">
          {winBanner ? (
            <div
              className={`w-full px-4 py-2.5 rounded-xl border flex items-center justify-between flex-wrap gap-2 ${
                winBanner.won
                  ? winBanner.color === "gold"
                    ? "bg-[#F5A623]/15 border-[#F5A623]/55"
                    : "bg-[#00D4FF]/12 border-[#00D4FF]/45"
                  : "bg-[#FF4D6D]/10 border-[#FF4D6D]/35"
              }`}
            >
              <div className="flex items-center gap-2 text-sm font-bold">
                <span
                  className={
                    winBanner.won
                      ? winBanner.color === "gold"
                        ? "text-[#F5A623]"
                        : "text-[#00D4FF]"
                      : "text-[#FF4D6D]"
                  }
                >
                  {winBanner.won
                    ? winBanner.color === "gold"
                      ? `JACKPOT 14x HIT ON #0!`
                      : `WINNER! ${winBanner.multiplier}x ON #${winBanner.slot} ${winBanner.color.toUpperCase()}`
                    : `LANDED #${winBanner.slot} ${winBanner.color.toUpperCase()}${winBanner.isBait ? " (BAIT!)" : ""} — MISS`}
                </span>
              </div>
              <div className="font-mono-num font-bold text-sm text-[#F5A623]">
                {winBanner.won
                  ? `+${winBanner.payoutMon.toFixed(3)} MON`
                  : "0.000 MON"}
              </div>
            </div>
          ) : (
            <div className="text-xs text-[#636D8A] font-mono-num">
              Pick a lane below and spin — every roll is deterministically derived from HMAC-SHA256(serverSeed, clientSeed, nonce).
            </div>
          )}
        </div>
      </div>

      {/* Controls + 3 Bet Lanes */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Wager & Spin Controls */}
        <div className="lg:col-span-4 rounded-2xl bg-[#161B2A] border border-white/[0.08] p-4 space-y-4">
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
                disabled={spinning}
                value={wager}
                onChange={(e) => setWager(e.target.value)}
                className="w-full bg-transparent font-mono-num font-bold text-sm text-white focus:outline-none"
              />
              <button
                type="button"
                disabled={spinning}
                onClick={() => adjustWager((cur) => cur / 2)}
                className="px-2 py-1 rounded bg-[#1C2336] text-[11px] font-bold text-[#9AA4BF] hover:text-white cursor-pointer"
              >
                1/2
              </button>
              <button
                type="button"
                disabled={spinning}
                onClick={() => adjustWager((cur) => cur * 2)}
                className="px-2 py-1 rounded bg-[#1C2336] text-[11px] font-bold text-[#9AA4BF] hover:text-white cursor-pointer"
              >
                2x
              </button>
              <button
                type="button"
                disabled={spinning}
                onClick={() => adjustWager(() => balanceMon)}
                className="px-2 py-1 rounded bg-[#1C2336] text-[11px] font-bold text-[#F5A623] hover:text-white cursor-pointer"
              >
                Max
              </button>
            </div>
            {/* Quick Chip Presets */}
            <div className="grid grid-cols-4 gap-1.5 mt-2">
              {[1, 5, 25, 100].map((chip) => (
                <button
                  key={chip}
                  type="button"
                  disabled={spinning}
                  onClick={() => adjustWager((cur) => cur + chip)}
                  className="py-1.5 rounded-lg bg-[#0B0D14] hover:bg-[#1C2336] border border-white/[0.07] font-mono-num text-[11px] font-bold text-[#9AA4BF] hover:text-white cursor-pointer"
                >
                  +{chip}
                </button>
              ))}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[#0B0D14] border border-white/[0.06] flex items-center justify-between">
            <div>
              <div className="text-[11px] text-[#9AA4BF]">Selected Lane</div>
              <div className="font-display font-bold text-sm text-white uppercase mt-0.5">
                {selectedLane} ({laneMultiplier}x)
              </div>
            </div>
            <div className="text-right">
              <div className="text-[11px] text-[#9AA4BF]">Est. Payout</div>
              <div className="font-mono-num font-bold text-sm text-[#F5A623] mt-0.5">
                {potentialPayout.toFixed(2)} MON
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={spinning || numericWager <= 0 || numericWager > balanceMon}
            onClick={() => executeSpin()}
            className="w-full py-3.5 rounded-xl bg-[#6E54FF] hover:bg-[#826BFF] disabled:opacity-45 text-white font-display font-extrabold text-base shadow-[0_0_24px_rgba(110,84,255,0.4)] flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <Zap className="w-4 h-4" />
            <span>
              {spinning
                ? "Spinning Wheel..."
                : `Spin ${selectedLane.toUpperCase()} (${laneMultiplier}x)`}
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

        {/* 3 Iconic Bet Lanes */}
        <div className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-3 gap-3">
          {/* RED 2x */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => {
              if (!spinning) {
                playSfx("click");
                setSelectedLane("red");
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                if (!spinning) setSelectedLane("red");
              }
            }}
            className={`rounded-2xl p-4 border flex flex-col justify-between transition-all cursor-pointer ${
              selectedLane === "red"
                ? "bg-gradient-to-b from-[#FF4D6D]/20 to-[#161B2A] border-[#FF4D6D] shadow-[0_0_24px_rgba(255,77,109,0.22)]"
                : "bg-[#161B2A] border-white/[0.08] hover:border-[#FF4D6D]/45"
            }`}
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="px-2.5 py-1 rounded-lg bg-[#FF4D6D]/20 border border-[#FF4D6D]/50 text-[#FF4D6D] font-display font-extrabold text-xs uppercase">
                  Crimson Red
                </span>
                <span className="font-mono-num font-extrabold text-lg text-[#00D4FF]">
                  2x
                </span>
              </div>
              <div className="flex flex-wrap gap-1">
                {[1, 2, 3, 4, 5, 6, 7].map((s) => (
                  <span
                    key={s}
                    className={`w-6 h-6 rounded text-[11px] font-mono-num font-bold flex items-center justify-center ${
                      s === 4
                        ? "bg-[#FF4D6D]/30 border border-[#00D4FF]/60 text-white"
                        : "bg-[#0B0D14] text-[#FF4D6D]"
                    }`}
                  >
                    {s}
                  </span>
                ))}
              </div>
              <div className="text-[11px] text-[#9AA4BF] font-mono-num">
                7/15 Slots · 46.67% Win
              </div>
            </div>

            <button
              type="button"
              disabled={spinning || numericWager <= 0 || numericWager > balanceMon}
              onClick={(e) => {
                e.stopPropagation();
                executeSpin("red");
              }}
              className="mt-4 w-full py-2.5 rounded-xl bg-[#FF4D6D] hover:bg-[#FF6380] disabled:opacity-45 text-white font-display font-extrabold text-xs tracking-wide cursor-pointer"
            >
              Bet Red · Win {(numericWager * 2).toFixed(2)} MON
            </button>
          </div>

          {/* GOLD 14x */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => {
              if (!spinning) {
                playSfx("click");
                setSelectedLane("gold");
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                if (!spinning) setSelectedLane("gold");
              }
            }}
            className={`rounded-2xl p-4 border flex flex-col justify-between transition-all cursor-pointer ${
              selectedLane === "gold"
                ? "bg-gradient-to-b from-[#F5A623]/22 to-[#161B2A] border-[#F5A623] shadow-[0_0_26px_rgba(245,166,35,0.28)]"
                : "bg-[#161B2A] border-white/[0.08] hover:border-[#F5A623]/50"
            }`}
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="px-2.5 py-1 rounded-lg bg-[#F5A623]/20 border border-[#F5A623]/55 text-[#F5A623] font-display font-extrabold text-xs uppercase flex items-center gap-1">
                  <Crown className="w-3.5 h-3.5" />
                  Monad Gold
                </span>
                <span className="font-mono-num font-extrabold text-lg text-[#F5A623]">
                  14x
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-9 h-9 rounded-xl bg-[#F5A623]/25 border border-[#F5A623] text-[#F5A623] font-mono-num font-extrabold text-base flex items-center justify-center shadow-[0_0_14px_rgba(245,166,35,0.3)]">
                  0
                </span>
                <span className="text-[11px] text-[#9AA4BF]">
                  Zero Slot Jackpot · Flanked by Bait #4 & #11
                </span>
              </div>
              <div className="text-[11px] text-[#9AA4BF] font-mono-num">
                1/15 Slot · 6.67% Win
              </div>
            </div>

            <button
              type="button"
              disabled={spinning || numericWager <= 0 || numericWager > balanceMon}
              onClick={(e) => {
                e.stopPropagation();
                executeSpin("gold");
              }}
              className="mt-4 w-full py-2.5 rounded-xl bg-[#F5A623] hover:bg-[#FFB739] disabled:opacity-45 text-[#0B0D14] font-display font-extrabold text-xs tracking-wide cursor-pointer"
            >
              Bet Gold · Win {(numericWager * 14).toFixed(2)} MON
            </button>
          </div>

          {/* BLACK 2x */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => {
              if (!spinning) {
                playSfx("click");
                setSelectedLane("black");
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                if (!spinning) setSelectedLane("black");
              }
            }}
            className={`rounded-2xl p-4 border flex flex-col justify-between transition-all cursor-pointer ${
              selectedLane === "black"
                ? "bg-gradient-to-b from-[#6E54FF]/22 to-[#161B2A] border-[#6E54FF] shadow-[0_0_24px_rgba(110,84,255,0.24)]"
                : "bg-[#161B2A] border-white/[0.08] hover:border-white/25"
            }`}
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="px-2.5 py-1 rounded-lg bg-[#0B0D14] border border-white/20 text-white font-display font-extrabold text-xs uppercase">
                  Obsidian Black
                </span>
                <span className="font-mono-num font-extrabold text-lg text-[#00D4FF]">
                  2x
                </span>
              </div>
              <div className="flex flex-wrap gap-1">
                {[8, 9, 10, 11, 12, 13, 14].map((s) => (
                  <span
                    key={s}
                    className={`w-6 h-6 rounded text-[11px] font-mono-num font-bold flex items-center justify-center ${
                      s === 11
                        ? "bg-[#1C2336] border border-[#00D4FF]/60 text-white"
                        : "bg-[#0B0D14] text-[#9AA4BF]"
                    }`}
                  >
                    {s}
                  </span>
                ))}
              </div>
              <div className="text-[11px] text-[#9AA4BF] font-mono-num">
                7/15 Slots · 46.67% Win
              </div>
            </div>

            <button
              type="button"
              disabled={spinning || numericWager <= 0 || numericWager > balanceMon}
              onClick={(e) => {
                e.stopPropagation();
                executeSpin("black");
              }}
              className="mt-4 w-full py-2.5 rounded-xl bg-[#1C2336] hover:bg-[#27314A] border border-white/15 disabled:opacity-45 text-white font-display font-extrabold text-xs tracking-wide cursor-pointer"
            >
              Bet Black · Win {(numericWager * 2).toFixed(2)} MON
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
