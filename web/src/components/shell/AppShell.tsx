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
    { label: "Lobby", href: "/", icon: Home },
    { label: "Originals", href: "/originals/mines", icon: Bomb },
    { label: "Poker", href: "/cards/poker", icon: Spade },
    { label: "1000x", href: "/futures", icon: Flame },
    { label: "Vault", href: "/vault", icon: Vault },
    { label: "ZK Lab", href: "/fairness", icon: ShieldCheck },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#0B0D14] text-[#F5F7FF]">
      {/* Zone 1: Pinned 60px Top Header */}
      <TopHeader onToggleMobileNav={() => setMobileNavOpen((o) => !o)} />

      {/* Main 3-Column Workspace */}
      <div className="flex-1 flex min-w-0">
        {/* Zone 2: Left Collapsible Navigation Rail */}
        <LeftSidebar
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
          mobileOpen={mobileNavOpen}
          onCloseMobile={() => setMobileNavOpen(false)}
        />

        {/* Zone 3 + Zone 4: Center High-Frame-Rate Stage + Live Bet & ZK Proof Stream */}
        <main className="flex-1 min-w-0 px-3 sm:px-5 lg:px-6 py-4 pb-20 lg:pb-8 space-y-6 overflow-x-hidden">
          {children}
          <LiveActivityTable />
        </main>

        {/* Zone 5: Right Dual-Mode Drawer (Trollbox Chat + Browser WASM Verifier) */}
        <RightDrawer />
      </div>

      {/* Monad L1Bridge Deposit / Outbox Withdraw Cashier Modal */}
      <DepositWithdrawModal />

      {/* Mobile Bottom 6-Tab Persistent Bar */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-[#121622]/95 backdrop-blur-md border-t border-white/10 grid grid-cols-6 py-1.5 px-1">
        {MOBILE_TABS.map((item) => {
          const Icon = item.icon;
          const active =
            item.href === "/"
              ? pathname === "/"
              : pathname.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 rounded-lg text-[10px] font-semibold ${
                active ? "text-[#8A73FF]" : "text-[#9AA4BF]"
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
