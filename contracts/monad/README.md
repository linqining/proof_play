# ProofPlay Monad 结算与抗审查合约套件（`contracts/monad`）

本目录包含 **ProofPlay v2** 在 **Monad**（主网 ChainId `143` / 测试网与本地 Anvil `10143`）上的完整链上结算、庄家流动性金库、跨层出入金与抗服务器宕机罚没合约栈（Foundry，`solc 0.8.28`，EVM `cancun`）。

## 核心合约一览

| 合约 | 职责 | 关键入口 |
|---|---|---|
| [`ProofPlayInbox.sol`](src/ProofPlayInbox.sol) | Epoch 递归批次证明上锚（`SYS_VERIFY_DEFERRED` 状态根/金库根/提现根原子推进）+ EIP-712 `SignedRoundTicket` 抗宕机挑战与运营方保证金罚没 | `settleEpoch` / `depositOperatorBond` / `challengeCensoredRound` / `resolveChallengeWithProof` / `finalizeSlashedChallenge` |
| [`MagnetarVerifier.sol`](src/MagnetarVerifier.sol) | 基于 EIP-196/197 BN254 预编译的 MagnetarVM 外层 Groth16 零知识证明校验器 | `verifyMagnetarProof` |
| [`HouseVaultLP.sol`](src/HouseVaultLP.sol) | `ppLP` 庄家流动性金库份额池、1.5% Kelly 风险敞口与 `$PPLAY` 回购销毁台账 | `depositLiquidity` / `withdrawLiquidity` / `recordEpochPnL` |
| [`L1Bridge.sol`](src/L1Bridge.sol) | 原生 MON 与 ERC20 资产托管金库（入金事件触发与 `onlyOutbox` 提现打款） | `depositNative` / `depositToken` / `payoutNative` / `payoutToken` |
| [`L1Outbox.sol`](src/L1Outbox.sol) | RFC-6962 SHA-256 提现树根注册与 Merkle 包含证明提现领取（逐字节对齐 Rust [`proofplay-core`](../../platform/crates/proofplay-core/src/lib.rs)） | `commitRoot` / `markFinalized` / `claim` |
| [`EscapeHatch.sol`](src/EscapeHatch.sol) | 极端审查/停机超时下的链上冻结与余额树自助逃生舱 | `activateEscapeMode` / `escapeWithdraw` |
| [`FastExit.sol`](src/FastExit.sol) | 站起即领的流动性垫付快速提现与 `claimAndRoute` 自动分账合约 | `fund` / `advance` / `claimAndRoute` / `claimCredit` |
| [`AuthorityOwnable.sol`](src/AuthorityOwnable.sol) | 两步权限移交（`transferAuthority` / `acceptAuthority`）与紧急全局暂停基座 | `pause` / `unpause` |

## 编译与测试

```bash
cd contracts/monad
forge build
forge test -vv
```

## 一键部署与互联接线

全栈联调可直接通过仓库根目录的 [`./scripts/run-proofplay.sh`](../../scripts/run-proofplay.sh) 自动提取创世承诺并完成部署；若需单独向指定 Monad RPC 部署整套合约，可执行 [`DeployProofPlay.s.sol`](script/DeployProofPlay.s.sol)：

```bash
cd contracts/monad
ROLLUP_ROM_DIGEST=0x... \
CHALLENGE_ROM_DIGEST=0x... \
GENESIS_STATE_ROOT=0x... \
GENESIS_VAULT_ROOT=0x... \
forge script script/DeployProofPlay.s.sol \
  --rpc-url "${MONAD_RPC_URL:-http://127.0.0.1:8545}" \
  --broadcast
```

脚本会在单次广播内自动部署上述合约、完成 `ProofPlayInbox ↔ L1Outbox ↔ L1Bridge ↔ EscapeHatch` 双向权限绑定、注册 `CHALLENGE_ROM_DIGEST` 与 `OPERATOR_SIGNER`，并注资初始运营方抗审查保证金（默认 `50 MON`）。
