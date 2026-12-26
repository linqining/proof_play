"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeftRight,
  Dice5,
  Play,
  ShieldCheck,
  Square,
  Zap,
} from "lucide-react";
import { usePlatform } from "@/context/PlatformContext";
import {
  bytesToUniform52,
  computeDiceMultiplier,
  evaluateDiceRoll,
  hmacSha256Bytes,
  ProofReceipt,
} from "@/lib/cryptoEngine";
import { playSfx } from "@/lib/soundFx";

export default function DiceGamePage() {
  const {
    balanceMon,
    activeServerSeed,
    clientSeed,
    consumeNonce,
    recordGameSettlement,
    inspectReceipt,
  } = usePlatform();

  const [mode, setMode] = useState<"manual" | "auto">("manual");
  const [wager, setWager] = useState<string>("10");
  const [target, setTarget] = useState<number>(50);
  const [condition, setCondition] = useState<"over" | "under">("over");
  const [lastRoll, setLastRoll] = useState<number | null>(68.42);
  const [lastWon, setLastWon] = useState<boolean>(true);
  const [rolling, setRolling] = useState<boolean>(false);
  const [flashKey, setFlashKey] = useState<number>(0);
  const [rollHistory, setRollHistory] = useState<
    Array<{ value: number; won: boolean }>
  >([
    { value: 68.42, won: true },
    { value: 21.15, won: false },
    { value: 84.91, won: true },
    { value: 53.08, won: true },
  ]);
  const [lastReceipt, setLastReceipt] = useState<ProofReceipt | null>(null);

  const [autoBets, setAutoBets] = useState<string>("10");
  const [stopProfit, setStopProfit] = useState<string>("50");
  const [stopLoss, setStopLoss] = useState<string>("50");
  const [autoRunning, setAutoRunning] = useState<boolean>(false);
  const [autoProgress, setAutoProgress] = useState<{
    done: number;
    total: number;
    netMon: number;
    reason?: string;
  }>({ done: 0, total: 0, netMon: 0 });

  const autoStopRef = useRef<boolean>(false);
  const balanceRef = useRef<number>(balanceMon);
  balanceRef.current = balanceMon;

  const multiplier = computeDiceMultiplier(target, condition);
  const winChance = condition === "under" ? target : 100 - target;

  const runSingleRoll = useCallback(
    async (bet: number): Promise<{ won: boolean; net: number } | null> => {
      if (!Number.isFinite(bet) || bet <= 0 || bet > balanceRef.current) {
        return null;
      }
      const n = consumeNonce();
      const hmac = await hmacSha256Bytes(
        activeServerSeed,
        `dice:${clientSeed}:${n}`,
      );
      const roll = evaluateDiceRoll(bytesToUniform52(hmac));
      const won = condition === "over" ? roll > target : roll < target;
      const mult = computeDiceMultiplier(target, condition);
      const payout = won ? Number((bet * mult).toFixed(4)) : 0;

      setLastRoll(roll);
      setLastWon(won);
      setFlashKey((k) => k + 1);
      setRollHistory((prev) => [{ value: roll, won }, ...prev.slice(0, 9)]);

      if (won) {
        playSfx(mult >= 5 ? "bigwin" : "win");
      } else {
        playSfx("click", 0.72);
      }

      const receipt = await recordGameSettlement({
        domain: "originals",
        gameKey: "dice",
        gameName: "ZK Dice",
        wagerMon: bet,
        payoutMon: payout,
        multiplier: won ? mult : 0,
        usedNonce: n,
        summaryDetail: `Rolled ${roll.toFixed(2)} (Target: Roll ${condition.toUpperCase()} ${target.toFixed(2)}) -> ${won ? `${mult}x WIN` : "MISS"}`,
      });
      setLastReceipt(receipt);
      return { won, net: payout - bet };
    },
    [
      activeServerSeed,
      clientSeed,
      condition,
      consumeNonce,
      recordGameSettlement,
      target,
    ],
  );

  const executeRoll = useCallback(async () => {
    const bet = Number(wager);
    if (!Number.isFinite(bet) || bet <= 0 || bet > balanceRef.current || rolling)
      return;
    setRolling(true);
    try {
      await runSingleRoll(bet);
    } finally {
      setRolling(false);
    }
  }, [wager, rolling, runSingleRoll]);

  const stopAutoRoll = useCallback(() => {
    autoStopRef.current = true;
    setAutoRunning(false);
  }, []);

  const startAutoRoll = async () => {
    const bet = Number(wager);
    const total = Math.max(
      1,
      Math.min(200, Math.floor(Number(autoBets) || 10)),
    );
    const profitCap = Number(stopProfit) || 0;
    const lossCap = Number(stopLoss) || 0;
    if (!Number.isFinite(bet) || bet <= 0 || bet > balanceRef.current) return;

    autoStopRef.current = false;
    setAutoRunning(true);
    let netMon = 0;
    let done = 0;
    let stopReason: string | undefined;
    setAutoProgress({ done: 0, total, netMon: 0 });

    for (let i = 0; i < total; i++) {
      if (autoStopRef.current) {
        stopReason = "Stopped by user";
        break;
      }
      if (bet > balanceRef.current) {
        stopReason = "Insufficient balance";
        break;
      }
      const res = await runSingleRoll(bet);
      if (!res) break;
      done += 1;
      netMon += res.net;
      setAutoProgress({ done, total, netMon });

      if (profitCap > 0 && netMon >= profitCap) {
        stopReason = `Hit Stop-on-Profit (+${netMon.toFixed(2)} MON)`;
        break;
      }
      if (lossCap > 0 && -netMon >= lossCap) {
        stopReason = `Hit Stop-on-Loss (${netMon.toFixed(2)} MON)`;
        break;
      }
      if (i < total - 1) {
        await new Promise((r) => setTimeout(r, 240));
      }
    }

    setAutoProgress({ done, total, netMon, reason: stopReason });
    setAutoRunning(false);
  };

  useEffect(() => {
    return () => {
      autoStopRef.current = true;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (mode !== "manual" || autoRunning) return;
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
      if (e.code === "Space") {
        e.preventDefault();
        void executeRoll();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mode, autoRunning, executeRoll]);

  const pillLeftPct =
    lastRoll !== null ? Math.min(96, Math.max(4, lastRoll)) : 50;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <Dice5 className="w-5 h-5 text-[var(--brand-accent)]" />
          <h1 className="font-display font-extrabold text-xl text-[var(--text-primary)]">
            Precision ZK Dice
          </h1>
          <span
            style={{
              backgroundColor: "var(--semantic-verified-bg)",
              borderColor: "var(--semantic-verified-border)",
              color: "var(--semantic-verified)",
            }}
            className="px-2 py-0.5 rounded border text-[10px] font-bold"
          >
            99.0% RTP · Zero Seed-Leak ZK
          </span>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full">
          {rollHistory.map((item, i) => (
            <span
              key={i}
              style={
                item.won
                  ? {
                      backgroundColor: "var(--semantic-verified-bg)",
                      borderColor: "var(--semantic-verified-border)",
                      color: "var(--semantic-verified)",
                    }
                  : undefined
              }
              className={`px-2.5 py-1 rounded-lg font-mono-num text-xs font-bold border ${
                item.won ? "" : "pp-panel text-[var(--text-muted)]"
              }`}
            >
              {item.value.toFixed(2)}
            </span>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left Bet Controls */}
        <div className="order-2 lg:order-1 lg:col-span-4 pp-panel rounded-2xl p-4 space-y-4">
          <div className="pp-well grid grid-cols-2 gap-1 p-1 rounded-xl">
            {(["manual", "auto"] as const).map((m) => (
              <button
                key={m}
                type="button"
                disabled={autoRunning}
                onClick={() => {
                  playSfx("click");
                  setMode(m);
                }}
                className={`py-2 rounded-lg text-xs font-bold uppercase cursor-pointer ${
                  mode === m
                    ? "pp-btn-primary"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {m}
              </button>
            ))}
          </div>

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
                disabled={autoRunning}
                value={wager}
                onChange={(e) => setWager(e.target.value)}
                className="w-full bg-transparent font-mono-num font-bold text-sm text-[var(--text-primary)] focus:outline-none"
              />
              <button
                type="button"
                disabled={autoRunning}
                onClick={() =>
                  setWager(String(Math.max(1, Number(wager) / 2).toFixed(1)))
                }
                className="pp-btn-secondary px-2 py-1 rounded text-[11px] font-bold cursor-pointer"
              >
                1/2
              </button>
              <button
                type="button"
                disabled={autoRunning}
                onClick={() =>
                  setWager(
                    String(Math.min(balanceMon, Number(wager) * 2).toFixed(1)),
                  )
                }
                className="pp-btn-secondary px-2 py-1 rounded text-[11px] font-bold cursor-pointer"
              >
                2x
              </button>
            </div>
          </div>

          {mode === "auto" ? (
            <div className="pp-well space-y-2.5 p-3 rounded-xl">
              <div>
                <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                  Number of Bets (max 200)
                </label>
                <input
                  type="number"
                  min="1"
                  max="200"
                  disabled={autoRunning}
                  value={autoBets}
                  onChange={(e) => setAutoBets(e.target.value)}
                  className="pp-panel w-full rounded-lg px-2.5 py-1.5 font-mono-num text-xs font-bold text-[var(--text-primary)] focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label
                    style={{ color: "var(--semantic-long)" }}
                    className="block text-[11px] mb-1"
                  >
                    Stop on Profit (MON)
                  </label>
                  <input
                    type="number"
                    min="0"
                    disabled={autoRunning}
                    value={stopProfit}
                    onChange={(e) => setStopProfit(e.target.value)}
                    className="pp-panel w-full rounded-lg px-2.5 py-1.5 font-mono-num text-xs font-bold text-[var(--text-primary)] focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    style={{ color: "var(--semantic-danger)" }}
                    className="block text-[11px] mb-1"
                  >
                    Stop on Loss (MON)
                  </label>
                  <input
                    type="number"
                    min="0"
                    disabled={autoRunning}
                    value={stopLoss}
                    onChange={(e) => setStopLoss(e.target.value)}
                    className="pp-panel w-full rounded-lg px-2.5 py-1.5 font-mono-num text-xs font-bold text-[var(--text-primary)] focus:outline-none"
                  />
                </div>
              </div>
              {autoProgress.total > 0 ? (
                <div className="pt-1.5 border-t border-[var(--border-subtle)] flex items-center justify-between text-[11px] font-mono-num">
                  <span className="text-[var(--text-secondary)]">
                    Bets: {autoProgress.done}/{autoProgress.total}
                  </span>
                  <span
                    style={{
                      color:
                        autoProgress.netMon >= 0
                          ? "var(--semantic-long)"
                          : "var(--semantic-danger)",
                    }}
                    className="font-bold"
                  >
                    {autoProgress.netMon >= 0 ? "+" : ""}
                    {autoProgress.netMon.toFixed(2)} MON
                  </span>
                </div>
              ) : null}
              {autoProgress.reason ? (
                <div className="text-[10px] text-[var(--brand-accent)] font-medium">
                  {autoProgress.reason}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="pp-well p-3 rounded-xl space-y-1">
              <div className="text-xs text-[var(--text-secondary)]">
                Profit on Win
              </div>
              <div
                style={{ color: "var(--semantic-gold)" }}
                className="font-mono-num font-bold text-base"
              >
                +{Math.max(0, Number(wager) * (multiplier - 1)).toFixed(3)} MON
              </div>
            </div>
          )}

          {mode === "manual" ? (
            <button
              type="button"
              disabled={rolling}
              onClick={executeRoll}
              className="pp-btn-primary w-full py-3.5 rounded-xl font-display font-extrabold text-base flex items-center justify-center gap-2 cursor-pointer"
            >
              <Zap className="w-4 h-4" />
              <span>Roll Provable Dice</span>
              <kbd className="px-1.5 py-0.5 rounded bg-black/15 text-[10px] font-mono-num">
                Space
              </kbd>
            </button>
          ) : autoRunning ? (
            <button
              type="button"
              onClick={stopAutoRoll}
              style={{
                backgroundColor: "var(--semantic-danger)",
                color: "#FFFFFF",
              }}
              className="w-full py-3.5 rounded-xl font-display font-extrabold text-base flex items-center justify-center gap-2 cursor-pointer"
            >
              <Square className="w-4 h-4 fill-current" />
              <span>
                Stop Auto-Roll ({autoProgress.done}/{autoProgress.total})
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={startAutoRoll}
              className="pp-btn-primary w-full py-3.5 rounded-xl font-display font-extrabold text-base flex items-center justify-center gap-2 cursor-pointer"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>Start Auto-Roll</span>
            </button>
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

        {/* Right Interactive Machined Slider Track */}
        <div
          style={
            flashKey > 0
              ? {
                  borderColor: lastWon
                    ? "var(--semantic-verified-border)"
                    : "rgba(217,72,65,0.5)",
                }
              : undefined
          }
          className="order-1 lg:order-2 lg:col-span-8 pp-panel pp-ledger-grid rounded-2xl p-4 sm:p-6 flex flex-col justify-between space-y-5 sm:space-y-8 transition-all duration-300"
        >
          <div className="text-center pt-3 relative">
            <div className="text-xs font-mono-num uppercase tracking-widest text-[var(--text-muted)]">
              HMAC-SHA256 Roll Result
            </div>
            <div
              key={flashKey}
              style={{
                color: lastWon
                  ? "var(--semantic-long)"
                  : "var(--semantic-danger)",
              }}
              className="font-display font-extrabold text-5xl sm:text-6xl font-mono-num mt-1 transition-colors"
            >
              {lastRoll !== null ? lastRoll.toFixed(2) : "—"}
            </div>
          </div>

          <div className="space-y-3 px-2 pt-8">
            <div className="relative">
              {lastRoll !== null ? (
                <div
                  className="absolute -top-11 -translate-x-1/2 transition-all duration-300 ease-out pointer-events-none z-10"
                  style={{ left: `${pillLeftPct}%` }}
                >
                  <div
                    style={{
                      backgroundColor: lastWon
                        ? "var(--semantic-long)"
                        : "var(--semantic-danger)",
                      color: lastWon ? "#06150E" : "#FFFFFF",
                    }}
                    className="px-2.5 py-1 rounded-lg font-mono-num text-xs font-extrabold shadow-lg border border-white/25 whitespace-nowrap"
                  >
                    {lastRoll.toFixed(2)}
                  </div>
                  <div
                    style={{
                      backgroundColor: lastWon
                        ? "var(--semantic-long)"
                        : "var(--semantic-danger)",
                    }}
                    className="w-2 h-2 rotate-45 mx-auto -mt-1"
                  />
                </div>
              ) : null}

              <div className="pp-well relative h-5 rounded-full overflow-hidden">
                <div
                  className="absolute inset-y-0 left-0 transition-all duration-150"
                  style={{
                    width: `${target}%`,
                    backgroundColor:
                      condition === "under" ? "#18A66A" : "#D94841",
                  }}
                />
                <div
                  className="absolute inset-y-0 right-0 transition-all duration-150"
                  style={{
                    width: `${100 - target}%`,
                    backgroundColor:
                      condition === "over" ? "#18A66A" : "#D94841",
                  }}
                />
                {lastRoll !== null ? (
                  <div
                    className="absolute top-0 bottom-0 w-1.5 bg-[#F3F0E7] shadow-md transition-all duration-300 ease-out"
                    style={{ left: `calc(${lastRoll}% - 3px)` }}
                  />
                ) : null}
              </div>
            </div>

            <input
              type="range"
              min={2}
              max={98}
              step={1}
              disabled={autoRunning}
              value={target}
              onChange={(e) => {
                setTarget(Number(e.target.value));
                playSfx("tick", 0.7 + Number(e.target.value) / 140);
              }}
              className="w-full cursor-pointer"
            />
            <div className="flex justify-between text-[11px] font-mono-num text-[var(--text-muted)]">
              <span>0</span>
              <span>25</span>
              <span>50</span>
              <span>75</span>
              <span>100</span>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            <div className="pp-well p-2.5 sm:p-3 rounded-xl">
              <div className="text-[10px] sm:text-[11px] text-[var(--text-secondary)]">
                Multiplier
              </div>
              <div className="font-mono-num font-bold text-xs sm:text-base text-[var(--text-primary)] mt-0.5 truncate">
                {multiplier.toFixed(4)}x
              </div>
            </div>
            <button
              type="button"
              disabled={autoRunning}
              onClick={() => {
                playSfx("click");
                setCondition((c) => (c === "over" ? "under" : "over"));
              }}
              className="pp-well hover:border-[var(--border-strong)] p-2.5 sm:p-3 rounded-xl text-left transition-colors cursor-pointer"
            >
              <div className="text-[10px] sm:text-[11px] text-[var(--text-secondary)] flex items-center justify-between">
                <span>Roll {condition === "over" ? "Over" : "Under"}</span>
                <ArrowLeftRight className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[var(--brand-accent)] shrink-0" />
              </div>
              <div className="font-mono-num font-bold text-xs sm:text-base text-[var(--text-primary)] mt-0.5">
                {target.toFixed(2)}
              </div>
            </button>
            <div className="pp-well p-2.5 sm:p-3 rounded-xl">
              <div className="text-[10px] sm:text-[11px] text-[var(--text-secondary)]">
                Win Chance
              </div>
              <div className="font-mono-num font-bold text-xs sm:text-base text-[var(--text-primary)] mt-0.5">
                {winChance.toFixed(2)}%
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
