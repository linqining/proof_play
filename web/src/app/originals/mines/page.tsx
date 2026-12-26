"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Bomb,
  Gem,
  Gavel,
  KeyRound,
  Loader2,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";
import { usePlatform } from "@/context/PlatformContext";
import {
  computeMinesMultiplier,
  generateMinesBoard,
  ProofReceipt,
} from "@/lib/cryptoEngine";
import { playSfx } from "@/lib/soundFx";
import {
  appendVaultedStep,
  updateVaultedChallengeStatus,
  upsertVaultedRound,
  VaultedDleqStep,
  VaultedRoundTicket,
} from "@/lib/ticketVault";

type MinesProtocolMode = "dual_bayer_groth_dleq" | "vole_mpc_hybrid" | "legacy_zk";

interface HandshakeTelemetry {
  mode: string;
  curve: string;
  pkAggHex: string;
  pkSHex: string;
  pkPHex: string;
  deckRootHex: string;
  serverShuffleMs: number;
  playerShuffleMs: number;
  batchMsmVerifyMs: number;
  uniqueMsmPoints: number;
  voleMpcRounds: number;
  voleBeaverTriples: number;
  voleGatekeeperChecks: number;
}

interface ChallengeView {
  roundId: string;
  status: string;
  claimedPayoutMon: number;
  provenPayoutMon: number | null;
  challengerFraudulent: boolean;
  openTxHash: string | null;
  openBlock: number;
  deadlineBlock: number;
  resolveTxHash: string | null;
  resolveProofId: string | null;
  resolveProveMs: number | null;
  slashTxHash: string | null;
}

interface OnchainBondStats {
  blockNumber: number;
  operatorBondMon: number;
  reservedBondMon: number;
  slashedPenaltyPoolMon: number;
  challengeWindowBlocks: number;
  paused: boolean;
}

export default function MinesGamePage() {
  const {
    balanceMon,
    kellyMaxPayoutMon,
    activeServerSeed,
    clientSeed,
    consumeNonce,
    recordGameSettlement,
    inspectReceipt,
    walletAddress,
  } = usePlatform();

  const [protocolMode, setProtocolMode] = useState<MinesProtocolMode>("dual_bayer_groth_dleq");
  const [wager, setWager] = useState<string>("1");
  const [mineCount, setMineCount] = useState<number>(5);
  const [gameActive, setGameActive] = useState<boolean>(false);
  const [startingRound, setStartingRound] = useState<boolean>(false);
  const [activeWager, setActiveWager] = useState<number>(0);
  const [roundNonce, setRoundNonce] = useState<number>(0);
  const [mineSet, setMineSet] = useState<number[]>([]);
  const [revealedSafe, setRevealedSafe] = useState<number[]>([]);
  const [explodedTile, setExplodedTile] = useState<number | null>(null);
  const [roundEnded, setRoundEnded] = useState<boolean>(false);
  const [shakeKey, setShakeKey] = useState<number>(0);
  const [lastRevealedIdx, setLastRevealedIdx] = useState<number | null>(null);
  const [lastReceipt, setLastReceipt] = useState<ProofReceipt | null>(null);

  // Mental Mines Layer-1 & Layer-2 state
  const [mmRoundId, setMmRoundId] = useState<string | null>(null);
  const [mmTicket, setMmTicket] = useState<VaultedRoundTicket | null>(null);
  const [handshake, setHandshake] = useState<HandshakeTelemetry | null>(null);
  const [dleqSteps, setDleqSteps] = useState<VaultedDleqStep[]>([]);
  const [auditKeys, setAuditKeys] = useState<{ skS: string; skP: string } | null>(null);
  const [busyTile, setBusyTile] = useState<number | null>(null);

  // Outage & Monad Challenge state
  const [simulatedOutage, setSimulatedOutage] = useState<boolean>(false);
  const [censorshipError, setCensorshipError] = useState<string | null>(null);
  const [challengeState, setChallengeState] = useState<ChallengeView | null>(null);
  const [challengeBusy, setChallengeBusy] = useState<string | null>(null);
  const [bondStats, setBondStats] = useState<OnchainBondStats | null>(null);

  const currentMult = computeMinesMultiplier(mineCount, revealedSafe.length);
  const nextMult = computeMinesMultiplier(mineCount, revealedSafe.length + 1);

  const refreshBondStats = useCallback(async () => {
    try {
      const res = await fetch("/api/engine/challenge/status");
      if (res.ok) {
        const data = await res.json();
        setSimulatedOutage(Boolean(data.simulatedOutage));
        if (data.onchain) setBondStats(data.onchain);
      }
    } catch {
      // engine offline fallback
    }
  }, []);

  useEffect(() => {
    void refreshBondStats();
  }, [refreshBondStats]);

  const toggleOutage = async () => {
    const next = !simulatedOutage;
    setSimulatedOutage(next);
    setCensorshipError(null);
    try {
      await fetch("/api/engine/mines/mental/simulate-outage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: next }),
      });
    } catch {
      // ignore if offline
    }
  };

  const startMines = useCallback(async () => {
    const bet = Number(wager);
    if (!Number.isFinite(bet) || bet <= 0 || bet > balanceMon || startingRound) return;
    playSfx("click", 1.1);
    setCensorshipError(null);
    setChallengeState(null);
    setAuditKeys(null);
    setDleqSteps([]);
    setLastReceipt(null);
    setRevealedSafe([]);
    setExplodedTile(null);
    setMineSet([]);
    setLastRevealedIdx(null);
    setRoundEnded(false);

    const n = consumeNonce();
    setActiveWager(bet);
    setRoundNonce(n);

    if (protocolMode === "legacy_zk") {
      setMmRoundId(null);
      setMmTicket(null);
      setHandshake(null);
      const mines = await generateMinesBoard(activeServerSeed, clientSeed, n, mineCount);
      setMineSet(mines);
      setGameActive(true);
      return;
    }

    setStartingRound(true);
    try {
      const res = await fetch("/api/engine/mines/mental/init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          player: walletAddress || "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
          mineCount,
          wagerMon: bet,
          mode: protocolMode,
          nonce: n,
        }),
      });
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      setMmRoundId(data.roundId);
      setMmTicket(data.ticket);
      setHandshake(data.handshake);
      upsertVaultedRound({
        roundId: data.roundId,
        mode: data.handshake.mode,
        mineCount,
        wagerMon: bet,
        createdAt: Date.now(),
        ticket: data.ticket,
        pkAggHex: data.handshake.pkAggHex,
        pkSHex: data.handshake.pkSHex,
        pkPHex: data.handshake.pkPHex,
        deckRootHex: data.handshake.deckRootHex,
        steps: [],
        challengeStatus: "none",
      });
      setGameActive(true);
      void refreshBondStats();
    } catch (err) {
      setCensorshipError(`Mental Mines init failed: ${String(err)}`);
    } finally {
      setStartingRound(false);
    }
  }, [
    wager,
    balanceMon,
    startingRound,
    consumeNonce,
    protocolMode,
    activeServerSeed,
    clientSeed,
    mineCount,
    walletAddress,
    refreshBondStats,
  ]);

  const cashoutMines = useCallback(
    async (overrideSafe?: number[]) => {
      const safeList = overrideSafe ?? revealedSafe;
      if (!gameActive || safeList.length === 0) return;

      if (protocolMode !== "legacy_zk" && mmRoundId) {
        try {
          const res = await fetch("/api/engine/mines/mental/cashout", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ roundId: mmRoundId }),
          });
          if (res.status === 503) {
            const msg = await res.text();
            playSfx("mine");
            setCensorshipError(msg);
            return;
          }
          if (!res.ok) throw new Error(await res.text());
          const data = await res.json();
          if (data.audit) {
            setMineSet(data.audit.mines);
            setAuditKeys({ skS: data.audit.skS, skP: data.audit.skP });
          }
        } catch (err) {
          setCensorshipError(String(err));
          return;
        }
      }

      const mult = computeMinesMultiplier(mineCount, safeList.length);
      const payout = Math.min(
        activeWager + kellyMaxPayoutMon,
        Number((activeWager * mult).toFixed(4)),
      );
      setGameActive(false);
      setRoundEnded(true);
      setCensorshipError(null);
      playSfx(mult >= 4 ? "bigwin" : "win");
      const receipt = await recordGameSettlement({
        domain: "originals",
        gameKey: "mines",
        gameName:
          protocolMode === "legacy_zk"
            ? `Mines (${mineCount} Mines)`
            : `Mental Mines (${mineCount}M · Gls254)`,
        wagerMon: activeWager,
        payoutMon: payout,
        multiplier: mult,
        usedNonce: roundNonce,
        summaryDetail: `Revealed ${safeList.length} safe gems -> ${mult.toFixed(2)}x cashout`,
      });
      setLastReceipt(receipt);
    },
    [
      revealedSafe,
      gameActive,
      protocolMode,
      mmRoundId,
      mineCount,
      activeWager,
      kellyMaxPayoutMon,
      recordGameSettlement,
      roundNonce,
    ],
  );

  const clickTile = useCallback(
    async (idx: number) => {
      if (!gameActive || roundEnded || revealedSafe.includes(idx) || busyTile !== null) return;
      setLastRevealedIdx(idx);

      if (protocolMode !== "legacy_zk" && mmRoundId) {
        setBusyTile(idx);
        try {
          const res = await fetch("/api/engine/mines/mental/reveal", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ roundId: mmRoundId, tileIdx: idx }),
          });
          if (!res.ok) throw new Error(await res.text());
          const data = await res.json();
          const step: VaultedDleqStep = {
            stepIndex: data.stepIndex,
            tileIdx: data.tileIdx,
            cardId: data.cardId,
            isMine: data.isMine,
            signedClickDigest: data.signedClickDigest,
            serverToken: data.serverToken,
            playerToken: data.playerToken,
            dleqVerifyMs: data.dleqVerifyMs,
            dleqValid: Boolean(data.dleqValid),
          };
          setDleqSteps((prev) => [step, ...prev]);
          appendVaultedStep(mmRoundId, step);

          if (data.isMine) {
            setExplodedTile(idx);
            setShakeKey((k) => k + 1);
            setGameActive(false);
            setRoundEnded(true);
            if (data.audit) {
              setMineSet(data.audit.mines);
              setAuditKeys({ skS: data.audit.skS, skP: data.audit.skP });
            }
            playSfx("mine");
            const receipt = await recordGameSettlement({
              domain: "originals",
              gameKey: "mines",
              gameName: `Mental Mines (${mineCount}M · Gls254)`,
              wagerMon: activeWager,
              payoutMon: 0,
              multiplier: 0,
              usedNonce: roundNonce,
              summaryDetail: `Mine at #${idx + 1} verified via Server-First DLEQ`,
            });
            setLastReceipt(receipt);
            return;
          }

          const nextSafe = [...revealedSafe, idx];
          setRevealedSafe(nextSafe);
          playSfx("gem", 1 + nextSafe.length * 0.08);
          if (nextSafe.length === 25 - mineCount) {
            await cashoutMines(nextSafe);
          }
        } catch (err) {
          setCensorshipError(String(err));
        } finally {
          setBusyTile(null);
        }
        return;
      }

      if (mineSet.includes(idx)) {
        setExplodedTile(idx);
        setShakeKey((k) => k + 1);
        setGameActive(false);
        setRoundEnded(true);
        playSfx("mine");
        const receipt = await recordGameSettlement({
          domain: "originals",
          gameKey: "mines",
          gameName: `Mines (${mineCount} Mines)`,
          wagerMon: activeWager,
          payoutMon: 0,
          multiplier: 0,
          usedNonce: roundNonce,
          summaryDetail: `Hit mine at tile #${idx + 1} after ${revealedSafe.length} gems`,
        });
        setLastReceipt(receipt);
        return;
      }

      const nextSafe = [...revealedSafe, idx];
      setRevealedSafe(nextSafe);
      playSfx("gem", 1 + nextSafe.length * 0.08);
      if (nextSafe.length === 25 - mineCount) {
        await cashoutMines(nextSafe);
      }
    },
    [
      gameActive,
      roundEnded,
      revealedSafe,
      busyTile,
      protocolMode,
      mmRoundId,
      mineSet,
      recordGameSettlement,
      mineCount,
      activeWager,
      roundNonce,
      cashoutMines,
    ],
  );

  const openOnchainChallenge = async () => {
    if (!mmRoundId) return;
    setChallengeBusy("open");
    try {
      const claimed = Number((activeWager * currentMult).toFixed(4));
      const res = await fetch("/api/engine/challenge/open", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roundId: mmRoundId, claimedPayoutMon: claimed }),
      });
      if (!res.ok) throw new Error(await res.text());
      const view: ChallengeView = await res.json();
      setChallengeState(view);
      setGameActive(false);
      setRoundEnded(true);
      updateVaultedChallengeStatus(mmRoundId, {
        challengeStatus: "open",
        challengeOpenTx: view.openTxHash ?? undefined,
        challengeDeadlineBlock: view.deadlineBlock,
      });
      playSfx("click", 1.25);
      void refreshBondStats();
    } catch (err) {
      setCensorshipError(`Challenge open failed: ${String(err)}`);
    } finally {
      setChallengeBusy(null);
    }
  };

  const slashOnchainChallenge = async () => {
    if (!mmRoundId) return;
    setChallengeBusy("slash");
    try {
      const res = await fetch("/api/engine/challenge/finalize-slash", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roundId: mmRoundId, advanceBlocks: true }),
      });
      if (!res.ok) throw new Error(await res.text());
      const view: ChallengeView = await res.json();
      setChallengeState(view);
      updateVaultedChallengeStatus(mmRoundId, {
        challengeStatus: "slashed",
        challengeSlashTx: view.slashTxHash ?? undefined,
      });
      playSfx("bigwin");
      void refreshBondStats();
    } catch (err) {
      setCensorshipError(`Slash failed: ${String(err)}`);
    } finally {
      setChallengeBusy(null);
    }
  };

  const resolveOnchainWithZk = async () => {
    if (!mmRoundId) return;
    setChallengeBusy("resolve");
    try {
      const res = await fetch("/api/engine/challenge/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roundId: mmRoundId, challengerFraudulent: false }),
      });
      if (!res.ok) throw new Error(await res.text());
      const view: ChallengeView = await res.json();
      setChallengeState(view);
      updateVaultedChallengeStatus(mmRoundId, {
        challengeStatus: "resolved",
        challengeResolveTx: view.resolveTxHash ?? undefined,
      });
      playSfx("win");
      void refreshBondStats();
    } catch (err) {
      setCensorshipError(`ZK resolve failed: ${String(err)}`);
    } finally {
      setChallengeBusy(null);
    }
  };

  const pickRandomTile = useCallback(() => {
    if (!gameActive) return;
    const unrevealed = Array.from({ length: 25 }, (_, i) => i).filter(
      (i) => !revealedSafe.includes(i),
    );
    if (unrevealed.length === 0) return;
    const pick = unrevealed[Math.floor(Math.random() * unrevealed.length)];
    void clickTile(pick);
  }, [gameActive, revealedSafe, clickTile]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.code === "Space") {
        e.preventDefault();
        if (!gameActive) void startMines();
        else if (revealedSafe.length > 0) void cashoutMines();
      } else if (e.key === "r" || e.key === "R") {
        if (gameActive) {
          e.preventDefault();
          pickRandomTile();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [gameActive, revealedSafe.length, startMines, cashoutMines, pickRandomTile]);

  return (
    <div className="space-y-4">
      {/* Header + Mode Switcher */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          <Bomb className="w-5 h-5 text-[#00D4FF]" />
          <h1 className="font-display font-extrabold text-xl text-white">
            2-Party Mental Mines
          </h1>
          <span className="px-2 py-0.5 rounded bg-[#12B76A]/15 border border-[#12B76A]/35 text-[#12B76A] text-[10px] font-bold">
            Gls254Curve · SYS_GFB254_MUL
          </span>
          <span className="px-2 py-0.5 rounded bg-[#6E54FF]/20 border border-[#6E54FF]/40 text-[#9F8BFF] text-[10px] font-mono-num font-bold">
            Anti-Abort Bond:{" "}
            {bondStats ? `${bondStats.operatorBondMon.toFixed(2)} MON` : "—"}
          </span>
        </div>

        <div className="flex items-center gap-1.5 text-xs font-mono-num flex-wrap">
          {[1, 2, 3, 4].map((step) => {
            const h = revealedSafe.length + step;
            if (h > 25 - mineCount) return null;
            const m = computeMinesMultiplier(mineCount, h);
            return (
              <span
                key={h}
                className="px-2.5 py-1 rounded-lg bg-[#161B2A] border border-white/[0.07] text-[#9AA4BF]"
              >
                {h}💎 <b className="text-[#00D4FF]">{m.toFixed(2)}x</b>
              </span>
            );
          })}
        </div>
      </div>

      {/* Protocol Mode Selector */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
        {(
          [
            {
              id: "dual_bayer_groth_dleq",
              title: "Gls254 Dual-BG25 + DLEQ",
              sub: "2-Party blind shuffle · Single-MSM",
            },
            {
              id: "vole_mpc_hybrid",
              title: "Gls254 VOLE-MPC Hybrid",
              sub: "Silent-OT Beaver + Dropout slow path",
            },
            {
              id: "legacy_zk",
              title: "Legacy Single-Seed ZK",
              sub: "SYS_HINT commit-reveal baseline",
            },
          ] as const
        ).map((m) => (
          <button
            key={m.id}
            type="button"
            disabled={gameActive}
            onClick={() => setProtocolMode(m.id)}
            className={`p-3 rounded-xl border text-left transition-all cursor-pointer disabled:opacity-60 ${
              protocolMode === m.id
                ? "bg-[#6E54FF]/20 border-[#6E54FF] text-white"
                : "bg-[#161B2A] border-white/[0.07] text-[#9AA4BF] hover:border-white/20"
            }`}
          >
            <div className="text-xs font-bold flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-[#00D4FF]" />
              {m.title}
            </div>
            <div className="text-[10px] text-[#9AA4BF] mt-0.5">{m.sub}</div>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left Control & Anti-Abort Panel */}
        <div className="lg:col-span-4 rounded-2xl bg-[#161B2A] border border-white/[0.08] p-4 space-y-4">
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
                min="0.1"
                max="2"
                step="0.1"
                disabled={gameActive}
                value={wager}
                onChange={(e) => setWager(e.target.value)}
                className="w-full bg-transparent font-mono-num font-bold text-sm text-white focus:outline-none"
              />
              <button
                type="button"
                disabled={gameActive}
                onClick={() =>
                  setWager(String(Math.max(0.1, Number(wager) / 2).toFixed(2)))
                }
                className="px-2 py-1 rounded bg-[#1C2336] text-[11px] font-bold text-[#9AA4BF] hover:text-white cursor-pointer"
              >
                1/2
              </button>
              <button
                type="button"
                disabled={gameActive}
                onClick={() =>
                  setWager(String(Math.min(2, Number(wager) * 2).toFixed(2)))
                }
                className="px-2 py-1 rounded bg-[#1C2336] text-[11px] font-bold text-[#9AA4BF] hover:text-white cursor-pointer"
              >
                2x
              </button>
            </div>
          </div>

          <div>
            <div className="flex justify-between text-xs text-[#9AA4BF] mb-1.5">
              <span>Mines Count</span>
              <span className="font-mono-num text-white font-bold">
                {mineCount} Mines · {25 - mineCount} Gems
              </span>
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {[1, 3, 5, 10, 16].map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  disabled={gameActive}
                  onClick={() => {
                    playSfx("click");
                    setMineCount(cnt);
                  }}
                  className={`py-2 rounded-xl font-mono-num text-xs font-bold border transition-colors cursor-pointer ${
                    mineCount === cnt
                      ? "bg-[#6E54FF] text-white border-[#8A73FF]"
                      : "bg-[#0B0D14] text-[#9AA4BF] border-white/[0.06] hover:text-white"
                  }`}
                >
                  {cnt}
                </button>
              ))}
            </div>
          </div>

          {gameActive ? (
            <div className="space-y-2">
              <div className="p-3 rounded-xl bg-[#0B0D14] border border-[#00D4FF]/30 flex items-center justify-between">
                <div>
                  <div className="text-[11px] text-[#9AA4BF]">
                    Current ({currentMult.toFixed(2)}x)
                  </div>
                  <div className="font-mono-num font-bold text-base text-[#F5A623]">
                    {(activeWager * currentMult).toFixed(3)} MON
                  </div>
                </div>
                <div className="text-right text-[11px] text-[#9AA4BF]">
                  <div>Next Tile</div>
                  <div className="font-mono-num font-bold text-[#00D4FF]">
                    {nextMult.toFixed(2)}x
                  </div>
                </div>
              </div>

              <button
                type="button"
                disabled={revealedSafe.length === 0}
                onClick={() => cashoutMines()}
                className="w-full py-3 rounded-xl bg-[#F5A623] hover:bg-[#FFB739] text-[#0B0D14] font-display font-extrabold text-sm disabled:opacity-40 flex items-center justify-center gap-2 cursor-pointer"
              >
                <span>Cash Out {(activeWager * currentMult).toFixed(3)} MON</span>
                <kbd className="px-1.5 py-0.5 rounded bg-black/15 text-[10px] font-mono-num">
                  Space
                </kbd>
              </button>

              <button
                type="button"
                onClick={pickRandomTile}
                className="w-full py-2.5 rounded-xl bg-[#1C2336] hover:bg-[#252F48] text-xs font-bold text-white flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#00D4FF]" />
                <span>Pick Random Tile</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={startingRound}
              onClick={startMines}
              className="w-full py-3.5 rounded-xl bg-[#6E54FF] hover:bg-[#826BFF] text-white font-display font-extrabold text-base shadow-[0_0_24px_rgba(110,84,255,0.4)] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              {startingRound ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Running Dual Shuffle...</span>
                </>
              ) : (
                <>
                  <span>
                    {protocolMode === "legacy_zk"
                      ? "Start Legacy Mines"
                      : "Start Dual-Blind Mental Mines"}
                  </span>
                </>
              )}
            </button>
          )}

          {/* Anti-Abort Outage Simulation Toggle */}
          {protocolMode !== "legacy_zk" ? (
            <div className="p-3 rounded-xl bg-[#0B0D14] border border-white/[0.08] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-white flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5 text-[#FF4D6D]" />
                  Simulate Server Outage
                </span>
                <button
                  type="button"
                  onClick={toggleOutage}
                  className={`px-2.5 py-1 rounded-full text-[10px] font-bold border transition-colors cursor-pointer ${
                    simulatedOutage
                      ? "bg-[#FF4D6D]/20 border-[#FF4D6D] text-[#FF4D6D]"
                      : "bg-[#1C2336] border-white/10 text-[#9AA4BF]"
                  }`}
                >
                  {simulatedOutage ? "503 CENSOR ON" : "ONLINE"}
                </button>
              </div>
              <p className="text-[10px] text-[#9AA4BF] leading-relaxed">
                Toggle to simulate an operator refusing Cash Out (HTTP 503), then
                force-claim directly on Monad using your vaulted EIP-712 ticket.
              </p>
            </div>
          ) : null}

          {/* Censorship Alert & On-Chain Challenge Trigger */}
          {censorshipError ? (
            <div className="p-3 rounded-xl bg-[#FF4D6D]/12 border border-[#FF4D6D]/50 space-y-2">
              <div className="text-[11px] font-bold text-[#FF4D6D] flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{censorshipError}</span>
              </div>
              {mmRoundId && !challengeState ? (
                <button
                  type="button"
                  disabled={challengeBusy === "open"}
                  onClick={openOnchainChallenge}
                  className="w-full py-2.5 rounded-lg bg-[#FF4D6D] hover:bg-[#ff617d] text-white font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {challengeBusy === "open" ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Gavel className="w-3.5 h-3.5" />
                  )}
                  <span>Force Claim on Monad (challengeCensoredRound)</span>
                </button>
              ) : null}
            </div>
          ) : null}

          {/* Active Monad Challenge Status Card */}
          {challengeState ? (
            <div className="p-3 rounded-xl bg-[#0B0D14] border border-[#F5A623]/45 space-y-2 text-[11px]">
              <div className="flex items-center justify-between font-bold">
                <span className="text-[#F5A623]">Monad Challenge: {challengeState.status}</span>
                <span className="font-mono-num text-[#9AA4BF]">
                  Deadline #{challengeState.deadlineBlock}
                </span>
              </div>
              {challengeState.openTxHash ? (
                <div className="font-mono-num text-[10px] text-[#9AA4BF] truncate">
                  Open TX: <span className="text-white">{challengeState.openTxHash}</span>
                </div>
              ) : null}
              {challengeState.status === "Open" ? (
                <div className="grid grid-cols-1 gap-1.5">
                  <button
                    type="button"
                    disabled={challengeBusy !== null}
                    onClick={slashOnchainChallenge}
                    className="w-full py-2 rounded-lg bg-[#F5A623] hover:bg-[#FFB739] text-[#0B0D14] font-bold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {challengeBusy === "slash" ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Zap className="w-3.5 h-3.5" />
                    )}
                    <span>150-Block Timeout → Slash Operator Bond</span>
                  </button>
                  <button
                    type="button"
                    disabled={challengeBusy !== null}
                    onClick={resolveOnchainWithZk}
                    className="w-full py-2 rounded-lg bg-[#12B76A]/20 hover:bg-[#12B76A]/30 border border-[#12B76A]/45 text-[#12B76A] font-bold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {challengeBusy === "resolve" ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ShieldCheck className="w-3.5 h-3.5" />
                    )}
                    <span>Operator Defends (SYS_GFB254_MUL ZK)</span>
                  </button>
                </div>
              ) : null}
              {challengeState.slashTxHash ? (
                <div className="p-2 rounded bg-[#F5A623]/15 text-[#F5A623] font-mono-num text-[10px] break-all">
                  ✓ Bond Slashed &amp; Paid · TX: {challengeState.slashTxHash}
                </div>
              ) : null}
              {challengeState.resolveTxHash ? (
                <div className="p-2 rounded bg-[#12B76A]/15 text-[#12B76A] font-mono-num text-[10px] break-all">
                  ✓ Resolved w/ ZK ({challengeState.resolveProveMs} ms) · TX:{" "}
                  {challengeState.resolveTxHash}
                </div>
              ) : null}
            </div>
          ) : null}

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

        {/* Right 5x5 Tactical Grid + Live Cryptographic Telemetry */}
        <div className="lg:col-span-8 space-y-4">
          {/* Dual-Blind Handshake Bar */}
          {handshake ? (
            <div className="rounded-2xl bg-[#121622] border border-[#12B76A]/35 p-3.5 grid grid-cols-2 sm:grid-cols-5 gap-2 text-[10px]">
              <div className="p-2 rounded-lg bg-[#0B0D14]">
                <div className="text-[#12B76A] font-bold">✓ PK_agg (PoK)</div>
                <div className="font-mono-num text-[#9AA4BF] truncate">
                  {handshake.pkAggHex}
                </div>
              </div>
              <div className="p-2 rounded-lg bg-[#0B0D14]">
                <div className="text-[#12B76A] font-bold">✓ Server BG25 π_S</div>
                <div className="font-mono-num text-white">
                  {handshake.serverShuffleMs.toFixed(1)} ms
                </div>
              </div>
              <div className="p-2 rounded-lg bg-[#0B0D14]">
                <div className="text-[#12B76A] font-bold">✓ Player BG25 π_P</div>
                <div className="font-mono-num text-white">
                  {handshake.playerShuffleMs.toFixed(1)} ms
                </div>
              </div>
              <div className="p-2 rounded-lg bg-[#0B0D14]">
                <div className="text-[#12B76A] font-bold">✓ Single-MSM</div>
                <div className="font-mono-num text-white">
                  {handshake.batchMsmVerifyMs.toFixed(1)} ms · {handshake.uniqueMsmPoints}p
                </div>
              </div>
              <div className="p-2 rounded-lg bg-[#0B0D14]">
                <div className="text-[#12B76A] font-bold">
                  ✓ {handshake.voleBeaverTriples > 0 ? "VOLE-MPC + Ticket" : "EIP-712 Vaulted"}
                </div>
                <div className="font-mono-num text-[#9AA4BF] truncate">
                  {handshake.voleBeaverTriples > 0
                    ? `${handshake.voleGatekeeperChecks} gates · ${handshake.voleBeaverTriples} triple`
                    : mmTicket?.ticketHash.slice(0, 14) + "…"}
                </div>
              </div>
            </div>
          ) : null}

          <div
            key={shakeKey}
            className={`rounded-2xl bg-[#121622] border p-6 flex items-center justify-center transition-colors ${
              explodedTile !== null
                ? "border-[#FF4D6D]/50 animate-pp-shake"
                : "border-white/[0.08]"
            }`}
          >
            <div className="grid grid-cols-5 gap-2.5 sm:gap-3 w-full max-w-[400px] aspect-square">
              {Array.from({ length: 25 }, (_, idx) => {
                const isSafe = revealedSafe.includes(idx);
                const isExploded = explodedTile === idx;
                const isUnrevealedMine = roundEnded && mineSet.includes(idx) && !isExploded;
                const isUnrevealedGem =
                  roundEnded && mineSet.length > 0 && !mineSet.includes(idx) && !isSafe;
                const isJustRevealed = lastRevealedIdx === idx;
                const isBusy = busyTile === idx;

                return (
                  <button
                    key={idx}
                    type="button"
                    disabled={!gameActive || isSafe || isBusy}
                    onClick={() => clickTile(idx)}
                    className={`relative overflow-hidden rounded-2xl border flex items-center justify-center transition-all duration-150 cursor-pointer ${
                      isSafe
                        ? "bg-[#00D4FF]/15 border-[#00D4FF]/65 shadow-[0_0_18px_rgba(0,212,255,0.32)] animate-pp-flip-in"
                        : isExploded
                          ? "bg-[#FF4D6D]/25 border-[#FF4D6D] shadow-[0_0_24px_rgba(255,77,109,0.55)] animate-pp-flip-in"
                          : isUnrevealedMine
                            ? "bg-[#FF4D6D]/10 border-[#FF4D6D]/30 opacity-75"
                            : isUnrevealedGem
                              ? "bg-[#1A2032]/50 border-white/5 opacity-45"
                              : "bg-[#1C2336] hover:bg-[#26304A] border-white/[0.09] hover:-translate-y-0.5 hover:border-[#6E54FF]/50 shadow-md"
                    }`}
                    aria-label={`Mines tile ${idx + 1}`}
                  >
                    {isBusy ? (
                      <Loader2 className="w-5 h-5 text-[#00D4FF] animate-spin" />
                    ) : isSafe || isUnrevealedGem ? (
                      <Gem
                        className={`w-7 h-7 relative z-10 ${
                          isSafe
                            ? "text-[#00D4FF] drop-shadow-[0_0_10px_rgba(0,212,255,0.85)]"
                            : "text-[#00D4FF]/50"
                        }`}
                      />
                    ) : isExploded || isUnrevealedMine ? (
                      <Bomb
                        className={`w-7 h-7 relative z-10 ${
                          isExploded
                            ? "text-[#FF4D6D] drop-shadow-[0_0_12px_rgba(255,77,109,0.9)]"
                            : "text-[#FF4D6D]/80"
                        }`}
                      />
                    ) : (
                      <span className="w-2.5 h-2.5 rounded-full bg-white/10" />
                    )}
                    {isSafe && isJustRevealed ? (
                      <span className="pointer-events-none absolute inset-2 rounded-full border-2 border-[#00D4FF]/80 animate-pp-win-burst" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Server-First DLEQ Reveal Log */}
          {dleqSteps.length > 0 ? (
            <div className="rounded-2xl bg-[#121622] border border-white/[0.08] p-4 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-white">
                <span className="flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-[#12B76A]" />
                  Server-First DLEQ Reveal Transcript (Vaulted Locally)
                </span>
                {auditKeys ? (
                  <span className="text-[10px] font-mono-num text-[#12B76A]">
                    End-of-Round Keys Revealed ✓
                  </span>
                ) : null}
              </div>
              <div className="max-h-40 overflow-y-auto space-y-1.5">
                {dleqSteps.map((st) => (
                  <div
                    key={st.stepIndex}
                    className="p-2 rounded-lg bg-[#0B0D14] border border-white/[0.05] text-[10px] font-mono-num flex flex-wrap items-center justify-between gap-2"
                  >
                    <span className={st.isMine ? "text-[#FF4D6D] font-bold" : "text-[#00D4FF] font-bold"}>
                      #{st.stepIndex} Tile {st.tileIdx + 1} · {st.isMine ? "MINE" : `GEM (card ${st.cardId})`}
                    </span>
                    <span className="text-[#9AA4BF]">
                      T_S: {st.serverToken.slice(0, 12)}… · π_S^DLEQ:{" "}
                      <b className="text-[#12B76A]">✓ {st.dleqVerifyMs.toFixed(2)} ms</b>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
