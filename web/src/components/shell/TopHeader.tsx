"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Coins,
  Flame,
  MessageSquare,
  Plus,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Vault,
  Volume2,
  VolumeX,
  Wallet,
} from "lucide-react";
import { usePlatform } from "@/context/PlatformContext";
import { isSoundEnabled, playSfx, setSoundEnabled } from "@/lib/soundFx";

const TOP_MODES = [
  { label: "Casino Originals", href: "/originals/mines", match: "/originals" },
  { label: "PvP Poker", href: "/cards/poker", match: "/cards" },
  { label: "1000x Futures", href: "/futures", match: "/futures" },
  { label: "House Vault", href: "/vault", match: "/vault" },
];

export function TopHeader({
  onToggleMobileNav,
}: {
  onToggleMobileNav?: () => void;
}) {
  const pathname = usePathname();
  const {
    balanceMon,
    walletAddress,
    walletMode,
    vipTier,
    rakebackMon,
    claimRakeback,
    nonce,
    engineOnline,
    connectEip1193Wallet,
    setDepositModalOpen,
    rightDrawerOpen,
    setRightDrawerOpen,
    rightDrawerTab,
    setRightDrawerTab,
  } = usePlatform();

  const [soundOn, setSoundOn] = useState(true);

  useEffect(() => {
    setSoundOn(isSoundEnabled());
    const handler = (ev: Event) => {
      const custom = ev as CustomEvent<boolean>;
      if (typeof custom.detail === "boolean") {
        setSoundOn(custom.detail);
      } else {
        setSoundOn(isSoundEnabled());
      }
    };
    window.addEventListener("proofplay:sound-change", handler);
    return () => window.removeEventListener("proofplay:sound-change", handler);
  }, []);

  function toggleSound() {
    const next = !soundOn;
    setSoundEnabled(next);
    setSoundOn(next);
    if (next) {
      playSfx("click", 1.15);
    }
  }

  return (
    <header className="sticky top-0 z-40 h-[60px] w-full bg-[#121622]/95 backdrop-blur-md border-b border-white/[0.07] px-3 lg:px-5 flex items-center justify-between gap-3">
      {/* Left: Brand + Mode Switcher */}
      <div className="flex items-center gap-3 lg:gap-5">
        {onToggleMobileNav ? (
          <button
            type="button"
            onClick={onToggleMobileNav}
            className="lg:hidden px-2 py-1.5 rounded-lg bg-[#1A2032] border border-white/10 text-xs font-medium text-white/80"
          >
            Menu
          </button>
        ) : null}

        <Link href="/" className="flex items-center gap-2.5 group">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#6E54FF] to-[#4632C8] p-[1px] shadow-[0_0_20px_rgba(110,84,255,0.45)]">
            <div className="w-full h-full rounded-[11px] bg-[#121622] flex items-center justify-center">
              <span className="font-display font-extrabold text-sm tracking-tight bg-gradient-to-br from-[#9D8BFF] to-[#00D4FF] bg-clip-text text-transparent">
                PP
              </span>
            </div>
          </div>
          <div className="flex flex-col leading-none">
            <span className="font-display font-extrabold text-base tracking-tight text-white">
              PROOF<span className="text-[#8A73FF]">PLAY</span>
            </span>
            <span className="text-[10px] font-mono-num text-[#9AA4BF] tracking-wider">
              MONAD · ZK ROLLUP
            </span>
          </div>
        </Link>

        {/* Top Pillar Mode Pills */}
        <nav className="hidden xl:flex items-center bg-[#0B0D14] p-1 rounded-xl border border-white/[0.06]">
          {TOP_MODES.map((m) => {
            const active =
              pathname === m.href || pathname.startsWith(m.match);
            return (
              <Link
                key={m.href}
                href={m.href}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  active
                    ? "bg-[#6E54FF] text-white shadow-[0_0_12px_rgba(110,84,255,0.4)]"
                    : "text-[#9AA4BF] hover:text-white"
                }`}
              >
                {m.label}
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Center / Right: Active ZK Seed Pill + Monetary Balance (Gold) + Wallet + Drawer Toggles */}
      <div className="flex items-center gap-2 sm:gap-2.5">
        {/* Active ZK Seed Pill — STRICT Verification Emerald #12B76A */}
        <Link
          href="/fairness"
          className="hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#12B76A]/[0.12] border border-[#12B76A]/35 hover:bg-[#12B76A]/20 transition-colors"
          title="Active Server Seed is 120-bit ZK committed inside MagnetarVM"
        >
          <ShieldCheck className="w-3.5 h-3.5 text-[#12B76A]" />
          <span className="text-[11px] font-semibold text-[#12B76A]">
            ZK Seed #{nonce}
          </span>
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#0B0D14]/70 text-[#9AA4BF] font-mono-num">
            {engineOnline ? "Prover Live" : "WASM Ready"}
          </span>
        </Link>

        {/* VIP Rakeback Quick Claim */}
        {rakebackMon > 0.01 ? (
          <button
            type="button"
            onClick={claimRakeback}
            className="hidden sm:flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1C2336] hover:bg-[#232C44] border border-white/10 text-xs font-medium text-white transition-colors"
            title="Instant VIP Rakeback Claim"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#8A73FF]" />
            <span className="text-[#9AA4BF]">VIP {vipTier}</span>
            <span className="font-mono-num text-[#F5A623] font-semibold">
              +{rakebackMon.toFixed(2)}
            </span>
          </button>
        ) : null}

        {/* Monetary Balance + Deposit CTA — STRICT Funds Gold #F5A623 */}
        <div className="flex items-center rounded-xl bg-[#0B0D14] border border-[#F5A623]/35 p-0.5 pl-3">
          <div className="flex items-center gap-1.5 pr-2.5">
            <Coins className="w-3.5 h-3.5 text-[#F5A623]" />
            <span className="font-mono-num text-xs sm:text-sm font-bold text-[#F5A623]">
              {balanceMon.toLocaleString("en-US", {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
            </span>
            <span className="text-[10px] font-bold text-[#F5A623]/80">MON</span>
          </div>
          <button
            type="button"
            onClick={() => setDepositModalOpen(true)}
            className="flex items-center gap-1 px-2.5 sm:px-3 py-1.5 rounded-[9px] bg-[#F5A623] hover:bg-[#FFB73B] text-[#0B0D14] font-bold text-xs transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 stroke-[2.6]" />
            <span>Deposit</span>
          </button>
        </div>

        {/* Monad Wallet Pill */}
        <button
          type="button"
          onClick={() => connectEip1193Wallet()}
          className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[#1C2336] hover:bg-[#232C44] border border-white/10 text-xs font-medium text-white transition-colors cursor-pointer"
          title="Connect Monad EIP-1193 Wallet or use Embedded Session Signer"
        >
          <Wallet className="w-3.5 h-3.5 text-[#8A73FF]" />
          <span className="font-mono-num text-[11px]">
            {walletAddress.slice(0, 6)}...{walletAddress.slice(-4)}
          </span>
          <span className="w-1.5 h-1.5 rounded-full bg-[#12B76A]" />
          <span className="sr-only">{walletMode}</span>
        </button>

        {/* Sound FX Toggle */}
        <button
          type="button"
          onClick={toggleSound}
          aria-label={soundOn ? "Mute sound effects" : "Enable sound effects"}
          aria-pressed={soundOn}
          className={`p-2 rounded-xl border transition-colors cursor-pointer ${
            soundOn
              ? "bg-[#1C2336] hover:bg-[#232C44] border-white/10 text-[#00D4FF]"
              : "bg-[#0B0D14] hover:bg-[#1C2336] border-white/[0.07] text-[#636D8A]"
          }`}
          title={soundOn ? "Sound FX: ON (click to mute)" : "Sound FX: OFF (click to enable)"}
        >
          {soundOn ? (
            <Volume2 className="w-4 h-4" />
          ) : (
            <VolumeX className="w-4 h-4" />
          )}
        </button>

        {/* Right Drawer Toggles (Trollbox Chat vs Browser WASM Verifier) */}
        <div className="flex items-center bg-[#0B0D14] p-0.5 rounded-xl border border-white/[0.07]">
          <button
            type="button"
            onClick={() => {
              if (rightDrawerOpen && rightDrawerTab === "chat") {
                setRightDrawerOpen(false);
              } else {
                setRightDrawerTab("chat");
                setRightDrawerOpen(true);
              }
            }}
            className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
              rightDrawerOpen && rightDrawerTab === "chat"
                ? "bg-[#6E54FF] text-white"
                : "text-[#9AA4BF] hover:text-white"
            }`}
            title="Toggle Live Trollbox Chat"
          >
            <MessageSquare className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              if (rightDrawerOpen && rightDrawerTab === "proof") {
                setRightDrawerOpen(false);
              } else {
                setRightDrawerTab("proof");
                setRightDrawerOpen(true);
              }
            }}
            className={`flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              rightDrawerOpen && rightDrawerTab === "proof"
                ? "bg-[#12B76A]/20 text-[#12B76A] border border-[#12B76A]/40"
                : "text-[#9AA4BF] hover:text-white"
            }`}
            title="Toggle Browser Dual-WASM ZK Verifier Drawer"
          >
            <ShieldCheck className="w-4 h-4 text-[#12B76A]" />
            <span className="hidden lg:inline">WASM</span>
          </button>
        </div>
      </div>
    </header>
  );
}

export { Flame, TrendingUp, Vault };
