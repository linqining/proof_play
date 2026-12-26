"use client";

import React from "react";

export interface BrandLogoProps {
  variant?: "lockup" | "mark" | "emboss";
  size?: number;
  subtitle?: string;
  className?: string;
}

/**
 * L1 · Interlocking Double-P Prism (双 P 对偶棱镜)
 * Architectural `P` monogram interlocked with a 45° cryptographic verification prism.
 * Zero gradient glow; crisp from 14px chip stamp to 64px hero lockup.
 */
export function BrandLogo({
  variant = "lockup",
  size = 34,
  subtitle = "EVERY ROUND, PROVEN",
  className = "",
}: BrandLogoProps) {
  if (variant === "emboss") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        fill="none"
        className={className}
        aria-hidden="true"
      >
        <path
          d="M13 11H36C44.8 11 51 17.2 51 25.5C51 33.8 44.8 40 36 40H24V53H13V11ZM24 21V30H34.5C37.8 30 40 28.1 40 25.5C40 22.9 37.8 21 34.5 21H24Z"
          fill="currentColor"
        />
        <path d="M40 31L52 43L40 55L28 43L40 31Z" fill="currentColor" fillOpacity="0.82" />
      </svg>
    );
  }

  const mark = (
    <div
      style={{ width: size, height: size }}
      className="shrink-0 rounded-lg bg-[var(--bg-well)] border border-[var(--border-strong)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] flex items-center justify-center p-1"
    >
      <svg
        width="100%"
        height="100%"
        viewBox="0 0 64 64"
        fill="none"
        aria-label="ProofPlay Double-P Prism Mark"
      >
        <path
          d="M12 10H36C44.8 10 51 16.2 51 24.5C51 32.8 44.8 39 36 39H23V54H12V10ZM23 20V29H34.5C37.8 29 40 27.1 40 24.5C40 21.9 37.8 20 34.5 20H23Z"
          fill="var(--text-primary)"
        />
        <path d="M40 31L52 43L40 55L28 43L40 31Z" fill="var(--brand-accent)" />
        <path
          d="M40 36.8L46.2 43L40 49.2L33.8 43L40 36.8Z"
          fill="var(--bg-well)"
        />
      </svg>
    </div>
  );

  if (variant === "mark") {
    return mark;
  }

  return (
    <div className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      {mark}
      <div className="flex flex-col leading-none">
        <span className="font-display font-extrabold text-[17px] tracking-tight text-[var(--text-primary)]">
          PROOF<span style={{ color: "var(--brand-accent)" }}>PLAY</span>
        </span>
        {subtitle ? (
          <span className="text-[9px] font-mono-num tracking-[0.14em] text-[var(--text-muted)] mt-0.5 uppercase">
            {subtitle}
          </span>
        ) : null}
      </div>
    </div>
  );
}
