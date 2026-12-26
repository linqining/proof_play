# ProofPlay v2 文档索引

项目全栈架构概览与一键启动指南请先阅读仓库根目录 [`README.md`](../README.md)。

## 现行权威文档

| 文档 | 职责 |
|---|---|
| [`README.md`](../README.md) | 仓库总入口：双密码学引擎（`poker_protocol` × `MagnetarVM`）、目录结构与 [`run-proofplay.sh`](../scripts/run-proofplay.sh) 一键启动指南 |
| [`web/DESIGN.md`](../web/DESIGN.md) | **品牌与多主题 UI 权威规范**：`L1` 双 P 互锁棱镜品牌标识、`T1 墨玉象牙` / `T2 琥珀金库` / `T3 深海算力` 三主题 Token、暖象牙 ZK 审计回执单与移动端适配准则 |
| [`design/ANTI_ABORT_MENTAL_MINES.md`](design/ANTI_ABORT_MENTAL_MINES.md) | **抗服务器宕机与双盲洗牌安全规格**：`Gls254Curve` 2-Party Mental Mines、EIP-712 `SignedRoundTicket` 盲锁票据、Monad `ProofPlayInbox` 150 块超时罚没与 `SYS_GFB254_MUL` 链上争议裁决电路 |
| [`contracts/monad/README.md`](../contracts/monad/README.md) | **Monad 链上合约架构与测试指南**：`ProofPlayInbox`、`MagnetarVerifier`、`HouseVaultLP`、`L1Bridge`、`L1Outbox`、`EscapeHatch` 与 `FastExit` |
| [`TODO.md`](TODO.md) | **ProofPlay v2 路线图与里程碑台账**：追踪已落地基线与后续 Monad 测试网/主网演进任务 |
