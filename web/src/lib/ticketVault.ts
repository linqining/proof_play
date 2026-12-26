"use client";

/**
 * Browser Local Evidence Vault (`localStorage`-backed) for Layer-1/Layer-2 Anti-Abort tickets.
 * Persists EIP-712 `SignedRoundTicket`, `Gls254Curve` handshake proofs, Server-First DLEQ
 * reveal tokens `T_{S,idx}` / `T_{P,idx}`, and on-chain Monad challenge lifecycle status.
 */

export interface VaultedRoundTicket {
  roundId: string;
  player: string;
  kind: number; // 0 = SingleShotBlindTicket, 1 = MentalMinesTwoParty
  gameCode: number;
  wagerWei: string;
  maxPayoutWei: string;
  commitS: string;
  commitC: string;
  targetBlock: number;
  nonce: number;
  expiryBlock: number;
  operatorSignature: string;
  ticketHash: string;
}

export interface VaultedDleqStep {
  stepIndex: number;
  tileIdx: number;
  cardId: number | null;
  isMine: boolean;
  signedClickDigest: string;
  serverToken: string;
  playerToken: string | null;
  dleqVerifyMs: number;
  dleqValid: boolean;
}

export interface VaultedMinesEvidence {
  roundId: string;
  mode: string;
  mineCount: number;
  wagerMon: number;
  createdAt: number;
  ticket: VaultedRoundTicket;
  pkAggHex: string;
  pkSHex: string;
  pkPHex: string;
  deckRootHex: string;
  steps: VaultedDleqStep[];
  challengeStatus: "none" | "open" | "resolved" | "slashed";
  challengeOpenTx?: string;
  challengeDeadlineBlock?: number;
  challengeResolveTx?: string;
  challengeSlashTx?: string;
}

const STORAGE_KEY = "proofplay_ticket_vault_v2";

export function loadVaultedRounds(): VaultedMinesEvidence[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function upsertVaultedRound(entry: VaultedMinesEvidence): void {
  if (typeof window === "undefined") return;
  const list = loadVaultedRounds().filter((r) => r.roundId !== entry.roundId);
  list.unshift(entry);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, 20)));
  } catch {
    // ignore storage quota errors in private browsing
  }
}

export function appendVaultedStep(roundId: string, step: VaultedDleqStep): void {
  const list = loadVaultedRounds();
  const target = list.find((r) => r.roundId === roundId);
  if (!target) return;
  target.steps = [...target.steps.filter((s) => s.tileIdx !== step.tileIdx), step];
  upsertVaultedRound(target);
}

export function updateVaultedChallengeStatus(
  roundId: string,
  patch: Partial<
    Pick<
      VaultedMinesEvidence,
      | "challengeStatus"
      | "challengeOpenTx"
      | "challengeDeadlineBlock"
      | "challengeResolveTx"
      | "challengeSlashTx"
    >
  >,
): void {
  const list = loadVaultedRounds();
  const target = list.find((r) => r.roundId === roundId);
  if (!target) return;
  upsertVaultedRound({ ...target, ...patch });
}
