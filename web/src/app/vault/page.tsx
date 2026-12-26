"use client";

import React, { useState } from "react";
import { Flame, Lock, ShieldCheck, Vault } from "lucide-react";
import { usePlatform } from "@/context/PlatformContext";
import { ProofReceipt } from "@/lib/cryptoEngine";

export default function HouseVaultPage() {
  const {
    balanceMon,
    vaultTvlMon,
    vaultApy,
    userLpShares,
    lpSharePriceMon,
    kellyMaxPayoutMon,
    pplayBurned,
    pplayPriceUsd,
    stakeHouseVault,
    unstakeHouseVault,
    inspectReceipt,
  } = usePlatform();

  const [mode, setMode] = useState<"stake" | "unstake">("stake");
  const [amount, setAmount] = useState<string>("250");
  const [lastReceipt, setLastReceipt] = useState<ProofReceipt | null>(null);

  const userVaultValueMon = Number(
    (userLpShares * lpSharePriceMon).toFixed(2)
  );

  const handleSubmit = async () => {
    const val = Number(amount);
    if (!Number.isFinite(val) || val <= 0) return;
    if (mode === "stake") {
      if (val > balanceMon) return;
      const r = await stakeHouseVault(val);
      setLastReceipt(r);
    } else {
      if (val > userLpShares) return;
      const r = await unstakeHouseVault(val);
      setLastReceipt(r);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="rounded-2xl bg-gradient-to-r from-[#261D10] via-[#171B2A] to-[#121622] border border-[#F5A623]/35 p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1.5 max-w-2xl">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#12B76A]/15 border border-[#12B76A]/35 text-[#12B76A] text-[11px] font-bold">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Solvency & Supply Conservation Enforced in guest-rollup-batch</span>
          </div>
          <h1 className="font-display font-extrabold text-2xl text-white flex items-center gap-2">
            <Vault className="w-6 h-6 text-[#F5A623]" />
            House Liquidity Vault (ppLP) & $PPLAY Flywheel
          </h1>
          <p className="text-xs text-[#9AA4BF]">
            Be the House on Monad. Provide MON liquidity backing Originals and
            1000x Futures with Kelly-capped single-round exposure (1.5% max net
            payout) and real-time $PPLAY buyback &amp; burn.
          </p>
        </div>

        <div className="text-right">
          <div className="text-xs text-[#9AA4BF]">Total House Bankroll</div>
          <div className="font-display font-extrabold text-3xl font-mono-num text-[#F5A623]">
            {vaultTvlMon.toLocaleString()} MON
          </div>
          <div className="text-xs font-mono-num text-[#14B8A6]">
            {vaultApy}% Real Yield APY · 1 ppLP = {lpSharePriceMon.toFixed(4)} MON
          </div>
        </div>
      </div>

      {/* Main Grid: Stake/Redeem ppLP + $PPLAY Tokenomics Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Stake / Redeem Card */}
        <div className="lg:col-span-5 rounded-2xl bg-[#161B2A] border border-white/[0.08] p-5 space-y-4">
          <div className="grid grid-cols-2 gap-1.5 bg-[#0B0D14] p-1 rounded-xl border border-white/[0.06]">
            <button
              type="button"
              onClick={() => setMode("stake")}
              className={`py-2 rounded-lg text-xs font-bold cursor-pointer ${
                mode === "stake"
                  ? "bg-[#F5A623] text-[#0B0D14]"
                  : "text-[#9AA4BF] hover:text-white"
              }`}
            >
              Stake MON → ppLP
            </button>
            <button
              type="button"
              onClick={() => setMode("unstake")}
              className={`py-2 rounded-lg text-xs font-bold cursor-pointer ${
                mode === "unstake"
                  ? "bg-[#6E54FF] text-white"
                  : "text-[#9AA4BF] hover:text-white"
              }`}
            >
              Redeem ppLP → MON
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="p-3 rounded-xl bg-[#0B0D14]">
              <div className="text-[#9AA4BF]">Your ppLP Shares</div>
              <div className="font-mono-num font-bold text-sm text-white mt-0.5">
                {userLpShares.toLocaleString()} ppLP
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[#0B0D14] border border-[#F5A623]/25">
              <div className="text-[#9AA4BF]">Your Share Value</div>
              <div className="font-mono-num font-bold text-sm text-[#F5A623] mt-0.5">
                {userVaultValueMon.toLocaleString()} MON
              </div>
            </div>
          </div>

          <div>
            <div className="flex justify-between text-xs text-[#9AA4BF] mb-1.5">
              <span>{mode === "stake" ? "Stake Amount (MON)" : "Redeem Shares (ppLP)"}</span>
              <span className="font-mono-num">
                Max:{" "}
                {mode === "stake"
                  ? `${balanceMon.toFixed(2)} MON`
                  : `${userLpShares.toFixed(2)} ppLP`}
              </span>
            </div>
            <input
              type="number"
              min="1"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full bg-[#0B0D14] border border-white/15 rounded-xl px-3 py-2.5 font-mono-num font-bold text-base text-white focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={handleSubmit}
            className={`w-full py-3.5 rounded-xl font-display font-extrabold text-sm cursor-pointer ${
              mode === "stake"
                ? "bg-[#F5A623] hover:bg-[#FFB73B] text-[#0B0D14]"
                : "bg-[#6E54FF] hover:bg-[#826BFF] text-white"
            }`}
          >
            {mode === "stake"
              ? `Stake ${amount || "0"} MON into House Vault`
              : `Redeem ${amount || "0"} ppLP Shares`}
          </button>

          {lastReceipt ? (
            <button
              type="button"
              onClick={() => inspectReceipt(lastReceipt)}
              className="w-full p-2.5 rounded-xl bg-[#12B76A]/15 border border-[#12B76A]/35 text-[#12B76A] text-xs font-bold flex items-center justify-between cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4" />
                Vault Transition {lastReceipt.id}
              </span>
              <span className="font-mono-num">Verify in WASM →</span>
            </button>
          ) : null}
        </div>

        {/* Right: Kelly Risk Engine & Rollbit-Style $PPLAY Buyback-and-Burn */}
        <div className="lg:col-span-7 rounded-2xl bg-[#121622] border border-white/[0.08] p-5 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="font-display font-bold text-base text-white flex items-center gap-2">
              <Flame className="w-4 h-4 text-[#FF4D6D]" />
              $PPLAY Revenue Allocation &amp; Buyback-and-Burn
            </h2>
            <span className="font-mono-num text-xs text-[#9AA4BF]">
              $PPLAY = ${pplayPriceUsd}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl bg-[#0B0D14] border border-white/[0.06]">
              <div className="text-[11px] text-[#9AA4BF]">Total $PPLAY Burned</div>
              <div className="font-mono-num font-bold text-lg text-white mt-1">
                {Math.round(pplayBurned).toLocaleString()}
              </div>
              <div className="text-[10px] font-mono-num text-[#FF4D6D] mt-0.5">
                ${Math.round(pplayBurned * pplayPriceUsd).toLocaleString()} USD Retired
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-[#0B0D14] border border-white/[0.06]">
              <div className="text-[11px] text-[#9AA4BF]">Kelly Max Win Cap</div>
              <div className="font-mono-num font-bold text-lg text-[#F5A623] mt-1">
                {kellyMaxPayoutMon.toLocaleString()} MON
              </div>
              <div className="text-[10px] text-[#12B76A] mt-0.5 flex items-center gap-1">
                <Lock className="w-3 h-3" /> 1.50% TVL Hard Circuit Limit
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-[#0B0D14] border border-white/[0.06]">
              <div className="text-[11px] text-[#9AA4BF]">Epoch Settlement</div>
              <div className="font-mono-num font-bold text-lg text-[#8A73FF] mt-1">
                ProofPlayInbox
              </div>
              <div className="text-[10px] text-[#9AA4BF] mt-0.5">
                Monad Groth16 ~220k Gas
              </div>
            </div>
          </div>

          {/* Transparent Fee Waterfall */}
          <div className="space-y-2.5 pt-2">
            <div className="text-xs font-bold text-white">
              On-Chain Fee &amp; House Edge Distribution (Proven per Epoch)
            </div>
            {[
              {
                label: "50% → ppLP House Vault Auto-Compounding Yield",
                pct: 50,
                color: "bg-[#F5A623]",
              },
              {
                label: "20% → Real-Time $PPLAY Market Buyback & Permanent Burn",
                pct: 20,
                color: "bg-[#FF4D6D]",
              },
              {
                label: "15% → Instant Player VIP Rakeback & Race Prizes",
                pct: 15,
                color: "bg-[#6E54FF]",
              },
              {
                label: "15% → Protocol Prover & Insurance Reserve",
                pct: 15,
                color: "bg-[#00D4FF]",
              },
            ].map((bar) => (
              <div key={bar.label} className="space-y-1">
                <div className="flex justify-between text-xs text-[#C7D0E8]">
                  <span>{bar.label}</span>
                  <span className="font-mono-num font-bold">{bar.pct}%</span>
                </div>
                <div className="h-2 rounded-full bg-[#0B0D14] overflow-hidden">
                  <div
                    className={`h-full ${bar.color}`}
                    style={{ width: `${bar.pct}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
