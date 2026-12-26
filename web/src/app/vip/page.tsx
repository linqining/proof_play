"use client";

import React from "react";
import { Award, Sparkles, Trophy } from "lucide-react";
import { usePlatform } from "@/context/PlatformContext";
import { PlayerAvatar } from "@/components/ui/PlayerAvatar";

const VIP_TIERS = [
  { tier: 1, name: "Bronze Verifier", xpReq: 0, rakeback: "5%" },
  { tier: 2, name: "Silver Shuffler", xpReq: 1000, rakeback: "8%" },
  { tier: 3, name: "Gold Prover", xpReq: 3000, rakeback: "11%" },
  { tier: 4, name: "Proof Ledger IV", xpReq: 6000, rakeback: "15%" },
  { tier: 5, name: "Magnetar Apex", xpReq: 15000, rakeback: "20%" },
];

export default function VipRewardsPage() {
  const { vipTier, vipXp, rakebackMon, claimRakeback } = usePlatform();

  return (
    <div className="space-y-5">
      <div className="pp-panel pp-ledger-grid rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs font-mono-num text-[var(--brand-accent)] font-bold">
            VIP TIER {vipTier} · {vipXp.toLocaleString()} XP
          </div>
          <h1 className="font-display font-extrabold text-2xl text-[var(--text-primary)] flex items-center gap-2">
            <Award
              style={{ color: "var(--semantic-gold)" }}
              className="w-6 h-6"
            />
            VIP Rakeback &amp; Daily Monad Volume Race
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Zero wagering lockups. Claim instant MON rakeback accumulated from
            every Originals round, Mental-Poker pot, and 1000x trade.
          </p>
        </div>

        <button
          type="button"
          onClick={claimRakeback}
          className="w-full sm:w-auto pp-btn-gold px-5 py-3 rounded-xl font-display font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer"
        >
          <Sparkles className="w-4 h-4" />
          <span>Claim {rakebackMon.toFixed(3)} MON Rakeback</span>
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 sm:gap-3">
        {VIP_TIERS.map((t, idx) => {
          const unlocked = vipXp >= t.xpReq;
          const current = t.tier === vipTier;
          return (
            <div
              key={t.tier}
              style={
                current
                  ? { borderColor: "var(--brand-primary)" }
                  : unlocked
                    ? { borderColor: "var(--semantic-verified-border)" }
                    : undefined
              }
              className={`pp-panel p-3.5 sm:p-4 rounded-2xl border transition-opacity ${
                idx === 4 ? "col-span-2 sm:col-span-1" : ""
              } ${unlocked ? "opacity-100" : "opacity-65"}`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-mono-num text-[var(--text-secondary)]">
                  TIER {t.tier}
                </span>
                {current ? (
                  <span className="pp-well px-1.5 py-0.5 rounded text-[9px] font-mono-num font-bold text-[var(--brand-accent)]">
                    ACTIVE
                  </span>
                ) : null}
              </div>
              <div className="font-display font-bold text-sm text-[var(--text-primary)] mt-1">
                {t.name}
              </div>
              <div
                style={{ color: "var(--semantic-verified)" }}
                className="font-mono-num text-xs font-bold mt-2"
              >
                {t.rakeback} Rakeback
              </div>
              <div className="text-[10px] font-mono-num text-[var(--text-muted)] mt-1">
                {t.xpReq.toLocaleString()} XP
              </div>
            </div>
          );
        })}
      </div>

      <div className="pp-panel rounded-2xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display font-bold text-base text-[var(--text-primary)] flex items-center gap-2">
            <Trophy
              style={{ color: "var(--semantic-gold)" }}
              className="w-4 h-4"
            />
            24h High-Frequency Volume Race (5,000 MON Prize Pool)
          </h2>
        </div>

        <div className="divide-y divide-[var(--border-subtle)] text-xs">
          {[
            {
              rank: 1,
              player: "monad_whale.eth",
              mbti: "ENTJ",
              vol: "184,920 MON",
              prize: "2,000 MON",
            },
            {
              rank: 2,
              player: "0x71C9...4F2A",
              mbti: "INTJ",
              vol: "112,450 MON",
              prize: "1,250 MON",
            },
            {
              rank: 3,
              player: "0x38A1...9E0B",
              mbti: "ISTP",
              vol: "89,110 MON",
              prize: "750 MON",
            },
            {
              rank: 4,
              player: "You (Session)",
              mbti: "ENTP",
              vol: "12,480 MON",
              prize: "250 MON",
            },
          ].map((row) => (
            <div
              key={row.rank}
              className="py-2.5 flex items-center justify-between gap-2"
            >
              <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                <span className="pp-well w-6 h-6 rounded-full font-mono-num font-bold flex items-center justify-center text-[var(--text-primary)] shrink-0">
                  {row.rank}
                </span>
                <PlayerAvatar seed={row.player} mbti={row.mbti} size={28} />
                <span className="font-mono-num font-semibold text-[var(--text-primary)] truncate">
                  {row.player}
                </span>
              </div>
              <div className="flex items-center gap-2.5 sm:gap-6 font-mono-num shrink-0">
                <span className="hidden xs:inline sm:inline text-[var(--text-secondary)]">
                  {row.vol}
                </span>
                <span
                  style={{ color: "var(--semantic-gold)" }}
                  className="font-bold"
                >
                  {row.prize}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
