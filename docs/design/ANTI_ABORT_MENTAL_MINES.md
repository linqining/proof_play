# Anti-Abort & Zero-Server-Knowledge: 2-Party Mental Mines & On-Chain Timeout Slashing

> **Summary (EN).** This document specifies the **2-layer cryptographic defense** for ProofPlay v2 (`poker_protocol` + `MagnetarVM` + Monad) that eliminates server information asymmetry, insider foreknowledge, and selective abort / freeroll censorship across both interactive multi-step games (**Mines**, extensible to **Towers** / **HiLo**) and single-shot Originals (**Dice**, **Plinko**, **Coinflip**, **Limbo**, **Roulette**, **Keno**, **Cases**).
> - **Layer 1 (Zero-Server-Knowledge)**: 2-Party Mental Mines models the 5×5 board as a 25-card encrypted ElGamal deck (`PK_agg = PK_P + PK_S`, server Bayer-Groth shuffle `π_S`, browser WASM Bayer-Groth shuffle `π_P`) with **strict server-first DLEQ reveal tokens** (`T_{S,idx}` emitted while the server is still blind). Single-shot games enforce **Blind Ticket Locking** (`commit_C = SHA-256(client_seed)` locked in a `SignedBetTicket` prior to `client_seed` reveal, optionally bound to future Monad `blockhash(B+2)`).
> - **Layer 2 (Anti-Censorship Timeout Slashing)**: `ProofPlayInbox.challengeCensoredRound` on Monad gives any player holding a `SignedRoundTicket` + step reveal evidence an on-chain force-settlement path with an **~150-block (~60s)** liveness window; operator failure to submit a valid MagnetarVM ZK settlement proof triggers automatic Operator Bond slashing and player payout.
> - **Implementation Status (Implemented, 2026-12-26)**: Implemented end-to-end on top of `poker_protocol` v2.0.0 (`bb2793c`) **`Gls254Curve` hybrid architecture** (`Dual-BG25 + BatchMsmVerifier` + `Gls254VoleMpcTable::new(ctx, 25)`) and `MagnetarVM` 2.0.0 (`de27dc7`) zero-`s1` **`SYS_GFB254_MUL` (`0x010C`)** precompile (`guest-challenge`, **1,726.6 ms / 1,071,021 cycles** 120-bit ZK proof; Foundry **175/175** passing; verified live on local Monad Devnet `10143`).

---

> **状态**：**已落地实施并完成 E2E 验收（2026-12-26）** · 追踪编号 [`docs/TODO.md`](../TODO.md) `V2-P0-1` / `V2-P0-2`
>
> **实现锚点与实测指标**：
> - `platform/crates/proofplay-prover/src/mental_mines.rs`（`Gls254Curve` Dual-BG25 + `Single-MSM` 25 卡双向洗牌、`Gls254VoleMpcTable::new(ctx, 25)` 混合模式、Server-First DLEQ `0.48–0.72 ms`、EIP-712 `k256` 票据签名）
> - `platform/guests/guest-challenge/src/main.rs`（RV64IM 原生 `SYS_GFB254_MUL` `0x010C` 验证 `reveal_token_proof_v3` 折叠单 MSM + ElGamal 解密，实测 `1726.6 ms` / `1,071,021 cycles` / `728,120 B` 证明）
> - `contracts/monad/src/ProofPlayInbox.sol`（Operator Bond `50 MON`、150 块窗口、`challengeCensoredRound` / `resolveChallengeWithProof` / `finalizeSlashedChallenge` 熔断器，Foundry **175/175** 通过）
> - `web/src/app/originals/mines/page.tsx` & `web/src/lib/ticketVault.ts`（双盲握手 telemetry、Server-First DLEQ 转录、503 宕机模拟与一键链上强制索赔/罚没/ZK 防御）
>
> **关联文档与代码锚点**：
> - `platform/crates/proofplay-core/src/lib.rs`（`RoundWitness` / `RoundPublicStatement` / `verify_and_build_round_statement` / 1.5% Kelly 上限）
> - `platform/guests/guest-round/` & `platform/guests/guest-rollup-batch/`（MagnetarVM RV64IM 单局与递归批次电路）
> - `contracts/monad/src/ProofPlayInbox.sol`（Monad Validity Rollup 结算入口，目标扩展 `challengeCensoredRound`）
> - `contracts/monad/src/HouseVaultLP.sol`（`ppLP` 庄家流动性池与 `kellyMaxSinglePayout` 1.5% 熔断上限）
> - `docs/design/ACTION_SIGNING_CENSORSHIP_RESISTANCE.md`（早期德州扑克动作签名与 §7.3 运营方债券罚没设计先例）

---

## 1. 问题陈述与威胁模型（Why Commit-Reveal + ZK Is Necessary but Insufficient）

在当前 ProofPlay v2 架构中，单局游戏通过 **单种子 Commit-Reveal + MagnetarVM 零知识证明** 运行：

1. 服务端提前公布活跃种子的哈希承诺 `committed_seed_hash = SHA-256(server_seed)`；
2. 玩家提交 `(client_seed, nonce)` 与下注参数；
3. `guest-round` 电路（`proofplay-core::verify_and_build_round_statement`）在隐藏 `server_seed` 的前提下，证明 `SHA-256(server_seed) == committed_seed_hash`、证明 `vrf_output = HMAC-SHA256(server_seed, domain || game_code || client_seed_digest || nonce)` 计算无误，并验证 1.5% House Vault Kelly 赔付上限。

这一机制**严格保证了结果不可篡改（Integrity / Non-Equivocation）**——服务端在承诺 `SHA-256(server_seed)` 之后，绝不可能事后修改 5×5 地雷布局或单次掷骰结果。

然而，一旦 `(client_seed, nonce)` 确定，服务端仍然享有致命的**信息不对称（Information Asymmetry）**，由此衍生两类核心攻击：

| 攻击编号 | 攻击名称 | 攻击路径与根本成因 | 后果 |
| --- | --- | --- | --- |
| **Attack 1** | **选择性中止 / 免费期权（Selective Abort / Freeroll）** | 服务端在内存中持有明文 `server_seed`，在玩家大额连胜（例如 Mines 连开 12 颗宝石触发高倍率）或点击 **Cash Out** 时，服务端或排序器可选择性崩溃、断开 WebSocket、伪造"维护超时"或拒绝将该局打包进 Epoch Rollup 批次。输局正常结算、大赢局选择性丢弃，相当于庄家白嫖零成本免费期权。 | 玩家期望收益（EV）被系统性截断；ZK 只能证明"已结算的局公平"，无法证明"被丢弃的局不存在"。 |
| **Attack 2** | **内部人 / 超级用户先知（Insider / Superuser Foreknowledge）** | 活跃 `server_seed` 必然驻留在服务端 RAM（或 KMS/HSM 可调用上下文）中，以计算每一步的 `HMAC-SHA256`。具备服务器内存读取权限的内部人员、被攻破的运维主机或恶意运营方，可在 Mines 进行中实时窥探完整 5×5 雷盘，或预先计算后续轮次结果。 | 破坏"零信任庄家"安全假设；即便链上 ZK 证明完全有效，内部人仍可利用先知信息实施针对性审查、套利或串通。 |

### 安全目标

本文通过**双层密码学纵深防御**彻底封堵上述两类攻击：

- **Layer 1（事前盲化 / Zero-Server-Knowledge）**：在结果/格子揭晓前，使服务端在密码学上**完全不知情**（既无法在 RAM 中预见 Mines 雷盘，也无法在锁定单次下注票据前预测 Dice/Plinko/Limbo/Roulette/Keno/Cases 的结果），直接根除 **Attack 2**，并消除 **Attack 1** 在下注/点格瞬间的触发动机。
- **Layer 2（事后强制结算与罚没 / Anti-Censorship Timeout Slashing）**：即便恶意服务端在事后（例如玩家已经看到高倍宝石并点击 Cash Out，或单次游戏揭示 `client_seed` 后发现玩家中大奖）拒绝签名结算或直接宕机，玩家凭借本地保存的**服务端签名票据 + 逐步揭示证据**，可在 Monad 链上 `ProofPlayInbox.challengeCensoredRound` 发起强制挑战；运营方若未能在 **~150 个区块（~60 秒）** 活性窗口内提交有效 MagnetarVM ZK 结算证明，合约自动**罚没运营方保证金（Operator Bond）并直接向玩家赔付**，从博弈与资金层面终结 **Attack 1**。

---

## 2. 架构总览：双层纵深防御

```mermaid
flowchart TD
    subgraph L1["Layer 1: Zero-Server-Knowledge (事前零知情)"]
        M["交互多步游戏 (Mines / Towers / HiLo)<br/>2-Party Mental Mines (25 张加密牌组)<br/>PK_agg = PK_P + PK_S<br/>Server π_S + Browser WASM π_P<br/>严格 Server-First DLEQ 揭示 T_{S,idx}"]
        S["单次原子游戏 (Dice / Plinko / Coinflip / Limbo / Roulette / Keno / Cases)<br/>Blind Ticket Locking<br/>Player 发送 commit_C = SHA-256(client_seed)<br/>Blind Server 先签 SignedBetTicket (或绑定未来 blockhash(B+2))"]
    end

    subgraph LOCAL["客户端本地证据保险箱 (Browser IndexedDB)"]
        EV["SignedRoundTicket / SignedBetTicket<br/>+ 逐步 DLEQ 揭示令牌 T_{S,1..k}, T_{P,1..k}<br/>+ client_seed 原像 / SignedCashoutIntent"]
    end

    subgraph L2["Layer 2: Anti-Censorship Slashing (Monad 链上兜底)"]
        NORMAL["正常路径: 服务端打包 MagnetarVM ZK 证明<br/>→ ProofPlayInbox.settleEpochCheckpoint()"]
        CHAL["审查/宕机路径: 玩家调用<br/>ProofPlayInbox.challengeCensoredRound()"]
        WIN["~150 blocks (~60s) 活性窗口"]
        DEFEND["运营方窗口内提交有效 MagnetarVM 证明<br/>→ resolveChallengeWithProof() 按真值结算"]
        SLASH["超时未提交有效证明<br/>→ finalizeSlashedChallenge()<br/>罚没 Operator Bond + 自动赔付玩家"]
    end

    M --> EV
    S --> EV
    EV --> NORMAL
    EV -- "服务端拒绝 Cash Out / 离线 / 审查" --> CHAL
    CHAL --> WIN
    WIN -- "窗口内响应" --> DEFEND
    WIN -- "block.number > deadlineBlock" --> SLASH
```

---

## 3. Layer 1：Zero-Server-Knowledge 协议设计

### 3.1 交互式多步游戏：2-Party Mental Mines（基于 `poker_protocol`）

#### 3.1.1 牌组建模（5×5 雷盘 = 25 张加密卡牌）

将标准 5×5 Mines 棋盘（含 $M$ 颗地雷、$25 - M$ 颗宝石，典型配置为 **20 Gems + 5 Mines**）建模为 `poker_protocol` 下的 **25 张加密牌组**（$N = 25$）：

- **明文牌面编码（Canonical Curve Mapping）**：
  在椭圆曲线群 $\mathbb{G}$（阶为 $q$，生成元 $G$，与升级后 `poker_protocol` 曲线族一致）上，为 25 个初始槽位分配公开、确定且互异的群元素 $\{M_0, M_1, \dots, M_{24}\} \subset \mathbb{G}$：
  - $M_0, \dots, M_{25-M-1}$ 映射为 **Gem（宝石）**（例如 20 张宝石牌，索引 $0 \dots 19$）；
  - $M_{25-M}, \dots, M_{24}$ 映射为 **Mine（地雷）**（例如 5 张地雷牌，索引 $20 \dots 24$）。
  - **为何使用 25 个互异点而非仅 2 个点**：保持所有 25 张牌的唯一性，使洗牌置换 $\pi \in S_{25}$ 保持双射，便于浏览器端与电路端做全盘复核、杜绝重复密文注入，同时揭示时只需判断解密点 $M_{\text{idx}}$ 属于 Gem 集合还是 Mine 集合即可。
- **双人联合密钥聚合（2-Party Threshold ElGamal）**：
  - 玩家浏览器 WASM 为本局（或会话）生成临时密钥对 $(sk_P, PK_P = sk_P \cdot G)$，附带 Schnorr 知识证明 $\pi^{\text{PoK}}_P$（防 Rogue-Key 攻击）；
  - 服务端生成每局独立密钥对 $(sk_S, PK_S = sk_S \cdot G)$，附带 Schnorr 知识证明 $\pi^{\text{PoK}}_S$；
  - 联合公钥：
    $$PK_{\text{agg}} = PK_P + PK_S = (sk_P + sk_S) \cdot G$$
  - 初始公开加密牌组 $D_0 = \{ (0 \cdot G,\; M_i) \}_{i=0}^{24}$。

#### 3.1.2 双向 Bayer-Groth 零知识洗牌（Dual Shuffle）

1. **服务端洗牌（$\pi_S$）**：
   服务端采样本地 CSPRNG 置换 $\sigma_S \in S_{25}$ 与重加密随机向量 $\vec{r}_S \in \mathbb{Z}_q^{25}$，将 $D_0$ 洗牌重加密为：
   $$D_1 = \text{ShuffleReEnc}_{PK_{\text{agg}}}(D_0,\; \sigma_S,\; \vec{r}_S)$$
   并生成 **Bayer-Groth 零知识洗牌证明 $\pi_S^{\text{BG}}$**，发送 $(D_1, \pi_S^{\text{BG}})$ 给客户端。客户端 WASM 验证 $\pi_S^{\text{BG}}$：若不通过则立即拒局。
2. **玩家浏览器 WASM 洗牌（$\pi_P$）**：
   玩家在浏览器本地（升级后的 `poker_protocol` WASM 模块）通过 Web Crypto CSPRNG 采样置换 $\sigma_P \in S_{25}$ 与重加密随机向量 $\vec{r}_P \in \mathbb{Z}_q^{25}$，将 $D_1$ 再次洗牌重加密为最终锁定雷盘：
   $$D_2 = \text{ShuffleReEnc}_{PK_{\text{agg}}}(D_1,\; \sigma_P,\; \vec{r}_P)$$
   并生成 **Bayer-Groth 零知识洗牌证明 $\pi_P^{\text{BG}}$**，发送 $(D_2, \pi_P^{\text{BG}})$ 给服务端。服务端验证 $\pi_P^{\text{BG}}$。
3. **盲锁票据签发（`SignedRoundTicket`）**：
   - 计算锁定牌组承诺 `deckRoot = SHA-256(serialize(D_2))`。
   - 此时，只要玩家私钥 $sk_P$ 与玩家洗牌 $(\sigma_P, \vec{r}_P)$ 未泄露，**服务端内存中不存在任何可推导出 $D_2$ 任意槽位内容的信息**（在 DDH 假设下，$D_2$ 的 25 个密文对服务端计算不可区分于随机群元素）。同样，玩家也不知道服务端置换 $\sigma_S$，无法预知任何槽位。
   - 服务端检查玩家余额与 1.5% Kelly 熔断上限，锁定本局下注额 `wager`，并对包含 `(roundId, player, mineCount, wager, maxPayout, PK_P, PK_S, deckRoot, expiryBlock)` 的 EIP-712 **`SignedRoundTicket`** 签名并返回客户端。客户端验签后持久化至本地 IndexedDB。

#### 3.1.3 严格 Server-First DLEQ 揭示协议（Tile Reveal）

当玩家点击未揭晓的格子 `idx` $\in \{0, \dots, 24\}$ 时，严格执行**服务端先交令牌（Server-First Reveal）**次序：

```mermaid
sequenceDiagram
    autonumber
    participant P as Player (Browser WASM + IndexedDB)
    participant S as ProofPlay Server (Blind Operator)
    participant M as Monad (ProofPlayInbox)

    Note over P,S: Setup Phase: PK_agg = PK_P + PK_S (with Schnorr PoK)
    S->>P: (D_1, π_S^BG) [Server 25-card Bayer-Groth Shuffle]
    P->>P: Verify π_S^BG; Shuffle D_1 -> D_2 locally in WASM
    P->>S: (D_2, π_P^BG, Sig_P(StartRound))
    S->>S: Verify π_P^BG; Lock wager (<= 1.5% Kelly cap)
    S->>P: SignedRoundTicket (commits deckRoot = H(D_2))
    P->>P: Persist SignedRoundTicket to IndexedDB

    loop Step k = 1..K (Player clicks tile idx)
        P->>S: SignedClick_k = Sig_P(roundId, step=k, idx)
        Note right of S: Server is 100% BLIND to whether D_2[idx] is Gem or Mine!
        S->>S: Compute T_{S,idx} = sk_S * C1_idx + Chaum-Pedersen π_S^DLEQ
        S->>P: ServerReveal_k = (T_{S,idx}, π_S^DLEQ, Sig_S(roundId, k, idx, T_{S,idx}))
        P->>P: Verify π_S^DLEQ in WASM; Persist ServerReveal_k
        P->>P: Compute T_{P,idx} = sk_P * C1_idx; Decrypt M_idx = C2_idx - T_{S,idx} - T_{P,idx}
        alt M_idx is Gem
            P->>S: PlayerReveal_k = (T_{P,idx}, π_P^DLEQ, Sig_P(roundId, k, idx, T_{P,idx}))
            S->>S: Verify π_P^DLEQ; Confirm Gem; Advance step k -> k+1
        else M_idx is Mine
            P->>S: PlayerReveal_k = (T_{P,idx}, π_P^DLEQ) [Loss finalized]
            Note over P,S: Even if Player aborts here, Server holds SignedClick_k + T_{S,idx};<br/>Player CANNOT claim step k-1 Cash Out or forge a Gem proof!
        end
    end

    alt Happy Path: Player clicks Cash Out after k Gems
        P->>S: SignedCashout(roundId, step=k, payout_k)
        S->>P: SignedSettlementReceipt + MagnetarVM guest-round ZK Proof
        S->>M: settleEpochCheckpoint(...) [Folded via guest-rollup-batch]
    else Censorship / Selective Abort Path: Server drops / refuses Cash Out
        P->>M: challengeCensoredRound(SignedRoundTicket, stepEvidence[1..k], payout_k)
        Note over M: Opens ~150-block (~60s) liveness window
        alt Operator submits valid MagnetarVM proof within 150 blocks
            S->>M: resolveChallengeWithProof(roundId, magnetarProof)
        else Operator fails / remains offline past deadlineBlock
            P->>M: finalizeSlashedChallenge(roundId)
            M->>P: Slash Operator Bond -> Auto-pay payout_k + refund challengerBond
        end
    end
```

#### 3.1.4 关键博弈与密码学边界分析（防双向作弊）

1. **为什么服务端无法在点格瞬间选择性中止（防 Server Selective Abort）？**
   - 服务端发送 `ServerReveal_k = (T_{S,idx}, π_S^DLEQ)` 时，密文为 $(C_{1,\text{idx}}, C_{2,\text{idx}})$，解密结果 $M_{\text{idx}} = C_{2,\text{idx}} - sk_S \cdot C_{1,\text{idx}} - sk_P \cdot C_{1,\text{idx}}$ 仍受玩家私钥 $sk_P$ 保护。
   - 因此服务端发出 $T_{S,\text{idx}}$ 时，**完全不知道该格是宝石还是地雷**，不可能因为"这一格会让玩家赢大钱"而拒发令牌。
2. **为什么服务端事后看到宝石也不能拒绝 Cash Out？**
   - 当玩家发回 $T_{P,\text{idx}}$ 并选择 Cash Out 时，客户端已经永久持有 `SignedRoundTicket` 以及服务端亲笔签名的第 $1 \dots k$ 步 `ServerReveal_1..k`；连同玩家自己的 `PlayerReveal_1..k`，任何第三方（包括 MagnetarVM 电路与 Monad 挑战流程）都可独立验证前 $k$ 步全部解出宝石且满足 `payout_k = wager * multiplier(M, k)`。服务端若此时拒绝结算，玩家直接走 **Layer 2 链上超时罚没**。
3. **如何防止"恶意玩家看牌后反悔（Player Selective Abort / Free Peek）"？**
   - 设想恶意玩家点击格子 `idx`（第 $k$ 步），收到服务端 $T_{S,\text{idx}}$ 后在浏览器本地解出 **Mine（地雷）**，于是玩家故意不发送 $T_{P,\text{idx}}$，反而试图拿前 $k-1$ 步的宝石证据去申请第 $k-1$ 步的 Cash Out。
   - **防御机制（单调承诺链 + 强制终结）**：
     - 服务端在释放 $T_{S,\text{idx}}$ 之前，**必须**先收到玩家签名的 `SignedClick_k = Sig_P(roundId, step=k, idx)`。
     - 若玩家在收到 $T_{S,\text{idx}}$ 后于短超时窗口（如 15 秒）内未回复有效的 `(T_{P,idx}, π_P^DLEQ)`，服务端将本局标记为 **Player-Forfeit（超时判负）**，并把 `SignedClick_k` 与已发出的 `(T_{S,idx}, π_S^DLEQ)` 写入待证证据集。
     - 若恶意玩家无视第 $k$ 步、试图拿着第 $1 \dots k-1$ 步的证据去 Monad 上调用 `challengeCensoredRound(..., claimedPayout = payout_{k-1})`，诚实运营方在 150 区块响应窗口内只需提交包含 **`SignedClick_k`（玩家签名证明已主动进入第 $k$ 步）且玩家未在第 $k$ 步提交有效宝石证明** 的 MagnetarVM 证明调用 `resolveChallengeWithProof`，即可合法驳回玩家索赔并没收玩家的 `challengerBond`！
     - 若玩家交不出第 $k$ 步的宝石解（因为该格确实是地雷，DLEQ 不可伪造），则玩家**无法伪造胜利**，也**无法回退到第 $k-1$ 步**。双向免费期权被完全消除。
4. **全盘事后可验证性（End-of-Round Verification）**：
   - 本局结束（Cash Out 或踩雷）后，双方可选互换临时私钥 $(sk_S, sk_P)$（由于密钥每局独立，公开旧局私钥不影响任何其他局），浏览器本地瞬间解开剩余未翻开的 $25 - k$ 个格子，展示完整 5×5 真实雷盘并供玩家一键复核。
5. **向 Towers 与 HiLo 的自然推广**：
   - **ZK Towers（9 行 × $c$ 列）**：等价于 9 组独立的 $c$-卡加密子牌组（或单副 $9c$-卡分组洗牌牌组），玩家每爬一层，服务端先对点击列发出 $T_{S,\text{row},\text{col}}$。
   - **ZK HiLo / Blackjack / Texas Hold'em**：直接复用升级后的 `poker_protocol` 52 张牌组与逐张 Server-First / N-Party DLEQ 揭示机制。

---

### 3.2 单次原子游戏：Blind Ticket Locking（Dice / Plinko / Coinflip / Limbo / Roulette / Keno / Cases）

对于单次触发即出结果的 Originals 游戏（**Dice、Plinko、Coinflip、Limbo、X-Roulette、ZK Keno、ZK Cases**），无需执行 25 牌 Bayer-Groth 洗牌；核心目标是保证**服务端必须在盲态（尚无法计算出结果）下先对下注票据签字锁定**。支持两种互补模式：

#### 3.2.1 模式 A：Commit-Lock-Reveal（零链上延迟、无出块者偏置，推荐默认）

1. **服务端预先承诺**：服务端已发布并锚定当前轮换周期的 `commit_S = SHA-256(server_seed)`（即 `RoundPublicStatement.committed_seed_hash`）。
2. **玩家盲提交（Commit）**：玩家浏览器生成本次下注的临时随机盐/客户端种子 `client_seed`（至少 128-bit 熵，每局全新或派生自用户种子 + 临时随机盲因子 `salt_P`），仅发送其哈希承诺与下注参数：
   $$\text{commit}_C = \text{SHA-256}(\text{client\_seed})$$
   以及 `Sig_P(roundId, gameCode, betParams, wager, nonce, commit_C)`。
3. **盲服务端签发 `SignedBetTicket`（Lock）**：
   - 此时服务端只看到 `commit_C`，对 `client_seed` 一无所知，因此**完全无法预计算 `HMAC-SHA256(server_seed, ...)` 结果**（根除 Attack 2 事前窥探与 Attack 1 事前拒单）。
   - 服务端校验余额、校验最大理论赔付 `maxPayout <= HouseVaultLP.kellyMaxSinglePayout()`，冻结玩家 `wager`，并返回 EIP-712 签名的 **`SignedBetTicket`**（绑定 `chainId, inbox, roundId, player, gameCode, betParamsHash, wager, maxPayout, commit_S, commit_C, nonce, expiryBlock`）。
   - 玩家验签并将 `SignedBetTicket` 与 `client_seed` 原像持久化至本地 IndexedDB。
4. **玩家揭示（Reveal）与 MagnetarVM 出证**：
   - 玩家向服务端发送明文 `client_seed`。
   - 服务端校验 `SHA-256(client_seed) == commit_C`，立即计算确定性游戏结果并由 `guest-round` 生成 MagnetarVM 120-bit ZK 证明（隐藏 `server_seed`）。
   - **若玩家拒绝揭示 `client_seed`**（恶意中止）：玩家并未获得结果（因为 `server_seed` 仍隐藏在服务端），毫无免费期权收益；若超时未揭示，票据到期自动作废或由服务端按协议规则退还/扣收固定超时费。
   - **若服务端看到玩家中大奖后拒绝结算 / 宕机**：玩家手中已持有 `SignedBetTicket` + `client_seed` 原像（合约可直接校验 `sha256(client_seed) == ticket.commitC`），立即触发 **Layer 2 `ProofPlayInbox.challengeCensoredRound`**！运营方被迫在 150 区块内提交真实 ZK 证明，否则直接被罚没保证金并赔付。

#### 3.2.2 模式 B：未来 Monad 区块哈希绑定（`blockhash(B + 2)`，零额外 RTT / 公共信标增强）

对于高频连押或需要公共不可预测熵源的场景（如大额 Cases 开箱、Roulette 公共轮盘、Crash 公共局），`SignedBetTicket` 可额外（或替代 `commit_C` 预提交）绑定未来的 Monad 区块高度：

$$B_{\text{target}} = B_{\text{current}} + 2 \quad (\text{Monad } \sim 0.4\text{s/block} \Rightarrow \sim 0.8\text{s 终局})$$

- 服务端在区块 $B_{\text{current}}$ 签发 `SignedBetTicket`，将 `targetBlock = B_target` 写入签名域；
- 最终熵派生为：
  $$\text{vrf\_output} = \text{HMAC-SHA256}(\text{server\_seed},\; \text{domain} \parallel \text{game\_code} \parallel \text{client\_seed} \parallel \text{blockhash}(B_{\text{target}}) \parallel \text{nonce})$$
- **安全边界与取舍**：
  - 优点：服务端在签票时无法预知未来第 $B+2$ 块的哈希，且无需等待玩家二轮 Reveal（天然防玩家中止）；
  - 风险约束：Monad 单块出块者（Proposer）理论上可能通过丢块操纵 `blockhash(B+2)`（Grinding），但只有当潜在收益超过单个 Monad 区块的出块奖励与 MEV 损失时才有利可图；结合 ProofPlay 强制的 **1.5% House Vault Kelly 单局上限** 与服务端秘密 `server_seed`（出块者不知 `server_seed` 无法离线暴力穷举结果），**模式 A（Commit-Lock-Reveal）与模式 B（`blockhash(B+2)`）叠加使用**可同时实现零出块者偏置 + 零服务端先知。

---

## 4. Layer 2：Anti-Censorship 链上超时罚没（`ProofPlayInbox.challengeCensoredRound`）

Layer 1 消除了事前先知与选单作弊；Layer 2 在 **Monad L1** 上建立确定性的**强制活性与经济惩戒机制**，使任何形式的"事后拒付 / 拔网线 / 屏蔽 Cash Out"在经济上严格亏本。

### 4.1 角色与资金担保模型（Operator Bond）

为了避免恶意运营方的审查行为让无辜的 `HouseVaultLP`（`ppLP`）流动性提供者买单，合约严格区分两笔资金：

1. **Operator Bond（运营方保证金）**：运营方必须向 `ProofPlayInbox` 质押足额原生 MON 保证金（`operatorBond >= MIN_OPERATOR_BOND`），推荐配置：
   $$\text{MIN\_OPERATOR\_BOND} \ge 10 \times \text{HouseVaultLP.kellyMaxSinglePayout}()$$
2. **Challenger Bond（挑战者防垃圾保证金）**：玩家发起 `challengeCensoredRound` 时需随交易附带小额保证金 `CHALLENGER_BOND`（例如 `0.5 MON`）：
   - 挑战成功（运营方超时未应答，或运营方证明后的真实赔付验证玩家确实被审查）：全额退还玩家；
   - 挑战为恶意诬告（运营方在 150 区块内提交 MagnetarVM 证明该局实际为负、或玩家已踩雷、或索赔额高于真实赔付）：没收 `CHALLENGER_BOND` 补偿运营方证明与 Gas 成本。

### 4.2 核心数据结构与 Solidity 接口规格

以下为 `contracts/monad/src/ProofPlayInbox.sol` 的目标扩展规格（遵循现有 `ProofPlayInbox.sol` 编码风格、EIP-712 域分离与 `IMagnetarVerifier` 接口）：

```solidity
// Target extension to contracts/monad/src/ProofPlayInbox.sol
// Gated on upstream `poker_protocol` upgrade & Operator Bond deployment window.

/// @notice ~150 Monad blocks (~60s at ~400ms block time) for operator ZK defense.
uint64 public constant CHALLENGE_WINDOW_BLOCKS = 150;

/// @notice Anti-spam bond posted by challenger (refunded unless challenge is disproven).
uint256 public constant CHALLENGER_BOND = 0.5 ether;

/// @notice Extra slashing penalty (e.g. 20% of claimedPayout) burned / routed to treasury.
uint256 public constant SLASH_PENALTY_BPS = 2_000;

enum RoundKind {
    SingleShotBlindTicket,   // Dice / Plinko / Coinflip / Limbo / Roulette / Keno / Cases
    MentalMinesTwoParty      // 2-Party Mental Mines / Towers / HiLo (poker_protocol)
}

enum ChallengeStatus {
    None,
    Open,
    ResolvedByOperatorProof,
    SlashedAndPaid
}

/// @notice Signed by operator while BLIND to outcome (EIP-712 typed struct).
struct SignedRoundTicket {
    bytes32 roundId;             // Unique deterministic round identifier
    address player;              // Beneficiary EVM address
    RoundKind kind;              // SingleShotBlindTicket or MentalMinesTwoParty
    uint64 gameCode;             // Matches proofplay-core game_code
    uint256 wagerWei;            // Locked player wager
    uint256 maxPayoutWei;        // Bounded by HouseVaultLP.kellyMaxSinglePayout()
    bytes32 commitS;             // SHA-256(server_seed) OR H(PK_S || PK_P || deckRoot)
    bytes32 commitC;             // SHA-256(client_seed) (single-shot) OR H(D_2) (mental mines)
    uint64 targetBlock;          // Optional future Monad block B+2 (0 if pure Mode A)
    uint64 nonce;                // Player monotonic nonce
    uint64 expiryBlock;          // Latest block to open a challenge
    bytes operatorSignature;     // EIP-712 ECDSA signature from registered operatorSigner
}

struct RoundChallenge {
    address player;
    bytes32 ticketHash;
    bytes32 evidenceHash;        // sha256(stepEvidence) or sha256(client_seed)
    uint256 claimedPayoutWei;
    uint256 challengerBondWei;
    uint64 deadlineBlock;        // block.number + CHALLENGE_WINDOW_BLOCKS
    ChallengeStatus status;
}

/// @notice 1. Player opens an anti-censorship challenge on Monad.
function challengeCensoredRound(
    SignedRoundTicket calldata ticket,
    bytes calldata evidence,       // Single-shot: raw client_seed; Mental Mines: signed T_{S,1..k} + T_{P,1..k}
    uint256 claimedPayoutWei
) external payable whenNotPaused;

/// @notice 2. Honest operator defends within ~150 blocks using a MagnetarVM ZK settlement proof.
///            Proves exact outcome (valid payout, player loss, or player mid-step forfeit).
function resolveChallengeWithProof(
    bytes32 roundId,
    uint256 provenPayoutWei,
    bool challengerFraudulent,
    bytes32 initialRamDigest,
    IMagnetarVerifier.Groth16Proof calldata proof
) external;

/// @notice 3. Permissionless timeout execution once `block.number > challenge.deadlineBlock`.
///            Automatically slashes Operator Bond and transfers `claimedPayoutWei + challengerBond` to player.
function finalizeSlashedChallenge(bytes32 roundId) external;
```

### 4.3 链上状态机与逐条校验规则

1. **发起挑战 `challengeCensoredRound`**：
   - 校验 `msg.value == CHALLENGER_BOND`、`msg.sender == ticket.player`、`block.number <= ticket.expiryBlock`；
   - 校验 `settledRounds[ticket.roundId] == false`（未在既有 Epoch 中结算过）且 `challenges[ticket.roundId].status == ChallengeStatus.None`；
   - 校验 `claimedPayoutWei > 0 && claimedPayoutWei <= ticket.maxPayoutWei`；
   - 校验 `ecrecover(eip712Hash(ticket), ticket.operatorSignature) == operatorSigner`；
   - 模式专属预检：
     - 若为 `SingleShotBlindTicket`：链上直接断言 `sha256(evidence) == ticket.commitC`（防止玩家未揭示原像就发起空挑战）；若 `ticket.targetBlock != 0`，断言 `block.number > ticket.targetBlock`；
     - 若为 `MentalMinesTwoParty`：断言 `evidence.length > 0` 并记录 `evidenceHash = sha256(evidence)`（包含服务端签名的 $T_{S,1..k}$ 与玩家 $T_{P,1..k}$ 步进记录，完整曲线 DLEQ 校验由 MagnetarVM 电路或链上响应证明闭环）。
   - 记录 `deadlineBlock = uint64(block.number) + CHALLENGE_WINDOW_BLOCKS`（**~150 个区块 ≈ 60 秒**），锁定 `operatorBond` 对应额度（`reservedBond += claimedPayoutWei + penalty`），发出 `RoundChallenged` 事件。

2. **运营方窗口内响应 `resolveChallengeWithProof`**（须满足 `block.number <= deadlineBlock`）：
   - 运营方构造 `challengeDigest = sha256("proofplay.challenge.v1" || chainid || roundId || ticketHash || evidenceHash || provenPayoutWei || challengerFraudulent)`；
   - 调用 `magnetarVerifier.verifyProof(challengeRomDigest, initialRamDigest, challengeDigest, proof)` 验证 MagnetarVM 零知识证明：
     - 对于 `SingleShotBlindTicket`：`guest-round` 证明 `SHA-256(server_seed) == ticket.commitS`，用已上链的 `evidence`（`client_seed`）和 `blockhash(targetBlock)` 重算唯一合法 `provenPayoutWei`；
     - 对于 `MentalMinesTwoParty`：升级后的 `guest-round`（集成 `poker_protocol` DLEQ 与牌组验证）验证：(a) 玩家提供的 $k$ 步揭示有效且 `provenPayoutWei` 为准确倍率赔付，**或** (b) 运营方出示玩家签名的 `SignedClick_{k+1}` 证明玩家已主动点开第 $k+1$ 格且未交出有效宝石证明（即玩家踩雷后企图反悔），从而合法将 `provenPayoutWei = 0` 且 `challengerFraudulent = true`。
   - 合约释放 `reservedBond`，按 `provenPayoutWei` 向玩家赔付（来自正常结算路径/运营方资金）；若 `challengerFraudulent == false` 退还玩家 `CHALLENGER_BOND`，若为诬告则将 `CHALLENGER_BOND` 划归运营方。标记 `settledRounds[roundId] = true`。

3. **超时自动罚没 `finalizeSlashedChallenge`**（须满足 `block.number > deadlineBlock` 且 `status == Open`）：
   - 任何人（通常是玩家或监控机器人）均可触发；
   - 合约判定运营方**活性违约（Censorship / Liveness Default）**：
     - 从 `operatorBond` 划转 `claimedPayoutWei` + 退还 `challengerBondWei` 给 `challenge.player`；
     - 额外罚没 `penalty = (claimedPayoutWei * SLASH_PENALTY_BPS) / 10_000`（上限为剩余 `operatorBond`）进入 `$PPLAY` 回购销毁池 / 协议国库；
     - 标记 `status = SlashedAndPaid` 与 `settledRounds[roundId] = true`；
     - **熔断保护**：若罚没后 `operatorBond - reservedBond < MIN_OPERATOR_BOND`，自动触发 `paused = true`（或联动 `EscapeHatch.sol` 进入提现保护态），阻止资本不足的运营方继续接单。

### 4.4 与 `guest-rollup-batch` 的防重放/防双花衔接

- `guest-rollup-batch` 与 `ProofPlayInbox.settleEpochCheckpoint` 在后续 Epoch 结算时，必须通过 `settledRounds[roundId]`（或链上 `challengeNullifierRoot`）排除已通过 `challengeCensoredRound` 单独结清的 `roundId`，确保同一局游戏**不可能**既在链上挑战获赔、又在链下 Rollup 余额树里重复入账。
- 客户端（`web/`）在 `PlatformContext` / IndexedDB 中持久化最近未归档 Epoch 的所有 `SignedRoundTicket` 与 `ServerReveal_k`；若检测到服务端断开或 Cash Out 超过 10 秒未返回有效收据，前端自动点亮 **"Force Claim on Monad"** 按钮，一键打包本地证据调用 `challengeCensoredRound`。

---

## 5. 安全性与威胁闭环矩阵

| 威胁场景 | Layer 1 作用 | Layer 2 作用 | 最终结论 |
| --- | --- | --- | --- |
| **Attack 1a**：Mines 玩家连开多颗宝石后点击 Cash Out，服务端拒付/宕机 | 玩家每步先拿到了服务端盲态签名的 `T_{S,idx}` + `SignedRoundTicket` | 玩家提交证据调用 `challengeCensoredRound`；150 块（~60s）内无有效 ZK 证明即自动罚没 Operator Bond 赔付 | **完全防御**（审查收益 $< 0$） |
| **Attack 1b**：单次游戏（Dice/Limbo/Cases 等）玩家中 100x+，服务端丢弃该局 | 服务端在不知 `client_seed` 时已签 `SignedBetTicket` | 玩家凭 `SignedBetTicket` + `client_seed` 上链挑战，运营方必须证明或被罚没 | **完全防御** |
| **Attack 2**：内部人/黑客读取服务端内存窥探活跃 Mines 雷盘 | 服务端 RAM 中没有 $sk_P$ 与 $\sigma_P$，25 密文在 DDH 下不可区分 | — | **信息论/计算级消除** |
| **反向攻击**：玩家点击 Mines 格子本地看到地雷后拒交 $T_{P,\text{idx}}$，企图回退至上一步 Cash Out | 服务端先收 `SignedClick_k` 再发 $T_{S,\text{idx}}$，锁定单调步序 | 运营方凭 `SignedClick_k` 在 150 块内调用 `resolveChallengeWithProof` 证明违规，没收玩家 `CHALLENGER_BOND` | **完全防御** |
| **反向攻击**：玩家恶意发起垃圾挑战消耗运营方算力/Gas | 需持有有效 `SignedRoundTicket` | `CHALLENGER_BOND` 罚没覆盖证明与 Gas 成本 | **经济阻断** |
| **流动性安全**：恶意运营方审查是否会拖垮 `ppLP` 庄家池 | Kelly 1.5% 单局上限控敞口 | 优先且强制罚没 `operatorBond`，低于最低保证金即自动暂停接单 | **`ppLP` 风险隔离** |

---

## 6. 实施路线图与上游 `poker_protocol` 升级依赖（Gated TODO）

> [!IMPORTANT]
> **`poker_protocol` 上游升级阻塞说明**
>
> 当前上游 `poker_protocol` 正在进行架构与密码学实现升级。为避免基于旧版 52 张牌固定常量接口做一次性分叉返工，**2-Party Mental Mines** 与 **`ProofPlayInbox.challengeCensoredRound`** 的完整工程实现已被登记为 **高优先级 TODO（阻塞于 `poker_protocol` 上游升级）**，追踪编号见 [`docs/TODO.md`](../TODO.md) `V2-P0-1` 与 `V2-P0-2`。

### 6.1 上游 `poker_protocol` 升级需满足的准入条件（Unblock Criteria）

1. **泛型/可配置牌组尺寸**：支持 $N = 25$（Mines 5×5）、$N \in \{18, 27, 36\}$（Towers）与 $N = 52$（Poker / Blackjack / HiLo）的统一参数化洗牌与揭示接口，消除对 52 张牌的硬编码假设；
2. **浏览器 WASM Bayer-Groth 延迟目标**：25 张牌的客户端 WASM 洗牌 + Bayer-Groth 证明生成延迟 $\le 150\text{ ms}$，单格 Chaum-Pedersen DLEQ 验证 $\le 2\text{ ms}$，保障电竞级交互手感；
3. **跨引擎 Transcript 对齐**：`deckRoot`、每步 `ServerReveal` / `PlayerReveal` 序列化格式与 `proofplay-core`（`#![no_std]`）及 MagnetarVM `guest-round` RV64IM 验证例程逐字节对齐。

### 6.2 分阶段落地计划（解锁后执行）

| 阶段 | 交付模块 | 核心工作内容 | 依赖 |
| --- | --- | --- | --- |
| **Phase A**（可与上游升级并行先行） | Single-Shot Blind Ticket Locking | 在 `proofplay-server` 与 `web/` 实现 `commit_C = SHA-256(client_seed)` → `SignedBetTicket` → Reveal 流程与 IndexedDB 票据保险箱 | 无（仅依赖现有 `proofplay-core`） |
| **Phase B**（等待上游升级） | 2-Party Mental Mines 协议引擎 | 接入升级版 `poker_protocol` WASM（25-card Bayer-Groth + Server-First DLEQ），替换 Mines 单种子路径，并扩展至 Towers / HiLo | **阻塞于 `poker_protocol` 上游升级** |
| **Phase C**（随 Phase B 联调） | MagnetarVM `guest-round` 挑战验证电路 | 新增 `challenge_verify` 模式，支持校验 `SignedRoundTicket`、单次 `commit_C` 原像、以及 Mental Mines DLEQ 步进证据与 `SignedClick_k` 防反悔规则 | Phase A + Phase B |
| **Phase D**（合约审计窗口） | Monad `ProofPlayInbox.sol` 扩展 | 实现 `operatorBond` 质押/罚没管理、`challengeCensoredRound`（150 块 / ~60s 窗口）、`resolveChallengeWithProof`、`finalizeSlashedChallenge` 及 Foundry 全量对抗测试 | Phase C + 合约运维/审计窗口 |
