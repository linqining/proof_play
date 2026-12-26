"use client";

import React from "react";

export type Suit = "♠" | "♥" | "♦" | "♣";
export type Rank =
  | "A"
  | "2"
  | "3"
  | "4"
  | "5"
  | "6"
  | "7"
  | "8"
  | "9"
  | "10"
  | "J"
  | "Q"
  | "K";

const PIP_LAYOUTS: Record<string, Array<[number, number, string?]>> = {
  A: [[3, 3, "ace"]],
  "2": [
    [1, 3],
    [5, 3],
  ],
  "3": [
    [1, 3],
    [3, 3],
    [5, 3],
  ],
  "4": [
    [1, 1],
    [1, 5],
    [5, 1],
    [5, 5],
  ],
  "5": [
    [1, 1],
    [1, 5],
    [3, 3],
    [5, 1],
    [5, 5],
  ],
  "6": [
    [1, 1],
    [1, 5],
    [3, 1],
    [3, 5],
    [5, 1],
    [5, 5],
  ],
  "7": [
    [1, 1],
    [1, 5],
    [2, 3],
    [3, 1],
    [3, 5],
    [5, 1],
    [5, 5],
  ],
  "8": [
    [1, 1],
    [1, 5],
    [2, 3],
    [3, 1],
    [3, 5],
    [4, 3],
    [5, 1],
    [5, 5],
  ],
  "9": [
    [1, 1],
    [1, 5],
    [2, 1],
    [2, 5],
    [3, 3],
    [4, 1],
    [4, 5],
    [5, 1],
    [5, 5],
  ],
  "10": [
    [1, 1],
    [1, 5],
    [2, 1],
    [2, 5],
    [3, 2],
    [3, 4],
    [4, 1],
    [4, 5],
    [5, 1],
    [5, 5],
  ],
};

const SIZE_STYLES = {
  xs: { w: "w-10", h: "h-14", idx: "text-[9px]", pip: "text-[9px]", ace: "text-base", court: "text-sm" },
  sm: { w: "w-12", h: "h-[68px]", idx: "text-[10px]", pip: "text-[11px]", ace: "text-xl", court: "text-base" },
  md: { w: "w-16", h: "h-[90px]", idx: "text-xs", pip: "text-xs", ace: "text-2xl", court: "text-xl" },
  lg: { w: "w-20", h: "h-28", idx: "text-sm", pip: "text-sm", ace: "text-3xl", court: "text-2xl" },
};

export interface PlayingCardProps {
  /** e.g. "A♠", "10♥", "K♦", or null/undefined for face-down encrypted card */
  card?: string | null;
  faceDown?: boolean;
  size?: "xs" | "sm" | "md" | "lg";
  highlighted?: boolean;
  className?: string;
}

export function parseCardSpec(spec?: string | null): { rank: Rank; suit: Suit } | null {
  if (!spec) return null;
  const m = /^(10|[AQKJ2-9])([♠♥♦♣])$/.exec(spec.trim());
  if (!m) return null;
  return { rank: m[1] as Rank, suit: m[2] as Suit };
}

export function PlayingCard({
  card,
  faceDown = false,
  size = "md",
  highlighted = false,
  className = "",
}: PlayingCardProps) {
  const sz = SIZE_STYLES[size];
  const parsed = parseCardSpec(card);

  if (faceDown || !parsed) {
    return (
      <div
        className={`pp-card pp-card-back ${sz.w} ${sz.h} rounded-lg flex flex-col items-center justify-center transition-transform duration-200 ${className}`}
        aria-label="Encrypted face-down card"
      >
        <div className="w-[74%] h-[78%] rounded border border-[#F3F0E7]/22 flex items-center justify-center">
          <svg width="20" height="20" viewBox="0 0 64 64" fill="none" aria-hidden="true">
            <path
              d="M13 11H36C44.8 11 51 17.2 51 25.5C51 33.8 44.8 40 36 40H24V53H13V11ZM24 21V30H34.5C37.8 30 40 28.1 40 25.5C40 22.9 37.8 21 34.5 21H24Z"
              fill="#F3F0E7"
              fillOpacity="0.82"
            />
            <path d="M40 31L52 43L40 55L28 43L40 31Z" fill="#18A66A" />
          </svg>
        </div>
      </div>
    );
  }

  const { rank, suit } = parsed;
  const isRed = suit === "♥" || suit === "♦";
  const pips = PIP_LAYOUTS[rank];

  return (
    <div
      className={`pp-card ${isRed ? "is-red" : ""} ${sz.w} ${sz.h} ${
        highlighted
          ? "ring-2 ring-[#12B76A] shadow-[0_0_18px_rgba(18,183,106,0.45)] -translate-y-1"
          : ""
      } transition-all duration-200 ${className}`}
      aria-label={`${rank}${suit}`}
    >
      {/* Top-Left Corner Index */}
      <div
        className={`absolute top-1 left-1.5 flex flex-col items-center leading-none font-bold ${sz.idx}`}
      >
        <span>{rank}</span>
        <span>{suit}</span>
      </div>

      {/* Bottom-Right Rotated Index */}
      <div
        className={`absolute bottom-1 right-1.5 flex flex-col items-center leading-none font-bold rotate-180 ${sz.idx}`}
      >
        <span>{rank}</span>
        <span>{suit}</span>
      </div>

      {/* Center 5x5 Pip Grid or Court Frame */}
      {pips ? (
        <div className="grid grid-cols-5 grid-rows-5 w-[64%] h-[72%] place-items-center pointer-events-none">
          {pips.map(([row, col, kind], idx) => (
            <span
              key={idx}
              style={{ gridArea: `${row} / ${col}` }}
              className={`leading-none ${
                kind === "ace" ? sz.ace : sz.pip
              } ${row >= 4 ? "rotate-180" : ""}`}
            >
              {suit}
            </span>
          ))}
        </div>
      ) : (
        <div className="w-[62%] h-[68%] rounded border border-current/25 bg-current/[0.04] flex flex-col items-center justify-center leading-tight pointer-events-none">
          <span className={`font-display font-extrabold ${sz.court}`}>{rank}</span>
          <span className={sz.pip}>{suit}</span>
        </div>
      )}
    </div>
  );
}
