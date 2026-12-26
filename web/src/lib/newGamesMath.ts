import { bytesToUniform52, hmacSha256Bytes } from "@/lib/cryptoEngine";

// ============================================================================
// 1. X-ROULETTE (Rollbit 15-Slot Tape: 0 = Gold 14x, 1..7 = Red 2x, 8..14 = Black 2x)
// ============================================================================

export type RouletteColor = "red" | "gold" | "black";

/** Authentic alternating 15-slot Rollbit X-Roulette wheel sequence */
export const ROULETTE_TAPE_ORDER: readonly number[] = [
  1, 14, 2, 13, 3, 12, 4, 0, 11, 5, 10, 6, 9, 7, 8,
];

export const ROULETTE_MULTIPLIERS: Record<RouletteColor, number> = {
  red: 2,
  gold: 14,
  black: 2,
};

/** Classic "Bait" slots directly flanking 0 (Gold 14x) on the tape */
export const ROULETTE_BAIT_SLOTS: readonly number[] = [4, 11];

export function getRouletteColor(slot: number): RouletteColor {
  if (slot === 0) return "gold";
  if (slot >= 1 && slot <= 7) return "red";
  return "black";
}

export function isRouletteBait(slot: number): boolean {
  return slot === 4 || slot === 11;
}

export interface RouletteSpinOutcome {
  slot: number;
  color: RouletteColor;
  isBait: boolean;
  /** Deterministic fractional landing offset inside the winning tile in [-0.34, +0.34] */
  subOffset: number;
}

export function evaluateRouletteFromBytes(
  bytes: Uint8Array
): RouletteSpinOutcome {
  const u = bytesToUniform52(bytes);
  const slot = Math.min(14, Math.max(0, Math.floor(u * 15)));
  const rawJitter = bytes.length > 7 ? bytes[7] / 255 : 0.5;
  const subOffset = Number(((rawJitter - 0.5) * 0.68).toFixed(4));
  return {
    slot,
    color: getRouletteColor(slot),
    isBait: isRouletteBait(slot),
    subOffset,
  };
}

export async function deriveRouletteSpin(
  serverSeed: string,
  clientSeed: string,
  nonce: number
): Promise<RouletteSpinOutcome> {
  const bytes = await hmacSha256Bytes(
    serverSeed,
    `roulette:${clientSeed}:${nonce}`
  );
  return evaluateRouletteFromBytes(bytes);
}

// ============================================================================
// 2. ZK LIMBO (99% RTP Instant Target Multiplier Chase: 1.01x .. 10,000x)
// ============================================================================

export const LIMBO_MIN_TARGET = 1.01;
export const LIMBO_MAX_TARGET = 10000;
export const LIMBO_RTP = 0.99;

/** Deterministic Limbo multiplier: 0.99 / (1 - u) floored to 2 decimals, [1.00, 10000.00] */
export function evaluateLimboMultiplier(u: number): number {
  const clampedU = Math.min(1 - 1e-12, Math.max(0, u));
  const raw = LIMBO_RTP / (1 - clampedU);
  const floored = Math.floor(raw * 100) / 100;
  return Math.max(1.0, Math.min(LIMBO_MAX_TARGET, floored));
}

/** Exact win probability (%) for a target multiplier at 99% RTP */
export function computeLimboWinChance(targetMultiplier: number): number {
  const clamped = Math.max(
    LIMBO_MIN_TARGET,
    Math.min(LIMBO_MAX_TARGET, targetMultiplier)
  );
  return Number(((LIMBO_RTP * 100) / clamped).toFixed(4));
}

/** Inverse mapping: Win Chance (%) -> Target Multiplier */
export function computeLimboTargetFromChance(winChancePct: number): number {
  const minChance = (LIMBO_RTP * 100) / LIMBO_MAX_TARGET; // 0.0099%
  const maxChance = (LIMBO_RTP * 100) / LIMBO_MIN_TARGET; // ~98.0198%
  const clamped = Math.max(minChance, Math.min(maxChance, winChancePct));
  const target = (LIMBO_RTP * 100) / clamped;
  return Math.max(
    LIMBO_MIN_TARGET,
    Math.min(LIMBO_MAX_TARGET, Number(target.toFixed(2)))
  );
}

export async function deriveLimboResult(
  serverSeed: string,
  clientSeed: string,
  nonce: number
): Promise<number> {
  const bytes = await hmacSha256Bytes(
    serverSeed,
    `limbo:${clientSeed}:${nonce}`
  );
  return evaluateLimboMultiplier(bytesToUniform52(bytes));
}

// ============================================================================
// 3. ZK KENO (40-Tile 8x5 Grid, 1..10 Picks, 10-Ball Deterministic Fisher-Yates)
// ============================================================================

export type KenoRisk = "low" | "medium" | "high";

export const KENO_TOTAL_TILES = 40;
export const KENO_DRAW_COUNT = 10;
export const KENO_MAX_PICKS = 10;

/**
 * Calibrated ~99% RTP Keno multiplier tables indexed by [risk][pickCount][hits].
 * Each array for pickCount P has length P + 1 (for 0..P hits).
 */
export const KENO_PAYOUT_TABLES: Record<KenoRisk, Record<number, number[]>> = {
  low: {
    1: [0.7, 1.85],
    2: [0, 2.0, 3.8],
    3: [0, 1.1, 1.38, 26],
    4: [0, 0, 2.2, 7.9, 80],
    5: [0, 0, 1.5, 4.2, 13, 240],
    6: [0, 0, 1.1, 2.0, 6.2, 80, 600],
    7: [0, 0, 1.1, 1.6, 3.5, 15, 180, 700],
    8: [0, 0, 1.1, 1.5, 2.0, 6.5, 39, 100, 800],
    9: [0, 0, 1.1, 1.3, 1.7, 3.5, 12, 50, 250, 1000],
    10: [0, 0, 1.1, 1.2, 1.3, 2.5, 7.5, 28, 100, 250, 1000],
  },
  medium: {
    1: [0.4, 2.75],
    2: [0, 1.8, 5.1],
    3: [0, 0, 2.8, 50],
    4: [0, 0, 1.7, 10, 85],
    5: [0, 0, 1.4, 4.0, 14, 320],
    6: [0, 0, 0, 3.0, 9.0, 135, 650],
    7: [0, 0, 0, 2.0, 7.0, 30, 240, 800],
    8: [0, 0, 0, 2.0, 4.0, 11, 64, 400, 900],
    9: [0, 0, 0, 2.0, 2.5, 6.0, 20, 100, 500, 1000],
    10: [0, 0, 0, 1.6, 2.2, 4.8, 11, 35, 100, 500, 1000],
  },
  high: {
    1: [0, 3.96],
    2: [0, 0, 17.1],
    3: [0, 0, 0, 81.5],
    4: [0, 0, 0, 10, 240],
    5: [0, 0, 0, 4.5, 40, 420],
    6: [0, 0, 0, 0, 11, 275, 710],
    7: [0, 0, 0, 0, 7.0, 72, 380, 800],
    8: [0, 0, 0, 0, 5.0, 18, 240, 600, 900],
    9: [0, 0, 0, 0, 4.0, 11, 56, 500, 800, 1000],
    10: [0, 0, 0, 0, 3.5, 8.2, 19, 80, 500, 800, 1000],
  },
};

export function getKenoPayoutRow(risk: KenoRisk, pickCount: number): number[] {
  const clamped = Math.max(1, Math.min(KENO_MAX_PICKS, pickCount));
  return KENO_PAYOUT_TABLES[risk][clamped] ?? [0];
}

export function getKenoMultiplier(
  risk: KenoRisk,
  pickCount: number,
  hits: number
): number {
  const row = getKenoPayoutRow(risk, pickCount);
  if (hits < 0 || hits >= row.length) return 0;
  return row[hits];
}

function nCr(n: number, r: number): number {
  if (r < 0 || r > n) return 0;
  const k = Math.min(r, n - r);
  let res = 1;
  for (let i = 1; i <= k; i++) {
    res = (res * (n - k + i)) / i;
  }
  return res;
}

/** Exact hypergeometric probability (%) of getting `hits` matches out of `pickCount` picks */
export function computeKenoHitProbabilityPct(
  pickCount: number,
  hits: number
): number {
  if (pickCount < 1 || hits < 0 || hits > pickCount || hits > KENO_DRAW_COUNT) {
    return 0;
  }
  const totalWays = nCr(KENO_TOTAL_TILES, KENO_DRAW_COUNT);
  const favWays =
    nCr(pickCount, hits) *
    nCr(KENO_TOTAL_TILES - pickCount, KENO_DRAW_COUNT - hits);
  return Number(((favWays / totalWays) * 100).toFixed(4));
}

/**
 * Deterministic Fisher-Yates draw of 10 unique balls in [1..40] from HMAC-SHA256.
 * Returned in exact sequential draw order for staggered reveal animations.
 */
export async function deriveKenoDraw(
  serverSeed: string,
  clientSeed: string,
  nonce: number
): Promise<number[]> {
  const pool = Array.from({ length: KENO_TOTAL_TILES }, (_, i) => i + 1);
  const drawn: number[] = [];

  for (let step = 0; step < KENO_DRAW_COUNT; step++) {
    const h = await hmacSha256Bytes(
      serverSeed,
      `keno:${clientSeed}:${nonce}:${step}`
    );
    const remaining = pool.length - step;
    const pickOffset = Math.min(
      remaining - 1,
      Math.floor(bytesToUniform52(h) * remaining)
    );
    const swapIdx = step + pickOffset;
    const tmp = pool[step];
    pool[step] = pool[swapIdx];
    pool[swapIdx] = tmp;
    drawn.push(pool[step]);
  }

  return drawn;
}
