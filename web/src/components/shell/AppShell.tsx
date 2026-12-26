"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bomb, Flame, Home, ShieldCheck, Spade, Vault } from "lucide-react";
import { TopHeader } from "./TopHeader";
import { LeftSidebar } from "./LeftSidebar";
import { RightDrawer } from "./RightDrawer";
import { LiveActivityTable } from "./LiveActivityTable";
import { DepositWithdrawModal } from "./DepositWithdrawModal";

export function AppShell({ children }: { children: React.ReactNode }) {
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [mobileNavOpen, setMobileNavOpen] = useState<boolean>(false);
  const pathname = usePathname();

  const MOBILE_TABS = [
    { label: "Lobby", href: "/", icon: Home, match: "/" },
    { label: "Originals", href: "/originals/mines", icon: Bomb, match: "/originals" },
    { label: "Cards", href: "/cards/poker", icon: Spade, match: "/cards" },
    { label: "1000x", href: "/futures", icon: Flame, match: "/futures" },
    { label: "Vault", href: "/vault", icon: Vault, match: "/vault" },
    { label: "ZK Lab", href: "/fairness", icon: ShieldCheck, match: "/fairness" },
  ];

  return (
    <div className="min-h-dvh flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Zone 1: Pinned Architectural Top Header */}
      <TopHeader onToggleMobileNav={() => setMobileNavOpen((o) => !o)} />

      {/* Main 3-Column Workspace */}
      <div className="flex-1 flex min-w-0">
        {/* Zone 2: Left Collapsible Ledger Navigation Rail */}
        <LeftSidebar
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
          mobileOpen={mobileNavOpen}
          onCloseMobile={() => setMobileNavOpen(false)}
        />

        {/* Zone 3 + Zone 4: Center High-Frame-Rate Stage + Live Bet & ZK Proof Stream */}
        <main className="flex-1 min-w-0 px-3 sm:px-5 lg:px-6 py-3.5 sm:py-4 pb-safe-nav lg:pb-8 space-y-5 sm:space-y-6 overflow-x-clip pp-ledger-grid">
          {children}
          <LiveActivityTable />
        </main>

        {/* Zone 5: Right Dual-Mode Drawer (Bottom Sheet on Mobile, Sticky Rail on xl+) */}
        <RightDrawer />
      </div>

      {/* Monad L1Bridge Deposit / Outbox Withdraw Cashier Modal */}
      <DepositWithdrawModal />

      {/* Mobile Bottom 6-Tab Dock with Safe-Area Support */}
      <nav
        aria-label="Mobile Primary Navigation"
        style={{
          paddingBottom: "calc(0.35rem + env(safe-area-inset-bottom, 0px))",
        }}
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-[var(--bg-surface)]/96 backdrop-blur-md border-t border-[var(--border-strong)] shadow-[0_-8px_24px_rgba(0,0,0,0.45)] grid grid-cols-6 pt-1.5 px-1.5 gap-0.5"
      >
        {MOBILE_TABS.map((item) => {
          const Icon = item.icon;
          const active =
            item.match === "/"
              ? pathname === "/"
              : pathname.startsWith(item.match);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-lg text-[10px] font-semibold transition-colors ${
                active
                  ? "text-[var(--text-primary)] bg-[var(--bg-elevated)]"
                  : "text-[var(--text-secondary)] active:bg-[var(--bg-panel)]"
              }`}
            >
              {active ? (
                <span
                  style={{ backgroundColor: "var(--brand-accent)" }}
                  className="absolute top-0 left-3 right-3 h-[2px] rounded-b"
                />
              ) : null}
              <Icon
                className={`w-4 h-4 ${
                  active ? "text-[var(--brand-accent)]" : ""
                }`}
              />
              <span className="leading-none tracking-tight">{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
