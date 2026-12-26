"use client";

import React, { useState } from "react";
import { CheckCircle2, Layers, Loader2, ShieldCheck, Zap } from "lucide-react";
import { usePlatform } from "@/context/PlatformContext";
import { PlayerAvatar } from "@/components/ui/PlayerAvatar";

export function LiveActivityTable() {
  const {
    receipts,
    checkpoints,
    pendingRounds,
    engineOnline,
    monadTxmgrReady,
    settlePendingEpochToMonad,
    walletAddress,
    inspectReceipt,
  } = usePlatform();
  const [tab, setTab] = useState<"all" | "mine" | "high" | "monad">("all");
  const [settling, setSettling] = useState<boolean>(false);
  const [settleErr, setSettleErr] = useState<string | null>(null);

  const shortMe = `${walletAddress.slice(0, 6)}...${walletAddress.slice(-4)}`;
  const filteredReceipts = receipts.filter((r) => {
    if (tab === "mine") return r.player === shortMe;
    if (tab === "high") return r.wagerMon >= 50 || r.payoutMon >= 100;
    return true;
  });

  const handleSettleMonad = async () => {
    setSettling(true);
    setSettleErr(null);
    try {
      await settlePendingEpochToMonad();
      setTab("monad");
    } catch (err) {
      setSettleErr(
        err instanceof Error ? err.message : "Monad epoch settlement failed",
      );
    } finally {
      setSettling(false);
    }
  };

  return (
    <section className="rounded-xl pp-panel overflow-hidden">
      {/* Tabs Header */}
      <div className="px-3 sm:px-4 py-2.5 sm:py-3 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 bg-[var(--bg-surface)]">
        <div className="flex items-center gap-1 pp-well p-1 rounded-lg overflow-x-auto no-scrollbar max-w-full">
          {[
            { id: "all", label: "Live Ledger" },
            { id: "mine", label: "My Rounds" },
            { id: "high", label: "High Rollers" },
            {
              id: "monad",
              label: `Monad Batches${pendingRounds > 0 ? ` (${pendingRounds})` : ""}`,
            },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`px-3 py-1.5 rounded-md text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                tab === t.id
                  ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-strong)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2.5">
          {engineOnline ? (
            <button
              type="button"
              disabled={settling}
              onClick={handleSettleMonad}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg pp-btn-primary text-xs font-bold cursor-pointer disabled:opacity-50"
              title="Recursively compose pending round ZK proofs via SYS_VERIFY_DEFERRED and settle onto ProofPlayInbox.sol on Monad"
            >
              {settling ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Zap className="w-3.5 h-3.5" />
              )}
              <span>
                {settling
                  ? "Proving & Settling..."
                  : `Settle Epoch (${pendingRounds} Rounds)`}
              </span>
            </button>
          ) : null}

          <div className="hidden sm:flex items-center gap-1.5 text-[11px] font-mono-num text-[var(--text-secondary)]">
            <span className="w-2 h-2 rounded-full bg-[var(--semantic-verified)]" />
            <span>
              {monadTxmgrReady
                ? "ProofPlayInbox Live"
                : "120-bit MagnetarVM ZK"}
            </span>
          </div>
        </div>
      </div>

      {settleErr ? (
        <div className="px-4 py-2 bg-[var(--semantic-danger)]/15 text-[var(--semantic-danger)] text-xs font-mono-num">
          {settleErr}
        </div>
      ) : null}

      {/* Table Body */}
      {tab !== "monad" ? (
        <>
          {/* Mobile Tactile Card List (<640px) */}
          <div className="sm:hidden divide-y divide-[var(--border-subtle)]">
            {filteredReceipts.slice(0, 8).map((r) => (
              <div
                key={r.id}
                className="p-3 flex items-center justify-between gap-2.5"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold text-[var(--text-primary)] truncate">
                      {r.gameName}
                    </span>
                    <span className="font-mono-num text-[10px] font-bold text-[var(--text-secondary)]">
                      {r.multiplier.toFixed(2)}x
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] font-mono-num text-[var(--text-muted)]">
                    <PlayerAvatar seed={r.player} size={16} />
                    <span>{r.player}</span>
                    <span>·</span>
                    <span className="text-[var(--semantic-gold)] font-semibold">
                      {r.payoutMon.toFixed(2)} MON
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => inspectReceipt(r)}
                  className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[var(--semantic-verified-bg)] border border-[var(--semantic-verified-border)] text-[var(--semantic-verified)] text-[10px] font-mono-num font-bold cursor-pointer"
                >
                  {r.wasmVerified ? (
                    <>
                      <CheckCircle2 className="w-3 h-3" />
                      <span>VERIFIED</span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-3 h-3" />
                      <span>{r.proveTimeMs}ms</span>
                    </>
                  )}
                </button>
              </div>
            ))}
          </div>

          {/* Desktop/Tablet 6-Column Ledger Table (sm+) */}
          <div className="hidden sm:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-[10px] font-mono-num uppercase tracking-wider text-[var(--text-muted)] bg-[var(--bg-well)]/45">
                <th className="py-2.5 px-4">Game / Round</th>
                <th className="py-2.5 px-3">Player</th>
                <th className="py-2.5 px-3">Wager</th>
                <th className="py-2.5 px-3">Multiplier</th>
                <th className="py-2.5 px-3">Payout</th>
                <th className="py-2.5 px-4 text-right">Round Receipt</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)] text-xs">
              {filteredReceipts.slice(0, 12).map((r) => (
                <tr
                  key={r.id}
                  className="hover:bg-[var(--bg-elevated)]/45 transition-colors"
                >
                  <td className="py-2.5 px-4 font-semibold text-[var(--text-primary)]">
                    <div className="flex items-center gap-2">
                      <span>{r.gameName}</span>
                      <span className="text-[10px] font-mono-num text-[var(--text-muted)]">
                        #{r.id}
                      </span>
                    </div>
                  </td>
                  <td className="py-2.5 px-3 font-mono-num text-[var(--text-secondary)]">
                    <div className="inline-flex items-center gap-2">
                      <PlayerAvatar seed={r.player} size={20} />
                      <span>{r.player}</span>
                    </div>
                  </td>
                  <td className="py-2.5 px-3 font-mono-num text-[var(--semantic-gold)]">
                    {r.wagerMon.toFixed(2)} MON
                  </td>
                  <td className="py-2.5 px-3 font-mono-num font-bold text-[var(--text-primary)]">
                    {r.multiplier.toFixed(2)}x
                  </td>
                  <td
                    className={`py-2.5 px-3 font-mono-num font-bold ${
                      r.payoutMon > r.wagerMon
                        ? "text-[var(--semantic-gold)]"
                        : "text-[var(--text-muted)]"
                    }`}
                  >
                    {r.payoutMon.toFixed(2)} MON
                  </td>
                  <td className="py-2.5 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => inspectReceipt(r)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[var(--semantic-verified-bg)] hover:brightness-110 border border-[var(--semantic-verified-border)] text-[var(--semantic-verified)] text-[11px] font-mono-num font-bold transition-all cursor-pointer"
                    >
                      {r.wasmVerified ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>VERIFIED · {r.wasmVerifyMs}ms</span>
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="w-3.5 h-3.5" />
                          <span>RECEIPT · {r.proveTimeMs}ms</span>
                        </>
                      )}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-[10px] font-mono-num uppercase tracking-wider text-[var(--text-muted)] bg-[var(--bg-well)]/45">
                <th className="py-2.5 px-4">Epoch</th>
                <th className="py-2.5 px-3">Composed Rounds</th>
                <th className="py-2.5 px-3">Post State Root (SHA-256)</th>
                <th className="py-2.5 px-3">Monad Tx Hash</th>
                <th className="py-2.5 px-3">ZK Prove</th>
                <th className="py-2.5 px-4 text-right">Monad Finality</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)] text-xs">
              {checkpoints.map((cp) => (
                <tr
                  key={`${cp.epochHeight}-${cp.monadTxHash}`}
                  className="hover:bg-[var(--bg-elevated)]/45"
                >
                  <td className="py-2.5 px-4 font-mono-num font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-[var(--brand-accent)]" />
                    #{cp.epochHeight}
                  </td>
                  <td className="py-2.5 px-3 font-mono-num text-[var(--text-primary)]">
                    {cp.foldedProofs} rounds
                  </td>
                  <td className="py-2.5 px-3 font-mono-num text-[var(--text-secondary)]">
                    {cp.postStateRoot.slice(0, 12)}...
                    {cp.postStateRoot.slice(-6)}
                  </td>
                  <td className="py-2.5 px-3 font-mono-num text-[var(--text-primary)]">
                    {cp.monadTxHash.slice(0, 12)}...{cp.monadTxHash.slice(-6)}
                  </td>
                  <td className="py-2.5 px-3 font-mono-num text-[var(--text-secondary)]">
                    {cp.recursionTimeMs} ms
                  </td>
                  <td className="py-2.5 px-4 text-right">
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--semantic-verified-bg)] border border-[var(--semantic-verified-border)] text-[var(--semantic-verified)] font-mono-num text-[11px] font-bold">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      {cp.onchainVerified ? "ON-CHAIN · " : ""}Block #
                      {cp.monadBlock}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
