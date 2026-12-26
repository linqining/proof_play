import { describe, expect, it } from "vitest";
import {
  bytesToUniform52,
  computeDiceMultiplier,
  computeFuturesBustPrice,
  computeFuturesPnl,
  computeKellyMaxPayout,
  computeMinesMultiplier,
  evaluateCrashPoint,
  evaluateDiceRoll,
  generateMinesBoard,
  hmacSha256Bytes,
  sha256Hex,
} from "./cryptoEngine";

describe("ProofPlay deterministic cryptographic game engine", () => {
  it("computes deterministic SHA-256 and HMAC-SHA256 game outcomes", async () => {
    const seed = "0x9f8e7d6c5b4a39281726354453627180";
    const commit = await sha256Hex(seed);
    expect(commit).toMatch(/^0x[0-9a-f]{64}$/);

    const h1 = await hmacSha256Bytes(seed, "dice:monad:1");
    const h2 = await hmacSha256Bytes(seed, "dice:monad:1");
    expect(bytesToUniform52(h1)).toBe(bytesToUniform52(h2));

    const roll = evaluateDiceRoll(bytesToUniform52(h1));
    expect(roll).toBeGreaterThanOrEqual(0);
    expect(roll).toBeLessThan(100);
    expect(computeDiceMultiplier(50, "over")).toBeCloseTo(1.98, 4);
  });

  it("generates exact mine counts and combinatoric 99% RTP multipliers", async () => {
    const mines = await generateMinesBoard("seed-1", "client-1", 7, 5);
    expect(mines).toHaveLength(5);
    expect(new Set(mines).size).toBe(5);
    expect(computeMinesMultiplier(5, 1)).toBeCloseTo(1.2375, 4);
    expect(computeMinesMultiplier(5, 3)).toBeGreaterThan(
      computeMinesMultiplier(5, 2)
    );
  });

  it("enforces Kelly single-bet max payout cap and 1000x Futures bust math", () => {
    expect(computeKellyMaxPayout(200_000)).toBe(3000);
    expect(evaluateCrashPoint(0.5)).toBeCloseTo(1.98, 2);

    const bustLong = computeFuturesBustPrice(100, 1000, "long");
    expect(bustLong).toBeCloseTo(99.91, 2);

    const bustedPnl = computeFuturesPnl({
      collateralMon: 50,
      entryPrice: 100,
      markPrice: 99.85,
      leverage: 1000,
      side: "long",
      feeMode: "pnl-cut",
    });
    expect(bustedPnl.busted).toBe(true);
    expect(bustedPnl.netPnlMon).toBe(-50);

    const winPnl = computeFuturesPnl({
      collateralMon: 50,
      entryPrice: 100,
      markPrice: 101,
      leverage: 100,
      side: "long",
      feeMode: "pnl-cut",
    });
    expect(winPnl.busted).toBe(false);
    expect(winPnl.grossPnlMon).toBeCloseTo(50, 2);
    expect(winPnl.netPnlMon).toBeCloseTo(44, 2); // 12% PnL cut in 0% entry-fee mode
  });
});
