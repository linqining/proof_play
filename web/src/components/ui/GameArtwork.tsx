"use client";

import React from "react";

/**
 * Unified Architectural & Tactile Game Emblem Artwork (`GameArtwork`)
 * Replaces the old 10-color rainbow Bento soup + 16px wireframe icons with a cohesive
 * Warm Ivory (#F3F0E7) + Verification Emerald (#18A66A) + Brushed Brass (#D49A2A)
 * custom SVG emblem system across all 13 games.
 */
export function GameArtwork({
  gameKey,
  className = "w-14 h-14",
}: {
  gameKey: string;
  className?: string;
}) {
  switch (gameKey) {
    case "crash":
      return (
        <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
          <rect x="6" y="10" width="52" height="44" rx="8" fill="#0B0E0D" stroke="#F3F0E7" strokeOpacity="0.16" />
          <path d="M14 44Q32 42 47 18" stroke="#F3F0E7" strokeWidth="3.2" strokeLinecap="round" />
          <polygon points="50,14 52,25 42,20" fill="#18A66A" />
          <circle cx="47" cy="18" r="4" fill="#18A66A" fillOpacity="0.35" />
          <line x1="14" y1="48" x2="50" y2="48" stroke="#F3F0E7" strokeOpacity="0.2" strokeDasharray="3 3" />
        </svg>
      );
    case "mines":
      return (
        <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
          <rect x="8" y="8" width="21" height="21" rx="4" fill="#1B2420" stroke="#F3F0E7" strokeOpacity="0.2" />
          <rect x="35" y="8" width="21" height="21" rx="4" fill="#0E2219" stroke="#18A66A" strokeWidth="1.6" />
          <polygon points="45.5,12 52,18 45.5,25 39,18" fill="#18A66A" />
          <rect x="8" y="35" width="21" height="21" rx="4" fill="#251313" stroke="#D94841" strokeWidth="1.5" />
          <circle cx="18.5" cy="45.5" r="5" fill="#D94841" />
          <rect x="35" y="35" width="21" height="21" rx="4" fill="#1B2420" stroke="#F3F0E7" strokeOpacity="0.2" />
        </svg>
      );
    case "dice":
      return (
        <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
          <polygon points="32,7 54,19 32,31 10,19" fill="#F3F0E7" />
          <polygon points="10,19 32,31 32,56 10,44" fill="#D8D3C5" />
          <polygon points="54,19 32,31 32,56 54,44" fill="#1C2421" stroke="#F3F0E7" strokeOpacity="0.25" />
          <circle cx="32" cy="19" r="3" fill="#0B0E0D" />
          <circle cx="18" cy="33" r="2.3" fill="#0B0E0D" />
          <circle cx="25" cy="42" r="2.3" fill="#0B0E0D" />
          <circle cx="43" cy="37" r="3.2" fill="#18A66A" />
        </svg>
      );
    case "plinko":
      return (
        <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
          <circle cx="32" cy="11" r="4.5" fill="#D49A2A" />
          {[22, 33, 44].map((y, row) =>
            Array.from({ length: row + 3 }, (_, i) => {
              const span = (row + 2) * 10;
              const x = 32 - span / 2 + i * 10;
              return <circle key={`${y}-${i}`} cx={x} cy={y} r="2.1" fill="#F3F0E7" fillOpacity="0.78" />;
            }),
          )}
          <rect x="12" y="51" width="11" height="6" rx="2" fill="#D94841" />
          <rect x="26.5" y="51" width="11" height="6" rx="2" fill="#18A66A" />
          <rect x="41" y="51" width="11" height="6" rx="2" fill="#D49A2A" />
        </svg>
      );
    case "coinflip":
      return (
        <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
          <circle cx="27" cy="34" r="17" fill="#1B2320" stroke="#F3F0E7" strokeOpacity="0.35" strokeWidth="2" />
          <circle cx="38" cy="28" r="17" fill="#D49A2A" stroke="#F3F0E7" strokeWidth="2" />
          <circle cx="38" cy="28" r="12" stroke="#0B0E0D" strokeOpacity="0.45" strokeDasharray="3 2" />
          <polygon points="38,20 45,28 38,36 31,28" fill="#0B0E0D" />
        </svg>
      );
    case "roulette":
      return (
        <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
          <circle cx="32" cy="32" r="23" fill="#0B0E0D" stroke="#F3F0E7" strokeOpacity="0.35" strokeWidth="2.5" />
          <circle cx="32" cy="32" r="16" stroke="#D94841" strokeWidth="5" strokeDasharray="7 5" />
          <circle cx="32" cy="32" r="7" fill="#D49A2A" />
          <polygon points="32,5 36,13 28,13" fill="#18A66A" />
        </svg>
      );
    case "limbo":
      return (
        <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
          <line x1="12" y1="42" x2="52" y2="42" stroke="#D49A2A" strokeWidth="2" strokeDasharray="4 3" />
          <polygon points="32,10 44,36 32,31 20,36" fill="#F3F0E7" />
          <polygon points="32,34 37,49 32,45 27,49" fill="#18A66A" />
        </svg>
      );
    case "keno":
      return (
        <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
          {Array.from({ length: 9 }, (_, idx) => {
            const r = Math.floor(idx / 3);
            const c = idx % 3;
            const hit = idx === 1 || idx === 4 || idx === 8;
            return (
              <rect
                key={idx}
                x={11 + c * 15}
                y={11 + r * 15}
                width="12"
                height="12"
                rx="3"
                fill={hit ? "#18A66A" : "#1B2320"}
                stroke={hit ? "#F3F0E7" : "rgba(243,240,231,0.18)"}
              />
            );
          })}
        </svg>
      );
    case "towers":
      return (
        <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
          <rect x="12" y="44" width="40" height="9" rx="2.5" fill="#1F2824" stroke="#F3F0E7" strokeOpacity="0.25" />
          <rect x="17" y="31" width="30" height="9" rx="2.5" fill="#1F2824" stroke="#F3F0E7" strokeOpacity="0.35" />
          <rect x="22" y="18" width="20" height="9" rx="2.5" fill="#18A66A" />
          <polygon points="32,8 37,14 27,14" fill="#D49A2A" />
        </svg>
      );
    case "cases":
      return (
        <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
          <rect x="9" y="21" width="46" height="31" rx="5" fill="#1B2320" stroke="#F3F0E7" strokeOpacity="0.32" strokeWidth="2" />
          <path d="M23 21V15C23 12.8 24.8 11 27 11H37C39.2 11 41 12.8 41 15V21" stroke="#F3F0E7" strokeWidth="2.5" />
          <line x1="9" y1="35" x2="55" y2="35" stroke="#D49A2A" strokeWidth="2" />
          <rect x="27" y="30" width="10" height="10" rx="2" fill="#D49A2A" />
        </svg>
      );
    case "poker":
      return (
        <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
          <rect x="11" y="12" width="26" height="38" rx="4" transform="rotate(-8 11 12)" fill="#1D2622" stroke="#F3F0E7" strokeOpacity="0.4" />
          <rect x="25" y="11" width="27" height="39" rx="4" transform="rotate(6 25 11)" fill="#F3F0E7" />
          <path d="M39 23C35 28 32 30.5 32 34C32 36.4 33.9 38 36 38C37.4 38 38.4 37.3 39 36.4C39.6 37.3 40.6 38 42 38C44.1 38 46 36.4 46 34C46 30.5 43 28 39 23Z" fill="#0B0E0D" />
          <circle cx="48" cy="48" r="7" fill="#D49A2A" stroke="#0B0E0D" strokeWidth="1.5" />
        </svg>
      );
    case "blackjack":
      return (
        <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
          <rect x="12" y="13" width="26" height="37" rx="4" fill="#1B2320" stroke="#F3F0E7" strokeOpacity="0.35" />
          <rect x="26" y="15" width="26" height="37" rx="4" fill="#F3F0E7" />
          <text x="39" y="39" textAnchor="middle" fill="#0B0E0D" fontSize="15" fontWeight="800" fontFamily="monospace">21</text>
          <circle cx="20" cy="22" r="3" fill="#18A66A" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
          <rect x="18" y="11" width="28" height="42" rx="4" fill="#F3F0E7" />
          <polygon points="32,18 39,27 25,27" fill="#18A66A" />
          <polygon points="32,46 39,37 25,37" fill="#D94841" />
        </svg>
      );
  }
}
