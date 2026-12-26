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

  // Detect live price uptick / downtick flash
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

  // Build responsive SVG price chart coordinates (leave right margin for Y-axis labeled pills)
  const hist = activeTicker.history;
  const chartMinX = 16;
  const chartMaxX = 516;
  const chartTopY = 22;
  const chartBottomY = 232;

  // Include active entry/bust prices subtly so pills stay nicely framed when close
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

  return (
    <div className="space-y-4">
      {/* Top Asset Switcher Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#121622] border border-white/[0.08] p-3">
        <div className="flex items-center gap-2 flex-wrap">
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
                className={`px-3.5 py-2 rounded-xl text-left border transition-all cursor-pointer ${
                  selected
                    ? "bg-[#1C2336] border-[#6E54FF] shadow-[0_0_15px_rgba(110,84,255,0.25)]"
                    : "bg-[#0B0D14] border-white/[0.06] hover:border-white/15"
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-bold text-white">
                  <span>{sym}/USD</span>
                  <span className="text-[10px] font-mono-num text-[#14B8A6]">
                    +{t.change24h}%
                  </span>
                </div>
                <div className="font-mono-num font-bold text-sm text-white mt-0.5">
                  ${formatPrice(t.price)}
                </div>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span className="px-2.5 py-1 rounded-lg bg-[#12B76A]/15 border border-[#12B76A]/35 text-[#12B76A] font-bold flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5" />
            Zero Scam-Wick · MagnetarVM Liquidation Proof
          </span>
        </div>
      </div>

      {/* Main Trading Workspace: Chart + 1000x Order Ticket */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left High-Frequency Price Feed Chart */}
        <div className="lg:col-span-8 rounded-2xl bg-[#121622] border border-white/[0.08] p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-2">
            <div>
              <div className="text-xs text-[#9AA4BF]">
                {activeTicker.name} Sub-Second Oracle Index
              </div>
              <div
                className={`font-display font-extrabold text-3xl font-mono-num transition-colors duration-200 inline-flex items-center gap-2 px-1.5 -ml-1.5 rounded-lg ${
                  priceFlash === "up"
                    ? "text-[#14B8A6] bg-[#14B8A6]/12"
                    : priceFlash === "down"
                      ? "text-[#FF4D6D] bg-[#FF4D6D]/12"
                      : "text-white"
                }`}
              >
                <span>${formatPrice(activeTicker.price)}</span>
                {priceFlash === "up" ? (
                  <TrendingUp className="w-5 h-5 text-[#14B8A6]" />
                ) : priceFlash === "down" ? (
                  <TrendingDown className="w-5 h-5 text-[#FF4D6D]" />
                ) : null}
              </div>
            </div>
            <div className="text-right text-xs font-mono-num text-[#9AA4BF]">
              <div>0% Slippage Execution</div>
              <div className="text-[#00D4FF]">Max Leverage: 1,000x</div>
            </div>
          </div>

          <svg viewBox="0 0 620 255" className="w-full h-[270px] select-none">
            <defs>
              <linearGradient id="futuresAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="0%"
                  stopColor={priceFlash === "down" ? "#FF4D6D" : "#6E54FF"}
                  stopOpacity="0.38"
                />
                <stop
                  offset="65%"
                  stopColor="#00D4FF"
                  stopOpacity="0.09"
                />
                <stop offset="100%" stopColor="#121622" stopOpacity="0" />
              </linearGradient>
              <linearGradient id="futuresLineGrad" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#6E54FF" />
                <stop offset="100%" stopColor="#00D4FF" />
              </linearGradient>
            </defs>

            {/* Horizontal Grid Lines */}
            {[36, 98, 160, 222].map((y) => (
              <line
                key={y}
                x1={chartMinX}
                y1={y}
                x2={chartMaxX}
                y2={y}
                stroke="rgba(255,255,255,0.06)"
                strokeDasharray="3 4"
              />
            ))}

            {/* Smooth Area Gradient Fill */}
            <polygon points={areaPoints} fill="url(#futuresAreaGrad)" />

            {/* Live Price Polyline */}
            <polyline
              fill="none"
              stroke="url(#futuresLineGrad)"
              strokeWidth="2.8"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={polylinePoints}
            />

            {/* Active Position Entry & Bust Lines + Y-Axis Labeled Pills */}
            {openPositionsForSymbol.slice(0, 2).map((pos, idx) => {
              const entryY = Math.max(
                16,
                Math.min(234, toY(pos.entryPrice)),
              );
              const rawBustY = Math.max(16, Math.min(234, toY(pos.bustPrice)));
              const bustY =
                Math.abs(rawBustY - entryY) < 22
                  ? Math.max(16, Math.min(238, entryY + (rawBustY >= entryY ? 22 : -22)))
                  : rawBustY;

              return (
                <g key={pos.id}>
                  {/* Entry Line + Pill */}
                  <line
                    x1={chartMinX}
                    y1={entryY}
                    x2={chartMaxX}
                    y2={entryY}
                    stroke="#00D4FF"
                    strokeWidth="1.25"
                    strokeDasharray="5 3"
                  />
                  {idx === 0 ? (
                    <g transform={`translate(${chartMaxX + 4}, ${entryY - 10})`}>
                      <rect
                        width="96"
                        height="20"
                        rx="6"
                        fill="#0B1926"
                        stroke="#00D4FF"
                        strokeWidth="1"
                      />
                      <text
                        x="48"
                        y="13"
                        textAnchor="middle"
                        fill="#00D4FF"
                        fontSize="9"
                        fontWeight="700"
                        fontFamily="Roboto Mono, monospace"
                      >
                        ENTRY ${formatPrice(pos.entryPrice)}
                      </text>
                    </g>
                  ) : null}

                  {/* Bust Line + Pill */}
                  <line
                    x1={chartMinX}
                    y1={bustY}
                    x2={chartMaxX}
                    y2={bustY}
                    stroke="#FF4D6D"
                    strokeWidth="1.25"
                    strokeDasharray="3 3"
                  />
                  {idx === 0 ? (
                    <g transform={`translate(${chartMaxX + 4}, ${bustY - 10})`}>
                      <rect
                        width="96"
                        height="20"
                        rx="6"
                        fill="#260D17"
                        stroke="#FF4D6D"
                        strokeWidth="1"
                      />
                      <text
                        x="48"
                        y="13"
                        textAnchor="middle"
                        fill="#FF4D6D"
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

            {/* When no active position is open, show preview Entry & Bust pills on Y-axis */}
            {openPositionsForSymbol.length === 0 ? (
              <>
                <g
                  transform={`translate(${chartMaxX + 4}, ${Math.max(14, Math.min(220, lastCoord.y - 10))})`}
                >
                  <rect
                    width="96"
                    height="20"
                    rx="6"
                    fill="#161D33"
                    stroke="#8A73FF"
                    strokeWidth="1"
                  />
                  <text
                    x="48"
                    y="13"
                    textAnchor="middle"
                    fill="#E2DCFF"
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
                    rx="6"
                    fill="#260D17"
                    stroke="#FF4D6D"
                    strokeWidth="1"
                  />
                  <text
                    x="48"
                    y="13"
                    textAnchor="middle"
                    fill="#FF4D6D"
                    fontSize="9"
                    fontWeight="700"
                    fontFamily="Roboto Mono, monospace"
                  >
                    EST BUST ${formatPrice(estBustPrice)}
                  </text>
                </g>
              </>
            ) : null}

            {/* Pulsing Live Beacon Dot */}
            <circle
              cx={lastCoord.x}
              cy={lastCoord.y}
              r="11"
              fill={priceFlash === "down" ? "rgba(255,77,109,0.22)" : "rgba(0,212,255,0.22)"}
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
              fill={priceFlash === "down" ? "#FF4D6D" : "#00D4FF"}
              stroke="#FFFFFF"
              strokeWidth="1.5"
            />
          </svg>
        </div>

        {/* Right 1000x Order Ticket */}
        <div className="lg:col-span-4 rounded-2xl bg-[#161B2A] border border-white/[0.08] p-4 space-y-4">
          {/* Long / Short Switch */}
          <div className="grid grid-cols-2 gap-1.5 bg-[#0B0D14] p-1 rounded-xl border border-white/[0.06]">
            <button
              type="button"
              onClick={() => {
                playSfx("click");
                setSide("long");
              }}
              className={`py-2.5 rounded-lg font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                side === "long"
                  ? "bg-[#14B8A6] text-[#051815]"
                  : "text-[#9AA4BF] hover:text-white"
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
              className={`py-2.5 rounded-lg font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                side === "short"
                  ? "bg-[#FF4D6D] text-white"
                  : "text-[#9AA4BF] hover:text-white"
              }`}
            >
              <TrendingDown className="w-4 h-4" />
              <span>SHORT / DOWN</span>
            </button>
          </div>

          {/* Wager Collateral */}
          <div>
            <div className="flex justify-between text-xs text-[#9AA4BF] mb-1">
              <span>Wager Collateral (MON)</span>
              <span className="font-mono-num text-[#F5A623]">
                {balanceMon.toFixed(2)} MON
              </span>
            </div>
            <input
              type="number"
              min="1"
              value={collateral}
              onChange={(e) => setCollateral(e.target.value)}
              className="w-full bg-[#0B0D14] border border-white/10 rounded-xl px-3 py-2.5 font-mono-num font-bold text-sm text-white focus:outline-none"
            />
          </div>

          {/* 1x - 1000x Leverage Slider */}
          <div className="space-y-2">
            <div className="flex justify-between text-xs">
              <span className="text-[#9AA4BF]">Multiplier Leverage</span>
              <span className="font-mono-num font-extrabold text-sm text-[#00D4FF]">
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
                      ? "bg-[#6E54FF] text-white"
                      : "bg-[#0B0D14] text-[#9AA4BF] hover:text-white"
                  }`}
                >
                  {lv}x
                </button>
              ))}
            </div>
          </div>

          {/* Rollbit Dual Fee Mode */}
          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => {
                playSfx("click");
                setFeeMode("pnl-cut");
              }}
              className={`p-2 rounded-xl border text-left cursor-pointer ${
                feeMode === "pnl-cut"
                  ? "bg-[#1C2336] border-[#8A73FF] text-white"
                  : "bg-[#0B0D14] border-white/[0.06] text-[#9AA4BF]"
              }`}
            >
              <div className="font-bold">0% Entry/Exit Fee</div>
              <div className="text-[10px] text-[#9AA4BF]">Share % of Win Only</div>
            </button>
            <button
              type="button"
              onClick={() => {
                playSfx("click");
                setFeeMode("flat");
              }}
              className={`p-2 rounded-xl border text-left cursor-pointer ${
                feeMode === "flat"
                  ? "bg-[#1C2336] border-[#8A73FF] text-white"
                  : "bg-[#0B0D14] border-white/[0.06] text-[#9AA4BF]"
              }`}
            >
              <div className="font-bold">0.04% Flat Fee</div>
              <div className="text-[10px] text-[#9AA4BF]">Keep 100% Upside</div>
            </button>
          </div>

          {/* Exact Bust Price Summary */}
          <div className="p-3 rounded-xl bg-[#0B0D14] border border-white/[0.06] text-xs space-y-1">
            <div className="flex justify-between">
              <span className="text-[#9AA4BF]">Position Size</span>
              <span className="font-mono-num font-bold text-white">
                {((Number(collateral) || 0) * leverage).toLocaleString()} MON
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#9AA4BF]">Deterministic Bust Price</span>
              <span className="font-mono-num font-bold text-[#FF4D6D]">
                ${formatPrice(estBustPrice)}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleOpenTrade}
            className={`w-full py-3.5 rounded-xl font-display font-extrabold text-sm active:scale-[0.99] transition-all flex items-center justify-center gap-2 cursor-pointer ${
              side === "long"
                ? "bg-[#14B8A6] hover:bg-[#18CCB8] text-[#041512]"
                : "bg-[#FF4D6D] hover:bg-[#FF637F] text-white"
            }`}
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
              className="w-full p-2.5 rounded-xl bg-[#12B76A]/15 hover:bg-[#12B76A]/25 border border-[#12B76A]/35 text-[#12B76A] text-xs font-bold flex items-center justify-between cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4" />
                Settlement Proof {lastClosedReceipt.id}
              </span>
              <span className="font-mono-num">Verify in WASM →</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Active & Closed 1000x Positions Table */}
      <div className="rounded-2xl bg-[#121622] border border-white/[0.08] p-4 space-y-3">
        <h2 className="font-display font-bold text-sm text-white">
          Active &amp; Settled 1000x Positions
        </h2>
        {positions.length === 0 ? (
          <div className="text-xs text-[#636D8A] py-4">
            No 1000x positions yet — open a Long or Short trade above to test
            live PnL and MagnetarVM settlement proofs.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-[11px] text-[#636D8A] border-b border-white/[0.06]">
                  <th className="py-2 pr-3">Market</th>
                  <th className="py-2 px-3">Collateral</th>
                  <th className="py-2 px-3">Entry</th>
                  <th className="py-2 px-3">Mark / Exit</th>
                  <th className="py-2 px-3">Bust Price</th>
                  <th className="py-2 px-3">Live PnL (ROI)</th>
                  <th className="py-2 pl-3 text-right">Action / Proof</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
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
                      <td className="py-2.5 pr-3 font-bold">
                        <span
                          className={
                            pos.side === "long"
                              ? "text-[#14B8A6]"
                              : "text-[#FF4D6D]"
                          }
                        >
                          {pos.leverage}x {pos.side.toUpperCase()}
                        </span>{" "}
                        {pos.symbol}
                      </td>
                      <td className="py-2.5 px-3 font-mono-num text-[#F5A623]">
                        {pos.collateralMon} MON
                      </td>
                      <td className="py-2.5 px-3 font-mono-num">
                        ${formatPrice(pos.entryPrice)}
                      </td>
                      <td className="py-2.5 px-3 font-mono-num">
                        ${formatPrice(mark)}
                      </td>
                      <td className="py-2.5 px-3 font-mono-num text-[#FF4D6D]">
                        ${formatPrice(pos.bustPrice)}
                      </td>
                      <td
                        className={`py-2.5 px-3 font-mono-num font-bold ${
                          pnl >= 0 ? "text-[#14B8A6]" : "text-[#FF4D6D]"
                        }`}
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
                            className="px-3 py-1 rounded-lg bg-[#6E54FF] hover:bg-[#826BFF] text-white font-bold text-[11px] cursor-pointer"
                          >
                            Close &amp; Prove
                          </button>
                        ) : (
                          <span className="px-2 py-1 rounded bg-[#12B76A]/15 text-[#12B76A] font-mono-num text-[11px] font-bold">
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
        )}
      </div>
    </div>
  );
}
