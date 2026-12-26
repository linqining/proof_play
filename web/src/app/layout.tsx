import type { Metadata, Viewport } from "next";
import "./globals.css";
import { PlatformProviders } from "@/context/PlatformContext";
import { AppShell } from "@/components/shell/AppShell";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
  themeColor: "#0b0e0d",
};

export const metadata: Metadata = {
  title: "ProofPlay · Provably Fair ZK Gaming & 1000x Arena on Monad",
  description:
    "Rollbit-grade high-frequency crypto gaming powered by poker_protocol Mental Poker, MagnetarVM 120-bit RV64IM zkVM, in-browser WASM verification, and Monad sub-second finality.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="dark" data-theme="ink-ledger">
      <body>
        <PlatformProviders>
          <AppShell>{children}</AppShell>
        </PlatformProviders>
      </body>
    </html>
  );
}
