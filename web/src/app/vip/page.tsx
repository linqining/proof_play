"use client";

import React from "react";
import { Award, Sparkles, Trophy } from "lucide-react";
import { usePlatform } from "@/context/PlatformContext";

const VIP_TIERS = [
  { tier: 1, name: "Bronze Verifier", xpReq: 0, rakeback: "5%" },
  { tier: 2, name: "Silver Shuffler", xpReq: 1000, rakeback: "8%" },
  { tier: 3, name: "Gold Prover", xpReq: 3000, rakeback: "11%" },
  { tier: 4, name: "Monad Obsidian", xpReq: 6000, rakeback: "15%" },
  { tier: 5, name: "Magnetar Apex", xpReq: 15000, rakeback: "20%" },
];

export default function VipRewardsPage() {
  const { vipTier, vipXp, rakebackMon, claimRakeback } = usePlatform();

  return (
    <div className="space-y-5">
      <div className="rounded-2xl bg-gradient-to-r from-[#231B54] via-[#151A2C] to-[#121622] border border-[#6E54FF]/35 p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs font-mono-num text-[#8A73FF] font-bold">
            VIP TIER {vipTier} · {vipXp.toLocaleString()} XP
          </div>
          <h1 className="font-display font-extrabold text-2xl text-white flex items-center gap-2">
            <Award className="w-6 h-6 text-[#F5A623]" />
            VIP Rakeback &amp; Daily Monad Race
          </h1>
          <p className="text-xs text-[#9AA4BF]">
            Zero wagering lockups. Claim instant MON rakeback accumulated from
            every Originals bet, Poker pot, and 1000x trade.
          </p>
        </div>

        <button
          type="button"
          onClick={claimRakeback}
          className="px-5 py-3 rounded-xl bg-[#F5A623] hover:bg-[#FFB73B] text-[#0B0D14] font-display font-extrabold text-sm flex items-center gap-2 cursor-pointer"
        >
          <Sparkles className="w-4 h-4" />
          <span>Claim {rakebackMon.toFixed(3)} MON Rakeback</span>
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
        {VIP_TIERS.map((t) => {
          const unlocked = vipXp >= t.xpReq;
          return (
            <div
              key={t.tier}
              className={`p-4 rounded-2xl border ${
                t.tier === vipTier
                  ? "bg-[#1A2036] border-[#6E54FF]"
                  : unlocked
                    ? "bg-[#121622] border-[#12B76A]/35"
                    : "bg-[#121622]/60 border-white/[0.06] opacity-70"
              }`}
            >
              <div className="text-[11px] font-mono-num text-[#9AA4BF]">
                TIER {t.tier}
              </div>
              <div className="font-display font-bold text-sm text-white mt-1">
                {t.name}
              </div>
              <div className="font-mono-num text-xs text-[#00D4FF] font-bold mt-2">
                {t.rakeback} Rakeback
              </div>
              <div className="text-[10px] font-mono-num text-[#636D8A] mt-1">
                {t.xpReq.toLocaleString()} XP
              </div>
            </div>
          );
        })}
      </div>

      <div className="rounded-2xl bg-[#121622] border border-white/[0.08] p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display font-bold text-base text-white flex items-center gap-2">
            <Trophy className="w-4 h-4 text-[#F5A623]" />
            24h High-Frequency Volume Race (5,000 MON Prize Pool)
          </h2>
        </div>

        <div className="divide-y divide-white/[0.05] text-xs">
          {[
            { rank: 1, player: "monad_whale.eth", vol: "184,920 MON", prize: "2,000 MON" },
            { rank: 2, player: "0x71C9...4F2A", vol: "112,450 MON", prize: "1,250 MON" },
            { rank: 3, player: "0x38A1...9E0B", vol: "89,110 MON", prize: "750 MON" },
            { rank: 4, player: "You (Session)", vol: "12,480 MON", prize: "250 MON" },
          ].map((row) => (
            <div
              key={row.rank}
              className="py-2.5 flex items-center justify-between"
            >
              <div className="flex items-center gap-3">
                <span className="w-6 h-6 rounded-full bg-[#1C2336] font-mono-num font-bold flex items-center justify-center text-white">
                  {row.rank}
                </span>
                <span className="font-mono-num font-semibold text-white">
                  {row.player}
                </span>
              </div>
              <div className="flex items-center gap-6 font-mono-num">
                <span className="text-[#9AA4BF]">{row.vol}</span>
                <span className="font-bold text-[#F5A623]">{row.prize}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
