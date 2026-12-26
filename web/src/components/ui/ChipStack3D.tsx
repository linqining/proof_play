"use client";

import React from "react";
import { BrandLogo } from "./BrandLogo";

/**
 * Tactile 3D Side-View Casino Chip Stack:
 * - 100: Carbon Ink (#181E1C)
 * - 500: Terracotta Signal (#D95D39)
 * - 1000: Real Monetary Gold (#D49A2A — reserved strictly for 1000/high-valueMON)
 */
export function ChipStack3D({
  amountMon,
  size = "sm",
}: {
  amountMon: number;
  size?: "xs" | "sm" | "md";
}) {
  const tier =
    amountMon >= 200
      ? {
          top: "linear-gradient(145deg, #F0C35E 0%, #B88019 100%)",
          edge: "#82580C",
          fg: "#0B0E0D",
          ring: "rgba(11,14,13,0.45)",
          count: 4,
        }
      : amountMon >= 50
        ? {
            top: "linear-gradient(145deg, #EB734F 0%, #B54322 100%)",
            edge: "#7A2B14",
            fg: "#F3F0E7",
            ring: "rgba(243,240,231,0.5)",
            count: 3,
          }
        : {
            top: "linear-gradient(145deg, #2A3430 0%, #141917 100%)",
            edge: "#090C0B",
            fg: "#F3F0E7",
            ring: "rgba(243,240,231,0.38)",
            count: 2,
          };

  const dim = size === "xs" ? 22 : size === "sm" ? 28 : 36;

  return (
    <div
      className="relative inline-flex items-center justify-center select-none shrink-0"
      style={{ width: dim, height: dim + (tier.count - 1) * 3 }}
      aria-hidden="true"
    >
      {Array.from({ length: tier.count }, (_, idx) => {
        const yOff = (tier.count - 1 - idx) * 3;
        return (
          <div
            key={idx}
            style={{
              width: dim,
              height: dim * 0.84,
              top: yOff,
              background: tier.top,
              boxShadow: `0 3px 0 ${tier.edge}, 0 5px 10px rgba(0,0,0,0.45)`,
              border: `1.5px dashed ${tier.ring}`,
              color: tier.fg,
            }}
            className="absolute inset-x-0 rounded-full flex items-center justify-center"
          >
            {idx === tier.count - 1 ? (
              <BrandLogo variant="emboss" size={Math.round(dim * 0.48)} />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
