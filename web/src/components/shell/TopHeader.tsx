"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Coins,
  Menu,
  MessageSquare,
  Palette,
  Plus,
  ShieldCheck,
  Sparkles,
  Volume2,
  VolumeX,
  Wallet,
} from "lucide-react";
import { usePlatform } from "@/context/PlatformContext";
import { isSoundEnabled, playSfx, setSoundEnabled } from "@/lib/soundFx";
import { BrandLogo } from "@/components/ui/BrandLogo";

export type ProofPlayThemeId =
  | "ink-ledger"
  | "obsidian-amber"
  | "petrol-emerald";

export const THEME_OPTIONS: Array<{
  id: ProofPlayThemeId;
  short: string;
  title: string;
  swatch: string;
}> = [
  {
    id: "ink-ledger",
    short: "墨玉",
    title: "T1 · 墨玉象牙 (Proof Ink & Ivory Ledger · 默认)",
    swatch: "#F3F0E7",
  },
  {
    id: "obsidian-amber",
    short: "琥珀",
    title: "T2 · 黑曜琥珀 (Obsidian & Signal Amber)",
    swatch: "#F59E0B",
  },
  {
    id: "petrol-emerald",
    short: "深海",
    title: "T3 · 深海翡翠 (Petrol Slate & Electric Mint)",
    swatch: "#1EE388",
  },
];

export const THEME_STORAGE_KEY = "proofplay_brand_theme_v2";

const TOP_MODES = [
  { label: "Originals", href: "/originals/mines", match: "/originals" },
  { label: "Poker", href: "/cards/poker", match: "/cards" },
  { label: "1000x", href: "/futures", match: "/futures" },
  { label: "Vault", href: "/vault", match: "/vault" },
];

export function applyProofPlayTheme(next: ProofPlayThemeId) {
  if (typeof document !== "undefined") {
    document.documentElement.dataset.theme = next;
  }
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
    window.dispatchEvent(
      new CustomEvent("proofplay:theme-change", { detail: next }),
    );
  }
}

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
  const [themeId, setThemeId] = useState<ProofPlayThemeId>("ink-ledger");

  useEffect(() => {
    setSoundOn(isSoundEnabled());
    try {
      const saved = window.localStorage.getItem(
        THEME_STORAGE_KEY,
      ) as ProofPlayThemeId | null;
      if (
        saved === "ink-ledger" ||
        saved === "obsidian-amber" ||
        saved === "petrol-emerald"
      ) {
        setThemeId(saved);
        document.documentElement.dataset.theme = saved;
      } else {
        document.documentElement.dataset.theme = "ink-ledger";
      }
    } catch {
      document.documentElement.dataset.theme = "ink-ledger";
    }

    const onSound = (ev: Event) => {
      const custom = ev as CustomEvent<boolean>;
      if (typeof custom.detail === "boolean") {
        setSoundOn(custom.detail);
      } else {
        setSoundOn(isSoundEnabled());
      }
    };
    const onTheme = (ev: Event) => {
      const custom = ev as CustomEvent<ProofPlayThemeId>;
      if (custom.detail) {
        setThemeId(custom.detail);
      }
    };
    window.addEventListener("proofplay:sound-change", onSound);
    window.addEventListener("proofplay:theme-change", onTheme);
    return () => {
      window.removeEventListener("proofplay:sound-change", onSound);
      window.removeEventListener("proofplay:theme-change", onTheme);
    };
  }, []);

  function selectTheme(next: ProofPlayThemeId) {
    setThemeId(next);
    applyProofPlayTheme(next);
    playSfx("click", 1.1);
  }

  function cycleMobileTheme() {
    const idx = THEME_OPTIONS.findIndex((o) => o.id === themeId);
    const next = THEME_OPTIONS[(idx + 1) % THEME_OPTIONS.length];
    selectTheme(next.id);
  }

  function toggleSound() {
    const next = !soundOn;
    setSoundEnabled(next);
    setSoundOn(next);
    if (next) {
      playSfx("click", 1.15);
    }
  }

  const activeThemeMeta =
    THEME_OPTIONS.find((t) => t.id === themeId) ?? THEME_OPTIONS[0];

  return (
    <header className="sticky top-0 z-40 h-[56px] sm:h-[60px] w-full bg-[var(--bg-surface)]/95 backdrop-blur-md border-b border-[var(--border-subtle)] px-2.5 sm:px-4 lg:px-5 flex items-center justify-between gap-2 shadow-[inset_0_-1px_0_rgba(0,0,0,0.4)]">
      {/* Left: Mobile Drawer Trigger + L1 Masterbrand Lockup + 2xl Mode Switcher */}
      <div className="flex items-center gap-2 sm:gap-3 lg:gap-5 min-w-0">
        {onToggleMobileNav ? (
          <button
            type="button"
            onClick={onToggleMobileNav}
            aria-label="Open Navigation Drawer"
            className="lg:hidden w-9 h-9 rounded-lg pp-btn-secondary flex items-center justify-center shrink-0 cursor-pointer"
          >
            <Menu className="w-4 h-4" />
          </button>
        ) : null}

        {/* Mobile iconic emblem mark (<640px) vs Tablet/Desktop full lockup (sm+) */}
        <Link href="/" className="shrink-0 sm:hidden" aria-label="ProofPlay Home">
          <BrandLogo variant="mark" size={34} />
        </Link>
        <Link href="/" className="shrink-0 hidden sm:inline-flex">
          <BrandLogo variant="lockup" size={34} />
        </Link>

        {/* Top Pillar Segmented Track (shown on wide 2xl+ screens) */}
        <nav className="hidden 2xl:flex items-center pp-well p-1 rounded-lg shrink-0">
          {TOP_MODES.map((m) => {
            const active = pathname === m.href || pathname.startsWith(m.match);
            return (
              <Link
                key={m.href}
                href={m.href}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap transition-all ${
                  active
                    ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-strong)] shadow-xs"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-transparent"
                }`}
              >
                {m.label}
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Right: Theme Switcher + ZK Status + Balance + Wallet + Drawer */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {/* Mobile 1-Tap Theme Cycler (<640px) */}
        <button
          type="button"
          onClick={cycleMobileTheme}
          title={`当前主题：${activeThemeMeta.title}（点击切换）`}
          aria-label="Switch Brand Theme"
          className="sm:hidden h-9 px-2 rounded-lg pp-well flex items-center gap-1.5 text-[11px] font-bold text-[var(--text-primary)] cursor-pointer"
        >
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/40"
            style={{ backgroundColor: activeThemeMeta.swatch }}
          />
          <span>{activeThemeMeta.short}</span>
        </button>

        {/* Desktop/Tablet 1-Click 3-Theme Switcher (sm+) */}
        <div
          className="hidden sm:flex items-center gap-0.5 pp-well p-1 rounded-lg"
          role="group"
          aria-label="Brand Theme Switcher"
        >
          <Palette className="hidden 2xl:block w-3.5 h-3.5 text-[var(--text-muted)] mx-1 shrink-0" />
          {THEME_OPTIONS.map((opt) => {
            const active = themeId === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => selectTheme(opt.id)}
                title={opt.title}
                className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-semibold transition-all cursor-pointer ${
                  active
                    ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-strong)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-transparent"
                }`}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0 border border-black/40"
                  style={{ backgroundColor: opt.swatch }}
                />
                <span>{opt.short}</span>
              </button>
            );
          })}
        </div>

        {/* Active ZK Seed Pill — STRICT Verification Emerald */}
        <Link
          href="/fairness"
          className="hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--semantic-verified-bg)] border border-[var(--semantic-verified-border)] hover:brightness-110 transition-all"
          title="Active Server Seed is 120-bit ZK committed inside MagnetarVM"
        >
          <ShieldCheck className="w-3.5 h-3.5 text-[var(--semantic-verified)]" />
          <span className="text-[11px] font-semibold text-[var(--semantic-verified)]">
            ZK #{nonce}
          </span>
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-well)] text-[var(--text-secondary)] font-mono-num">
            {engineOnline ? "Live" : "WASM"}
          </span>
        </Link>

        {/* VIP Rakeback Quick Claim */}
        {rakebackMon > 0.01 ? (
          <button
            type="button"
            onClick={claimRakeback}
            className="hidden 2xl:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg pp-btn-secondary text-[11px] font-medium cursor-pointer"
            title={`VIP Tier ${vipTier} Instant Rakeback — Click to claim`}
          >
            <Sparkles className="w-3.5 h-3.5 text-[var(--semantic-gold)]" />
            <span className="text-[var(--text-secondary)]">VIP {vipTier}</span>
            <span className="font-mono-num font-bold text-[var(--semantic-gold)]">
              +{rakebackMon.toFixed(2)}
            </span>
          </button>
        ) : null}

        {/* Monetary Balance + Cashier Deposit — STRICT Monetary Brass/Gold */}
        <div className="flex items-center pp-well rounded-lg p-0.5 pl-2 sm:pl-2.5 h-9">
          <Coins className="hidden xs:block sm:block w-3.5 h-3.5 text-[var(--semantic-gold)] mr-1.5 shrink-0" />
          <span className="font-mono-num text-xs sm:text-sm font-bold text-[var(--semantic-gold)] mr-1.5 sm:mr-2 whitespace-nowrap">
            {balanceMon >= 1000
              ? balanceMon.toLocaleString("en-US", {
                  minimumFractionDigits: 0,
                  maximumFractionDigits: 1,
                })
              : balanceMon.toFixed(2)}
            <span className="text-[10px] text-[var(--text-secondary)] ml-0.5 sm:ml-1 font-normal">
              MON
            </span>
          </span>
          <button
            type="button"
            onClick={() => setDepositModalOpen(true)}
            aria-label="Open Deposit & Withdraw Cashier"
            className="flex items-center justify-center gap-1 px-2 sm:px-2.5 h-7 rounded-md pp-btn-gold text-xs font-bold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
            <span className="hidden sm:inline">Deposit</span>
          </button>
        </div>

        {/* Monad Wallet Button */}
        <button
          type="button"
          onClick={connectEip1193Wallet}
          className="hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg pp-btn-secondary text-xs font-medium cursor-pointer"
          title={
            walletMode === "eip1193"
              ? `Connected to Monad Wallet: ${walletAddress}`
              : "Click to connect MetaMask / Rabby / Phantom EVM on Monad"
          }
        >
          <Wallet className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
          <span className="font-mono-num text-[11px]">
            {walletAddress.slice(0, 6)}...{walletAddress.slice(-4)}
          </span>
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              walletMode === "eip1193"
                ? "bg-[var(--semantic-verified)]"
                : "bg-[var(--semantic-gold)]"
            }`}
          />
        </button>

        {/* Sound Synth Mute/Unmute (hidden on narrow phones; accessible in Mobile Drawer) */}
        <button
          type="button"
          onClick={toggleSound}
          aria-label={soundOn ? "Mute game audio" : "Unmute game audio"}
          title={soundOn ? "Sound FX On" : "Sound FX Muted"}
          className={`hidden sm:flex w-9 h-9 items-center justify-center rounded-lg border transition-colors cursor-pointer ${
            soundOn
              ? "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--text-primary)]"
              : "bg-[var(--bg-panel)] border-[var(--border-subtle)] text-[var(--text-muted)]"
          }`}
        >
          {soundOn ? (
            <Volume2 className="w-4 h-4" />
          ) : (
            <VolumeX className="w-4 h-4" />
          )}
        </button>

        {/* Right Drawer Toggles (Trollbox Chat / ZK Proof Inspector) */}
        <div className="flex items-center gap-1">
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
            aria-label="Toggle Live Trollbox Chat"
            className={`w-9 h-9 flex items-center justify-center rounded-lg border transition-colors cursor-pointer ${
              rightDrawerOpen && rightDrawerTab === "chat"
                ? "bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--text-primary)]"
                : "bg-[var(--bg-panel)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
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
            aria-label="Toggle ZK Round Receipt Verifier"
            className={`h-9 flex items-center justify-center gap-1 px-2 sm:px-2.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
              rightDrawerOpen && rightDrawerTab === "proof"
                ? "bg-[var(--semantic-verified-bg)] border-[var(--semantic-verified)] text-[var(--semantic-verified)]"
                : "bg-[var(--bg-panel)] border-[var(--border-subtle)] text-[var(--semantic-verified)] hover:border-[var(--semantic-verified-border)]"
            }`}
            title="Open In-Browser WASM ZK Proof Verifier"
          >
            <ShieldCheck className="w-4 h-4" />
            <span className="hidden xl:inline">WASM</span>
          </button>
        </div>
      </div>
    </header>
  );
}
