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

  // Auto-roll state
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
    const total = Math.max(1, Math.min(200, Math.floor(Number(autoBets) || 10)));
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

  // Spacebar rapid roll in Manual mode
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

  const pillLeftPct = lastRoll !== null ? Math.min(96, Math.max(4, lastRoll)) : 50;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <Dice5 className="w-5 h-5 text-[#14B8A6]" />
          <h1 className="font-display font-extrabold text-xl text-white">
            Precision ZK Dice
          </h1>
          <span className="px-2 py-0.5 rounded bg-[#12B76A]/15 border border-[#12B76A]/35 text-[#12B76A] text-[10px] font-bold">
            99.0% RTP · Zero Seed-Leak ZK
          </span>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto">
          {rollHistory.map((item, i) => (
            <span
              key={i}
              className={`px-2.5 py-1 rounded-lg font-mono-num text-xs font-bold border ${
                item.won
                  ? "bg-[#14B8A6]/15 text-[#14B8A6] border-[#14B8A6]/35"
                  : "bg-[#161B2A] text-[#636D8A] border-white/[0.06]"
              }`}
            >
              {item.value.toFixed(2)}
            </span>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left Bet Controls */}
        <div className="lg:col-span-4 rounded-2xl bg-[#161B2A] border border-white/[0.08] p-4 space-y-4">
          {/* Manual / Auto Tab Switch */}
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#0B0D14] border border-white/[0.06]">
            {(["manual", "auto"] as const).map((m) => (
              <button
                key={m}
                type="button"
                disabled={autoRunning}
                onClick={() => {
                  playSfx("click");
                  setMode(m);
                }}
                className={`py-2 rounded-lg text-xs font-bold uppercase transition-colors cursor-pointer ${
                  mode === m
                    ? "bg-[#6E54FF] text-white shadow-[0_0_12px_rgba(110,84,255,0.35)]"
                    : "text-[#9AA4BF] hover:text-white"
                }`}
              >
                {m}
              </button>
            ))}
          </div>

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
                disabled={autoRunning}
                value={wager}
                onChange={(e) => setWager(e.target.value)}
                className="w-full bg-transparent font-mono-num font-bold text-sm text-white focus:outline-none"
              />
              <button
                type="button"
                disabled={autoRunning}
                onClick={() =>
                  setWager(String(Math.max(1, Number(wager) / 2).toFixed(1)))
                }
                className="px-2 py-1 rounded bg-[#1C2336] text-[11px] font-bold text-[#9AA4BF] hover:text-white cursor-pointer"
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
                className="px-2 py-1 rounded bg-[#1C2336] text-[11px] font-bold text-[#9AA4BF] hover:text-white cursor-pointer"
              >
                2x
              </button>
            </div>
          </div>

          {mode === "auto" ? (
            <div className="space-y-2.5 p-3 rounded-xl bg-[#0B0D14] border border-white/[0.06]">
              <div>
                <label className="block text-[11px] text-[#9AA4BF] mb-1">
                  Number of Bets (max 200)
                </label>
                <input
                  type="number"
                  min="1"
                  max="200"
                  disabled={autoRunning}
                  value={autoBets}
                  onChange={(e) => setAutoBets(e.target.value)}
                  className="w-full bg-[#161B2A] border border-white/10 rounded-lg px-2.5 py-1.5 font-mono-num text-xs font-bold text-white focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-[#14B8A6] mb-1">
                    Stop on Profit (MON)
                  </label>
                  <input
                    type="number"
                    min="0"
                    disabled={autoRunning}
                    value={stopProfit}
                    onChange={(e) => setStopProfit(e.target.value)}
                    className="w-full bg-[#161B2A] border border-white/10 rounded-lg px-2.5 py-1.5 font-mono-num text-xs font-bold text-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#FF4D6D] mb-1">
                    Stop on Loss (MON)
                  </label>
                  <input
                    type="number"
                    min="0"
                    disabled={autoRunning}
                    value={stopLoss}
                    onChange={(e) => setStopLoss(e.target.value)}
                    className="w-full bg-[#161B2A] border border-white/10 rounded-lg px-2.5 py-1.5 font-mono-num text-xs font-bold text-white focus:outline-none"
                  />
                </div>
              </div>
              {autoProgress.total > 0 ? (
                <div className="pt-1.5 border-t border-white/[0.06] flex items-center justify-between text-[11px] font-mono-num">
                  <span className="text-[#9AA4BF]">
                    Bets: {autoProgress.done}/{autoProgress.total}
                  </span>
                  <span
                    className={
                      autoProgress.netMon >= 0
                        ? "text-[#14B8A6] font-bold"
                        : "text-[#FF4D6D] font-bold"
                    }
                  >
                    {autoProgress.netMon >= 0 ? "+" : ""}
                    {autoProgress.netMon.toFixed(2)} MON
                  </span>
                </div>
              ) : null}
              {autoProgress.reason ? (
                <div className="text-[10px] text-[#00D4FF] font-medium">
                  {autoProgress.reason}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="p-3 rounded-xl bg-[#0B0D14] border border-white/[0.06] space-y-1">
              <div className="text-xs text-[#9AA4BF]">Profit on Win</div>
              <div className="font-mono-num font-bold text-base text-[#F5A623]">
                +{Math.max(0, Number(wager) * (multiplier - 1)).toFixed(3)} MON
              </div>
            </div>
          )}

          {mode === "manual" ? (
            <button
              type="button"
              disabled={rolling}
              onClick={executeRoll}
              className="w-full py-3.5 rounded-xl bg-[#6E54FF] hover:bg-[#826BFF] active:scale-[0.99] text-white font-display font-extrabold text-base shadow-[0_0_24px_rgba(110,84,255,0.4)] flex items-center justify-center gap-2 transition-all cursor-pointer"
            >
              <Zap className="w-4 h-4" />
              <span>Roll Provable Dice</span>
              <kbd className="px-1.5 py-0.5 rounded bg-white/15 text-[10px] font-mono-num">
                Space
              </kbd>
            </button>
          ) : autoRunning ? (
            <button
              type="button"
              onClick={stopAutoRoll}
              className="w-full py-3.5 rounded-xl bg-[#FF4D6D] hover:bg-[#FF637F] text-white font-display font-extrabold text-base flex items-center justify-center gap-2 cursor-pointer"
            >
              <Square className="w-4 h-4 fill-current" />
              <span>Stop Auto-Roll ({autoProgress.done}/{autoProgress.total})</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={startAutoRoll}
              className="w-full py-3.5 rounded-xl bg-[#6E54FF] hover:bg-[#826BFF] text-white font-display font-extrabold text-base shadow-[0_0_24px_rgba(110,84,255,0.4)] flex items-center justify-center gap-2 cursor-pointer"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>Start Auto-Roll</span>
            </button>
          )}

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

        {/* Right Interactive Slider Track */}
        <div
          className={`lg:col-span-8 rounded-2xl bg-[#121622] border p-6 flex flex-col justify-between space-y-8 transition-all duration-300 ${
            flashKey > 0
              ? lastWon
                ? "border-[#14B8A6]/55 shadow-[inset_0_0_48px_rgba(20,184,166,0.12)]"
                : "border-[#FF4D6D]/50 shadow-[inset_0_0_48px_rgba(255,77,109,0.12)]"
              : "border-white/[0.08]"
          }`}
        >
          <div className="text-center pt-3 relative">
            <div className="text-xs font-mono-num uppercase tracking-widest text-[#636D8A]">
              HMAC-SHA256 Roll Result
            </div>
            <div
              key={flashKey}
              className={`font-display font-extrabold text-6xl font-mono-num mt-1 transition-colors ${
                lastWon
                  ? "text-[#14B8A6] drop-shadow-[0_0_22px_rgba(20,184,166,0.45)]"
                  : "text-[#FF4D6D] drop-shadow-[0_0_22px_rgba(255,77,109,0.45)]"
              }`}
            >
              {lastRoll !== null ? lastRoll.toFixed(2) : "—"}
            </div>
          </div>

          {/* Neon Slider Bar with Animated Floating Result Pill */}
          <div className="space-y-3 px-2 pt-8">
            <div className="relative">
              {/* Sliding Result Indicator Pill */}
              {lastRoll !== null ? (
                <div
                  className="absolute -top-11 -translate-x-1/2 transition-all duration-300 ease-out pointer-events-none z-10"
                  style={{ left: `${pillLeftPct}%` }}
                >
                  <div
                    className={`px-2.5 py-1 rounded-lg font-mono-num text-xs font-extrabold shadow-lg border whitespace-nowrap ${
                      lastWon
                        ? "bg-[#14B8A6] text-[#041512] border-white/40 shadow-[0_0_16px_rgba(20,184,166,0.6)]"
                        : "bg-[#FF4D6D] text-white border-white/30 shadow-[0_0_16px_rgba(255,77,109,0.6)]"
                    }`}
                  >
                    {lastRoll.toFixed(2)}
                  </div>
                  <div
                    className={`w-2 h-2 rotate-45 mx-auto -mt-1 ${
                      lastWon ? "bg-[#14B8A6]" : "bg-[#FF4D6D]"
                    }`}
                  />
                </div>
              ) : null}

              <div className="relative h-5 rounded-full bg-[#0B0D14] border border-white/10 overflow-hidden">
                <div
                  className="absolute inset-y-0 left-0 transition-all duration-150"
                  style={{
                    width: `${target}%`,
                    backgroundColor:
                      condition === "under" ? "#14B8A6" : "#FF4D6D",
                  }}
                />
                <div
                  className="absolute inset-y-0 right-0 transition-all duration-150"
                  style={{
                    width: `${100 - target}%`,
                    backgroundColor:
                      condition === "over" ? "#14B8A6" : "#FF4D6D",
                  }}
                />
                {lastRoll !== null ? (
                  <div
                    className="absolute top-0 bottom-0 w-1.5 bg-white shadow-[0_0_12px_#fff] transition-all duration-300 ease-out"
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
            <div className="flex justify-between text-[11px] font-mono-num text-[#636D8A]">
              <span>0</span>
              <span>25</span>
              <span>50</span>
              <span>75</span>
              <span>100</span>
            </div>
          </div>

          {/* Bottom Stats Trio */}
          <div className="grid grid-cols-3 gap-3">
            <div className="p-3 rounded-xl bg-[#0B0D14] border border-white/[0.07]">
              <div className="text-[11px] text-[#9AA4BF]">Multiplier</div>
              <div className="font-mono-num font-bold text-base text-[#00D4FF] mt-0.5">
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
              className="p-3 rounded-xl bg-[#0B0D14] hover:bg-[#1A2032] border border-white/10 text-left transition-colors cursor-pointer"
            >
              <div className="text-[11px] text-[#9AA4BF] flex items-center justify-between">
                <span>Roll {condition === "over" ? "Over" : "Under"}</span>
                <ArrowLeftRight className="w-3.5 h-3.5 text-[#8A73FF]" />
              </div>
              <div className="font-mono-num font-bold text-base text-white mt-0.5">
                {target.toFixed(2)}
              </div>
            </button>
            <div className="p-3 rounded-xl bg-[#0B0D14] border border-white/[0.07]">
              <div className="text-[11px] text-[#9AA4BF]">Win Chance</div>
              <div className="font-mono-num font-bold text-base text-white mt-0.5">
                {winChance.toFixed(2)}%
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
