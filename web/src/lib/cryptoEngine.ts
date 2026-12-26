export type GameDomain = "originals" | "cards" | "futures" | "vault";

export type ProofSystemSource = "magnetar-zkvm" | "poker-mental-protocol";

export interface ProofReceipt {
  id: string;
  domain: GameDomain;
  gameKey: string;
  gameName: string;
  player: string;
  wagerMon: number;
  multiplier: number;
  payoutMon: number;
  profitMon: number;
  timestamp: number;
  proofSource: ProofSystemSource;
  romDigest: string;
  initialRamDigest: string;
  committedServerSeedHash: string;
  clientSeed: string;
  nonce: number;
  publicOutputsDigest: string;
  proveTimeMs: number;
  cycles: number;
  proofSizeBytes: number;
  wasmVerified?: boolean;
  wasmVerifyMs?: number;
  wasmCommittedDigest?: string;
  monadEpochHeight?: number;
  monadTxHash?: string;
  bundleEndpoint?: string;
  summaryDetail: string;
}

export interface EpochCheckpoint {
  epochHeight: number;
  foldedProofs: number;
  prevStateRoot: string;
  postStateRoot: string;
  houseVaultRoot: string;
  withdrawalRoot: string;
  deferredRoundAcc?: string;
  onchainVerified?: boolean;
  recursionTimeMs: number;
  monadTxHash: string;
  monadBlock: number;
  timestamp: number;
}

export interface WithdrawalProofItem {
  requestId: string;
  recipient: string;
  amountMon: number;
  amountWei: number;
  checkpointHeight: number;
  leafIndex: number;
  withdrawalRoot: string;
  merkleProof: string[];
}

/** Kelly risk cap: max single net payout <= 1.5% of House Vault available TVL */
export const KELLY_MAX_PAYOUT_RATIO = 0.015;

export function computeKellyMaxPayout(vaultTvlMon: number): number {
  return Math.max(10, Number((vaultTvlMon * KELLY_MAX_PAYOUT_RATIO).toFixed(2)));
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = "0x";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const data =
    typeof input === "string" ? new TextEncoder().encode(input) : input;
  const buf = new Uint8Array(data).buffer;
  const digest = await globalThis.crypto.subtle.digest("SHA-256", buf);
  return bytesToHex(new Uint8Array(digest));
}

export async function hmacSha256Bytes(
  keyText: string,
  message: string
): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    enc.encode(keyText),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await globalThis.crypto.subtle.sign(
    "HMAC",
    key,
    enc.encode(message)
  );
  return new Uint8Array(sig);
}

/** Extract uniform float in [0, 1) using top 52 bits of HMAC-SHA256 */
export function bytesToUniform52(bytes: Uint8Array): number {
  let acc = 0n;
  for (let i = 0; i < 7; i++) {
    acc = (acc << 8n) | BigInt(bytes[i]);
  }
  const top52 = acc >> 4n;
  return Number(top52) / 4503599627370496; // 2^52
}

/** Deterministic Dice roll in [0.00, 99.99] with 1% house edge (99% RTP) */
export function evaluateDiceRoll(u: number): number {
  return Math.floor(u * 10000) / 100;
}

export function computeDiceMultiplier(
  target: number,
  condition: "over" | "under"
): number {
  const winChance = condition === "under" ? target : 100 - target;
  if (winChance <= 0.5 || winChance >= 98.5) return 1.0;
  return Number((99 / winChance).toFixed(4));
}

/** Deterministic Crash multiplier from 52-bit entropy (1% house edge, 1.00x floor) */
export function evaluateCrashPoint(u: number): number {
  if (u < 0.01) return 1.0;
  const raw = 0.99 / (1 - u);
  return Math.max(1.0, Math.min(10000, Math.floor(raw * 100) / 100));
}

/** Deterministic Fisher-Yates mine placement on a 25-tile (5x5) board */
export async function generateMinesBoard(
  seedKey: string,
  clientSeed: string,
  nonce: number,
  mineCount: number
): Promise<number[]> {
  const indices = Array.from({ length: 25 }, (_, i) => i);
  for (let i = 24; i > 0; i--) {
    const h = await hmacSha256Bytes(seedKey, `${clientSeed}:${nonce}:${i}`);
    const j = ((h[0] << 8) | h[1]) % (i + 1);
    const tmp = indices[i];
    indices[i] = indices[j];
    indices[j] = tmp;
  }
  return indices.slice(0, mineCount).sort((a, b) => a - b);
}

/** Exact combinatorics multiplier for Mines after revealing `safeHits` tiles (99% RTP) */
export function computeMinesMultiplier(
  mineCount: number,
  safeHits: number
): number {
  if (safeHits <= 0) return 1.0;
  let prob = 1.0;
  for (let i = 0; i < safeHits; i++) {
    prob *= (25 - mineCount - i) / (25 - i);
  }
  return Number((0.99 / prob).toFixed(4));
}

/** Plinko payout tables (8, 12, 16 rows; low, medium, high risk) */
export const PLINKO_MULTIPLIERS: Record<
  "low" | "medium" | "high",
  Record<8 | 12 | 16, number[]>
> = {
  low: {
    8: [5.6, 2.1, 1.1, 1.0, 0.5, 1.0, 1.1, 2.1, 5.6],
    12: [8.9, 3.0, 1.4, 1.1, 1.0, 0.5, 0.5, 0.5, 1.0, 1.1, 1.4, 3.0, 8.9],
    16: [
      16, 9, 2, 1.4, 1.4, 1.2, 1.1, 1, 0.5, 1, 1.1, 1.2, 1.4, 1.4, 2, 9, 16,
    ],
  },
  medium: {
    8: [13, 3, 1.3, 0.7, 0.4, 0.7, 1.3, 3, 13],
    12: [33, 11, 4, 2, 1.1, 0.6, 0.3, 0.6, 1.1, 2, 4, 11, 33],
    16: [
      110, 41, 10, 5, 3, 1.5, 1, 0.5, 0.3, 0.5, 1, 1.5, 3, 5, 10, 41, 110,
    ],
  },
  high: {
    8: [29, 4, 1.5, 0.3, 0.2, 0.3, 1.5, 4, 29],
    12: [170, 24, 8.1, 2, 0.7, 0.2, 0.2, 0.2, 0.7, 2, 8.1, 24, 170],
    16: [
      1000, 130, 26, 9, 4, 2, 0.2, 0.2, 0.2, 0.2, 0.2, 2, 4, 9, 26, 130, 1000,
    ],
  },
};

/** 1000x Crypto Futures deterministic Bust Price & PnL formulas (matching guest-futures) */
export function computeFuturesBustPrice(
  entryPrice: number,
  leverage: number,
  side: "long" | "short"
): number {
  // Maintenance buffer = 0.05 (5% margin buffer inside collateral)
  const factor = 0.95 / Math.max(1, Math.min(1000, leverage));
  const raw =
    side === "long" ? entryPrice * (1 - factor) : entryPrice * (1 + factor);
  return Number(raw.toFixed(entryPrice < 20 ? 5 : 2));
}

export function computeFuturesPnl(params: {
  collateralMon: number;
  entryPrice: number;
  markPrice: number;
  leverage: number;
  side: "long" | "short";
  feeMode: "flat" | "pnl-cut";
}): {
  grossPnlMon: number;
  feeMon: number;
  netPnlMon: number;
  roiPct: number;
  busted: boolean;
} {
  const { collateralMon, entryPrice, markPrice, leverage, side, feeMode } =
    params;
  const bustPrice = computeFuturesBustPrice(entryPrice, leverage, side);
  const busted =
    side === "long" ? markPrice <= bustPrice : markPrice >= bustPrice;

  if (busted) {
    return {
      grossPnlMon: -collateralMon,
      feeMon: 0,
      netPnlMon: -collateralMon,
      roiPct: -100,
      busted: true,
    };
  }

  const notional = collateralMon * leverage;
  const priceDeltaRatio =
    side === "long"
      ? (markPrice - entryPrice) / entryPrice
      : (entryPrice - markPrice) / entryPrice;
  const grossPnlMon = notional * priceDeltaRatio;

  let feeMon = 0;
  if (feeMode === "flat") {
    // 0.04% notional round-trip flat fee
    feeMon = notional * 0.0004;
  } else {
    // Rollbit-style 0% entry/exit fee; 12% cut ONLY on positive profit
    feeMon = grossPnlMon > 0 ? grossPnlMon * 0.12 : 0;
  }

  const netPnlMon = Math.max(-collateralMon, grossPnlMon - feeMon);
  const roiPct = (netPnlMon / collateralMon) * 100;
  return {
    grossPnlMon: Number(grossPnlMon.toFixed(4)),
    feeMon: Number(feeMon.toFixed(4)),
    netPnlMon: Number(netPnlMon.toFixed(4)),
    roiPct: Number(roiPct.toFixed(2)),
    busted: false,
  };
}
