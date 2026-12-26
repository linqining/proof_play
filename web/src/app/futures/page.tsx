"use client";

import React, { useEffect, useRef, useState } from "react";
import { Flame, ShieldCheck, TrendingDown, TrendingUp } from "lucide-react";
import { AssetSymbol, usePlatform } from "@/context/PlatformContext";
import {
  computeFuturesBustPrice,
  computeFuturesPnl,
  ProofReceipt,
} from "@/lib/cryptoEngine";
import { playSfx } from "@/lib/soundFx";

export default function FuturesArenaPage() {
  const {
    balanceMon,
    tickers,
    positions,
    openFuturesPosition,
    closeFuturesPosition,
    inspectReceipt,
  } = usePlatform();

  const [symbol, setSymbol] = useState<AssetSymbol>("MON");
  const [side, setSide] = useState<"long" | "short">("long");
  const [collateral, setCollateral] = useState<string>("25");
  const [leverage, setLeverage] = useState<number>(250);
  const [feeMode, setFeeMode] = useState<"pnl-cut" | "flat">("pnl-cut");
  const [priceFlash, setPriceFlash] = useState<"up" | "down" | null>(null);
  const [lastClosedReceipt, setLastClosedReceipt] =
    useState<ProofReceipt | null>(null);

  const prevPriceRef = useRef<{ sym: AssetSymbol; price: number }>({
    sym: symbol,
    price: tickers[symbol].price,
  });

  const activeTicker = tickers[symbol];
  const estBustPrice = computeFuturesBustPrice(
    activeTicker.price,
    leverage,
    side,
  );

  useEffect(() => {
    const prev = prevPriceRef.current;
    if (prev.sym === symbol && activeTicker.price !== prev.price) {
      setPriceFlash(activeTicker.price > prev.price ? "up" : "down");
      const timer = setTimeout(() => setPriceFlash(null), 380);
      prevPriceRef.current = { sym: symbol, price: activeTicker.price };
      return () => clearTimeout(timer);
    }
    prevPriceRef.current = { sym: symbol, price: activeTicker.price };
  }, [symbol, activeTicker.price]);

  const openPositionsForSymbol = positions.filter(
    (p) => p.status === "open" && p.symbol === symbol,
  );

  const hist = activeTicker.history;
  const chartMinX = 16;
  const chartMaxX = 516;
  const chartTopY = 22;
  const chartBottomY = 232;

  const refPrices = [...hist];
  const primaryPos = openPositionsForSymbol[0];
  if (primaryPos) {
    refPrices.push(primaryPos.entryPrice);
  }
  const minP = Math.min(...refPrices) * 0.9994;
  const maxP = Math.max(...refPrices) * 1.0006;
  const span = Math.max(0.0001, maxP - minP);
  const toY = (p: number) =>
    chartBottomY - ((p - minP) / span) * (chartBottomY - chartTopY);

  const coords = hist.map((p, idx) => ({
    x:
      chartMinX +
      (idx / Math.max(1, hist.length - 1)) * (chartMaxX - chartMinX),
    y: toY(p),
  }));
  const polylinePoints = coords.map((c) => `${c.x},${c.y}`).join(" ");
  const areaPoints = `${chartMinX},${chartBottomY} ${polylinePoints} ${chartMaxX},${chartBottomY}`;
  const lastCoord = coords[coords.length - 1] ?? { x: chartMaxX, y: 125 };

  const formatPrice = (p: number) =>
    p.toLocaleString("en-US", {
      minimumFractionDigits: p < 20 ? 4 : 2,
      maximumFractionDigits: p < 20 ? 4 : 2,
    });

  const handleOpenTrade = () => {
    const col = Number(collateral);
    if (!Number.isFinite(col) || col <= 0 || col > balanceMon) return;
    playSfx("coin", side === "long" ? 1.15 : 0.92);
    openFuturesPosition({
      symbol,
      side,
      collateralMon: col,
      leverage,
      feeMode,
    });
  };

  const chartStroke =
    priceFlash === "down" ? "var(--semantic-danger)" : "var(--brand-accent)";

  return (
    <div className="space-y-4">
      {/* Top Asset Switcher Bar */}
      <div className="pp-panel flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 rounded-2xl p-2.5 sm:p-3">
        <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto flex-wrap">
          {(["MON", "BTC", "ETH", "SOL"] as const).map((sym) => {
            const t = tickers[sym];
            const selected = sym === symbol;
            return (
              <button
                key={sym}
                type="button"
                onClick={() => {
                  playSfx("click");
                  setSymbol(sym);
                }}
                style={
                  selected
                    ? {
                        backgroundColor: "var(--bg-elevated)",
                        borderColor: "var(--brand-primary)",
                      }
                    : undefined
                }
                className={`px-3.5 py-2 rounded-xl text-left border transition-all cursor-pointer ${
                  selected
                    ? "shadow-sm"
                    : "pp-well hover:border-[var(--border-strong)]"
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-bold text-[var(--text-primary)]">
                  <span>{sym}/USD</span>
                  <span
                    style={{ color: "var(--semantic-verified)" }}
                    className="text-[10px] font-mono-num"
                  >
                    +{t.change24h}%
                  </span>
                </div>
                <div className="font-mono-num font-bold text-sm text-[var(--text-primary)] mt-0.5">
                  ${formatPrice(t.price)}
                </div>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span
            style={{
              backgroundColor: "var(--semantic-verified-bg)",
              borderColor: "var(--semantic-verified-border)",
              color: "var(--semantic-verified)",
            }}
            className="px-2.5 py-1 rounded-lg border font-bold flex items-center gap-1"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Zero Scam-Wick · MagnetarVM Liquidation Proof
          </span>
        </div>
      </div>

      {/* Main Trading Workspace: Chart + 1000x Order Ticket */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left High-Frequency Price Feed Chart */}
        <div className="lg:col-span-8 pp-panel rounded-2xl p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-2">
            <div>
              <div className="text-xs text-[var(--text-secondary)]">
                {activeTicker.name} Sub-Second Oracle Index
              </div>
              <div
                style={
                  priceFlash === "up"
                    ? {
                        color: "var(--semantic-long)",
                        backgroundColor: "var(--semantic-verified-bg)",
                      }
                    : priceFlash === "down"
                      ? {
                          color: "var(--semantic-danger)",
                          backgroundColor: "rgba(217, 72, 65, 0.14)",
                        }
                      : undefined
                }
                className="font-display font-extrabold text-2xl sm:text-3xl font-mono-num transition-colors duration-200 inline-flex items-center gap-2 px-1.5 -ml-1.5 rounded-lg text-[var(--text-primary)]"
              >
                <span>${formatPrice(activeTicker.price)}</span>
                {priceFlash === "up" ? (
                  <TrendingUp className="w-5 h-5" />
                ) : priceFlash === "down" ? (
                  <TrendingDown className="w-5 h-5" />
                ) : null}
              </div>
            </div>
            <div className="text-right text-xs font-mono-num text-[var(--text-secondary)]">
              <div>0% Slippage Execution</div>
              <div className="text-[var(--brand-accent)] font-bold">
                Max Leverage: 1,000x
              </div>
            </div>
          </div>

          <div className="pp-well rounded-xl p-2">
            <svg viewBox="0 0 620 255" className="w-full h-[205px] sm:h-[270px] select-none">
              <defs>
                <linearGradient id="futuresAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset="0%"
                    stopColor={chartStroke}
                    stopOpacity="0.28"
                  />
                  <stop
                    offset="100%"
                    stopColor={chartStroke}
                    stopOpacity="0.0"
                  />
                </linearGradient>
              </defs>

              {[36, 98, 160, 222].map((y) => (
                <line
                  key={y}
                  x1={chartMinX}
                  y1={y}
                  x2={chartMaxX}
                  y2={y}
                  stroke="rgba(243,240,231,0.07)"
                  strokeDasharray="3 4"
                />
              ))}

              <polygon points={areaPoints} fill="url(#futuresAreaGrad)" />

              <polyline
                fill="none"
                stroke={chartStroke}
                strokeWidth="2.6"
                strokeLinejoin="round"
                strokeLinecap="round"
                points={polylinePoints}
              />

              {openPositionsForSymbol.slice(0, 2).map((pos, idx) => {
                const entryY = Math.max(
                  16,
                  Math.min(234, toY(pos.entryPrice)),
                );
                const rawBustY = Math.max(
                  16,
                  Math.min(234, toY(pos.bustPrice)),
                );
                const bustY =
                  Math.abs(rawBustY - entryY) < 22
                    ? Math.max(
                        16,
                        Math.min(
                          238,
                          entryY + (rawBustY >= entryY ? 22 : -22),
                        ),
                      )
                    : rawBustY;

                return (
                  <g key={pos.id}>
                    <line
                      x1={chartMinX}
                      y1={entryY}
                      x2={chartMaxX}
                      y2={entryY}
                      stroke="#D49A2A"
                      strokeWidth="1.25"
                      strokeDasharray="5 3"
                    />
                    {idx === 0 ? (
                      <g
                        transform={`translate(${chartMaxX + 4}, ${entryY - 10})`}
                      >
                        <rect
                          width="96"
                          height="20"
                          rx="5"
                          fill="#1B160B"
                          stroke="#D49A2A"
                          strokeWidth="1"
                        />
                        <text
                          x="48"
                          y="13"
                          textAnchor="middle"
                          fill="#E7B247"
                          fontSize="9"
                          fontWeight="700"
                          fontFamily="Roboto Mono, monospace"
                        >
                          ENTRY ${formatPrice(pos.entryPrice)}
                        </text>
                      </g>
                    ) : null}

                    <line
                      x1={chartMinX}
                      y1={bustY}
                      x2={chartMaxX}
                      y2={bustY}
                      stroke="#D94841"
                      strokeWidth="1.25"
                      strokeDasharray="3 3"
                    />
                    {idx === 0 ? (
                      <g
                        transform={`translate(${chartMaxX + 4}, ${bustY - 10})`}
                      >
                        <rect
                          width="96"
                          height="20"
                          rx="5"
                          fill="#251010"
                          stroke="#D94841"
                          strokeWidth="1"
                        />
                        <text
                          x="48"
                          y="13"
                          textAnchor="middle"
                          fill="#F2746E"
                          fontSize="9"
                          fontWeight="700"
                          fontFamily="Roboto Mono, monospace"
                        >
                          BUST ${formatPrice(pos.bustPrice)}
                        </text>
                      </g>
                    ) : null}
                  </g>
                );
              })}

              {openPositionsForSymbol.length === 0 ? (
                <>
                  <g
                    transform={`translate(${chartMaxX + 4}, ${Math.max(14, Math.min(220, lastCoord.y - 10))})`}
                  >
                    <rect
                      width="96"
                      height="20"
                      rx="5"
                      fill="#151C19"
                      stroke="rgba(243,240,231,0.32)"
                      strokeWidth="1"
                    />
                    <text
                      x="48"
                      y="13"
                      textAnchor="middle"
                      fill="#F3F0E7"
                      fontSize="9"
                      fontWeight="700"
                      fontFamily="Roboto Mono, monospace"
                    >
                      MARK ${formatPrice(activeTicker.price)}
                    </text>
                  </g>
                  <g
                    transform={`translate(${chartMaxX + 4}, ${
                      side === "long" ? 222 : 16
                    })`}
                  >
                    <rect
                      width="96"
                      height="20"
                      rx="5"
                      fill="#251010"
                      stroke="#D94841"
                      strokeWidth="1"
                    />
                    <text
                      x="48"
                      y="13"
                      textAnchor="middle"
                      fill="#F2746E"
                      fontSize="9"
                      fontWeight="700"
                      fontFamily="Roboto Mono, monospace"
                    >
                      EST BUST ${formatPrice(estBustPrice)}
                    </text>
                  </g>
                </>
              ) : null}

              <circle
                cx={lastCoord.x}
                cy={lastCoord.y}
                r="11"
                fill={
                  priceFlash === "down"
                    ? "rgba(217,72,65,0.25)"
                    : "rgba(24,166,106,0.25)"
                }
              >
                <animate
                  attributeName="r"
                  values="5;14;5"
                  dur="1.6s"
                  repeatCount="indefinite"
                />
                <animate
                  attributeName="opacity"
                  values="0.8;0.1;0.8"
                  dur="1.6s"
                  repeatCount="indefinite"
                />
              </circle>
              <circle
                cx={lastCoord.x}
                cy={lastCoord.y}
                r="4.8"
                fill={chartStroke}
                stroke="#F3F0E7"
                strokeWidth="1.5"
              />
            </svg>
          </div>
        </div>

        {/* Right 1000x Order Ticket */}
        <div className="lg:col-span-4 pp-panel rounded-2xl p-4 space-y-4">
          <div className="pp-well grid grid-cols-2 gap-1.5 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => {
                playSfx("click");
                setSide("long");
              }}
              style={
                side === "long"
                  ? {
                      backgroundColor: "var(--semantic-long)",
                      color: "#06150E",
                    }
                  : undefined
              }
              className={`py-2.5 rounded-lg font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                side === "long"
                  ? "shadow-sm"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <TrendingUp className="w-4 h-4" />
              <span>LONG / UP</span>
            </button>
            <button
              type="button"
              onClick={() => {
                playSfx("click");
                setSide("short");
              }}
              style={
                side === "short"
                  ? {
                      backgroundColor: "var(--semantic-danger)",
                      color: "#FFFFFF",
                    }
                  : undefined
              }
              className={`py-2.5 rounded-lg font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                side === "short"
                  ? "shadow-sm"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <TrendingDown className="w-4 h-4" />
              <span>SHORT / DOWN</span>
            </button>
          </div>

          <div>
            <div className="flex justify-between text-xs text-[var(--text-secondary)] mb-1">
              <span>Wager Collateral (MON)</span>
              <span
                style={{ color: "var(--semantic-gold)" }}
                className="font-mono-num font-semibold"
              >
                {balanceMon.toFixed(2)} MON
              </span>
            </div>
            <input
              type="number"
              min="1"
              value={collateral}
              onChange={(e) => setCollateral(e.target.value)}
              className="pp-well w-full rounded-xl px-3 py-2.5 font-mono-num font-bold text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)]"
            />
          </div>

          <div className="space-y-2">
            <div className="flex justify-between text-xs">
              <span className="text-[var(--text-secondary)]">
                Multiplier Leverage
              </span>
              <span className="font-mono-num font-extrabold text-sm text-[var(--text-primary)]">
                {leverage}x
              </span>
            </div>
            <input
              type="range"
              min={2}
              max={1000}
              value={leverage}
              onChange={(e) => setLeverage(Number(e.target.value))}
              className="w-full cursor-pointer"
            />
            <div className="grid grid-cols-5 gap-1">
              {[25, 100, 250, 500, 1000].map((lv) => (
                <button
                  key={lv}
                  type="button"
                  onClick={() => {
                    playSfx("click");
                    setLeverage(lv);
                  }}
                  className={`py-1 rounded-lg font-mono-num text-[11px] font-bold cursor-pointer ${
                    leverage === lv
                      ? "pp-btn-primary"
                      : "pp-well text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {lv}x
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => {
                playSfx("click");
                setFeeMode("pnl-cut");
              }}
              style={
                feeMode === "pnl-cut"
                  ? {
                      backgroundColor: "var(--bg-elevated)",
                      borderColor: "var(--brand-primary)",
                    }
                  : undefined
              }
              className={`p-2 rounded-xl border text-left cursor-pointer ${
                feeMode === "pnl-cut"
                  ? "text-[var(--text-primary)]"
                  : "pp-well text-[var(--text-secondary)]"
              }`}
            >
              <div className="font-bold">0% Entry/Exit Fee</div>
              <div className="text-[10px] text-[var(--text-secondary)]">
                Share % of Win Only
              </div>
            </button>
            <button
              type="button"
              onClick={() => {
                playSfx("click");
                setFeeMode("flat");
              }}
              style={
                feeMode === "flat"
                  ? {
                      backgroundColor: "var(--bg-elevated)",
                      borderColor: "var(--brand-primary)",
                    }
                  : undefined
              }
              className={`p-2 rounded-xl border text-left cursor-pointer ${
                feeMode === "flat"
                  ? "text-[var(--text-primary)]"
                  : "pp-well text-[var(--text-secondary)]"
              }`}
            >
              <div className="font-bold">0.04% Flat Fee</div>
              <div className="text-[10px] text-[var(--text-secondary)]">
                Keep 100% Upside
              </div>
            </button>
          </div>

          <div className="pp-well p-3 rounded-xl text-xs space-y-1">
            <div className="flex justify-between">
              <span className="text-[var(--text-secondary)]">
                Position Size
              </span>
              <span className="font-mono-num font-bold text-[var(--text-primary)]">
                {((Number(collateral) || 0) * leverage).toLocaleString()} MON
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--text-secondary)]">
                Deterministic Bust Price
              </span>
              <span
                style={{ color: "var(--semantic-danger)" }}
                className="font-mono-num font-bold"
              >
                ${formatPrice(estBustPrice)}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleOpenTrade}
            style={{
              backgroundColor:
                side === "long"
                  ? "var(--semantic-long)"
                  : "var(--semantic-danger)",
              color: side === "long" ? "#06150E" : "#FFFFFF",
            }}
            className="w-full py-3.5 rounded-xl font-display font-extrabold text-sm active:translate-y-[1px] shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_2px_0_rgba(0,0,0,0.65)] transition-all flex items-center justify-center gap-2 cursor-pointer"
          >
            <Flame className="w-4 h-4" />
            <span>
              Open {leverage}x {side.toUpperCase()} {symbol}
            </span>
          </button>

          {lastClosedReceipt ? (
            <button
              type="button"
              onClick={() => inspectReceipt(lastClosedReceipt)}
              className="pp-receipt w-full p-2.5 rounded-xl text-xs font-bold flex items-center justify-between cursor-pointer"
            >
              <span
                style={{ color: "var(--receipt-verified)" }}
                className="flex items-center gap-1.5"
              >
                <ShieldCheck className="w-4 h-4" />
                Settlement Proof {lastClosedReceipt.id}
              </span>
              <span className="font-mono-num text-[var(--receipt-fg)]">
                Verify in WASM →
              </span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Active & Closed 1000x Positions Table */}
      <div className="pp-panel rounded-2xl p-4 space-y-3">
        <h2 className="font-display font-bold text-sm text-[var(--text-primary)]">
          Active &amp; Settled 1000x Positions
        </h2>
        {positions.length === 0 ? (
          <div className="text-xs text-[var(--text-muted)] py-4">
            No 1000x positions yet — open a Long or Short trade above to test
            live PnL and MagnetarVM settlement proofs.
          </div>
        ) : (
          <div className="space-y-3">
            {/* Mobile Position Cards (<640px) */}
            <div className="sm:hidden space-y-2">
              {positions.map((pos) => {
                const mark =
                  pos.status === "open"
                    ? tickers[pos.symbol].price
                    : (pos.exitPrice ?? pos.entryPrice);
                const live = computeFuturesPnl({
                  collateralMon: pos.collateralMon,
                  entryPrice: pos.entryPrice,
                  markPrice: mark,
                  leverage: pos.leverage,
                  side: pos.side,
                  feeMode: pos.feeMode,
                });
                const pnl =
                  pos.status === "open"
                    ? live.netPnlMon
                    : (pos.settledPnlMon ?? 0);

                return (
                  <div
                    key={pos.id}
                    className="pp-well rounded-xl p-3 space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-[var(--text-primary)]">
                        <span
                          style={{
                            color:
                              pos.side === "long"
                                ? "var(--semantic-long)"
                                : "var(--semantic-danger)",
                          }}
                        >
                          {pos.leverage}x {pos.side.toUpperCase()}
                        </span>{" "}
                        {pos.symbol}
                      </span>
                      <span
                        style={{
                          color:
                            pnl >= 0
                              ? "var(--semantic-long)"
                              : "var(--semantic-danger)",
                        }}
                        className="font-mono-num font-bold"
                      >
                        {pnl >= 0 ? "+" : ""}
                        {pnl.toFixed(2)} MON ({live.roiPct.toFixed(1)}%)
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5 font-mono-num text-[11px] text-[var(--text-secondary)]">
                      <div>
                        <div className="text-[9px] uppercase text-[var(--text-muted)]">
                          Entry
                        </div>
                        <div className="text-[var(--text-primary)]">
                          ${formatPrice(pos.entryPrice)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[9px] uppercase text-[var(--text-muted)]">
                          Mark
                        </div>
                        <div className="text-[var(--text-primary)]">
                          ${formatPrice(mark)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[9px] uppercase text-[var(--text-muted)]">
                          Bust
                        </div>
                        <div style={{ color: "var(--semantic-danger)" }}>
                          ${formatPrice(pos.bustPrice)}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center justify-between pt-1 border-t border-[var(--border-subtle)]">
                      <span
                        style={{ color: "var(--semantic-gold)" }}
                        className="font-mono-num text-[11px] font-semibold"
                      >
                        Collateral: {pos.collateralMon} MON
                      </span>
                      {pos.status === "open" ? (
                        <button
                          type="button"
                          onClick={async () => {
                            const r = await closeFuturesPosition(pos.id);
                            playSfx(
                              pnl >= pos.collateralMon
                                ? "bigwin"
                                : pnl >= 0
                                  ? "win"
                                  : "crash",
                              0.95,
                            );
                            if (r) setLastClosedReceipt(r);
                          }}
                          className="pp-btn-primary px-3 py-1.5 rounded-lg font-bold text-[11px] cursor-pointer"
                        >
                          Close &amp; Prove
                        </button>
                      ) : (
                        <span
                          style={{
                            backgroundColor: "var(--semantic-verified-bg)",
                            color: "var(--semantic-verified)",
                          }}
                          className="px-2 py-1 rounded font-mono-num text-[10px] font-bold"
                        >
                          ✓ {pos.receiptId}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop/Tablet Table (sm+) */}
            <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-[11px] text-[var(--text-muted)] border-b border-[var(--border-subtle)]">
                  <th className="py-2 pr-3">Market</th>
                  <th className="py-2 px-3">Collateral</th>
                  <th className="py-2 px-3">Entry</th>
                  <th className="py-2 px-3">Mark / Exit</th>
                  <th className="py-2 px-3">Bust Price</th>
                  <th className="py-2 px-3">Live PnL (ROI)</th>
                  <th className="py-2 pl-3 text-right">Action / Proof</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {positions.map((pos) => {
                  const mark =
                    pos.status === "open"
                      ? tickers[pos.symbol].price
                      : (pos.exitPrice ?? pos.entryPrice);
                  const live = computeFuturesPnl({
                    collateralMon: pos.collateralMon,
                    entryPrice: pos.entryPrice,
                    markPrice: mark,
                    leverage: pos.leverage,
                    side: pos.side,
                    feeMode: pos.feeMode,
                  });
                  const pnl =
                    pos.status === "open"
                      ? live.netPnlMon
                      : (pos.settledPnlMon ?? 0);

                  return (
                    <tr key={pos.id}>
                      <td className="py-2.5 pr-3 font-bold text-[var(--text-primary)]">
                        <span
                          style={{
                            color:
                              pos.side === "long"
                                ? "var(--semantic-long)"
                                : "var(--semantic-danger)",
                          }}
                        >
                          {pos.leverage}x {pos.side.toUpperCase()}
                        </span>{" "}
                        {pos.symbol}
                      </td>
                      <td
                        style={{ color: "var(--semantic-gold)" }}
                        className="py-2.5 px-3 font-mono-num font-semibold"
                      >
                        {pos.collateralMon} MON
                      </td>
                      <td className="py-2.5 px-3 font-mono-num">
                        ${formatPrice(pos.entryPrice)}
                      </td>
                      <td className="py-2.5 px-3 font-mono-num">
                        ${formatPrice(mark)}
                      </td>
                      <td
                        style={{ color: "var(--semantic-danger)" }}
                        className="py-2.5 px-3 font-mono-num"
                      >
                        ${formatPrice(pos.bustPrice)}
                      </td>
                      <td
                        style={{
                          color:
                            pnl >= 0
                              ? "var(--semantic-long)"
                              : "var(--semantic-danger)",
                        }}
                        className="py-2.5 px-3 font-mono-num font-bold"
                      >
                        {pnl >= 0 ? "+" : ""}
                        {pnl.toFixed(2)} MON ({live.roiPct.toFixed(1)}%)
                      </td>
                      <td className="py-2.5 pl-3 text-right">
                        {pos.status === "open" ? (
                          <button
                            type="button"
                            onClick={async () => {
                              const r = await closeFuturesPosition(pos.id);
                              playSfx(
                                pnl >= pos.collateralMon
                                  ? "bigwin"
                                  : pnl >= 0
                                    ? "win"
                                    : "crash",
                                0.95,
                              );
                              if (r) setLastClosedReceipt(r);
                            }}
                            className="pp-btn-primary px-3 py-1 rounded-lg font-bold text-[11px] cursor-pointer"
                          >
                            Close &amp; Prove
                          </button>
                        ) : (
                          <span
                            style={{
                              backgroundColor: "var(--semantic-verified-bg)",
                              color: "var(--semantic-verified)",
                            }}
                            className="px-2 py-1 rounded font-mono-num text-[11px] font-bold"
                          >
                            ✓ {pos.receiptId}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
