# ProofPlay Brand & Visual Design System (`DESIGN.md`)

> **Masterbrand Identity**: `L1 · Interlocking Double-P Prism` + `T1 · Proof Ink & Ivory Ledger` (Default), with 1-click TopHeader switching to `T2 · Obsidian & Signal Amber` and `T3 · Petrol Slate & Electric Mint`.
> **Tagline**: *The game proves itself. / Every round, proven.*

## 1. Non-Negotiable Anti-Patterns (Strictly Banned)
1. **Zero AI Purple (`#6E54FF` / `#8A73FF` / `#A855F7`)**: Never use purple or indigo-to-cyan gradients for buttons, active nav pills, range sliders, table borders, or hero headlines. Monad ecosystem attribution is restricted to a subtle monochrome/muted footer badge.
2. **Zero Neon Drop-Shadow Slop**: Primary buttons and cards use **physical luminance stepping + 1px top specular inner edge + crisp bottom keycap thickness**, never diffused neon outer glows.
3. **Strict Semantic Color Isolation**:
   - **Verification Emerald (`--semantic-verified`, `#18A66A`)**: STRICTLY reserved for real cryptographic ZK / DLEQ / WASM verification states.
   - **Monetary Brass/Gold (`--semantic-gold`, `#D49A2A`)**: STRICTLY reserved for real monetary balances (`MON`, `USDC`, `ppLP` TVL, `1000` denomination chips, and Deposit actions).
   - **Risk Crimson (`--semantic-danger`, `#D94841`)**: STRICTLY reserved for losses, mines, liquidations, and censorship alerts.

## 2. Three-Layer Material Architecture ("70% Ledger Frame · 30% Tactile Stage")
1. **Layer A — Precision Ledger Frame (`--bg-canvas` → `--bg-surface` → `--bg-panel`)**:
   - Warm forest-carbon neutrals (`#0B0E0D` → `#111614` → `#171E1B` in `T1`), 1px hairline dividers, recessed `.pp-well` inputs, and tabular monospace figures (`.font-mono-num`).
2. **Layer B — Signature Ivory Round Receipt (`.pp-receipt`)**:
   - Cryptographic proof receipts render as tactile `#F3F0E7` warm ivory paper ledger tickets (`T1`) with `#101512` ink typography and a `4px` left verification emerald seal bar.
3. **Layer C — Physical Game Stage (`.pp-felt-stage`, `.pp-tile-key`, `ChipStack3D`)**:
   - Double-stitched rail + grain-textured felt tables, beveled mechanical keycap tiles for Originals, 16 custom parametric MBTI vector avatars, and 13 bespoke vector game emblems.
