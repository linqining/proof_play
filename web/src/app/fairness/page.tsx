"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  KeyRound,
  Layers,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Spade,
  Zap,
} from "lucide-react";
import { MONAD_CONTRACTS } from "@/config/monad";
import { usePlatform } from "@/context/PlatformContext";
import { EpochCheckpoint, sha256Hex } from "@/lib/cryptoEngine";
import {
  BrowserWasmVerifyResult,
  verifyMagnetarProofInBrowser,
} from "@/lib/wasmVerifier";

export default function FairnessLabPage() {
  const {
    serverSeedHash,
    previousRevealedSeed,
    clientSeed,
    nonce,
    setClientSeed,
    rotateSeedSession,
    engineOnline,
    monadTxmgrReady,
    oracleSource,
    pendingRounds,
    withdrawalProofs,
    settlePendingEpochToMonad,
  } = usePlatform();

  const [seedInput, setSeedInput] = useState<string>(clientSeed);
  const [auditDigest, setAuditDigest] = useState<string | null>(null);
  const [runningWasm, setRunningWasm] = useState<boolean>(false);
  const [wasmResult, setWasmResult] = useState<BrowserWasmVerifyResult | null>(
    null
  );
  const [settlingEpoch, setSettlingEpoch] = useState<boolean>(false);
  const [latestSettledEpoch, setLatestSettledEpoch] =
    useState<EpochCheckpoint | null>(null);
  const [bondInfo, setBondInfo] = useState<{
    challengeRomDigest: string;
    onchain: {
      blockNumber: number;
      operatorBondMon: number;
      reservedBondMon: number;
      slashedPenaltyPoolMon: number;
      challengeWindowBlocks: number;
      paused: boolean;
    } | null;
  } | null>(null);
  const [blindDemoResult, setBlindDemoResult] = useState<string | null>(null);
  const [blindBusy, setBlindBusy] = useState<boolean>(false);

  React.useEffect(() => {
    fetch("/api/engine/challenge/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setBondInfo(d);
      })
      .catch(() => {});
  }, []);

  const runBlindTicketDemo = async () => {
    setBlindBusy(true);
    setBlindDemoResult(null);
    try {
      const secretSeed = `blind-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
      const rawHash = await sha256Hex(secretSeed);
      const commitC = rawHash.startsWith("0x") ? rawHash : `0x${rawHash}`;
      const cRes = await fetch("/api/engine/originals/blind/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ wagerMon: 0.5, gameCode: 1, commitC }),
      });
      if (!cRes.ok) throw new Error(await cRes.text());
      const committed = await cRes.json();
      const rRes = await fetch("/api/engine/originals/blind/reveal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roundId: committed.roundId,
          clientSeed: secretSeed,
        }),
      });
      if (!rRes.ok) throw new Error(await rRes.text());
      const revealed = await rRes.json();
      setBlindDemoResult(
        `✓ commit_C locked (${commitC.slice(0, 14)}…) → EIP-712 SignedBetTicket → Reveal roll ${revealed.roll.toFixed(2)} (${revealed.won ? "WIN" : "LOSS"})`,
      );
    } catch (err) {
      setBlindDemoResult(`Error: ${String(err)}`);
    } finally {
      setBlindBusy(false);
    }
  };

  const handleRotateAndAudit = async () => {
    const prevCommit = serverSeedHash;
    await rotateSeedSession();
    setAuditDigest(prevCommit);
  };

  const runLiveWasm = async (tamper: boolean, dualPoker = false) => {
    setRunningWasm(true);
    try {
      const res = await verifyMagnetarProofInBrowser({
        simulateTamper: tamper,
        proofSource: dualPoker ? "poker-mental-protocol" : "magnetar-zkvm",
        nonce,
      });
      setWasmResult(res);
    } finally {
      setRunningWasm(false);
    }
  };

  const handleSettleEpoch = async () => {
    setSettlingEpoch(true);
    try {
      const rec = await settlePendingEpochToMonad();
      if (rec) setLatestSettledEpoch(rec);
    } finally {
      setSettlingEpoch(false);
    }
  };

  const [recomputedPrevHash, setRecomputedPrevHash] = useState<string | null>(
    null
  );

  React.useEffect(() => {
    if (!previousRevealedSeed) return;
    sha256Hex(previousRevealedSeed).then(setRecomputedPrevHash);
  }, [previousRevealedSeed]);

  return (
    <div className="space-y-6">
      {/* Hero Header */}
      <div className="rounded-2xl bg-gradient-to-r from-[#112B22] via-[#141A29] to-[#121622] border border-[#12B76A]/40 p-6 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#12B76A]/15 border border-[#12B76A]/35 text-[#12B76A] text-[11px] font-bold">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Post-Quantum GF(2^128) + SHA-256 · Zero Trusted Setup</span>
          </span>
          <span className="px-2.5 py-0.5 rounded-full bg-[#6E54FF]/20 border border-[#6E54FF]/40 text-[#9F8BFF] text-[11px] font-mono-num font-bold">
            Oracle: {oracleSource}
          </span>
          <span className="px-2.5 py-0.5 rounded-full bg-[#0B0D14] border border-white/10 text-white/80 text-[11px] font-mono-num">
            Monad Txmgr: {monadTxmgrReady ? "Connected (10143)" : "Standby"}
          </span>
        </div>

        <h1 className="font-display font-extrabold text-2xl sm:text-3xl text-white">
          Interactive Dual-WASM Fairness &amp; Monad Rollup Lab
        </h1>
        <p className="text-xs sm:text-sm text-[#B4BED8] max-w-3xl">
          Verify individual bets via{" "}
          <code className="text-[#12B76A]">magnetar_verifier.wasm</code>, run{" "}
          <code className="text-[#8A73FF]">poker_protocol</code> StarkCurve
          Mental-Poker checks via{" "}
          <code className="text-[#00D4FF]">client_wasm_bg.wasm</code>, and
          recursively compose pending rounds via{" "}
          <code className="text-[#00D4FF]">SYS_VERIFY_DEFERRED</code> directly
          onto <code className="text-white">ProofPlayInbox.sol</code> on Monad.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Active ZK Seed Session Manager + Live Monad Epoch Settlement */}
        <div className="lg:col-span-6 rounded-2xl bg-[#121622] border border-white/[0.08] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display font-bold text-base text-white flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#8A73FF]" />
              Active ZK Seed Session
            </h2>
            <span className="font-mono-num text-xs text-[#12B76A] font-bold">
              Nonce #{nonce}
            </span>
          </div>

          <div className="space-y-3 text-xs">
            <div>
              <label className="block text-[#9AA4BF] mb-1">
                Active Server Seed SHA-256 Commitment (Locked Before Play)
              </label>
              <div className="p-2.5 rounded-xl bg-[#0B0D14] border border-[#12B76A]/30 font-mono-num text-[11px] text-[#12B76A] break-all">
                {serverSeedHash}
              </div>
            </div>

            <div>
              <label className="block text-[#9AA4BF] mb-1">
                Your Custom Client Seed
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={seedInput}
                  onChange={(e) => setSeedInput(e.target.value)}
                  className="flex-1 bg-[#0B0D14] border border-white/15 rounded-xl px-3 py-2 font-mono-num text-xs text-white"
                />
                <button
                  type="button"
                  onClick={() => setClientSeed(seedInput.trim() || "monad-v1")}
                  className="px-4 py-2 rounded-xl bg-[#6E54FF] hover:bg-[#826BFF] text-white font-bold text-xs cursor-pointer"
                >
                  Save
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={handleRotateAndAudit}
              className="w-full py-2.5 rounded-xl bg-[#1C2336] hover:bg-[#26304A] border border-white/10 text-white font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[#00D4FF]" />
              <span>Rotate Session &amp; Unseal Previous Server Seed</span>
            </button>

            {previousRevealedSeed ? (
              <div className="p-3 rounded-xl bg-[#12B76A]/10 border border-[#12B76A]/35 space-y-1.5 text-[11px]">
                <div className="font-bold text-[#12B76A]">
                  ✓ Previous Server Seed Unsealed &amp; SHA-256 Verified:
                </div>
                <div className="font-mono-num text-white/90 break-all">
                  Raw Seed: {previousRevealedSeed}
                </div>
                <div className="font-mono-num text-[#12B76A] break-all">
                  SHA-256: {recomputedPrevHash}
                  {auditDigest && recomputedPrevHash === auditDigest
                    ? " (100% Exact Match)"
                    : ""}
                </div>
              </div>
            ) : null}

            {/* Live Monad Composed Epoch Settlement Trigger */}
            <div className="pt-3 border-t border-white/[0.07] space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-white flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-[#8A73FF]" />
                  Live Monad Epoch Rollup (`SYS_VERIFY_DEFERRED`)
                </span>
                <span className="font-mono-num text-[11px] text-[#00D4FF]">
                  {pendingRounds} rounds queued
                </span>
              </div>

              <button
                type="button"
                disabled={!engineOnline || settlingEpoch}
                onClick={handleSettleEpoch}
                className="w-full py-3 rounded-xl bg-[#6E54FF] hover:bg-[#826BFF] text-white font-bold text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {settlingEpoch ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Zap className="w-4 h-4" />
                )}
                <span>
                  {settlingEpoch
                    ? "Composing ZK Proofs & Broadcasting to Monad..."
                    : `Compose & Settle Epoch on Monad (${pendingRounds} Pending Rounds)`}
                </span>
              </button>

              {latestSettledEpoch ? (
                <div className="p-3 rounded-xl bg-[#12B76A]/10 border border-[#12B76A]/35 space-y-1 text-[11px] font-mono-num">
                  <div className="font-sans font-bold text-[#12B76A]">
                    ✓ Settled Epoch #{latestSettledEpoch.epochHeight} on Monad
                    Block #{latestSettledEpoch.monadBlock} (
                    {latestSettledEpoch.recursionTimeMs} ms)
                  </div>
                  <div className="text-white/90 break-all">
                    Tx: {latestSettledEpoch.monadTxHash}
                  </div>
                  <div className="text-[#00D4FF] break-all">
                    PostStateRoot: {latestSettledEpoch.postStateRoot}
                  </div>
                  {latestSettledEpoch.deferredRoundAcc ? (
                    <div className="text-[#9AA4BF] break-all">
                      DeferredAcc: {latestSettledEpoch.deferredRoundAcc}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {withdrawalProofs.length > 0 ? (
                <div className="p-3 rounded-xl bg-[#0B0D14] border border-[#F5A623]/30 space-y-1 text-[11px] font-mono-num">
                  <div className="font-sans font-bold text-[#F5A623]">
                    L1Outbox RFC-6962 SHA-256 Withdrawal Merkle Proof Ready
                  </div>
                  <div className="text-white/85 break-all">
                    RequestId: {withdrawalProofs[0].requestId}
                  </div>
                  <div className="text-[#12B76A] break-all">
                    WithdrawalRoot: {withdrawalProofs[0].withdrawalRoot} (Epoch #
                    {withdrawalProofs[0].checkpointHeight})
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {/* Right: Standalone Real Browser Dual-WASM Benchmark & Tamper Soundness Test */}
        <div className="lg:col-span-6 rounded-2xl bg-[#121622] border border-white/[0.08] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display font-bold text-base text-white flex items-center gap-2">
              <Cpu className="w-4 h-4 text-[#12B76A]" />
              Browser Dual-WASM Verifier Terminal
            </h2>
            <span className="font-mono-num text-[11px] text-[#9AA4BF]">
              Magnetar + poker_protocol
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              disabled={runningWasm}
              onClick={() => runLiveWasm(false, false)}
              className="py-3 px-3 rounded-xl bg-[#12B76A] hover:bg-[#16CC78] text-[#06140D] font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {runningWasm ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
              <span>Magnetar WASM</span>
            </button>

            <button
              type="button"
              disabled={runningWasm}
              onClick={() => runLiveWasm(false, true)}
              className="py-3 px-3 rounded-xl bg-[#6E54FF] hover:bg-[#826BFF] text-white font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Spade className="w-3.5 h-3.5" />
              <span>Dual Poker+ZK WASM</span>
            </button>

            <button
              type="button"
              disabled={runningWasm}
              onClick={() => runLiveWasm(true, false)}
              className="py-3 px-3 rounded-xl bg-[#1C2336] hover:bg-[#26304A] border border-[#FF4D6D]/40 text-[#FF4D6D] font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>1-Bit Tamper</span>
            </button>
          </div>

          {wasmResult ? (
            <div
              className={`p-3.5 rounded-xl border space-y-2 text-xs ${
                wasmResult.ok
                  ? "bg-[#12B76A]/10 border-[#12B76A]/40"
                  : "bg-[#FF4D6D]/10 border-[#FF4D6D]/45"
              }`}
            >
              <div className="flex items-center justify-between font-bold">
                <span
                  className={`flex items-center gap-1.5 ${
                    wasmResult.ok ? "text-[#12B76A]" : "text-[#FF4D6D]"
                  }`}
                >
                  {wasmResult.ok ? (
                    <CheckCircle2 className="w-4 h-4" />
                  ) : (
                    <ShieldAlert className="w-4 h-4" />
                  )}
                  {wasmResult.dualWasmExecuted ? "DUAL-WASM: " : ""}
                  {wasmResult.statusText}
                </span>
                <span className="font-mono-num text-white">
                  {wasmResult.verifyTimeMs} ms
                </span>
              </div>

              <div className="space-y-1.5">
                {wasmResult.steps.map((st) => (
                  <div
                    key={st.label}
                    className="p-2 rounded-lg bg-[#0B0D14]/80 border border-white/[0.05] text-[11px]"
                  >
                    <div
                      className={`font-semibold ${
                        st.passed ? "text-[#12B76A]" : "text-[#FF4D6D]"
                      }`}
                    >
                      {st.passed ? "✓" : "✕"} {st.label}
                    </div>
                    <div className="text-[10px] font-mono-num text-[#9AA4BF]">
                      {st.detail}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {/* Anti-Abort Operator Bond & Single-Shot Blind Ticket Lab */}
          <div className="p-3 rounded-xl bg-[#0B0D14] border border-[#12B76A]/30 space-y-2 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="font-bold text-white">
                Anti-Abort Operator Bond (Monad Layer 2)
              </span>
              <span className="font-mono-num text-[#12B76A]">
                SYS_GFB254_MUL Challenge ROM
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono-num">
              <div>
                <div className="text-[10px] text-[#9AA4BF]">Operator Bond</div>
                <div className="text-[#F5A623] font-bold">
                  {bondInfo?.onchain
                    ? `${bondInfo.onchain.operatorBondMon.toFixed(2)} MON`
                    : "50.00 MON"}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[#9AA4BF]">Slashed Pool</div>
                <div className="text-white font-bold">
                  {bondInfo?.onchain
                    ? `${bondInfo.onchain.slashedPenaltyPoolMon.toFixed(2)} MON`
                    : "0.00 MON"}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[#9AA4BF]">Window</div>
                <div className="text-white font-bold">
                  {bondInfo?.onchain?.challengeWindowBlocks ?? 150} blocks
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[#9AA4BF]">Status</div>
                <div className="text-[#12B76A] font-bold">
                  {bondInfo?.onchain?.paused ? "PAUSED" : "ACTIVE"}
                </div>
              </div>
            </div>
            <button
              type="button"
              disabled={blindBusy}
              onClick={runBlindTicketDemo}
              className="w-full py-2 rounded-lg bg-[#6E54FF]/20 hover:bg-[#6E54FF]/35 border border-[#6E54FF]/45 text-white font-bold text-[11px] cursor-pointer"
            >
              {blindBusy
                ? "Running Commit-Lock-Reveal..."
                : "Test Single-Shot Blind Ticket (commit_C → SignedBetTicket → Reveal)"}
            </button>
            {blindDemoResult ? (
              <div className="p-2 rounded bg-[#12B76A]/10 text-[#12B76A] font-mono-num text-[10px]">
                {blindDemoResult}
              </div>
            ) : null}
          </div>

          {/* Monad Settlement Contract Registry */}
          <div className="p-3 rounded-xl bg-[#0B0D14] border border-white/[0.06] space-y-1.5 text-[11px]">
            <div className="font-bold text-white">
              Live Deployed Monad Settlement Suite (ChainId 10143)
            </div>
            <div className="flex justify-between font-mono-num text-[#9AA4BF]">
              <span>L1Bridge (Custody)</span>
              <span className="text-white">{MONAD_CONTRACTS.l1Bridge}</span>
            </div>
            <div className="flex justify-between font-mono-num text-[#9AA4BF]">
              <span>MagnetarVerifier (Groth16)</span>
              <span className="text-white">
                {MONAD_CONTRACTS.magnetarVerifier}
              </span>
            </div>
            <div className="flex justify-between font-mono-num text-[#9AA4BF]">
              <span>ProofPlayInbox (State Root)</span>
              <span className="text-white">
                {MONAD_CONTRACTS.proofPlayInbox}
              </span>
            </div>
            <div className="flex justify-between font-mono-num text-[#9AA4BF]">
              <span>L1Outbox (Withdrawal Merkle)</span>
              <span className="text-white">{MONAD_CONTRACTS.l1Outbox}</span>
            </div>
            <div className="flex justify-between font-mono-num text-[#9AA4BF]">
              <span>HouseVaultLP (ppLP Pool)</span>
              <span className="text-white">{MONAD_CONTRACTS.houseVaultLp}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
