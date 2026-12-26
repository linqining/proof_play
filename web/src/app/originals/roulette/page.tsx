"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Crown, Flame, ShieldCheck, Sparkles, Zap } from "lucide-react";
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
const SLOTS_PER_CYCLE = ROULETTE_TAPE_ORDER.length;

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
    SLOTS_PER_CYCLE + ROULETTE_TAPE_ORDER.indexOf(0),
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
    const out: Array<{
      key: number;
      slot: number;
      color: RouletteColor;
      isBait: boolean;
    }> = [];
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
      const tileCenter =
        tileIdx * TILE_STRIDE + TILE_WIDTH / 2 + subOffset * TILE_WIDTH;
      return vpWidth / 2 - tileCenter;
    },
    [],
  );

  const applyTransform = useCallback((x: number) => {
    activeTranslateRef.current = x;
    if (trackRef.current) {
      trackRef.current.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0)`;
    }
  }, []);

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
    numericWager * laneMultiplier,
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
        const outcome = await deriveRouletteSpin(
          activeServerSeed,
          clientSeed,
          n,
        );
        const targetSlotIdx = ROULETTE_TAPE_ORDER.indexOf(outcome.slot);

        const startIdx = SLOTS_PER_CYCLE + currentSlotIndexRef.current;
        const spinCycles = instantSpin ? 2 : 6;
        const endIdx = (1 + spinCycles) * SLOTS_PER_CYCLE + targetSlotIdx;

        const startX = computeTranslateForIndex(
          startIdx,
          currentSubOffsetRef.current,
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
            const eased = 1 - Math.pow(1 - t, 4.15);
            const currentX = startX + (endX - startX) * eased;
            applyTransform(currentX);

            const passedTile = Math.floor(
              (vpWidth / 2 - currentX) / TILE_STRIDE,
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

        currentSlotIndexRef.current = targetSlotIdx;
        currentSubOffsetRef.current = outcome.subOffset;
        const settledRestIdx = SLOTS_PER_CYCLE + targetSlotIdx;
        applyTransform(
          computeTranslateForIndex(settledRestIdx, outcome.subOffset),
        );
        setLandedTileIdx(settledRestIdx);
        setLandedSlot(outcome.slot);

        const won = outcome.color === betLane;
        const mult = won ? ROULETTE_MULTIPLIERS[betLane] : 0;
        const payout = won
          ? Math.min(bet + kellyMaxPayoutMon, Number((bet * mult).toFixed(4)))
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
    ],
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
          <div
            style={{
              backgroundColor: "rgba(217,72,65,0.16)",
              borderColor: "rgba(217,72,65,0.4)",
            }}
            className="w-8 h-8 rounded-xl border flex items-center justify-center"
          >
            <Flame
              style={{ color: "var(--semantic-danger)" }}
              className="w-4 h-4"
            />
          </div>
          <h1 className="font-display font-extrabold text-xl text-[var(--text-primary)]">
            X-Roulette
          </h1>
          <span
            style={{
              backgroundColor: "var(--semantic-verified-bg)",
              borderColor: "var(--semantic-verified-border)",
              color: "var(--semantic-verified)",
            }}
            className="px-2 py-0.5 rounded border text-[10px] font-bold"
          >
            15-Slot · 14x Brass · Zero Seed-Leak ZK
          </span>
        </div>

        <div className="flex items-center gap-2 max-w-full overflow-hidden">
          <div className="pp-panel hidden sm:flex items-center gap-2 px-2.5 py-1 rounded-lg text-[11px] font-mono-num shrink-0">
            <span
              style={{ color: "var(--semantic-danger)" }}
              className="font-bold"
            >
              R {ribbonCounts.red}
            </span>
            <span
              style={{ color: "var(--semantic-gold)" }}
              className="font-bold"
            >
              G {ribbonCounts.gold}
            </span>
            <span className="text-[var(--text-secondary)] font-bold">
              B {ribbonCounts.black}
            </span>
            <span className="text-[var(--brand-accent)] font-bold">
              BAIT {ribbonCounts.bait}
            </span>
          </div>
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar py-0.5">
            {history.slice(0, 15).map((item, idx) => (
              <div
                key={`${idx}-${item.slot}`}
                title={`#${item.slot} ${item.color.toUpperCase()}${item.isBait ? " (Bait)" : ""}`}
                style={
                  item.color === "gold"
                    ? {
                        backgroundColor: "var(--semantic-gold-bg)",
                        borderColor: "var(--semantic-gold-border)",
                        color: "var(--semantic-gold)",
                      }
                    : item.color === "red"
                      ? {
                          backgroundColor: "rgba(217,72,65,0.18)",
                          borderColor: "rgba(217,72,65,0.5)",
                          color: "var(--semantic-danger)",
                        }
                      : undefined
                }
                className={`relative shrink-0 w-7 h-7 rounded-lg font-mono-num text-[11px] font-bold flex items-center justify-center border transition-transform ${
                  idx === 0 ? "scale-105 ring-1 ring-white/35" : "opacity-85"
                } ${
                  item.color === "black"
                    ? "pp-panel text-[var(--text-secondary)]"
                    : ""
                }`}
              >
                {item.slot}
                {item.isBait ? (
                  <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-[var(--brand-accent)]" />
                ) : null}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Main Decelerating Tape Arena */}
      <div className="pp-panel pp-ledger-grid rounded-2xl p-4 sm:p-6 space-y-5 relative overflow-hidden">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2 text-xs">
            <span className="pp-well px-2.5 py-1 rounded-lg font-mono-num text-[var(--text-secondary)]">
              Last Slot:{" "}
              <strong
                style={{
                  color:
                    getRouletteColor(landedSlot) === "gold"
                      ? "var(--semantic-gold)"
                      : getRouletteColor(landedSlot) === "red"
                        ? "var(--semantic-danger)"
                        : "var(--text-primary)",
                }}
              >
                #{landedSlot} ({getRouletteColor(landedSlot).toUpperCase()})
              </strong>
            </span>
            {isRouletteBait(landedSlot) ? (
              <span className="pp-well px-2 py-1 rounded-lg text-[var(--brand-accent)] text-[10px] font-bold uppercase tracking-wider flex items-center gap-1">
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
            className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
              instantSpin
                ? "pp-btn-primary"
                : "pp-well text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            <span>Instant Spin: {instantSpin ? "ON" : "OFF"}</span>
          </button>
        </div>

        {/* Horizontal Wheel Viewport */}
        <div
          ref={viewportRef}
          className="pp-well relative h-[112px] sm:h-[132px] rounded-2xl overflow-hidden flex items-center select-none"
        >
          <div
            className="pointer-events-none absolute inset-y-0 left-0 w-24 z-20"
            style={{
              background:
                "linear-gradient(90deg, var(--bg-well) 0%, transparent 100%)",
            }}
          />
          <div
            className="pointer-events-none absolute inset-y-0 right-0 w-24 z-20"
            style={{
              background:
                "linear-gradient(270deg, var(--bg-well) 0%, transparent 100%)",
            }}
          />

          {/* Center Ivory & Brass Pointer */}
          <div className="pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 z-30 flex flex-col items-center justify-between">
            <div className="w-0 h-0 border-l-[7px] border-r-[7px] border-t-[9px] border-l-transparent border-r-transparent border-t-[#F3F0E7]" />
            <div className="w-[2px] flex-1 bg-[#F3F0E7] shadow-[0_0_10px_rgba(243,240,231,0.75)]" />
            <div className="w-0 h-0 border-l-[7px] border-r-[7px] border-b-[9px] border-l-transparent border-r-transparent border-b-[#F3F0E7]" />
          </div>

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
                  style={{
                    width: `${TILE_WIDTH}px`,
                    height: "86px",
                    ...(tile.color === "gold"
                      ? {
                          background:
                            "linear-gradient(180deg, rgba(212,154,42,0.34) 0%, rgba(212,154,42,0.12) 100%)",
                          borderColor: "var(--semantic-gold)",
                          color: "var(--semantic-gold-bright)",
                        }
                      : tile.color === "red"
                        ? {
                            background:
                              "linear-gradient(180deg, rgba(217,72,65,0.32) 0%, rgba(217,72,65,0.12) 100%)",
                            borderColor: "var(--semantic-danger)",
                            color: "#F3807B",
                          }
                        : {}),
                  }}
                  className={`relative shrink-0 rounded-xl border flex flex-col items-center justify-center ${
                    tile.color === "black"
                      ? "pp-tile-key text-[var(--text-primary)]"
                      : ""
                  } ${isHighlighted ? "ring-2 ring-[#F3F0E7]" : ""}`}
                >
                  {tile.color === "gold" ? (
                    <Crown className="w-5 h-5 mb-0.5" />
                  ) : null}
                  <span className="font-display font-extrabold font-mono-num text-2xl leading-none">
                    {tile.slot}
                  </span>
                  <span className="text-[9px] font-mono-num uppercase tracking-wider opacity-75 mt-1">
                    {tile.color === "gold" ? "14x" : "2x"}
                  </span>
                  {tile.isBait ? (
                    <span className="absolute top-1 right-1 px-1 py-0.2 rounded bg-white/10 text-[var(--text-primary)] text-[8px] font-bold tracking-tight">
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
              style={
                winBanner.won
                  ? winBanner.color === "gold"
                    ? {
                        backgroundColor: "var(--semantic-gold-bg)",
                        borderColor: "var(--semantic-gold-border)",
                      }
                    : {
                        backgroundColor: "var(--semantic-verified-bg)",
                        borderColor: "var(--semantic-verified-border)",
                      }
                  : {
                      backgroundColor: "rgba(217,72,65,0.12)",
                      borderColor: "rgba(217,72,65,0.4)",
                    }
              }
              className="w-full px-4 py-2.5 rounded-xl border flex items-center justify-between flex-wrap gap-2"
            >
              <div className="flex items-center gap-2 text-sm font-bold">
                <span
                  style={{
                    color: winBanner.won
                      ? winBanner.color === "gold"
                        ? "var(--semantic-gold)"
                        : "var(--semantic-verified)"
                      : "var(--semantic-danger)",
                  }}
                >
                  {winBanner.won
                    ? winBanner.color === "gold"
                      ? `JACKPOT 14x HIT ON #0!`
                      : `WINNER! ${winBanner.multiplier}x ON #${winBanner.slot} ${winBanner.color.toUpperCase()}`
                    : `LANDED #${winBanner.slot} ${winBanner.color.toUpperCase()}${winBanner.isBait ? " (BAIT!)" : ""} — MISS`}
                </span>
              </div>
              <div
                style={{ color: "var(--semantic-gold)" }}
                className="font-mono-num font-bold text-sm"
              >
                {winBanner.won
                  ? `+${winBanner.payoutMon.toFixed(3)} MON`
                  : "0.000 MON"}
              </div>
            </div>
          ) : (
            <div className="text-xs text-[var(--text-muted)] font-mono-num">
              Pick a lane below and spin — every roll is deterministically
              derived from HMAC-SHA256(serverSeed, clientSeed, nonce).
            </div>
          )}
        </div>
      </div>

      {/* Controls + 3 Bet Lanes */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 pp-panel rounded-2xl p-4 space-y-4">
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
                disabled={spinning}
                value={wager}
                onChange={(e) => setWager(e.target.value)}
                className="w-full bg-transparent font-mono-num font-bold text-sm text-[var(--text-primary)] focus:outline-none"
              />
              <button
                type="button"
                disabled={spinning}
                onClick={() => adjustWager((cur) => cur / 2)}
                className="pp-btn-secondary px-2 py-1 rounded text-[11px] font-bold cursor-pointer"
              >
                1/2
              </button>
              <button
                type="button"
                disabled={spinning}
                onClick={() => adjustWager((cur) => cur * 2)}
                className="pp-btn-secondary px-2 py-1 rounded text-[11px] font-bold cursor-pointer"
              >
                2x
              </button>
              <button
                type="button"
                disabled={spinning}
                onClick={() => adjustWager(() => balanceMon)}
                style={{ color: "var(--semantic-gold)" }}
                className="pp-btn-secondary px-2 py-1 rounded text-[11px] font-bold cursor-pointer"
              >
                Max
              </button>
            </div>
            <div className="grid grid-cols-4 gap-1.5 mt-2">
              {[1, 5, 25, 100].map((chip) => (
                <button
                  key={chip}
                  type="button"
                  disabled={spinning}
                  onClick={() => adjustWager((cur) => cur + chip)}
                  className="pp-well hover:border-[var(--border-strong)] py-1.5 rounded-lg font-mono-num text-[11px] font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  +{chip}
                </button>
              ))}
            </div>
          </div>

          <div className="pp-well p-3 rounded-xl flex items-center justify-between">
            <div>
              <div className="text-[11px] text-[var(--text-secondary)]">
                Selected Lane
              </div>
              <div className="font-display font-bold text-sm text-[var(--text-primary)] uppercase mt-0.5">
                {selectedLane} ({laneMultiplier}x)
              </div>
            </div>
            <div className="text-right">
              <div className="text-[11px] text-[var(--text-secondary)]">
                Est. Payout
              </div>
              <div
                style={{ color: "var(--semantic-gold)" }}
                className="font-mono-num font-bold text-sm mt-0.5"
              >
                {potentialPayout.toFixed(2)} MON
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={spinning || numericWager <= 0 || numericWager > balanceMon}
            onClick={() => executeSpin()}
            className="pp-btn-primary w-full py-3.5 rounded-xl disabled:opacity-45 font-display font-extrabold text-base flex items-center justify-center gap-2 cursor-pointer"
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

        {/* 3 Tactile Bet Lanes */}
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
            style={
              selectedLane === "red"
                ? { borderColor: "var(--semantic-danger)" }
                : undefined
            }
            className="pp-panel rounded-2xl p-4 border flex flex-col justify-between transition-all cursor-pointer"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span
                  style={{
                    backgroundColor: "rgba(217,72,65,0.18)",
                    borderColor: "rgba(217,72,65,0.45)",
                    color: "var(--semantic-danger)",
                  }}
                  className="px-2.5 py-1 rounded-lg border font-display font-extrabold text-xs uppercase"
                >
                  Crimson Red
                </span>
                <span className="font-mono-num font-extrabold text-lg text-[var(--text-primary)]">
                  2x
                </span>
              </div>
              <div className="flex flex-wrap gap-1">
                {[1, 2, 3, 4, 5, 6, 7].map((s) => (
                  <span
                    key={s}
                    style={{ color: "var(--semantic-danger)" }}
                    className={`pp-well w-6 h-6 rounded text-[11px] font-mono-num font-bold flex items-center justify-center ${
                      s === 4 ? "ring-1 ring-[var(--brand-accent)]" : ""
                    }`}
                  >
                    {s}
                  </span>
                ))}
              </div>
              <div className="text-[11px] text-[var(--text-secondary)] font-mono-num">
                7/15 Slots · 46.67% Win
              </div>
            </div>

            <button
              type="button"
              disabled={
                spinning || numericWager <= 0 || numericWager > balanceMon
              }
              onClick={(e) => {
                e.stopPropagation();
                executeSpin("red");
              }}
              style={{
                backgroundColor: "var(--semantic-danger)",
                color: "#FFFFFF",
              }}
              className="mt-4 w-full py-2.5 rounded-xl disabled:opacity-45 font-display font-extrabold text-xs tracking-wide cursor-pointer"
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
            style={
              selectedLane === "gold"
                ? { borderColor: "var(--semantic-gold)" }
                : undefined
            }
            className="pp-panel rounded-2xl p-4 border flex flex-col justify-between transition-all cursor-pointer"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span
                  style={{
                    backgroundColor: "var(--semantic-gold-bg)",
                    borderColor: "var(--semantic-gold-border)",
                    color: "var(--semantic-gold)",
                  }}
                  className="px-2.5 py-1 rounded-lg border font-display font-extrabold text-xs uppercase flex items-center gap-1"
                >
                  <Crown className="w-3.5 h-3.5" />
                  Proof Brass
                </span>
                <span
                  style={{ color: "var(--semantic-gold)" }}
                  className="font-mono-num font-extrabold text-lg"
                >
                  14x
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span
                  style={{
                    backgroundColor: "var(--semantic-gold-bg)",
                    borderColor: "var(--semantic-gold)",
                    color: "var(--semantic-gold)",
                  }}
                  className="w-9 h-9 rounded-xl border font-mono-num font-extrabold text-base flex items-center justify-center shrink-0"
                >
                  0
                </span>
                <span className="text-[11px] text-[var(--text-secondary)]">
                  Zero Slot Jackpot · Flanked by Bait #4 &amp; #11
                </span>
              </div>
              <div className="text-[11px] text-[var(--text-secondary)] font-mono-num">
                1/15 Slot · 6.67% Win
              </div>
            </div>

            <button
              type="button"
              disabled={
                spinning || numericWager <= 0 || numericWager > balanceMon
              }
              onClick={(e) => {
                e.stopPropagation();
                executeSpin("gold");
              }}
              className="pp-btn-gold mt-4 w-full py-2.5 rounded-xl disabled:opacity-45 font-display font-extrabold text-xs tracking-wide cursor-pointer"
            >
              Bet Brass · Win {(numericWager * 14).toFixed(2)} MON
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
            style={
              selectedLane === "black"
                ? { borderColor: "var(--brand-primary)" }
                : undefined
            }
            className="pp-panel rounded-2xl p-4 border flex flex-col justify-between transition-all cursor-pointer"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="pp-well px-2.5 py-1 rounded-lg text-[var(--text-primary)] font-display font-extrabold text-xs uppercase">
                  Carbon Ink
                </span>
                <span className="font-mono-num font-extrabold text-lg text-[var(--text-primary)]">
                  2x
                </span>
              </div>
              <div className="flex flex-wrap gap-1">
                {[8, 9, 10, 11, 12, 13, 14].map((s) => (
                  <span
                    key={s}
                    className={`pp-well w-6 h-6 rounded text-[11px] font-mono-num font-bold flex items-center justify-center text-[var(--text-secondary)] ${
                      s === 11
                        ? "ring-1 ring-[var(--brand-accent)] text-[var(--text-primary)]"
                        : ""
                    }`}
                  >
                    {s}
                  </span>
                ))}
              </div>
              <div className="text-[11px] text-[var(--text-secondary)] font-mono-num">
                7/15 Slots · 46.67% Win
              </div>
            </div>

            <button
              type="button"
              disabled={
                spinning || numericWager <= 0 || numericWager > balanceMon
              }
              onClick={(e) => {
                e.stopPropagation();
                executeSpin("black");
              }}
              className="pp-btn-secondary mt-4 w-full py-2.5 rounded-xl disabled:opacity-45 font-display font-extrabold text-xs tracking-wide cursor-pointer"
            >
              Bet Ink · Win {(numericWager * 2).toFixed(2)} MON
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
