# ProofPlay v2 路线图与任务台账

> 更新日期：2026-12-26（全仓收口为纯净 ProofPlay v2 架构：`web/` + `platform/` + `contracts/monad/`）。

---

## 一、已落地核心里程碑

- [x] **V2-1. 统一多游戏可证明竞技平台与浏览器双 WASM 验真（`web/`）**
  - Next.js 16 + React 19 + Tailwind v4 + Wagmi v3/Viem 五区持久化应用骨架。
  - 完整覆盖 **10 款 Originals**（Crash / Mental Mines / Dice / Plinko / Coinflip / X-Roulette / Limbo / Keno / Towers / ZK Cases）、**3 款加密纸牌**（9-Max Mental Poker / ZK Blackjack / ZK HiLo）、**1000x 极速合约**、**House Vault（`ppLP`）** 与 **`$PPLAY` 回购销毁**。
  - 浏览器本地集成 `magnetar_verifier.wasm` + `poker_protocol` `client_wasm_bg.wasm` 实时零知识验真抽屉。

- [x] **V2-2. MagnetarVM 零知识证明管线与 Monad 链上结算底座（`platform/` + `contracts/monad/`）**
  - [`proofplay-core`](../platform/crates/proofplay-core/src/lib.rs)：`#![no_std]` 确定性规则、活跃种子隐藏承诺、1.5% 凯利资金池风控上限与 RFC-6962 状态树 / 提现树。
  - [`guest-round`](../platform/guests/guest-round/src/main.rs) 单局 RV64IM ZK 电路与 [`guest-rollup-batch`](../platform/guests/guest-rollup-batch/src/main.rs) `SYS_VERIFY_DEFERRED` 递归批次证明程序。
  - Monad 链上结算套件：[`ProofPlayInbox.sol`](../contracts/monad/src/ProofPlayInbox.sol)、[`MagnetarVerifier.sol`](../contracts/monad/src/MagnetarVerifier.sol)、[`HouseVaultLP.sol`](../contracts/monad/src/HouseVaultLP.sol) 与 [`L1Bridge.sol`](../contracts/monad/src/L1Bridge.sol) / [`L1Outbox.sol`](../contracts/monad/src/L1Outbox.sol) / [`EscapeHatch.sol`](../contracts/monad/src/EscapeHatch.sol) / [`FastExit.sol`](../contracts/monad/src/FastExit.sol)。

- [x] **V2-3. Layer 1 — `Gls254Curve` 双盲 Mental Mines 与盲锁票据（零服务端先验知情）**
  - 权威规格：[`ANTI_ABORT_MENTAL_MINES.md`](design/ANTI_ABORT_MENTAL_MINES.md) §3。
  - 基于 `poker_protocol` v2.0 `Gls254Curve`（$\mathbb{F}_{2^{254}}$）实现 Dual Bayer-Groth 25 牌双盲洗牌 + `BatchMsmVerifier::verify_single_msm` / `Gls254VoleMpcTable` 混合模式，以及单步 Server-First Chaum-Pedersen DLEQ 揭示。
  - 单次原子游戏支持 `commit_C → EIP-712 SignedRoundTicket → Reveal` 与前端本地票据保险箱 [`ticketVault.ts`](../web/src/lib/ticketVault.ts)。

- [x] **V2-4. Layer 2 — Monad 链上抗宕机超时罚没与 `SYS_GFB254_MUL` 争议裁决电路**
  - 权威规格：[`ANTI_ABORT_MENTAL_MINES.md`](design/ANTI_ABORT_MENTAL_MINES.md) §4。
  - [`ProofPlayInbox.sol`](../contracts/monad/src/ProofPlayInbox.sol) 支持运营方保证金池（`operatorBond` / `MIN_OPERATOR_BOND` 熔断）、`challengeCensoredRound`（`150` 块挑战窗口）、`resolveChallengeWithProof` 与 `finalizeSlashedChallenge`。
  - [`guest-challenge`](../platform/guests/guest-challenge/src/main.rs) 接入 MagnetarVM `SYS_GFB254_MUL`（`0x010C`）硬件级预编译，约 `1.75s` 生成 120-bit ZK 链上抗辩证明。

- [x] **V2-5. 品牌视觉重塑、三主题切换引擎与全端移动端适配**
  - 权威规范：[`web/DESIGN.md`](../web/DESIGN.md)。
  - 落地 `L1 · Interlocking Double-P Prism` 品牌标识、`T1 墨玉象牙`（默认）/ `T2 琥珀金库` / `T3 深海算力` 顶栏与抽屉一键切换、暖象牙纸质 ZK 回执单、双缝线赌场台呢、16 套 MBTI 矢量头像与 13 款定制矢量游戏徽章，完成 `375px` 移动端全路由触控与安全区适配。

- [x] **V2-6. 仓库纯净收口与一键全栈启动编排**
  - 移除全部旧设计原型、候选旧 Logo、Starknet 时期过期文档及 v1 单游戏遗留栈。
  - 重构 [`scripts/run-proofplay.sh`](../scripts/run-proofplay.sh) 与顶层 [`Makefile`](../Makefile)，实现缺失产物自动构建、创世 ROM 摘要自动注入合约部署、前后台双模式与健康巡检闭环。

---

## 二、后续演进计划（Next Steps）

- [ ] **V2-P1-1. Monad 公共测试网（`10143`）常驻部署与压力测试**
  - 将 `DeployProofPlay.s.sol` 部署至 Monad 公共测试网（`https://testnet-rpc.monad.xyz`），开展多并发回合递归折叠（`guest-rollup-batch`）、`HouseVaultLP` 存取款与 `challengeCensoredRound` 链上实盘压测。

- [ ] **V2-P1-2. 多人实时联机牌桌房间（WebSocket / WebRTC P2P 信令）**
  - 将 9-Max Mental Poker 从单机+托管席位联调扩展至多浏览器钱包实时同桌对战与掉线门限恢复（`Gls254VoleMpcTable` Dropout Slow-Path）。

- [ ] **V2-P2-1. 生产级 Groth16 外层 Ceremony 与多签治理上线准备**
  - 为 `MagnetarVerifier.sol` 执行生产级 BN254 Groth16 Trusted Setup Ceremony，并将 `AuthorityOwnable` 运营治理权限切换至多签 + Timelock。
