"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowUpDown,
  Award,
  Bomb,
  Building2,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  Coins,
  Dice5,
  Disc,
  Flame,
  Home,
  Layers,
  LayoutGrid,
  Package,
  Rocket,
  ShieldCheck,
  Spade,
  Sparkles,
  TrendingUp,
  Vault,
  Volume2,
  VolumeX,
  Wallet,
  X,
} from "lucide-react";
import { usePlatform } from "@/context/PlatformContext";
import { BrandLogo } from "@/components/ui/BrandLogo";
import { isSoundEnabled, playSfx, setSoundEnabled } from "@/lib/soundFx";
import {
  applyProofPlayTheme,
  ProofPlayThemeId,
  THEME_OPTIONS,
  THEME_STORAGE_KEY,
} from "./TopHeader";

export function LeftSidebar({
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
}: {
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}) {
  const pathname = usePathname();
  const {
    tickers,
    vaultApy,
    pplayBurned,
    walletAddress,
    walletMode,
    connectEip1193Wallet,
    vipTier,
    rakebackMon,
    claimRakeback,
  } = usePlatform();

  const [themeId, setThemeId] = useState<ProofPlayThemeId>("ink-ledger");
  const [soundOn, setSoundOn] = useState<boolean>(true);

  useEffect(() => {
    setSoundOn(isSoundEnabled());
    try {
      const saved = window.localStorage.getItem(
        THEME_STORAGE_KEY,
      ) as ProofPlayThemeId | null;
      if (saved) setThemeId(saved);
    } catch {
      // ignore
    }
    const onTheme = (ev: Event) => {
      const custom = ev as CustomEvent<ProofPlayThemeId>;
      if (custom.detail) setThemeId(custom.detail);
    };
    const onSound = (ev: Event) => {
      const custom = ev as CustomEvent<boolean>;
      setSoundOn(
        typeof custom.detail === "boolean" ? custom.detail : isSoundEnabled(),
      );
    };
    window.addEventListener("proofplay:theme-change", onTheme);
    window.addEventListener("proofplay:sound-change", onSound);
    return () => {
      window.removeEventListener("proofplay:theme-change", onTheme);
      window.removeEventListener("proofplay:sound-change", onSound);
    };
  }, []);

  interface NavItem {
    label: string;
    href: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: string;
    verifiedBadge?: boolean;
    goldBadge?: boolean;
  }

  const sections: Array<{ title: string; items: NavItem[] }> = [
    {
      title: "PLATFORM",
      items: [
        { label: "Game Lobby", href: "/", icon: Home, badge: "LIVE" },
        {
          label: "Fairness & WASM",
          href: "/fairness",
          icon: ShieldCheck,
          badge: "120b ZK",
          verifiedBadge: true,
        },
      ],
    },
    {
      title: "PROVABLY FAIR ORIGINALS",
      items: [
        {
          label: "Crash",
          href: "/originals/crash",
          icon: TrendingUp,
          badge: "HOT",
        },
        {
          label: "Mental Mines",
          href: "/originals/mines",
          icon: Bomb,
          badge: "GLS254",
          verifiedBadge: true,
        },
        { label: "Dice", href: "/originals/dice", icon: Dice5 },
        { label: "Plinko", href: "/originals/plinko", icon: Layers },
        { label: "Coinflip", href: "/originals/coinflip", icon: Coins },
        {
          label: "X-Roulette",
          href: "/originals/roulette",
          icon: Disc,
          badge: "14X",
        },
        {
          label: "Limbo",
          href: "/originals/limbo",
          icon: Rocket,
          badge: "10000X",
        },
        { label: "Keno", href: "/originals/keno", icon: LayoutGrid },
        { label: "Towers", href: "/originals/towers", icon: Building2 },
        {
          label: "ZK Cases",
          href: "/originals/cases",
          icon: Package,
          badge: "NEW",
        },
      ],
    },
    {
      title: "PVP ENCRYPTED CARDS",
      items: [
        {
          label: "Texas Hold'em",
          href: "/cards/poker",
          icon: Spade,
          badge: "9-MAX",
        },
        {
          label: "ZK Blackjack",
          href: "/cards/blackjack",
          icon: Spade,
          badge: "21",
        },
        {
          label: "ZK HiLo",
          href: "/cards/hilo",
          icon: ArrowUpDown,
          badge: "STREAK",
        },
      ],
    },
    {
      title: "1000X CRYPTO ARENA",
      items: [
        {
          label: "1000x Futures",
          href: "/futures",
          icon: Flame,
          badge: `$${tickers.MON.price.toFixed(2)}`,
        },
      ],
    },
    {
      title: "ECONOMY & REWARDS",
      items: [
        {
          label: "House Vault (ppLP)",
          href: "/vault",
          icon: Vault,
          badge: `${vaultApy}% APY`,
          goldBadge: true,
        },
        { label: "VIP & Rakeback", href: "/vip", icon: Award },
      ],
    },
  ];

  const renderNavBody = (isMobileDrawer: boolean) => {
    const isCollapsed = !isMobileDrawer && collapsed;
    return (
      <div className="flex flex-col h-full bg-[var(--bg-surface)] border-r border-[var(--border-subtle)] select-none">
        {/* Mobile Header: Brand + Close + 3-Theme Switcher + Wallet/Sound */}
        {isMobileDrawer ? (
          <div className="p-3.5 border-b border-[var(--border-subtle)] space-y-3 bg-[var(--bg-well)]">
            <div className="flex items-center justify-between">
              <BrandLogo variant="lockup" size={32} />
              <button
                type="button"
                onClick={onCloseMobile}
                aria-label="Close Menu"
                className="w-8 h-8 rounded-lg pp-btn-secondary flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Full 3-Theme Switcher on Mobile */}
            <div className="grid grid-cols-3 gap-1 pp-surface p-1 rounded-lg">
              {THEME_OPTIONS.map((opt) => {
                const active = themeId === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setThemeId(opt.id);
                      applyProofPlayTheme(opt.id);
                      playSfx("click", 1.1);
                    }}
                    className={`flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-bold cursor-pointer ${
                      active
                        ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-strong)]"
                        : "text-[var(--text-secondary)]"
                    }`}
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full border border-black/40"
                      style={{ backgroundColor: opt.swatch }}
                    />
                    <span>{opt.short}</span>
                  </button>
                );
              })}
            </div>

            {/* Wallet + Sound Quick Row */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={connectEip1193Wallet}
                className="flex-1 py-2 px-2.5 rounded-lg pp-btn-secondary text-xs font-medium flex items-center justify-between cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  <Wallet className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                  <span className="font-mono-num text-[11px]">
                    {walletAddress.slice(0, 6)}...{walletAddress.slice(-4)}
                  </span>
                </span>
                <span
                  className={`w-2 h-2 rounded-full ${
                    walletMode === "eip1193"
                      ? "bg-[var(--semantic-verified)]"
                      : "bg-[var(--semantic-gold)]"
                  }`}
                />
              </button>

              <button
                type="button"
                onClick={() => {
                  const next = !soundOn;
                  setSoundEnabled(next);
                  setSoundOn(next);
                  if (next) playSfx("click", 1.15);
                }}
                aria-label="Toggle Sound"
                className="w-9 h-9 rounded-lg pp-btn-secondary flex items-center justify-center cursor-pointer"
              >
                {soundOn ? (
                  <Volume2 className="w-4 h-4 text-[var(--text-primary)]" />
                ) : (
                  <VolumeX className="w-4 h-4 text-[var(--text-muted)]" />
                )}
              </button>
            </div>

            {rakebackMon > 0.01 ? (
              <button
                type="button"
                onClick={claimRakeback}
                className="w-full py-2 px-3 rounded-lg pp-btn-gold text-xs font-bold flex items-center justify-between cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Claim VIP {vipTier} Rakeback</span>
                </span>
                <span className="font-mono-num">
                  +{rakebackMon.toFixed(2)} MON
                </span>
              </button>
            ) : null}
          </div>
        ) : (
          /* Desktop Collapse Bar */
          <div className="hidden lg:flex items-center justify-between px-3 py-2.5 border-b border-[var(--border-subtle)]">
            {!isCollapsed ? (
              <span className="text-[10px] font-mono-num uppercase tracking-[0.14em] text-[var(--text-muted)]">
                Ledger Index
              </span>
            ) : null}
            <button
              type="button"
              onClick={onToggleCollapse}
              className="p-1.5 rounded-md pp-btn-secondary text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer mx-auto lg:mx-0"
              title={isCollapsed ? "Expand Sidebar" : "Collapse Sidebar"}
            >
              {isCollapsed ? (
                <ChevronRight className="w-3.5 h-3.5" />
              ) : (
                <ChevronLeft className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        )}

        {/* Scrollable Sections */}
        <div className="flex-1 overflow-y-auto py-3 px-2 space-y-5">
          {sections.map((section) => (
            <div key={section.title} className="space-y-0.5">
              {!isCollapsed ? (
                <div className="px-2.5 pb-1 text-[10px] font-mono-num font-semibold tracking-[0.12em] text-[var(--text-muted)]">
                  {section.title}
                </div>
              ) : null}

              {section.items.map((item) => {
                const Icon = item.icon;
                const active =
                  item.href === "/"
                    ? pathname === "/"
                    : pathname === item.href ||
                      pathname.startsWith(`${item.href}/`);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={onCloseMobile}
                    title={isCollapsed ? item.label : undefined}
                    className={`relative flex items-center justify-between gap-2 px-2.5 py-2.5 lg:py-2 rounded-lg text-xs font-medium transition-all ${
                      active
                        ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-strong)] shadow-[inset_0_1px_0_var(--specular-top)]"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-panel)] border border-transparent"
                    }`}
                  >
                    {active ? (
                      <span
                        className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r"
                        style={{ backgroundColor: "var(--brand-accent)" }}
                      />
                    ) : null}
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          item.verifiedBadge
                            ? "text-[var(--semantic-verified)]"
                            : item.goldBadge
                              ? "text-[var(--semantic-gold)]"
                              : active
                                ? "text-[var(--brand-accent)]"
                                : "text-[var(--text-muted)]"
                        }`}
                      />
                      {!isCollapsed ? (
                        <span className="truncate">{item.label}</span>
                      ) : null}
                    </div>

                    {!isCollapsed && item.badge ? (
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono-num font-semibold shrink-0 ${
                          item.verifiedBadge
                            ? "bg-[var(--semantic-verified-bg)] text-[var(--semantic-verified)] border border-[var(--semantic-verified-border)]"
                            : item.goldBadge
                              ? "bg-[var(--semantic-gold-bg)] text-[var(--semantic-gold)] border border-[var(--semantic-gold-border)]"
                              : "bg-[var(--bg-well)] text-[var(--text-secondary)] border border-[var(--border-subtle)]"
                        }`}
                      >
                        {item.badge}
                      </span>
                    ) : null}
                  </Link>
                );
              })}
            </div>
          ))}
        </div>

        {/* Bottom $PPLAY Burn & Monad Settlement Footnote */}
        {!isCollapsed ? (
          <div className="p-3 pb-safe-sheet border-t border-[var(--border-subtle)] bg-[var(--bg-well)] space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[var(--text-secondary)] flex items-center gap-1.5">
                <CircleDollarSign className="w-3.5 h-3.5 text-[var(--semantic-gold)]" />
                $PPLAY Burned
              </span>
              <span className="font-mono-num font-bold text-[var(--text-primary)]">
                {Math.round(pplayBurned).toLocaleString()}
              </span>
            </div>
            <div className="flex items-center justify-between text-[10px] font-mono-num text-[var(--text-muted)]">
              <span>Settled on Monad (10143)</span>
              <span className="flex items-center gap-1 text-[var(--semantic-verified)] font-semibold">
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--semantic-verified)]" />
                400ms
              </span>
            </div>
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <>
      <aside
        className={`hidden lg:block shrink-0 transition-all duration-200 ${
          collapsed ? "w-[68px]" : "w-[236px]"
        } h-[calc(100dvh-60px)] sticky top-[60px]`}
      >
        {renderNavBody(false)}
      </aside>

      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-[290px] max-w-[84vw] h-full shadow-2xl">
            {renderNavBody(true)}
          </div>
          <div
            className="flex-1 bg-black/70 backdrop-blur-xs"
            onClick={onCloseMobile}
          />
        </div>
      ) : null}
    </>
  );
}
