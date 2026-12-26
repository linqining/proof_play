"use client";

import React, { useState } from "react";
import { Coins, ShieldCheck, Sparkles } from "lucide-react";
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
  const [choice, setChoice] = useState<"monad" | "gold">("monad");
  const [streak, setStreak] = useState<number>(0);
  const [activePot, setActivePot] = useState<number>(0);
  const [lastOutcome, setLastOutcome] = useState<"monad" | "gold">("monad");
  const [flipping, setFlipping] = useState<boolean>(false);
  const [flipSeq, setFlipSeq] = useState<number>(0);
  const [lastResultTag, setLastResultTag] = useState<"win" | "loss" | null>(null);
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
    const outcome: "monad" | "gold" = (hmac[0] & 1) === 0 ? "monad" : "gold";

    // Sync reveal with the 3D coin spin apex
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
      playSfx(nextStreak >= 3 ? "bigwin" : "win", 1 + Math.min(nextStreak, 5) * 0.07);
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
        <Coins className="w-5 h-5 text-[#F5A623]" />
        <h1 className="font-display font-extrabold text-xl text-white">
          ZK Streak Coinflip
        </h1>
        <span className="px-2 py-0.5 rounded bg-[#12B76A]/15 border border-[#12B76A]/35 text-[#12B76A] text-[10px] font-bold">
          1.98x Compounding Streak
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 rounded-2xl bg-[#161B2A] border border-white/[0.08] p-4 space-y-4">
          <div>
            <div className="flex justify-between text-xs text-[#9AA4BF] mb-1.5">
              <span>Base Wager (MON)</span>
              <span className="font-mono-num text-[#F5A623]">
                {balanceMon.toFixed(2)} MON
              </span>
            </div>
            <input
              type="number"
              min="1"
              disabled={streak > 0 || flipping}
              value={wager}
              onChange={(e) => setWager(e.target.value)}
              className="w-full bg-[#0B0D14] border border-white/10 rounded-xl px-3 py-2.5 font-mono-num font-bold text-sm text-white focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={flipping}
              onClick={() => {
                playSfx("click");
                setChoice("monad");
              }}
              className={`py-3 rounded-xl font-bold text-xs border transition-all cursor-pointer ${
                choice === "monad"
                  ? "bg-[#6E54FF]/30 border-[#8A73FF] text-white shadow-[0_0_14px_rgba(110,84,255,0.3)]"
                  : "bg-[#0B0D14] border-white/10 text-[#9AA4BF] hover:text-white"
              }`}
            >
              MONAD VIOLET
            </button>
            <button
              type="button"
              disabled={flipping}
              onClick={() => {
                playSfx("click");
                setChoice("gold");
              }}
              className={`py-3 rounded-xl font-bold text-xs border transition-all cursor-pointer ${
                choice === "gold"
                  ? "bg-[#F5A623]/25 border-[#F5A623] text-[#F5A623] shadow-[0_0_14px_rgba(245,166,35,0.28)]"
                  : "bg-[#0B0D14] border-white/10 text-[#9AA4BF] hover:text-white"
              }`}
            >
              BULLION GOLD
            </button>
          </div>

          <button
            type="button"
            disabled={flipping}
            onClick={flipCoin}
            className="w-full py-3.5 rounded-xl bg-[#6E54FF] hover:bg-[#826BFF] active:scale-[0.99] text-white font-display font-extrabold text-base shadow-[0_0_24px_rgba(110,84,255,0.4)] transition-all disabled:opacity-60 cursor-pointer"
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
              className="w-full py-3 rounded-xl bg-[#F5A623] hover:bg-[#FFB739] text-[#0B0D14] font-display font-extrabold text-sm shadow-[0_0_20px_rgba(245,166,35,0.4)] transition-colors cursor-pointer"
            >
              Cash Out {activePot.toFixed(2)} MON ({streak} Streak)
            </button>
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

        {/* 3D Metallic Coin Stage */}
        <div className="lg:col-span-8 rounded-2xl bg-[#121622] border border-white/[0.08] p-8 flex flex-col items-center justify-center min-h-[350px] space-y-6 relative overflow-hidden">
          <div className="relative flex items-center justify-center">
            {/* Win Streak Pulsing Glow Ring */}
            {streak > 0 ? (
              <>
                <span className="pointer-events-none absolute w-48 h-48 rounded-full border-2 border-[#F5A623]/55 animate-pp-pulse-ring" />
                <span
                  className="pointer-events-none absolute w-44 h-44 rounded-full blur-2xl opacity-45"
                  style={{
                    background:
                      lastOutcome === "monad"
                        ? "radial-gradient(circle, #8A73FF 0%, transparent 70%)"
                        : "radial-gradient(circle, #F5A623 0%, transparent 70%)",
                  }}
                />
              </>
            ) : null}

            {/* 3D Spinning Metallic Coin */}
            <div
              key={flipSeq}
              className={`relative w-40 h-40 rounded-full flex flex-col items-center justify-center border-[5px] shadow-[0_20px_50px_rgba(0,0,0,0.65)] overflow-hidden select-none ${
                flipSeq > 0 ? "animate-pp-coin-spin" : ""
              } ${
                lastOutcome === "monad"
                  ? "bg-gradient-to-br from-[#8A73FF] via-[#6E54FF] to-[#2B1A80] border-[#C4B5FF] text-white"
                  : "bg-gradient-to-br from-[#FFD67B] via-[#F5A623] to-[#9E6005] border-[#FFE4A3] text-[#0B0D14]"
              }`}
            >
              {/* Metallic Specular Sheen */}
              <div
                className="pointer-events-none absolute inset-0 opacity-45"
                style={{
                  background:
                    "linear-gradient(135deg, rgba(255,255,255,0.65) 0%, rgba(255,255,255,0.08) 38%, transparent 55%, rgba(255,255,255,0.28) 100%)",
                }}
              />
              {/* Inner Engraved Rim */}
              <div className="pointer-events-none absolute inset-2.5 rounded-full border border-white/35" />

              <span className="relative z-10 font-display font-extrabold text-2xl tracking-tight drop-shadow">
                {lastOutcome === "monad" ? "MONAD" : "GOLD"}
              </span>
              <span className="relative z-10 text-[11px] font-mono-num font-bold opacity-85">
                120b ZK
              </span>
            </div>
          </div>

          <div className="text-center space-y-1">
            <div className="flex items-center justify-center gap-1.5 text-xs text-[#9AA4BF]">
              {streak > 0 ? (
                <Sparkles className="w-3.5 h-3.5 text-[#F5A623]" />
              ) : null}
              <span>Active Win Streak</span>
            </div>
            <div className="font-display font-extrabold text-2xl text-white">
              {streak} Wins ·{" "}
              <span className="font-mono-num text-[#F5A623]">
                {activePot.toFixed(2)} MON
              </span>
            </div>
            {lastResultTag && !flipping ? (
              <div
                className={`text-xs font-mono-num font-bold ${
                  lastResultTag === "win" ? "text-[#00D4FF]" : "text-[#FF4D6D]"
                }`}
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
