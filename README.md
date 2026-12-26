# ProofPlay

**ProofPlay** 是构建于 **Monad**（主网 ChainId `143` / 测试网与本地 Devnet `10143`）之上的新一代全可证明（Provably Fair）、抗审查链上娱乐与高频交易竞技平台，底层由双密码学引擎联合驱动：

- **[poker_protocol](../poker_protocol)**（v2.0）：基于 `Gls254Curve`（$\mathbb{F}_{2^{254}}$）的去中心化双盲洗牌（Bayer-Groth + Single-MSM / Silent-OT VOLE-MPC）与 Server-First Chaum-Pedersen DLEQ 揭示协议，彻底消除服务端对未翻开牌面/雷区的先验知情权。
- **[MagnetarVM](../MagnetarVM)**（v2.0）：基于 `GF(2^128)` + SHA-256 + `SYS_GFB254_MUL` 硬件级预编译指令的毫秒级抗量子 RV64IM 零知识虚拟机（120-bit ZK 安全性，支持 `SYS_VERIFY_DEFERRED` 电路内递归批次折叠与浏览器本地 WASM 验真）。

---

## 一键启动全栈平台

前置工具：Rust（仓库已由 [`rust-toolchain.toml`](rust-toolchain.toml) 固定 `nightly-2026-04-15`）、[Foundry](https://book.getfoundry.sh/)（`anvil` / `forge` / `cast`）、Node.js 22+ 与 `pnpm`。

```bash
# 方式一：前台一键启动（自动检查/编译缺失产物 → 启动 Anvil 10143 → 部署 Monad 合约 → 启动 :9090 网关 → 启动 :3000 Web）
make up
# 等价于：./scripts/run-proofplay.sh up

# 方式二：前端热更新开发联调模式（Next.js dev server）
make dev

# 方式三：后台守护进程模式启动 + 健康检查 + 状态面板
make daemon
make status
make logs
make stop
```

启动完成后在浏览器访问 **`http://localhost:3000`**。脚本会自动将当前 RV64IM Guest 电路的 `ROLLUP_ROM_DIGEST`、`CHALLENGE_ROM_DIGEST` 及创世状态根注入 [`DeployProofPlay.s.sol`](contracts/monad/script/DeployProofPlay.s.sol)，并将部署清单持久化至 `.proofplay/deployment.env`。

### 常用工程命令

| 命令 | 说明 |
|---|---|
| `make up` / `./scripts/run-proofplay.sh` | 前台一键拉起完整三端环境（`Ctrl+C` 自动联动回收子进程） |
| `make dev` / `./scripts/run-proofplay.sh dev` | 前台启动全栈，Web 端以 `pnpm dev` 热重载运行 |
| `make daemon` / `./scripts/run-proofplay.sh -d` | 后台常驻启动全栈并轮询 `:8545`、`:9090/api/health`、`:3000` 就绪 |
| `make status` | 查看三端运行健康度、区块高度与已部署 Monad 合约地址 |
| `make stop` | 优雅停止后台运行的 Web、MagnetarVM 网关与本地 Anvil 节点 |
| `make build` | 全量编译 3 个 RV64IM Guest 电路、`proofplay-server`、Monad 合约与 Next.js 生产包 |
| `make test` | 运行 Foundry 合约测试、Rust 平台工作区测试与前端 TypeScript 类型检查 |

---

## 仓库目录架构

```text
proof_play/
├── web/                       # Next.js 16 + React 19 + Tailwind v4 + Wagmi v3 统一 Web 竞技平台
│   ├── DESIGN.md              # 权威品牌视觉与三主题（墨玉象牙 / 琥珀金库 / 深海算力）设计规范
│   ├── public/wasm/           # 浏览器本地双 WASM 验真模块（magnetar_verifier.wasm + client_wasm_bg.wasm）
│   └── src/                   # 21 条桌面/移动端全适配路由（Lobby / 10 Originals / 3 Cards / 1000x Futures / Vault）
├── platform/                  # MagnetarVM × poker_protocol Rust 宿主网关与零知识电路工作区
│   ├── crates/
│   │   ├── proofplay-core/    # #![no_std] 确定性规则、1.5% Kelly 上限与 RFC-6962 状态/提现树内核
│   │   ├── proofplay-prover/  # 120-bit ZK 宿主证明器、Gls254 Mental Mines 双盲引擎与递归组合器
│   │   ├── evm-txmgr/         # Monad EVM 交易提交、Calldata 编码与回执确认器
│   │   └── proofplay-server/  # :9090 统一游戏/出证/抗宕机挑战/Pyth Hermes v2 预言机网关
│   └── guests/
│       ├── guest-round/       # 单局统一 RV64IM 零知识电路（~4,300 cycles，活跃 server_seed 零泄露）
│       ├── guest-rollup-batch/# SYS_VERIFY_DEFERRED 递归 Epoch 账本守恒与提现树电路
│       └── guest-challenge/   # SYS_GFB254_MUL (0x010C) 链上抗审查争议裁决 RV64IM 电路
├── contracts/monad/           # Foundry Solidity (0.8.28) Monad 链上结算、流动性金库与抗宕机罚没合约套件
│   ├── src/                   # ProofPlayInbox / MagnetarVerifier / HouseVaultLP / L1Bridge / L1Outbox / EscapeHatch / FastExit
│   ├── script/                # DeployProofPlay.s.sol 一键部署与权限接线脚本
│   └── test/                  # ProofPlayPlatform / L1Settlement / EscapeHatch / FastExit 完整测试集
├── docs/                      # 架构文档索引、抗宕机双盲协议规格与路线图
└── scripts/run-proofplay.sh   # 全栈一键编排 CLI
```

---

## 核心特性一览

### 1. 全品类可证明竞技场（14 款核心场景）
- **10 款 Originals**：Crash、Mental Mines（双盲洗牌）、Dice、Plinko、Coinflip、X-Roulette、Limbo、Keno、Towers、ZK Cases。
- **3 款加密纸牌**：9-Max Mental Poker（门限 ElGamal 洗牌与本地底牌解密）、ZK Blackjack、ZK HiLo。
- **高频金融与协议金库**：1000x 极速永续合约（绑定 Pyth Hermes v2 实时价格摘要）、House Vault（`ppLP` 庄家流动性池）与 `$PPLAY` 回购销毁看板。

### 2. 双层零知情与抗服务器宕机安全架构
- **Layer 1（零服务端先验知情）**：多步交互游戏（如 Mental Mines）采用 `Gls254Curve` 双盲洗牌与单步 Server-First DLEQ 揭示，单次游戏采用盲锁承诺 + 运营方预签 EIP-712 `SignedRoundTicket`（浏览器持久化于 `ticketVault`）。服务端在玩家翻牌前无法获知棋盘结果。
- **Layer 2（Monad 链上抗宕机挑战与保证金罚没）**：若服务端在关键时刻拒绝结算或宕机，玩家可凭本地保存的 `SignedRoundTicket` 直接调用 Monad 链上 `ProofPlayInbox.challengeCensoredRound()`；若运营方未在 `150` 个区块内提交有效的 `SYS_GFB254_MUL` 零知识裁决证明（`resolveChallengeWithProof`），合约自动通过 `finalizeSlashedChallenge()` 罚没运营方保证金并全额赔付玩家。详见 [`ANTI_ABORT_MENTAL_MINES.md`](docs/design/ANTI_ABORT_MENTAL_MINES.md)。

### 3. 品牌视觉与全端响应式体验
- **品牌标识**：`L1 · Interlocking Double-P Prism`（双 P 几何互锁棱镜，统一贯穿顶栏、Favicon、扑克牌背压印与 3D 筹码）。
- **三套高质感主题一键切换**：默认 **墨玉象牙（Proof Ink & Ivory Ledger）**，顶栏与移动端抽屉支持一键切换 **琥珀金库（Obsidian & Amber Bullion）** 与 **深海算力（Midnight Slate & Cyan）**，搭配暖象牙纸质 ZK 验真回执单与双缝线牌桌台呢。详见 [`web/DESIGN.md`](web/DESIGN.md)。

---

## 文档导航

- [文档总索引（`docs/README.md`）](docs/README.md)
- [品牌与三主题视觉设计系统（`web/DESIGN.md`）](web/DESIGN.md)
- [抗宕机挑战合约与 Gls254 双盲 Mental Mines 协议规格（`docs/design/ANTI_ABORT_MENTAL_MINES.md`）](docs/design/ANTI_ABORT_MENTAL_MINES.md)
- [Monad 链上结算与流动性金库合约说明（`contracts/monad/README.md`）](contracts/monad/README.md)
- [平台演进路线图与待办清单（`docs/TODO.md`）](docs/TODO.md)
