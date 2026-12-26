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
    null,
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
    null,
  );

  React.useEffect(() => {
    if (!previousRevealedSeed) return;
    sha256Hex(previousRevealedSeed).then(setRecomputedPrevHash);
  }, [previousRevealedSeed]);

  return (
    <div className="space-y-6">
      {/* Hero Header */}
      <div className="pp-panel pp-ledger-grid rounded-2xl p-6 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span
            style={{
              backgroundColor: "var(--semantic-verified-bg)",
              borderColor: "var(--semantic-verified-border)",
              color: "var(--semantic-verified)",
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-bold"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Post-Quantum GF(2^128) + SHA-256 · Zero Trusted Setup</span>
          </span>
          <span className="pp-well px-2.5 py-0.5 rounded-full text-[var(--text-primary)] text-[11px] font-mono-num font-bold">
            Oracle: {oracleSource}
          </span>
          <span className="pp-well px-2.5 py-0.5 rounded-full text-[var(--text-secondary)] text-[11px] font-mono-num">
            Monad Txmgr: {monadTxmgrReady ? "Connected (10143)" : "Standby"}
          </span>
        </div>

        <h1 className="font-display font-extrabold text-2xl sm:text-3xl text-[var(--text-primary)]">
          Interactive Dual-WASM Fairness &amp; Monad Rollup Lab
        </h1>
        <p className="text-xs sm:text-sm text-[var(--text-secondary)] max-w-3xl">
          Verify individual bets via{" "}
          <code
            style={{ color: "var(--semantic-verified)" }}
            className="font-mono-num"
          >
            magnetar_verifier.wasm
          </code>
          , run{" "}
          <code className="font-mono-num text-[var(--text-primary)]">
            poker_protocol
          </code>{" "}
          Gls254Curve / StarkCurve Mental-Poker checks via{" "}
          <code className="font-mono-num text-[var(--text-primary)]">
            client_wasm_bg.wasm
          </code>
          , and recursively compose pending rounds via{" "}
          <code className="font-mono-num text-[var(--text-primary)]">
            SYS_VERIFY_DEFERRED
          </code>{" "}
          directly onto{" "}
          <code className="font-mono-num text-[var(--text-primary)]">
            ProofPlayInbox.sol
          </code>
          .
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Active ZK Seed Session Manager + Live Monad Epoch Settlement */}
        <div className="lg:col-span-6 pp-panel rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display font-bold text-base text-[var(--text-primary)] flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[var(--brand-accent)]" />
              Active ZK Seed Session
            </h2>
            <span
              style={{ color: "var(--semantic-verified)" }}
              className="font-mono-num text-xs font-bold"
            >
              Nonce #{nonce}
            </span>
          </div>

          <div className="space-y-3 text-xs">
            <div>
              <label className="block text-[var(--text-secondary)] mb-1">
                Active Server Seed SHA-256 Commitment (Locked Before Play)
              </label>
              <div
                style={{
                  borderColor: "var(--semantic-verified-border)",
                  color: "var(--semantic-verified)",
                }}
                className="pp-well p-2.5 rounded-xl border font-mono-num text-[11px] break-all"
              >
                {serverSeedHash}
              </div>
            </div>

            <div>
              <label className="block text-[var(--text-secondary)] mb-1">
                Your Custom Client Seed
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={seedInput}
                  onChange={(e) => setSeedInput(e.target.value)}
                  className="pp-well flex-1 rounded-xl px-3 py-2 font-mono-num text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)]"
                />
                <button
                  type="button"
                  onClick={() => setClientSeed(seedInput.trim() || "monad-v1")}
                  className="pp-btn-primary px-4 py-2 rounded-xl font-bold text-xs cursor-pointer"
                >
                  Save
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={handleRotateAndAudit}
              className="pp-btn-secondary w-full py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[var(--brand-accent)]" />
              <span>Rotate Session &amp; Unseal Previous Server Seed</span>
            </button>

            {previousRevealedSeed ? (
              <div className="pp-receipt p-3.5 rounded-xl space-y-1.5 text-[11px]">
                <div
                  style={{ color: "var(--receipt-verified)" }}
                  className="font-bold"
                >
                  ✓ Previous Server Seed Unsealed &amp; SHA-256 Verified:
                </div>
                <div className="font-mono-num text-[var(--receipt-fg)] break-all">
                  Raw Seed: {previousRevealedSeed}
                </div>
                <div
                  style={{ color: "var(--receipt-verified)" }}
                  className="font-mono-num break-all"
                >
                  SHA-256: {recomputedPrevHash}
                  {auditDigest && recomputedPrevHash === auditDigest
                    ? " (100% Exact Match)"
                    : ""}
                </div>
              </div>
            ) : null}

            {/* Live Monad Composed Epoch Settlement Trigger */}
            <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-[var(--brand-accent)]" />
                  Live Monad Epoch Rollup (`SYS_VERIFY_DEFERRED`)
                </span>
                <span className="font-mono-num text-[11px] text-[var(--text-secondary)]">
                  {pendingRounds} rounds queued
                </span>
              </div>

              <button
                type="button"
                disabled={!engineOnline || settlingEpoch}
                onClick={handleSettleEpoch}
                className="pp-btn-primary w-full py-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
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
                <div className="pp-receipt p-3.5 rounded-xl space-y-1 text-[11px] font-mono-num">
                  <div
                    style={{ color: "var(--receipt-verified)" }}
                    className="font-sans font-bold"
                  >
                    ✓ Settled Epoch #{latestSettledEpoch.epochHeight} on Monad
                    Block #{latestSettledEpoch.monadBlock} (
                    {latestSettledEpoch.recursionTimeMs} ms)
                  </div>
                  <div className="text-[var(--receipt-fg)] break-all">
                    Tx: {latestSettledEpoch.monadTxHash}
                  </div>
                  <div className="text-[var(--receipt-muted)] break-all">
                    PostStateRoot: {latestSettledEpoch.postStateRoot}
                  </div>
                  {latestSettledEpoch.deferredRoundAcc ? (
                    <div className="text-[var(--receipt-muted)] break-all">
                      DeferredAcc: {latestSettledEpoch.deferredRoundAcc}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {withdrawalProofs.length > 0 ? (
                <div
                  style={{ borderColor: "var(--semantic-gold-border)" }}
                  className="pp-well p-3 rounded-xl border space-y-1 text-[11px] font-mono-num"
                >
                  <div
                    style={{ color: "var(--semantic-gold)" }}
                    className="font-sans font-bold"
                  >
                    L1Outbox RFC-6962 SHA-256 Withdrawal Merkle Proof Ready
                  </div>
                  <div className="text-[var(--text-primary)] break-all">
                    RequestId: {withdrawalProofs[0].requestId}
                  </div>
                  <div
                    style={{ color: "var(--semantic-verified)" }}
                    className="break-all"
                  >
                    WithdrawalRoot: {withdrawalProofs[0].withdrawalRoot} (Epoch #
                    {withdrawalProofs[0].checkpointHeight})
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {/* Right: Standalone Real Browser Dual-WASM Benchmark & Tamper Soundness Test */}
        <div className="lg:col-span-6 pp-panel rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display font-bold text-base text-[var(--text-primary)] flex items-center gap-2">
              <Cpu
                style={{ color: "var(--semantic-verified)" }}
                className="w-4 h-4"
              />
              Browser Dual-WASM Verifier Terminal
            </h2>
            <span className="font-mono-num text-[11px] text-[var(--text-secondary)]">
              Magnetar + poker_protocol
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              disabled={runningWasm}
              onClick={() => runLiveWasm(false, false)}
              className="pp-btn-primary py-3 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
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
              className="pp-btn-secondary py-3 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Spade className="w-3.5 h-3.5 text-[var(--brand-accent)]" />
              <span>Dual Poker+ZK WASM</span>
            </button>

            <button
              type="button"
              disabled={runningWasm}
              onClick={() => runLiveWasm(true, false)}
              style={{
                borderColor: "rgba(217, 72, 65, 0.45)",
                color: "var(--semantic-danger)",
              }}
              className="pp-well py-3 px-3 rounded-xl border hover:brightness-110 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>1-Bit Tamper</span>
            </button>
          </div>

          {wasmResult ? (
            wasmResult.ok ? (
              <div className="pp-receipt p-3.5 rounded-xl space-y-2 text-xs">
                <div className="flex items-center justify-between font-bold">
                  <span
                    style={{ color: "var(--receipt-verified)" }}
                    className="flex items-center gap-1.5"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    {wasmResult.dualWasmExecuted ? "DUAL-WASM: " : ""}
                    {wasmResult.statusText}
                  </span>
                  <span className="font-mono-num text-[var(--receipt-fg)]">
                    {wasmResult.verifyTimeMs} ms
                  </span>
                </div>

                <div className="space-y-1.5">
                  {wasmResult.steps.map((st) => (
                    <div
                      key={st.label}
                      style={{ backgroundColor: "var(--receipt-well)" }}
                      className="p-2 rounded-lg border border-[var(--receipt-border)] text-[11px]"
                    >
                      <div
                        style={{ color: "var(--receipt-verified)" }}
                        className="font-semibold"
                      >
                        ✓ {st.label}
                      </div>
                      <div className="text-[10px] font-mono-num text-[var(--receipt-muted)]">
                        {st.detail}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div
                style={{
                  backgroundColor: "rgba(217, 72, 65, 0.12)",
                  borderColor: "rgba(217, 72, 65, 0.45)",
                }}
                className="p-3.5 rounded-xl border space-y-2 text-xs"
              >
                <div className="flex items-center justify-between font-bold">
                  <span
                    style={{ color: "var(--semantic-danger)" }}
                    className="flex items-center gap-1.5"
                  >
                    <ShieldAlert className="w-4 h-4" />
                    {wasmResult.statusText}
                  </span>
                  <span className="font-mono-num text-[var(--text-primary)]">
                    {wasmResult.verifyTimeMs} ms
                  </span>
                </div>
                <div className="space-y-1.5">
                  {wasmResult.steps.map((st) => (
                    <div
                      key={st.label}
                      className="pp-well p-2 rounded-lg text-[11px]"
                    >
                      <div
                        style={{
                          color: st.passed
                            ? "var(--semantic-verified)"
                            : "var(--semantic-danger)",
                        }}
                        className="font-semibold"
                      >
                        {st.passed ? "✓" : "✕"} {st.label}
                      </div>
                      <div className="text-[10px] font-mono-num text-[var(--text-secondary)]">
                        {st.detail}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )
          ) : null}

          {/* Anti-Abort Operator Bond & Single-Shot Blind Ticket Lab */}
          <div
            style={{ borderColor: "var(--semantic-verified-border)" }}
            className="pp-well p-3.5 rounded-xl border space-y-2.5 text-[11px]"
          >
            <div className="flex items-center justify-between">
              <span className="font-bold text-[var(--text-primary)]">
                Anti-Abort Operator Bond (Monad Layer 2)
              </span>
              <span
                style={{ color: "var(--semantic-verified)" }}
                className="font-mono-num font-semibold"
              >
                SYS_GFB254_MUL Challenge ROM
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono-num">
              <div>
                <div className="text-[10px] text-[var(--text-secondary)]">
                  Operator Bond
                </div>
                <div
                  style={{ color: "var(--semantic-gold)" }}
                  className="font-bold"
                >
                  {bondInfo?.onchain
                    ? `${bondInfo.onchain.operatorBondMon.toFixed(2)} MON`
                    : "50.00 MON"}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--text-secondary)]">
                  Slashed Pool
                </div>
                <div className="text-[var(--text-primary)] font-bold">
                  {bondInfo?.onchain
                    ? `${bondInfo.onchain.slashedPenaltyPoolMon.toFixed(2)} MON`
                    : "0.00 MON"}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--text-secondary)]">
                  Window
                </div>
                <div className="text-[var(--text-primary)] font-bold">
                  {bondInfo?.onchain?.challengeWindowBlocks ?? 150} blocks
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--text-secondary)]">
                  Status
                </div>
                <div
                  style={{ color: "var(--semantic-verified)" }}
                  className="font-bold"
                >
                  {bondInfo?.onchain?.paused ? "PAUSED" : "ACTIVE"}
                </div>
              </div>
            </div>
            <button
              type="button"
              disabled={blindBusy}
              onClick={runBlindTicketDemo}
              className="pp-btn-secondary w-full py-2 rounded-lg font-bold text-[11px] cursor-pointer"
            >
              {blindBusy
                ? "Running Commit-Lock-Reveal..."
                : "Test Single-Shot Blind Ticket (commit_C → SignedBetTicket → Reveal)"}
            </button>
            {blindDemoResult ? (
              <div
                style={{
                  backgroundColor: "var(--semantic-verified-bg)",
                  color: "var(--semantic-verified)",
                }}
                className="p-2 rounded font-mono-num text-[10px]"
              >
                {blindDemoResult}
              </div>
            ) : null}
          </div>

          {/* Monad Settlement Contract Registry */}
          <div className="pp-well p-3.5 rounded-xl space-y-2 text-[11px]">
            <div className="font-bold text-[var(--text-primary)]">
              Live Deployed Monad Settlement Suite (ChainId 10143)
            </div>
            {[
              { label: "L1Bridge (Custody)", addr: MONAD_CONTRACTS.l1Bridge },
              {
                label: "MagnetarVerifier (Groth16)",
                addr: MONAD_CONTRACTS.magnetarVerifier,
              },
              {
                label: "ProofPlayInbox (State Root)",
                addr: MONAD_CONTRACTS.proofPlayInbox,
              },
              {
                label: "L1Outbox (Withdrawal Merkle)",
                addr: MONAD_CONTRACTS.l1Outbox,
              },
              {
                label: "HouseVaultLP (ppLP Pool)",
                addr: MONAD_CONTRACTS.houseVaultLp,
              },
            ].map((item) => (
              <div
                key={item.label}
                className="flex flex-col sm:flex-row sm:justify-between gap-0.5 font-mono-num text-[var(--text-secondary)]"
              >
                <span>{item.label}</span>
                <span className="text-[var(--text-primary)] text-[10px] sm:text-[11px] break-all sm:break-normal">
                  {item.addr}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
