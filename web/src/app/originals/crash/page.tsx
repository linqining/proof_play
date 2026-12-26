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
  const themeColorsRef = useRef({
    accent: "#18A66A",
    primary: "#F3F0E7",
    gold: "#D49A2A",
    danger: "#D94841",
    muted: "#9BA69F",
  });

  phaseRef.current = phase;
  multRef.current = currentMult;

  useEffect(() => {
    const syncThemePalette = () => {
      const cs = getComputedStyle(document.documentElement);
      themeColorsRef.current = {
        accent: cs.getPropertyValue("--brand-accent").trim() || "#18A66A",
        primary: cs.getPropertyValue("--text-primary").trim() || "#F3F0E7",
        gold: cs.getPropertyValue("--semantic-gold").trim() || "#D49A2A",
        danger: cs.getPropertyValue("--semantic-danger").trim() || "#D94841",
        muted: cs.getPropertyValue("--text-secondary").trim() || "#9BA69F",
      };
    };
    syncThemePalette();
    window.addEventListener("proofplay:theme-change", syncThemePalette);

    const stars: Star[] = [];
    for (let i = 0; i < 42; i++) {
      stars.push({
        x: Math.random() * CW,
        y: Math.random() * CH,
        r: 0.7 + Math.random() * 1.4,
        speed: 0.2 + Math.random() * 0.65,
        alpha: 0.14 + Math.random() * 0.36,
      });
    }
    starsRef.current = stars;
    return () => {
      window.removeEventListener("proofplay:theme-change", syncThemePalette);
      if (gameRafRef.current) cancelAnimationFrame(gameRafRef.current);
    };
  }, []);

  const spawnExplosion = (x: number, y: number) => {
    const { danger, gold, primary } = themeColorsRef.current;
    const colors = [danger, gold, primary];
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
    const norm = Math.min(
      1,
      Math.log(Math.max(1, m)) / Math.log(maxScale * 1.25),
    );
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

      const { accent, primary, gold, danger, muted } = themeColorsRef.current;
      const curPhase = phaseRef.current;
      const m = multRef.current;
      const { startX, baseY, endX, endY, maxScale } = getRocketCoords(m);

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
        ctx.fillStyle = `rgba(243, 240, 231, ${s.alpha})`;
        ctx.fill();
      }

      const gridLevels = [
        1,
        1 + (maxScale - 1) * 0.33,
        1 + (maxScale - 1) * 0.66,
        maxScale,
      ];
      ctx.font = "500 10px 'Roboto Mono', monospace";
      ctx.textAlign = "right";
      gridLevels.forEach((lvl, idx) => {
        const y = baseY - (idx / 3) * (CH - 74);
        ctx.beginPath();
        ctx.setLineDash([4, 5]);
        ctx.moveTo(startX, y);
        ctx.lineTo(CW - 18, y);
        ctx.strokeStyle = "rgba(243, 240, 231, 0.08)";
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = muted;
        ctx.fillText(`${lvl.toFixed(1)}x`, startX - 8, y + 3);
      });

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
            color: k === 0 ? accent : primary,
          });
        }
      }

      if (curPhase !== "idle") {
        const ctrlX = startX + (endX - startX) * 0.6;
        const ctrlY = baseY;

        const strokeCol =
          curPhase === "crashed"
            ? danger
            : curPhase === "cashed"
              ? gold
              : accent;

        const areaGrad = ctx.createLinearGradient(0, endY, 0, baseY);
        if (curPhase === "crashed") {
          areaGrad.addColorStop(0, "rgba(217, 72, 65, 0.28)");
          areaGrad.addColorStop(1, "rgba(217, 72, 65, 0.0)");
        } else if (curPhase === "cashed") {
          areaGrad.addColorStop(0, "rgba(212, 154, 42, 0.26)");
          areaGrad.addColorStop(1, "rgba(212, 154, 42, 0.0)");
        } else {
          areaGrad.addColorStop(0, "rgba(24, 166, 106, 0.26)");
          areaGrad.addColorStop(1, "rgba(24, 166, 106, 0.0)");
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
        ctx.strokeStyle = strokeCol;
        ctx.lineWidth = 3.4;
        ctx.lineCap = "round";
        ctx.shadowColor = strokeCol;
        ctx.shadowBlur = 12;
        ctx.stroke();
        ctx.restore();

        if (curPhase !== "crashed") {
          ctx.save();
          ctx.shadowColor = curPhase === "cashed" ? gold : accent;
          ctx.shadowBlur = 16;
          ctx.beginPath();
          ctx.arc(endX, endY, 6.5, 0, Math.PI * 2);
          ctx.fillStyle = curPhase === "cashed" ? gold : primary;
          ctx.fill();
          ctx.restore();
        }
      }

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
          ctx.strokeStyle = `rgba(217, 72, 65, ${(1 - p) * 0.85})`;
          ctx.lineWidth = 3 * (1 - p) + 0.5;
          ctx.stroke();
        } else {
          shockwaveRef.current = null;
        }
      }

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
          <Rocket className="w-5 h-5 text-[var(--brand-accent)]" />
          <h1 className="font-display font-extrabold text-xl text-[var(--text-primary)]">
            ZK Crash
          </h1>
          <span
            style={{
              backgroundColor: "var(--semantic-verified-bg)",
              borderColor: "var(--semantic-verified-border)",
              color: "var(--semantic-verified)",
            }}
            className="px-2 py-0.5 rounded border text-[10px] font-bold"
          >
            99% RTP · Reverse Hash-Chain
          </span>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full">
          {history.map((m, idx) => (
            <span
              key={idx}
              style={
                m >= 2
                  ? {
                      backgroundColor: "var(--semantic-verified-bg)",
                      borderColor: "var(--semantic-verified-border)",
                      color: "var(--semantic-verified)",
                    }
                  : undefined
              }
              className={`px-2.5 py-1 rounded-lg font-mono-num text-xs font-bold border ${
                m >= 2 ? "" : "pp-panel text-[var(--text-secondary)]"
              }`}
            >
              {m.toFixed(2)}x
            </span>
          ))}
        </div>
      </div>

      {/* Split Stage: Left Control + Right 60fps Canvas Stage */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="order-2 lg:order-1 lg:col-span-4 pp-panel rounded-2xl p-4 space-y-4">
          <div>
            <div className="flex justify-between text-xs text-[var(--text-secondary)] mb-1.5">
              <span>Wager (MON)</span>
              <span
                style={{ color: "var(--semantic-gold)" }}
                className="font-mono-num font-semibold"
              >
                Avail: {balanceMon.toFixed(2)} MON
              </span>
            </div>
            <div className="pp-well flex items-center gap-1.5 rounded-xl px-3 py-2">
              <input
                type="number"
                min="0.1"
                step="1"
                disabled={phase === "flying"}
                value={wager}
                onChange={(e) => setWager(e.target.value)}
                className="w-full bg-transparent font-mono-num font-bold text-sm text-[var(--text-primary)] focus:outline-none"
              />
              <button
                type="button"
                disabled={phase === "flying"}
                onClick={() =>
                  setWager(String(Math.max(1, Number(wager) / 2).toFixed(1)))
                }
                className="pp-btn-secondary px-2 py-1 rounded text-[11px] font-bold cursor-pointer"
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
                className="pp-btn-secondary px-2 py-1 rounded text-[11px] font-bold cursor-pointer"
              >
                2x
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs text-[var(--text-secondary)] mb-1.5">
              Auto Cashout Multiplier
            </label>
            <div className="pp-well flex items-center gap-1.5 rounded-xl px-3 py-2">
              <input
                type="number"
                min="1.01"
                step="0.1"
                disabled={phase === "flying"}
                value={autoCashout}
                onChange={(e) => setAutoCashout(e.target.value)}
                className="w-full bg-transparent font-mono-num font-bold text-sm text-[var(--text-primary)] focus:outline-none"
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
                  className="pp-btn-secondary px-2 py-1 rounded text-[10px] font-mono-num cursor-pointer"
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
              className="pp-btn-gold w-full py-3.5 rounded-xl font-display font-extrabold text-base cursor-pointer"
            >
              CASH OUT {(activeWager * currentMult).toFixed(2)} MON
            </button>
          ) : (
            <button
              type="button"
              onClick={startRound}
              className="pp-btn-primary w-full py-3.5 rounded-xl font-display font-extrabold text-base flex items-center justify-center gap-2 cursor-pointer"
            >
              <Zap className="w-4 h-4" />
              <span>Launch ZK Round</span>
            </button>
          )}

          <div className="pp-well p-3 rounded-xl text-[11px] space-y-1 text-[var(--text-secondary)]">
            <div className="flex justify-between">
              <span>Kelly Max Win Cap</span>
              <span
                style={{ color: "var(--semantic-gold)" }}
                className="font-mono-num font-semibold"
              >
                {kellyMaxPayoutMon.toLocaleString()} MON
              </span>
            </div>
            <div className="flex justify-between">
              <span>Magnetar Guest</span>
              <span className="font-mono-num text-[var(--text-primary)]">
                guest-originals
              </span>
            </div>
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
                Receipt {lastReceipt.id} Ready
              </span>
              <span className="font-mono-num text-[var(--receipt-fg)]">
                Verify WASM ({lastReceipt.proveTimeMs}ms) →
              </span>
            </button>
          ) : null}
        </div>

        {/* Right Exponential 60fps Canvas Stage */}
        <div
          key={shakeKey}
          style={
            phase === "crashed"
              ? { borderColor: "rgba(217,72,65,0.55)" }
              : phase === "cashed"
                ? { borderColor: "var(--semantic-gold-border)" }
                : undefined
          }
          className={`order-1 lg:order-2 lg:col-span-8 pp-panel pp-ledger-grid rounded-2xl p-3.5 sm:p-5 flex flex-col justify-between min-h-[250px] sm:min-h-[380px] relative overflow-hidden transition-colors ${
            phase === "crashed" ? "animate-pp-shake" : ""
          }`}
        >
          <div className="flex items-center justify-between z-10">
            <span className="text-xs font-mono-num text-[var(--text-muted)]">
              PROOFPLAY_CRASH_CURVE · 60FPS CANVAS
            </span>
            <span
              style={
                phase === "crashed"
                  ? {
                      backgroundColor: "rgba(217,72,65,0.2)",
                      color: "var(--semantic-danger)",
                    }
                  : phase === "cashed"
                    ? {
                        backgroundColor: "var(--semantic-gold-bg)",
                        color: "var(--semantic-gold)",
                      }
                    : phase === "flying"
                      ? {
                          backgroundColor: "var(--semantic-verified-bg)",
                          color: "var(--semantic-verified)",
                        }
                      : undefined
              }
              className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                phase === "idle" ? "pp-well text-[var(--text-secondary)]" : ""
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

          <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none z-10">
            <div
              style={
                phase === "crashed"
                  ? { color: "var(--semantic-danger)" }
                  : phase === "cashed"
                    ? { color: "var(--semantic-gold)" }
                    : undefined
              }
              className="font-display font-extrabold text-5xl sm:text-7xl font-mono-num tracking-tight text-[var(--text-primary)]"
            >
              {currentMult.toFixed(2)}x
            </div>
            {phase === "flying" ? (
              <div className="text-xs font-mono-num text-[var(--brand-accent)] mt-1">
                Live Payout: {(activeWager * currentMult).toFixed(2)} MON
              </div>
            ) : phase === "cashed" ? (
              <div
                style={{ color: "var(--semantic-gold)" }}
                className="text-xs font-mono-num font-bold mt-1"
              >
                Won {(activeWager * currentMult).toFixed(2)} MON
              </div>
            ) : null}
          </div>

          <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
            {cashoutBadges.map((b) => (
              <div
                key={b.id}
                style={{ left: `${b.xPct}%`, top: `${b.yPct}%` }}
                className="absolute -translate-x-1/2 -translate-y-1/2 animate-pp-float-up"
              >
                <div
                  style={{ borderColor: "var(--semantic-gold-border)" }}
                  className="pp-well px-2.5 py-1 rounded-full border flex items-center gap-1.5 whitespace-nowrap"
                >
                  <span className="text-[10px] font-bold text-[var(--text-primary)]">
                    {b.label}
                  </span>
                  <span
                    style={{ color: "var(--semantic-gold)" }}
                    className="font-mono-num text-[11px] font-extrabold"
                  >
                    {b.payoutText}
                  </span>
                </div>
              </div>
            ))}
          </div>

          <canvas
            ref={canvasRef}
            className="w-full h-[205px] sm:h-[290px] mt-auto block select-none"
          />
        </div>
      </div>
    </div>
  );
}
