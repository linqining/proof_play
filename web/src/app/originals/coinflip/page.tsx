"use client";

import React, { useState } from "react";
import { Coins, ShieldCheck, Sparkles } from "lucide-react";
import { BrandLogo } from "@/components/ui/BrandLogo";
import { usePlatform } from "@/context/PlatformContext";
import { hmacSha256Bytes, ProofReceipt } from "@/lib/cryptoEngine";
import { playSfx } from "@/lib/soundFx";

export default function CoinflipGamePage() {
  const {
    balanceMon,
    activeServerSeed,
    clientSeed,
    consumeNonce,
    recordGameSettlement,
    inspectReceipt,
  } = usePlatform();

  const [wager, setWager] = useState<string>("15");
  const [choice, setChoice] = useState<"ivory" | "gold">("ivory");
  const [streak, setStreak] = useState<number>(0);
  const [activePot, setActivePot] = useState<number>(0);
  const [lastOutcome, setLastOutcome] = useState<"ivory" | "gold">("ivory");
  const [flipping, setFlipping] = useState<boolean>(false);
  const [flipSeq, setFlipSeq] = useState<number>(0);
  const [lastResultTag, setLastResultTag] = useState<"win" | "loss" | null>(
    null,
  );
  const [lastReceipt, setLastReceipt] = useState<ProofReceipt | null>(null);

  const flipCoin = async () => {
    const bet = streak > 0 ? activePot : Number(wager);
    if (
      !Number.isFinite(bet) ||
      bet <= 0 ||
      (streak === 0 && bet > balanceMon) ||
      flipping
    ) {
      return;
    }

    setFlipping(true);
    setFlipSeq((s) => s + 1);
    playSfx("coin", 1 + Math.min(streak, 6) * 0.06);

    const n = consumeNonce();
    const hmac = await hmacSha256Bytes(
      activeServerSeed,
      `coinflip:${clientSeed}:${n}`,
    );
    const outcome: "ivory" | "gold" = (hmac[0] & 1) === 0 ? "ivory" : "gold";

    await new Promise((r) => setTimeout(r, 420));
    setLastOutcome(outcome);

    if (outcome === choice) {
      const nextStreak = streak + 1;
      const nextPot = Number(
        ((streak === 0 ? Number(wager) : activePot) * 1.98).toFixed(4),
      );
      setStreak(nextStreak);
      setActivePot(nextPot);
      setLastResultTag("win");
      playSfx(
        nextStreak >= 3 ? "bigwin" : "win",
        1 + Math.min(nextStreak, 5) * 0.07,
      );
    } else {
      const baseWager = Number(wager);
      setStreak(0);
      setActivePot(0);
      setLastResultTag("loss");
      playSfx("click", 0.6);
      const receipt = await recordGameSettlement({
        domain: "originals",
        gameKey: "coinflip",
        gameName: "ZK Coinflip Duel",
        wagerMon: baseWager,
        payoutMon: 0,
        multiplier: 0,
        usedNonce: n,
        summaryDetail: `Picked ${choice.toUpperCase()}, coin landed ${outcome.toUpperCase()}`,
      });
      setLastReceipt(receipt);
    }

    setTimeout(() => setFlipping(false), 240);
  };

  const cashoutStreak = async () => {
    if (streak === 0 || activePot <= 0) return;
    const baseWager = Number(wager);
    const mult = Number((activePot / baseWager).toFixed(2));
    playSfx(streak >= 3 ? "bigwin" : "win");
    const receipt = await recordGameSettlement({
      domain: "originals",
      gameKey: "coinflip",
      gameName: "ZK Coinflip Duel",
      wagerMon: baseWager,
      payoutMon: activePot,
      multiplier: mult,
      summaryDetail: `${streak}-win Coinflip streak cashed out @ ${mult}x`,
    });
    setStreak(0);
    setActivePot(0);
    setLastResultTag("win");
    setLastReceipt(receipt);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 flex-wrap">
        <Coins
          style={{ color: "var(--semantic-gold)" }}
          className="w-5 h-5"
        />
        <h1 className="font-display font-extrabold text-xl text-[var(--text-primary)]">
          ZK Streak Coinflip
        </h1>
        <span
          style={{
            backgroundColor: "var(--semantic-verified-bg)",
            borderColor: "var(--semantic-verified-border)",
            color: "var(--semantic-verified)",
          }}
          className="px-2 py-0.5 rounded border text-[10px] font-bold"
        >
          1.98x Compounding Streak
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="order-2 lg:order-1 lg:col-span-4 pp-panel rounded-2xl p-4 space-y-4">
          <div>
            <div className="flex justify-between text-xs text-[var(--text-secondary)] mb-1.5">
              <span>Base Wager (MON)</span>
              <span
                style={{ color: "var(--semantic-gold)" }}
                className="font-mono-num font-semibold"
              >
                {balanceMon.toFixed(2)} MON
              </span>
            </div>
            <input
              type="number"
              min="1"
              disabled={streak > 0 || flipping}
              value={wager}
              onChange={(e) => setWager(e.target.value)}
              className="pp-well w-full rounded-xl px-3 py-2.5 font-mono-num font-bold text-sm text-[var(--text-primary)] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={flipping}
              onClick={() => {
                playSfx("click");
                setChoice("ivory");
              }}
              className={`py-3 rounded-xl font-bold text-xs cursor-pointer ${
                choice === "ivory"
                  ? "pp-btn-primary"
                  : "pp-well text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              PROOF IVORY
            </button>
            <button
              type="button"
              disabled={flipping}
              onClick={() => {
                playSfx("click");
                setChoice("gold");
              }}
              className={`py-3 rounded-xl font-bold text-xs cursor-pointer ${
                choice === "gold"
                  ? "pp-btn-gold"
                  : "pp-well text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              BULLION BRASS
            </button>
          </div>

          <button
            type="button"
            disabled={flipping}
            onClick={flipCoin}
            className="pp-btn-primary w-full py-3.5 rounded-xl font-display font-extrabold text-base disabled:opacity-60 cursor-pointer"
          >
            {flipping
              ? "Flipping ZK Coin..."
              : streak > 0
                ? `Flip Again for ${(activePot * 1.98).toFixed(2)} MON`
                : "Flip Coin (1.98x)"}
          </button>

          {streak > 0 ? (
            <button
              type="button"
              disabled={flipping}
              onClick={cashoutStreak}
              className="pp-btn-gold w-full py-3 rounded-xl font-display font-extrabold text-sm cursor-pointer"
            >
              Cash Out {activePot.toFixed(2)} MON ({streak} Streak)
            </button>
          ) : null}

          {lastReceipt ? (
            <button
              type="button"
              onClick={() => inspectReceipt(lastReceipt)}
              className="pp-receipt w-full p-2.5 rounded-xl text-xs font-bold flex items-center justify-between cursor-pointer"
            >
              <span
                style={{ color: "var(--receipt-verified)" }}
                className="flex items-center gap-1.5"
              >
                <ShieldCheck className="w-4 h-4" />
                ZK Proof {lastReceipt.id}
              </span>
              <span className="font-mono-num text-[var(--receipt-fg)]">
                Verify in WASM →
              </span>
            </button>
          ) : null}
        </div>

        {/* 3D Tactile Medallion Stage */}
        <div className="order-1 lg:order-2 lg:col-span-8 pp-panel pp-ledger-grid rounded-2xl p-5 sm:p-8 flex flex-col items-center justify-center min-h-[250px] sm:min-h-[360px] space-y-4 sm:space-y-6 relative overflow-hidden">
          <div className="relative flex items-center justify-center">
            {streak > 0 ? (
              <span
                style={{ borderColor: "var(--semantic-gold)" }}
                className="pointer-events-none absolute w-48 h-48 rounded-full border-2 animate-pp-pulse-ring"
              />
            ) : null}

            <div
              key={flipSeq}
              style={
                lastOutcome === "ivory"
                  ? {
                      background:
                        "linear-gradient(145deg, #FBF9F2 0%, #DFD9C9 58%, #ABA493 100%)",
                      borderColor: "#FFFFFF",
                      color: "#0B0E0D",
                    }
                  : {
                      background:
                        "linear-gradient(145deg, #F3C766 0%, #D49A2A 55%, #8D600D 100%)",
                      borderColor: "#FCE2A6",
                      color: "#0B0E0D",
                    }
              }
              className={`relative w-32 h-32 sm:w-40 sm:h-40 rounded-full flex flex-col items-center justify-center border-[5px] shadow-[0_20px_48px_rgba(0,0,0,0.65)] overflow-hidden select-none ${
                flipSeq > 0 ? "animate-pp-coin-spin" : ""
              }`}
            >
              <div
                className="pointer-events-none absolute inset-0 opacity-45"
                style={{
                  background:
                    "linear-gradient(135deg, rgba(255,255,255,0.65) 0%, rgba(255,255,255,0.08) 38%, transparent 55%, rgba(255,255,255,0.28) 100%)",
                }}
              />
              <div className="pointer-events-none absolute inset-2.5 rounded-full border border-dashed border-black/30" />

              <BrandLogo
                variant="emboss"
                size={42}
                className="relative z-10 mb-1"
              />
              <span className="relative z-10 font-display font-extrabold text-lg tracking-tight">
                {lastOutcome === "ivory" ? "IVORY" : "BRASS"}
              </span>
              <span className="relative z-10 text-[10px] font-mono-num font-bold opacity-80">
                120b ZK
              </span>
            </div>
          </div>

          <div className="text-center space-y-1">
            <div className="flex items-center justify-center gap-1.5 text-xs text-[var(--text-secondary)]">
              {streak > 0 ? (
                <Sparkles
                  style={{ color: "var(--semantic-gold)" }}
                  className="w-3.5 h-3.5"
                />
              ) : null}
              <span>Active Win Streak</span>
            </div>
            <div className="font-display font-extrabold text-2xl text-[var(--text-primary)]">
              {streak} Wins ·{" "}
              <span
                style={{ color: "var(--semantic-gold)" }}
                className="font-mono-num"
              >
                {activePot.toFixed(2)} MON
              </span>
            </div>
            {lastResultTag && !flipping ? (
              <div
                style={{
                  color:
                    lastResultTag === "win"
                      ? "var(--semantic-verified)"
                      : "var(--semantic-danger)",
                }}
                className="text-xs font-mono-num font-bold"
              >
                {lastResultTag === "win"
                  ? `Landed ${lastOutcome.toUpperCase()} — Streak Alive!`
                  : `Landed ${lastOutcome.toUpperCase()} — Streak Reset`}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
