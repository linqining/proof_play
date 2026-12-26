"use client";

import React, { useState } from "react";
import { CheckCircle2, Layers, Loader2, ShieldCheck, Zap } from "lucide-react";
import { usePlatform } from "@/context/PlatformContext";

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
        err instanceof Error ? err.message : "Monad epoch settlement failed"
      );
    } finally {
      setSettling(false);
    }
  };

  return (
    <section className="rounded-2xl bg-[#121622] border border-white/[0.07] overflow-hidden">
      {/* Tabs Header */}
      <div className="px-4 py-3 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 bg-[#0B0D14] p-1 rounded-xl border border-white/[0.06]">
          {[
            { id: "all", label: "All Live Bets" },
            { id: "mine", label: "My Bets" },
            { id: "high", label: "High Rollers" },
            {
              id: "monad",
              label: `Monad ZK Batches${pendingRounds > 0 ? ` (${pendingRounds} Queued)` : ""}`,
            },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                tab === t.id
                  ? "bg-[#1C2336] text-white border border-white/15"
                  : "text-[#9AA4BF] hover:text-white"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {engineOnline ? (
            <button
              type="button"
              disabled={settling}
              onClick={handleSettleMonad}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#6E54FF] hover:bg-[#826BFF] text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
              title="Recursively compose all pending round ZK proofs via SYS_VERIFY_DEFERRED and settle onto ProofPlayInbox.sol on Monad"
            >
              {settling ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Zap className="w-3.5 h-3.5" />
              )}
              <span>
                {settling
                  ? "Proving & Settling on Monad..."
                  : `Settle Epoch to Monad (${pendingRounds} Rounds)`}
              </span>
            </button>
          ) : null}

          <div className="hidden sm:flex items-center gap-1.5 text-[11px] text-[#9AA4BF]">
            <span className="w-2 h-2 rounded-full bg-[#12B76A] animate-pulse" />
            <span>
              {monadTxmgrReady
                ? "ProofPlayInbox Live on Monad"
                : "120-bit MagnetarVM ZK"}
            </span>
          </div>
        </div>
      </div>

      {settleErr ? (
        <div className="px-4 py-2 bg-[#FF4D6D]/15 text-[#FF4D6D] text-xs font-mono-num">
          {settleErr}
        </div>
      ) : null}

      {/* Table Body */}
      {tab !== "monad" ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.05] text-[11px] uppercase tracking-wider text-[#636D8A]">
                <th className="py-2.5 px-4">Game</th>
                <th className="py-2.5 px-3">Player</th>
                <th className="py-2.5 px-3">Wager</th>
                <th className="py-2.5 px-3">Multiplier</th>
                <th className="py-2.5 px-3">Payout</th>
                <th className="py-2.5 px-4 text-right">ZK Proof Receipt</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.04] text-xs">
              {filteredReceipts.slice(0, 12).map((r) => (
                <tr
                  key={r.id}
                  className="hover:bg-white/[0.025] transition-colors"
                >
                  <td className="py-2.5 px-4 font-semibold text-white">
                    <div className="flex items-center gap-2">
                      <span>{r.gameName}</span>
                      <span className="text-[10px] font-mono-num text-[#636D8A]">
                        {r.id}
                      </span>
                    </div>
                  </td>
                  <td className="py-2.5 px-3 font-mono-num text-[#9AA4BF]">
                    {r.player}
                  </td>
                  <td className="py-2.5 px-3 font-mono-num text-[#F5A623]">
                    {r.wagerMon.toFixed(2)} MON
                  </td>
                  <td className="py-2.5 px-3 font-mono-num font-bold text-[#00D4FF]">
                    {r.multiplier.toFixed(2)}x
                  </td>
                  <td
                    className={`py-2.5 px-3 font-mono-num font-bold ${
                      r.payoutMon > r.wagerMon
                        ? "text-[#F5A623]"
                        : "text-[#636D8A]"
                    }`}
                  >
                    {r.payoutMon.toFixed(2)} MON
                  </td>
                  <td className="py-2.5 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => inspectReceipt(r)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#12B76A]/[0.13] hover:bg-[#12B76A]/25 border border-[#12B76A]/35 text-[#12B76A] text-[11px] font-bold transition-colors cursor-pointer"
                    >
                      {r.wasmVerified ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>WASM OK · {r.wasmVerifyMs}ms</span>
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="w-3.5 h-3.5" />
                          <span>Verify ZK · {r.proveTimeMs}ms</span>
                        </>
                      )}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        /* Monad Epoch Checkpoints Table */
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.05] text-[11px] uppercase tracking-wider text-[#636D8A]">
                <th className="py-2.5 px-4">Epoch</th>
                <th className="py-2.5 px-3">Composed Rounds</th>
                <th className="py-2.5 px-3">Post State Root (SHA-256)</th>
                <th className="py-2.5 px-3">Monad Tx Hash</th>
                <th className="py-2.5 px-3">ZK Prove</th>
                <th className="py-2.5 px-4 text-right">Monad Finality</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.04] text-xs">
              {checkpoints.map((cp) => (
                <tr
                  key={`${cp.epochHeight}-${cp.monadTxHash}`}
                  className="hover:bg-white/[0.025]"
                >
                  <td className="py-2.5 px-4 font-mono-num font-bold text-white flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-[#8A73FF]" />#
                    {cp.epochHeight}
                  </td>
                  <td className="py-2.5 px-3 font-mono-num text-[#00D4FF]">
                    {cp.foldedProofs} rounds
                  </td>
                  <td className="py-2.5 px-3 font-mono-num text-[#9AA4BF]">
                    {cp.postStateRoot.slice(0, 12)}...
                    {cp.postStateRoot.slice(-6)}
                  </td>
                  <td className="py-2.5 px-3 font-mono-num text-white/85">
                    {cp.monadTxHash.slice(0, 12)}...{cp.monadTxHash.slice(-6)}
                  </td>
                  <td className="py-2.5 px-3 font-mono-num text-[#9AA4BF]">
                    {cp.recursionTimeMs} ms
                  </td>
                  <td className="py-2.5 px-4 text-right">
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#12B76A]/15 border border-[#12B76A]/35 text-[#12B76A] font-mono-num text-[11px] font-bold">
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
