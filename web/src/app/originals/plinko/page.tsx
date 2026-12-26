"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Layers, ShieldCheck, Sparkles, Zap } from "lucide-react";
import { usePlatform } from "@/context/PlatformContext";
import {
  hmacSha256Bytes,
  PLINKO_MULTIPLIERS,
  ProofReceipt,
} from "@/lib/cryptoEngine";
import { playSfx } from "@/lib/soundFx";

interface PlinkoBall {
  id: number;
  bits: number[];
  rows: 8 | 12 | 16;
  risk: "low" | "medium" | "high";
  targetBucket: number;
  multiplier: number;
  bet: number;
  usedNonce: number;
  startTime: number;
  segMs: number;
  lastSoundRow: number;
  color: string;
  trail: Array<{ x: number; y: number }>;
  settled: boolean;
}

interface PinRipple {
  x: number;
  y: number;
  createdAt: number;
  color: string;
}

interface FloatingPop {
  id: number;
  bucketIdx: number;
  label: string;
  payoutMon: number;
  high: boolean;
}

const LOGICAL_W = 600;
const LOGICAL_H = 380;

function getPinPos(rows: number, r: number, pIdx: number): { x: number; y: number } {
  const pinsInRow = r + 3;
  const spacing = 468 / (rows + 2);
  const topY = 34;
  const bottomY = 342;
  const rowY = topY + (r * (bottomY - topY)) / rows;
  const rowWidth = (pinsInRow - 1) * spacing;
  const startX = LOGICAL_W / 2 - rowWidth / 2;
  return { x: startX + pIdx * spacing, y: rowY };
}

function getBucketX(rows: number, bucketIdx: number): number {
  const spacing = 468 / (rows + 2);
  const pinsInVirtualRow = rows + 3;
  const rowWidth = (pinsInVirtualRow - 1) * spacing;
  const startX = LOGICAL_W / 2 - rowWidth / 2;
  return startX + (bucketIdx + 1) * spacing;
}

export default function PlinkoGamePage() {
  const {
    balanceMon,
    activeServerSeed,
    clientSeed,
    consumeNonce,
    recordGameSettlement,
    inspectReceipt,
  } = usePlatform();

  const [wager, setWager] = useState<string>("10");
  const [risk, setRisk] = useState<"low" | "medium" | "high">("high");
  const [rows, setRows] = useState<8 | 12 | 16>(12);
  const [activeBallsCount, setActiveBallsCount] = useState<number>(0);
  const [bucketBounces, setBucketBounces] = useState<Record<number, number>>({});
  const [recentHits, setRecentHits] = useState<
    Array<{ id: number; mult: number; payout: number }>
  >([]);
  const [floatingPops, setFloatingPops] = useState<FloatingPop[]>([]);
  const [lastReceipt, setLastReceipt] = useState<ProofReceipt | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ballsRef = useRef<PlinkoBall[]>([]);
  const ripplesRef = useRef<PinRipple[]>([]);
  const ballIdRef = useRef<number>(1);
  const pendingWagerRef = useRef<number>(0);
  const lastBallSfxRef = useRef<number>(0);
  const rowsRef = useRef<8 | 12 | 16>(rows);
  rowsRef.current = rows;

  const buckets = PLINKO_MULTIPLIERS[risk][rows];

  const settleLandedBall = useCallback(
    async (ball: PlinkoBall) => {
      pendingWagerRef.current = Math.max(0, pendingWagerRef.current - ball.bet);
      const payout = Number((ball.bet * ball.multiplier).toFixed(4));

      setBucketBounces((prev) => ({ ...prev, [ball.targetBucket]: Date.now() }));
      setRecentHits((prev) => [
        { id: ball.id, mult: ball.multiplier, payout },
        ...prev.slice(0, 7),
      ]);

      const popId = ball.id;
      setFloatingPops((prev) => [
        ...prev.slice(-5),
        {
          id: popId,
          bucketIdx: ball.targetBucket,
          label: `${ball.multiplier}x`,
          payoutMon: payout,
          high: ball.multiplier >= 5,
        },
      ]);
      setTimeout(() => {
        setFloatingPops((prev) => prev.filter((p) => p.id !== popId));
      }, 1250);

      if (ball.multiplier >= 10) {
        playSfx("bigwin");
      } else if (ball.multiplier >= 1.5) {
        playSfx("win", Math.min(1.4, 0.95 + ball.multiplier * 0.03));
      } else {
        playSfx("click", 0.85);
      }

      const receipt = await recordGameSettlement({
        domain: "originals",
        gameKey: "plinko",
        gameName: `Plinko (${ball.rows}R · ${ball.risk.toUpperCase()})`,
        wagerMon: ball.bet,
        payoutMon: payout,
        multiplier: ball.multiplier,
        usedNonce: ball.usedNonce,
        summaryDetail: `${ball.rows}-row ${ball.risk} risk drop landed in bucket #${ball.targetBucket + 1} (${ball.multiplier}x)`,
      });
      setLastReceipt(receipt);
    },
    [recordGameSettlement],
  );

  // 60fps HTML5 Canvas Render Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    const render = (now: number) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = LOGICAL_W * dpr;
      const targetH = LOGICAL_H * dpr;
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, LOGICAL_W, LOGICAL_H);

      // Subtle radial glow behind pyramid
      const bgGrad = ctx.createRadialGradient(
        LOGICAL_W / 2,
        150,
        20,
        LOGICAL_W / 2,
        190,
        290,
      );
      bgGrad.addColorStop(0, "rgba(110, 84, 255, 0.14)");
      bgGrad.addColorStop(0.55, "rgba(0, 212, 255, 0.04)");
      bgGrad.addColorStop(1, "rgba(18, 22, 34, 0)");
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

      const currentRows = rowsRef.current;

      // Draw expanding pin hit ripples
      const aliveRipples: PinRipple[] = [];
      for (const rip of ripplesRef.current) {
        const age = now - rip.createdAt;
        if (age < 460) {
          aliveRipples.push(rip);
          const t = age / 460;
          const radius = 5 + t * 18;
          ctx.beginPath();
          ctx.arc(rip.x, rip.y, radius, 0, Math.PI * 2);
          ctx.strokeStyle = rip.color;
          ctx.globalAlpha = (1 - t) * 0.72;
          ctx.lineWidth = 2 * (1 - t) + 0.6;
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
      }
      ripplesRef.current = aliveRipples;

      // Draw pins
      const pinRadius = currentRows === 16 ? 3.2 : currentRows === 12 ? 3.8 : 4.5;
      for (let r = 0; r < currentRows; r++) {
        const pinsInRow = r + 3;
        for (let p = 0; p < pinsInRow; p++) {
          const { x, y } = getPinPos(currentRows, r, p);
          ctx.beginPath();
          ctx.arc(x, y, pinRadius, 0, Math.PI * 2);
          ctx.fillStyle = "rgba(225, 232, 255, 0.42)";
          ctx.fill();

          ctx.beginPath();
          ctx.arc(x - pinRadius * 0.25, y - pinRadius * 0.25, pinRadius * 0.36, 0, Math.PI * 2);
          ctx.fillStyle = "rgba(255, 255, 255, 0.75)";
          ctx.fill();
        }
      }

      // Update and render all active balls
      const remainingBalls: PlinkoBall[] = [];
      const landedBalls: PlinkoBall[] = [];

      for (const ball of ballsRef.current) {
        const elapsed = now - ball.startTime;
        if (elapsed < 0) {
          remainingBalls.push(ball);
          continue;
        }

        const totalSegments = ball.rows + 1; // 0..rows-1 pin-to-pin, final segment into bucket
        const segFloat = elapsed / ball.segMs;
        const segIdx = Math.floor(segFloat);
        const u = Math.min(1, segFloat - segIdx);

        if (segIdx >= totalSegments) {
          if (!ball.settled) {
            ball.settled = true;
            landedBalls.push(ball);
          }
          continue;
        }

        // Compute deterministic waypoint start & end
        let rightBefore = 0;
        for (let i = 0; i < Math.min(segIdx, ball.rows); i++) {
          rightBefore += ball.bits[i];
        }

        let x0: number;
        let y0: number;
        let x1: number;
        let y1: number;

        if (segIdx === 0) {
          const firstPin = getPinPos(ball.rows, 0, 1);
          x0 = firstPin.x;
          y0 = 6;
          x1 = firstPin.x;
          y1 = firstPin.y - 6;
        } else if (segIdx <= ball.rows) {
          const prevRow = segIdx - 1;
          const prevRight = rightBefore - ball.bits[prevRow];
          const fromPin = getPinPos(ball.rows, prevRow, 1 + prevRight);
          x0 = fromPin.x;
          y0 = fromPin.y - 5;

          if (segIdx < ball.rows) {
            const toPin = getPinPos(ball.rows, segIdx, 1 + rightBefore);
            x1 = toPin.x;
            y1 = toPin.y - 5;
          } else {
            x1 = getBucketX(ball.rows, ball.targetBucket);
            y1 = LOGICAL_H - 12;
          }
        } else {
          x0 = getBucketX(ball.rows, ball.targetBucket);
          y0 = LOGICAL_H - 18;
          x1 = x0;
          y1 = LOGICAL_H - 8;
        }

        // Emit pin impact ripple + sound when entering a new row bounce
        if (segIdx >= 1 && segIdx <= ball.rows && ball.lastSoundRow < segIdx) {
          ball.lastSoundRow = segIdx;
          const hitRow = segIdx - 1;
          let rCount = 0;
          for (let i = 0; i < hitRow; i++) rCount += ball.bits[i];
          const pin = getPinPos(ball.rows, hitRow, 1 + rCount);
          ripplesRef.current.push({
            x: pin.x,
            y: pin.y,
            createdAt: now,
            color: ball.color,
          });
          if (now - lastBallSfxRef.current > 36) {
            lastBallSfxRef.current = now;
            playSfx("ball", 0.85 + (hitRow / ball.rows) * 0.55);
          }
        }

        const easeX = segIdx === 0 ? u : Math.sin((u * Math.PI) / 2);
        const arcH = segIdx === 0 ? 0 : ball.rows === 16 ? 7 : 10;
        const bx = x0 + (x1 - x0) * easeX;
        const by = y0 + (y1 - y0) * u - Math.sin(u * Math.PI) * arcH;

        ball.trail.push({ x: bx, y: by });
        if (ball.trail.length > 10) ball.trail.shift();

        // Draw luminous motion trail
        for (let tIdx = 0; tIdx < ball.trail.length; tIdx++) {
          const pt = ball.trail[tIdx];
          const ratio = (tIdx + 1) / ball.trail.length;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, (ball.rows === 16 ? 4.4 : 5.6) * ratio, 0, Math.PI * 2);
          ctx.fillStyle = ball.color;
          ctx.globalAlpha = ratio * 0.34;
          ctx.fill();
        }
        ctx.globalAlpha = 1;

        // Draw glowing ball
        const ballR = ball.rows === 16 ? 5.2 : 6.4;
        ctx.save();
        ctx.shadowColor = ball.color;
        ctx.shadowBlur = 14;
        ctx.beginPath();
        ctx.arc(bx, by, ballR, 0, Math.PI * 2);
        ctx.fillStyle = ball.color;
        ctx.fill();
        ctx.restore();

        // Specular highlight
        ctx.beginPath();
        ctx.arc(bx - ballR * 0.28, by - ballR * 0.28, ballR * 0.35, 0, Math.PI * 2);
        ctx.fillStyle = "#FFFFFF";
        ctx.fill();

        remainingBalls.push(ball);
      }

      ballsRef.current = remainingBalls;
      if (landedBalls.length > 0) {
        setActiveBallsCount(remainingBalls.length);
        for (const lb of landedBalls) {
          void settleLandedBall(lb);
        }
      }

      ctx.restore();
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [settleLandedBall]);

  const spawnBalls = async (count: number) => {
    const bet = Number(wager);
    if (!Number.isFinite(bet) || bet <= 0) return;
    const avail = balanceMon - pendingWagerRef.current;
    const maxAffordable = Math.floor(avail / bet);
    const actualCount = Math.min(count, maxAffordable);
    if (actualCount <= 0) return;

    playSfx("click", count > 1 ? 1.25 : 1.0);
    const baseNow = performance.now();
    const segMs = rows === 8 ? 112 : rows === 12 ? 90 : 74;
    const currentBuckets = PLINKO_MULTIPLIERS[risk][rows];

    for (let i = 0; i < actualCount; i++) {
      pendingWagerRef.current += bet;
      const n = consumeNonce();
      const hmac = await hmacSha256Bytes(
        activeServerSeed,
        `plinko:${clientSeed}:${n}:${rows}:${risk}`,
      );
      const bits: number[] = [];
      let rightMoves = 0;
      for (let r = 0; r < rows; r++) {
        const bit = (hmac[r] & 1) === 1 ? 1 : 0;
        bits.push(bit);
        rightMoves += bit;
      }
      const mult = currentBuckets[rightMoves];
      const ballColor =
        mult >= 10 ? "#FF4D6D" : mult >= 2 ? "#00D4FF" : "#9F8BFF";

      ballsRef.current.push({
        id: ballIdRef.current++,
        bits,
        rows,
        risk,
        targetBucket: rightMoves,
        multiplier: mult,
        bet,
        usedNonce: n,
        startTime: baseNow + i * 115,
        segMs,
        lastSoundRow: -1,
        color: ballColor,
        trail: [],
        settled: false,
      });
    }
    setActiveBallsCount(ballsRef.current.length);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <Layers className="w-5 h-5 text-[#FF4D6D]" />
          <h1 className="font-display font-extrabold text-xl text-white">
            ZK Plinko Pyramid
          </h1>
          <span className="px-2 py-0.5 rounded bg-[#12B76A]/15 border border-[#12B76A]/35 text-[#12B76A] text-[10px] font-bold">
            Up to 1,000x · Deterministic Bit Path
          </span>
        </div>

        {/* Recent Multiplier Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {recentHits.map((h) => (
            <span
              key={h.id}
              className={`px-2 py-0.5 rounded-lg font-mono-num text-xs font-bold border animate-pp-deal-in ${
                h.mult >= 10
                  ? "bg-[#FF4D6D]/20 text-[#FF4D6D] border-[#FF4D6D]/40"
                  : h.mult >= 1.5
                    ? "bg-[#00D4FF]/15 text-[#00D4FF] border-[#00D4FF]/35"
                    : "bg-[#161B2A] text-[#9AA4BF] border-white/[0.07]"
              }`}
            >
              {h.mult}x
            </span>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 rounded-2xl bg-[#161B2A] border border-white/[0.08] p-4 space-y-4">
          <div>
            <div className="flex justify-between text-xs text-[#9AA4BF] mb-1.5">
              <span>Wager per Ball (MON)</span>
              <span className="font-mono-num text-[#F5A623]">
                {balanceMon.toFixed(2)} MON
              </span>
            </div>
            <div className="flex items-center gap-1.5 bg-[#0B0D14] border border-white/10 rounded-xl px-3 py-2">
              <input
                type="number"
                min="0.5"
                step="1"
                value={wager}
                onChange={(e) => setWager(e.target.value)}
                className="w-full bg-transparent font-mono-num font-bold text-sm text-white focus:outline-none"
              />
              <button
                type="button"
                onClick={() =>
                  setWager(String(Math.max(0.5, Number(wager) / 2).toFixed(1)))
                }
                className="px-2 py-1 rounded bg-[#1C2336] text-[11px] font-bold text-[#9AA4BF] hover:text-white cursor-pointer"
              >
                1/2
              </button>
              <button
                type="button"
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
              Risk Profile
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {(["low", "medium", "high"] as const).map((rk) => (
                <button
                  key={rk}
                  type="button"
                  disabled={activeBallsCount > 0}
                  onClick={() => {
                    playSfx("click");
                    setRisk(rk);
                  }}
                  className={`py-2 rounded-xl text-xs font-bold uppercase cursor-pointer disabled:opacity-50 transition-colors ${
                    risk === rk
                      ? "bg-[#6E54FF] text-white"
                      : "bg-[#0B0D14] text-[#9AA4BF] hover:text-white"
                  }`}
                >
                  {rk}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs text-[#9AA4BF] mb-1.5">Rows</label>
            <div className="grid grid-cols-3 gap-1.5">
              {([8, 12, 16] as const).map((rw) => (
                <button
                  key={rw}
                  type="button"
                  disabled={activeBallsCount > 0}
                  onClick={() => {
                    playSfx("click");
                    setRows(rw);
                  }}
                  className={`py-2 rounded-xl font-mono-num text-xs font-bold cursor-pointer disabled:opacity-50 transition-colors ${
                    rows === rw
                      ? "bg-[#1C2336] text-white border border-[#8A73FF]"
                      : "bg-[#0B0D14] text-[#9AA4BF] hover:text-white"
                  }`}
                >
                  {rw} Rows
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2">
            <button
              type="button"
              onClick={() => spawnBalls(1)}
              className="w-full py-3.5 rounded-xl bg-[#6E54FF] hover:bg-[#826BFF] active:scale-[0.99] text-white font-display font-extrabold text-base shadow-[0_0_24px_rgba(110,84,255,0.4)] flex items-center justify-center gap-2 transition-all cursor-pointer"
            >
              <Zap className="w-4 h-4" />
              <span>Drop ZK Ball</span>
            </button>

            <button
              type="button"
              onClick={() => spawnBalls(5)}
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-[#6E54FF]/25 to-[#00D4FF]/25 hover:from-[#6E54FF]/40 hover:to-[#00D4FF]/40 border border-[#00D4FF]/35 text-white font-display font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#00D4FF]" />
              <span>
                5-Ball Burst ({(Number(wager || 0) * 5).toFixed(1)} MON)
              </span>
            </button>
          </div>

          <div className="p-3 rounded-xl bg-[#0B0D14] border border-white/[0.06] flex items-center justify-between text-[11px] text-[#9AA4BF]">
            <span>Active Balls in Flight</span>
            <span className="font-mono-num font-bold text-[#00D4FF]">
              {activeBallsCount}
            </span>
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

        {/* Right 60fps HTML5 Canvas Pin Pyramid Stage */}
        <div className="lg:col-span-8 rounded-2xl bg-[#121622] border border-white/[0.08] p-4 sm:p-5 flex flex-col items-center justify-between space-y-3 relative overflow-hidden">
          <div className="w-full flex items-center justify-between text-[11px] font-mono-num text-[#636D8A]">
            <span>60FPS DETERMINISTIC BIT-PATH ENGINE</span>
            <span className="text-[#12B76A]">HMAC-SHA256 L/R BITS ✓</span>
          </div>

          <div className="relative w-full max-w-[600px]">
            <canvas
              ref={canvasRef}
              className="w-full h-auto aspect-[600/380] block"
            />

            {/* Floating Payout Badges above Buckets */}
            <div className="pointer-events-none absolute inset-x-0 bottom-1 h-12">
              {floatingPops.map((pop) => {
                const leftPct = ((pop.bucketIdx + 0.5) / buckets.length) * 100;
                return (
                  <div
                    key={pop.id}
                    style={{ left: `${leftPct}%` }}
                    className="absolute bottom-0 -translate-x-1/2 animate-pp-float-up whitespace-nowrap"
                  >
                    <span
                      className={`px-2 py-0.5 rounded-full font-mono-num text-[11px] font-extrabold shadow-lg border ${
                        pop.high
                          ? "bg-[#F5A623] text-[#0B0D14] border-white/40"
                          : "bg-[#1C2336]/95 text-[#00D4FF] border-[#00D4FF]/40"
                      }`}
                    >
                      {pop.label} · +{pop.payoutMon.toFixed(1)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Spring-Bouncing Multiplier Buckets */}
          <div
            className="grid gap-1 w-full max-w-[540px]"
            style={{
              gridTemplateColumns: `repeat(${buckets.length}, minmax(0, 1fr))`,
            }}
          >
            {buckets.map((m, idx) => {
              const bounceTs = bucketBounces[idx] ?? 0;
              const isHot = Date.now() - bounceTs < 340;
              return (
                <div
                  key={`${idx}-${bounceTs}`}
                  className={`py-1.5 rounded-lg text-center font-mono-num text-[10px] sm:text-[11px] font-bold transition-transform duration-150 ${
                    isHot
                      ? "bg-[#F5A623] text-[#0B0D14] translate-y-1 scale-110 shadow-[0_0_18px_rgba(245,166,35,0.75)]"
                      : m >= 10
                        ? "bg-[#FF4D6D]/25 text-[#FF4D6D] border border-[#FF4D6D]/35"
                        : m >= 1.5
                          ? "bg-[#6E54FF]/25 text-[#9F8BFF] border border-[#6E54FF]/35"
                          : "bg-[#1A2032] text-[#9AA4BF]"
                  }`}
                >
                  {m}x
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
