"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Box,
  Cpu,
  Crown,
  Flame,
  Gem,
  KeyRound,
  Layers,
  PackageOpen,
  Shield,
  ShieldCheck,
  Sparkles,
  TableProperties,
  Trophy,
  Zap,
} from "lucide-react";
import { usePlatform } from "@/context/PlatformContext";
import {
  CASES_CATALOG,
  CaseDefinition,
  CaseItem,
  CaseItemIcon,
  computeCaseRtpPct,
  getCaseById,
  pickCaseItemFromRoll,
  RARITY_STYLES,
} from "@/lib/casesCatalog";
import {
  bytesToUniform52,
  hmacSha256Bytes,
  ProofReceipt,
} from "@/lib/cryptoEngine";
import { playSfx } from "@/lib/soundFx";

const REEL_LENGTH = 64;
const WIN_INDEX = 48;
const TILE_WIDTH = 148;
const TILE_GAP = 10;
const TILE_STRIDE = TILE_WIDTH + TILE_GAP;

function renderItemIcon(
  icon: CaseItemIcon,
  className = "w-7 h-7",
  color?: string,
) {
  const style = color ? { color } : undefined;
  switch (icon) {
    case "crown":
      return <Crown className={className} style={style} />;
    case "cpu":
      return <Cpu className={className} style={style} />;
    case "shield":
      return <Shield className={className} style={style} />;
    case "zap":
      return <Zap className={className} style={style} />;
    case "key":
      return <KeyRound className={className} style={style} />;
    case "flame":
      return <Flame className={className} style={style} />;
    case "layers":
      return <Layers className={className} style={style} />;
    case "gem":
      return <Gem className={className} style={style} />;
    case "trophy":
      return <Trophy className={className} style={style} />;
    default:
      return <Sparkles className={className} style={style} />;
  }
}

function buildIdleReel(caseDef: CaseDefinition): CaseItem[] {
  const out: CaseItem[] = [];
  for (let i = 0; i < 18; i++) {
    out.push(caseDef.items[i % caseDef.items.length]);
  }
  return out;
}

function buildSpinReel(
  caseDef: CaseDefinition,
  winningItem: CaseItem,
  entropySeed: Uint8Array,
): CaseItem[] {
  const strip: CaseItem[] = [];
  for (let i = 0; i < REEL_LENGTH; i++) {
    if (i === WIN_INDEX) {
      strip.push(winningItem);
      continue;
    }
    const a = entropySeed[i % entropySeed.length];
    const b = entropySeed[(i * 7 + 13) % entropySeed.length];
    const rollBps = (((a * 257 + b * 31 + i * 997) % 10000) + 10000) % 10000;
    strip.push(pickCaseItemFromRoll(caseDef, rollBps));
  }
  return strip;
}

interface UnboxHistoryEntry {
  id: string;
  caseName: string;
  item: CaseItem;
  rollBps: number;
}

export default function CasesGamePage() {
  const {
    balanceMon,
    activeServerSeed,
    clientSeed,
    consumeNonce,
    recordGameSettlement,
    inspectReceipt,
  } = usePlatform();

  const [selectedCaseId, setSelectedCaseId] =
    useState<CaseDefinition["id"]>("monad-starter");
  const selectedCase = useMemo(
    () => getCaseById(selectedCaseId),
    [selectedCaseId],
  );

  const [fastUnbox, setFastUnbox] = useState<boolean>(false);
  const [showDropTable, setShowDropTable] = useState<boolean>(true);
  const [spinning, setSpinning] = useState<boolean>(false);

  const [reelItems, setReelItems] = useState<CaseItem[]>(() =>
    buildIdleReel(CASES_CATALOG[0]),
  );
  const [reelOffsetPx, setReelOffsetPx] = useState<number>(0);
  const [wonItem, setWonItem] = useState<CaseItem | null>(null);
  const [lastRollBps, setLastRollBps] = useState<number | null>(null);
  const [lastReceipt, setLastReceipt] = useState<ProofReceipt | null>(null);
  const [history, setHistory] = useState<UnboxHistoryEntry[]>([]);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  const handleSelectCase = (id: CaseDefinition["id"]) => {
    if (spinning) return;
    playSfx("click");
    const nextCase = getCaseById(id);
    setSelectedCaseId(id);
    setReelItems(buildIdleReel(nextCase));
    setReelOffsetPx(0);
    setWonItem(null);
    setLastRollBps(null);
  };

  const openCase = async () => {
    if (spinning || balanceMon < selectedCase.priceMon) return;

    playSfx("click");
    setSpinning(true);
    setWonItem(null);

    const n = consumeNonce();
    const h = await hmacSha256Bytes(
      activeServerSeed,
      `cases:${selectedCase.id}:${clientSeed}:${n}`,
    );
    const u = bytesToUniform52(h);
    const rollBps = Math.min(9999, Math.floor(u * 10000));
    const drawnItem = pickCaseItemFromRoll(selectedCase, rollBps);

    const strip = buildSpinReel(selectedCase, drawnItem, h);
    setReelItems(strip);
    setReelOffsetPx(0);

    const subTileJitter = (((h[12] << 8) | h[13]) % 69) - 34;

    const viewportWidth = viewportRef.current?.clientWidth ?? 720;
    const winTileCenter = WIN_INDEX * TILE_STRIDE + TILE_WIDTH / 2;
    const targetOffset = Math.max(
      0,
      winTileCenter - viewportWidth / 2 + subTileJitter,
    );

    const durationMs = fastUnbox ? 680 : 3050;
    const startTime = performance.now();
    let lastCrossedIdx = -1;

    const finishUnbox = async () => {
      setReelOffsetPx(targetOffset);
      setSpinning(false);
      setWonItem(drawnItem);
      setLastRollBps(rollBps);

      if (
        drawnItem.rarity === "Mythic Gold" ||
        drawnItem.rarity === "Epic" ||
        drawnItem.multiplier >= 3
      ) {
        playSfx("bigwin");
      } else if (drawnItem.multiplier >= 1) {
        playSfx("win");
      } else {
        playSfx("coin");
      }

      setHistory((prev) => [
        {
          id: `${n}-${Date.now()}`,
          caseName: selectedCase.name,
          item: drawnItem,
          rollBps,
        },
        ...prev.slice(0, 9),
      ]);

      const receipt = await recordGameSettlement({
        domain: "originals",
        gameKey: "cases",
        gameName: `ZK Case · ${selectedCase.name}`,
        wagerMon: selectedCase.priceMon,
        payoutMon: drawnItem.valueMon,
        multiplier: drawnItem.multiplier,
        usedNonce: n,
        summaryDetail: `Unboxed [${drawnItem.rarity}] ${drawnItem.name} (${drawnItem.valueMon.toFixed(2)} MON · ${drawnItem.multiplier.toFixed(2)}x) @ roll ${rollBps}/10000`,
      });
      setLastReceipt(receipt);
    };

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - t, 4.4);
      const currentOffset = targetOffset * eased;
      setReelOffsetPx(currentOffset);

      const centerPos = currentOffset + viewportWidth / 2;
      const crossedIdx = Math.floor(centerPos / TILE_STRIDE);
      if (crossedIdx !== lastCrossedIdx && t < 0.995) {
        lastCrossedIdx = crossedIdx;
        const pitch = 0.88 + (1 - t) * 0.28;
        playSfx("tick", pitch);
      }

      if (t < 1) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
        void finishUnbox();
      }
    };

    rafRef.current = requestAnimationFrame(tick);
  };

  const rtpPct = computeCaseRtpPct(selectedCase);
  const winRarityStyle = wonItem ? RARITY_STYLES[wonItem.rarity] : null;

  return (
    <div className="space-y-4">
      <style jsx>{`
        @keyframes win-card-pop {
          0% { transform: scale(0.92) translateY(8px); opacity: 0; }
          65% { transform: scale(1.02) translateY(-2px); opacity: 1; }
          100% { transform: scale(1) translateY(0); opacity: 1; }
        }
        .win-reveal-anim {
          animation: win-card-pop 0.36s cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
      `}</style>

      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <PackageOpen
            style={{ color: "var(--semantic-gold)" }}
            className="w-5 h-5"
          />
          <h1 className="font-display font-extrabold text-xl text-[var(--text-primary)]">
            ZK Cases &amp; Lootboxes
          </h1>
          <span
            style={{
              backgroundColor: "var(--semantic-verified-bg)",
              borderColor: "var(--semantic-verified-border)",
              color: "var(--semantic-verified)",
            }}
            className="px-2 py-0.5 rounded border text-[10px] font-bold"
          >
            10,000-BPS Drop Table · HMAC-SHA256 Verified
          </span>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span className="pp-panel px-2.5 py-1 rounded-lg font-mono-num text-[var(--text-secondary)]">
            Balance:{" "}
            <b style={{ color: "var(--semantic-gold)" }}>
              {balanceMon.toFixed(2)} MON
            </b>
          </span>
        </div>
      </div>

      {/* 3 Curated Case Selector Cards (Swipeable horizontal rail on mobile, 3-col grid on md+) */}
      <div className="flex md:grid md:grid-cols-3 gap-2.5 sm:gap-3 overflow-x-auto no-scrollbar pb-1">
        {CASES_CATALOG.map((c) => {
          const isSelected = c.id === selectedCase.id;
          const topItem = c.items[c.items.length - 1];
          return (
            <button
              key={c.id}
              type="button"
              disabled={spinning}
              onClick={() => handleSelectCase(c.id)}
              style={
                isSelected
                  ? {
                      backgroundColor: "var(--bg-elevated)",
                      borderColor: "var(--brand-primary)",
                    }
                  : undefined
              }
              className={`min-w-[248px] md:min-w-0 shrink-0 text-left rounded-2xl p-3.5 sm:p-4 border transition-all cursor-pointer disabled:cursor-not-allowed ${
                isSelected
                  ? "shadow-md"
                  : "pp-panel hover:border-[var(--border-strong)]"
              }`}
            >
              <div className="flex items-start justify-between gap-2 mb-2">
                <div className="flex items-center gap-2.5">
                  <div
                    className="w-10 h-10 rounded-xl flex items-center justify-center border"
                    style={{
                      backgroundColor: `${c.accentHex}1A`,
                      borderColor: `${c.accentHex}55`,
                    }}
                  >
                    <Box className="w-5 h-5" style={{ color: c.accentHex }} />
                  </div>
                  <div>
                    <div className="font-display font-extrabold text-sm text-[var(--text-primary)]">
                      {c.name}
                    </div>
                    <div
                      style={{ color: "var(--semantic-gold)" }}
                      className="font-mono-num text-xs font-bold"
                    >
                      {c.priceMon.toFixed(0)} MON
                    </div>
                  </div>
                </div>
                <span
                  className="px-2 py-0.5 rounded-md text-[10px] font-mono-num font-bold border"
                  style={{
                    color: c.accentHex,
                    backgroundColor: `${c.accentHex}1A`,
                    borderColor: `${c.accentHex}44`,
                  }}
                >
                  {c.badge}
                </span>
              </div>
              <p className="text-[11px] text-[var(--text-secondary)] line-clamp-2 mb-2.5">
                {c.tagline}
              </p>
              <div className="flex items-center justify-between text-[10px] font-mono-num text-[var(--text-muted)] pt-2 border-t border-[var(--border-subtle)]">
                <span>RTP {computeCaseRtpPct(c).toFixed(1)}%</span>
                <span style={{ color: "var(--semantic-gold)" }}>
                  Top: {topItem.valueMon.toLocaleString()} MON
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Main Unboxing Reel Stage */}
      <div className="pp-panel pp-ledger-grid rounded-2xl p-4 sm:p-6 space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-display font-extrabold text-lg text-[var(--text-primary)]">
                {selectedCase.name}
              </h2>
              <span
                style={{ color: "var(--semantic-gold)" }}
                className="pp-well px-2 py-0.5 rounded font-mono-num text-xs font-bold"
              >
                {selectedCase.priceMon} MON
              </span>
              <span className="text-[11px] font-mono-num text-[var(--text-secondary)]">
                {rtpPct}% Expected RTP
              </span>
            </div>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              {selectedCase.tagline}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                playSfx("click");
                setFastUnbox((v) => !v);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                fastUnbox
                  ? "pp-btn-primary"
                  : "pp-well text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Zap className="w-3.5 h-3.5" />
              <span>Fast Unbox</span>
            </button>

            <button
              type="button"
              onClick={() => {
                playSfx("click");
                setShowDropTable((v) => !v);
              }}
              className="pp-btn-secondary px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <TableProperties className="w-3.5 h-3.5" />
              <span>
                {showDropTable ? "Hide Drop Table" : "Show Drop Table"}
              </span>
            </button>
          </div>
        </div>

        {/* Horizontal Unboxing Reel Viewport */}
        <div
          ref={viewportRef}
          className="pp-well relative w-full h-[164px] sm:h-[188px] rounded-2xl overflow-hidden select-none"
        >
          <div
            className="pointer-events-none absolute inset-y-0 left-0 w-24 z-20"
            style={{
              background:
                "linear-gradient(90deg, var(--bg-well) 0%, transparent 100%)",
            }}
          />
          <div
            className="pointer-events-none absolute inset-y-0 right-0 w-24 z-20"
            style={{
              background:
                "linear-gradient(270deg, var(--bg-well) 0%, transparent 100%)",
            }}
          />

          {/* Center Ivory & Brass Needle */}
          <div className="pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 z-30 flex flex-col items-center justify-between">
            <div className="w-0 h-0 border-l-[7px] border-l-transparent border-r-[7px] border-r-transparent border-t-[9px] border-t-[#D49A2A]" />
            <div className="w-[2px] flex-1 bg-[#F3F0E7] shadow-[0_0_10px_rgba(243,240,231,0.75)]" />
            <div className="w-0 h-0 border-l-[7px] border-l-transparent border-r-[7px] border-r-transparent border-b-[9px] border-b-[#D49A2A]" />
          </div>

          <div
            className="absolute inset-y-0 left-0 flex items-center will-change-transform"
            style={{
              gap: `${TILE_GAP}px`,
              transform: `translate3d(${-reelOffsetPx}px, 0, 0)`,
            }}
          >
            {reelItems.map((item, idx) => {
              const rs = RARITY_STYLES[item.rarity];
              const isWinnerTile = !spinning && wonItem && idx === WIN_INDEX;

              return (
                <div
                  key={`${item.id}-${idx}`}
                  style={{
                    width: `${TILE_WIDTH}px`,
                    backgroundColor: rs.bg,
                    borderColor: isWinnerTile ? rs.color : rs.border,
                    boxShadow: isWinnerTile ? rs.glow : undefined,
                  }}
                  className={`h-[144px] shrink-0 rounded-xl border p-3 flex flex-col items-center justify-between text-center transition-transform duration-200 ${
                    isWinnerTile ? "scale-[1.05]" : ""
                  }`}
                >
                  <span
                    className="px-2 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider"
                    style={{
                      color: rs.color,
                      backgroundColor: rs.badgeBg,
                    }}
                  >
                    {item.rarity}
                  </span>

                  <div
                    className="pp-well w-11 h-11 rounded-xl flex items-center justify-center border"
                    style={{ borderColor: rs.border }}
                  >
                    {renderItemIcon(item.icon, "w-6 h-6", rs.color)}
                  </div>

                  <div className="w-full">
                    <div className="text-[11px] font-bold text-[var(--text-primary)] truncate">
                      {item.name}
                    </div>
                    <div
                      style={{ color: "var(--semantic-gold)" }}
                      className="font-mono-num text-[11px] font-bold"
                    >
                      {item.valueMon.toLocaleString()} MON
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Action Bar + Dramatic Win Reveal Card */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
          <div className="lg:col-span-5 space-y-2.5">
            <button
              type="button"
              disabled={spinning || balanceMon < selectedCase.priceMon}
              onClick={openCase}
              className="pp-btn-primary w-full py-4 rounded-xl font-display font-extrabold text-base disabled:opacity-45 flex items-center justify-center gap-2 cursor-pointer"
            >
              <PackageOpen className="w-5 h-5" />
              <span>
                {spinning
                  ? "Unboxing Provably Fair Drop..."
                  : `Unbox ${selectedCase.name} · ${selectedCase.priceMon} MON`}
              </span>
            </button>

            {lastReceipt ? (
              <button
                type="button"
                onClick={() => inspectReceipt(lastReceipt)}
                className="pp-receipt w-full p-2.5 rounded-xl text-xs font-bold flex items-center justify-between cursor-pointer"
              >
                <span
                  style={{ color: "var(--receipt-verified)" }}
                  className="flex items-center gap-1.5"
                >
                  <ShieldCheck className="w-4 h-4" />
                  ZK Proof {lastReceipt.id}
                  {lastRollBps !== null ? ` (Roll ${lastRollBps}/10000)` : ""}
                </span>
                <span className="font-mono-num text-[var(--receipt-fg)]">
                  Verify in WASM →
                </span>
              </button>
            ) : null}
          </div>

          <div className="lg:col-span-7">
            {wonItem && winRarityStyle ? (
              <div
                className="win-reveal-anim rounded-2xl p-4 border flex items-center justify-between gap-4 flex-wrap"
                style={{
                  backgroundColor: winRarityStyle.bg,
                  borderColor: winRarityStyle.color,
                  boxShadow: winRarityStyle.glow,
                }}
              >
                <div className="flex items-center gap-3.5">
                  <div
                    className="pp-well w-14 h-14 rounded-2xl border flex items-center justify-center shrink-0"
                    style={{ borderColor: winRarityStyle.color }}
                  >
                    {renderItemIcon(
                      wonItem.icon,
                      "w-7 h-7",
                      winRarityStyle.color,
                    )}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span
                        className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider"
                        style={{
                          color: winRarityStyle.color,
                          backgroundColor: winRarityStyle.badgeBg,
                        }}
                      >
                        {wonItem.rarity}
                      </span>
                      <span className="text-[11px] font-mono-num text-[var(--text-secondary)]">
                        {wonItem.dropRatePct.toFixed(2)}% Drop Rate
                      </span>
                    </div>
                    <div className="font-display font-extrabold text-lg text-[var(--text-primary)] mt-0.5">
                      {wonItem.name}
                    </div>
                    <div className="text-xs text-[var(--text-secondary)]">
                      {wonItem.subtitle}
                    </div>
                  </div>
                </div>

                <div className="text-right ml-auto">
                  <div
                    style={{ color: "var(--semantic-gold)" }}
                    className="font-mono-num font-extrabold text-xl"
                  >
                    +{wonItem.valueMon.toLocaleString()} MON
                  </div>
                  <div
                    style={{
                      color:
                        wonItem.multiplier >= 1
                          ? "var(--semantic-verified)"
                          : "var(--semantic-danger)",
                    }}
                    className="font-mono-num text-xs font-bold"
                  >
                    {wonItem.multiplier.toFixed(2)}x (
                    {wonItem.valueMon - selectedCase.priceMon >= 0 ? "+" : ""}
                    {(wonItem.valueMon - selectedCase.priceMon).toFixed(2)} MON)
                  </div>
                </div>
              </div>
            ) : (
              <div className="pp-well rounded-2xl p-4 flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <div>
                  <div className="font-bold text-[var(--text-primary)]">
                    {spinning
                      ? "Evaluating HMAC-SHA256 Drop Entropy..."
                      : "Ready to Unbox"}
                  </div>
                  <div className="mt-0.5">
                    Every spin draws a single 52-bit uniform integer mapped
                    transparently to 10,000 basis points.
                  </div>
                </div>
                <Sparkles className="w-5 h-5 text-[var(--brand-accent)] shrink-0" />
              </div>
            )}
          </div>
        </div>
      </div>

      {history.length > 0 ? (
        <div className="pp-panel rounded-2xl p-3.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-2">
            Recent Unboxings
          </div>
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {history.map((entry) => {
              const rs = RARITY_STYLES[entry.item.rarity];
              return (
                <div
                  key={entry.id}
                  style={{
                    backgroundColor: rs.bg,
                    borderColor: rs.border,
                  }}
                  className="shrink-0 px-3 py-2 rounded-xl border flex items-center gap-2.5"
                >
                  {renderItemIcon(entry.item.icon, "w-4 h-4", rs.color)}
                  <div>
                    <div className="text-xs font-bold text-[var(--text-primary)] leading-tight">
                      {entry.item.name}
                    </div>
                    <div
                      style={{ color: "var(--semantic-gold)" }}
                      className="font-mono-num text-[10px]"
                    >
                      {entry.item.valueMon.toLocaleString()} MON (
                      {entry.item.multiplier.toFixed(2)}x)
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {showDropTable ? (
        <div className="pp-panel rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <h3 className="font-display font-extrabold text-sm text-[var(--text-primary)]">
                Exact Drop Table · {selectedCase.name}
              </h3>
              <span className="pp-well px-2 py-0.5 rounded font-mono-num text-[10px] text-[var(--brand-accent)]">
                Sum ={" "}
                {selectedCase.items
                  .reduce((s, i) => s + i.dropRatePct, 0)
                  .toFixed(2)}
                % (10,000 BPS)
              </span>
            </div>
            <span className="text-[11px] font-mono-num text-[var(--text-secondary)]">
              5 Rarity Tiers · Transparent House Math
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {selectedCase.items.map((item) => {
              const rs = RARITY_STYLES[item.rarity];
              return (
                <div
                  key={item.id}
                  style={{
                    backgroundColor: rs.bg,
                    borderColor: rs.border,
                  }}
                  className="rounded-xl border p-3.5 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className="pp-well w-11 h-11 rounded-xl border flex items-center justify-center shrink-0"
                      style={{ borderColor: rs.border }}
                    >
                      {renderItemIcon(item.icon, "w-5 h-5", rs.color)}
                    </div>
                    <div className="min-w-0">
                      <span
                        className="inline-block px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider mb-0.5"
                        style={{
                          color: rs.color,
                          backgroundColor: rs.badgeBg,
                        }}
                      >
                        {item.rarity}
                      </span>
                      <div className="text-xs font-bold text-[var(--text-primary)] truncate">
                        {item.name}
                      </div>
                      <div className="text-[10px] text-[var(--text-secondary)] truncate">
                        {item.subtitle}
                      </div>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <div
                      style={{ color: "var(--semantic-gold)" }}
                      className="font-mono-num text-xs font-extrabold"
                    >
                      {item.valueMon.toLocaleString()} MON
                    </div>
                    <div className="font-mono-num text-[11px] font-bold text-[var(--text-primary)]">
                      {item.multiplier.toFixed(2)}x
                    </div>
                    <div className="font-mono-num text-[10px] text-[var(--text-secondary)]">
                      {item.dropRatePct.toFixed(2)}%
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
