"use client";

import React, { useEffect, useRef, useState } from "react";
import { Rocket, ShieldCheck, Zap } from "lucide-react";
import { usePlatform } from "@/context/PlatformContext";
import {
  bytesToUniform52,
  evaluateCrashPoint,
  hmacSha256Bytes,
  ProofReceipt,
} from "@/lib/cryptoEngine";
import { playSfx } from "@/lib/soundFx";

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
}

interface Star {
  x: number;
  y: number;
  r: number;
  speed: number;
  alpha: number;
}

interface CashoutBadge {
  id: number;
  label: string;
  payoutText: string;
  xPct: number;
  yPct: number;
  isHero: boolean;
}

const CW = 660;
const CH = 310;

export default function CrashGamePage() {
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
  const [autoCashout, setAutoCashout] = useState<string>("2.00");
  const [phase, setPhase] = useState<"idle" | "flying" | "crashed" | "cashed">(
    "idle",
  );
  const [currentMult, setCurrentMult] = useState<number>(1.0);
  const [targetCrash, setTargetCrash] = useState<number>(1.0);
  const [activeWager, setActiveWager] = useState<number>(0);
  const [roundNonce, setRoundNonce] = useState<number>(0);
  const [shakeKey, setShakeKey] = useState<number>(0);
  const [cashoutBadges, setCashoutBadges] = useState<CashoutBadge[]>([]);
  const [history, setHistory] = useState<number[]>([
    2.44, 1.18, 6.92, 1.04, 3.85, 14.2, 1.67,
  ]);
  const [lastReceipt, setLastReceipt] = useState<ProofReceipt | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const gameRafRef = useRef<number | null>(null);
  const settledRef = useRef<boolean>(false);
  const phaseRef = useRef<"idle" | "flying" | "crashed" | "cashed">("idle");
  const multRef = useRef<number>(1.0);
  const particlesRef = useRef<Particle[]>([]);
  const shockwaveRef = useRef<{ x: number; y: number; t: number } | null>(null);
  const starsRef = useRef<Star[]>([]);
  const lastTickTsRef = useRef<number>(0);
  const badgeIdRef = useRef<number>(1);

  phaseRef.current = phase;
  multRef.current = currentMult;

  // Initialize subtle starfield once
  useEffect(() => {
    const stars: Star[] = [];
    for (let i = 0; i < 42; i++) {
      stars.push({
        x: Math.random() * CW,
        y: Math.random() * CH,
        r: 0.7 + Math.random() * 1.4,
        speed: 0.2 + Math.random() * 0.65,
        alpha: 0.18 + Math.random() * 0.45,
      });
    }
    starsRef.current = stars;
    return () => {
      if (gameRafRef.current) cancelAnimationFrame(gameRafRef.current);
    };
  }, []);

  const spawnExplosion = (x: number, y: number) => {
    const colors = ["#FF4D6D", "#F5A623", "#FF8FA3", "#FFFFFF"];
    for (let i = 0; i < 38; i++) {
      const angle = (Math.PI * 2 * i) / 38 + (Math.random() - 0.5) * 0.25;
      const spd = 1.6 + Math.random() * 5.2;
      particlesRef.current.push({
        x,
        y,
        vx: Math.cos(angle) * spd,
        vy: Math.sin(angle) * spd,
        life: 0,
        maxLife: 28 + Math.random() * 26,
        size: 2 + Math.random() * 3.4,
        color: colors[i % colors.length],
      });
    }
    shockwaveRef.current = { x, y, t: performance.now() };
  };

  const getRocketCoords = (m: number) => {
    const maxScale = Math.max(2.5, m * 1.18);
    const norm = Math.min(1, Math.log(Math.max(1, m)) / Math.log(maxScale * 1.25));
    const startX = 48;
    const baseY = CH - 34;
    const endX = startX + norm * (CW - 102);
    const endY = baseY - Math.pow(norm, 1.28) * (CH - 82);
    return { startX, baseY, endX, endY, maxScale };
  };

  const pushCashoutBadge = (
    label: string,
    payoutText: string,
    m: number,
    isHero: boolean,
  ) => {
    const { endX, endY } = getRocketCoords(m);
    const id = badgeIdRef.current++;
    setCashoutBadges((prev) => [
      ...prev.slice(-4),
      {
        id,
        label,
        payoutText,
        xPct: Math.min(86, Math.max(14, (endX / CW) * 100)),
        yPct: Math.min(82, Math.max(16, (endY / CH) * 100)),
        isHero,
      },
    ]);
    setTimeout(() => {
      setCashoutBadges((prev) => prev.filter((b) => b.id !== id));
    }, 1450);
  };

  // Dedicated 60fps Canvas Loop (starfield, grid scaling, curve, trail, explosion)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    const render = (now: number) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== CW * dpr || canvas.height !== CH * dpr) {
        canvas.width = CW * dpr;
        canvas.height = CH * dpr;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, CW, CH);

      const curPhase = phaseRef.current;
      const m = multRef.current;
      const { startX, baseY, endX, endY, maxScale } = getRocketCoords(m);

      // Parallax starfield drifting faster as multiplier climbs
      const warpFactor =
        curPhase === "flying" ? 1 + Math.min(6, (m - 1) * 0.8) : 0.35;
      for (const s of starsRef.current) {
        s.x -= s.speed * warpFactor;
        if (s.x < 0) {
          s.x = CW;
          s.y = Math.random() * (CH - 30);
        }
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(190, 208, 255, ${s.alpha})`;
        ctx.fill();
      }

      // Dynamic Y-axis scaling grid lines
      const gridLevels = [1, 1 + (maxScale - 1) * 0.33, 1 + (maxScale - 1) * 0.66, maxScale];
      ctx.font = "500 10px 'Roboto Mono', monospace";
      ctx.textAlign = "right";
      gridLevels.forEach((lvl, idx) => {
        const y = baseY - (idx / 3) * (CH - 74);
        ctx.beginPath();
        ctx.setLineDash([4, 5]);
        ctx.moveTo(startX, y);
        ctx.lineTo(CW - 18, y);
        ctx.strokeStyle = "rgba(255, 255, 255, 0.07)";
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = "rgba(154, 164, 191, 0.55)";
        ctx.fillText(`${lvl.toFixed(1)}x`, startX - 8, y + 3);
      });

      // Emit rocket exhaust particles while ascending
      if (curPhase === "flying") {
        for (let k = 0; k < 2; k++) {
          particlesRef.current.push({
            x: endX - 2 + (Math.random() - 0.5) * 3,
            y: endY + 2 + (Math.random() - 0.5) * 3,
            vx: -1.8 - Math.random() * 1.8,
            vy: 0.7 + Math.random() * 1.5,
            life: 0,
            maxLife: 18 + Math.random() * 14,
            size: 1.8 + Math.random() * 2.4,
            color: k === 0 ? "#00D4FF" : "#8A73FF",
          });
        }
      }

      // Draw trajectory curve + gradient fill
      if (curPhase !== "idle") {
        const ctrlX = startX + (endX - startX) * 0.6;
        const ctrlY = baseY;

        const areaGrad = ctx.createLinearGradient(0, endY, 0, baseY);
        if (curPhase === "crashed") {
          areaGrad.addColorStop(0, "rgba(255, 77, 109, 0.34)");
          areaGrad.addColorStop(1, "rgba(255, 77, 109, 0.0)");
        } else if (curPhase === "cashed") {
          areaGrad.addColorStop(0, "rgba(245, 166, 35, 0.30)");
          areaGrad.addColorStop(1, "rgba(110, 84, 255, 0.0)");
        } else {
          areaGrad.addColorStop(0, "rgba(0, 212, 255, 0.34)");
          areaGrad.addColorStop(1, "rgba(110, 84, 255, 0.0)");
        }

        ctx.beginPath();
        ctx.moveTo(startX, baseY);
        ctx.quadraticCurveTo(ctrlX, ctrlY, endX, endY);
        ctx.lineTo(endX, baseY);
        ctx.closePath();
        ctx.fillStyle = areaGrad;
        ctx.fill();

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(startX, baseY);
        ctx.quadraticCurveTo(ctrlX, ctrlY, endX, endY);
        ctx.strokeStyle =
          curPhase === "crashed"
            ? "#FF4D6D"
            : curPhase === "cashed"
              ? "#F5A623"
              : "#00D4FF";
        ctx.lineWidth = 3.6;
        ctx.lineCap = "round";
        ctx.shadowColor =
          curPhase === "crashed" ? "#FF4D6D" : "#00D4FF";
        ctx.shadowBlur = 14;
        ctx.stroke();
        ctx.restore();

        // Glowing Rocket Head
        if (curPhase !== "crashed") {
          ctx.save();
          ctx.shadowColor = curPhase === "cashed" ? "#F5A623" : "#00D4FF";
          ctx.shadowBlur = 18;
          ctx.beginPath();
          ctx.arc(endX, endY, 6.5, 0, Math.PI * 2);
          ctx.fillStyle = curPhase === "cashed" ? "#F5A623" : "#FFFFFF";
          ctx.fill();
          ctx.restore();
        }
      }

      // Draw crash shockwave ring
      if (shockwaveRef.current) {
        const age = now - shockwaveRef.current.t;
        if (age < 560) {
          const p = age / 560;
          ctx.beginPath();
          ctx.arc(
            shockwaveRef.current.x,
            shockwaveRef.current.y,
            10 + p * 74,
            0,
            Math.PI * 2,
          );
          ctx.strokeStyle = `rgba(255, 77, 109, ${(1 - p) * 0.85})`;
          ctx.lineWidth = 3 * (1 - p) + 0.5;
          ctx.stroke();
        } else {
          shockwaveRef.current = null;
        }
      }

      // Update & draw particles
      const alive: Particle[] = [];
      for (const pt of particlesRef.current) {
        pt.life += 1;
        if (pt.life >= pt.maxLife) continue;
        pt.x += pt.vx;
        pt.y += pt.vy;
        pt.vx *= 0.97;
        pt.vy *= 0.97;
        const alpha = 1 - pt.life / pt.maxLife;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size * alpha, 0, Math.PI * 2);
        ctx.fillStyle = pt.color;
        ctx.globalAlpha = alpha;
        ctx.fill();
        alive.push(pt);
      }
      ctx.globalAlpha = 1;
      particlesRef.current = alive;

      ctx.restore();
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const finalizeRound = async (
    won: boolean,
    cashoutMult: number,
    crashAt: number,
    betMon: number,
    n: number,
  ) => {
    if (settledRef.current) return;
    settledRef.current = true;
    const rawPayout = won ? betMon * cashoutMult : 0;
    const cappedPayout = won
      ? Math.min(betMon + kellyMaxPayoutMon, rawPayout)
      : 0;

    if (won) {
      playSfx(cashoutMult >= 3 ? "bigwin" : "win");
      pushCashoutBadge(
        `YOU @ ${cashoutMult.toFixed(2)}x`,
        `+${cappedPayout.toFixed(2)} MON`,
        cashoutMult,
        true,
      );
    } else {
      playSfx("crash");
      setShakeKey((k) => k + 1);
      const { endX, endY } = getRocketCoords(crashAt);
      spawnExplosion(endX, endY);
    }

    setHistory((prev) => [crashAt, ...prev.slice(0, 11)]);
    const receipt = await recordGameSettlement({
      domain: "originals",
      gameKey: "crash",
      gameName: "Crash",
      wagerMon: betMon,
      payoutMon: cappedPayout,
      multiplier: won ? cashoutMult : 0,
      usedNonce: n,
      summaryDetail: won
        ? `Cashed out @ ${cashoutMult.toFixed(2)}x (Round crashed @ ${crashAt.toFixed(2)}x)`
        : `Busted @ ${crashAt.toFixed(2)}x before cashout`,
    });
    setLastReceipt(receipt);
  };

  const startRound = async () => {
    const bet = Number(wager);
    if (!Number.isFinite(bet) || bet <= 0 || bet > balanceMon) return;
    if (gameRafRef.current) cancelAnimationFrame(gameRafRef.current);

    playSfx("click", 1.1);
    const n = consumeNonce();
    const hmac = await hmacSha256Bytes(
      activeServerSeed,
      `crash:${clientSeed}:${n}`,
    );
    const crashPt = evaluateCrashPoint(bytesToUniform52(hmac));
    const autoTarget = Math.max(1.01, Number(autoCashout) || 1000);

    settledRef.current = false;
    particlesRef.current = [];
    shockwaveRef.current = null;
    lastTickTsRef.current = performance.now();
    setRoundNonce(n);
    setActiveWager(bet);
    setTargetCrash(crashPt);
    setCurrentMult(1.0);
    setPhase("flying");

    const startTs = performance.now();
    const step = (now: number) => {
      const elapsedSec = (now - startTs) / 1000;
      const liveM = Number(Math.pow(Math.E, 0.24 * elapsedSec).toFixed(2));

      if (now - lastTickTsRef.current > 420) {
        lastTickTsRef.current = now;
        playSfx("tick", Math.min(2.1, 0.85 + Math.log(liveM + 1) * 0.42));
      }

      if (liveM >= autoTarget && autoTarget <= crashPt) {
        setCurrentMult(autoTarget);
        setPhase("cashed");
        finalizeRound(true, autoTarget, crashPt, bet, n);
        return;
      }

      if (liveM >= crashPt) {
        setCurrentMult(crashPt);
        setPhase("crashed");
        finalizeRound(false, 0, crashPt, bet, n);
        return;
      }

      setCurrentMult(liveM);
      gameRafRef.current = requestAnimationFrame(step);
    };

    gameRafRef.current = requestAnimationFrame(step);
  };

  const handleManualCashout = () => {
    if (phase !== "flying" || settledRef.current) return;
    if (gameRafRef.current) cancelAnimationFrame(gameRafRef.current);
    const locked = Math.min(currentMult, targetCrash);
    setCurrentMult(locked);
    setPhase("cashed");
    finalizeRound(true, locked, targetCrash, activeWager, roundNonce);
  };

  return (
    <div className="space-y-4">
      {/* Recent Multipliers Strip */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <Rocket className="w-5 h-5 text-[#8A73FF]" />
          <h1 className="font-display font-extrabold text-xl text-white">
            ZK Crash
          </h1>
          <span className="px-2 py-0.5 rounded bg-[#12B76A]/15 border border-[#12B76A]/35 text-[#12B76A] text-[10px] font-bold">
            99% RTP · Reverse Hash-Chain
          </span>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto">
          {history.map((m, idx) => (
            <span
              key={idx}
              className={`px-2.5 py-1 rounded-lg font-mono-num text-xs font-bold border ${
                m >= 2
                  ? "bg-[#00D4FF]/12 text-[#00D4FF] border-[#00D4FF]/30"
                  : "bg-[#161B2A] text-[#9AA4BF] border-white/[0.06]"
              }`}
            >
              {m.toFixed(2)}x
            </span>
          ))}
        </div>
      </div>

      {/* Rollbit Split Stage: Left Control + Right 60fps Canvas Stage */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 rounded-2xl bg-[#161B2A] border border-white/[0.08] p-4 space-y-4">
          <div>
            <div className="flex justify-between text-xs text-[#9AA4BF] mb-1.5">
              <span>Wager (MON)</span>
              <span className="font-mono-num text-[#F5A623]">
                Avail: {balanceMon.toFixed(2)} MON
              </span>
            </div>
            <div className="flex items-center gap-1.5 bg-[#0B0D14] border border-white/10 rounded-xl px-3 py-2">
              <input
                type="number"
                min="0.1"
                step="1"
                disabled={phase === "flying"}
                value={wager}
                onChange={(e) => setWager(e.target.value)}
                className="w-full bg-transparent font-mono-num font-bold text-sm text-white focus:outline-none"
              />
              <button
                type="button"
                disabled={phase === "flying"}
                onClick={() =>
                  setWager(String(Math.max(1, Number(wager) / 2).toFixed(1)))
                }
                className="px-2 py-1 rounded bg-[#1C2336] text-[11px] font-bold text-[#9AA4BF] hover:text-white cursor-pointer"
              >
                1/2
              </button>
              <button
                type="button"
                disabled={phase === "flying"}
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

          <div>
            <label className="block text-xs text-[#9AA4BF] mb-1.5">
              Auto Cashout Multiplier
            </label>
            <div className="flex items-center gap-1.5 bg-[#0B0D14] border border-white/10 rounded-xl px-3 py-2">
              <input
                type="number"
                min="1.01"
                step="0.1"
                disabled={phase === "flying"}
                value={autoCashout}
                onChange={(e) => setAutoCashout(e.target.value)}
                className="w-full bg-transparent font-mono-num font-bold text-sm text-white focus:outline-none"
              />
              {[1.5, 2.0, 5.0, 10.0].map((p) => (
                <button
                  key={p}
                  type="button"
                  disabled={phase === "flying"}
                  onClick={() => {
                    playSfx("click");
                    setAutoCashout(p.toFixed(2));
                  }}
                  className="px-2 py-1 rounded bg-[#1C2336] text-[10px] font-mono-num text-[#9AA4BF] hover:text-white cursor-pointer"
                >
                  {p}x
                </button>
              ))}
            </div>
          </div>

          {phase === "flying" ? (
            <button
              type="button"
              onClick={handleManualCashout}
              className="w-full py-3.5 rounded-xl bg-[#F5A623] hover:bg-[#FFB739] active:scale-[0.99] text-[#0B0D14] font-display font-extrabold text-base shadow-[0_0_24px_rgba(245,166,35,0.45)] transition-all cursor-pointer"
            >
              CASH OUT {(activeWager * currentMult).toFixed(2)} MON
            </button>
          ) : (
            <button
              type="button"
              onClick={startRound}
              className="w-full py-3.5 rounded-xl bg-[#6E54FF] hover:bg-[#826BFF] active:scale-[0.99] text-white font-display font-extrabold text-base shadow-[0_0_24px_rgba(110,84,255,0.4)] flex items-center justify-center gap-2 transition-all cursor-pointer"
            >
              <Zap className="w-4 h-4" />
              <span>Launch ZK Round</span>
            </button>
          )}

          <div className="p-3 rounded-xl bg-[#0B0D14] border border-white/[0.06] text-[11px] space-y-1 text-[#9AA4BF]">
            <div className="flex justify-between">
              <span>Kelly Max Win Cap</span>
              <span className="font-mono-num text-[#F5A623]">
                {kellyMaxPayoutMon.toLocaleString()} MON
              </span>
            </div>
            <div className="flex justify-between">
              <span>Magnetar Guest</span>
              <span className="font-mono-num text-white">guest-originals</span>
            </div>
          </div>

          {lastReceipt ? (
            <button
              type="button"
              onClick={() => inspectReceipt(lastReceipt)}
              className="w-full p-2.5 rounded-xl bg-[#12B76A]/15 hover:bg-[#12B76A]/25 border border-[#12B76A]/35 text-[#12B76A] text-xs font-bold flex items-center justify-between cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4" />
                Receipt {lastReceipt.id} Ready
              </span>
              <span className="font-mono-num">
                Verify WASM ({lastReceipt.proveTimeMs}ms) →
              </span>
            </button>
          ) : null}
        </div>

        {/* Right Exponential 60fps Canvas Stage */}
        <div
          key={shakeKey}
          className={`lg:col-span-8 rounded-2xl bg-[#121622] border p-5 flex flex-col justify-between min-h-[380px] relative overflow-hidden transition-colors ${
            phase === "crashed"
              ? "border-[#FF4D6D]/55 animate-pp-shake"
              : phase === "cashed"
                ? "border-[#F5A623]/45"
                : "border-white/[0.08]"
          }`}
        >
          <div className="flex items-center justify-between z-10">
            <span className="text-xs font-mono-num text-[#636D8A]">
              MONAD_CRASH_CURVE · 60FPS CANVAS
            </span>
            <span
              className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                phase === "crashed"
                  ? "bg-[#FF4D6D]/20 text-[#FF4D6D]"
                  : phase === "cashed"
                    ? "bg-[#F5A623]/20 text-[#F5A623]"
                    : phase === "flying"
                      ? "bg-[#6E54FF]/25 text-[#9F8BFF]"
                      : "bg-white/5 text-[#9AA4BF]"
              }`}
            >
              {phase === "crashed"
                ? `CRASHED @ ${targetCrash.toFixed(2)}x`
                : phase === "cashed"
                  ? `CASHED OUT @ ${currentMult.toFixed(2)}x`
                  : phase === "flying"
                    ? "ASCENDING..."
                    : "READY"}
            </span>
          </div>

          {/* Center Giant Multiplier */}
          <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none z-10">
            <div
              className={`font-display font-extrabold text-5xl sm:text-7xl font-mono-num tracking-tight transition-transform ${
                phase === "crashed"
                  ? "text-[#FF4D6D]"
                  : phase === "cashed"
                    ? "text-[#F5A623]"
                    : "text-white"
              }`}
            >
              {currentMult.toFixed(2)}x
            </div>
            {phase === "flying" ? (
              <div className="text-xs font-mono-num text-[#00D4FF] mt-1">
                Live Payout: {(activeWager * currentMult).toFixed(2)} MON
              </div>
            ) : phase === "cashed" ? (
              <div className="text-xs font-mono-num text-[#F5A623] font-bold mt-1">
                Won {(activeWager * currentMult).toFixed(2)} MON
              </div>
            ) : null}
          </div>

          {/* Floating Cashout Badges */}
          <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
            {cashoutBadges.map((b) => (
              <div
                key={b.id}
                style={{ left: `${b.xPct}%`, top: `${b.yPct}%` }}
                className="absolute -translate-x-1/2 -translate-y-1/2 animate-pp-float-up"
              >
                <div className="px-2.5 py-1 rounded-full bg-[#0B0D14]/90 border border-[#F5A623]/60 shadow-[0_0_16px_rgba(245,166,35,0.4)] flex items-center gap-1.5 whitespace-nowrap">
                  <span className="text-[10px] font-bold text-white">
                    {b.label}
                  </span>
                  <span className="font-mono-num text-[11px] font-extrabold text-[#F5A623]">
                    {b.payoutText}
                  </span>
                </div>
              </div>
            ))}
          </div>

          {/* 60fps Canvas */}
          <canvas
            ref={canvasRef}
            className="w-full h-[290px] mt-auto block select-none"
          />
        </div>
      </div>
    </div>
  );
}
