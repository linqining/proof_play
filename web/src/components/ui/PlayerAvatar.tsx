"use client";

import React from "react";

const MBTI_TYPES = [
  "ENTJ",
  "INTJ",
  "INTP",
  "ENTP",
  "INFJ",
  "INFP",
  "ENFJ",
  "ENFP",
  "ISTJ",
  "ISFJ",
  "ESTJ",
  "ESFJ",
  "ISTP",
  "ISFP",
  "ESTP",
  "ESFP",
] as const;

export function pickMbtiForSeed(seed: string, explicitMbti?: string): string {
  if (explicitMbti && (MBTI_TYPES as readonly string[]).includes(explicitMbti)) {
    return explicitMbti;
  }
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return MBTI_TYPES[Math.abs(h) % MBTI_TYPES.length];
}

export function PlayerAvatar({
  seed,
  mbti,
  size = 32,
  className = "",
}: {
  seed: string;
  mbti?: string;
  size?: number;
  className?: string;
}) {
  const code = pickMbtiForSeed(seed, mbti);
  return (
    <img
      src={`/avatars/${code}.svg`}
      alt={`${code} player avatar`}
      width={size}
      height={size}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.27) }}
      className={`shrink-0 object-cover border border-white/15 shadow-sm ${className}`}
    />
  );
}
