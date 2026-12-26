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

function computeTowerMultiplier(
  difficulty: TowerDifficulty,
  rowsCleared: number,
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

  const [skullCols, setSkullCols] = useState<number[]>([]);
  const [chosenCols, setChosenCols] = useState<number[]>([]);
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
  const currentRow = chosenCols.length;
  const currentMult = computeTowerMultiplier(difficulty, currentRow);
  const nextMult = computeTowerMultiplier(
    difficulty,
    Math.min(TOWER_ROWS, currentRow + 1),
  );
  const apexMult = computeTowerMultiplier(difficulty, TOWER_ROWS);

  const ladder = useMemo(
    () =>
      Array.from({ length: TOWER_ROWS }, (_, idx) => {
        const rowNumber = TOWER_ROWS - idx;
        return {
          rowIdx: rowNumber - 1,
          rowNumber,
          multiplier: computeTowerMultiplier(difficulty, rowNumber),
        };
      }),
    [difficulty],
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

    const generatedSkulls: number[] = [];
    for (let r = 0; r < TOWER_ROWS; r++) {
      const h = await hmacSha256Bytes(
        activeServerSeed,
        `towers:${difficulty}:${clientSeed}:${n}:${r}`,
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
      Number((activeWager * mult).toFixed(4)),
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

    playSfx("gem", 1 + rowIdx * 0.1);
    const nextChosen = [...chosenCols, colIdx];
    setChosenCols(nextChosen);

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
          <Castle className="w-5 h-5 text-[var(--brand-accent)]" />
          <h1 className="font-display font-extrabold text-xl text-[var(--text-primary)]">
            ZK Towers
          </h1>
          <span
            style={{
              backgroundColor: "var(--semantic-verified-bg)",
              borderColor: "var(--semantic-verified-border)",
              color: "var(--semantic-verified)",
            }}
            className="px-2 py-0.5 rounded border text-[10px] font-bold"
          >
            9-Row Tower ZK-Committed via HMAC-SHA256
          </span>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full">
          <span className="shrink-0 pp-panel px-2.5 py-1 rounded-lg text-[11px] font-mono-num text-[var(--text-secondary)]">
            Apex{" "}
            <b style={{ color: "var(--semantic-gold)" }}>
              {apexMult.toFixed(2)}x
            </b>
          </span>
          {recentClimbs.map((c) => (
            <span
              key={c.id}
              style={
                c.won
                  ? {
                      backgroundColor: "var(--semantic-verified-bg)",
                      borderColor: "var(--semantic-verified-border)",
                      color: "var(--semantic-verified)",
                    }
                  : {
                      backgroundColor: "rgba(217,72,65,0.14)",
                      borderColor: "rgba(217,72,65,0.4)",
                      color: "var(--semantic-danger)",
                    }
              }
              className="px-2 py-1 rounded-lg text-[11px] font-mono-num font-bold border"
            >
              {c.won ? `${c.multiplier.toFixed(2)}x` : `R${c.rowsCleared + 1}`}
            </span>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left Control Panel */}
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
                disabled={gameActive}
                value={wager}
                onChange={(e) => setWager(e.target.value)}
                className="w-full bg-transparent font-mono-num font-bold text-sm text-[var(--text-primary)] focus:outline-none disabled:opacity-60"
              />
              <button
                type="button"
                disabled={gameActive}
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
                disabled={gameActive}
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

          <div>
            <div className="flex justify-between text-xs text-[var(--text-secondary)] mb-1.5">
              <span>Tower Difficulty</span>
              <span className="font-mono-num text-[var(--text-primary)] font-bold">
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
                    className={`py-2.5 px-2 rounded-xl text-center cursor-pointer disabled:opacity-50 ${
                      active
                        ? "pp-btn-primary"
                        : "pp-well text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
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

          {gameActive ? (
            <div className="space-y-2.5">
              <div className="pp-well p-3 rounded-xl flex items-center justify-between">
                <div>
                  <div className="text-[11px] text-[var(--text-secondary)]">
                    Row {currentRow} / {TOWER_ROWS} ({currentMult.toFixed(2)}x)
                  </div>
                  <div
                    style={{ color: "var(--semantic-gold)" }}
                    className="font-mono-num font-bold text-base"
                  >
                    {(activeWager * currentMult).toFixed(2)} MON
                  </div>
                </div>
                <div className="text-right text-[11px] text-[var(--text-secondary)]">
                  <div>Next Row {currentRow + 1}</div>
                  <div className="font-mono-num font-bold text-[var(--brand-accent)]">
                    {nextMult.toFixed(2)}x
                  </div>
                </div>
              </div>

              <button
                type="button"
                disabled={chosenCols.length === 0}
                onClick={() => cashoutTower()}
                className="pp-btn-gold w-full py-3.5 rounded-xl font-display font-extrabold text-sm disabled:opacity-35 cursor-pointer"
              >
                {chosenCols.length === 0
                  ? "Climb Row 1 to Enable Cash Out"
                  : `Cash Out ${(activeWager * currentMult).toFixed(2)} MON`}
              </button>

              <button
                type="button"
                onClick={pickRandomInActiveRow}
                className="pp-btn-secondary w-full py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-[var(--brand-accent)]" />
                <span>Pick Random Tile (Row {currentRow + 1})</span>
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="pp-well p-3 rounded-xl grid grid-cols-2 gap-2 text-xs">
                <div>
                  <div className="text-[10px] text-[var(--text-muted)] uppercase">
                    Row 1 Payout
                  </div>
                  <div className="font-mono-num font-bold text-[var(--brand-accent)]">
                    {computeTowerMultiplier(difficulty, 1).toFixed(2)}x
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] text-[var(--text-muted)] uppercase">
                    Apex Row 9
                  </div>
                  <div
                    style={{ color: "var(--semantic-gold)" }}
                    className="font-mono-num font-bold"
                  >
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
                className="pp-btn-primary w-full py-3.5 rounded-xl font-display font-extrabold text-base disabled:opacity-40 cursor-pointer"
              >
                Start Climb ({Number.isFinite(parsedWager) ? parsedWager : 0}{" "}
                MON)
              </button>
            </div>
          )}

          <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] px-1">
            <span>99% RTP · 1% House Edge</span>
            <span className="font-mono-num">
              Max Win:{" "}
              <span style={{ color: "var(--semantic-gold)" }}>
                {kellyMaxPayoutMon.toLocaleString()} MON
              </span>
            </span>
          </div>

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

        {/* Right 9-Row Tactile Tower Arena */}
        <div className="order-1 lg:order-2 lg:col-span-8 pp-panel pp-ledger-grid rounded-2xl p-3 sm:p-6 relative overflow-hidden">
          <div
            className={`relative z-10 max-w-[560px] mx-auto space-y-2 ${
              shaking ? "tower-shake-anim" : ""
            }`}
          >
            <div
              style={{ borderColor: "var(--semantic-gold-border)" }}
              className="pp-well flex items-center justify-between px-3 py-2 rounded-xl border mb-3"
            >
              <div
                style={{ color: "var(--semantic-gold)" }}
                className="flex items-center gap-2 text-xs font-bold"
              >
                <Crown className="w-4 h-4" />
                <span>APEX SUMMIT · ROW 9</span>
              </div>
              <div
                style={{ color: "var(--semantic-gold)" }}
                className="font-mono-num text-xs font-bold"
              >
                {apexMult.toFixed(2)}x
                {previewWager > 0
                  ? ` · ${(previewWager * apexMult).toFixed(2)} MON`
                  : ""}
              </div>
            </div>

            {outcomeBanner ? (
              <div
                style={
                  outcomeBanner.kind === "bust"
                    ? {
                        backgroundColor: "rgba(217,72,65,0.16)",
                        borderColor: "rgba(217,72,65,0.45)",
                        color: "var(--semantic-danger)",
                      }
                    : outcomeBanner.kind === "apex"
                      ? {
                          backgroundColor: "var(--semantic-gold-bg)",
                          borderColor: "var(--semantic-gold-border)",
                          color: "var(--semantic-gold)",
                        }
                      : {
                          backgroundColor: "var(--semantic-verified-bg)",
                          borderColor: "var(--semantic-verified-border)",
                          color: "var(--semantic-verified)",
                        }
                }
                className="mb-3 px-4 py-2.5 rounded-xl border flex items-center justify-between gap-2"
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
                    <div className="text-[11px] text-[var(--text-primary)] opacity-85">
                      {outcomeBanner.detail}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            {ladder.map(({ rowIdx, rowNumber, multiplier }) => {
              const isActiveRow = gameActive && rowIdx === currentRow;
              const isClearedRow = rowIdx < chosenCols.length;
              const isExplodedRow = explodedCell?.row === rowIdx;
              const showFullRow = roundEnded && skullCols.length === TOWER_ROWS;

              return (
                <div
                  key={rowNumber}
                  style={
                    isActiveRow
                      ? {
                          backgroundColor: "var(--bg-elevated)",
                          borderColor: "var(--brand-primary)",
                        }
                      : isClearedRow
                        ? {
                            backgroundColor: "rgba(24,166,106,0.06)",
                            borderColor: "var(--semantic-verified-border)",
                          }
                        : isExplodedRow
                          ? {
                              backgroundColor: "rgba(217,72,65,0.1)",
                              borderColor: "rgba(217,72,65,0.45)",
                            }
                          : undefined
                  }
                  className={`flex items-center gap-2.5 p-1.5 rounded-xl border transition-all duration-200 ${
                    !isActiveRow && !isClearedRow && !isExplodedRow
                      ? "pp-well"
                      : ""
                  }`}
                >
                  <div className="w-20 sm:w-28 shrink-0 pl-1 sm:pl-1.5 pr-0.5 sm:pr-1 flex flex-col justify-center">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`text-[10px] font-mono-num font-bold px-1.5 py-0.5 rounded ${
                          isActiveRow
                            ? "pp-btn-primary"
                            : isClearedRow
                              ? "text-[var(--brand-accent)] bg-white/5"
                              : "bg-white/[0.06] text-[var(--text-muted)]"
                        }`}
                      >
                        R{rowNumber}
                      </span>
                      <span
                        style={
                          rowNumber === TOWER_ROWS && !isActiveRow
                            ? { color: "var(--semantic-gold)" }
                            : undefined
                        }
                        className={`font-mono-num text-xs font-bold ${
                          isActiveRow
                            ? "text-[var(--text-primary)]"
                            : isClearedRow
                              ? "text-[var(--brand-accent)]"
                              : "text-[var(--text-secondary)]"
                        }`}
                      >
                        {multiplier.toFixed(2)}x
                      </span>
                    </div>
                    {previewWager > 0 ? (
                      <div
                        style={{ color: "var(--semantic-gold)" }}
                        className="text-[10px] font-mono-num opacity-80 truncate mt-0.5"
                      >
                        {(previewWager * multiplier).toFixed(2)} MON
                      </div>
                    ) : null}
                  </div>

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
                          style={
                            isPickedSafe
                              ? {
                                  backgroundColor: "rgba(24,166,106,0.18)",
                                  borderColor: "var(--semantic-verified)",
                                }
                              : isHitSkull
                                ? {
                                    backgroundColor: "rgba(217,72,65,0.28)",
                                    borderColor: "var(--semantic-danger)",
                                  }
                                : isUnpickedRevealedSkull
                                  ? {
                                      backgroundColor: "rgba(217,72,65,0.10)",
                                      borderColor: "rgba(217,72,65,0.3)",
                                    }
                                  : undefined
                          }
                          className={`h-11 sm:h-12 rounded-xl border flex items-center justify-center ${
                            isNewlyRevealed ? "tile-flip-anim" : ""
                          } ${
                            isPickedSafe || isHitSkull || isUnpickedRevealedSkull
                              ? ""
                              : isUnpickedRevealedGem
                                ? "pp-well opacity-45"
                                : isActiveRow
                                  ? "pp-tile-key cursor-pointer"
                                  : "pp-surface opacity-70"
                          }`}
                        >
                          {isPickedSafe ? (
                            <Gem
                              style={{ color: "var(--semantic-verified)" }}
                              className="w-5 h-5"
                            />
                          ) : isHitSkull ? (
                            <Skull
                              style={{ color: "var(--semantic-danger)" }}
                              className="w-5 h-5"
                            />
                          ) : isUnpickedRevealedSkull ? (
                            <Skull
                              style={{ color: "var(--semantic-danger)" }}
                              className="w-4 h-4 opacity-75"
                            />
                          ) : isUnpickedRevealedGem ? (
                            <Gem
                              style={{ color: "var(--semantic-verified)" }}
                              className="w-4 h-4 opacity-45"
                            />
                          ) : isActiveRow ? (
                            <span className="w-2 h-2 rounded-full bg-[var(--brand-accent)] animate-pulse" />
                          ) : (
                            <span className="w-2 h-2 rounded-full bg-[var(--text-primary)] opacity-15" />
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
