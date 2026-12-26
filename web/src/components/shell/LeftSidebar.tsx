"use client";

import React from "react";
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
  TrendingUp,
  Vault,
} from "lucide-react";
import { usePlatform } from "@/context/PlatformContext";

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
  const { tickers, vaultApy, pplayBurned } = usePlatform();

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
        { label: "Casino Lobby", href: "/", icon: Home, badge: "LIVE" },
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
          label: "Mines",
          href: "/originals/mines",
          icon: Bomb,
          badge: "99% RTP",
        },
        { label: "Dice", href: "/originals/dice", icon: Dice5 },
        { label: "Plinko", href: "/originals/plinko", icon: Layers },
        {
          label: "Coinflip",
          href: "/originals/coinflip",
          icon: Coins,
        },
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
        {
          label: "Keno",
          href: "/originals/keno",
          icon: LayoutGrid,
        },
        {
          label: "Towers",
          href: "/originals/towers",
          icon: Building2,
        },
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
        {
          label: "VIP & Rakeback",
          href: "/vip",
          icon: Award,
        },
      ],
    },
  ];

  const navBody = (
    <div className="flex flex-col h-full bg-[#121622] border-r border-white/[0.07] select-none">
      {/* Collapse Bar (Desktop) */}
      <div className="hidden lg:flex items-center justify-between px-3 py-2.5 border-b border-white/[0.05]">
        {!collapsed ? (
          <span className="text-[10px] font-mono-num uppercase tracking-widest text-[#636D8A]">
            Navigation
          </span>
        ) : null}
        <button
          type="button"
          onClick={onToggleCollapse}
          className="p-1.5 rounded-lg bg-[#1A2032] hover:bg-[#232C44] text-[#9AA4BF] hover:text-white transition-colors cursor-pointer mx-auto lg:mx-0"
          title={collapsed ? "Expand Sidebar" : "Collapse Sidebar"}
        >
          {collapsed ? (
            <ChevronRight className="w-3.5 h-3.5" />
          ) : (
            <ChevronLeft className="w-3.5 h-3.5" />
          )}
        </button>
      </div>

      {/* Scrollable Sections */}
      <div className="flex-1 overflow-y-auto py-3 px-2.5 space-y-5">
        {sections.map((section) => (
          <div key={section.title} className="space-y-1">
            {!collapsed ? (
              <div className="px-2.5 pb-1 text-[10px] font-bold tracking-wider text-[#636D8A]">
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
                  title={collapsed ? item.label : undefined}
                  className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-medium transition-all ${
                    active
                      ? "bg-gradient-to-r from-[#6E54FF]/25 to-[#6E54FF]/10 text-white border border-[#6E54FF]/45 shadow-[0_0_15px_rgba(110,84,255,0.18)]"
                      : "text-[#9AA4BF] hover:text-white hover:bg-white/[0.04] border border-transparent"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        item.verifiedBadge
                          ? "text-[#12B76A]"
                          : item.goldBadge
                            ? "text-[#F5A623]"
                            : active
                              ? "text-[#8A73FF]"
                              : "text-[#9AA4BF]"
                      }`}
                    />
                    {!collapsed ? (
                      <span className="truncate">{item.label}</span>
                    ) : null}
                  </div>

                  {!collapsed && item.badge ? (
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono-num font-bold shrink-0 ${
                        item.verifiedBadge
                          ? "bg-[#12B76A]/15 text-[#12B76A] border border-[#12B76A]/30"
                          : item.goldBadge
                            ? "bg-[#F5A623]/15 text-[#F5A623] border border-[#F5A623]/30"
                            : "bg-[#1C2336] text-[#9AA4BF]"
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

      {/* Bottom $PPLAY Burn & Monad Live Ticker */}
      {!collapsed ? (
        <div className="p-3 border-t border-white/[0.07] bg-[#0B0D14]/60 space-y-2">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[#9AA4BF] flex items-center gap-1">
              <CircleDollarSign className="w-3.5 h-3.5 text-[#F5A623]" />
              $PPLAY Burned
            </span>
            <span className="font-mono-num font-bold text-white">
              {Math.round(pplayBurned).toLocaleString()}
            </span>
          </div>
          <div className="flex items-center justify-between text-[10px] text-[#636D8A]">
            <span>Monad ChainId 10143</span>
            <span className="flex items-center gap-1 text-[#12B76A] font-semibold">
              <span className="w-1.5 h-1.5 rounded-full bg-[#12B76A]" />
              400ms Blocks
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );

  return (
    <>
      {/* Desktop Persistent Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 transition-all duration-200 ${
          collapsed ? "w-[68px]" : "w-[236px]"
        } h-[calc(100vh-60px)] sticky top-[60px]`}
      >
        {navBody}
      </aside>

      {/* Mobile Slide-Over Sidebar */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 h-full">{navBody}</div>
          <div
            className="flex-1 bg-black/60 backdrop-blur-xs"
            onClick={onCloseMobile}
          />
        </div>
      ) : null}
    </>
  );
}
