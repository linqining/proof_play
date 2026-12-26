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
    (userLpShares * lpSharePriceMon).toFixed(2),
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
      <div className="pp-panel pp-ledger-grid rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1.5 max-w-2xl">
          <div
            style={{
              backgroundColor: "var(--semantic-verified-bg)",
              borderColor: "var(--semantic-verified-border)",
              color: "var(--semantic-verified)",
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-bold"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>
              Solvency &amp; Supply Conservation Enforced in guest-rollup-batch
            </span>
          </div>
          <h1 className="font-display font-extrabold text-2xl text-[var(--text-primary)] flex items-center gap-2">
            <Vault
              style={{ color: "var(--semantic-gold)" }}
              className="w-6 h-6"
            />
            House Liquidity Vault (ppLP) &amp; $PPLAY Flywheel
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Underwrite ProofPlay Originals and 1000x Futures on Monad with
            Kelly-capped single-round exposure (1.5% max net payout) and
            automated $PPLAY buyback &amp; burn.
          </p>
        </div>

        <div className="text-left sm:text-right w-full sm:w-auto pt-3 sm:pt-0 border-t sm:border-t-0 border-[var(--border-subtle)]">
          <div className="text-xs text-[var(--text-secondary)]">
            Total House Bankroll
          </div>
          <div
            style={{ color: "var(--semantic-gold)" }}
            className="font-display font-extrabold text-3xl font-mono-num"
          >
            {Math.round(vaultTvlMon).toLocaleString()} MON
          </div>
          <div
            style={{ color: "var(--semantic-verified)" }}
            className="text-xs font-mono-num font-semibold"
          >
            {vaultApy}% Real Yield APY · 1 ppLP = {lpSharePriceMon.toFixed(4)}{" "}
            MON
          </div>
        </div>
      </div>

      {/* Main Grid: Stake/Redeem ppLP + $PPLAY Tokenomics Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Stake / Redeem Card */}
        <div className="lg:col-span-5 pp-panel rounded-2xl p-5 space-y-4">
          <div className="pp-well grid grid-cols-2 gap-1.5 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setMode("stake")}
              className={`py-2 rounded-lg text-xs font-bold cursor-pointer transition-all ${
                mode === "stake"
                  ? "pp-btn-gold"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              Stake MON → ppLP
            </button>
            <button
              type="button"
              onClick={() => setMode("unstake")}
              className={`py-2 rounded-lg text-xs font-bold cursor-pointer transition-all ${
                mode === "unstake"
                  ? "pp-btn-primary"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              Redeem ppLP → MON
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="pp-well p-3 rounded-xl">
              <div className="text-[var(--text-secondary)]">
                Your ppLP Shares
              </div>
              <div className="font-mono-num font-bold text-sm text-[var(--text-primary)] mt-0.5">
                {userLpShares.toLocaleString()} ppLP
              </div>
            </div>
            <div
              style={{ borderColor: "var(--semantic-gold-border)" }}
              className="pp-well p-3 rounded-xl border"
            >
              <div className="text-[var(--text-secondary)]">
                Your Share Value
              </div>
              <div
                style={{ color: "var(--semantic-gold)" }}
                className="font-mono-num font-bold text-sm mt-0.5"
              >
                {userVaultValueMon.toLocaleString()} MON
              </div>
            </div>
          </div>

          <div>
            <div className="flex justify-between text-xs text-[var(--text-secondary)] mb-1.5">
              <span>
                {mode === "stake"
                  ? "Stake Amount (MON)"
                  : "Redeem Shares (ppLP)"}
              </span>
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
              className="pp-well w-full rounded-xl px-3 py-2.5 font-mono-num font-bold text-base text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)]"
            />
          </div>

          <button
            type="button"
            onClick={handleSubmit}
            className={`w-full py-3.5 rounded-xl font-display font-extrabold text-sm cursor-pointer ${
              mode === "stake" ? "pp-btn-gold" : "pp-btn-primary"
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
              className="pp-receipt w-full p-3 rounded-xl text-xs font-bold flex items-center justify-between cursor-pointer"
            >
              <span
                style={{ color: "var(--receipt-verified)" }}
                className="flex items-center gap-1.5"
              >
                <ShieldCheck className="w-4 h-4" />
                Vault Transition {lastReceipt.id}
              </span>
              <span className="font-mono-num text-[var(--receipt-fg)]">
                Verify in WASM →
              </span>
            </button>
          ) : null}
        </div>

        {/* Right: Kelly Risk Engine & $PPLAY Buyback-and-Burn */}
        <div className="lg:col-span-7 pp-panel rounded-2xl p-5 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="font-display font-bold text-base text-[var(--text-primary)] flex items-center gap-2">
              <Flame
                style={{ color: "var(--semantic-danger)" }}
                className="w-4 h-4"
              />
              $PPLAY Revenue Allocation &amp; Buyback-and-Burn
            </h2>
            <span className="font-mono-num text-xs text-[var(--text-secondary)]">
              $PPLAY = ${pplayPriceUsd}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="pp-well p-3.5 rounded-xl">
              <div className="text-[11px] text-[var(--text-secondary)]">
                Total $PPLAY Burned
              </div>
              <div className="font-mono-num font-bold text-lg text-[var(--text-primary)] mt-1">
                {Math.round(pplayBurned).toLocaleString()}
              </div>
              <div
                style={{ color: "var(--semantic-danger)" }}
                className="text-[10px] font-mono-num mt-0.5"
              >
                ${Math.round(pplayBurned * pplayPriceUsd).toLocaleString()} USD
                Retired
              </div>
            </div>
            <div className="pp-well p-3.5 rounded-xl">
              <div className="text-[11px] text-[var(--text-secondary)]">
                Kelly Max Win Cap
              </div>
              <div
                style={{ color: "var(--semantic-gold)" }}
                className="font-mono-num font-bold text-lg mt-1"
              >
                {kellyMaxPayoutMon.toLocaleString()} MON
              </div>
              <div
                style={{ color: "var(--semantic-verified)" }}
                className="text-[10px] mt-0.5 flex items-center gap-1"
              >
                <Lock className="w-3 h-3" /> 1.50% TVL Hard Circuit Limit
              </div>
            </div>
            <div className="pp-well p-3.5 rounded-xl">
              <div className="text-[11px] text-[var(--text-secondary)]">
                Epoch Settlement
              </div>
              <div className="font-mono-num font-bold text-lg text-[var(--text-primary)] mt-1">
                ProofPlayInbox
              </div>
              <div className="text-[10px] text-[var(--text-muted)] mt-0.5">
                Monad Groth16 ~220k Gas
              </div>
            </div>
          </div>

          {/* Transparent Fee Waterfall */}
          <div className="space-y-2.5 pt-2">
            <div className="text-xs font-bold text-[var(--text-primary)]">
              On-Chain Fee &amp; House Edge Distribution (Proven per Epoch)
            </div>
            {[
              {
                label: "50% → ppLP House Vault Auto-Compounding Yield",
                pct: 50,
                fill: "var(--semantic-gold)",
              },
              {
                label:
                  "20% → Real-Time $PPLAY Market Buyback & Permanent Burn",
                pct: 20,
                fill: "var(--semantic-danger)",
              },
              {
                label: "15% → Instant Player VIP Rakeback & Race Prizes",
                pct: 15,
                fill: "var(--brand-primary)",
              },
              {
                label: "15% → Protocol Prover & Anti-Abort Insurance Reserve",
                pct: 15,
                fill: "var(--semantic-verified)",
              },
            ].map((bar) => (
              <div key={bar.label} className="space-y-1">
                <div className="flex justify-between text-xs text-[var(--text-secondary)]">
                  <span>{bar.label}</span>
                  <span className="font-mono-num font-bold text-[var(--text-primary)]">
                    {bar.pct}%
                  </span>
                </div>
                <div className="pp-well h-2.5 rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${bar.pct}%`, backgroundColor: bar.fill }}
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
