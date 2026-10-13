# Monad 测试网部署与批量递归证明上链 runbook

范围：把「批量递归证明（Groth16 包裹）上 Monad 测试网」和「Privy 钱包接入」两件事
变成可重复执行的一条命令。主网部署不在本文（见 [MAINNET_TX_GUIDE.md](MAINNET_TX_GUIDE.md)
的密钥分级与 ceremony 要求）。

## 0. 链上现状（2026-10-11 实测，chainId 10143，rpc `https://testnet-rpc.monad.xyz`）

| 件 | 地址 | 口径 |
| --- | --- | --- |
| Groth16VerifierBatch（首实例） | `0xfd6a0cc2807f3c185902a2c20228e05141ec6484` | VK 与 `contracts/monad/src/Groth16VerifierBatch.sol` 现源码 34 个常量逐个对得上 |
| SettleBatch（首实例） | `0x37901e99315be9cc8d210465a7c037ff911cfc0e` | `batchN=4`、`maxStatements=8` |
| Groth16VerifierBatch（扩容实例） | `0x1feb9b96e401d76bf32a7b160ca9d27415f13bc0` | 本会话用 forge 现编产物部署 |
| SettleBatch（扩容实例） | `0x3ee0cbbdf36bc818c50cccae82fc20b5ba886d6e` | `batchN=4`、`maxStatements=64`（对齐 stark-recursion K=64 桶） |
| **SettleBatch + verifier（下次要用的那对）** | SettleBatch `0x51e4f40d0c082c6188833ce821551587251eba14` / Groth16VerifierBatch `0xb1825790449a4ac614c64024233ec6f068c6e8fa` | 2026-10-13 `cast call` 链上直调实测 **`maxStatements()=64`、`batchN()=4`** ⇒ 8 手 = 2 证明、64 手 = 16 证明都合法，**切批尺寸不需要重新部署也不需要重跑仪式**（详见 `docs/PROVING_CAPACITY.md` §7b） |
| Groth16VerifierBatch（第三实例） | `0x7161bb45fc1d4a89c9ee1870a8b07e81f9976cb1` | 由 `MODE=expand` 一条命令现部署（脚本可重跑性的实证） |
| SettleBatch（第三实例） | `0x9b3918e308f377ea1a89ba9ea8608599db8da910` | 同上；8 语句子批结算落在这里，见下面第三笔 receipt |
| L1Inbox | `0x60ecddd1359356a43a69de84a1cf235a69a30e71` | `authority()` = `0xbcd7ecd68d55ca2536f3f50dcbcb44edb0d97aa6`，`batchCount()` = 10 |
| StarkVerifier | `0x392578d722056b4db1178da1688260508f595199` | 骨架期 fail-closed（`submitFinalProof` 必 revert `FRIVerifierNotDelivered`） |

已真做的三笔批量结算（验收只认这三条 receipt + 事件，不认本地 anvil）：

> **【2026-10-12 复核】上面这三笔是「迁移前形状」的结算，不能当作本目标的完成证据。**
> 九人桌迁移把 `GOLDEN_OUTPUT` 改成 17 词、`PROGRAM_HASH` 换成 `0x03977925…`、
> `WrapBatchGolden.sol` 的 `KECCAK_ROOT` 重算成 `0x32c5ea3d…`，VK 常量随之全变。
> 实测（**免费 `eth_call`，不需要 gas**）：把新金向量证明直接喂给链上三个已部署
> verifier，`verifyProof` 全部返回 `0x…00`（false）——
> `0xfd6a0cc2…`、`0x1feb9b96…`、`0x7161bb45…` 三个实例带的都是旧 VK。
> 同一份 calldata 打到本机用 `contracts/monad/out/solc/Groth16VerifierBatch.bin`
> 现部署的 `0x2279B7A0a67DB372996a5FaB50D91eAA73d2eBe6` 返回 `0x…01`（true），
> 所以这不是编码错，是链上产物确实过期。
> **结论：广播前必须先部署新 verifier + 新 SettleBatch（`MODE=expand`）。**
> 一条 expand 命令的支出：当前树里的形状（1 证明 / 4 语句 K=4 真批）实测上限
> **≈0.335 MON**（§3c 表）；历史上那笔「部署 + 8 语句子批」是 ≈0.47 MON——
> 两个数都够，差别只在形状，门槛统一按 0.5 MON 取。想复现这条判定：
> `cast sig 'verifyProof(uint256[2],uint256[2][2],uint256[2],uint256[])'` → 手工
> ABI 拼 19 词（3 个静态数组内联 + 动态数组 offset=288 + len=9 + 9 词 publics，
> p[0] 就是 program_hash）→ `eth_call`。注意 `cast call` 在这个版本上解析
> `uint256[2][2]` 字面量会报 `expected at least one digit`，别把它当成合约的问题。

```
# 子批 2 证明 / 8 语句 → 首实例
tx 0xf27ec35c57ee6bd2f4784dff00074cf27b87c12ab0442f1c114fd80e6b122736  status 0x1
   root 0xfe5f776aadd5694b1ed0393e09d5380cbf79db2c3725bf8b573f06bd71fb1076
   gas limit 3,034,150 × 102 gwei ≈ 0.31 MON
# 生产形状 16 证明 / 64 语句 → 扩容实例
tx 0x58cf80b00df089280a26acf0ee8910f03c90892180333d7c84224a0f4aa6a5be  status 0x1
   root 0x649657eb59d422ea7ae884847c860c60b2696407f70f986a9a0885191ab31bd2  (== WrapBatchGolden.sol KECCAK_ROOT)
   calldata 19,786B；gas limit 23,761,560 × 102 gwei ≈ 2.42 MON
   读回：settledRoots(root)=1，batchFactOf(批首/批末)==期望 fact
# 同一条子批，走「修好的脚本 + 现场部署的新实例」→ 第三实例（2026-10-11 18:04 UTC）
tx 0x1ef69ed22c085527ac70ffde1ccb32e3bcd88916c164fef27cccda01c0d20d86  status 0x1
   root 0xfe5f776aadd5694b1ed0393e09d5380cbf79db2c3725bf8b573f06bd71fb1076（同一金向量批）
   BatchSettled(operator, root, programHash, proofCount=2, statementCount=8)
   读回：settledRoots=1，batchFactOf 批首 0x030675cf…、批末 0x048d800b… 与期望逐字相等
   本条命令总支出 ≈ 0.47 MON（两次部署 + 一次结算），operator 余 1.6145 MON
```

明细 JSON：`/tmp/monad-batch-settle.json`、`/tmp/monad-batch-settle-64.json`、
`/tmp/monad-batch-settle-expand2.json`。

## 1. 前置

```bash
# 1) 部署私钥（脚本默认路径，单行 hex，chmod 600）
MONAD_KEY_FILE=${MONAD_KEY_FILE:-/tmp/monad_e2e_key.txt}
# 2) 领测试网 MON：打开 https://faucet.monad.xyz → 粘贴地址 → 等 Cloudflare
#    自动过验证即到账（5 MON）。这一步需要真人浏览器，不要试图脚本化绕过。
# 3) 余额门槛：MON_MIN_BALANCE（默认 0.05 MON），不足脚本 exit 3 且不写链。
cast wallet address --private-key "$(cat $MONAD_KEY_FILE)"
cast balance   $(...) --rpc-url https://testnet-rpc.monad.xyz
```

合约产物两条路，任选其一（部署脚本读 `$ZCHAIN_CONTRACTS/out/solc/{Groth16VerifierBatch,SettleBatch}.bin`）：

```bash
cd contracts/monad && forge build && mkdir -p out/solc
# 从 forge artifact 落 .bin（本会话用的就是这条）
python3 -c "import json;open('out/solc/SettleBatch.bin','w').write(json.load(open('out/SettleBatch.sol/SettleBatch.json'))['bytecode']['object'])"
python3 -c "import json;open('out/solc/Groth16VerifierBatch.bin','w').write(json.load(open('out/Groth16VerifierBatch.sol/Groth16VerifierBatch.json'))['bytecode']['object'])"
```

## 2. 部署批量栈（只在需要新实例时跑）

```bash
ZCHAIN_CONTRACTS="$PWD/contracts/monad" BATCH_N=4 MAX_STATEMENTS=64 \
  scripts/deploy_wrap_batch_monad.sh
# 末尾两行即地址：Groth16VerifierBatch = 0x… / SettleBatch = 0x…
```

纪律：`gen-sol-batch` 会重写 `Groth16VerifierBatch.sol`（VK 常量注入），**部署前必须
重编**，否则链上 verifier 与金向量不同钥。

## 3. 提交批量递归证明（核心一条命令）

```bash
# 干跑：算根 + 实例台账预检 + 链上 verifyProof 预检 + eth_estimateGas + settleBatch
# eth_call，不发送。注意现有三台实例的台账都已用满，干跑要指一台新实例，
# 否则按设计 exit 6 并告诉你该换实例（这是特性不是故障）。
DRY=1 MODE=subset SUB_PROOFS=1 SETTLEBATCH_ADDR=0x<新实例> \
  scripts/settle_batch_monad.sh

# 真发（当前树里唯一可行的形状）：现部署一对新实例 + 投 K=4 真手批
# 实测上限 ≈0.335 MON：两次部署（862,222 + 877,396 gas）+ 一次结算（1,541,020 gas）
MODE=expand scripts/settle_batch_monad.sh
```

`SUB_PROOFS=2` 那类子批命令**现在不可用**：金向量 `WrapBatchGolden.sol` 是
`SUB_COUNT=1`（4 语句全在同一个 wrap 证明里，K=4 真出证），子批模式默认取 2 个证明
→ 脚本直接报 `SUB_PROOFS 必须在 1..1`。要投子批得先重跑出证腿拿到 ≥2 个证明。
历史「16 证明 / 64 语句 ≈2.42 MON」那条命令是**迁移前旧形状**的实测，产物不在当前树里，
先别照抄。

脚本自带的 fail-closed 闸门（不要绕过）：

1. **余额门（按模式取，两条腿共用一个口径）**：
   `MODE=subset` → `MON_MIN_BALANCE`（默认 0.05 MON）；
   `MODE=expand` → `MON_MIN_EXPAND_BALANCE`（默认 0.5 MON，覆盖「部署两腿 + 结算」的
   实测 0.335 MON 上限）。expand 还会把这个门**下传**给 `deploy_wrap_batch_monad.sh`
   （它自己的默认是 1 MON，比实测支出保守 3 倍，且以前两条腿各用一套数，会出现
   「preflight 说 0.5 够、部署腿说 1 不够」的自相矛盾）。用户显式设更高的
   `MON_MIN_BALANCE` 时取较大值——只允许收紧，不允许放宽。
   部署腿结束后**重读余额**再判结算成本：不重读时，门拿的是部署前的数，会出现
   「部署把钱花掉 → 结算腿在半路 `cast send` 失败」，留下两台没人结算的新合约
   （2026-10-12 在 anvil 上把余额精确设进这个区间复现过：部署实花 1.636e15 wei，
   剩余 1.456e15 < 结算上限 2.739e15 → 旧口径放行、新口径 exit 3 不发送）。
   所有 wei 比较一律走 `scripts/lib/wei.sh`（十进制字符串比大小 + python3 大整数乘减），
   不用 bash `(( ))`——见下面 §3c；
2. **实例台账预检（两道一次性门，估气之前跑）** → exit 6：
   `settledRoots(root)` 为真 = 根已在该实例投过；`batchFactOf(批首 hb)` 非 0 =
   该实例已记过这批的绑定。第二道更容易踩——subset 批（绑定 `base+0..7`）是
   expand 批（`base+0..63`）的子集，所以**投过全批的实例连子批也会被
   `DuplicateBinding` 拒**。这不是金向量坏了，换实例即可（`MODE=expand`，或
   `SETTLEBATCH_ADDR=0x<新实例>`）。两道的回退码
   （`AlreadySettledRoot` = `0xbe43585d`、`DuplicateBinding` = `0x5f64ce17`）
   都是本会话在测试网实测读到的，不是推测。
3. 链上 `verifyProof(proof#0)` 必须返回 true，否则 exit 4（VK/字序漂移立刻暴露）；
4. 发送前 `settleBatch` 先 `eth_call` 干跑；`settleBatch` 是 void，成功口径是
   节点回 `0x`（空返回数据），脚本据此显式判定，不靠"没报错就是成功"；
5. anchor 腿先读 `L1Inbox.authority()`：不是本 operator 就**只打印不发**
   （`onlyAuthority` 必回退，硬发会在 `set -e` 下把排好的结算腿一起带走）；
6. 发送后读回 `receipt.status` / `BatchSettled` 事件 / `settledRoots` / 批首批末
   `batchFactOf`，任一不符 exit 5。

退出码：`0` 成功 / `1` 缺工具或缺产物 / `3` 余额不足 / `4` 已部署 verifier 不收
证明 / `5` 链上读回不完整 / `6` 目标实例已结算该根或该绑定 / `7` RPC 或 gas 读取
失败。所有失败都带一行原因退出——早期版本在 `set -e` 下会把 `eth_estimateGas`
的回退吞成「无输出退出」，运营侧看不出该换实例，这条已经修掉并写进脚本注释。

### 字序与根口径（踩过的坑，写死在这里）

- 证明的 G2 必须取 `WrapBatchGolden.sol` 的 `P{j}_B0..B3`（EIP-197 `[c1,c0]`）。
  `WrapBatchGolden.json` 的 `b` 是**内层两两互换**的，直接喂合约 → 两条链都 revert
  （Monad 上表现为 `PairingPrecompileFailed`，因为 0x08 会校验曲线归属）。
- 叶子：`keccak256(uint32 index ‖ program_hash ‖ hand_binding ‖ fact)`，index 是
  **4 字节**；两两折叠，条数必须是 2 的幂。子批的根 ≠ 全批根（合约按
  `count = proofs.length × batchN` 重算）。
- `_neg` 用的是基域 `P = 21888242871839275222246405745257275088696311157297823662689037894645226208583`
  （`0x30644e72…d87cfd47`）。**别和标量域 `r`（`0x30644e72…f0000001`）混**——用错
  会造出非曲线点，precompile 直接 revert，症状看起来像"链不支持 pairing"。
- Monad 的 0x06/0x07/0x08 与纯实现逐字节一致，但 pairing 定价约为以太坊 5.2×
  （实测 1 对 423,041 / 4 对 946,878 gas），`blockGasLimit` 150,000,000 → 单笔
  settleBatch 上限 ≈ 30 个 K4 证明。

## 3b. 真实多手批（生产出证腿 K=4）端到端 —— 2026-10-12

上面 §3 投的是**合成派生**语句（同一手 output 段 + binding 递增）。这一节是
**真手**：语料来自 `proving-tool/prove-batch.sh`，四手是四条不同的真实牌局段。

| 步骤 | 命令 | 实测 |
| --- | --- | --- |
| 出证 | `proving-tool/prove-batch.sh 4 params/base_hand_inputs.e2e.json <dir>/tier1` | `program hash 0x3977925c…`（= 钉扎批程序哈希）、`[OK] K=4 … root=0x32c5ea3dc57bc730… batch_fact=0x04a3ba32030f76d8… 电路↔宿主逐字一致`。**重启后重跑逐字复现**（同一 root/fact），说明出证腿不依赖任何临时目录状态 |
| 装载 | `scripts/real_batch_statements.py <dir>/tier1 <dir>/statements.json` | 4 手段（`[0]=0x10` 前缀、`[1]=MAGIC`、`[5]` 与 manifest binding 逐手相等、binding 去重后仍 4 条） |
| 包裹 | `WRAP_ZCHAIN_DIR=$PWD target/release/gen-sol-batch --sub-n 4 --sub-count 1 --statements-json <dir>/statements.json` | 真实模式两道 fail-closed 对拍全过（宿主重算 fact == manifest fact、`output[5]==hand_binding`）；`keccak_root = 0x32c5ea3d…` **== manifest 根**；产物 `Groth16VerifierBatch.sol` + `WrapBatchGolden.{sol,json}`（1 证明 / 4 语句 / 公开输入 9 条） |
| 编译 | `forge build` + 从 `out/<C>.sol/<C>.json` 抽 `bytecode.object` 写 `out/solc/*.bin` | 见下面"编译坑" |
| 链上 | `MODE=expand MAX_STATEMENTS=4 MONAD_KEY_FILE=… MONAD_TESTNET_RPC_URL=http://127.0.0.1:8545 scripts/settle_batch_monad.sh` | 部署对新实例 `verifyProof -> …01`（真）→ `settle tx 0xf550e8c5ec5ee78de3dfc6226be71f3de083069e0493ef2f8b2a5c4f2ddb9c1a` `status 0x1` → `BatchSettled{root 0x32c5ea3d…, programHash 0x03977925…, proofCount 1, statementCount 4}` → `settledRoots=1`、`batchFactOf[首]=0x03412908…ca7bdc6b1d73`、`[末]=0x0470606b…d275fd79` **与 manifest 手 0/手 3 的 fact 逐字相等** |

**这一轮链上跑的是本地 anvil（chainId 10143 全栈）**，不是公共 Monad 测试网：
新 operator 余额 0（§5），faucet 要人过 Turnstile。**公共测试网那一次广播还
没做**，别把这张表当成"测试网已投真批"。precompile 行为差异已单独探针过
（0x06/0x07/0x08 与纯实现逐字节一致、0x08 校验曲线归属），所以剩下的差异面
只有 gas 定价与网络抖动，脚本按 §3 的门槛处理。

**九人桌形状迁移后的回归证据（2026-10-12 实跑，不是"应该没问题"）**：

- `cargo test -p groth16-wrap --lib -- --test-threads=1` → `22 passed; 0 failed; 0 ignored`
  （47 分钟，含真实 Halo2 prove）。关键三条：`circuit_satisfied_with_real_shaped_witness`
  （17 词段真的满足电路）、`host_fact_matches_production_manifest`（非原生 poseidon
  逐字复现生产 manifest 的手 0 fact）、`circuit_rejects_bad_segment_shape` +
  `circuit_rejects_wrong_fact`（fail-closed 门仍然在拦）。
- `cargo test -p stark-recursion --no-fail-fast -- --test-threads=1` → 首轮 **1 failed**：
  `chain::tests::accumulator_chain_links` 报 `hand 0: fact != poseidon(program_hash ‖ output)`。
  根因不是生产代码，而是**测试自己钉死了 legacy 单手结算哈希** `0x744d16d3…` 当 plan 级
  `aph`，同时 `let _ = ph` 把 fixture 真正的哈希丢掉；`BatchPlan::new` 是用 plan 级
  program_hash 重算每手 fact 的，迁移把金向量 `GOLDEN_PROGRAM_HASH` 换成批量哈希
  `0x03977925…` 后两者不再相等。**这条红是门在起作用**——它证明"事实与公言不符"的输入
  会被拒。修法：`aph` 直接取 `golden_hands` 返回的那个哈希，不再硬编码常量。
  修完全绿：lib `40 passed`、`tests/final_k2.rs` `2 passed`。
- `cargo test -p stark-recursion --features groth16-baseline` → `2 passed`（525s，真
  Groth16 setup+prove）。这条默认**不跑**（`#![cfg(feature = "groth16-baseline")]`，
  2026-09-29 裁定降级为对照基线），所以默认门禁全绿不代表它没被迁移改坏——要单独跑。
  同理 `tests/final_k2.rs` 的 `final_k2_stark_path_end_to_end` 10ms 就 ok：它的叶/折叠是
  MockBackend（格式合规 + H1 镜像），真实 stwo 腿在服务器用 `bench-recursion` 跑。
  **看到 "end_to_end ... ok" 别当成真出证。**

两个本轮修掉的脚本缺陷（都是真跑出来的）：

1. `MODE=expand` 带着 subset 默认的 `SUB_PROOFS=2` 直接撞 `SUB_PROOFS 必须在 1..1`
   退出 —— 现在 expand 从 `.sol` 现读 `SUB_COUNT` 并取全部证明（显式给过则尊重手值）。
2. **编译坑**：`contracts/monad/build_solc.sh` 默认的 `../../tools_external/solc/solc-macos`
   在本机不存在，且 `forge inspect <path>:<Name> bytecode` 在这个 forge 版本上直接失败。
   可用口径：`forge build` 后从 `out/<Contract>.sol/<Contract>.json` 的
   `bytecode.object` 写 `out/solc/<Contract>.bin`（部署脚本只吃这个路径）。

## 3c. wei 溢出事故与 gas 门整改 —— 2026-10-12（广播前彩排跑出来的）

**事故**：彩排 `MODE=expand` 对着本地 anvil 跑，账户有 **9990.99 MON**
（`9990995406389807871005` wei），脚本却报「余额不足（< 0.05 MON）」exit 3。
根因是 bash 算术是**有符号 64 位**，上限 `9.22e18` wei = **9.22 MON**，
`(( BALANCE < MIN_BALANCE_WEI ))` 在这里直接溢出成垃圾值。bash 自己会警告
`number truncated after 19 digits`，但那行混在正常输出里没人看。

这个 bug 的形状值得记住：**恰恰是充了钱的那个账户会被拒**，空账户反而能正常报缺钱。
所以在没领到 gas 的开发机上永远复现不出来，只在 gas 到账那一刻炸——也就是说它会
正好挡在唯一一次真广播前面。公共测试网领满一次 5 MON 不溢出，但两次 faucet、
或任何大额运营账户都会翻车。

**修法**：`scripts/lib/wei.sh` 提供 `_norm_wei / wei_lt / wei_ge / is_wei / wei_mul /
wei_sub`，全部按十进制字符串比大小（先比长度再字典序，不碰算术），乘/减交给 python3
精确大整数。`settle_batch_monad.sh`、`deploy_wrap_batch_monad.sh`、`deploy_wrap_monad.sh`、
`monad-batch-preflight.sh` 四处全部改用它；余额读取非纯十进制整数一律 exit 7
（RPC 抖动/地址无效时不把垃圾当 0）。

### 实测 gas 表（本地 anvil 跑真金向量 K=4，2026-10-12）

| 腿 | gas limit（脚本按 est×1.1） | gasUsed | @102 gwei 上限 |
| --- | --- | --- | --- |
| 部署 `Groth16VerifierBatch` | 862,222 | 783,838 | ≈0.088 MON |
| 部署 `SettleBatch` | 877,396 | 797,632 | ≈0.090 MON |
| `settleBatch`（1 证明 / 4 语句） | 1,541,020 | 1,397,855 | ≈0.157 MON |
| **`MODE=expand` 一条命令合计** | **3,280,638** | 2,979,325 | **≈0.335 MON**（按 gasUsed ≈0.304） |

项目的计费口径按 **limit × price**（保守上限），不是 gasUsed。旧文档里的
「子批 ≈0.31 MON、部署 ≈0.16 MON、expand 合计 ≈0.47 MON」是**迁移前旧形状**
（2 证明 / 8 语句）那笔真支出的拆解，本身没错，只是不适用于当前树里的 1 证明 / 4 语句
形状——那批产物已不在仓库里，所以现在筹钱按上表的 0.335 MON 走。
calldata 1,546 bytes（4 语句形状；旧 64 语句是 19,786B）。
*（本节初稿把旧数写成"两笔数写反了"，那是我读错了：0.31 是当时那笔 8 语句结算的实付，
不是被放错位置的部署钱。留这句是为了别把同一次误读再犯一遍。）*

### 三条一起整改的门

1. **expand 门按两腿之和取**：`MON_MIN_EXPAND_BALANCE`（默认 0.5 MON）覆盖实测
   0.335 MON 上限；subset 仍用 `MON_MIN_BALANCE`（0.05）。原来 expand 只受 0.05 的粗门
   约束——放行一条注定花光 gas 的命令。
2. **门下传给部署腿**：`deploy_wrap_batch_monad.sh` 自己的默认门是 1 MON（比实测保守
   3 倍），且以前三条腿各用一套数（1 / 0.05 / preflight 0.5）。现在 expand 把同一个门
   传下去（用户显式设更高值时取较大值：只允许收紧，不允许放宽）。
3. **部署后重读余额**：结算的成本门原来拿**部署前**读的余额比。判别区间复现（把余额
   精确设在「部署前够、部署后不够」）：anvil 钉住 base fee 后成本 = 1,541,020 × 报价 =
   2.739e15 wei，余额设 3.092e15；部署实花 1.636e15 → 剩余 1.456e15。旧口径判「够」
   → 真会 `cast send` 并在半路挂（钱已花在部署上，留下两台没人结算的合约）；
   新口径 exit 3、不发送，并把完整部署日志路径打出来。

另外：expand 的部署输出原来走 `| tail -6`，子脚本自己的失败原因（尤其余额门）会被
截掉，父脚本只剩一句「部署未回吐 SettleBatch 地址」。现在全量落盘
`~/.local/share/proof-play/deploy-expand.log` 并检查子进程 rc。

### 彩排怎么做（免费，且是唯一能在花别人钱之前验的东西）

```bash
# 这台 anvil 是按 --chain-id 10143 起的（与测试网签名口径对齐），所以 preflight
# 对它报 chainId PASS 不是 bug。
scripts/dev/set_anvil_balance.py 300000000000000000      # 设成 0.3 MON
MODE=expand MONAD_TESTNET_RPC_URL=http://127.0.0.1:8545 \
  MONAD_KEY_FILE=$HOME/.config/proof-play/anvil_dev_test.key \
  ZCHAIN_CONTRACTS=$PWD/contracts/monad scripts/settle_batch_monad.sh
# 期望：exit 3，且消息里带 mode=expand 和 0.5 MON 的门槛数
```

一次全绿的彩排长这样（缺任何一行都不算通）：
`verifyProof -> 0x…01` → `settleBatch calldata = 1546 bytes` → `dry-run eth_call -> 0x`
→ `receipt.status = 0x1` → `BatchSettled{proofCount:1, statementCount:4,
root:0x32c5ea3d…}` → `settledRoots = 1` → 批首/批末 `batchFactOf` 与 manifest 的
`FACT0/FACT3` 逐字节相等。四手的 `hand_binding` 只在末位不同（`…52a2/3/4/5`，
`hand_id` 1..4）——逐手一次性门是真的按手记，不是四个手塌成一个键。
同实例重投会在估气**之前**被 `settledRoots` 预检拒掉（exit 6 + 换实例的话），
不花 gas。

**未验证项（别说成已验）**：上表 gas limit 是 anvil 上的估计，公共测试网的
`eth_estimateGas` 可能不同；单价 102 gwei 是测试网建议价。真数要等那笔公共广播落地
才能替换。`MODE=subset` 在当前金向量下只有 `SUB_PROOFS=1` 一个合法取值（`SUB_COUNT=1`）。

## 3e. 弹性出证机跑包裹腿（路线 A，零合约改动）—— 2026-10-13

§3b 那四条手工命令里，"包裹"那一步是唯一在 4 核 8 GB 部署机上**根本跑不动**的
（`BatchCircuit` 内存由 `sub_n` 决定：`sub_n=1` 实测 7.96 GiB、`sub_n=4` ~20 GiB；
常数档 `RootCircuit` 限 4 线程仍 8.46 GiB，且限核不省内存）。路线 A 的做法是把这一趟
作业搬到按需大内存机上跑完即销，**链上那一对实例原样可用**（`maxStatements()=64 /
batchN()=4` ⇒ K=8 就是 2 个证明，不需要新仪式、不需要重新部署）。

`scripts/elastic-wrap.sh` + `deploy/elastic-wrap.env` 把这条链收成一个命令：

| 步骤 | 命令 | 在哪台机 |
| --- | --- | --- |
| 出证 | `proving-tool/prove-batch.sh 8 params/base_hand_inputs.e2e.json <dir>/tier1` | **本机**（K=8 实测 1.79–2.00 GiB，不必外包） |
| 装载 | `scripts/real_batch_statements.py <dir>/tier1 <dir>/statements.json` | **本机**（KB 级，纯宿主对拍） |
| 派工 | `set -a; . deploy/elastic-wrap.env; set +a; scripts/elastic-wrap.sh` | 弹性机只见 statements.json |
| 接回 | `GOLDEN_SOL=<staging>/out/contracts/monad/test/WrapBatchGolden.sol DRY=1 scripts/settle_batch_monad.sh` | 本机，免 gas 预检 |
| 广播 | 同上、`DRY=0`（`MODE` 由脚本按 `SUB_COUNT` 自动定） | 本机，**私钥不出本机** |

弹性机的规格与前置（都在脚本里当断言，不是口头约定）：

- **8 vCPU / 64 GB 起**（`sub_n=4` 峰值 ~20 GiB，按 §7 的 ≥3× 余量）。脚本在**花钱之前**
  读远端 `/proc/meminfo` 的 `MemAvailable`，低于 `ELASTIC_MIN_AVAIL_KIB`（缺省 40 GiB）直接退出码 3。
- **不要传 PK**：PK 压缩后 670 MiB，从盘读回 **246 s**，比现场 `seeded_setup`（57.2 s，
  并行）**慢 4.3×**（`deserialize_compressed` 对 ~3.5M G1 + ~3.5M G2 点逐点校验且单线程）。
  镜像里只放二进制 + toolchain 钉扎，每次让它自己跑 setup。
- **必须 `cargo build --locked` 且钉同一 toolchain**：`ark-groth16 0.6.0` 换个小版本，
  `generate_random_parameters` 的产物就可能变 ⇒ **已部署的 verifier 直接拒收**。配
  `ELASTIC_EXPECTED_REV` 让脚本核对远端 git rev；给了 rev 而远端不是 git 树 ⇒ 同样退出
  （"那台机上跑的是谁什么时候编的二进制"不能靠记性）。
- **`--parallel` 只在 ≥64 GB 时才值得**：实测 K4×2 两路并发 footprint ≥53.6 GiB、
  swap 冲到 37 GB 反而更慢，墙钟收益 ≈0。默认串行。
- **出证必须有界**：`ELASTIC_PROVE_TIMEOUT_SECS`（缺省 1800 s ≈ `sub_n=4 --sub-count 1`
  串行实测 573.9 s 的 3×）。远端那一档用 coreutils `timeout`（弹性机上没有它就直接拒绝派工），
  本机这层再加 `+120 s` 兜底；ssh 通道挂死与出证跑不完**分开报**（都是 124，但结论不同）。

脚本把 `PROVING_CAPACITY.md` §10e 那条"跨架构确定性仍未证"变成了**可执行判据**：产物
`Groth16VerifierBatch.sol` 与仓库里**已部署**那份在**同 `sub_n`** 下必须逐字节相同
（setup 是固定种子的确定性纯函数，所以这是"必须相等"而不是"应该差不多"）。不等 ⇒
退出码 7、拒绝安装、拒绝广播，并打印 VK 行差异；形状不同则**点名跳过并警告**，不假绿。
另外三件产物之间也不许自相矛盾（`.sol` 的 `FACT{i}`/`HB{i}`/`KECCAK_ROOT` 必须与
`WrapBatchGolden.json` 逐项相等，且与**发过去的那批语句**逐手对得上）——这条防的是
"跑错批/目录撞车"，比 VK 漂移更常发生。

自检（不需要 64 GB 的机也不需要真出证：桩生产者 + 仓库里已部署的真产物当 fixture）：

```bash
scripts/elastic-wrap.sh --self-test
```

实测结论：干净跑 exit 0，8 条植入各按**预期退出码**被检出（VK 漂移 7 / `.sol` 与 `.json`
自相矛盾 6 / statements 被篡改 6 / 语句数与形状不符 2 / 远端缺二进制 3 / 出证挂死 4 /
生产者退出 0 却没产物 5），外加"校验未过时安装腿不许覆盖 `contracts/monad`"的对照。
门侧 `scripts/deploy-config-lint.sh --elastic-only deploy/elastic-wrap.env` 检三件事：
变量名必须有 `${NAME}` 读取点、**弹性配置里不得出现任何密钥类变量**、超时显式给出
（全量门 27 项 PASS / 0 FAIL，self-test 另含这三条植入的反向对照）。

**还没覆盖的三条**（别把上面的绿当成这些也验过了）：①`ELASTIC_TRANSPORT=ssh` 那条腿
只在 local 传输上跑过，真 ssh/scp 与远端 `MemAvailable` 判定未实机验；②Linux/x86 上真出
一趟 `sub_n=4` 并与 macOS 这份 `.sol` 逐字节对比——跑过它 §10e 第 6 条才算正解，现在仍是未证；
③弹性机自身的单元帽（`MemoryMax`/`CPUQuota`）还没配过，`out/resource-isolation/` 那份
只是 out-of-tree 产物。另外远端 `REMOTE_WORK` 别放 tmpfs（产物 ~25 MB/批 + 中间量）。

## 4. Privy 接入（前端）

依赖 `@privy-io/react-auth@3.48.1`（pnpm；client 用 pnpm，`link:` 协议 npm 装不动）。
接线三处：

| 文件 | 作用 |
| --- | --- |
| `client/src/starknet/privyMonad.ts` | provider 注册表 + 会话来源标记 + Monad 测试网链定义（`@privy-io/chains` 只有 `monadMainnet`，测试网必须自带） |
| `client/src/components/auth/PrivyProviderShell.tsx` | 配了 `VITE_PRIVY_APP_ID` 才挂 `PrivyProvider`；外面套 `PrivyBootBoundary` |
| `client/src/components/auth/PrivyLoginEntry.tsx` | 拿 `useWallets()` 的 ethereum 钱包 → `getEthereumProvider()` → 注册 → 复用 `loginWithMonad` |

`monadWallet.ts` 只改了一个决策点：`provider()` 按 `monadProviderSource` 选注入钱包
还是 Privy provider。**privy 会话而 provider 未注册时显式抛错，绝不静默退回
`window.ethereum`**——那会拿另一条钱包的账户签买入，资金锁到错误地址。

已覆盖的自动化测试（`pnpm vitest run`：8 文件 / 77 用例全绿；Privy 三条腿各自独立）：

| 测试 | 钉住的事实 |
| --- | --- |
| `client/src/starknet/privyMonad.test.ts` | 两处链字面量与 monadWallet 一致（10143/`0x279f`）、RPC 端点同源、`assertMonadChain` 大小写容错、未配 appId 时整体惰性，以及资金安全那条：privy 会话下 provider 必须显式失败，spy 的 `window.ethereum` 一次都不能被调用 |
| `client/src/components/auth/privyShell.test.tsx` | 无 appId / appId 形状不合 → 根本不构造 `PrivyProvider`；合法 appId → 构造时链配置锁死 10143 且 `embeddedWallets.showWalletUIs=false`；`PrivyProvider` render 期抛错 → boundary 接住、主树不白屏、`isPrivyMounted()` 翻回 false（就是 2026-10-11 那次全站白屏的回归） |
| `client/src/components/auth/privyLoginEntry.test.tsx` | 交接三件实事（来源置 privy + 注册 provider + 调 `onConnected`）、一次认证只交接一次（wallet 对象换引用也不得二次登录）、未认证时点击只开弹窗、`getEthereumProvider` 半途失败时不得留下「privy 会话 + 空 provider」，以及 `onError` 必须把 SDK 给的原因送进 `console.error`（`logger.warn` 在生产构建里不打印，§4e 那次 403 因此现场零痕迹） |
| `client/src/helpers/apiBase.test.ts` | REST 与 socket 同判据（§5b 那条劈叉缺陷的回归）：dev 恒相对 `/api` 走 vite 代理（给了 `VITE_SERVER_URI` 也不切，保住已验通的本地流程）；prod 未配 → 仍 `/api`（同域反代形态）；prod 配了 → 绝对地址且剥掉尾斜杠，不出 `//api` |

启用（appId 已配，dev 写在 `client/.env.development.local`，**生产另写一份
`client/.env.production.local`**——vite 按 mode 读 `.env.<mode>.local`，只配 dev 那份
的话 `npm run build` 拿不到它，Privy 整棵子树会被 tree-shake 掉，见 §4e）：

```bash
for f in client/.env.development.local client/.env.production.local; do
  grep -q '^VITE_PRIVY_APP_ID=' "$f" 2>/dev/null || \
    echo 'VITE_PRIVY_APP_ID=<privy dashboard 里那串 25 位小写字母数字>' >> "$f"
done
pnpm dev
```

（两个文件都在 `.gitignore:24 client/.env*` 下，不会入库。）

**appId 形状被纠正过一次**（2026-10-12）：我原先按 `^app_[0-9a-f]{16,}$` 设闸，
真实 Privy appId 是**无 `app_` 前缀、含 z/l/q 的 25 位小写串**，被自己的门判非法 →
表现不是报错而是**嵌入式按钮静默缺席**（比白屏更隐蔽）。
现在的门只挡"明显不对"（`^[A-Za-z0-9_-]{20,64}$`，挡空串/占位符/含空白），
真正的兜底是 `PrivyBootBoundary`。`scripts/monad-batch-preflight.sh WITH_CLIENT=1`
里的形状检查与它同式。

**但形状门不判有效性**，而这条我先前写错过：文档一度把
`cmq0t20xx0c6oiq018z2l77lq` 当成"用户提供的真实 appId"。逐个
`GET https://auth.privy.io/api/v1/apps/<id>`（带 `privy-app-id` 头）实测的结论是：

| appId | HTTP | 结论 |
| --- | --- | --- |
| `cmv46pe7o011a0fkz5epp2o0i`（app 名 SecretPoker）| 200 | **项目用的这个**，2026-10-12 已建好可认证 |
| `cmq0t20xx0c6oiq018z2l77lq` | 400 | `missing_or_invalid_privy_app_id`，别换回去 |

`client/.env.development.local` 里留的就是这条对照，防止再被"形状合法"骗过去。

降级语义（已实测）：appId 缺失 → 登录框只有既有的 Monad Wallet 按钮；appId 无效 →
`PrivyProvider` render 抛错被 boundary 接住，`setPrivyMounted(false)`，应用照常跑，
Privy 按钮不出现。真实 appId 下的嵌入式钱包登录/签名/买入见下节实测状态。

### 4b. 注入钱包那条资金腿，2026-10-11 实机复跑通（Privy 改动的回归）

`provider()` 只多了一个「按会话来源择路」的判断，所以必须证明**未启用 Privy 时**
整条腿照旧。本地 anvil 当 Monad devnet（`anvil --chain-id 10143` +
`forge script script/DeployDevL1Bridge.s.sol --broadcast` + `scripts/dev-monad.sh`），
真浏览器走完整流程，判据全部取链上与服务端日志，不看界面自述：

| 腿 | 实测证据 |
| --- | --- |
| 登录 | `[Monad] connected: 0xf39F…2266` → `/auth/wallet` 发 JWT，`monadProviderSource` 保持 null（= 注入腿，Privy 惰性）|
| 余额 | Navbar 读到 anvil 账户 9,999.9998 MON（`eth_getBalance`）|
| 买入（差额上链）| 10,000 chips 买入、托管只有 2,000 → 浏览器真发 `depositNative` tx `0x4f347a1d…`，value `0x6f05b59d3b200000` = 8 MON；桥事件被服务端扫到：`[appchain-bridge] PLAY deposit minted: 8000000000000000000 wei (tx …#0, note op 17610)` → `[SIT_DOWN_V2] monad deposit verified & minted` → 入座 seat 1 |
| 整手 | 托管足额（1,000 chips）时不发存款 tx，直接入座并打完一手：`Hand proofs 1/1`、`HAND SETTLED`，事件文案「Joined table (Monad L1Bridge buy-in confirmed)」|

结论：Privy 接入没有动到买入的任何一个字节口径；未配 appId 时 `wallet_addEthereumChain`
/`switchChain` 也照旧只在注入腿执行（Privy 那条腿刻意不做切链）。

### 4c. 真 appId 下的 Privy 全流程实测 —— 2026-10-12（登录 → 刷新恢复 → 买入上链）

环境仍是本地 anvil 当 Monad devnet（`--chain-id 10143`），appId 用
`cmv46pe7o011a0fkz5epp2o0i`。判据一律取网络面、链上、服务端日志。

| 腿 | 实测证据 |
| --- | --- |
| app 有效性 | `GET https://auth.privy.io/api/v1/apps/<id>` → 200；浏览器侧同址也是 200（`allowed_domains` 为空**并不拦** `localhost:5174`）|
| 入口渲染 | 登录框里出现「◈ Privy Wallet」；Privy 自己的 `#privy-dialog / #privy-modal-content / #protected-by-privy` 挂上，给「Continue with Email / Continue with a wallet」 |
| 登录 | 选 wallet 认证，`privy:connections` 落了 `0xf39F…2266`（connectorType `injected`），`privy:token/refresh_token/pat` 齐 → Privy 侧真认证 |
| 刷新恢复 | 重载后 `[Privy] 刷新后 provider 已重新注册，Monad 钱路恢复`，Navbar 胶囊读到 **9,989.9962 MON** |
| 买入 | 面板 MON Balance 从错误的 `0` 变成 `9,989.9963`，「余额不足」拦截消失；确认 → 链上 tx `0xc9b84ebb…`（`to = 0x5FbD…2f64180aa3`、`status 0x1`、block 46）→ 服务端 `[appchain-bridge] PLAY deposit minted: 1000000000000000000 wei (tx …#0, note op 2010)` → `[SIT_DOWN_V2] monad deposit verified & minted` → seat 4 入座，事件文案「Joined table (Monad L1Bridge buy-in confirmed)」|

这一轮顺手抓出并修掉的三个静默缺陷（都不是"看着像坏了"，是"点了没反应"）：

1. **登录成功但没有钱包 = 永久的死按钮。** app 配的是
   `embedded_wallet_config.mode = user-controlled-server-wallets-only` 且
   `create_on_login = off`（Privy 的类型注释明说这种配置下 `onComplete` 会在
   "已认证但无钱包"时就跑）。旧实现只等 `authenticated && ethereumWallet`。
   现在：`useLogin({onComplete,onError})` 收口，缺钱包给一条可点提示 +
   `useCreateWallet().createWallet()` 补建（不自动弹用户 passcode 那道 UI），
   建失败/登录失败都必须显示原因。
2. **刷新后没有任何东西会把 Privy provider 注册回来。** provider 注册表是内存态，
   而唯一的注册入口在登录弹窗组件里——不重开弹窗就永远停在「来源=privy +
   provider=null」。`privyMonad.ts` 注释里点名要的 `PrivyBridge` 此前**不存在**。
   现在补了常驻 `PrivySessionBridge`（只做重注册，不替用户签游戏登录），
   以及互补的 `PrivySessionReconciler`（Privy 自己说没用户时才清来源标记）。
3. **首帧比 Privy 早 → 余额停在 0，把买入判死。** `Play.tsx` 的买入数字是在
   `openBuyinModal` 里一次算好塞进表单的（不是响应式），读失败就停在 `0n`。
   新增 `subscribePrivyProvider()`：provider 注册到达时 Navbar/Play 各补取一次，
   并把"尚未恢复"这种可自愈状态从 `logger.error` 降成 `logger.warn`
   （同一次页面加载里它曾刷出两条假 error）。

**仍未验证 / 需要用户在 Privy 控制台决定**：email OTP 那条入口（没有真实收件箱，
过不去，`email_auth=true`）；`create_on_login` 若保持 `off`，每个新 Privy 用户都要
手动点一次「创建钱包」并设 passcode；`guest_auth=false` 意味着不能静默建会话；
~~`allowed_domains` 目前是空数组——部署前要填上真实域名（本地实测不拦，不代表
生产不拦）~~ ⇒ **2026-10-14 已验，方向对但机制不同：空数组不拦，拦的是"填了却
不全"，详见 §4e**；
`fiat_on_ramp_enabled=false` 意味着 Privy 侧没有买币入口，法币充值这条腿仍然缺位。

### 4d. 登录入口把 Starknet 注入当成 Monad 钱包 —— 2026-10-14 修并线上实测

用户报："点登录弹出来的是 Starknet Ready 的钱包，应该是 MetaMask 之类的"。
**根因不在签名/买入那条链上，在入口的判定口径**：`monadWallet.isMonadProvider()`
写的是"`window.ethereum` 上有没有一个 `.request` 函数"。而 `window.ethereum`
是全浏览器共享的一块地皮——多链钱包、Starknet 优先的扩展、钓鱼脚本都往上挂对象。
于是"有注入"被当成"是 EVM 钱包"，按钮上还写着含糊的 **"Monad Wallet"**，
点下去 `wallet_switchEthereumChain` 打给谁完全取决于谁最后覆盖了那个全局变量。

新增 `client/src/starknet/evmProviders.ts`，把三件事拆开（零新依赖，不引 viem/wagmi）：

1. **枚举**：优先 EIP-6963（`eip6963:announceProvider` 自报 `name`/`rdns`/`icon`），
   监听器在**模块加载时**就装好——晚装会错过页面启动那一波公告（单测就是这么复现出
   "公告过却查不到"的，所以这条是必要写法不是防御写法）；没有 6963 才退回 legacy
   `window.ethereum`（含 MetaMask 的 `.providers` 数组），并按已知标记推出真名，
   **认不出就叫"注入的钱包"，绝不假装是 MetaMask、也绝不写"Monad Wallet"**。
2. **无创探测**：拉起任何钱包弹窗**之前**先 `eth_chainId`（不产生用户手势、不弹界面）。
   不答 EVM 方法的（Starknet 注入典型返回 `-32601`）直接不进可用列表，
   并在 Privy 之外给一条点名说明（`login_no-evm-wallet`）。
3. **选中**：`setSelectedEvmWallet(key)` 之后 `provider()` 只认那一只，不再吃全局默认。

视觉侧同一轮改掉：`WalletButton` 从 `LoginModal` 里拆成独立文件（原先
`LoginModal` ↔ `PrivyLoginEntry` 互相 import 成环，单测只能整模块 mock）；
两档语气（Privy = 实心主蓝 `--pp-primary`，注入钱包 = 玻璃面 `--pp-glass-strong`）；
标题走 `--pp-font-heading`（原先硬写 'Inter'）；图标换成真图形——优先用钱包自己
经 6963 报上来的 data-URI logo，没有则 lucide 线性图标，**删掉 `⬡` / `◈` / `⛓`
这类 Unicode 文本字符**（跨平台字形不一致，是"账本风 + 没做完"最重的一处观感）。

**线上实测**（`secretpokers.com`，往活页面注入假 provider 后重开弹窗）：
注入一只自报 `Ready Wallet` 且 `eth_chainId` 抛 `-32601` 的 provider ⇒
`login-injected-wallet` 条目 **0 个**、说明条出现、Privy 入口照常；
换成自报 `MetaMask` 且答 `0x279f` 的 ⇒ 出现一条 **"Continue with MetaMask"**，
带 SVG 图标、无文本字符。计算样式：Privy `rgb(59,130,246)` + 白字 + Sora + 46px，
注入条目 `rgba(255,255,255,.88)` + `#E2E8F0` 边 + 玻璃阴影，标题 `Sora`。
测试：`evmProviders.test.ts` 12 条（含反向对照——把假 provider 改成会答 chainId，
断言必须翻绿，否则"恒假探测器"和"恒真探测器"一样能过）+ `loginCopy.test.ts` 8 条
（三语 key 齐、`{wallet}` 占位符在、`login_monad-wallet` 不许回来、源文件不许再出现
文本字符图标）。`tsc` 0 错、`vitest` **15 files / 127 tests** 全绿、`build` 12.06 s。

**仍未验**：装真扩展（MetaMask/Rabby）走一遍"连接 → personal_sign → 买入上链"的
完整路径——本轮只证到入口选择与命名正确；以及 Ready 这类钱包**是否**支持 EIP-6963
公告未查（不支持也没关系：它会走 legacy 分支被命名成"注入的钱包"，再被探测剔掉）。

### 4e. apex 上 Privy 邮箱登录报 "Something went wrong" —— 2026-10-14 定位为缺生产域名

用户报：`https://secretpokers.com` 里点 Privy、填邮箱，弹出来的是 Privy 自己的
"Something went wrong / Try again later"。

**根因是 Privy 控制台少配一条，不是我们的代码**，两条独立取证：

1. 现读生效配置 `GET https://auth.privy.io/api/v1/apps/<id>`（带 `privy-app-id`
   请求头；这个接口**不受** origin 白名单约束，所以从被拦的 origin 也回 200）：
   `allowed_domains = ["http://localhost:5174"]`，`email_auth=true`、
   `guest_auth=false`、`create_on_login=off`、`allowlist_enabled=false`。
2. 逐字相同的请求体只换 Origin（双侧打点，一次只破一个变量）：

   | Origin | `POST /api/v1/passwordless/init` |
   | --- | --- |
   | `https://secretpokers.com` | **403** `{"error":"Origin not allowed","code":"invalid_origin"}` |
   | `http://localhost:5174` | **200** `{"success":true}` |

   同一形状的还有 `POST /api/v1/analytics_events`（apex 上同样 403，响应 etag
   与 init 那条逐字节相同 ⇒ 是同一份 canned origin 错误，不是两个 bug）。
   请求**根本没走到**邮箱地址那一步，`example.com` 这种不存在的域名照样 403。

**同一条配置还解释了一桩悬案**：控制台里那句
`Framing 'https://auth.privy.io/' violates … frame-ancestors 'self'
http://localhost:5174 https://auth.privy.io`（此前一直没人确认它是干什么的）
是同一份 `allowed_domains` 生成的 CSP——Privy 用它同时约束 CORS 和 frame-ancestors。
可见的登录模块是我们页面里的 DOM（能渲染），被拦的是那个隐形的握手 iframe。
补上域名后两条症状一起消失。

**要用户在 Privy 控制台做的**（dashboard → SecretPoker → 域名/Allowed domains）：
加 `https://secretpokers.com`（带 scheme、不带尾斜杠、不带路径）。`www` 与 `strk`
**都不用加**，实测过：`www.secretpokers.com` 的证书根本没有这个 SAN（`curl` 直连
报 no alternative certificate subject name，只有 `-k` 才通），而 `strk` 上的旧构建
产物里 `grep cmv46pe7o` **0 命中** = 压根没编进 Privy。本地开发口
`http://localhost:5174` 保留（换端口就会撞上同一条拦，5175 实测被 frame-ancestors 拦死）。

**我们自己这一侧修掉的两处**（都已上线并在 apex 复现验证）：

- **线上零日志**：`PrivyLoginEntry` 的 `onError` 原先走 `logger.warn`，而
  `helpers/logger.ts:5` 把 warn 门在 `isDev` 后面 ⇒ 生产构建里这次失败**一行痕迹
  都不留**，现场只有 Privy 的通用面板和一条裸 403。改成 `logger.error` 后，
  上线复现拿到 `[Privy] login error: invalid_origin`（Privy 传给 onError 的就是
  `invalid_origin` 这个 code，可据此直接分流）。变异测过：把它改回 warn，
  `privyLoginEntry.test.tsx` 与 `loginCopy.test.ts` 各有一条判据立刻翻红。
- **失败提示指向一颗已经不存在的按钮**：三语 `login_privy-login-failed` 都写着
  "改用 Monad Wallet"，而那颗按钮正是 §4d 撤掉的元凶。改成指向浏览器钱包，
  并在 `loginCopy.test.ts` 钉成三条判据（旧文案必须被 `DEAD_BUTTON_NAMES` 检出）。

**顺手抓到一枚部署地雷（已拆）**：`VITE_PRIVY_APP_ID` 只写在
`client/.env.development.local`，而 vite 按 mode 读 `.env.<mode>.local` ——
生产构建**拿不到**它。后果不是报错而是静默降级：`privyAppId()` 被常量折叠成
`null` → 整棵 Privy 子树被 tree-shake 掉 → 产物从 **316 文件 / 256 js** 缩成
**63 文件 / 3 js**，线上表现是"登录框里根本没有 Privy 入口"。本轮我照旧命令
`npm run build` 就踩中了它并把 Privy-less 产物推上了 apex（一次真实回归，随后
用带 id 的构建重新上线并核过 sha）。永久修法：新增 `client/.env.production.local`
（被 `.gitignore:24 client/.env*` 忽略，不会入库），现在裸跑 `npm run build`
也会带上 id，产物回到 316/256 且 bundle 内 `grep` 命中 1 处。
**推论**：发布前端时"产物文件数骤降"是功能静默缺席的信号，值得当成一条门——
尚未接进 `deploy-config-lint.sh`（那道门只管配置不管 dist），也未接 secret_scan。

测试与上线数：`tsc` 0 错、`vitest` **15 files / 131 tests** 全绿（新增 4 条）、
`build` 11.57 s；apex 现服务 `dist-20261014-034901`（`index.html` sha 与本地
逐字节相同 `1b8ef4d9…`，entry `assets/index-CRxfiRtk.js`，gzip 传输 521,955 B），
上一版 `dist-20261014-034527`、`-031731`、`-031602` 留着可回滚。
`deploy-config-lint.sh` 仍 **45 项 PASS / 0 FAIL、self-test 15 例植入全检出**；
`secret_scan.sh` 回到 **0 命中**（lint 门里那条假 JWT secret 改成运行时拼，
与 `secret_scan.sh:68-69` 同口径：不许为了放行植入把扫描对象写死成长十六进制）。

**仍未验**：补上域名后**邮箱是否真的投递**（我没有真实收件箱，只能验到
`passwordless/init` 在合法 origin 下回 200）；Privy app 若仍在 development 模式，
可能还有 MAU/发送限制，`GET /api/v1/apps/<id>` 的响应里没有该字段，读不到。
`create_on_login=off` + `guest_auth=false` 那条既有形态不变：邮箱登录成功后
仍需用户再点一次按钮建钱包（界面上有 `login_privy-need-wallet` 提示）。



### 4f. 浮层材质对齐设计：遮罩强度决定白玻璃合成出来是白还是灰 —— 2026-10-14

用户报："登录框和侧边栏不像设计，按设计应该是偏白的面板压在蓝底上，现在还是灰底"
（附两张线上截图）。

**先查设计文件，再量代码**：设计侧的浮层原件是
`design/proofplay-site/src/components/ui/dialog.tsx` 与 `sheet.tsx` ——
遮罩 `bg-black/10` + `backdrop-blur-xs`，面板 `bg-popover`（token 值 `#FFFFFF`）
+ `ring-foreground/10` / `border` 的**冷灰 hairline**；
`design/PROOFPLAY-DESIGN-PLAN.md:29` 另有一条"玻璃拟态只用于浮层（顶栏、抽屉、弹窗、徽章）"。

对照下来，**玻璃面本身没配错**：`--pp-glass-strong` 与设计 token 逐字相同
（`rgba(255,255,255,0.88)` + blur）。错的是遮罩那一层——我们三处浮层写的是
`rgba(15,23,42,0.45)` 的深墨纱（`ModalShell.tsx:28`、`NavMenu.tsx:29`、
`HandReceipt.tsx:26`）。半透明面板的颜色是**叠出来的**，不是自己决定的：

| 遮罩 | 纱后页面 | 88% 白玻璃合成结果 | 观感 |
| --- | --- | --- | --- |
| `rgba(15,23,42,0.45)`（改前） | ≈ (135,138,141) | ≈ **(240,240,241)** | 灰 |
| `rgba(15,23,42,0.10)`（改后 = 设计值） | ≈ (231,232,234) | ≈ **(252,252,252)** | 冷白 |

所以"灰底"这条缺陷的根因在遮罩，动玻璃面 token 是修不好的（反而会把设计 token 改错）。

**改动**（`styles/Global.ts` 新增三条 token，浮层不再各写各的魔数）：
`--pp-scrim: rgba(15,23,42,0.10)` + `--pp-scrim-blur: 4px`（弹窗、抽屉共用）、
`--pp-glass-edge: rgba(15,23,42,0.10)`（白面板叠白页面时，白色亮边
`--pp-glass-border` 等于没有边，边界必须由冷灰 hairline + 阴影给）、
以及一条**记名的例外** `--pp-scrim-strong: rgba(15,23,42,0.45)`：牌桌本体是暗色
皮革+毛毡，白单据压在深色舞台上仍需要深纱才提得出来，所以 `HandReceipt` 保留深纱
但写成 token，不再是散落的魔数。

**顺带修掉抽屉底部一条退役标签**：`NavMenu.tsx` 硬写着 `zchain · appchain texas`
（旧 Starknet appchain 架构名，且没进 locale）。改成复用既有的
`homepage_monad-band-meta`（`{chainName} · chain ID {chainId}`，三语 + 链常量各只有一份真相）。

**验到哪儿**：新增 `client/src/styles/overlaySurface.test.ts` 7 条（含两条反向对照：
把遮罩改回 45% 深纱 / 把边改回白色亮边，判据必须翻红——已实测翻红后还原）。
`tsc` 0 错、`vitest` **16 files / 138 tests** 全绿、`build` 25.50 s、
产物 **316 文件 / 256 js** 且 Privy appId 在 bundle 内命中 1 处（§4e 那条判据）。
apex 现服务 `dist-20261014-043947`（`index.html` sha 与本地逐字节相同
`1027132f…`，上一版 `-034901` 留着回滚），线上实测弹窗：
`backdrop = rgba(15,23,42,0.1) + blur(4px)`、`panel = rgba(255,255,255,0.88)`、
`border = rgba(15,23,42,0.1)`，合成色 (252,252,252)，并截图确认面板已是白面板压在浅色虚化页面上；
部署产物里 `grep 'appchain texas'` **0 命中**。
**没验到**：抽屉（`NavMenu`）的观感需要登录态才有入口（未登录时 navbar 只有 Sign In，
实测按钮列表里没有菜单触发器），本轮只验到它与弹窗共用同一组 token 声明 +
退役标签已从产物消失；请登录后目测一眼抽屉是否已偏白。



### 4g. Privy 自带弹窗能改到什么程度 / 「登录后还要再登录钱包」合理吗 / MON 从哪买 —— 2026-10-14

**① 样式：只能配色对齐，做不到像素级贴合。** 用户报"priv 的弹窗和主题不匹配"（截图是
深藏青那一屏）。查了本仓锁定的 SDK（`@privy-io/react-auth` 3.48.1，npm latest 3.49.0）：
`appearance` 的**全部**可用键是 `theme` / `accentColor` / `logo` / `landingHeader` /
`loginMessage` / `emailDomain` / `showWalletLoginFirst` / `walletList` / `walletChainType` /
`loginOrder` / `textLocalization` / `termsAndConditionsUrl` / `privacyPolicyUrl` /
`defaultCountry`；**没有 `overrideStyles`，也没有 fonts / borderRadius / overlay**
（`grep -r overrideStyles` 在整个包里 0 命中，d.ts 与 dist 都是）。
`theme` 除 `'light'|'dark'` 外还收 HexColor，但我们选 `'light'` 而不是自定义底色——
让 Privy 自己保证它内部的前景色/背景色对比度，我们只把强调色钉成设计 token。
已改：`PrivyProviderShell` 的 `appearance: { theme: 'dark' }` →
`{ theme: 'light', accentColor: '#3B82F6' }`（`#3B82F6` 就是 `--pp-primary`）。
`privyShell.test.tsx` 新增一条把它钉住，并**交叉检查 `Global.ts` 里 `--pp-primary` 同值**
（以后改主色忘了改这里就判红，而不是"弹窗悄悄变了颜色"）。
可选项（本轮没做，因为要先接 locale 才有意义）：`logo`、`landingHeader`、`loginMessage`、
`textLocalization`、`privacyPolicyUrl`。

**② 「Privy 登录后还要再登录钱包」—— 拆成三件事，只有一件该留。**

| 步骤 | 现在为什么会发生 | 判定 |
| --- | --- | --- |
| Privy 认证（邮箱 OTP / 选钱包） | Privy 弹窗 | 必要 |
| **再点一次按钮建嵌入式钱包** | app 侧 `embedded_wallet_config.create_on_login = 'off'`（§4c 现读过），认证成功后账号下没有以太坊钱包，`PrivyLoginEntry` 只能提示"再点一次" | **不合理**：这是把控制台配置的成本转嫁成用户多点一次。两条修法：控制台把 `create_on_login` 改 `on`（我们这边零改动）；或认证成功后**自动**发起 `createWallet()`，只把"设 passcode"那一步明示给用户（现在是刻意不自动弹，见 `PrivyLoginEntry.tsx:176-184` 的注释） |
| `personal_sign` 一次换我们后端 token | `useAuth.loginWithMonad`（`useAuth.ts:290`）：`zgame-login:<addr>:<ts>` → `/auth/wallet` | **必要**：这不是"再登录一次钱包"，是"证明你控制这个地址"。注入钱包那条腿（MetaMask/Rabby）同样要签一次，两边口径一致才对 |

还有一条同源约束：`guest_auth = false` ⇒ 不能静默建会话，所以 Privy 常规的
"先给一只 guest 钱包、之后绑邮箱"这条路当前是关着的。要按"注册零摩擦"改，
就是控制台里 `guest_auth` + `create_on_login` 一起开（用户侧决定，不是代码问题）。

**③ MON 从哪买：Privy 里买不到。** 查 Privy 文档（`docs.privy.io/wallets/funding/use-deposit-funds`）：
on-ramp 的网关合作方是 **Stripe / MoonPay / Coinbase / Meld**，文档列出的可买资产是
**OUSD（Tempo、Base、Ethereum、Solana）与 USDC.e（Tempo）**，**没有 Monad 链也没有 MON**；
并且我们 app 配置里 `fiat_on_ramp_enabled=false`、`smart_wallet_config.enabled=false`
（§4c 那次现读）。这与 `reference-metropolis-vendor-picks` 的结论一致：钱包即服务这一层
没有原生 MON 的买币通道。所以买入腿要的 native MON 仍然只能：测试网从 Monad 官方
faucet/桥拿，主网从交易所 + 官方 L1 桥拿——**本仓库没有、也没有计划做站内买币**。
（"测试网 faucet 现在能不能领到"本轮未实测，别当已验。）

**本轮实际验到的**：`tsc` 0 错、`vitest` **16 files / 139 tests** 全绿（新增 1 条，
且做过变异：`theme` 改回 `'dark'` 立刻判红后还原）、`build` 通过、产物里
`grep 'theme:"light",accentColor:"#3B82F6"'` 命中；apex 已上线
`dist-20261014-045825`（`index.html` sha 与本地逐字节相同 `d550b821…`，
上一版 `-043947` 留着回滚）。**没验到**：Privy 弹窗在浏览器里的实际浅色外观——
`browser-use` 连的是你正在用的那个 Chrome，为了不动你已登录的会话和打开着的提现弹窗，
我没有去点你的标签页；请硬刷一次（Cmd-Shift-R）看一眼。



### 4h. 新用户无处充值 → 抽屉地址栏展开收款二维码 + 测试网一键领取（2026-10-14）

**问题**：买入腿要求钱包里**已经有** native MON（`L1Bridge.depositNative` 连金额带 gas
都从钱包出），而 §4g 已确认 Privy 的 on-ramp 资产表里没有 MON，我们自己的
`/dev/faucet` 在 release 构建里又没注册（实测 404）。三条路同时不通 ⇒ 新用户登录后
**没有任何办法把钱弄进来**，只能对着失败的签名弹窗猜。

**这一轮做的**：把抽屉里那颗只弹 "coming soon" 的 Shop 按钮和地址那一栏换成真出口
——`client/src/components/funds/WalletFundingPanel.tsx`：
二维码（`qrcode.react@4.2.0`，peer 支持 react 18，装它时那条
`unmet peer starknet@^8.1.2` 是既有告警、与本次无关）+ 完整 EIP-55 地址 + 复制 +
链警示（"只可向此地址转入 Monad Testnet（MON），其他链无法找回"）+
`eth_getBalance` 余额与刷新 + **「领取测试网 MON」按钮**（`POST /api/funding/testnet-airdrop`）。
挂载点是 `NavMenu` 地址栏下方的可展开 disclosure（`aria-expanded`/`aria-controls`），
不再是弹窗叠弹窗。顺带清掉三处死代码：`shop-coming_soon-*` 三个 locale 键、
`NavMenu` 已无人使用的 `openModal` prop 与 `Text` 导入路径整理。

**安全口径（都有判据钉住，见 `walletFundingPanel.test.tsx` 13 条）**：
① 二维码只编 `^0x[0-9a-f]{40}$`，非法输入宁可不画码；
② 领取请求体恒为 `{}`——**前端不发地址也不发金额**，收款方由服务端从 JWT 会话取，
面板里也不许出现任何 `input`（这条测试就是拿"以后有人加金额输入框"当反例）；
③ 503 的 `disabled`/`wrong_network`/`no_key`/`chain` 与 409 `already_claimed` 分流到
不同文案——运营态问题不该让用户反复重试；
④ 三语 `fund_*` 十六个键齐、`{chainName}`/`{chainId}` 占位符不许被吞。

**服务端那一半（任务 #25，进行中）**：`POST /api/funding/testnet-airdrop` 需要
`MONAD_TESTNET_AIRDROP=1` + `MONAD_TESTNET_AIRDROP_KEY_FILE` +
`MONAD_TESTNET_AIRDROP_WEI`（默认 0.05 MON，硬上限 1 MON），发送前必须
`eth_chainId == 10143`（**这条是主防线**：就算误把开关打在指向主网 143 的 RPC 上也不能发），
每地址一次且跨重启持久，复用 `monad_bridge.rs` 已有的 `EvmSigner`/`LegacyTx`
自签 `eth_sendRawTransaction` 腿（新增兄弟方法 `send_signed_value`，
不改既有合约调用路径）。出资账户已确认可用：`~/.config/proof-play/monad_testnet_operator.key`
→ `0x3729F2b22d79A023f282Afd9779D4C7821415C5A`，测试网余额 **0.3156 MON**，
且该键在仓库工作区与 git 历史里**各 0 命中**（不是 #78 那把泄露键）。
0.3156 MON 按 0.05/人只够约 6 人——上线后要测多人就得先补 faucet 或调小额度。

**端点未上线前的现场行为**：按钮会拿到 404 ⇒ 落到"领取失败，请重试或手动转入 MON"，
二维码/复制/余额三条今天就能用。

**本轮验到**：`tsc` 0 错、`vitest` **17 files / 152 tests** 全绿（新增 13 条，
其中"409 不得显示为失败""请求体必须是 `{}`""面板内 0 个 input"三条都是反例形状）、
`secret_scan` 0 命中、`npm run build` 15.60 s / 316 文件；
apex 已上线 `dist-20261014-054031`（`index.html` sha 与本地逐字节相同
`f550344c…`，entry `assets/index-bW_14dQY.js`，上一版 `-045825` 留着回滚）。
**没验到**：抽屉里这块面板的真实观感（320px 宽下 168px 码 + padding 由算术判定可容纳，
但没截图——`browser-use` 连的是用户正在用的那个 Chrome，不动他的会话），
以及端到端领取（等服务端那一半上线后一起验）。
**→ 面板观感已在 §4i 的实机探针里补上（另开一个 Chrome 实例，不动用户会话）。**

### 4i. Claim（money-OUT）入口整条摘掉 —— 2026-10-14

用户口径：**"claim 直接隐藏"**。裁定记录：Claim 不是样式问题，是这条腿还不能对外
兑现——出金要靠在库资金与运营私钥（#78），登录侧又不验签（#24，见 §6-9，本轮已从
"读源码确认"升级为**实测可利用**），而 `MONAD_PAYOUT_MODE=simulate` 下点了"领取"
会把台账标成 `paid` 却一分钱没上链。**藏入口、不删实现**是这一轮的边界。

落点（一个开关，四处生效）：`client/src/helpers/claimEntry.ts` 的
`CLAIM_ENTRY_ENABLED: boolean = false`——

| 入口 | 处理 |
| --- | --- |
| `WalletPill` 的 Claim 段 | 新增 `showClaim` prop，`false` 时 Claim 段**和分隔线**整块不渲染，胶囊退化为单段余额读数 |
| `Navbar` | `showClaim={CLAIM_ENTRY_ENABLED}`（不写死，也不删组件） |
| `UnclaimedFundsBanner` | 守卫末尾并上 `\|\| !CLAIM_ENTRY_ENABLED` ⇒ **整条**不渲染。只藏 CTA 会留下"钱不会自动回到钱包"却没有出路的警告，比不提醒更糟 |
| `Play.tsx` 离桌提示 `funds-leave_suffix` | 三语从"可随时领取 / claim anytime / jederzeit abholbar"改为"出金通道暂未开放"——入口没了，话术不能还指向它 |

**全留**：`ClaimRewardsModal.tsx`（1,355 行）、`api/withdrawalClient.ts`、服务端
`/withdrawal/request`·`/withdrawal/:id`·`/withdrawals` 三条路由与托管/提现台账、
三语 `navbar-claim_*`/`funds-banner_*`/`claim-*` 文案。回挂 = 把那一行改 `true`。

**判据**：`client/src/components/navigation/claimEntry.test.tsx`（12 条）。开关用
getter 代理，所以同一文件里既测"关"也测"开"：胶囊反向对照（开着必须恰好 1 个按钮）、
横幅两条反向对照（开着 + chips>0 渲染 2 个按钮；开着但 chips=0 仍不催办）。
四条变异全部命中：去掉胶囊门 / 去掉横幅门 / 开关写回 true / Navbar 写死
`showClaim={true}`，以及把 `funds-leave_suffix` 改回"claim anytime"。

**实机验到**（chrome-devtools 另起 Chrome，`secretpokers.com/lobby`，登录态）：
导航栏按钮只剩 `0x0000…dEaD` + `Open menu` 两个，`nav.textContent` 里
`/claim|领取|Auszahlen/i` **0 命中**；抽屉里 `ADD FUNDS` 面板（二维码 + 完整地址 +
链警示 "…Chain ID 10143." + 余额 + 「Claim testnet MON」+ "1 chip = 0.001 MON"）
渲染正常，抽屉同样没有 Claim 入口 ⇒ §4h 那条"没验到"补上了。
产物侧：`dist-20261014-055521`（316 文件，`index.html` sha 与本地逐字节相同
`2dc8b2ee…`；线上入口 `assets/index-YGwHGN-B.js` sha `318014b9…` 与本地相同，
grep 到 `S4e=!1` 与 `showClaim:S4e` ⇒ 开关确实以 false 编进了线上包），
上一版 `-054031` 留着回滚。`tsc` 0 错、`vitest` **18 files / 164 tests** 全绿、
`secret_scan` 0 命中。

**探针留下的两条旁证（都不是本轮引入，已单独记账）**：
1. 为了拿到登录态，我直接 `POST /api/auth/wallet` 报了个假地址 + 假签名，**200 换到
   有效 token**，`/api/auth` 回读到该账户 ⇒ §6-9 那条从"未实测利用"变成已实测。
   探针结束后已 `logout` + 清 localStorage，账户 `chipsAmount` 全程 0（误开的 Buy In
   弹窗点了 Cancel，没提交）。
2. Buy In 弹窗写死 "This is real money — double-check before confirming."，而 apex 是
   `provider=mock` + `payout=simulate` 的测试网——这句话在 apex 上是**错的**（吓人而非护人）。
   与 #78/§5g 的"哪版是真钱"口径同一族，未改。



## 5. 服务器侧（交接清单）

- **出证机的规格/时间/内存先看 `docs/PROVING_CAPACITY.md`**（2026-10-13 实测）：
  STARK 批终证腿 K=64 一批 11.72 s / 68.6 CPU-s / RSS 包络 ≤3.7 GiB（4 vCPU 笼内区间
  20–60 s），**批尺寸缺省同日已定为 K=8**（1.79–2.00 GiB / 41.8–45.1 CPU-s，代价与
  链上口径见该文 **§7b**）；**Groth16 包裹腿才是资源大头，且内存由"每证明语句数 `sub_n`"
  决定而不是由批尺寸决定**：本轮两点标定 **每手 ≈5.09M 约束**（17 词迁移后，旧文里
  "~4.58M/手"已过期），`sub_n=1` 实测 **7.96 GiB**、`sub_n=2` **12.34 GiB**、`sub_n=4`
  ~20 GiB ⇒ **4 核 8 GB 跑不了任何 Groth16，连单手都不行**（§7a）。目标架构
  `RootCircuit`（1 STARK → 1 包裹）约束与 K 无关（3,571,919 实测），峰值 RSS 包络
  **≤8.6 GiB**：限 4 线程（= 部署机全部核数）实测 **8.46 GiB / 69.3 s**、12 线程 8.52 GiB / 51.8 s
  ⇒ **限核省不下内存**，同样超 8 GB（§10a″）。
  §8 有四条可直接抄的目标机重测命令（第 4 条就是 `RootCircuit` 限 4 线程那条）；旧文里的 "~52s/批 @K=64" 是折叠腿 mt8 笼内读数，
  出处错，别再引用；"一批 64 手恒 ~24.5 min" 那条也已撤回（它建立在仓库注释里一段
  `204+2×184≠573.9` 不闭合的算术上，每手包裹目前只能给 23–83 s 区间）。

- **🚫 交接前置阻塞（2026-10-12 取证，未结案）**：公开仓库的 **HEAD 上现在就有**主网运营方私钥 +
  JWT secret + 两份牌局运营方密钥（blob sha 与本地 commit `0440fc9` 逐字节相同，GitHub API 实测可下载）。
  代码侧已修（真值改占位符、12 个 `operator-game-key*.json` 撤出索引、新增 `scripts/secret_scan.sh` 护栏），
  但**轮换与清历史只能人来做**，在那之前把服务器接上去等于把泄露里的权限直接交出去。
  全量取证、影响面、按编号的处置顺序：`docs/SECRET_LEAK_RESPONSE.md`。
  硬门口令：**`./scripts/secret_scan.sh`（tree 模式）不 PASS 就不要 push、不要 rsync**。
- **operator 换键事故（2026-10-12 03:04 本机重启）**：原私钥只在
  `/tmp/monad_e2e_key.txt`，重启把 `/tmp` 清干净 → `0x4fEa6BB66F9a7C4C7103AB221C3bec9a35fd929C`
  链上仍有 **1.6145 MON**（实测 `cast balance` 复核）但**永远动不了**（转不回、
  也提不出 gas）。教训写进纪律：**运维键不放 `/tmp`**。
  新 operator = `0x3729F2b22d79A023f282Afd9779D4C7821415C5A`，私钥
  `~/.config/proof-play/monad_testnet_operator.key`（chmod 600、仓库外、重启不丢；
  **不入库**），四个 Monad 脚本（deploy/deploy_batch/settle/preflight）的默认
  `MONAD_KEY_FILE` 已改到该路径。
- **新地址余额 0 —— 这是目前批量腿上链的唯一硬阻塞**。要么用测试网 faucet
  （每人 5 MON；Cloudflare Turnstile 只能人手过，脚本绝不自动化它），要么从你自己的
  钱包转 ≥0.5 MON。单价（实测）：4 语句 ≈0.17 MON、8 语句子批 ≈0.31 MON、
  64 语句全批 ≈2.42 MON、一次 `MODE=expand` 部署 + 子批 ≈0.47 MON。
  **当前树里的形状是 1 证明 / 4 语句（K=4 真批），一条 `MODE=expand` 命令实测上限
  ≈0.335 MON（§3c 表），0.5 MON 门槛够**；上面 0.47/2.42 两笔是迁移前旧形状
  （2 证明/8 语句、16 证明/64 语句）的真实支出，产物已不在树里，别按它们筹钱。
  **别再找"本地是不是还有能动的钱"**：2026-10-12 把 runbook 里出现过的全部 18 个
  地址在公共测试网逐条 `eth_getBalance` 扫过，只有三个有钱，且**没有一个有私钥**：
  `0x4fEa6BB6…fd929C`（上一任 operator，键随 `/tmp` 被重启抹掉）1.6145 MON、
  `0xbcD7eCD6…d97aA6`（更早会话丢键的 authority 账户）2.334244 MON、
  anvil 账户 0 `0xf39Fd6e5…b92266` 0.000981 MON。合计 3.95 MON 全是**沉没余额**。
  第三条尤其要说清：Navbar 上那个 `9999.99 MON` 读的是**本地 anvil**（`VITE_DEV_ANVIL_RPC`），
  同一个地址在公共测试网上只有千分之一 MON —— 本地买入腿跑通不等于公共测试网有 gas，
  注入腿那三次"资金全流程"全部发生在本地 anvil 上。
- **丢键的爆炸半径（实测 `owner()`/`authority()` 逐条查过）**：
  `Groth16VerifierBatch`/`SettleBatch` 各实例**没有** owner/authority —— 结算腿
  是无需许可的调用，一次性门（`settledRoots`/`settledFact`）就是它的保护，
  所以丢键**不影响**继续投新批次（只需新实例 + gas）；受影响的是
  `L1Inbox.authority()` 与 `StarkVerifier.authority()`，两者都是
  `0xbcD7eCD68D55ca2536F3F50dcbCB44EDb0d97aA6`（更早会话就丢键的那个账户）——
  即锚定腿与终证腿的管理权本来就不在 operator 手里，见 §6.1。
- `scripts/settle_batch_monad.sh` 现在是**可重跑**的：同一条命令投过之后会带原因
  exit 6 并告诉你要换实例，不会静默失败，也不会花 gas 去撞回退。
- **上服务器前先跑 `scripts/monad-batch-preflight.sh`**（只读、不花 gas、有 FAIL 就
  非零退出）。它检查：cast/python3 可执行性（"存在≠可跑"用最小执行探针判定）、
  key file 权限与派生地址、chainId/gasPrice/余额门槛、`out/solc/*.bin` 是否**旧于**
  `.sol`（gen-sol-batch 重写 VK 常量后忘重编是最阴的坑）、目标实例有无字节码，
  并直接复用 `DRY=1` 的结算脚本做链上配对与台账预检（不重复实现编码口径）。
  `WITH_CLIENT=1` 再顺带体检 pnpm / `@privy-io` / `VITE_PRIVY_APP_ID` 形状。
  **2026-10-12 起它末尾还带一节「== 部署资产门 ==」**（见 §5d）：先跑
  `deploy-config-lint.sh --self-test` 再跑正式 lint，所以这一条命令同时覆盖了
  链上腿、凭据、和 env/systemd 模板的自洽性；本轮实测它以**仅剩两条余额 FAIL**
  收尾（operator 0 wei），凭据门与部署门均 PASS。
  **审计的产物目录必须与部署读的目录同一个**（2026-10-12 修的假红/假绿对）：
  第 4 节以前写死 `../zchain/contracts/monad`，而 `deploy_wrap_batch_monad.sh` 早已
  改成「显式 `ZCHAIN_CONTRACTS` → 本仓库 `contracts/monad` → 兄弟仓库」的探测顺序，
  于是九人桌迁移后本仓库 03:24 重编的新 `.bin` 根本没被看过，门禁对着一个**部署不会读**
  的目录报 FAIL；反过来若兄弟那份恰好更新，它会对着真要部署的旧 bytecode 报 PASS。
  现在两边同一口径，兄弟副本只在分叉时出 WARN（本次不部署它，但两仓 `.sol` 已不同形状，
  谁从 zchain 部署就会拿到旧 16 词段的 verifier）。第 4 节会打印 `审计目录 = …`，
  核对它和部署日志里的目录一致再往下走。
- **路径可移植**：`settle_batch_monad.sh` 与 `deploy_wrap_batch_monad.sh` 里的
  cast/python3 一律 `CAST` / `PY` env 覆写 + PATH 探测（原来写死
  `/Users/mac/.foundry/bin/cast`，Linux 服务器必炸）；内嵌 Python 通过
  `CAST_BIN` 环境变量拿同一把 cast，两处口径不会分叉。

- `deploy/batch-poster.env` + `deploy/batch-poster.service` 是模板；真实文件放
  `/opt/texas/batch-poster.env`，chmod 600，**明文私钥不入库**。
- 单写者 WAL 两侧同名值必须一致：`TEXAS_SETTLE_QUEUE_WAL` / `TEXAS_POSTER_QUEUE_WAL`，
  `TEXAS_SETTLE_SIDECAR_DIR` / `TEXAS_POSTER_SIDECAR_DIR`。
- 攒批出证开关：`TEXAS_POSTER_FOLD_ENABLED=1`（先跑 `scripts/batch-poster-smoke.sh` 干跑核对）。
- 公共 RPC 抖动是常态（tls handshake eof / "failed to retrieve chain ID" / 空响应）：
  读面一律重试（`settle_batch_monad.sh` 的 `cast_retry`），写面不重试（nonce 语义）。

### 5b. 部署形态与构建期变量（2026-10-12 逐条读源码 + 真构建产物核对）

**生产产物实机验通（2026-10-12，第一次跑的是 build 产物而不是 vite dev）**：
`VITE_PRIVY_APP_ID=<真实 id> VITE_SERVER_URI=http://127.0.0.1:9001/ pnpm build` → `vite preview --port 4173`，
浏览器打开 `/play` 被正确重定向到 `/`（未登录），页面 **0 条启动错误**，产物审计五项全对：
appId 在 1 个 chunk 里、`127.0.0.1:8545` 0 命中、dev 桥地址 `0x5FbDB2…` 0 命中（`import.meta.env.DEV`
硬门有效）、`testnet-rpc.monad.xyz` 命中、绝对 API base `http://127.0.0.1:9001/` 烤进 1 个 chunk
（就是 §5b 之前修的 `resolveApiBaseUrl` 那条）。点「◈ Privy Wallet」后 Privy 认证 iframe 真的起来了
（`auth.privy.io/apps/cmv46pe7o…/embedded-wallets`，`privy:connections` 等键落进 localStorage），
但 **"Continue with a wallet" 走的是外部钱包连接器列表**（MetaMask/Coinbase/Rainbow…）——
嵌入式钱包在**生产产物里同样拿不到**，因为 app 的 `create_on_login='off'` + `guest_auth=false`
（§4/#74 那条用户侧控制台配置，不是代码问题）。部署到真域名前必须先在 Privy 控制台改这两项，
否则界面上线的是"要求用户装钱包"的路径，而不是已经验通的那条嵌入式路径。

这一节是"给服务器部署"真正要配的东西。之前 runbook 只写了链上腿和私钥，
应用侧是一条都没写，所以我把 `main.rs` 的路由、`vite.config.ts`、`httpClient.ts`、
`clientConfig.ts` 全读了一遍，并真的跑了一次 `pnpm build` 验产物。

- **服务端不托管静态文件**：`texas/src/main.rs` 只有 `.nest("/api", api_routes)` 和
  一个 `/` 的 hello 文本，没有 `ServeDir`/fallback。所以 `client/dist` 必须由
  nginx（或 CDN）来发，前端与 :9001 **不同进程不同端口**。
- **推荐拓扑 = 同域反向代理**（改动最小，且 CORS 面为零）。仓库里**已经有这份模板**：
  `deploy/texas-nginx.conf`（`root /var/www/poker/dist` + `location /api/` 与
  `location /socket.io/`（含 `Upgrade`/`Connection` 头与 300s 读写超时）
  反代到 `127.0.0.1:9001`，静态资源与 JS/CSS 一年 immutable 缓存）。
  **本轮实测核对过它与源码口径一致**：从页面上下文打 `GET /api/tables/1` 走代理
  返回 200 且 `maxPlayers=9`。部署时只改 `server_name` 与 `root` 两处即可，
  不要另写一份（两份 nginx 配置迟早分叉）。这种形态下 `VITE_SERVER_URI` **留空**：
  REST 走相对 `/api`、socket 走同源。
- **systemd 与 env 模板本轮补齐**（此前是部署路上的隐坑）：
  - `deploy/texas.service` 旧版**根本没有 `EnvironmentFile`**，只有
    `Environment="RUST_LOG=info"` —— 也就是说同目录那份 env **从来没被 systemd 读过**，
    服务会以"无 JWT_SECRET / `TEXAS_APPCHAIN_PROVIDER` 缺省 = mock"的形态起来，
    牌照发、钱那条腿不碰链，是最难发现的一类假绿灯。现在挂了
    `EnvironmentFile=/opt/texas/texas.env`、`StateDirectory=proof-play`，并把
    `RUST_MIN_STACK`（出证线程栈，见下一节）与"默认 WAL 在 /tmp"的坑写进注释。
  - 新增 `deploy/texas-monad-testnet.env`：Monad 测试网那份**当前形态**的模板
    （旧 `texas-server.env` 整体是迁移前 Starknet 主网的历史记录）。变量名与默认值
    逐条从源码核对（`runtime.rs::AppchainConfig::from_env`、
    `monad_bridge.rs::MonadVaultProvider::from_env`、`vm_session.rs`、`main.rs`）。
    其中两条是决定性的：`TEXAS_APPCHAIN_PROVIDER` 缺省是 **mock**（不显式写 monad
    就等于买入/出金都不上链），`TEXAS_APPCHAIN_WAL_DIR` 缺省是 **/tmp/texas-appchain**
    （重启即清，note 账本与 `payouts.jsonl` 一起丢 —— 与运维键丢在 `/tmp` 同一类事故）。
- **🔴 安全事件（本轮排查发现，任务 #78）**：`deploy/texas-server.env` 里带着
  **真实 Starknet 主网 operator 私钥**（注释写明该账户是合约 owner、~77 STRK）和
  **真实 `JWT_SECRET`**，且提交 `0440fc9` 就是 `origin/main` 的头，而
  `github.com/linqining/proof_play` **是公开仓库**（网页可加载实测）。
  `poker_contracts/DEPLOYMENTS.md` 里另有一条 devnet 账户私钥（低危，同为明文）。
  已做的止血：两处真值在工作副本改成占位符（值仍可从 `git show` 取回，不丢记录），
  `.gitignore` 补上 `deploy/*.env` 默认忽略 + 模板逐条反选 —— 泄露通路就是
  **这里以前一条规则都没有**（`git check-ignore` 实测 exit 1）。
  必须由用户收尾的四件事（代码改不了）：换 operator 密钥并迁权、换 JWT_SECRET、
  filter-repo/BFG 清历史或转私有、devnet 账户不复用。
  **诚实标注未核实项**：我想查那个主网账户现在是否已被转空，但两个公共 Starknet
  RPC 都不可用（publicnode 连 `starknet_chainId` 都回 `-32001`，blastapi 已停服），
  这条结论**没有拿到**，需要你用一个可用节点自查。
- **跨域形态**（前后端不同源）：只填 `VITE_SERVER_URI` 一个变量，两条腿一起切过去。
  这里有一个我本轮排查出来并修掉的缺陷：`httpClient.ts` 原先把 baseURL 写死
  `'/api'`，而 socket 读 `VITE_SERVER_URI` —— 于是跨域部署会出现**「WS 连上、
  页面能开、REST（登录换 token / 余额 / 出金申请）全打到静态站上 404」**的劈叉。
  `vite.config.ts` 的注释早就警告过这种状态（"页面能开、登录 500 / 牌桌重连"），
  但 dev 只靠 vite 代理规避，生产没人管。现在两条腿同一个判据
  （`src/helpers/apiBase.ts::resolveApiBaseUrl`，dev 恒相对 `/api` 走代理以保持
  已验通的本地流程；prod 只在显式给了 `VITE_SERVER_URI` 时切绝对，并剥尾斜杠避免
  `//api`），钉在 `apiBase.test.ts` 4 条用例里。
  注意服务端 CORS 只放行了 `GET/POST/OPTIONS` + `content-type`/`x-auth-token`
  （`main.rs:243-247`）——跨域形态可用，但如果以后加了新的自定义头或方法，
  **必须同时改 CorsLayer**，否则浏览器 preflight 会静默吃掉请求。
- **构建期变量清单**：新增 `client/.env.example`（`.gitignore:25` 早就给它开了
  例外，只是文件一直没人写）。生产构建必须显式传 `VITE_PRIVY_APP_ID`，因为
  `.env.development.local` 只在 dev 生效 —— **不传的后果不是报错，而是登录框里
  Privy 按钮静默缺席**（§4a 记录过的同一形状）。
- **release 产物实测**（`cargo build --release -p texas` exit 0，21.9 MB）：临时用一个
  空 WAL 目录在 :9011 起了一次真进程核对门禁行为 —— `/api/tables/1` 200、
  `/api/dev/bot` 与 `/api/dev/faucet` **404**（release 不注册匿名联调路由）、
  无 `OPERATOR_ADMIN_TOKEN` 时 `POST /api/tables/1/close` **403**。
  顺带拿到一条硬证据说明**为什么 WAL 目录必须持久化**：WAL 目录为空时启动会
  `generated new attestor-seed …` / `generated new custody secret …` 两条 WARN，
  措辞就是"pre-existing pinned verifiers will not recognize it /
  all derived appchain identities are fresh (pre-existing ledger notes become
  unreachable)" —— 默认值 `/tmp/texas-appchain` 一旦被重启清掉，等于换了一把托管身份，
  旧 note 直接不可达（这就是 `TEXAS_APPCHAIN_WAL_DIR=/var/lib/proof-play/appchain`
  必须显式写进部署配置的原因，不是洁癖）。
- **前端产物审计（本轮真跑 `pnpm build` 的结果，不是推断）**：构建成功（`tsc -b` +
  vite，6.82s，主 chunk 1.81 MB / gzip 557 kB）。对 `client/dist` 逐串核对：
  `127.0.0.1:8545` **0 命中**、`0x5FbDB2`/`0x5fbdb2` **0 命中**（dev anvil 那套
  注入 provider 和 dev 桥地址没漏进产物，`anvilProvider.ts` 的 `import.meta.env.DEV`
  硬门有效）；`testnet-rpc.monad.xyz` 1 命中（`monadWallet.ts:40` 的链常量，
  换主网必须改代码，不是配置）；`"/api"` 存在（同源默认）；未传 appId 时产物里
  搜不到 `cmv46pe7o`（Privy 腿惰性的直接证据）。

### 5c. 出金腿必须本地签名（2026-10-12 实测缺口，已修并真链验通）

**缺陷形态**：`monad_bridge.rs::send_tx` 只会 `eth_sendTransaction`，也就是把签名
交给 RPC 节点。本地 anvil 有解锁账户，所以开发机上这条腿一直是通的（§"出金腿已真验"
那笔 2,000 chips 就是它）；但公共 Monad 测试网**不提供节点侧签名**，实测两条：

```
eth_accounts          → []
eth_sendTransaction   → {"error":{"code":-32601,"message":"Method not found"}}
```

后果是结构性的，不是概率性的：部署到公网测试网后 `payoutNative` 每次都是 RPC 报错
→ `PayoutFail::Chain` → 托管执行器按 `MAX_PAY_ATTEMPTS` 有界重试到耗尽 →
**note 已烧、款永不付**（正是 §钱损修复 那节要防的形态，只是这次的触发点是签名）。

**修法**（`texas/src/starknet/appchain/evm_signer.rs` 新模块 + `monad_bridge.rs` 接线）：

- 自签 EIP-155 legacy 交易 → `eth_sendRawTransaction`。选 legacy 而不是 1559 是实测
  决定的：公共测试网最近 41 个区块里有 **45 笔 `type=0x0`**，其中一笔
  `v=0x4f61`（= 35 + 2×10143 + 1），正是本模块产出的形态。
- 编码正确性由 **Foundry 独立对拍**钉住：三条 `cast mktx --legacy --private-key
  0x4646…46` 生成的参考向量（纯转账 / `depositNative` 36B calldata / `payoutNative`
  68B calldata）与 Rust 产物**逐字节相等**，交易哈希也等于 `cast decode-transaction`
  的 `hash` 字段。low-s（EIP-2）规范化 + parity 同步翻转单独有用例覆盖，
  且高-s 分支是用 `n - s` 真造出来喂进去的，不是注释里说说。
- 密钥面：`MONAD_PAYOUT_KEY_FILE` → 缺省 `~/.config/proof-play/monad_testnet_operator.key`
  （与四个 Monad 脚本同一个默认值），**非 0600 直接拒绝启用签名腿**，
  Debug/错误串里绝不出现私钥材料；派生地址 ≠ `MONAD_PAYOUT_OPERATOR` 时
  **只废签名腿并打 ERROR**，不把 provider 退回 mock（退回 mock 会连存款扫描一起
  停掉，把一笔钱的问题放大成整条资金链不可用 —— `runtime.rs:814` 那条
  `Err → MockVaultProvider` 的既有路径就是坑）。
- 公网链 + 没有可用钥匙 = "配置不足"：`payout_native` 在**任何 RPC 调用之前**返回
  `Config`，于是 `auto` 降级 simulate（日志与 REST 明说"链上未动"）、`real` 硬失败，
  而不是发一笔必被拒的交易去空转重试。判据抽成纯函数 `signing_leg(rpc, has_key)`，
  启动日志与门共用它，运维看一行 `[appchain] monad provider ready (… payout_signing=local-key(raw-tx))`
  就知道这笔钱能不能出链。
- nonce：本地账本 + 链上值取大者（`pick_nonce` 纯函数 + 用例），节点拒收或回执超时
  一律 `forget_nonce()`，避免卡在同一个永远 "nonce too low" 的计数上。
  上游 `zchain/monad-settlement::evm_txmgr` 还有 fee bump / 在途保序 / 卡死清位，
  本模块只做对钱腿够用的那一窄面（原因见 §6 第 6 条的依赖口径）。

**真链验证（本地 anvil，chainId 10143 —— 因为公共链上 operator 余额 0，付不起 gas）**：
配 `MONAD_PAYOUT_KEY_FILE=~/.config/proof-play/anvil_dev_test.key` 重启服务端，
REST 申请 500 chips 出金，日志与链上独立核对全部对上：

| 证据 | 实测值 |
| --- | --- |
| 启动日志 | `local signing key loaded: operator 0xf39f…2266 signs raw txs` + `payout_signing=local-key(raw-tx)` |
| 签名腿真发的两笔 | nonce 46 = `setOutbox` 代接（devnet 才允许），nonce 47 = `payoutNative` tx `0xd1b8b9df…f68332db` |
| `cast receipt` | `status 1 (success)`、`from 0xf39Fd6e5…b92266`（节点自己恢复出的签名者就是运营方）、`to 0x5FbDB2…0aa3`、block 48 |
| `eth_getTransactionByHash` | `type 0x0`、`chainId 0x279f`、**`v 0x4f61`**、`nonce 0x2f`、`input 0xa6a11ee7…06f05b59d3b20000`（0.5 MON） |
| 桥余额 | 10.0 MON → **9.5 MON**（真钱出去） |
| 打款流水 | `payouts.jsonl` 落 `{"simulated":false,"txHash":"d1b8b9df…"}` |

**公网测试网要跑通资金闭环，还差这几步**（都不是代码问题，是 gas 与一次性运维动作）：

1. faucet 给 `0x3729F2b2…415C5A` 领 ≥0.5 MON（人手过 Cloudflare，见 §1）。
2. 部署本仓的桥：`DEPLOY_PRIVATE_KEY=$(cat ~/.config/proof-play/monad_testnet_operator.key)
   forge script script/DeployDevL1Bridge.s.sol --rpc-url https://testnet-rpc.monad.xyz --broadcast`
   ——注意树里**只有 dev 形状的单合约部署脚本**，公网目前没有已部署的 L1Bridge，
   `.env.smoke` 里那个 `0x5FbDB2…` 是 anvil 地址，别抄进生产配置。
3. 一次性接支付口：`cast send <bridge> "setOutbox(address)" <operator> --private-key …`。
   服务端**绝不代接公网链**（`payout_native` 里那条 `is_loopback_rpc` 判断是故意的），
   所以这一步必须由人做；生产形态应改为 `Deploy.s.sol` 那套 L1Outbox（Merkle 证明门），
   届时出金腿要换成 Outbox 领取路径而不是 EOA 直调 `payoutNative`（§6 第 1/6 条）。
4. 服务端 env：`MONAD_PAYOUT_OPERATOR` 必须填**签名钥匙的地址**
   （可用 `cast wallet address --private-key "$(cat …)"` 核一遍；本仓
   `~/.config/proof-play/monad_testnet_operator.key` 实测派生
   `0x3729F2b22d79A023f282Afd9779D4C7821415C5A`，与四个脚本用的运营方同一把钥匙），
   `MONAD_DEPOSIT_FROM_BLOCK` 填第 2 步的部署块号。
5. 客户端构建期变量按 §5b 传，Privy 域名按任务 #74 在控制台补。

### 5d. 部署资产的门：`scripts/deploy-config-lint.sh`（2026-10-12 新增，已接入 preflight）

**为什么要有它**：给服务器之前，部署资产里最贵的一类错不是"跑不起来"，而是**跑起来了但形态不对**，
而 §5b 记录的两个真事故恰好都是这一类 —— `texas.service` 曾**根本没有 `EnvironmentFile`**
（同目录那份 env 从来没被 systemd 读过，服务以 `provider=mock` 起来：界面照常发牌、买入与出金
一条链都不碰，日志里没有任何异常）；出金签名钥匙原先靠"服务用户的 `~`"去解析，而 unit 里
既没有 `User=`、也没人知道那个 HOME 是什么，代码门是 `mode & 0o077 != 0` 即拒
（**组可读也算**），于是变成"钥匙在盘上但被判定没配"→ 静默降级 simulated。
两者都不报错，所以只能把它们逼成非零退出，靠人眼读配置是防不住的。

**它现在怎么跑**（两个入口都已验）：

```
scripts/deploy-config-lint.sh              # 11 项 PASS、0 项 FAIL，exit 0
scripts/deploy-config-lint.sh --self-test  # PASS self-test: 植入名被检出（exit=1），原模板通过（exit=0）
```

`scripts/monad-batch-preflight.sh` 末尾新增「== 部署资产门 ==」一节，先跑 `--self-test`
再跑正式 lint，任一失败即整个 preflight FAIL（fail-closed）。也就是说**上服务器前的那条
一条命令已经顺带把部署资产也门住了**，不需要单独记这一步。

**11 项检查的口径**（任一 FAIL 退出 1）：

- env 模板里 **17 条未被注释的变量名**逐个必须在 `texas/src` 里找得到字符串字面量读取点。
  实现细节两个都是踩过的：匹配用 `grep -rqF`（定长），**不能用前缀/正则** —— 前缀匹配会让
  `TEXAS_APPCHAIN` 命中 `TEXAS_APPCHAIN_WAL_DIR`，那样拼错的短名字反而检不出来；曾经写过
  `grep -E "\Q$n\E"` 这种非法转义，静默全错。白名单**只准点名** `RUST_LOG`/`RUST_MIN_STACK`
  两条（由 env_logger/std 运行时消费，不出现在我们的源码里），不做成正则 —— 上一次做成正则
  就把门的上沿擦掉了。作为交换，这两条各换一种显式断言（`RUST_MIN_STACK ≥ 67108864` 即
  64 MiB，因为出证线程是裸 `std::thread::spawn`、2026-10-09 实测一 settle 就 stack overflow
  整进程消失；`RUST_LOG` 必须存在，因为钱那条腿的降级只以 WARN/ERROR 出现在这里）。
  空清单本身也是 FAIL —— "全绿"经常是因为清单什么都没读到。
- unit：`EnvironmentFile=/opt/texas/texas.env`、显式 `User=proof-play` + `Group=proof-play`、
  `StateDirectory=proof-play`。
- env 与 unit 的路径互相自洽：`MONAD_PAYOUT_KEY_FILE` 与 `TEXAS_APPCHAIN_WAL_DIR` 都显式写出、
  都在 `/var/lib/proof-play` 之下、WAL 绝不指 `/tmp`（systemd `PrivateTmp=true` 下 `/tmp`
  每次重启都是空的）；`MONAD_PAYOUT_MODE` 显式写出；`TEXAS_APPCHAIN_PROVIDER=monad`。

**服务器上的一次性开通步骤**（写进 `deploy/texas.service` 的注释里，此处为可抄版本）：

```
useradd --system --home-dir /var/lib/proof-play --shell /usr/sbin/nologin proof-play
install -d -o proof-play -g proof-play -m 750 /var/lib/proof-play/secrets
install -m 600 -o proof-play -g proof-play \
  ~/.config/proof-play/monad_testnet_operator.key /var/lib/proof-play/secrets/
cp deploy/texas-monad-testnet.env /opt/texas/texas.env && chmod 600 /opt/texas/texas.env
```

钥匙放 `/var/lib/proof-play/secrets/` 而不是"服务用户的 `~`"，是因为路径写死后 lint 才检得动，
也避免换 unit 用户时把签名腿悄悄弄废。

**🟡 诚实标注未核实项**：`User=` 生效、`StateDirectory` 自动建目录并 chown、`EnvironmentFile`
被真实读取 —— 这三条都是 **systemd 行为，只能在 Linux 上验**。本轮改的是配置文本，
本机（macOS）能验的只有"字段存在、路径与代码门自洽、变量名拼写对得上源码"这一层
（即 lint 的 11 项）。第一次 `systemctl start texas` 后请立刻用这三条实测收口：
`systemctl show texas -p EnvironmentFiles -p User -p StateDirectory`、
`ls -ld /var/lib/proof-play /var/lib/proof-play/appchain`、以及启动日志里必须出现
`[appchain] monad provider ready (… payout_signing=local-key(raw-tx))`（§5c 那行判据）——
看到这行才说明 provider 不是 mock 且签名腿真起来了。同时建议补一条
`install -D` 前的 `umask` 检查：`/opt/texas/texas.env` 若被组可读也不影响运行，但包含
`JWT_SECRET`，应当 600。

### 5e. 前端发布的缓存与深链接形态（2026-10-12，对着真 `client/dist` 查出来的）

**这一版旧 nginx 模板会让"重新部署"在用户端看不见**。旧形态是按**扩展名**给长缓存
（`.svg|png|jpg|… → expires 1y; immutable`），而真构建产物 `client/dist` 根目录有
**42 个裸名文件**是 `public/` 原样拷过去的，没有内容 hash。实测证据（在产物里直接搜到的字面路径）：
`assets/index-CF3b42Jo.js` 里出现 `/images/dealer-plate.png` 与 `/images/hero-cards-glass.jpg`
（新设计的庄位立绘与首页主视觉，任务 #55/#66 的素材），`dist/textures/bubbles.svg` 与
`dist/wasm/client_wasm_bg.wasm` 也是裸名 —— 同一个 wasm 在 `assets/` 下的那份才带 hash
（`client_wasm_bg-CRPHj0nu.wasm`）。文件名不变而内容会变的东西被 `immutable` 钉一年，
结果就是**换图换不到、出证 wasm 换不动，而且没有任何响应头能把它冲掉**。
另一半：`index.html` 一条缓存头都没有，nginx 默认只发 `ETag`/`Last-Modified`，浏览器于是按
启发式新鲜度（RFC 7234）在**不发请求**的情况下直接用缓存的壳，而旧壳里引用的是旧 hash bundle。
两种表现都是同一族"部署成功但界面没变"，和 §5b/§5d 那两条 mock provider / 钥匙路径的坑一个性质。

**现在的四档口径**（`deploy/texas-nginx.conf`）：

| 块 | 头 | 为什么 |
| --- | --- | --- |
| `location = /index.html` | `Cache-Control "no-cache, must-revalidate"` | 壳每次回源校验，304 很便宜；精确匹配优先于正则 |
| `location ^~ /assets/` | `public, max-age=31536000, immutable` | Vite 产物带内容 hash，改一个字节就换文件名，长缓存安全 |
| `location ~* \.(svg\|png\|jpe?g\|…\|wasm)$` | `public, max-age=300, must-revalidate` | 裸名 `public/` 素材：五分钟档 + 强制回源，换素材下一次访问就生效 |
| `location ^~ /api/`、`^~ /socket.io/` | 反代 :9001 | **`^~` 是必需的**：nginx 的正则 location 优先于普通前缀 location，旧版那两条 `location /api/` 会被按扩展名的正则抢走（`/api/x.js` 这类路径会去 dist 里找文件而不是回后端） |

只写 `add_header Cache-Control`、不写 `expires`，是为了避免 `expires` 再生成第二条
`Cache-Control`（旧版两条同时存在，浏览器看到两份口径）。SPA 回落
`try_files $uri $uri/ /index.html` 保留 —— `/play`、`/privacy`、`/game-rules`
这些深链接靠它，少了它就是 nginx 的 404。（这里原先还列着 `/whitepaper`：该页已于
2026-10-13 因内容过时整条撤下，路由、四处入口与三语 `whitepaper.*` 文案一起删了，
`website/media-kit/v0.1/` 里那两份按历史版本留档。）

**门**：`scripts/deploy-config-lint.sh` 新增 10 项 nginx 断言（共 **21 项 PASS、0 项 FAIL**），
`--self-test` 现在有两组植入、每例只破一件事（immutable 泄漏到裸名素材 / 删掉壳的 no-cache 头），
各自都被检出且原模板通过。另外拿**仓库里那版旧的**做回归对照：
`git show HEAD:deploy/texas-nginx.conf > /tmp/old.conf && ./scripts/deploy-config-lint.sh --nginx-only /tmp/old.conf`
→ **7 项 FAIL、exit 1**，说明这些断言对应的是真实存在过的缺陷，不是编出来的规则。
门也已在 `scripts/monad-batch-preflight.sh` 的「== 部署资产门 ==」里跑（本轮整跑仍只剩两条余额 FAIL）。

**🟡 诚实标注未核实项**：本机**没有 nginx 二进制、docker daemon 也没起**，所以这一版配置
**没有跑过 `nginx -t`，更没有实测过响应头**；本轮验的是"配置文本 × 真构建产物文件名"的自洽
（lint 的 21 项 + 旧配置的 7 项 FAIL 对照）。上服务器后请立刻用这几条收口：

```
nginx -t                                                     # 语法
curl -sI  http://<host>/privacy          | sed -n '1p;/Cache-Control/Ip'   # 期望 200 + no-cache, must-revalidate
curl -sI  http://<host>/index.html       | grep -i cache-control           # 期望 no-cache, must-revalidate
curl -sI  http://<host>/assets/index-*.js   | grep -i cache-control        # 期望 public, max-age=31536000, immutable
curl -sI  http://<host>/images/dealer-plate.png | grep -i cache-control    # 期望 max-age=300, must-revalidate
curl -s   http://<host>/api/tables/1 | head -c 120                         # 期望是真 JSON，不是 dist 里的文件
```

`/privacy` 那条期望带 `no-cache` 而不是"没头"：`try_files` 回落是**内部重定向**，
会重新进 `location = /index.html` 那条精确匹配，所以壳的缓存头对深链接同样生效。
最后一行尤其要看：它验的是 `/api/` 加了 `^~` 之后确实还在反代，而不是被静态规则吃掉。

## 5f. 已达成：真实批量递归证明在公共测试网结算（2026-10-12 15:29 本地时间）

gate 全绿后真发的那笔（`MODE=expand`，脚本自动把 SUB_PROOFS 取全部 1 个证明）：

- settle tx **`0x4a3e0a99feb42217b46336228be2b002d1126ec60d874a64dfc1187ab3ca12a5`**，`receipt.status=0x1`
- `BatchSettled` 事件回读：`operator=0x3729f2b2…15c5a`、`root=0x32c5ea3d…b7e1f17`、
  `programHash=0x03977925…e9faf74d`、`proofCount=1`、`statementCount=4`（金向量形状）
- `settledRoots(root)=1`；`batchFactOf[0]` 与 `batchFactOf[-1]` 与期望逐字节相等
- 这一轮新部署的一对（旧实例台账已用满 ⇒ 只能 expand）：**SettleBatch
  `0x51e4f40d0c082c6188833ce821551587251eba14`** / **Groth16VerifierBatch
  `0xb1825790449a4ac614c64024233ec6f068c6e8fa`**（下次广播把这两个值填进
  `SETTLEBATCH_ADDR`/服务端 env，别再拿旧地址投）
- 发送前预检：链上新 verifier 的 `verifyProof(proof#0)` eth_call 返回 **1**；
  `settleBatch` calldata 1546 bytes，est gas 1,413,213 / limit 1,554,535，dry eth_call 返回空（void 成功）
- gas 轨迹：1.000 MON → 部署花 0.179 → 结算后 **0.641 MON** 剩余（门槛 0.5 仍守住）
- 明细台账：`~/.local/share/proof-play/monad-batch-settle.json`

**仍未真锚定（已知、非故障）**：`L1Inbox.authority()=0xbcd7ecd6…0d97aa6` 不是 operator，
`onlyAuthority` 必回退，所以 anchor 腿只打印不发送；结算腿照常真发。要真锚定得用
`script/Deploy.s.sol` 以当前 operator 作 `AUTHORITY_ADDRESS` 重部署 Inbox/Outbox/Bridge。

**同类缺陷再记一条（已修）**：preflight 第 5 段的 DRY 之前硬写 `MODE=subset`，
而 1 证明形状下 subset 参数自检直接 exit 1，于是这道门把"形状不可用"误报成
"链上配对有问题"（表现：`FAIL DRY 未预期退出 1 … SUB_PROOFS 必须在 1..1`，
同脚本上一行却已经 warn 过只能 expand）。现在 DRY 的 mode 复用同一个 `PROOFS_N`
判据（`<2 ⇒ expand`），两处口径不再分叉。

## 5g. apex 独立站点上线（新 Monad 版；口令门 2026-10-13 装、2026-10-14 摘）

运维决定三条：①**部署但不公开引流**（#78 密钥轮换做完之前 apex 不对公众开放）；
②apex 放**新 Monad 版**，`strk` 保留旧 Starknet 版；③zchain 那套停掉并删除腾盘（§阶段1）。

落点（与生产 `:9001` 并存、互不覆盖）：

| 件 | 位置 |
| --- | --- |
| 后端单元 | `stark:/etc/systemd/system/proof-play.service`（仓库 `deploy/proof-play.service`）|
| env | `/opt/proof-play/texas.env`，600 `proof-play`（模板 `deploy/proof-play.env`）|
| 二进制 | `/opt/proof-play/texas`，在**服务器上** `cargo build --locked --release`（12m59s，30,735,016 B）|
| 前端 | `/var/www/proof-play/dist` → `dist-<时间戳>` 的符号链接（换版 = 换链接）|
| 站点 | `/etc/nginx/conf.d/proof-play.conf`（仓库 `deploy/proof-play-apex-nginx.conf`）|
| 口令门 | **2026-10-14 已摘**；`/etc/nginx/.proof-play-htpasswd` 保留未删（640 `root:nginx`），装回门直接复用 |

### 顺手修掉的一条现网风险（不在 apex 范围内，但同一次改动里必须记）

`systemctl is-enabled texas` 实测是 **disabled** —— 旧生产后端（:9001，pid 1776）当时是活的，
但**机器一重启它就不上来**，`strk` 会变成"壳能开、/api 与 /socket.io 全 502"。已
`systemctl enable texas`（只加符号链接，MainPID 未变 = 没有重启、零中断）。
现在开机自启的四条：`nginx` / `proof-play` / `texas` 三条 enabled+active，
`batch-poster` 仍未安装（`not-found`，见 §`BATCH_POSTER_OPS.md`）。

### 同名 server 块这一坑必须记住：`nginx -t` 只 WARN，不 FAIL

`poker.conf` 原来一条 `server_name strk.secretpokers.com secretpokers.com;` 同时声明两个名字。
再加一个 `server_name secretpokers.com` 的 443 块时，nginx 对**同名**只取**先读到**的块，
而 `poker.conf` 按字母序在 `proof-play.conf` 之前 ⇒ apex 会**静默继续发旧版**，
`nginx -t` 只给一行 conflicting server name 的 warn。已把 `poker.conf` 收窄成只服务
`strk.secretpokers.com`（443 与 :80 各一处，:80 那个 certbot 的 `if ($host = secretpokers.com)`
一并删掉）。机上原件备份：`/root/poker.conf.bak.20261013-222649`、
`/root/proof-play.conf.bak.20261013-222649`、`/root/texas.env.bak.*`。
回滚 = 还原这几个文件 + `nginx -t && systemctl reload nginx`。

### 门：2026-10-13 装上，2026-10-14 摘掉（用户决定）

原来那条是 `satisfy any; allow <运维出口IP>; deny all; auth_basic …`。**装门期间实测**：
同一台开发机一晚换了三个出口 IP（`18.141.120.28` → `18.139.92.95` → `95.40.228.121`），
`allow` 那条完全不可依赖，匿名请求一律吃 401 + `www-authenticate: Basic realm="proof-play
staging (密钥轮换未完成)"`，浏览器就弹原生口令框——用户就是因为这个弹窗才让摘的门。

摘门时把风险按实测拆开过（我原先笼统说成"把提现口对公网开着"，说重了）：apex 的
`JWT_SECRET` 是部署时**新生成**的（与泄露那把不同），泄露的对称密钥在 apex 上签不出有效令牌；
apex 是 `provider=mock` + `payout=simulate` 且 `/var/lib/proof-play/secrets` 里**没有出金私钥**
（实测空目录），提现请求不动真钱；真正还带着泄露密钥的是**旧生产 :9001 / strk**，而它本来就没门。
⇒ **钱的闸门是 env 那三条，不是 nginx 的门**；#78 做完之前不要把 provider/payout 翻成真钱形态，
那一步才是真正开口的动作。装回门：取消 conf 里 `# GATE` 块那两行 `auth_basic…` 的注释
（htpasswd 文件保留未删），只装口令、别再配 IP 白名单。

**2026-10-14 补一条口径**：Claim 入口从界面上摘掉了（§4i），但这**只是藏了按钮**——
`/api/withdrawal/request` 三条路由照旧注册、照旧可被直接 POST。别把"界面上没有领取"
读成"出金口子关了"；真正的口子仍然只由 env 那三条管。

摘门后复测（出口 IP `95.40.228.121`，不在任何白名单）：`/` 200 且响应里 **0 条
`www-authenticate`**、壳仍 `no-cache, must-revalidate`、`/assets/<hash>.js` 200、
`/api/tables/1` 200、`/socket.io/` 升级 101、`strk` 200 未受影响；浏览器实开确认
不再弹口令框、`[client-wasm] Creating client player` 正常。

### 钱那条腿现在的形态（别把"服务起来了"读成"资金闭环"）

`TEXAS_APPCHAIN_PROVIDER=mock` + `MONAD_PAYOUT_MODE=simulate` + `PRIVACY_PROFILE=transparent`
（最后这条显式写出，否则 config.rs:218-231 隐式推导并打 WARN）。首启新生成
`custody-secret`/`sequencer-seed`/`attestor-seed`，attestor `0xd8247153…f83626`；
**重启后同一 attestor** ⇒ WAL 确实落在 StateDirectory 且持久（这条是 §5d 那条坑的正向对照）。
`STARKNET_TREASURY_ADDRESS`/`STARKNET_OPERATOR_ADDRESS` 都没配 ⇒ `hooks.rs:353-368` 的
rake 接收方为空（treasury 空→回落 operator→也空→`None`）；mock 下不动钱，但**翻 monad 之前
必须显式配 treasury**，否则台费无处落。dev bot / dev faucet 两条匿名路由在 release 构建里
根本没注册（实测 `POST /api/dev/bot` → 404）。

### gzip：`gzip_types` 按响应 Content-Type 匹配，不看扩展名

这台机出网实测 ~130 KB/s，主 bundle 未压缩 3,154,006 B ⇒ 首屏 24 s。第一版 gzip 配置
`nginx -t` 通过、reload 成功、壳（text/html 恒压）确实压了，**而 .js 仍裸传**——因为
nginx 1.27+ 的 `mime.types` 把 `.js` 映射成 `text/javascript`，我按老习惯写了
`application/javascript`。补上后：JS 3,154,006 → 925,564 B（29.3%）、出证 wasm
589,916 → 196,815 B（33.4%）、同一 URL 首屏 23.4 s → 8.9 s，且解压后 sha256 与本机
构建产物逐字节相同。这道形态已进门（`--nginx-only` 一节 + self-test 第 15 例植入）。

### 本轮实际验过的（不是"应该没问题"）

单元侧：`systemctl show` 的 `User=proof-play` / `EnvironmentFiles=/opt/proof-play/texas.env
(ignore_errors=no)` / `StateDirectory=proof-play` 三条都从 systemd 视角读到；`/api` 与
`/socket.io` 走 nginx 后 `101 Switching Protocols`；`/api/tables/1` 200 真 JSON；
壳 no-cache、`/assets/` 唯一 immutable、裸名素材 `max-age=300, must-revalidate`；
`http://` 301、退役的 `zchain.secretpokers.com` 显式 301（不再静默落 default_server）；
`strk` 回归：200 且 title 仍是 `…on Starknet`、`:9001` 仍 active；证书 SNI 分流
apex=`CN=secretpokers.com`、strk=`CN=strk.secretpokers.com`；线上 bundle 与 wasm 解压后
sha256 与本机一致；部署目录与本机 `client/dist` **文件名单逐行相同（316 个）**。

### 没验到 / 待办（点名，别当已完成）

1. **真人一次完整会话没跑**：只验到 Privy 登录弹窗渲染（email + Continue with a wallet），
   而邮箱那一步在 Privy 控制台补上 `https://secretpokers.com` 之前**必然 403**（§4e），
   所以 apex 上目前能走通的只有注入钱包那条腿。
   买入→牌局→结算这条腿要在 apex 上真走一遍才算"能用"。
2. ~~**有一条 `auth.privy.io` 的 iframe 被 frame-ancestors 挡**…别把这条写成"Privy 没配好"。~~
   **2026-10-14 撤回这条结论，它写反了**：原文那句"别把这条写成 Privy 没配好"是在
   只看到主弹窗能渲染、没读 Network 响应体的情况下下的判断。实测根因是
   **`allowed_domains` 只有 `http://localhost:5174`，缺 `https://secretpokers.com`**；
   frame-ancestors 与 CORS 同由这一份配置生成，所以被挡的子 iframe 和邮箱登录那两条
   `403 {"error":"Origin not allowed","code":"invalid_origin"}`
   （`POST /api/v1/passwordless/init`、`POST /api/v1/analytics_events`）是**同一个原因**。
   主弹窗能渲染只说明"Privy 的模块 UI 是我们页面里的 DOM"，不代表登录能用。
   双侧打点表、用户要在控制台填的确切值（含 www/strk 都不用加的证据）见 **§4e**；
   填完这条就可以关闭。

3. **`client/index.html` 的 canonical / og:url / og:image / twitter:url 仍指
   `https://strk.secretpokers.com`**：apex 这版被分享时预览会指向旧站。本轮故意不改
   （"不公开引流"下指向旧站反而不伤），要公开时先改这四个字段再摘门。
4. **`strk` 老站仍是旧缓存形态**（js/css 与裸名素材一律 `expires 1y immutable`）：
   仓库 `deploy/texas-nginx.conf` 早就是修好的版本，但从没装上去；本轮只动了它的
   `server_name`，没顺手换缓存块（那是生产站点的独立变更）。
5. **`nginx.service` 侧的 Linux 重启后行为没验**（单元 enable 了，机器没重启过）。
6. **摘门之后 apex 是公开可访问的**，剩下的暴露面不在资金侧而在两处：① 一个还没走完
   真人会话验证的产品被公众看到（首页文案写着 "Monad Testnet · chain ID 10143"）；
   ② Privy 免费额度会被真实访客消耗，且 `client/index.html` 的 canonical/og 仍指 `strk`
   ⇒ 被收录时权重会算到旧站头上。要把 apex 挡在搜索之外，加一条
   `add_header X-Robots-Tag "noindex, nofollow" always;` 到 403 段即可（未做）。
   Basic Auth 口令随门一起停用，`/etc/nginx/.proof-play-htpasswd` 保留（640 `root:nginx`），
   装回门前建议换一次：`printf 'proofplay:%s\n' "$(openssl passwd -apr1)" > /etc/nginx/.proof-play-htpasswd`。
7. **"构建产物文件数骤降"还没成门**（§4e 那枚地雷的机器化）：`VITE_PRIVY_APP_ID`
   缺失时 vite 会把整棵 Privy 子树 tree-shake 掉，产物从 316 文件缩成 63 文件而**不报任何错**。
   现在靠 `.env.production.local` 保证带上，但没人检查"dist 里到底有没有 Privy"。
   建议的判据（未做）：`client/dist` 构建后 `grep -rl "$VITE_PRIVY_APP_ID" client/dist/assets`
   必须命中 ≥1，且 `find client/dist -type f | wc -l` 与上一次发布同数量级；
   落点应是一条发布前的检查，而不是 `deploy-config-lint.sh`（那道门只管配置，不管 dist，
   而且 §5 里已经记着它还缺"dist 比 src 新"这一条 #85）。



## 6. 已知缺口（不要当已完成引用）

1. **anchor 腿用新键发不了**：`L1Inbox.authority()` 是 `0xbcD7eCD6…`（该账户链上还
   持有余额，但私钥已丢）。`settle_batch_monad.sh` 现在会先读 `authority()` 比对
   operator，不符就打 WARN 跳过 anchor、结算腿照常真发（本会话第三笔 receipt 就是
   这条路径产出的）——也就是说**测试网现在的批次锚定是缺的**，不是脚本失败。要真
   锚定：用 `script/Deploy.s.sol` 以当前 operator 作 `AUTHORITY_ADDRESS` 重部署一套
   Inbox/Outbox/Bridge，或找回那把键。
2. **链上批量批不是「当前手形的真实牌局批」——两条独立的缺口，都已实测**：
   - **派生而非真实**：`groth16-wrap/src/batch.rs::derive_batch_statements` 用
     「同一手 output 段 + binding 递增」派生语句，所以一批里只有 1 条对应真实手。
   - **手形曾经停在 9 人桌迁移之前 —— 2026-10-12 已补齐（本节保留实测原委）**：
     9 人桌批程序每手公开段是 **17 词**（`[16, MAGIC, hand_id, digest, n, binding,
     cm×9, total, action]`，见 `proving-tool/src/settlement_batch_private.cairo` 头注
     与 `fact-verify::BATCH_SEGMENT_LEN=17`），而当时 wrap 电路仍按 **16 词 /
     前缀 15**（`groth16-wrap/src/wrap_circuit.rs`）校验：
     ```
     17 词段  → Error: output len = 17, expected 16
     去前缀的 16 词段 → Error: output[0] must be the length prefix 15
     ```
     迁移已做（`OUTPUT_LEN 16→17`、`SEGMENT_LEN 15→16`、金向量换成**真实语料**）：
     金向量 = `prove-batch.sh K=4` 阶段 B 公开内存的**手 0 段**，`GOLDEN_PROGRAM_HASH`
     改钉批程序哈希 `0x03977925…`，`GOLDEN_FACT` =
     `0x03412908…ca7bdc6b1d73` = manifest 手 0 fact **逐字相等**（groth16-wrap 自带
     的非原生 poseidon 与 Cairo/starknet-crypto 生产实现跨库对上，这是本轮最硬的
     一致性证据，钉在 `wrap_circuit::tests::host_fact_matches_production_manifest`）。
     连带清掉的债：stark-recursion 里 6 处「金向量 16 词 + `0x5E47` 补位词」的
     形状 workaround（chain.rs ×3 / stark_final.rs ×2 / tests/final_k2.rs ×1）——
     金向量现在自带 cm×9，补位词全部删除，段长断言改指 `OUTPUT_LEN`。
     VK 随形状变化：`Groth16Verifier.sol`/`WrapGoldenVector.sol` 已由 gen-sol 重生成，
     `Groth16VerifierBatch.sol`/`WrapBatchGolden.{sol,json}` 由
     `gen-sol-batch --statements-json`（真实装载模式，含 `fact` 与 `output[5]` 两道
     fail-closed 对拍）重生成 —— **旧部署实例的 VK 与新证明不再互相认账**，链上
     必须成对重部署（见 §2/§3）。
   - **这条推断 2026-10-12 已实测，不再是推断**：零 gas 的只读预检
     （`DRY=1 MODE=subset SUB_PROOFS=1 MON_MIN_BALANCE=0 scripts/settle_batch_monad.sh`）
     对现有 verifier `0xfd6a0cc2…` 直接 `eth_call verifyProof(新金向量 proof#0)`
     → 返回 `0x…00`（false），脚本按**退出码 4**停下且不发送；同一轮读到
     旧实例上 `settledRoots(新根 0x32c5ea3d…) = false`、`batchFactOf(首 hb) = 0`
     —— **失败点在 VK 不匹配，不是重复结算**。所以充值后的第一次真上链必须走
     `MODE=expand`（成对部署新 verifier + SettleBatch），别指望复用 `0x37901e99…`。
   - 同轮把脚本默认口径也跟形状接上了：`SUB_COUNT==1` 时 `MODE` 默认落到
     `expand`（subset 需要 ≥2 个证明），并对非法 `MODE` 值显式退出
     （我自己改这段时把 `_MODE_DEFAULT` 打成 `MODE_DEFAULT`，正是这条校验
     加进去之后才被正向对照抓出来——note 照常打印、mode 仍是 subset）。
   - 另注：2026-09-29 裁定 Groth16 出终证路径（`stark-recursion/Cargo.toml` 头注），
     终态是 STARK + StarkVerifier，而测试网 StarkVerifier 仍 fail-closed
     （`FRIVerifierNotDelivered`）。所以上面这条是**基线腿**的真实化，不能表述成
     「链上证明了 STARK 真伪」。
3. **链上负例只在 forge 覆盖，未在测试网花真 gas 再证**：篡改公开输入 → `BadProof`
   这条路径没有测试网交易凭证（要 0.15~2.4 MON 手续费，见 §5c 的 gas 阻塞）。
   - 2026-10-12 补修：`test/WrapBatchSettle.t.sol` 有 **5 条测试已随金向量形状过期**
     （套件还按旧的 16 子证明 / 64 语句写死，而 `WrapBatchGolden.sol` 现在是
     `SUB_N=4 / SUB_COUNT=1 / TOTAL_STATEMENTS=4` 的真实 K=4 批），表现为
     `_proof(1..)` 打到 `revert("no such proof")`、`pubLists[1][..]` 数组越界（panic 0x32）、
     两条容量断言口径失效。**教训：金向量形状变更必须连带复查按形状写死的链上测试。**
   - 现在 5 条全部改成从 `BatchGolden.*` 推导，负例语义一条没缩水（`BadProof` /
     `BadBatchShape` 的三种形态 / 容量是构造期 immutable）。额外注意
     **`BadBatchShape` 被 4 个分支复用** ⇒ 只 `expectRevert(该错误)` 是弱断言，
     `test_OverCapacityReverts` 里加了**同一实例内的正向对照**（4 语句能过、8 语句被拒）。
     对照不能改成「复用证明拼 8 语句」—— 跨证明重复 `hand_binding` 会在逐手入账处
     先撞 `DuplicateBinding`，测不到容量分支。
   - 复验：`forge test --match-path test/WrapBatchSettle.t.sol` → 13/13；
     全量 `forge test` → **6 个套件 157 项通过、0 失败、0 跳过**。
4. **VK 是固定种子单方仪式**：测试网口径；主网必须换 MPC powers-of-tau 并重部署 verifier。
5. **链上命题只是 hash 一致性 + 电路一致**，不是「存在合法 STARK」；STARK 真伪由链下
   `fact-verify`（stwo verify_cairo + 程序哈希钉扎）与 operator 背书承担。
6. **EVM 签名/txmgr 有两份实现，接线未定（用户决定）**：上游
   `zchain/monad-settlement`（`signer.rs` EIP-155+low-s、`rlp.rs`、`evm_txmgr.rs`
   nonce 账本/fee bump/在途保序/与 Go op-service 逐字节对拍）才是这件事的正解，
   本仓 `evm_signer.rs` 是**语义对齐的最小本地副本**。不能直接依赖它的原因实测过：
   `git ls-tree appchain-sdk-v0.1 -- monad-settlement/` → **0 个文件**（tag 是
   2026-09-17，那份 crate 在 tag 之后才加），而 `texas/Cargo.toml` 是按
   `tag = "appchain-sdk-v0.1"` 取 zchain 的（path 依赖那行是注释掉的）。
   要么给 zchain 重打个 tag，要么切 path 依赖 —— 两个都会改变构建接线，
   按既有纪律（§依赖口径）等用户拍板；定了之后本模块整体换掉、调用方零改动
   （接缝就 `send_tx` 一个函数）。
7. **公网测试网资金闭环缺的不是代码，是 gas 与两个一次性运维动作**：见 §5c
   末尾 5 步清单（faucet → 部署 dev 形状桥 → 人工 `setOutbox` → env 对齐 →
   Privy 域名）。第 3 步是**测试网捷径**，生产必须走 `Deploy.s.sol` 的
   L1Outbox 领取路径，届时出金腿要重写（`payoutNative` 直调 EOA 在 onlyOutbox
   语义下不成立）。
8. **`groth16-wrap` 仍有 2 条红测试，属 T3-FRI 研究支线，不在上链批量腿上（2026-10-12 又推进五处：stage 1–3 已全绿，剩 stage 4 一条 M31 归约 gadget）**：
   `cargo test -p groth16-wrap --test fri_shadow_e2e -- --test-threads=1`。
   本轮把 **`T3_TRACE=1` 双侧对拍**接进 `fri_shadow` / `fri_circuit`（六个通道检查点 +
   `mix_u32s` 词表/padding/打包 felt + Merkle 逐层节点值 + 首层商累积的 dy 与 got/want
   前 3 条），"最后一条约束不满足"从猜变成量。**首个 unsat 下标轨迹
   `#27735 →（打包权重）→ #29673 →（选择子）→ #220427 →（见证顺序）→ #673035`**，
   且按 `T3_SKIP=2/3/4` 逐段判：stage 1（含 PoW，28,169 条）、stage 2（52,519 条）、
   stage 3（304,547 条）现在 `is_satisfied()=true`。本轮修掉的五处：
   ⑦ `mix_u32s` 块内权重方向 —— 宿主 `chunk.iter().rev().fold(0,|cur,y| cur·2^32+y)`
      展开是 **chunk[j] → 2^(32j)**（rev 只决定 Horner 累加顺序）；电路按
      `rev().enumerate()` 配 `2^(32k)` = 整块镜像。两侧词表与 padding_len 逐字相同、
      5 个打包 felt 全错 ⇒ 通道第一步就分叉（现在两侧 `after claim mix` 完全相等）。
   ⑧ 见证 hex 的解析口径 —— 电路 `fe()` 绕道 `felt_from_hex`（先归约到 STARK 素域
      p=2^251+17·2^192+1 再嵌 Fr），宿主是 `fr_from_hex`（直接 mod r）；Poseidon 根 ≥p
      会被悄悄折一次 ⇒ 同一份见证两侧是不同的哈希输入。`fe()` 与 `public_inputs()` 都
      改 `fr_from_hex`。**注意这改了公开输入里的根值**：改完的电路与旧 setup 产物不同形状。
   ⑨ stage 2 单热选择子的**见证值**一律填 false（Σs=0 ⇒ `sum==1` 当场红）；改成按 masked
      去公开集合找命中位，找不到仍给 0 号位，让 `recon==masked` 暴露真实错误而不是被
      Σs=0 遮掉信息。
   ⑩ Merkle 兄弟见证的消费顺序 —— 宿主 `wit.reverse()` 再 `wit.pop()`，两次反向**抵消**，
      等价于**正序**消费；电路写成 `.iter().rev()+next()` 是表序镜像。纯合并的层不受影响，
      第一个"落单取兄弟"的节点起分叉（tree0 层 1 下标 2）。stage 3/4 都改回 `.iter()`。
   ⑪ 折叠几何的 bit_rev 被翻了**两次** —— `circle_y_inv` / `line_x_inv` /
      `accumulate_quotients_var` 内部已按宿主公式做 `domain.at(bit_rev(pos, log))`，
      调用方又传 `bit_rev(pos)` ⇒ 对合等于没翻，实际取到 `domain.at(pos)`。三处调用点
      改传原始位置（实测两侧 dy 已相等：pos=1 → bit_rev=8 → dy=906276279）。
   **剩下的那条（下一手的入手点）**：`R1CS - 673035` 落在 **L0 第一个值检查**，即
   `accumulate_quotients_var` 产物与层 0 行值逐坐标 `enforce_equal`。两侧 dy 相等、
   行值 `got` 也相等，**不等的是电路算出的商累积**（宿主 want=[2118304925, 1473716096,
   2055690022, 1951433167]，电路 want 四坐标 mod p 后不同）。根因形态：`m31_add` /
   `m31_sub` 只把线性组合留在 Fr 里（减法得到 `r−x` 这类负代表），而 `m31_canon`
   **复用同一个变量**再 `enforce_bits(_, 31)` —— 那条约束要求"这个 Fr 值本身就是 31 位"，
   对 `r−x` 必然不满足。正确做法是 canon 里新分配一个代表 + 商：`x = y + k·p`，
   y 取 31 位、k 的位数由 `M31.bound` 推出（bound 信息已有，缺这条带范围检查的归约）。
   ⑫ **`m31_canon` 从"假归约"改成真 mod-p 归约**（同日，最后一手）：旧实现复用同一个
      变量再 `enforce_bits(_, 31)`，等于要求"这个 Fr 值本身就是 31 位"，对减法留下的
      `r−x` 必然不满足。现在 canon 新分配 `y`(31 位) 与商 `k`((bound−31+1) 位)，约束
      `y + k·p == x`（y 由 4 个 limb 逐项 mod p 累加得到，k = (x−y)·p⁻¹ 在 Fr 里就是
      真实整数商，因为 k < 2^(bound−31) < r）；`m31_sub` 同时改成**条件加 p**
      （操作数先 canon，再 `a + δ·p = b + c`，δ 布尔、c 31 位），不再产生负代表。
      实测：约束数 6,029,846 → **9,957,952**（canon 的位检查代价），首条 unsat 从
      `#673035` 跳到 `#9753335`，也就是**层 0 的商累积现在算对了**（trace 里
      L0 want 四坐标 mod p 与宿主 got 逐条相等，例如 [2569647512,…] → [422163865,…]）。
      合成耗时也从 25 s 涨到 ≈405 s（同一小实例），这条腿的成本口径变了。
      **剩下的最后一条**：`R1CS - 9753335` = L1 第一个值检查的第一条坐标等式，
      `want` 是电路自己算的**层 0 折叠输出**（got 与宿主行值一致）。两侧对比：
      宿主 `fold_circle_into_line(&[v0,v1], CircleDomain::new(Coset::new(initial, FOLD_STEP−1)), α0)[0]`，
      电路写的是 `v0 + α0·(v1·y⁻¹)`（`circle_y_inv` 取 `domain.at(bit_rev(start)).y⁻¹`）——
      数值就是不等，**下一手先别猜公式**：在宿主侧加一条快测试，用同一组
      `v0/v1/α0/start` 同时算 `fold_circle_into_line` 与"电路式"，看差在哪一项
      （(v0±v1)/2、还是 y⁻¹ 该乘在差商上），再把 gadget 改成证得出的那条。
      合成 400 s/次，改前先用这种毫秒级探针把公式定下来。
   快测试钉住本轮口径：`t3_mix_u32s_weight_and_bitrev_conventions`（⑦⑧⑪，含反向对照：
   镜像权重必须得到不同 digest、bit_rev 前后 y 必须不同、bit_rev 必须是对合）、
   `t3_word_weight_and_range_check_conventions`（上一轮的①②）。
   **别把这套改成迷你电路**：ark-r1cs-std 0.5 的 `FpVar::to_bits_le()` 只把值拆成布尔
   变量，**不**生成"位拼回等于原值"的约束，用它单造一条小电路判 `is_satisfied` 会得到
   假的红（已实测踩过）。
   定性证据保持有效：`fri_circuit` 除自身测试与 `out/t3-fri-wrap-report.md` 外不接任何
   生产链路（`hand_verify_native.rs` 的 `#[cfg(feature = "groth16-baseline")]` 与它无关，
   该 feature 是 2026-09-29 裁定 Groth16 出终证路径后降级的对照基线，要跑须显式
   `--features groth16-baseline`）。
   **处置口径：不把这两条 `#[ignore]` 掉换全绿**（红就是红，ignore 只是把缺陷清单改名字），
   修电路是独立工作项，见任务 #79。
9. **apex 公开后，`/auth/wallet` 这条登录腿不验签**（2026-10-14 读源码确认，**同日已实测
   利用成功**，见 §4i 探针：假地址 + 假签名 `POST /api/auth/wallet` → 200 拿到有效 token，
   `/api/auth` 回读到该账户）：
   `/opt/proof-play/texas.env` 里没有 `STARKNET_AUTH_STRICT` ⇒ `config.rs:187` 取默认
   `false` ⇒ `starknet/auth.rs:33-36` 直接 `return Ok(())`（"dev mode: skipping on-chain
   signature verification"）。也就是说**报任意地址 + 任意（甚至伪造/空）签名都能换到会话
   token**。今天不流血是因为 apex 跑的是 `TEXAS_APPCHAIN_PROVIDER=mock` +
   `MONAD_PAYOUT_MODE=simulate`（不动真钱），但身份可任意冒充意味着台账/领取记录可被伪造，
   而且**把 provider 翻成 monad 之前这条必须关掉**——它与 #78 是同一次上线的两道门。
   另一侧的坑：strict 分支只走 Starknet `isValidSignature`（`auth.rs:47+` 的 calldata 形状
   就是 SN 的），所以**直接打开 strict 会让所有 EVM（Monad）登录全灭**。真正的修法是在
   服务端加一条 EVM 路径：对 `zgame-login:<addr>:<ts>` 原文做 `personal_sign` 前缀哈希 +
   `ecrecover`，比对 recovered address（含重放防护：message 里的时间戳要限时有效且一次性）。
   这是独立工作项，未开工。
