export type CaseRarity = "Common" | "Uncommon" | "Rare" | "Epic" | "Mythic Gold";

export type CaseItemIcon =
  | "sparkles"
  | "key"
  | "cpu"
  | "shield"
  | "zap"
  | "crown"
  | "flame"
  | "layers"
  | "gem"
  | "trophy";

export interface CaseItem {
  id: string;
  name: string;
  subtitle: string;
  rarity: CaseRarity;
  /** Exact weight in basis points (case total ALWAYS equals 10_000 = 100.00%) */
  weightBps: number;
  /** Exact probability percentage (weightBps / 100) */
  dropRatePct: number;
  /** Payout value in MON */
  valueMon: number;
  /** Multiplier relative to case price */
  multiplier: number;
  icon: CaseItemIcon;
}

export interface CaseDefinition {
  id: "monad-starter" | "obsidian-gpu-vault" | "apex-whale";
  name: string;
  tagline: string;
  priceMon: number;
  badge: string;
  accentHex: string;
  items: CaseItem[];
}

export interface RarityStyle {
  label: CaseRarity;
  color: string;
  bg: string;
  border: string;
  glow: string;
  badgeBg: string;
}

/**
 * Strict Semantic Color Discipline:
 * - #12B76A is NEVER used here (reserved strictly for ZK verification badges).
 * - #F5A623 is reserved for Mythic Gold / real MON values.
 */
export const RARITY_STYLES: Record<CaseRarity, RarityStyle> = {
  Common: {
    label: "Common",
    color: "#9AA4BF",
    bg: "rgba(154, 164, 191, 0.08)",
    border: "rgba(154, 164, 191, 0.25)",
    glow: "0 0 18px rgba(154, 164, 191, 0.16)",
    badgeBg: "rgba(154, 164, 191, 0.14)",
  },
  Uncommon: {
    label: "Uncommon",
    color: "#14B8A6",
    bg: "rgba(20, 184, 166, 0.10)",
    border: "rgba(20, 184, 166, 0.35)",
    glow: "0 0 22px rgba(20, 184, 166, 0.24)",
    badgeBg: "rgba(20, 184, 166, 0.16)",
  },
  Rare: {
    label: "Rare",
    color: "#00D4FF",
    bg: "rgba(0, 212, 255, 0.11)",
    border: "rgba(0, 212, 255, 0.42)",
    glow: "0 0 24px rgba(0, 212, 255, 0.30)",
    badgeBg: "rgba(0, 212, 255, 0.16)",
  },
  Epic: {
    label: "Epic",
    color: "#8A73FF",
    bg: "rgba(110, 84, 255, 0.14)",
    border: "rgba(138, 115, 255, 0.50)",
    glow: "0 0 28px rgba(110, 84, 255, 0.38)",
    badgeBg: "rgba(110, 84, 255, 0.20)",
  },
  "Mythic Gold": {
    label: "Mythic Gold",
    color: "#F5A623",
    bg: "rgba(245, 166, 35, 0.16)",
    border: "rgba(245, 166, 35, 0.65)",
    glow: "0 0 34px rgba(245, 166, 35, 0.45)",
    badgeBg: "rgba(245, 166, 35, 0.22)",
  },
};

export const CASES_CATALOG: CaseDefinition[] = [
  {
    id: "monad-starter",
    name: "Monad Starter",
    tagline: "Low-variance entry vault with 12.5x Genesis Monad Crown top hit",
    priceMon: 10,
    badge: "12.5x TOP",
    accentHex: "#00D4FF",
    items: [
      {
        id: "ms-dust",
        name: "Gas Dust Shard",
        subtitle: "Base Mempool Fragment",
        rarity: "Common",
        weightBps: 4200,
        dropRatePct: 42.0,
        valueMon: 2.0,
        multiplier: 0.2,
        icon: "sparkles",
      },
      {
        id: "ms-key",
        name: "Testnet Validator Key",
        subtitle: "Epoch Witness Token",
        rarity: "Common",
        weightBps: 2400,
        dropRatePct: 24.0,
        valueMon: 4.5,
        multiplier: 0.45,
        icon: "key",
      },
      {
        id: "ms-core",
        name: "Parallel Exec Core",
        subtitle: "Optimistic Lane Unit",
        rarity: "Uncommon",
        weightBps: 1800,
        dropRatePct: 18.0,
        valueMon: 11.0,
        multiplier: 1.1,
        icon: "cpu",
      },
      {
        id: "ms-seal",
        name: "MonadBFT Block Seal",
        subtitle: "Single-Slot Finality Relic",
        rarity: "Rare",
        weightBps: 1000,
        dropRatePct: 10.0,
        valueMon: 20.0,
        multiplier: 2.0,
        icon: "shield",
      },
      {
        id: "ms-prover",
        name: "ZK Prover Blade",
        subtitle: "Magnetar Cycle Accelerator",
        rarity: "Epic",
        weightBps: 480,
        dropRatePct: 4.8,
        valueMon: 45.0,
        multiplier: 4.5,
        icon: "zap",
      },
      {
        id: "ms-crown",
        name: "Genesis Monad Crown",
        subtitle: "Mythic Sovereign Artifact",
        rarity: "Mythic Gold",
        weightBps: 120,
        dropRatePct: 1.2,
        valueMon: 125.0,
        multiplier: 12.5,
        icon: "crown",
      },
    ],
  },
  {
    id: "obsidian-gpu-vault",
    name: "Obsidian GPU Vault",
    tagline: "Prover-grade silicon & Magnetar compute racks up to 9.0x",
    priceMon: 50,
    badge: "9.0x TOP",
    accentHex: "#6E54FF",
    items: [
      {
        id: "gpu-pad",
        name: "Obsidian Thermal Array",
        subtitle: "Cryo Heatsink Plate",
        rarity: "Common",
        weightBps: 4000,
        dropRatePct: 40.0,
        valueMon: 10.0,
        multiplier: 0.2,
        icon: "layers",
      },
      {
        id: "gpu-nvlink",
        name: "Liquid NVLink Bridge",
        subtitle: "900GB/s Interconnect",
        rarity: "Common",
        weightBps: 2200,
        dropRatePct: 22.0,
        valueMon: 25.0,
        multiplier: 0.5,
        icon: "zap",
      },
      {
        id: "gpu-h100",
        name: "H100 Tensor Blade",
        subtitle: "Hopper Prover Node",
        rarity: "Uncommon",
        weightBps: 1900,
        dropRatePct: 19.0,
        valueMon: 55.0,
        multiplier: 1.1,
        icon: "cpu",
      },
      {
        id: "gpu-b200",
        name: "Blackwell B200 Module",
        subtitle: "Dual-Die MSM Engine",
        rarity: "Rare",
        weightBps: 1150,
        dropRatePct: 11.5,
        valueMon: 95.0,
        multiplier: 1.9,
        icon: "gem",
      },
      {
        id: "gpu-rack",
        name: "Magnetar ASIC Rack",
        subtitle: "Sub-50ms Recursion Pod",
        rarity: "Epic",
        weightBps: 600,
        dropRatePct: 6.0,
        valueMon: 175.0,
        multiplier: 3.5,
        icon: "flame",
      },
      {
        id: "gpu-cluster",
        name: "Sovereign Cluster 0x1",
        subtitle: "Mythic Datacenter Core",
        rarity: "Mythic Gold",
        weightBps: 150,
        dropRatePct: 1.5,
        valueMon: 450.0,
        multiplier: 9.0,
        icon: "trophy",
      },
    ],
  },
  {
    id: "apex-whale",
    name: "Apex 100x Whale Case",
    tagline: "High-volatility whale crate featuring the 20,000 MON 100x Relic",
    priceMon: 200,
    badge: "100x MYTHIC",
    accentHex: "#F5A623",
    items: [
      {
        id: "whale-keycard",
        name: "Obsidian Keycard",
        subtitle: "VIP Lounge Pass",
        rarity: "Common",
        weightBps: 4800,
        dropRatePct: 48.0,
        valueMon: 25.0,
        multiplier: 0.125,
        icon: "key",
      },
      {
        id: "whale-desk",
        name: "Whale Desk Allocation",
        subtitle: "OTC Priority Slip",
        rarity: "Common",
        weightBps: 2400,
        dropRatePct: 24.0,
        valueMon: 65.0,
        multiplier: 0.325,
        icon: "layers",
      },
      {
        id: "whale-node",
        name: "Monad Genesis Node",
        subtitle: "Dedicated Staking Slot",
        rarity: "Uncommon",
        weightBps: 1550,
        dropRatePct: 15.5,
        valueMon: 220.0,
        multiplier: 1.1,
        icon: "cpu",
      },
      {
        id: "whale-snark",
        name: "Hyper-Folded SNARK Core",
        subtitle: "Recursive Epoch Engine",
        rarity: "Rare",
        weightBps: 850,
        dropRatePct: 8.5,
        valueMon: 450.0,
        multiplier: 2.25,
        icon: "gem",
      },
      {
        id: "whale-crown",
        name: "Sovereign Liquidity Crown",
        subtitle: "House Vault Crest",
        rarity: "Epic",
        weightBps: 385,
        dropRatePct: 3.85,
        valueMon: 1600.0,
        multiplier: 8.0,
        icon: "flame",
      },
      {
        id: "whale-relic",
        name: "Apex 100x Monad Relic",
        subtitle: "Ultra-Rare 20,000 MON Vault",
        rarity: "Mythic Gold",
        weightBps: 15,
        dropRatePct: 0.15,
        valueMon: 20000.0,
        multiplier: 100.0,
        icon: "crown",
      },
    ],
  },
];

export function getCaseById(id: CaseDefinition["id"]): CaseDefinition {
  return CASES_CATALOG.find((c) => c.id === id) ?? CASES_CATALOG[0];
}

/**
 * Deterministic selection given integer rollBps in [0, 9999].
 * Drop rates sum strictly to 10_000 bps (100.00%).
 */
export function pickCaseItemFromRoll(
  caseDef: CaseDefinition,
  rollBps: number
): CaseItem {
  const clamped = Math.max(0, Math.min(9999, Math.floor(rollBps)));
  let acc = 0;
  for (const item of caseDef.items) {
    acc += item.weightBps;
    if (clamped < acc) {
      return item;
    }
  }
  return caseDef.items[caseDef.items.length - 1];
}

/** Exact expected return-to-player percentage (e.g. 95.6) */
export function computeCaseRtpPct(caseDef: CaseDefinition): number {
  const evMon = caseDef.items.reduce(
    (sum, item) => sum + (item.weightBps / 10000) * item.valueMon,
    0
  );
  return Number(((evMon / caseDef.priceMon) * 100).toFixed(2));
}
