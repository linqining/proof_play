"use client";

import React, { useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  Coins,
  Droplets,
  Loader2,
  ShieldCheck,
  X,
} from "lucide-react";
import { MONAD_CONTRACTS } from "@/config/monad";
import { usePlatform } from "@/context/PlatformContext";

export function DepositWithdrawModal() {
  const {
    depositModalOpen,
    setDepositModalOpen,
    balanceMon,
    monChainBalance,
    walletAddress,
    depositFromMonad,
    withdrawToMonad,
    claimTestnetFaucet,
  } = usePlatform();

  const [tab, setTab] = useState<"deposit" | "withdraw">("deposit");
  const [amount, setAmount] = useState<string>("100");
  const [busy, setBusy] = useState<boolean>(false);
  const [stepIndex, setStepIndex] = useState<number>(0);
  const [stepDetail, setStepDetail] = useState<string>("");
  const [lastTxHash, setLastTxHash] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!depositModalOpen) return null;

  const handleAction = async () => {
    const val = Number(amount);
    if (!Number.isFinite(val) || val <= 0) {
      setErrorMsg("Enter a valid MON amount");
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setLastTxHash(null);
    setStepIndex(1);
    try {
      if (tab === "deposit") {
        const res = await depositFromMonad(val, (step, detail) => {
          setStepIndex(step);
          setStepDetail(detail);
        });
        setLastTxHash(res.txHash);
      } else {
        setStepDetail("Generating RFC-6962 SHA-256 Withdrawal Leaf & Outbox claim...");
        const res = await withdrawToMonad(val);
        setStepIndex(4);
        setStepDetail(`Withdrew ${val} MON via L1Outbox.claim`);
        setLastTxHash(res.txHash);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Transaction failed");
    } finally {
      setBusy(false);
    }
  };

  const STEPS = [
    "1. EIP-1193 Signature & Monad 1.1x Gas Limit",
    "2. MonadBFT Single-Slot Finality (~400ms)",
    "3. L1Bridge DepositInitiated Event Verified",
    "4. Appchain Session Balance Ready (Zero Popups)",
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl bg-[#161B2A] border border-white/15 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 bg-[#121622] border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Coins className="w-5 h-5 text-[#F5A623]" />
            <h2 className="font-display font-bold text-base text-white">
              Monad L1Bridge Cashier
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setDepositModalOpen(false)}
            className="p-1 rounded-lg text-[#9AA4BF] hover:text-white hover:bg-white/5 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="p-4 space-y-4">
          <div className="grid grid-cols-2 gap-1.5 bg-[#0B0D14] p-1 rounded-xl border border-white/[0.06]">
            <button
              type="button"
              onClick={() => {
                setTab("deposit");
                setErrorMsg(null);
              }}
              className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                tab === "deposit"
                  ? "bg-[#F5A623] text-[#0B0D14]"
                  : "text-[#9AA4BF] hover:text-white"
              }`}
            >
              <ArrowDownToLine className="w-3.5 h-3.5" />
              <span>Deposit MON</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab("withdraw");
                setErrorMsg(null);
              }}
              className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                tab === "withdraw"
                  ? "bg-[#6E54FF] text-white"
                  : "text-[#9AA4BF] hover:text-white"
              }`}
            >
              <ArrowUpFromLine className="w-3.5 h-3.5" />
              <span>Withdraw (Outbox)</span>
            </button>
          </div>

          {/* Balances */}
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="p-3 rounded-xl bg-[#0B0D14] border border-white/[0.06]">
              <div className="text-[#9AA4BF] mb-1">Monad L1 Wallet</div>
              <div className="font-mono-num font-bold text-sm text-white">
                {monChainBalance.toFixed(2)}{" "}
                <span className="text-[#F5A623] text-xs">MON</span>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[#0B0D14] border border-[#F5A623]/30">
              <div className="text-[#9AA4BF] mb-1">Instant Play Balance</div>
              <div className="font-mono-num font-bold text-sm text-[#F5A623]">
                {balanceMon.toFixed(2)} <span className="text-xs">MON</span>
              </div>
            </div>
          </div>

          {/* Amount Input */}
          <div>
            <label className="block text-xs font-medium text-[#9AA4BF] mb-1.5">
              Amount (MON · ChainId 10143 / 143)
            </label>
            <div className="flex items-center gap-2 bg-[#0B0D14] border border-white/15 rounded-xl px-3 py-2.5">
              <input
                type="number"
                min="1"
                step="10"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full bg-transparent text-white font-mono-num font-bold text-base focus:outline-none"
              />
              <div className="flex items-center gap-1">
                {[25, 100, 500, 1000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setAmount(String(preset))}
                    className="px-2 py-1 rounded bg-[#1C2336] hover:bg-[#252E47] text-[11px] font-mono-num text-white/90 cursor-pointer"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 4-Step Pipeline Visualizer */}
          <div className="p-3 rounded-xl bg-[#0B0D14]/90 border border-white/[0.06] space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-[#9AA4BF] mb-1">
              <span>L1Bridge Contract</span>
              <span className="font-mono-num text-white/80">
                {MONAD_CONTRACTS.l1Bridge.slice(0, 10)}...
              </span>
            </div>
            {STEPS.map((label, i) => {
              const done = stepIndex > i + 1 || (stepIndex === 4 && i === 3);
              const active = busy && stepIndex === i + 1;
              return (
                <div
                  key={label}
                  className={`flex items-center gap-2 text-xs ${
                    done
                      ? "text-[#12B76A]"
                      : active
                        ? "text-white font-semibold"
                        : "text-[#636D8A]"
                  }`}
                >
                  {done ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#12B76A] shrink-0" />
                  ) : active ? (
                    <Loader2 className="w-3.5 h-3.5 text-[#8A73FF] animate-spin shrink-0" />
                  ) : (
                    <span className="w-3.5 h-3.5 rounded-full border border-current/40 shrink-0" />
                  )}
                  <span>{label}</span>
                </div>
              );
            })}
            {stepDetail ? (
              <div className="pt-1 text-[11px] font-mono-num text-[#00D4FF]">
                {stepDetail}
              </div>
            ) : null}
          </div>

          {errorMsg ? (
            <div className="p-2.5 rounded-lg bg-[#FF4D6D]/15 border border-[#FF4D6D]/40 text-xs text-[#FF4D6D]">
              {errorMsg}
            </div>
          ) : null}

          {lastTxHash ? (
            <div className="p-2.5 rounded-lg bg-[#12B76A]/15 border border-[#12B76A]/40 text-xs text-[#12B76A] flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-semibold">
                <ShieldCheck className="w-4 h-4" />
                Settled on Monad Bridge
              </span>
              <span className="font-mono-num text-[11px]">
                {lastTxHash.slice(0, 10)}...{lastTxHash.slice(-6)}
              </span>
            </div>
          ) : null}

          {/* Primary Submit + Instant Dev Faucet */}
          <div className="flex flex-col gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleAction}
              className={`w-full py-3 rounded-xl font-bold text-sm transition-all cursor-pointer ${
                tab === "deposit"
                  ? "bg-[#F5A623] hover:bg-[#FFB83D] text-[#0B0D14]"
                  : "bg-[#6E54FF] hover:bg-[#826BFF] text-white"
              } disabled:opacity-50`}
            >
              {busy
                ? "Confirming on Monad..."
                : tab === "deposit"
                  ? `Deposit ${amount || "0"} MON via L1Bridge`
                  : `Withdraw ${amount || "0"} MON to ${walletAddress.slice(0, 6)}...`}
            </button>

            <button
              type="button"
              onClick={() => {
                claimTestnetFaucet(500);
                setStepIndex(4);
                setStepDetail("Minted +500.00 Testnet MON to Play Balance!");
              }}
              className="w-full py-2 rounded-xl bg-[#1C2336] hover:bg-[#242D45] border border-white/10 text-xs font-semibold text-[#9AA4BF] hover:text-white flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Droplets className="w-3.5 h-3.5 text-[#00D4FF]" />
              <span>Claim +500 MON Instant Devnet Faucet</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
