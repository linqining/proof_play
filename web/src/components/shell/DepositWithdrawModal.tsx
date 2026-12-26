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
        setStepDetail(
          "Generating RFC-6962 SHA-256 Withdrawal Leaf & Outbox claim...",
        );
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
    "4. Session Play Balance Credited",
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4">
      <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-t-2xl sm:rounded-xl pp-panel border-[var(--border-strong)] shadow-2xl">
        <div className="px-5 py-4 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Coins className="w-5 h-5 text-[var(--semantic-gold)]" />
            <h2 className="font-display font-bold text-base text-[var(--text-primary)]">
              ProofPlay Cashier · Monad L1Bridge
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setDepositModalOpen(false)}
            className="p-1 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 pb-safe-sheet space-y-4">
          <div className="grid grid-cols-2 gap-1.5 pp-well p-1 rounded-lg">
            <button
              type="button"
              onClick={() => {
                setTab("deposit");
                setErrorMsg(null);
              }}
              className={`flex items-center justify-center gap-1.5 py-2 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                tab === "deposit"
                  ? "pp-btn-gold"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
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
              className={`flex items-center justify-center gap-1.5 py-2 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                tab === "withdraw"
                  ? "pp-btn-primary"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <ArrowUpFromLine className="w-3.5 h-3.5" />
              <span>Withdraw (Outbox)</span>
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="p-3 rounded-lg pp-well">
              <div className="text-[var(--text-secondary)] mb-1">Monad L1 Wallet</div>
              <div className="font-mono-num font-bold text-sm text-[var(--text-primary)]">
                {monChainBalance.toFixed(2)}{" "}
                <span className="text-[var(--semantic-gold)] text-xs">MON</span>
              </div>
            </div>
            <div className="p-3 rounded-lg pp-well border-[var(--semantic-gold-border)]">
              <div className="text-[var(--text-secondary)] mb-1">Play Balance</div>
              <div className="font-mono-num font-bold text-sm text-[var(--semantic-gold)]">
                {balanceMon.toFixed(2)} <span className="text-xs">MON</span>
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Amount (MON · ChainId 10143)
            </label>
            <div className="pp-well rounded-lg px-3 py-2.5 space-y-2">
              <input
                type="number"
                min="1"
                step="10"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full bg-transparent text-[var(--text-primary)] font-mono-num font-bold text-base focus:outline-none"
              />
              <div className="grid grid-cols-4 gap-1.5">
                {[25, 100, 500, 1000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setAmount(String(preset))}
                    className="py-1 rounded pp-btn-secondary text-[11px] font-mono-num cursor-pointer"
                  >
                    +{preset}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="p-3 rounded-lg pp-well space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)] mb-1">
              <span>L1Bridge Contract</span>
              <span className="font-mono-num text-[var(--text-primary)]">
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
                      ? "text-[var(--semantic-verified)]"
                      : active
                        ? "text-[var(--text-primary)] font-semibold"
                        : "text-[var(--text-muted)]"
                  }`}
                >
                  {done ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-[var(--semantic-verified)] shrink-0" />
                  ) : active ? (
                    <Loader2 className="w-3.5 h-3.5 text-[var(--brand-accent)] animate-spin shrink-0" />
                  ) : (
                    <span className="w-3.5 h-3.5 rounded-full border border-current/40 shrink-0" />
                  )}
                  <span>{label}</span>
                </div>
              );
            })}
            {stepDetail ? (
              <div className="pt-1 text-[11px] font-mono-num text-[var(--brand-accent)]">
                {stepDetail}
              </div>
            ) : null}
          </div>

          {errorMsg ? (
            <div className="p-2.5 rounded-lg bg-[var(--semantic-danger)]/15 border border-[var(--semantic-danger)]/40 text-xs text-[var(--semantic-danger)]">
              {errorMsg}
            </div>
          ) : null}

          {lastTxHash ? (
            <div className="p-2.5 rounded-lg bg-[var(--semantic-verified-bg)] border border-[var(--semantic-verified-border)] text-xs text-[var(--semantic-verified)] flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-semibold">
                <ShieldCheck className="w-4 h-4" />
                Settled on Monad Bridge
              </span>
              <span className="font-mono-num text-[11px]">
                {lastTxHash.slice(0, 10)}...{lastTxHash.slice(-6)}
              </span>
            </div>
          ) : null}

          <div className="flex flex-col gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleAction}
              className={`w-full py-3 rounded-lg font-bold text-sm cursor-pointer disabled:opacity-50 ${
                tab === "deposit" ? "pp-btn-gold" : "pp-btn-primary"
              }`}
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
              className="w-full py-2 rounded-lg pp-btn-secondary text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Droplets className="w-3.5 h-3.5 text-[var(--brand-accent)]" />
              <span>Claim +500 MON Instant Devnet Faucet</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
