"use client";

import React, { useMemo, useState } from "react";
import {
  Castle,
  Crown,
  Gem,
  ShieldCheck,
  Skull,
  Sparkles,
  Trophy,
} from "lucide-react";
import { usePlatform } from "@/context/PlatformContext";
import { hmacSha256Bytes, ProofReceipt } from "@/lib/cryptoEngine";
import { playSfx } from "@/lib/soundFx";

type TowerDifficulty = "easy" | "medium" | "hard";

interface DifficultySpec {
  id: TowerDifficulty;
  label: string;
  cols: number;
  gems: number;
  skulls: number;
  subtitle: string;
}

const TOWER_ROWS = 9;

const DIFFICULTIES: Record<TowerDifficulty, DifficultySpec> = {
  easy: {
    id: "easy",
    label: "Easy",
    cols: 4,
    gems: 3,
    skulls: 1,
    subtitle: "3 Gems · 1 Skull",
  },
  medium: {
    id: "medium",
    label: "Medium",
    cols: 3,
    gems: 2,
    skulls: 1,
    subtitle: "2 Gems · 1 Skull",
  },
  hard: {
    id: "hard",
    label: "Hard",
    cols: 2,
    gems: 1,
    skulls: 1,
    subtitle: "1 Gem · 1 Skull",
  },
};

/** Exact 99% RTP tower multiplier for clearing `rowsCleared` rows (1..9) */
function computeTowerMultiplier(
  difficulty: TowerDifficulty,
  rowsCleared: number
): number {
  if (rowsCleared <= 0) return 1.0;
  const spec = DIFFICULTIES[difficulty];
  const stepRatio = spec.cols / spec.gems;
  const raw = 0.99 * Math.pow(stepRatio, rowsCleared);
  return Number(raw.toFixed(2));
}

interface RecentClimb {
  id: string;
  difficulty: TowerDifficulty;
  rowsCleared: number;
  multiplier: number;
  won: boolean;
}

export default function TowersGamePage() {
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
  const [difficulty, setDifficulty] = useState<TowerDifficulty>("medium");
  const [gameActive, setGameActive] = useState<boolean>(false);
  const [roundEnded, setRoundEnded] = useState<boolean>(false);
  const [activeWager, setActiveWager] = useState<number>(0);
  const [roundNonce, setRoundNonce] = useState<number>(0);

  /** Deterministic skull column index for each row 0 (bottom) .. 8 (apex) */
  const [skullCols, setSkullCols] = useState<number[]>([]);
  /** Chosen column index for each cleared row (index 0 = Row 1, etc.) */
  const [chosenCols, setChosenCols] = useState<number[]>([]);
  /** If player hit a skull: { row, col } */
  const [explodedCell, setExplodedCell] = useState<{
    row: number;
    col: number;
  } | null>(null);
  const [justRevealedCell, setJustRevealedCell] = useState<string | null>(null);
  const [shaking, setShaking] = useState<boolean>(false);
  const [outcomeBanner, setOutcomeBanner] = useState<{
    kind: "win" | "apex" | "bust";
    title: string;
    detail: string;
  } | null>(null);
  const [lastReceipt, setLastReceipt] = useState<ProofReceipt | null>(null);
  const [recentClimbs, setRecentClimbs] = useState<RecentClimb[]>([]);

  const spec = DIFFICULTIES[difficulty];
  const currentRow = chosenCols.length; // 0-indexed next playable row (0 = bottom Row 1)
  const currentMult = computeTowerMultiplier(difficulty, currentRow);
  const nextMult = computeTowerMultiplier(
    difficulty,
    Math.min(TOWER_ROWS, currentRow + 1)
  );
  const apexMult = computeTowerMultiplier(difficulty, TOWER_ROWS);

  const ladder = useMemo(
    () =>
      Array.from({ length: TOWER_ROWS }, (_, idx) => {
        const rowNumber = TOWER_ROWS - idx; // 9 down to 1
        return {
          rowIdx: rowNumber - 1, // 8 down to 0
          rowNumber,
          multiplier: computeTowerMultiplier(difficulty, rowNumber),
        };
      }),
    [difficulty]
  );

  const parsedWager = Number(wager);
  const previewWager =
    gameActive || roundEnded
      ? activeWager
      : Number.isFinite(parsedWager) && parsedWager > 0
        ? parsedWager
        : 0;

  const startTower = async () => {
    const bet = Number(wager);
    if (!Number.isFinite(bet) || bet <= 0 || bet > balanceMon) return;

    playSfx("click");
    const n = consumeNonce();

    // Deterministically generate all 9 rows from HMAC-SHA256
    const generatedSkulls: number[] = [];
    for (let r = 0; r < TOWER_ROWS; r++) {
      const h = await hmacSha256Bytes(
        activeServerSeed,
        `towers:${difficulty}:${clientSeed}:${n}:${r}`
      );
      const skullCol = ((h[0] << 8) | h[1]) % spec.cols;
      generatedSkulls.push(skullCol);
    }

    setActiveWager(bet);
    setRoundNonce(n);
    setSkullCols(generatedSkulls);
    setChosenCols([]);
    setExplodedCell(null);
    setJustRevealedCell(null);
    setOutcomeBanner(null);
    setShaking(false);
    setRoundEnded(false);
    setGameActive(true);
  };

  const cashoutTower = async (overrideChosen?: number[]) => {
    const picks = overrideChosen ?? chosenCols;
    if ((!gameActive && !overrideChosen) || picks.length === 0) return;

    const rowsCleared = picks.length;
    const mult = computeTowerMultiplier(difficulty, rowsCleared);
    const payout = Math.min(
      activeWager + kellyMaxPayoutMon,
      Number((activeWager * mult).toFixed(4))
    );
    const isApex = rowsCleared === TOWER_ROWS;

    playSfx(isApex || mult >= 5 ? "bigwin" : "win");
    setGameActive(false);
    setRoundEnded(true);
    setOutcomeBanner({
      kind: isApex ? "apex" : "win",
      title: isApex
        ? `APEX CONQUERED! ${mult.toFixed(2)}x`
        : `CASHED OUT @ ROW ${rowsCleared} (${mult.toFixed(2)}x)`,
      detail: `+${payout.toFixed(2)} MON credited · Full 9-row board revealed`,
    });

    setRecentClimbs((prev) => [
      {
        id: `${roundNonce}-${Date.now()}`,
        difficulty,
        rowsCleared,
        multiplier: mult,
        won: true,
      },
      ...prev.slice(0, 9),
    ]);

    const receipt = await recordGameSettlement({
      domain: "originals",
      gameKey: "towers",
      gameName: `ZK Towers (${spec.label})`,
      wagerMon: activeWager,
      payoutMon: payout,
      multiplier: mult,
      usedNonce: roundNonce,
      summaryDetail: `Climbed ${rowsCleared}/${TOWER_ROWS} rows on ${spec.label} (${spec.cols} cols) -> ${mult.toFixed(2)}x cashout`,
    });
    setLastReceipt(receipt);
  };

  const selectTile = async (rowIdx: number, colIdx: number) => {
    if (!gameActive || roundEnded || rowIdx !== currentRow) return;

    setJustRevealedCell(`${rowIdx}-${colIdx}`);
    const isSkull = skullCols[rowIdx] === colIdx;

    if (isSkull) {
      playSfx("mine");
      setExplodedCell({ row: rowIdx, col: colIdx });
      setGameActive(false);
      setRoundEnded(true);
      setShaking(true);
      setTimeout(() => setShaking(false), 520);

      setOutcomeBanner({
        kind: "bust",
        title: `TRAPPED AT ROW ${rowIdx + 1}`,
        detail: `Hit crimson skull on column ${colIdx + 1} · All 9 deterministic rows revealed`,
      });

      setRecentClimbs((prev) => [
        {
          id: `${roundNonce}-${Date.now()}`,
          difficulty,
          rowsCleared: rowIdx,
          multiplier: 0,
          won: false,
        },
        ...prev.slice(0, 9),
      ]);

      const receipt = await recordGameSettlement({
        domain: "originals",
        gameKey: "towers",
        gameName: `ZK Towers (${spec.label})`,
        wagerMon: activeWager,
        payoutMon: 0,
        multiplier: 0,
        usedNonce: roundNonce,
        summaryDetail: `Hit skull at Row ${rowIdx + 1} Col ${colIdx + 1} on ${spec.label} after ${rowIdx} cleared rows`,
      });
      setLastReceipt(receipt);
      return;
    }

    // Safe Gem revealed! Ascending pitch per row
    playSfx("gem", 1 + rowIdx * 0.1);
    const nextChosen = [...chosenCols, colIdx];
    setChosenCols(nextChosen);

    // Auto-cashout on Apex Row 9
    if (nextChosen.length === TOWER_ROWS) {
      await cashoutTower(nextChosen);
    }
  };

  const pickRandomInActiveRow = () => {
    if (!gameActive || roundEnded || currentRow >= TOWER_ROWS) return;
    const randomCol = Math.floor(Math.random() * spec.cols);
    selectTile(currentRow, randomCol);
  };

  return (
    <div className="space-y-4">
      <style jsx>{`
        @keyframes tower-shake {
          0%, 100% { transform: translateX(0); }
          15% { transform: translateX(-7px) rotate(-0.4deg); }
          30% { transform: translateX(7px) rotate(0.4deg); }
          45% { transform: translateX(-5px); }
          60% { transform: translateX(5px); }
          75% { transform: translateX(-2px); }
        }
        @keyframes tile-flip-pop {
          0% { transform: perspective(600px) rotateY(90deg) scale(0.92); opacity: 0.5; }
          60% { transform: perspective(600px) rotateY(-8deg) scale(1.04); opacity: 1; }
          100% { transform: perspective(600px) rotateY(0deg) scale(1); opacity: 1; }
        }
        .tower-shake-anim {
          animation: tower-shake 0.48s cubic-bezier(0.36, 0.07, 0.19, 0.97) both;
        }
        .tile-flip-anim {
          animation: tile-flip-pop 0.32s cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
      `}</style>

      {/* Header Strip */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <Castle className="w-5 h-5 text-[#8A73FF]" />
          <h1 className="font-display font-extrabold text-xl text-white">
            ZK Towers
          </h1>
          <span className="px-2 py-0.5 rounded bg-[#12B76A]/15 border border-[#12B76A]/35 text-[#12B76A] text-[10px] font-bold">
            9-Row Tower ZK-Committed via HMAC-SHA256
          </span>
        </div>

        {/* Recent Climbs Strip */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="px-2.5 py-1 rounded-lg bg-[#161B2A] border border-white/[0.07] text-[11px] font-mono-num text-[#9AA4BF]">
            Apex <b className="text-[#F5A623]">{apexMult.toFixed(2)}x</b>
          </span>
          {recentClimbs.map((c) => (
            <span
              key={c.id}
              className={`px-2 py-1 rounded-lg text-[11px] font-mono-num font-bold border ${
                c.won
                  ? "bg-[#00D4FF]/12 border-[#00D4FF]/35 text-[#00D4FF]"
                  : "bg-[#FF4D6D]/12 border-[#FF4D6D]/35 text-[#FF4D6D]"
              }`}
            >
              {c.won ? `${c.multiplier.toFixed(2)}x` : `R${c.rowsCleared + 1} 💀`}
            </span>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left Control Panel */}
        <div className="lg:col-span-4 rounded-2xl bg-[#161B2A] border border-white/[0.08] p-4 space-y-4">
          {/* Wager Input */}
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
                disabled={gameActive}
                value={wager}
                onChange={(e) => setWager(e.target.value)}
                className="w-full bg-transparent font-mono-num font-bold text-sm text-white focus:outline-none disabled:opacity-60"
              />
              <button
                type="button"
                disabled={gameActive}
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
                disabled={gameActive}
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

          {/* Difficulty Selector */}
          <div>
            <div className="flex justify-between text-xs text-[#9AA4BF] mb-1.5">
              <span>Tower Difficulty</span>
              <span className="font-mono-num text-white font-bold">
                {spec.cols} Cols · {spec.subtitle}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {(["easy", "medium", "hard"] as TowerDifficulty[]).map((mode) => {
                const mSpec = DIFFICULTIES[mode];
                const active = difficulty === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    disabled={gameActive}
                    onClick={() => {
                      playSfx("click");
                      setDifficulty(mode);
                      setRoundEnded(false);
                      setChosenCols([]);
                      setSkullCols([]);
                      setExplodedCell(null);
                      setOutcomeBanner(null);
                    }}
                    className={`py-2.5 px-2 rounded-xl text-center border transition-all cursor-pointer disabled:opacity-50 ${
                      active
                        ? "bg-[#6E54FF] text-white border-[#8A73FF] shadow-[0_0_16px_rgba(110,84,255,0.35)]"
                        : "bg-[#0B0D14] text-[#9AA4BF] border-white/[0.06] hover:text-white hover:border-white/15"
                    }`}
                  >
                    <div className="text-xs font-bold">{mSpec.label}</div>
                    <div className="text-[10px] font-mono-num opacity-80">
                      {mSpec.gems}/{mSpec.cols} Safe
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Live Climb Stats & Actions */}
          {gameActive ? (
            <div className="space-y-2.5">
              <div className="p-3 rounded-xl bg-[#0B0D14] border border-[#6E54FF]/35 flex items-center justify-between">
                <div>
                  <div className="text-[11px] text-[#9AA4BF]">
                    Row {currentRow} / {TOWER_ROWS} ({currentMult.toFixed(2)}x)
                  </div>
                  <div className="font-mono-num font-bold text-base text-[#F5A623]">
                    {(activeWager * currentMult).toFixed(2)} MON
                  </div>
                </div>
                <div className="text-right text-[11px] text-[#9AA4BF]">
                  <div>Next Row {currentRow + 1}</div>
                  <div className="font-mono-num font-bold text-[#00D4FF]">
                    {nextMult.toFixed(2)}x
                  </div>
                </div>
              </div>

              <button
                type="button"
                disabled={chosenCols.length === 0}
                onClick={() => cashoutTower()}
                className="w-full py-3.5 rounded-xl bg-[#F5A623] hover:bg-[#FFB739] text-[#0B0D14] font-display font-extrabold text-sm shadow-[0_0_22px_rgba(245,166,35,0.38)] disabled:opacity-35 transition-all cursor-pointer"
              >
                {chosenCols.length === 0
                  ? "Climb Row 1 to Enable Cash Out"
                  : `Cash Out ${(activeWager * currentMult).toFixed(2)} MON`}
              </button>

              <button
                type="button"
                onClick={pickRandomInActiveRow}
                className="w-full py-2.5 rounded-xl bg-[#1C2336] hover:bg-[#252F48] border border-white/[0.08] text-xs font-bold text-white flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#00D4FF]" />
                <span>Pick Random Tile (Row {currentRow + 1})</span>
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="p-3 rounded-xl bg-[#0B0D14] border border-white/[0.06] grid grid-cols-2 gap-2 text-xs">
                <div>
                  <div className="text-[10px] text-[#636D8A] uppercase">
                    Row 1 Payout
                  </div>
                  <div className="font-mono-num font-bold text-[#00D4FF]">
                    {computeTowerMultiplier(difficulty, 1).toFixed(2)}x
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] text-[#636D8A] uppercase">
                    Apex Row 9
                  </div>
                  <div className="font-mono-num font-bold text-[#F5A623]">
                    {apexMult.toFixed(2)}x
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={startTower}
                disabled={
                  !Number.isFinite(parsedWager) ||
                  parsedWager <= 0 ||
                  parsedWager > balanceMon
                }
                className="w-full py-3.5 rounded-xl bg-[#6E54FF] hover:bg-[#826BFF] text-white font-display font-extrabold text-base shadow-[0_0_24px_rgba(110,84,255,0.42)] disabled:opacity-40 transition-all cursor-pointer"
              >
                Start Climb ({Number.isFinite(parsedWager) ? parsedWager : 0} MON)
              </button>
            </div>
          )}

          {/* Kelly Max Payout Info */}
          <div className="flex items-center justify-between text-[11px] text-[#636D8A] px-1">
            <span>99% RTP · 1% House Edge</span>
            <span className="font-mono-num">
              Max Win:{" "}
              <span className="text-[#F5A623]">
                {kellyMaxPayoutMon.toLocaleString()} MON
              </span>
            </span>
          </div>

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

        {/* Right 9-Row Tower Arena */}
        <div className="lg:col-span-8 rounded-2xl bg-[#121622] border border-white/[0.08] p-4 sm:p-6 relative overflow-hidden">
          {/* Subtle Ambient Glow */}
          <div
            className="pointer-events-none absolute inset-x-0 top-0 h-32 opacity-40"
            style={{
              background:
                "radial-gradient(ellipse at top, rgba(110,84,255,0.28) 0%, transparent 70%)",
            }}
          />

          <div
            className={`relative z-10 max-w-[560px] mx-auto space-y-2 ${
              shaking ? "tower-shake-anim" : ""
            }`}
          >
            {/* Apex Crown Banner */}
            <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-[#0B0D14]/80 border border-[#F5A623]/25 mb-3">
              <div className="flex items-center gap-2 text-xs font-bold text-[#F5A623]">
                <Crown className="w-4 h-4" />
                <span>APEX SUMMIT · ROW 9</span>
              </div>
              <div className="font-mono-num text-xs font-bold text-[#F5A623]">
                {apexMult.toFixed(2)}x
                {previewWager > 0
                  ? ` · ${(previewWager * apexMult).toFixed(2)} MON`
                  : ""}
              </div>
            </div>

            {/* Outcome Toast Banner */}
            {outcomeBanner ? (
              <div
                className={`mb-3 px-4 py-2.5 rounded-xl border flex items-center justify-between gap-2 ${
                  outcomeBanner.kind === "bust"
                    ? "bg-[#FF4D6D]/15 border-[#FF4D6D]/45 text-[#FF4D6D]"
                    : outcomeBanner.kind === "apex"
                      ? "bg-[#F5A623]/15 border-[#F5A623]/55 text-[#F5A623]"
                      : "bg-[#00D4FF]/12 border-[#00D4FF]/45 text-[#00D4FF]"
                }`}
              >
                <div className="flex items-center gap-2">
                  {outcomeBanner.kind === "bust" ? (
                    <Skull className="w-4 h-4 shrink-0" />
                  ) : (
                    <Trophy className="w-4 h-4 shrink-0" />
                  )}
                  <div>
                    <div className="text-xs font-display font-extrabold">
                      {outcomeBanner.title}
                    </div>
                    <div className="text-[11px] text-white/80">
                      {outcomeBanner.detail}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            {/* 9 Rows: Apex Row 9 at top -> Row 1 at bottom */}
            {ladder.map(({ rowIdx, rowNumber, multiplier }) => {
              const isActiveRow = gameActive && rowIdx === currentRow;
              const isClearedRow = rowIdx < chosenCols.length;
              const isExplodedRow = explodedCell?.row === rowIdx;
              const showFullRow = roundEnded && skullCols.length === TOWER_ROWS;

              return (
                <div
                  key={rowNumber}
                  className={`flex items-center gap-2.5 p-1.5 rounded-xl border transition-all duration-200 ${
                    isActiveRow
                      ? "bg-[#6E54FF]/12 border-[#6E54FF]/70 shadow-[0_0_24px_rgba(110,84,255,0.28)]"
                      : isClearedRow
                        ? "bg-[#00D4FF]/[0.05] border-[#00D4FF]/25"
                        : isExplodedRow
                          ? "bg-[#FF4D6D]/10 border-[#FF4D6D]/40"
                          : "bg-[#0B0D14]/55 border-white/[0.05]"
                  }`}
                >
                  {/* Multiplier Ladder Tag */}
                  <div className="w-24 sm:w-28 shrink-0 pl-1.5 pr-1 flex flex-col justify-center">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`text-[10px] font-mono-num font-bold px-1.5 py-0.5 rounded ${
                          isActiveRow
                            ? "bg-[#6E54FF] text-white"
                            : isClearedRow
                              ? "bg-[#00D4FF]/20 text-[#00D4FF]"
                              : "bg-white/[0.06] text-[#636D8A]"
                        }`}
                      >
                        R{rowNumber}
                      </span>
                      <span
                        className={`font-mono-num text-xs font-bold ${
                          isActiveRow
                            ? "text-white"
                            : isClearedRow
                              ? "text-[#00D4FF]"
                              : rowNumber === TOWER_ROWS
                                ? "text-[#F5A623]"
                                : "text-[#9AA4BF]"
                        }`}
                      >
                        {multiplier.toFixed(2)}x
                      </span>
                    </div>
                    {previewWager > 0 ? (
                      <div className="text-[10px] font-mono-num text-[#F5A623]/80 truncate mt-0.5">
                        {(previewWager * multiplier).toFixed(2)} MON
                      </div>
                    ) : null}
                  </div>

                  {/* Row Tiles */}
                  <div
                    className="flex-1 grid gap-2"
                    style={{
                      gridTemplateColumns: `repeat(${spec.cols}, minmax(0, 1fr))`,
                    }}
                  >
                    {Array.from({ length: spec.cols }, (_, colIdx) => {
                      const isPickedSafe =
                        isClearedRow && chosenCols[rowIdx] === colIdx;
                      const isHitSkull =
                        explodedCell?.row === rowIdx &&
                        explodedCell?.col === colIdx;
                      const isSkullTile =
                        skullCols.length === TOWER_ROWS &&
                        skullCols[rowIdx] === colIdx;
                      const isUnpickedRevealedSkull =
                        showFullRow && isSkullTile && !isHitSkull;
                      const isUnpickedRevealedGem =
                        showFullRow && !isSkullTile && !isPickedSafe;
                      const cellKey = `${rowIdx}-${colIdx}`;
                      const isNewlyRevealed = justRevealedCell === cellKey;

                      return (
                        <button
                          key={colIdx}
                          type="button"
                          disabled={!isActiveRow}
                          onClick={() => selectTile(rowIdx, colIdx)}
                          aria-label={`Tower Row ${rowNumber} Tile ${colIdx + 1}`}
                          className={`h-11 sm:h-12 rounded-xl border flex items-center justify-center transition-all duration-150 ${
                            isNewlyRevealed ? "tile-flip-anim" : ""
                          } ${
                            isPickedSafe
                              ? "bg-[#00D4FF]/18 border-[#00D4FF]/70 shadow-[0_0_16px_rgba(0,212,255,0.32)]"
                              : isHitSkull
                                ? "bg-[#FF4D6D]/28 border-[#FF4D6D] shadow-[0_0_20px_rgba(255,77,109,0.5)]"
                                : isUnpickedRevealedSkull
                                  ? "bg-[#FF4D6D]/10 border-[#FF4D6D]/30 opacity-80"
                                  : isUnpickedRevealedGem
                                    ? "bg-[#1A2032]/50 border-white/[0.06] opacity-45"
                                    : isActiveRow
                                      ? "bg-[#1C2336] hover:bg-[#27314D] border-[#8A73FF]/60 hover:border-[#00D4FF] hover:-translate-y-0.5 shadow-md cursor-pointer"
                                      : "bg-[#161B2A]/85 border-white/[0.06] opacity-75"
                          }`}
                        >
                          {isPickedSafe ? (
                            <Gem className="w-5 h-5 text-[#00D4FF] drop-shadow-[0_0_8px_rgba(0,212,255,0.75)]" />
                          ) : isHitSkull ? (
                            <Skull className="w-5 h-5 text-[#FF4D6D] drop-shadow-[0_0_8px_rgba(255,77,109,0.85)]" />
                          ) : isUnpickedRevealedSkull ? (
                            <Skull className="w-4 h-4 text-[#FF4D6D]/75" />
                          ) : isUnpickedRevealedGem ? (
                            <Gem className="w-4 h-4 text-[#00D4FF]/45" />
                          ) : isActiveRow ? (
                            <span className="flex items-center gap-1 text-[10px] font-bold text-[#8A73FF]">
                              <span className="w-2 h-2 rounded-full bg-[#8A73FF] animate-pulse" />
                            </span>
                          ) : (
                            <span className="w-2 h-2 rounded-full bg-white/10" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
