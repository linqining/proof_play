"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Keyboard,
  Play,
  Rocket,
  ShieldCheck,
  Square,
  Zap,
} from "lucide-react";
import { usePlatform } from "@/context/PlatformContext";
import { ProofReceipt } from "@/lib/cryptoEngine";
import {
  computeLimboTargetFromChance,
  computeLimboWinChance,
  deriveLimboResult,
  LIMBO_MAX_TARGET,
  LIMBO_MIN_TARGET,
} from "@/lib/newGamesMath";
import { playSfx } from "@/lib/soundFx";

interface LimboHistoryItem {
  value: number;
  target: number;
  won: boolean;
}

const INITIAL_HISTORY: LimboHistoryItem[] = [
  { value: 3.42, target: 2.0, won: true },
  { value: 1.18, target: 2.0, won: false },
  { value: 14.87, target: 5.0, won: true },
  { value: 2.04, target: 2.0, won: true },
  { value: 1.01, target: 2.0, won: false },
  { value: 7.91, target: 2.0, won: true },
  { value: 1.63, target: 2.0, won: false },
  { value: 42.1, target: 10.0, won: true },
];

const TARGET_PRESETS = [1.5, 2, 5, 10, 50, 100, 1000];

export default function LimboGamePage() {
  const {
    balanceMon,
    kellyMaxPayoutMon,
    activeServerSeed,
    clientSeed,
    consumeNonce,
    recordGameSettlement,
    inspectReceipt,
  } = usePlatform();

  const [mode, setMode] = useState<"manual" | "auto">("manual");
  const [wager, setWager] = useState<string>("10");
  const [targetInput, setTargetInput] = useState<string>("2.00");
  const [chanceInput, setChanceInput] = useState<string>(
    computeLimboWinChance(2.0).toFixed(2)
  );
  const [hotkeysEnabled, setHotkeysEnabled] = useState<boolean>(true);

  // Auto-bet configuration
  const [autoBetsTotal, setAutoBetsTotal] = useState<string>("25");
  const [stopOnProfit, setStopOnProfit] = useState<string>("0");
  const [stopOnLoss, setStopOnLoss] = useState<string>("0");
  const [autoRunning, setAutoRunning] = useState<boolean>(false);
  const [autoStats, setAutoStats] = useState<{ count: number; pnl: number }>({
    count: 0,
    pnl: 0,
  });

  // Live animation & result state
  const [rolling, setRolling] = useState<boolean>(false);
  const [displayMultiplier, setDisplayMultiplier] = useState<number>(3.42);
  const [outcomeState, setOutcomeState] = useState<"idle" | "rolling" | "win" | "bigwin" | "bust">("win");
  const [animSeq, setAnimSeq] = useState<number>(0);
  const [lastPayout, setLastPayout] = useState<number | null>(null);
  const [history, setHistory] = useState<LimboHistoryItem[]>(INITIAL_HISTORY);
  const [lastReceipt, setLastReceipt] = useState<ProofReceipt | null>(null);

  const rafRef = useRef<number | null>(null);
  const autoRunningRef = useRef<boolean>(false);
  const autoTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const balanceRef = useRef<number>(balanceMon);
  const autoCountRef = useRef<number>(0);
  const autoPnlRef = useRef<number>(0);
  const rollingRef = useRef<boolean>(false);

  useEffect(() => {
    balanceRef.current = balanceMon;
  }, [balanceMon]);

  useEffect(() => {
    return () => {
      autoRunningRef.current = false;
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (autoTimeoutRef.current !== null) clearTimeout(autoTimeoutRef.current);
    };
  }, []);

  const parsedTarget = Math.max(
    LIMBO_MIN_TARGET,
    Math.min(LIMBO_MAX_TARGET, Number(targetInput) || 2.0)
  );
  const computedWinChance = computeLimboWinChance(parsedTarget);
  const numericWager = Number(wager) || 0;
  const estProfit = Math.max(
    0,
    Math.min(kellyMaxPayoutMon, numericWager * (parsedTarget - 1))
  );

  const handleTargetChange = (raw: string) => {
    setTargetInput(raw);
    const val = Number(raw);
    if (Number.isFinite(val) && val >= LIMBO_MIN_TARGET && val <= LIMBO_MAX_TARGET) {
      setChanceInput(computeLimboWinChance(val).toFixed(2));
    }
  };

  const handleTargetBlur = () => {
    const clamped = Math.max(
      LIMBO_MIN_TARGET,
      Math.min(LIMBO_MAX_TARGET, Number(targetInput) || 2.0)
    );
    setTargetInput(clamped.toFixed(2));
    setChanceInput(computeLimboWinChance(clamped).toFixed(2));
  };

  const handleChanceChange = (raw: string) => {
    setChanceInput(raw);
    const val = Number(raw);
    if (Number.isFinite(val) && val > 0 && val <= 98.02) {
      setTargetInput(computeLimboTargetFromChance(val).toFixed(2));
    }
  };

  const handleChanceBlur = () => {
    const val = Number(chanceInput) || 49.5;
    const derivedTarget = computeLimboTargetFromChance(val);
    setTargetInput(derivedTarget.toFixed(2));
    setChanceInput(computeLimboWinChance(derivedTarget).toFixed(2));
  };

  const applyPresetTarget = (preset: number) => {
    if (autoRunning) return;
    playSfx("click");
    setTargetInput(preset.toFixed(2));
    setChanceInput(computeLimboWinChance(preset).toFixed(2));
  };

  const animateMultiplier = useCallback(
    (finalValue: number, durationMs: number): Promise<void> => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      return new Promise((resolve) => {
        const start = performance.now();
        const startVal = 1.0;

        const tick = (now: number) => {
          const t = Math.min(1, (now - start) / durationMs);
          // Exponential surge feel for larger multipliers, crisp linear-ease for small ones
          const eased = 1 - Math.pow(1 - t, 3);
          const current =
            finalValue > 5
              ? Math.pow(finalValue, eased)
              : startVal + (finalValue - startVal) * eased;
          setDisplayMultiplier(
            t < 1 ? Math.max(1.0, Number(current.toFixed(2))) : finalValue
          );

          if (t < 1) {
            rafRef.current = requestAnimationFrame(tick);
          } else {
            rafRef.current = null;
            resolve();
          }
        };

        rafRef.current = requestAnimationFrame(tick);
      });
    },
    []
  );

  const executeSingleBet = useCallback(
    async (isAutoCall = false): Promise<{ profit: number; ok: boolean }> => {
      const bet = Number(wager);
      const target = Math.max(
        LIMBO_MIN_TARGET,
        Math.min(LIMBO_MAX_TARGET, Number(targetInput) || 2.0)
      );
      if (
        !Number.isFinite(bet) ||
        bet <= 0 ||
        bet > balanceRef.current ||
        rollingRef.current
      ) {
        return { profit: 0, ok: false };
      }

      rollingRef.current = true;
      setRolling(true);
      setOutcomeState("rolling");
      if (!isAutoCall) playSfx("click");

      try {
        const n = consumeNonce();
        const result = await deriveLimboResult(activeServerSeed, clientSeed, n);

        await animateMultiplier(result, isAutoCall ? 130 : 280);

        const won = result >= target;
        const rawPayout = won ? Number((bet * target).toFixed(4)) : 0;
        const payout = won
          ? Math.min(bet + kellyMaxPayoutMon, rawPayout)
          : 0;
        const profit = Number((payout - bet).toFixed(4));

        const isBigWin = won && target >= 10;
        setOutcomeState(won ? (isBigWin ? "bigwin" : "win") : "bust");
        setAnimSeq((s) => s + 1);
        setLastPayout(payout);
        setHistory((prev) => [
          { value: result, target, won },
          ...prev.slice(0, 11),
        ]);

        if (won) {
          playSfx(isBigWin ? "bigwin" : "win");
        } else {
          playSfx("crash");
        }

        const receipt = await recordGameSettlement({
          domain: "originals",
          gameKey: "limbo",
          gameName: "ZK Limbo",
          wagerMon: bet,
          payoutMon: payout,
          multiplier: won ? target : 0,
          usedNonce: n,
          summaryDetail: `Rolled ${result.toFixed(2)}x vs Target ${target.toFixed(2)}x (${computeLimboWinChance(target).toFixed(2)}%) -> ${won ? `${target.toFixed(2)}x WIN` : "BUST"}`,
        });
        setLastReceipt(receipt);
        return { profit, ok: true };
      } finally {
        rollingRef.current = false;
        setRolling(false);
      }
    },
    [
      activeServerSeed,
      animateMultiplier,
      clientSeed,
      consumeNonce,
      kellyMaxPayoutMon,
      recordGameSettlement,
      targetInput,
      wager,
    ]
  );

  const stopAutoBet = useCallback(() => {
    autoRunningRef.current = false;
    setAutoRunning(false);
    if (autoTimeoutRef.current !== null) {
      clearTimeout(autoTimeoutRef.current);
      autoTimeoutRef.current = null;
    }
  }, []);

  const startAutoBet = useCallback(() => {
    const bet = Number(wager);
    if (!Number.isFinite(bet) || bet <= 0 || bet > balanceRef.current) return;

    playSfx("click");
    autoRunningRef.current = true;
    autoCountRef.current = 0;
    autoPnlRef.current = 0;
    setAutoStats({ count: 0, pnl: 0 });
    setAutoRunning(true);

    const maxBets = Math.max(0, Math.floor(Number(autoBetsTotal) || 0));
    const profitLimit = Math.max(0, Number(stopOnProfit) || 0);
    const lossLimit = Math.max(0, Number(stopOnLoss) || 0);

    const runStep = async () => {
      if (!autoRunningRef.current) return;
      const res = await executeSingleBet(true);
      if (!res.ok || !autoRunningRef.current) {
        stopAutoBet();
        return;
      }

      autoCountRef.current += 1;
      autoPnlRef.current = Number((autoPnlRef.current + res.profit).toFixed(4));
      setAutoStats({ count: autoCountRef.current, pnl: autoPnlRef.current });

      const reachedCount = maxBets > 0 && autoCountRef.current >= maxBets;
      const reachedProfit =
        profitLimit > 0 && autoPnlRef.current >= profitLimit;
      const reachedLoss = lossLimit > 0 && autoPnlRef.current <= -lossLimit;

      if (reachedCount || reachedProfit || reachedLoss) {
        stopAutoBet();
        return;
      }

      autoTimeoutRef.current = setTimeout(runStep, 190);
    };

    runStep();
  }, [
    autoBetsTotal,
    executeSingleBet,
    stopAutoBet,
    stopOnLoss,
    stopOnProfit,
    wager,
  ]);

  // Spacebar hotkey for rapid manual rolls
  useEffect(() => {
    if (!hotkeysEnabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (mode !== "manual" || autoRunning) return;
      e.preventDefault();
      executeSingleBet(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [autoRunning, executeSingleBet, hotkeysEnabled, mode]);

  const adjustWager = (fn: (cur: number) => number) => {
    if (autoRunning) return;
    playSfx("click");
    const next = Math.max(0.5, Math.min(balanceMon, fn(Number(wager) || 0)));
    setWager(Number(next.toFixed(2)).toString());
  };

  return (
    <div className="space-y-4">
      <style>{`
        @keyframes limbo-shockwave {
          0% { transform: scale(0.55); opacity: 0.85; }
          100% { transform: scale(1.65); opacity: 0; }
        }
        @keyframes limbo-recoil {
          0%, 100% { transform: translateX(0); }
          20% { transform: translateX(-8px); }
          45% { transform: translateX(6px); }
          70% { transform: translateX(-4px); }
        }
        .limbo-shockwave-anim {
          animation: limbo-shockwave 0.55s cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
        .limbo-recoil-anim {
          animation: limbo-recoil 0.34s ease-out;
        }
      `}</style>

      {/* Top Title + Recent Result Pills */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="w-8 h-8 rounded-xl bg-[#00D4FF]/15 border border-[#00D4FF]/35 flex items-center justify-center">
            <Rocket className="w-4 h-4 text-[#00D4FF]" />
          </div>
          <h1 className="font-display font-extrabold text-xl text-white">
            ZK Limbo
          </h1>
          <span className="px-2 py-0.5 rounded bg-[#12B76A]/15 border border-[#12B76A]/35 text-[#12B76A] text-[10px] font-bold">
            99.0% RTP · Up to 10,000x · Zero Seed-Leak ZK
          </span>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {history.slice(0, 10).map((item, idx) => (
            <span
              key={`${idx}-${item.value}`}
              title={`Rolled ${item.value.toFixed(2)}x vs ${item.target.toFixed(2)}x`}
              className={`px-2.5 py-1 rounded-lg font-mono-num text-xs font-bold border ${
                item.won
                  ? item.value >= 10
                    ? "bg-[#F5A623]/15 text-[#F5A623] border-[#F5A623]/45"
                    : "bg-[#00D4FF]/15 text-[#00D4FF] border-[#00D4FF]/40"
                  : "bg-[#161B2A] text-[#636D8A] border-white/[0.06]"
              }`}
            >
              {item.value.toFixed(2)}x
            </span>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left Control Panel (Manual + Auto-Bet) */}
        <div className="lg:col-span-4 rounded-2xl bg-[#161B2A] border border-white/[0.08] p-4 space-y-4">
          {/* Manual / Auto Tabs */}
          <div className="grid grid-cols-2 p-1 rounded-xl bg-[#0B0D14] border border-white/[0.06]">
            <button
              type="button"
              disabled={autoRunning}
              onClick={() => {
                playSfx("click");
                setMode("manual");
              }}
              className={`py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                mode === "manual"
                  ? "bg-[#6E54FF] text-white shadow-[0_0_12px_rgba(110,84,255,0.35)]"
                  : "text-[#9AA4BF] hover:text-white"
              }`}
            >
              Manual
            </button>
            <button
              type="button"
              disabled={autoRunning}
              onClick={() => {
                playSfx("click");
                setMode("auto");
              }}
              className={`py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                mode === "auto"
                  ? "bg-[#6E54FF] text-white shadow-[0_0_12px_rgba(110,84,255,0.35)]"
                  : "text-[#9AA4BF] hover:text-white"
              }`}
            >
              Auto-Bet
            </button>
          </div>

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
                disabled={autoRunning}
                value={wager}
                onChange={(e) => setWager(e.target.value)}
                className="w-full bg-transparent font-mono-num font-bold text-sm text-white focus:outline-none"
              />
              <button
                type="button"
                disabled={autoRunning}
                onClick={() => adjustWager((cur) => cur / 2)}
                className="px-2 py-1 rounded bg-[#1C2336] text-[11px] font-bold text-[#9AA4BF] hover:text-white cursor-pointer"
              >
                1/2
              </button>
              <button
                type="button"
                disabled={autoRunning}
                onClick={() => adjustWager((cur) => cur * 2)}
                className="px-2 py-1 rounded bg-[#1C2336] text-[11px] font-bold text-[#9AA4BF] hover:text-white cursor-pointer"
              >
                2x
              </button>
              <button
                type="button"
                disabled={autoRunning}
                onClick={() => adjustWager(() => balanceMon)}
                className="px-2 py-1 rounded bg-[#1C2336] text-[11px] font-bold text-[#F5A623] hover:text-white cursor-pointer"
              >
                Max
              </button>
            </div>
          </div>

          {/* Auto-Bet Options */}
          {mode === "auto" ? (
            <div className="space-y-3 p-3 rounded-xl bg-[#0B0D14] border border-white/[0.06]">
              <div>
                <div className="flex justify-between text-[11px] text-[#9AA4BF] mb-1">
                  <span>Number of Bets</span>
                  <span className="font-mono-num text-[#636D8A]">0 = Infinite</span>
                </div>
                <input
                  type="number"
                  min="0"
                  step="1"
                  disabled={autoRunning}
                  value={autoBetsTotal}
                  onChange={(e) => setAutoBetsTotal(e.target.value)}
                  className="w-full bg-[#121622] border border-white/10 rounded-lg px-2.5 py-1.5 font-mono-num text-xs font-bold text-white focus:outline-none focus:border-[#6E54FF]"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-[#9AA4BF] mb-1">
                    Stop on Profit (MON)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    disabled={autoRunning}
                    value={stopOnProfit}
                    onChange={(e) => setStopOnProfit(e.target.value)}
                    className="w-full bg-[#121622] border border-white/10 rounded-lg px-2.5 py-1.5 font-mono-num text-xs font-bold text-[#F5A623] focus:outline-none focus:border-[#6E54FF]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#9AA4BF] mb-1">
                    Stop on Loss (MON)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    disabled={autoRunning}
                    value={stopOnLoss}
                    onChange={(e) => setStopOnLoss(e.target.value)}
                    className="w-full bg-[#121622] border border-white/10 rounded-lg px-2.5 py-1.5 font-mono-num text-xs font-bold text-[#FF4D6D] focus:outline-none focus:border-[#6E54FF]"
                  />
                </div>
              </div>
              {autoStats.count > 0 || autoRunning ? (
                <div className="flex items-center justify-between pt-1 border-t border-white/[0.06] text-[11px] font-mono-num">
                  <span className="text-[#9AA4BF]">
                    Bets: <b className="text-white">{autoStats.count}</b>
                  </span>
                  <span
                    className={
                      autoStats.pnl >= 0
                        ? "text-[#F5A623] font-bold"
                        : "text-[#FF4D6D] font-bold"
                    }
                  >
                    Session: {autoStats.pnl >= 0 ? "+" : ""}
                    {autoStats.pnl.toFixed(2)} MON
                  </span>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Profit Preview */}
          <div className="p-3 rounded-xl bg-[#0B0D14] border border-white/[0.06] flex items-center justify-between">
            <div>
              <div className="text-xs text-[#9AA4BF]">Profit on Win</div>
              <div className="font-mono-num font-bold text-base text-[#F5A623]">
                +{estProfit.toFixed(3)} MON
              </div>
            </div>
            <div className="text-right">
              <div className="text-[11px] text-[#9AA4BF]">Target</div>
              <div className="font-mono-num font-bold text-sm text-[#00D4FF]">
                {parsedTarget.toFixed(2)}x
              </div>
            </div>
          </div>

          {/* Primary Action CTA */}
          {mode === "manual" ? (
            <button
              type="button"
              disabled={rolling || numericWager <= 0 || numericWager > balanceMon}
              onClick={() => executeSingleBet(false)}
              className="w-full py-3.5 rounded-xl bg-[#6E54FF] hover:bg-[#826BFF] disabled:opacity-45 text-white font-display font-extrabold text-base shadow-[0_0_24px_rgba(110,84,255,0.4)] flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <Zap className="w-4 h-4" />
              <span>Chase {parsedTarget.toFixed(2)}x</span>
              {hotkeysEnabled ? (
                <span className="ml-1 px-1.5 py-0.5 rounded bg-white/15 font-mono-num text-[10px]">
                  SPACE
                </span>
              ) : null}
            </button>
          ) : autoRunning ? (
            <button
              type="button"
              onClick={stopAutoBet}
              className="w-full py-3.5 rounded-xl bg-[#FF4D6D] hover:bg-[#FF6380] text-white font-display font-extrabold text-base shadow-[0_0_22px_rgba(255,77,109,0.4)] flex items-center justify-center gap-2 cursor-pointer"
            >
              <Square className="w-4 h-4 fill-current" />
              <span>Stop Auto-Bet ({autoStats.count})</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={numericWager <= 0 || numericWager > balanceMon}
              onClick={startAutoBet}
              className="w-full py-3.5 rounded-xl bg-[#6E54FF] hover:bg-[#826BFF] disabled:opacity-45 text-white font-display font-extrabold text-base shadow-[0_0_24px_rgba(110,84,255,0.4)] flex items-center justify-center gap-2 cursor-pointer"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>Start Auto-Bet</span>
            </button>
          )}

          {/* Hotkey Toggle */}
          <div className="flex items-center justify-between text-[11px] text-[#9AA4BF]">
            <span className="flex items-center gap-1.5">
              <Keyboard className="w-3.5 h-3.5 text-[#8A73FF]" />
              Spacebar Hotkey
            </span>
            <button
              type="button"
              onClick={() => {
                playSfx("click");
                setHotkeysEnabled((v) => !v);
              }}
              className={`px-2 py-0.5 rounded font-bold border cursor-pointer ${
                hotkeysEnabled
                  ? "bg-[#6E54FF]/20 border-[#6E54FF]/50 text-[#8A73FF]"
                  : "bg-[#0B0D14] border-white/10 text-[#636D8A]"
              }`}
            >
              {hotkeysEnabled ? "ENABLED" : "OFF"}
            </button>
          </div>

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

        {/* Right Giant Multiplier Display & Synced Controls */}
        <div className="lg:col-span-8 rounded-2xl bg-[#121622] border border-white/[0.08] p-6 flex flex-col justify-between gap-6 relative overflow-hidden">
          {/* Ambient Glow Backdrop */}
          <div
            className="pointer-events-none absolute inset-0 transition-opacity duration-300"
            style={{
              background:
                outcomeState === "bigwin"
                  ? "radial-gradient(circle at 50% 42%, rgba(245,166,35,0.18), transparent 60%)"
                  : outcomeState === "win"
                    ? "radial-gradient(circle at 50% 42%, rgba(0,212,255,0.16), transparent 60%)"
                    : outcomeState === "bust"
                      ? "radial-gradient(circle at 50% 42%, rgba(255,77,109,0.14), transparent 60%)"
                      : "radial-gradient(circle at 50% 42%, rgba(110,84,255,0.1), transparent 60%)",
            }}
          />

          {/* Center Giant Multiplier Stage */}
          <div className="relative z-10 flex-1 flex flex-col items-center justify-center py-8 min-h-[240px]">
            {/* Expanding Shockwave Ring on Win */}
            {(outcomeState === "win" || outcomeState === "bigwin") && animSeq > 0 ? (
              <div
                key={`ring-${animSeq}`}
                className={`pointer-events-none absolute w-56 h-56 rounded-full border-2 limbo-shockwave-anim ${
                  outcomeState === "bigwin"
                    ? "border-[#F5A623] shadow-[0_0_40px_rgba(245,166,35,0.5)]"
                    : "border-[#00D4FF] shadow-[0_0_40px_rgba(0,212,255,0.45)]"
                }`}
              />
            ) : null}

            <div className="text-[11px] font-mono-num uppercase tracking-[0.2em] text-[#636D8A] mb-2">
              {outcomeState === "rolling"
                ? "COMPUTING HMAC-SHA256 MULTIPLIER..."
                : outcomeState === "bigwin"
                  ? "MEGA MULTIPLIER HIT"
                  : outcomeState === "win"
                    ? "TARGET CLEARED"
                    : outcomeState === "bust"
                      ? "BUSTED BELOW TARGET"
                      : "PROVABLY FAIR LIMBO"}
            </div>

            <div
              key={outcomeState === "bust" ? `bust-${animSeq}` : "steady"}
              className={`font-display font-extrabold font-mono-num text-6xl sm:text-8xl tracking-tight transition-colors duration-150 ${
                outcomeState === "bigwin"
                  ? "text-[#F5A623] drop-shadow-[0_0_28px_rgba(245,166,35,0.55)]"
                  : outcomeState === "win"
                    ? "text-[#00D4FF] drop-shadow-[0_0_26px_rgba(0,212,255,0.45)]"
                    : outcomeState === "bust"
                      ? "text-[#FF4D6D] drop-shadow-[0_0_20px_rgba(255,77,109,0.4)] limbo-recoil-anim"
                      : "text-white"
              }`}
            >
              {displayMultiplier.toFixed(2)}x
            </div>

            <div className="mt-4 min-h-[28px]">
              {lastPayout !== null && outcomeState !== "rolling" ? (
                <span
                  className={`px-3.5 py-1 rounded-full font-mono-num text-xs font-bold border ${
                    lastPayout > 0
                      ? "bg-[#F5A623]/15 border-[#F5A623]/45 text-[#F5A623]"
                      : "bg-[#FF4D6D]/12 border-[#FF4D6D]/35 text-[#FF4D6D]"
                  }`}
                >
                  {lastPayout > 0
                    ? `WON +${lastPayout.toFixed(3)} MON @ ${parsedTarget.toFixed(2)}x`
                    : `NEEDED ≥ ${parsedTarget.toFixed(2)}x`}
                </span>
              ) : null}
            </div>
          </div>

          {/* Quick Multiplier Presets */}
          <div className="relative z-10 flex items-center gap-1.5 flex-wrap justify-center">
            {TARGET_PRESETS.map((preset) => {
              const active = Math.abs(parsedTarget - preset) < 0.005;
              return (
                <button
                  key={preset}
                  type="button"
                  disabled={autoRunning}
                  onClick={() => applyPresetTarget(preset)}
                  className={`px-3 py-1.5 rounded-lg font-mono-num text-xs font-bold border transition-colors cursor-pointer ${
                    active
                      ? "bg-[#6E54FF] border-[#8A73FF] text-white"
                      : "bg-[#0B0D14] border-white/[0.08] text-[#9AA4BF] hover:text-white hover:border-white/20"
                  }`}
                >
                  {preset}x
                </button>
              );
            })}
          </div>

          {/* Synced Target Multiplier <-> Win Chance (%) Inputs */}
          <div className="relative z-10 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3.5 rounded-xl bg-[#0B0D14] border border-white/[0.08] focus-within:border-[#00D4FF]/60 transition-colors">
              <div className="flex items-center justify-between text-[11px] text-[#9AA4BF] mb-1.5">
                <span>Target Multiplier</span>
                <span className="font-mono-num text-[#636D8A]">1.01x – 10,000x</span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={LIMBO_MIN_TARGET}
                  max={LIMBO_MAX_TARGET}
                  step="0.1"
                  disabled={autoRunning}
                  value={targetInput}
                  onChange={(e) => handleTargetChange(e.target.value)}
                  onBlur={handleTargetBlur}
                  className="w-full bg-transparent font-mono-num font-extrabold text-xl text-[#00D4FF] focus:outline-none"
                />
                <span className="font-mono-num font-bold text-sm text-[#636D8A]">
                  x
                </span>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-[#0B0D14] border border-white/[0.08] focus-within:border-[#6E54FF]/60 transition-colors">
              <div className="flex items-center justify-between text-[11px] text-[#9AA4BF] mb-1.5">
                <span>Win Chance</span>
                <span className="font-mono-num text-[#636D8A]">
                  99% RTP ({computedWinChance.toFixed(2)}%)
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="0.01"
                  max="98.02"
                  step="0.5"
                  disabled={autoRunning}
                  value={chanceInput}
                  onChange={(e) => handleChanceChange(e.target.value)}
                  onBlur={handleChanceBlur}
                  className="w-full bg-transparent font-mono-num font-extrabold text-xl text-white focus:outline-none"
                />
                <span className="font-mono-num font-bold text-sm text-[#636D8A]">
                  %
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
