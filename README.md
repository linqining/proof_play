# proof_play

**ProofPlay** — 对标 Rollbit 的全可证明、高性能、低延迟链上娱乐与高频交易竞技平台，底层由 **[poker_protocol](../poker_protocol)**（Mental Poker 去中心化卡牌隐私协议）与 **[MagnetarVM](../MagnetarVM)**（`GF(2^128)` + SHA-256 毫秒级抗量子 RV64IM zkVM）双引擎驱动，最终结算于 **Monad**（ChainId `143` / 测试网 `10143`）。

## 新一代全可证明多游戏平台架构（v2 · MagnetarVM × poker_protocol × Monad）

| 目录 | 核心职责 |
|---|---|
| `web/` | **新一代 Rollbit 级统一 Web 平台**（Next.js 16 + React 19 + TypeScript + Tailwind + Wagmi v3/Viem）：五区持久化深色电竞 App Shell，内置 **Lobby 总大厅**、**5 款 Originals（Crash / Mines / Dice / Plinko / Coinflip）**、**9-Max 加密德州扑克 & ZK 21 点**、**1000x 极速合约竞技场**、**House Vault（`ppLP`）& `$PPLAY` 回购销毁**、以及浏览器本地 **双 WASM 实时验真抽屉**（`magnetar_verifier.wasm` + `poker_protocol` `client_wasm_bg.wasm`） |
| `platform/crates/proofplay-core/` | `#![no_std]` 确定性规则与会计恒等式内核（宿主网关与 MagnetarVM Guest 100% 共享）：活跃种子零知识承诺、1.5% 凯利资金池风控上限、RFC-6962 SHA-256 状态树与 `L1Outbox` 提现树 |
| `platform/guests/guest-round/` | 单局统一 RV64IM 零知识证明程序（~4,300 周期，纯 CPU ~160–240ms 出 120-bit ZK 证明，活跃 `server_seed` 全程隐藏） |
| `platform/guests/guest-rollup-batch/` | Epoch 账本递归组合证明程序：通过 `SYS_VERIFY_DEFERRED` 在电路内组合多局游戏 ZK 证明，强制验证玩家余额 + House Vault TVL + 手续费金库全局守恒及 `L1Outbox` 提现根 |
| `platform/crates/proofplay-prover/` | MagnetarVM 120-bit ZK 宿主证明器、`prove_composed` 递归组合器、BN254 Groth16 外层证明点生成器与 `poker_protocol` 门限 ElGamal 协调器 |
| `platform/crates/evm-txmgr/` & `proofplay-server/` | Monad `1.1x + 1` Gas Limit 交易上锚管理器、Pyth Hermes v2 实时预言机接入与 `:9090` 统一游戏/证明网关 |
| `contracts/monad/src/{MagnetarVerifier,ProofPlayInbox,HouseVaultLP}.sol` | **Monad 链上结算与流动性金库合约**：EIP-196/197 Groth16 外层校验、`SYS_VERIFY_DEFERRED` 组合状态根/金库根/提现根原子上锚、`ppLP` 庄家份额池（与 `L1Bridge.sol`、`L1Outbox.sol`、`EscapeHatch.sol` 完整互联，171 项 Foundry 测试全绿） |

### 一键启动新一代全栈平台（本地 Monad Anvil `10143` + MagnetarVM 网关 + Web）

```bash
chmod +x scripts/run-proofplay.sh
./scripts/run-proofplay.sh
# 浏览器打开 http://localhost:3000
```

---

## 早期单游戏迁移背景（Starknet → Monad 过渡栈）

从 `poker_texas_air`（Starknet 时代的全栈项目）迁入：保留游戏服务器、证明端与结算管线，L1 从 Starknet/zchain 切换为 **Monad**（EVM）。

## 仓库结构

| 目录 | 内容 |
|---|---|
| `src/` | Texas Hold'em 方法 AIR（19 个）+ Stwo circle-STARK 证明栈；含 EVM/Monad ABI 适配 `host_evm_settlement.rs` |
| `texas/` | 游戏服务器：axum + socket.io 牌局循环、JWT、限流、dev bot、结算接线。**无 `STARKNET_RPC_URL` 时自动进本地 dev 模式，可跑完整牌局** |
| `client/` | 游戏前端（React 18 + Vite + socket.io），已含 Monad 钱包/结算读取层（`client/src/starknet/monadWallet.ts` 等） |
| `client-wasm/` | wasm-bindgen 桥：浏览器内洗牌/揭示 σ 证明校验 |
| `contracts/monad/` | **Monad 合约**（Foundry，solc 0.8.28）：L1Inbox / L1Outbox / L1Bridge / StarkVerifier(`submitFinalProof`) / SettleWrap / SettleBatch / Groth16Verifier(Batch) / EscapeHatch / FastExit |
| `stark-recursion/` | K 手牌 → 单个 STARK 终证 + Monad 链上 calldata 编码（`onchain.rs`） |
| `groth16-wrap/` | STARK→Groth16(BN254) 包装，面向 Monad EVM 验证 |
| `proving-tool/` | `prove-hand` CLI：Cairo 编译 → cairo-vm → Stwo 证明 → 验证（独立 workspace） |
| `fact-verify/` | 证明核验与结算事实派生 CLI（独立 workspace） |
| `batch-poster/` | 结算驻留进程：读 settle-queue WAL、出终证、写 Monad envelope spool（Starknet 提交腿待替换为 EVM txmgr） |
| `settle-queue/` `balance-rollup/` `privacy-profile/` `da-backup/` `vm-common/` | 链中立的结算队列 / 余额 rollup / 隐私档位 / DA 备份 / 共享类型 |
| `poker_l1/` | 德州合约/VM 语义（证明重放用，Rust，链中立） |
| `poker_contracts/` | Starknet Cairo 时代的合约与 **dual/ 证明程序**（证明程序仍被证明管线使用；Cairo L1 合约为休眠遗留） |
| `starknet-txmgr/` | Starknet 交易管理器（**待替换**为 EVM txmgr，batch-poster 目前依赖它编译） |
| `third_party/` | vendored 依赖：stwo（patched）、flock、proving、cairo corelib —— 编译必需 |
| `docs/` | 品牌资产（`docs/brand/`）、设计文档、运维文档；`docs/legacy/` 为迁移前 README |
| `site/` | 营销站 + 真桌前端（Vivid Proof）：`/play` 经 wasm 玩家 agent 接 texas dev 真桌（texas 需先启动；不可达时回退本地演示桌），`cd site && node server.js` → :8787 |

## 本地跑起来（无链 dev 模式）

```bash
# 1. 游戏服务器（:9001）。JWT_SECRET 必填；不设 STARKNET_* 即本地 dev 模式
JWT_SECRET=$(openssl rand -hex 32) TEXAS_PROVER_MODE=dev cargo run -p texas

# 2. 前端（wasm 包已预构建在 client-wasm/pkg/；重跑: wasm-pack build client-wasm --target web）
cd client && pnpm install && pnpm dev   # vite，/api 与 /socket.io 代理到 127.0.0.1:9001
```

需要 Starknet devnet + 合约部署的完整联调链路见 `scripts/dev.sh`（迁移自原仓库，Monad 适配进行中）。

### 营销站（Vivid Proof）

```bash
cd site && node server.js   # http://127.0.0.1:8787（零依赖，无需 install）
```

页面：`/` · `/games`（live tables 轮询）· `/fairness`（站内验证流程）· `/protocol`。
详见 [site/README.md](site/README.md)；设计源在 `design/proposals/material-expressive/`。

### Monad 买入（L1Bridge）与本地全链路

买入已从 Cairo `PokerVault` 切到 Monad `L1Bridge`（`contracts/monad/src/L1Bridge.sol`）：

- 浏览器（Monad 钱包，EIP-1193）→ `L1Bridge.depositNative(自己)` 锁 MON → 回执哈希随 `SIT_DOWN_V2` 上送
- 服务端 `texas/src/starknet/appchain/monad_bridge.rs`：回执 + `DepositInitiated` 事件核验（收款人==买家、可用余额+面额覆盖买入额）→ 存款桥幂等铸 appchain note（chips 即到账；每 2s 自动轮询补铸漏网事件）
- 余额视图：`/api/auth` 的 chips 与入座预检在嵌入式模式下以 appchain note 为权威（差额才上链，余额够则零交易入座）

本地离线跑通完整买入闭环（anvil 当 Monad devnet，chainId 10143）：

```bash
~/.foundry/bin/anvil --chain-id 10143                                   # 本地 "Monad"
cd contracts/monad && forge script script/DeployDevL1Bridge.s.sol \
  --rpc-url http://127.0.0.1:8545 --broadcast                           # 输出 L1Bridge 地址

# server env（示例见 .env.smoke）
TEXAS_APPCHAIN_PROVIDER=monad MONAD_RPC_URL=http://127.0.0.1:8545 \
MONAD_L1BRIDGE_ADDRESS=<部署输出> JWT_SECRET=… TEXAS_PROVER_MODE=dev cargo run -p texas

# client env（client/.env.development.local）
VITE_MONAD_L1BRIDGE_ADDRESS=<部署输出>
VITE_DEV_ANVIL_RPC=http://127.0.0.1:8545   # 无 MetaMask 时注入 dev EIP-1193 代理（anvil 账户）
```

浏览器：登录弹窗「Monad 钱包」→ 大厅 → JOIN TABLE → 买入弹窗（MON 余额/可购筹码）→ Sit Down 即发真实 EVM 存款交易。上 Monad 测试网只需换 `MONAD_RPC_URL=https://testnet-rpc.monad.xyz` 并用真钱包（MetaMask 加 Monad 测试网 10143）。

### Monad 合约

```bash
cd contracts/monad && forge build   # 需 Foundry；部署脚本 script/Deploy.s.sol
```

Monad 主网 chainId=143，测试网=10143（`https://testnet-rpc.monad.xyz`）。结算设计：`stark-recursion` 出终证 → `L1Inbox.submitBatch`/`StarkVerifier.submitFinalProof` 锚定，Groth16 包装路径走 `SettleWrap`/`SettleBatch`。

## 品牌

- [品牌文档索引](docs/brand/README.md) · [标志两路九套方向 + 出图管线](docs/brand/logos/README.md)
- 改标志几何只改 `docs/brand/logos/build.py`，重跑 `./docs/brand/logos/render.sh`（注意：本机 Intel Homebrew 的 rsvg-convert/python3 在 arm64 上不可用，PNG 步骤需 arm64 工具链）

## 迁移说明（2026-10-06 自 poker_texas_air）

- 未迁入：Lean 形式化（`stwo_lean/`、`src/airs_lean/`，7.8G 研究资产）、`fuzz/`、`payout-sidecar/`（STRK20 专属）、`poster-sidecar/` 运行数据、`.env.dev/.env.play/.env.mainnet`（**含真实私钥，已确认未带入**）
- 深度文档：[docs/legacy/README.poker_texas_air.md](docs/legacy/README.poker_texas_air.md)
- 已完成：买入合约 Cairo `PokerVault` → Monad `L1Bridge`（见上节）
- 待办：batch-poster 的 Starknet 提交腿 → EVM txmgr；groth16-wrap `gen_sol*` 输出路径指向 zchain 仓库 → 改指本仓库 `contracts/monad`；`pay_withdrawal`（Monad 出金打款，需 EVM 交易签名，与 txmgr 一并接）
