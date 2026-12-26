"use client";

import React from "react";
import Link from "next/link";
import { Lock, ShieldCheck, Spade, Users } from "lucide-react";
import { ChipStack3D } from "@/components/ui/ChipStack3D";

const POKER_TABLES = [
  {
    id: "monad-main",
    name: "Proof Ledger Main #1",
    format: "9-Max NLHE",
    blinds: "5 / 10 MON",
    buyIn: "200 – 2,000 MON",
    occupied: 7,
    capacity: 9,
    avgPot: 184,
    verifiedHands: 1428,
    curve: "StarkCurve + Magnetar RV64IM",
  },
  {
    id: "high-roller",
    name: "Ivory High Roller",
    format: "9-Max NLHE",
    blinds: "25 / 50 MON",
    buyIn: "1,000 – 10,000 MON",
    occupied: 6,
    capacity: 9,
    avgPot: 920,
    verifiedHands: 612,
    curve: "RNS-RLWE PQ + Magnetar RV64IM",
  },
  {
    id: "micro-fast",
    name: "Turbo Grinder #3",
    format: "9-Max NLHE",
    blinds: "1 / 2 MON",
    buyIn: "40 – 400 MON",
    occupied: 8,
    capacity: 9,
    avgPot: 38,
    verifiedHands: 3891,
    curve: "StarkCurve + Magnetar RV64IM",
  },
  {
    id: "heads-up",
    name: "Duel Championship HU",
    format: "Heads-Up NLHE",
    blinds: "50 / 100 MON",
    buyIn: "2,000 – 20,000 MON",
    occupied: 1,
    capacity: 2,
    avgPot: 1640,
    verifiedHands: 289,
    curve: "RNS-RLWE PQ + Magnetar RV64IM",
  },
];

export default function PokerLobbyPage() {
  return (
    <div className="space-y-5">
      <div className="pp-panel pp-ledger-grid rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1.5 max-w-2xl">
          <div
            style={{
              backgroundColor: "var(--semantic-verified-bg)",
              borderColor: "var(--semantic-verified-border)",
              color: "var(--semantic-verified)",
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-bold"
          >
            <Lock className="w-3 h-3" />
            <span>poker_protocol Mental Poker · Zero Server Hole-Card Access</span>
          </div>
          <h1 className="font-display font-extrabold text-2xl text-[var(--text-primary)]">
            PvP Encrypted Texas Hold&apos;em Lobby
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Every player contributes a Bayer-Groth / RLWE shuffle proof layer.
            Hole cards decrypt strictly inside your browser; pot adjudication
            settles in MagnetarVM onto Monad.
          </p>
        </div>

        <Link
          href="/cards/poker/monad-main"
          className="pp-btn-primary px-5 py-3 rounded-xl font-display font-bold text-sm"
        >
          Quick Seat 9-Max →
        </Link>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {POKER_TABLES.map((tb) => (
          <div
            key={tb.id}
            className="pp-panel hover:border-[var(--border-strong)] rounded-2xl p-5 flex flex-col justify-between space-y-4 transition-colors"
          >
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <ChipStack3D amountMon={tb.avgPot} size="sm" />
                <div>
                  <div className="flex items-center gap-2">
                    <Spade className="w-4 h-4 text-[var(--brand-accent)]" />
                    <h2 className="font-display font-bold text-base text-[var(--text-primary)]">
                      {tb.name}
                    </h2>
                  </div>
                  <div className="text-xs text-[var(--text-secondary)] mt-0.5">
                    {tb.format} · {tb.curve}
                  </div>
                </div>
              </div>
              <span
                style={{
                  backgroundColor: "var(--semantic-verified-bg)",
                  borderColor: "var(--semantic-verified-border)",
                  color: "var(--semantic-verified)",
                }}
                className="px-2.5 py-1 rounded-lg border font-mono-num text-[11px] font-bold flex items-center gap-1"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                {tb.verifiedHands} Verified
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="pp-well p-2.5 rounded-xl">
                <div className="text-[var(--text-muted)] text-[10px]">Blinds</div>
                <div
                  style={{ color: "var(--semantic-gold)" }}
                  className="font-mono-num font-bold mt-0.5"
                >
                  {tb.blinds}
                </div>
              </div>
              <div className="pp-well p-2.5 rounded-xl">
                <div className="text-[var(--text-muted)] text-[10px]">Avg Pot</div>
                <div className="font-mono-num font-bold text-[var(--text-primary)] mt-0.5">
                  {tb.avgPot} MON
                </div>
              </div>
              <div className="pp-well p-2.5 rounded-xl">
                <div className="text-[var(--text-muted)] text-[10px]">Seats</div>
                <div className="font-mono-num font-bold text-[var(--brand-accent)] mt-0.5 flex items-center gap-1">
                  <Users className="w-3.5 h-3.5" />
                  {tb.occupied}/{tb.capacity}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between pt-1">
              <span className="text-[11px] font-mono-num text-[var(--text-secondary)]">
                Buy-in: {tb.buyIn}
              </span>
              <Link
                href={`/cards/poker/${tb.id}`}
                className="pp-btn-primary px-4 py-2 rounded-xl font-bold text-xs"
              >
                Enter Table
              </Link>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
