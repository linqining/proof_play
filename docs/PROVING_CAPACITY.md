# 批量出证容量评估（时间 / 内存 / CPU）—— 正式部署与代码口径的参考

**测量机**：Apple M3 Pro，12 核（6P+6E），36 GB（38,654,705,664 B），macOS 27.0.1。
**测量日**：2026-10-13（本轮新跑的数全部来自本机实跑；引用仓库既有实测/笼内读数处**逐处标出处**，
"实测 / 拟合 / 外推 / 旧钉扎"不混口径，外推项不得当实测引用）。
**为什么要这份文件**：链上那半边的成本已经量透了（`docs/BATCH_GAS_MODEL.md`，模型偏差 −1.07%），
出证这半边却只有一组**出处串了腿**的旧 pin（§1.2）。批形状（抬 K 还是 root-based）、
服务器选型、以及"批量到底值不值"这三个问题，缺的都是这份数据。

---

## 1. 五条结论

1. **STARK 批终证腿很便宜，而且 batching 在这条腿上真的省**：K=64 一批墙钟 **11.72 s**、
   **68.6 CPU-s**、峰值 RSS 单点 3.38 GiB（**容量按包络 ≤3.7 GiB 引用**，见 §3）；
   K=1 一批墙钟 **4.96 s**、**28.2 CPU-s**。摊到每手是 **28.2 → 1.07 CPU-s**（**26×**）。
   批到 K=64 的意义在出证侧成立。
   > **但那是 prove 段的墙钟，不是整趟脚本的**。2026-10-13 为空载复跑包裹腿而顺带跑的
   > 真 `prove-batch.sh 64`：**整趟 34.57 s 墙钟 / 69.21 CPU-s / 3.20 GiB**，其中
   > 阶段 A `prove` 15.68 s + 阶段 B `prove` 13.22 s（`total` 分别 16.74 / 14.23 s），
   > 剩下 ~5 s 是 compile/对拍/脚本自身。**CPU-s 两次数差 0.9%（68.59 vs 69.21）——
   > 能跨 run 引用的是 CPU，墙钟只描述那台机当时的忙闲**（§2 口径的再次印证）。
   > 运维含义：poster 的出证超时/重试预算要按**整趟脚本**给（K=64 实测 34.6 s、K=8 实测
   > 23.8 s，服务器 4 vCPU 再按 §3 的放大系数），按 6.56/11.72 s 配会误杀。
2. **仓库里挂在 `prove-batch.sh` 上的"~52s/批 @K=64"是一个跨腿、跨环境借来的数**——
   它出自**折叠腿**（`mt8` 最坏形状 T=8×8 人 ΣK=64）在**生产形态 cgroup 笼内**
   （4 vCPU / 7.3 G、`MemoryMax=4600M`、`MemorySwapMax=0`、`CPUQuota=300%`、Nice=5）的读数
   51.6 s（同笼 k64 单桌回归 38.8 s / prove 34.2 s，本机同形状只有 5.5 s），
   见 `out/fold-multitable-implementation-report.md` §6.1。**L1 批终证腿自己的 pin 是
   prove 4.5 s**（`stark-recursion/src/budget.rs:11`、`lib.rs:38`，2026-09-29 同机），
   与本轮实测的 **4.80 / 5.04 s** 两阶段逐一对得上 ⇒ **这条 pin 可复现**。
   两件事要分开记：①脚本头的引用错了出处（已就地改注）；②**服务器上真实耗时按核数与
   cgroup 上限放大**——本机 12 核 11.7 s，4 vCPU 笼内按核数模型约 **~20 s/批**、
   按折叠腿实测放大比约 **~60 s/批**，所以**上线前必须在目标机重跑**（§8），
   并把 52 s 当作"数量级合理但未溯源"的历史读数，不要当 SLA。
3. **两条腿要分清形状**（本节初版把过渡形状当成了架构本身，已纠正）：
   - **链上现在真在用的 `BatchCircuit`（K 份单手语句并列、不验 STARK）对 batching 无弹性**：
     每手 ≈5.09M 约束（本轮实测两点标定），所以一批 64 手不管切成 16×`sub_n=4` 还是
     1×`sub_n=64`，prove 墙钟都是 ~24.5 min。
   - **目标架构的 `RootCircuit` 是常数形状**（`root_circuit.rs:15-23`：1 次
     poseidon_hash_many(12 felts) = 7 次 Hades 置换 + 5 组位绑定，**约束不随 K/L 增长**），
     也就是"64 手 → 1 个 STARK 批终证 → 1 个 Groth16 包裹"这条路 ⇒ 包裹成本是
     **每批一次**而不是每手一次。**本轮已把它实现并实测（§10）**：约束 **3,571,919**
     （K 无关）、空载 setup **30.5–31.9 s** / prove **18.5–19.0 s**（**限 4 线程 = 部署机核数
     则是 45.0 s / 21.5 s，整趟 69.3 s**）、峰值 RSS
     **包络 ≤8.6 GiB**（同一形状样本横跨 3.96–8.52 GiB，且**限核压不下来**：4 线程 8.46 GiB，见
     **§10a′/§10a″**）、`settleRoot` calldata **452 B 固定**、链上 **≈1,250,000 gas/批**（§10b 投影）。
     注意它同样**不在电路里验 STARK**（信任边界见 §5d），而且实测暴露出两条必须先拍板的
     协议缺口（§10c：acc 链头取哪个 `batch_fact`、常数公开输入不再有逐手台账）。
4. **所以"4 核 8 GB 能不能跑"的答案分两段**（详见 §7a）：
   **STARK 批终证腿能**（K=64 包络 ≤3.7 GiB ⇒ 只能 1 路并发；**2026-10-13 同日已把批尺寸
   缺省改为 K=8**，实测 1.79–2.00 GiB ⇒ 8 GB 上可开 2 路，逐条代价见 **§7b**）；
   **任何 Groth16 包裹都不能**——本轮实测最小形状 `sub_n=1`（5,093,548 约束）峰值就是
   **7.96 GiB**（146.3 s），`sub_n=2` 是 **12.34 GiB**（380.0 s），常数档的 `RootCircuit`
   峰值 RSS 按包络 **≤8.6 GiB**（§10a′/§10a″：样本横跨 3.96–8.52 GiB；**把并行度钉到 4 线程
   ——即部署机的全部核数——空载实测仍是 8.46 GiB**，所以"限核能省内存"这个希望已被实测否掉），再加上同机的 texas/poster/OS ⇒ **8 GB 全部装不下**。目标架构真正的拦路石
   还在更前面一步：递归树真证明腿**叶 19.4 GB / 折叠 7.4 GB**（`stark-recursion/src/budget.rs:7-8`
   实测，仓库已据此判定"超 ≤6G ⇒ 二期"并加了 fail-closed 断言）。
   本轮 `sub_n=4` 真实模式在这台 36 GB 机上 RSS 爬到 16.25 GiB、系统 swap 冲到 33 GB、
   14.5 分钟没跑完 setup（被主动 SIGTERM，见 §5b）——那是**大内存机上的负载事故**，
   不是形状本身的判决；小形状两条都跑完了。
5. **"跑不了 Groth16"不等于"这台机不能做批量结算"**（用户 2026-10-13 提的弹性方案，实测见
   **§10e**）：包裹腿是个**无状态、确定性、常数大小**的批作业（`RootCircuit` 每批 1 个、
   ~70 s、8.5 GiB），最适合搬到 burst 机上出，签名与广播仍留在 4C8G 这台机上——
   走现部署 `settleBatch` 那条**连合约都不用改**。真正拦路的从来不是这台机的内存，
   是 #89 的出证超时没做和 §10c 的三条口径没定。

---

## 2. 口径（怎么测的，以及哪个字段不能信）

| 腿 | 命令 | 说明 |
| --- | --- | --- |
| STARK 批终证 | `proving-tool/prove-batch.sh <K> params/base_hand_inputs.e2e.json /tmp/pb2_<K>` | 生产腿原样（两阶段出证 + 电路↔宿主 fail-closed 对拍），K∈{1,2,4,8,16,32,64} 全跑通，`SWEEP2_EXIT=0` |
| 线程扫描 | `env RAYON_NUM_THREADS=<T> proving-tool/target/release/prove-hand … --out-dir /tmp/rt_<T>` | 直接调二进制，剥掉 cargo/python 开销，只量 prove |
| 并发扫描 | `bash -c 'for i in …; do ./prove-batch.sh 64 … & done; wait'` | 1/2/3 路并发 |
| 包裹腿 | `WRAP_ZCHAIN_DIR=/tmp/wrap_zchain ./target/release/gen-sol-batch --sub-n 4 --sub-count 1 --statements-json /tmp/wrap_stmts/statements_k4.json` | 产物写**临时目录**，没碰仓库里已部署的 `.sol` |
| 语句导出 | `/usr/bin/python3 scripts/real_batch_statements.py /tmp/pb2_<K> …` | K=4/8/16 三份真实语句已备好，目标机重测直接用 |

- 计时/内存用 `/usr/bin/time -l`。`maximum resident set size` 走 BSD `getrusage` 语义 =
  **被测进程与其已回收子进程的峰值**，即"单进程峰值"，**不是并发进程之和**（并发内存请按 §4 的
  单跑峰值 × 路数估）。
- `instructions retired` / `cycles elapsed` **不可用**：同一份日志里 K=1→K=64（工作量 62×）
  这两个字段几乎不变（42.7M vs 40.3M），说明它们只统计了 `time` 自己那层。CPU 占用一律用
  `user + sys`。
- `peak memory footprint`（1,458,536）在所有 run 里是同一个常数，同样别引用。
- cargo / 出证缓存均为**暖态**（除单列的冷态项）。第一轮扫描 K=1 的 `real 32.67 s` 不是出证耗时，
  是我先前改过 `groth16-wrap` 源码 ⇒ `prove-batch.sh` 里的 `cargo run -p stark-recursion`
  触发了一次依赖重建（稳态 K=1 实测 4.96 s）。这条对部署有意义，写进 §7。

---

## 3. STARK 批终证腿：K 扫描（实测）

| K | steps | trace 域 | 墙钟 s | CPU s (user+sys) | 平均并行核 | 峰值 RSS GiB | 墙钟/手 s | CPU-s/手 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 8,499 | 2^14 | 4.96 | 28.18 | 5.68 | 1.88 | 4.960 | 28.180 |
| 2 | 16,787 | 2^15 | 5.62 | 35.68 | 6.35 | 1.88 | 2.810 | 17.840 |
| 4 | 33,359 | 2^16 | 5.72 | 35.79 | 6.26 | 1.92 | 1.430 | 8.948 |
| 8 | 66,503 | 2^17 | 6.56 | 41.83 | 6.38 | 2.00 | 0.820 | 5.229 |
| 16 | 132,791 | 2^18 | 6.97 | 41.28 | 5.92 | 2.20 | 0.436 | 2.580 |
| 32 | 265,367 | 2^19 | 7.85 | 45.32 | 5.77 | 2.65 | 0.245 | 1.416 |
| 64 | 530,519 | 2^20 | 11.72 | 68.59 | 5.85 | 3.38 | 0.183 | 1.072 |

**拟合（最小二乘，实测点拟合，残差已标）**：

| 量 | 模型 | 最大绝对残差 |
| --- | --- | --- |
| steps | `214.5 + 8,286 × K` | 1.53（几乎严格线性） |
| 墙钟 s | `5.286 + 0.0976 × K` | 0.56 |
| CPU s | `32.64 + 0.537 × K` | 5.00 |
| 峰值 RSS GiB | `1.831 + 0.0244 × K` | 0.040 |

三个读法：

1. **工作量严格线性**（8,286 Cairo steps/手），但**墙钟几乎是常数**——固定项 5.29 s 占了
   K=1 的 87%。所以"多批 60 手只多 6 s"，这是出证侧 batching 的真实收益。
2. **内存的地板是固定参数，不是每手成本**：`params/canonical_small.json` 钉
   `pow_bits=26 / log_blowup=1 / n_queries=70`（summary 实测 `security_bits=96`），
   FRI 的 2^26 域 + `canonical_small` 预处理迹（2^20 行）先把 1.83 GiB 吃满，
   每手只加 24 MiB。⇒ **想省内存要动证明参数，动 K 几乎没用**。
3. **K 的上限来自参数不是脚本**：`canonical_small` 预处理迹 = 2^20 行，而
   K=64 的 trace 域正好是 2^20（还有 2× 余量），按 `8,286×K ≤ 2^20` 同参数能推到
   **K≈126**；若取仓库另一份每手读数 9,405 steps/手（`out/poker-fold-proposal.md:117`），
   上限是 **K≈111**。 ⇒ **可用上限在 K≈111–126 之间，取决于语料**；今天跑不到 64 以上
   是因为 `prove-batch.sh:41` 与 `CadenceConfig::default()` 把 K 钉死在 64（政策上限），
   不是技术上撞墙。`main.rs:642 TRACE_LOG_SIZE_FLOOR=20` 的 auto 升级只在 builtin
   实例 > 2^20（K≥1024 量级）才触发，本范围内不会偷偷换成 `canonical`
   （9.55–12.9 GiB 那档，`out/stark-recursion-engineering-report.md` 实测弃用对照）——
   K=1/32/64 三份 `summary.json` 的 `prover_params.preprocessed_trace` 逐字都是
   `canonical_small`，`trace_log_size: "default"`。

**RSS 是包络量，不是点值**（本轮独立复现了仓库的裁决）。同一形状 K=64 在本机七个样本：

| 场景 | 峰值 RSS |
| --- | --- |
| 第一轮整批（sweep1） | 3.30 GiB |
| 暖态整批（sweep2） | 3.38 GiB |
| 3 路并发整批（max over 子进程） | **3.61 GiB** |
| T=2 / 4 / 8 / 12 单prove | 3.25 / 3.31 / 3.35 / 3.34 GiB |
| T=1 单prove | 2.80 GiB |

⇒ run 间漂移 **2.80–3.61 GiB（~25%）**，与 `out/stark-recursion-engineering-report.md` §5.3
的裁决同形（"RSS run 间漂移 ~28%，steps 确定性不变；容量论证一律按包络值而非单点"，
该处包络 **≤3.7 GiB**）。**本节表格里的 3.38 GiB 是单点，容量规划请按 ≤3.7 GiB 引用**——
这也解释了为什么 `budget.rs:11` 的 K=64 旧 pin 是 3.69 GiB：那是当时的最坏观测，不是错数。

**steps 则由输入决定**，仓库里三个读数都各自成立，别混用：

| 出处 | steps @K=64 | 说明 |
| --- | --- | --- |
| 本轮（`params/base_hand_inputs.e2e.json`，九人桌迁移后） | **530,519** | 2^20 的 50.6%，每手边际 8,286 |
| `budget.rs:11` / `lib.rs:38`（2026-09-29） | 555,223 | 迁移前语料，prove 4.5 s |
| `stark-recursion-engineering-report.md` §5.3（`/tmp/batch-e2e/L0_inputs.json`） | 602,199 | 该轮权威值，每手边际 9,405 |
| `docs/BATCH_POSTER_OPS.md:109` | 431k | 更早，已过期 |

**与仓库旧 pin 的对照**：

| 项 | 旧 pin | 本轮实测（M3 Pro） | 判定 |
| --- | --- | --- | --- |
| K=1 峰值 RSS | 1.87–1.94 GiB | 1.88 GiB | 复现 ✓ |
| K=64 峰值 RSS | 3.69 GiB（包络 ≤3.7） | 单点 3.38，包络 ≤3.61 | 复现 ✓（包络口径下） |
| K=64 prove（单阶段） | 4.5 s | 4.80 / 5.04 s | 复现 ✓（+7%～+12%，输入不同源） |
| K=64 整批墙钟 | “~52 s”（借自折叠腿笼内） | 11.72 s（12 核无笼） | **出处错、环境差**；服务器侧 ~20–60 s 才是可用区间 |

---

## 4. 线程与并发（实测）

`RAYON_NUM_THREADS` 扫描，K=64，`prove-hand` 直调（不含 cargo/脚本开销）：

| 线程 | prove s | CPU s | 相对 T=1 加速 | 并行效率 | 峰值 RSS GiB |
| --- | --- | --- | --- | --- | --- |
| 1 | 24.38 | 22.05 | 1.00× | — | 2.80 |
| 2 | 12.57 | 22.60 | 1.94× | 97% | 3.25 |
| 4 | 7.34 | 24.86 | 3.32× | 83% | 3.31 |
| 8 | 4.85 | 30.09 | 5.03× | **63%** | 3.35 |
| 12 | 4.68 | 31.65 | 5.21× | **43%** | 3.34 |

- **8 线程以后基本没有墙钟收益**（4.85 → 4.68 s，+3.6%），但 CPU 功从 22 s 涨到 31.6 s
  （**+44% 的浪费**）。这条腿是内存带宽 bound，不是核数 bound。
- 内存随线程数**上升**（2.80 → 3.35 GiB）后趋平 ⇒ 给更多线程不放内存预算。

并发整批（`prove-batch.sh 64`，全链路含脚本开销）：

| 并发路数 | 总墙钟 s | 每批有效 s | 吞吐 vs 单跑 | 备注 |
| --- | --- | --- | --- | --- |
| 1 | 11.72 | 11.72 | 1.00× | — |
| 2 | 18.03 | 9.02 | **1.30×** | 甜点 |
| 3 | 31.43 | 10.48 | 0.81× | **比单跑还慢** |

5 份并发产物逐字一致（`root=0xa1d0a9cb…`、`batch_fact=0x004c7766…`、binding 唯一），
出证腿在并发下没有共享状态污染——和 runbook §3b "重启后重跑逐字复现" 同一条性质。

**部署口径建议**：
- 一台机 **最多 2 路并发整批**，且每路设 `RAYON_NUM_THREADS=6`（12 核平分，避免上面那条
  "3 路比 1 路慢"的坑）。
- 3 路以上并发要用目标机重测后再定；本机数据明确反对。
- 吞吐上限：约 **0.11 批/s（64 手/批）≈ 每分钟 6.6 批 = 420 手/分钟**，单批延迟 9–12 s。

---

## 5. Groth16 包裹腿（`gen-sol-batch` / `RootCircuit`）

### 5a. 约束与内存的标定模型（本轮两点实测重写）

本轮把小形状**跑通了**（真实模式、`sub_count=1`、产物写临时目录、`gen-sol-batch: OK（重跑输出字节级一致）`）：

| 形状 | 约束/电路 | 峰值 RSS | setup | prove | 备注 |
| --- | --- | --- | --- | --- | --- |
| `sub_n=1` | **5,093,548** | **7.96 GiB** (8,544,616,448 B) | 82.7 s | 63.6 s（总 146.3 s） | 单手语句，实测 |
| `sub_n=2` | **10,184,865** | **12.34 GiB** (13,246,398,464 B) | 213.7 s | 166.3 s（总 380.0 s） | 两手语句，实测 |
| `sub_n=4` | 18,331,967（迁移前） | 20.1 GiB | 204.0 s | ≈92 s/证 | 仓库既有实测（`gen_sol_batch.rs:163-166`） |

**标定出的模型（两点仿射拟合，第三点验证）**：

- 约束：`≈ 2,231 + 5,091,317 × sub_n` ⇒ **每手 5.09M**。
  注意这条斜率**比旧文档的 4.58M/手高 11%**：九人桌迁移把每手段从 16 词加到 17 词，
  单手 wrap 从 `out/monad-snark-engineering-report.md` §5 记录的 **4,584,665** 涨到本轮的
  **5,093,548**（差 +508,883 = 多一次 absorb）。**凡引用"4.58M/手"的地方都已过期。**
- 内存：**RSS ≈ 3.58 GiB + 0.860 KB × 约束数**。关键是那个 **3.58 GiB 固定项**——
  上一版按"0.76–1.10 KB/约束过原点"外推，把 `sub_n=1` 估成 3.5–5.0 GiB，**实测是 7.96 GiB，
  低估 1.6–2.3×**。用新模型反查 `sub_n=4`：3.58 + 18.33M×0.86 KB = **19.3 GiB**
  vs 既有实测 20.1 GiB（差 4%）✓ 模型站得住。
- 时间：setup 与 prove 都随约束上升，但两点比值是 setup 2.58×/约束 2×、prove 2.61×/约束 2×
  ⇒ **超线性 ~N^1.37**（FFT 域跨 2^23→2^24 的台阶），所以大形状的时间别用线性外推。

| sub_n | 约束（今日斜率） | 预测 RSS（新模型） | 8 GB 机 |
| --- | --- | --- | --- |
| 1 | 5.09 M | **7.96 GiB（实测）** | ✗ 装不下 |
| 2 | 10.18 M | **12.34 GiB（实测）** | ✗ |
| 4 | 20.37 M | 21.1 GiB | ✗ |
| 8 | 40.73 M | 38.6 GiB | ✗ |
| 16 | 81.46 M | 73.6 GiB | ✗ |
| **`RootCircuit`（常数形状）** | **3,571,919（实测，§10a）** | **≤8.6 GiB 包络**（实测样本横跨 3.96–8.52 GiB，§10a′/§10a″；仿射模型对它**不适用**，见下） | ✗ 仍装不下（8 GB 里要给 OS+texas+poster 留量；§10a″ 限核到 4 线程仍 ✗） |

> 先前那版表（`RSS = 0.76–1.10 KB/约束`）请整表作废，按本表引用。
>
> **模型适用区间（2026-10-13 §10a 实测后补的边界）**：`RSS ≈ 3.58 GiB + 0.86 KB×约束`
> 只在标定过的 **5.09M–10.18M 约束**区间内可用。往小外推会**偏高**——它对 3.57M 约束
> 预测 6.65 GiB，而 §10a 空载实测最高 **8.52 GiB**、被抢核的 run 只有 **3.96 GiB**
> （同形状差 2.15×），说明**这条模型在小形状上连"点值"都给不出**，因为那个"固定项"本质是
> **FFT 域/PK 尺寸 + 并行度**，随约束数跨 2 的幂档（2^22↔2^23）跳变、随可用核数伸缩，
> 不是形状无关的常数。低于 5M 约束的形状请直接引用 §10a/§10a′/§10a″ 的实测样本。

### 5b. 本轮实测（真实模式，`sub_n=4 --sub-count 1`，即链上那笔的形状）

- 装载对拍全过：`keccak_root = 0x32c5ea3dc57bc730…` **== K=4 manifest 根**（也是 runbook
  §5f 链上那笔的 root），两道 fail-closed 都在。
- **setup 未跑完**：118 个 5 s 采样（≈590 s 观测窗 + 前后共 14.5 min），RSS 从 1.3 GiB
  一路爬到 **16.25 GiB** 仍在涨；同期 `vm.swapusage` 从 8.1 GB → **33.0 GB used（总 33.8 GB）**，
  %CPU 从 800% 掉到 9% —— 机器进入 swap 颠簸。
  ⇒ **我在 14.5 min 处 SIGTERM 终止**（保护开发机），没有拿到本轮的 setup/prove 秒数与约束打印。
  **本轮对包裹腿的实测贡献是"内存下界 ≥16.25 GiB + 36 GB 机在桌面负载下会进 swap"，
  时间口径请引用 §5a 的 2026-09-29 干净基线。**
- 未归因项（老实写）：本轮比 2026-09-29 更吃紧，至少有三个混在一起的因子——
  ①九人桌迁移后每手段 16→17 词（约束数上升）；②起跑时系统已有 8 GB swap 占用；
  ③同机还跑着 IDE/浏览器。分不开，所以不写单一结论。

### 5c. 大形状外推（**已按 §5a 新模型重算；拟合值，不是实测**）

| sub_n | 约束/证 | RSS（新模型） | prove（按 N^1.37 超线性） | 64 手需要的证明数 |
| --- | --- | --- | --- | --- |
| 8 | 40.73 M | **38.6 GiB** | ≈7.2 min/证 | 8 |
| 16 | 81.46 M | **73.6 GiB** | ≈18 min/证 | 4 |
| 32 | 162.9 M | 144 GiB | ≈45 min/证 | 2 |
| 64 | 325.8 M | 285 GiB | ≈1.9 h/证 | 1 |

旧版这张表用的是"RSS 过原点 + 时间线性"两个都错的假设（把 `sub_n=1` 估成 3.5–5.0 GiB，
实测 7.96 GiB；把 prove 估成线性，实测 setup/prove 比值 2.58–2.61× 对应 2× 约束），
**整表作废，按本表引用**。

两条仍然成立的性质（只依赖"`BatchCircuit` 约束 ∝ 手数"这条实测事实）：

1. **过渡形状下，一批 64 手的 prove 总墙钟与形状几乎无关**（切 16×4 还是 1×64 都是
   十几到几十分钟量级），抬 K 主要买的是**链上少付每证固定项**，代价是内存峰值。
2. **`RootCircuit` 才是让这件事变常数的形状**（约束不随 K 增长），所以正确的比较不是
   "`sub_n` 取多大"，而是"用 `BatchCircuit` 摊 K，还是用 `RootCircuit` 一次覆盖整批"。

顺带把仓库注释里那条运维判定核实了：`--parallel` 在 36 GB 机上确实不能开（K4×2 footprint
≥53.6 GiB、swap 37 GB、773.7 s 仍未出完证，比串行慢），且 `sub_n=8`（40.7 M 约束 ⇒ ~39 GiB）
"单 8 语句证明被 SIGKILL"与本机内存预算完全自洽。**这两条是既有实测，本轮没重跑。**

### 5d. 语义边界：两条 Groth16 形状证的不是一件事

- **`BatchCircuit`（链上现用）**：`batch_circuit.rs:1-9` 原话——"K 份单手语句的并列
  （program_hash 的非原生变量与位绑定共享一份），**无跨手哈希链**"，并且"**同样不验证
  STARK**"。每手在 Groth16 里重算一次 Poseidon fact ⇒ 约束严格 ∝ 手数（实测 5.09M/手）。
  它给链上的命题是"这 K 条 (binding, fact) 的哈希像自洽"。
- **`RootCircuit`（目标架构那一条，`groth16-baseline` feature 内；**2026-10-13 已实现驱动并实测，见 §10**）**：`root_circuit.rs:15-23`
  ——电路体 = 1 次 poseidon_hash_many（12 felts = aph + 8 词 + acc + hi + lo，7 次 Hades 置换）
  + 5 组位绑定，**约束不随 K/L 增长**，所以"64 手 → 1 个 STARK 批终证 → 1 个 Groth16"
  这条路里包裹成本是**每批一次**。**但它的信任边界写得很清楚（`root_circuit.rs:25-32`）：
  本电路也不验 STARK**——链上命题是"batch_fact 是 (aph, 根输出, acc_prev, keccak 根) 的
  Poseidon 像 + operator 背书"，而**"根输出确实折叠自这 K 手语句"由链下 fact-verify
  （钉 verifier 程序哈希 + packed 树逐节点重算）与 `L1Inbox` 批根锚共同把关**。
  所以严格说，"Groth16 证明的是这一批 STARK 证明"目前是**流程绑定**（operator 必须诚实
  跑 fact-verify），不是电路内绑定；要变成电路内绑定就是 #79 in-circuit FRI + `StarkVerifier`
  交付（今天那个合约是 fail-closed 骨架，`submitFinalProof` 必 revert）。
- **`RootCircuit` 上游的递归真证明腿才是内存天花板**：叶证明 **19.4 GB**、折叠 **7.4 GB**
  （`stark-recursion/src/budget.rs:7-8` /usr/bin/time -l 实测；`lib.rs:43` 据此判定
  "超 ≤6G ⇒ 二期，不在主链"，并有 `assert!(!fits_stark(Step::LeafProve))` 这道 fail-closed 门）。
  也就是说把链上成本压成常数的那一步，本身需要一台比包裹腿更大的机器。

### 5e. 本轮撞到的一个真实代码缺陷（部署前要修）

`gen-sol-batch` **不带 `--statements-json` 的金向量派生分支在 17 词迁移后必失败**：

```
Error: hand 0: output len = 16, expected 17     （0.01 s 退出，WRAP_EXIT=1）
```

`gen_sol_batch.rs:107-115` 走 `golden::golden_witness()`（仍产 16 词段），下游 `BatchCircuit`
按 17 词校验。真实模式（`--statements-json`）不受影响，也就是本轮链上那笔的路径是好的。
**影响**：任何"仪式/CI 用默认金向量直接出 `.sol`"的自动化都会被这条挡住——
要么修 `golden_witness()` 的形状，要么在文档/脚本里强制 `--statements-json`。

---

## 6. 一批 64 手的端到端账单

gas 用 `BATCH_GAS_MODEL.md` 的拟合常数（每证固定 999,713；每手边际 94,350；链基底
21,000；gasPrice 102 gwei）；RSS 用 §5a 的标定模型；**时间这一列本轮不能给点数**，原因见下面
"计时口径"。

| 包裹形状（`BatchCircuit`，链上现用） | 证明数/64手 | wrap 峰值 RSS | settleBatch gas | MON | MON/手 |
| --- | --- | --- | --- | --- | --- |
| `sub_n=1` | 64 | **7.96 GiB（实测）** | 64×999,713 + 64×94,350 + 21,000 = 70,023,892 | 7.142 | **0.1116** |
| `sub_n=2` | 32 | **12.34 GiB（实测）** | 32,224,096 | 3.287 | 0.0514 |
| `sub_n=4` | 16 | 19.3–20.1 GiB | 22,054,808 | 2.250 | 0.0351 |
| `sub_n=8` | 8 | 38.6 GiB（模型） | 14,057,104 | 1.434 | 0.0224 |
| `sub_n=16` | 4 | 73.6 GiB（模型） | 10,058,252 | 1.026 | 0.0160 |
| **`RootCircuit`（目标架构：1 STARK → 1 包裹，已实现+实测 §10）** | **1** | **≤8.6 GiB 包络**（实测 3.96–8.52 GiB，随并行度伸缩，§10a′/§10a″） | **≈1,250,000**（本地实测分量 + Monad 实测单价投影，§10b；旧版这条 1,053,159 少算了 3 次 SSTORE 与外层门） | **0.127** | **0.00199** |

对账两条：`sub_n=4` 这行 **2.250 MON** 与 `BATCH_GAS_MODEL.md` §3 独立写的
"现状 16 证明/64 手 ≈ 2.25 MON"逐字一致；`RootCircuit` 那行的 1,053,159 gas 就是 §3
里"C 方案 1 证明"那一格——**它不需要"每手 29,459 gas 的 claim"来成立**，因为公开输入本来就是
常数（program_hash + 批根），这点我上一版把它和 claim 方案混了。

> **计时口径（重要，别引用上一版的 24.5 min）**：本轮三个可用测量点彼此**不自洽**，
> 而且第一个不自洽点在仓库注释里——`gen_sol_batch.rs:163-166` 写
> "全流程 573.9s（setup 204.0s + 2×prove ≈184s）"，**204 + 184 = 388 ≠ 573.9**（差 186 s，
> 约等于少算了一次 prove）。同时本轮实测 setup(`sub_n=2`, 10.18M 约束) = **213.7 s**
> 比那条记录的 setup(`sub_n=4`, 18.33M 约束) = 204.0 s **还慢**，跨时代/跨负载不可比。
> 另外 `gen-sol-batch` 打印的 total 里除了 setup/prove 还含**一次额外的约束合成 + 本地 verify**，
> 拆不出纯 prove。⇒ 每手包裹成本本轮只能给 **23–83 s/手的区间**（K1 63.6、K2 83.2、
> K4 23–46 取决于按 92 还是 185/证 取），**不足以支撑"包裹腿 batching 无效"这个结论**；
> 上一版那个结论是按一条对不上账的注释推出来的，已在 §1.3 改掉。要定论必须在同一台干净机器上
> 把 `sub_n=1/2/4` 各跑一次并分段计时（`docs/PROVING_CAPACITY.md` §8 的命令改成打印
> setup/synthesize/prove 三段）。

加总一批 64 手（现状形状、setup 已就绪）：

| 阶段 | 墙钟 | 峰值 RSS | 备注 |
| --- | --- | --- | --- |
| STARK 批终证（K=64） | **11.7 s**（实测，12 核无笼）；4 vCPU 笼内估 **20–60 s** | ≤3.7 GiB（包络） | 两阶段 + 对拍全含 |
| Groth16 包裹（`sub_n=4` × 16 证） | **25–50 min**（区间，见上） | 19.3–20.1 GiB | 串行；`--parallel` 更差 |
| `forge build` + 广播 | 分钟级（本轮未单独计时） | — | 见 §9 |
| 合计（现状形状） | **≈25–50 min / 64 手** | 由包裹腿决定 | STARK 腿占总量 **<1%** |
| 合计（目标 `RootCircuit` 1 证） | **≈1–2 min/批**（估：STARK 12 s + 包裹常数档） | 递归腿才是天花板（叶 19.4 GiB） | 见 §5d/§7a |

**和 poster 节律的关系**：`CadenceConfig::default()` 是 `max_batch_hands=64 / max_wait_secs=300`。
STARK 腿（12 s）完全跟得上；**过渡形状（16 证）跟不上**（几十分钟）。这再次支持今天的分工：
`fold.enabled=false`、包裹腿留手动仪式；而**目标架构（1 证/批）本身是能对上 300 s 节律的**，
前提是把递归腿的机器问题解决（§7a）。

---

## 7. 服务器选型与运维口径

| 用途 | 最低配置（本轮数据推） | 依据 |
| --- | --- | --- |
| **4 核 8 GB（现有机器）** | **只跑 app + STARK 批终证（缺省已定 K=8，可开 2 路）+ 广播；Groth16/递归都不能跑** | 逐条判定见 **§7a**，K=8 定版的账见 **§7b** |
| 只跑 STARK 批终证（daemon `fold` 现状） | **4 vCPU / 6–8 GB 就够跑通**，但要 8 核 / 16 GB 才有节律余量；20 GB 空闲盘 | 本机包络 ≤3.7 GiB；仓库在**真笼内**（4 vCPU / 7.3 G、`MemoryMax=4600M`、`MemorySwapMax=0`）跑通过折叠腿 K=64，峰值 3,224 MiB = 单元帽 70%、零 OOM、同机 texas 零漂移（`out/fold-multitable-implementation-report.md` §6.1）——这条是**目前唯一的生产形态实测**，比本机 12 核读数更该用来配服务器 |
| 包裹（过渡形状小档 `sub_n=1/2`） | **≥16 GB** | 峰值 **7.96 / 12.34 GiB 本轮实测**（§5a），还要留 OS + app |
| 手动跑 `sub_n=4` 包裹（链上现用形状） | **≥32 GB**，建议 64 GB | 19.3（模型）–20.1（既有实测） GiB；本机 36 GB 已进 swap（§5b） |
| **弹性/burst 出证机（推荐落地方式，§10e）** | 常数档 `RootCircuit` ⇒ **≥32 GB / 4 vCPU，每批 1 个 70 s 作业**；现用 `BatchCircuit` `sub_n=4` ⇒ **≥64 GB，每批 K/4 个作业** | 结论：**"8 GB 跑不了 Groth16"不等于"跑不了批量结算"**——把包裹腿搬出去即可，合约零改动那条（现部署 `settleBatch`）今天就能用。**不要传 PK**（670 MiB、读盘 246 s > 现场 setup），镜像只放二进制 + STARK 产物；私钥不上弹性机。**#89 的出证超时已落**（单次尝试上限 + 进程组 SIGKILL，见 §7 第 5 条），弹性机被回收现在只丢批压缩、不卡结算 |
| 目标架构（`RootCircuit` 常数包裹 + 递归真腿） | **≥64–128 GB** | 包裹档 **≤8.6 GiB 包络**（实测，不再是估 ~6.6 GiB），但**叶腿 19.4 GiB / 折叠腿 7.4 GiB 实测**、必须分进程（同进程 21.9 GiB）⇒ 天花板仍是递归腿，不是包裹腿 |
| `sub_n=8` / `sub_n=16` | **96–128 GB** / **192 GB** | 38.6 / 73.6 GiB（§5a 模型）；36 GB 机上 `sub_n=8` 有 SIGKILL 前例 |
| `sub_n=32/64` | 384 GB / 768 GB | **不建议**：过渡形状抬 K 主要只换链上固定项，内存线性涨（§6 计时口径） |

### 7a. 4 核 8 GB 到底能跑什么（逐条判定）

| 腿 | 判定 | 数字依据 |
| --- | --- | --- |
| STARK 批终证 `prove-batch.sh 64` | **可以，但只能 1 路并发** | 峰值包络 ≤3.7 GiB（本机七样本 2.80–3.61）；8 GB 上 2 路 = 7.4 GiB 直接压穿。4 vCPU 时间区间 20–60 s/批 ⇒ 吞吐 **64–192 手/时** |
| **同上，新缺省 `prove-batch.sh 8`（§7b）** | **可以，且 2 路进入可行区间** | 本轮实测 1.79 / 2.00 GiB（两个独立样本）⇒ 2 路 ≈4.0 GiB，留 ~3 GiB 给 OS + texas + poster；**但 2 路并发的墙钟与 RSS 未在目标机复测**，先按 1 路起步 |
| Groth16 包裹（`BatchCircuit` 任何形状，**含单手 `sub_n=1`**） | **不行** | 本轮实测最小形状 `sub_n=1`（5,093,548 约束）峰值 **7.96 GiB** / 146.3 s；`sub_n=2` **12.34 GiB** / 380.0 s。8 GB 里还要放 OS + texas + poster ⇒ 结局是 OOM kill，或像这台 36 GB 机那样进 swap 后 14.5 min 跑不完（§5b） |
| Groth16 包裹（目标 `RootCircuit`，常数约束） | **也不行（已实测，不再是估算）** | 峰值 **≤8.6 GiB 包络**（3,571,919 约束；样本 3.96–8.52 GiB，§10a′）。**决定性一条**：把并行度钉到 **4 线程 = 部署机的全部核数**，空载实测峰值仍是 **8.46 GiB**、墙钟 69.3 s（§10a″）⇒ 这不是"限核/排队就能塞进 8 GB"的问题，而是这条形状本身要 ~8.5 GiB。比 `sub_n=1` 的 7.96 GiB 还略高；**结论不变：这台机不能同时跑应用 + 任何 Groth16** |
| 递归树真腿（leaf-prover / fold） | **差一个数量级** | 叶 **19.4 GiB**、折叠 **7.4 GiB**（`budget.rs:7-8` /usr/bin/time -l 实测；同进程 21.9 GiB）⇒ 仓库自己已判"超 ≤6G ⇒ 二期"，并写了 fail-closed 断言 `assert!(!fits_stark(Step::LeafProve))` |
| 广播 `settleBatch`（只发交易、不出证） | **可以，很轻** | 现状 1 证明/4 语句 calldata 1546 B、est gas 1.41M；出金腿同样是本地自签 raw tx，4 核 8 GB 足够 |

**结论：8 GB 机器该当"控制面 + STARK 出证"，不是"整条证明流水线"。** 三种拆法，按改动量从小到大：

1. **把包裹/递归外包给一台大内存机**（按需起、跑完即销）：8 GB 机只做 app + STARK 批终证 +
   广播；`gen-sol-batch`（≥32 GB）或目标架构的递归+包裹（≥64–128 GB）放另一台，产物
   （proof + public inputs + `.sol`）回传后由小机器发交易。**今天就能落地**——包裹腿本来就是
   手动仪式腿（`fold.enabled=false`，`config.rs:94-101`）。
2. **暂时不出 Groth16，走 `SettleMode::Linear`**（默认值，逐手直接结算、完全不产证明）：
   零额外内存，代价是链上按手付费、没有批压缩。并且 `texas/src/starknet/config.rs:20-23`
   写明：`Proved` 模式当前的 HTTP prover 客户端是必然报错的存根，**实际总会自动回退 Linear**
   ——所以 8 GB 机并不会因为"没机器出证"而少跑任何今天已有的路径，结算不会因 prover 阻塞。
3. **等常数形状真正落地**（`RootCircuit` + `StarkVerifier` 交付 + #79 in-circuit FRI）：
   链上会变成 1 证明/批（**0.00168 MON/手**，§6），但那时出证机要 **≥64 GB**——
   **目标架构的内存需求是往上走而不是往下走**，别指望它能让 8 GB 机器跑完整条链。

顺带一条省钱口径：8 GB 机要跑 STARK 出证就**别用 `MemorySwapMax=0`**，给它 ≥8 GB swap，
并把单元帽设 `MemoryMax=5G` 左右；上面那条笼内实测（`MemoryMax=4600M`、峰值 3,224 MiB = 70%）
是同一条纪律，只是那台是 7.3 GB 内存的机器。

**cgroup/单元帽口径**（从上面那条笼内实测直接抄，`monad-fold@.service` 纪律）：
`MemoryMax=4600M` + `MemorySwapMax=0` 是"宁可被杀也不要用 swap"的形态，K=64 用掉 70%，
剩 30% 余量；**若把 STARK 腿和包裹腿放同一个单元，4600M 一定不够**（包裹腿单 `sub_n=4`
就 14–20 GiB）⇒ 两条腿**必须分单元/分进程**，这和 `stark-recursion/src/budget.rs:10-12`
"叶/折叠必须分进程（同进程形态 21.9 GB 被否决）"是同一条纪律。
另外：CPU 配额从 12 核降到 4 vCPU 时，`prove` 阶段按 §4 曲线只慢 ~1.6×（T=12→4），
但笼内折叠腿观测到 6.2×（5.5 s → 34.2 s）——差值来自 `MemorySwapMax=0` 下的
页抖动与 `Nice=5`，**这条比例未在本腿复现**，所以 §1 给服务器留的是 20–60 s 的区间而不是点数。

### 7b. 运营定版：批尺寸改 K=8（2026-10-13，用户决定；`CadenceConfig::default()` 已落）

**这条改动买到什么、买不到什么，必须先说清**——它是**延迟/爆炸半径**的决定，
**不是**"让 8 GB 机能跑 Groth16"的决定（那个由 `sub_n` 决定，见下表最后一行）。

| 量（一批） | K=64（旧缺省） | **K=8（新缺省）** | 每手口径的变化 |
| --- | --- | --- | --- |
| STARK 墙钟（12 核暖态） | 11.72 s | **6.56 s**（实测） | 0.18 → 0.82 s/手（**4.5× 更贵**） |
| STARK CPU-s | 68.59 | **41.83 / 45.14**（两个独立样本） | 1.07 → **5.23–5.64 s/手（4.9–5.3× 更贵）** |
| STARK 峰值 RSS | 3.38（包络 ≤3.7） | **2.00 / 1.79 GiB**（包络按 ≤2.2） | 8 GB 机上余量从"1 路刚好"变"1 路宽松" |
| 4 vCPU 吞吐上限（CPU-bound 理想） | ~13,400 手/时 | ~2,550 手/时 | 仍远超 9 人桌 ×10 桌 ≈ 300 手/时的量级 |
| 单批产物 | 24–26 MB | **24.85 MB（实测：`run_a` 12,391,120 B + `run_b` 12,462,279 B）** | **证明体大小由 FRI 参数定，几乎不随 K 缩** ⇒ 每手写入 0.39 → **3.1 MB（8×）** |
| 链上 gas（现部署 `batchN=4`） | 16 证/64 手 = 22,054,808 gas ⇒ **0.0351 MON/手** | 8 手 = **2 证**、2,775,226 gas ⇒ **0.0354 MON/手** | **+0.9%（等于没变）**——`BatchCircuit` 下证明数随手数线性，K 摊不动每证固定项 |
| 链上 gas（目标 `RootCircuit` 1 证/批，§10b 投影） | ≈1,250,000 gas ⇒ **0.00199 MON/手** | 同 ≈1,250,000 gas ⇒ **0.0159 MON/手** | **8× 更贵**：常数尺寸那一侧的全部节省就是靠 K 摊出来的；但在 K=8 上它仍比现部署（0.0354）**便宜 2.2×** |
| Groth16 包裹能否进 8 GB | ✗（`sub_n=4` ~21 GiB） | **✗ 且更差**：一批一证走 `BatchCircuit` ⇒ `sub_n=8` = 40.7M 约束 ≈ **38.6 GiB**（模型） | **K 不是包裹腿的内存旋钮**，`sub_n` 才是；**换成常数尺寸 `RootCircuit` 也只到 8.46–8.52 GiB（§10a″ 限 4 线程实测），仍 >8 GB 可用量**——抬/降 K 都不改变这一格 |

**三条推论（按本轮实测）**：

1. **链上不用重新部署、不用新仪式**：`SettleBatch.settleBatch` 的约束是
   `count = proofs.length × batchN ≤ maxStatements` 且 `count` 为 2 的幂
   （`contracts/monad/src/SettleBatch.sol:93-94`）。**下次要用的那对实例是
   `0x51e4f40d0c082c6188833ce821551587251eba14`，本轮 2026-10-13 链上只读直调实测
   `maxStatements()=64 / batchN()=4`** ⇒ 8 手 = **2 证明 × 4 语句 = count 8**，
   合法且 **VK 不变**（`batchN` 没动 ⇒ `sub_n=4` 那套 setup/`.sol` 原样复用，
   **不需要重跑仪式**）。`K=8 ↔ K=64` 随时用 env 切回，同样不需要任何链上动作。
   （旧首实例 `0x37901e99…` 是 `maxStatements=8`，也能吃 8 手，但台账已用满。）
2. **K 只影响 STARK 腿与批延迟**；包裹腿的内存地板是 `3.58 GiB 固定项 + 0.86 KB×约束`，
   最小形状 `sub_n=1` 实测 7.96 GiB（§5a），**任何 K 下 8 GB 都跑不了 Groth16**。
   目标架构的常数档 `RootCircuit` 也没给这条路留后门：**限 4 线程（= 部署机全部核数）
   实测峰值仍是 8.46 GiB**，与 12 线程的 8.52 GiB 只差 2% ⇒ 省内存的旋钮不在核数上（§10a″）。
   真要让这台机自证自结，只有 `SettleMode::Linear`（默认，逐手结算、零证明）
   或把包裹/递归外包给 ≥32 GB（过渡形状）/ ≥64–128 GB（目标架构）的机器。
3. **代价要认**：每手 STARK CPU 4.9×、每手磁盘写入 8×、以及（目标形状落地后）每手链上成本 8×。
   如果日后流量上来要把这些成本收回去，`TEXAS_POSTER_MAX_BATCH_HANDS=64` 是免费开关
   （政策上限就是 64，`chain.rs:63`），不需要任何链上动作。

> 本轮为这条决定新跑的一次 K=8 复测（`prove-batch.sh 8 params/base_hand_inputs.e2e.json /tmp/cap8`）：
> 墙钟 23.81 s / CPU 45.14 s / RSS 1.79 GiB / 产物 24.85 MB / 对拍 `[OK] K=8 … 电路↔宿主逐字一致`。
> **墙钟 23.81 s 比 §3 表里的 6.56 s 慢**，差值全在两次 `cargo run -q` 的依赖刷新上
> （本轮之前刚跑过 `cargo test`，树不算"暖"）——这正是 §7 运维硬约束第 3 条的现场复现，
> 别把它当出证耗时引用。
>
> 同日又为空载复跑 `RootCircuit` 顺手跑了一次真 K=64 批（`/tmp/cap64r`）：
> **整趟脚本 34.57 s 墙钟 / CPU 69.21 s / RSS 3.20 GiB**，其中阶段 B 的 `prove` 只有
> **13.22 s**（`run/witness 961 ms`，530,519 steps；`total 14.23 s`）。**CPU 69.21 s 与
> §3 表的 68.59 s 差 0.9%**——又一次说明**能跨 run 引用的是 CPU，墙钟只描述那台机当时的忙闲**
> （34.57 s 与 11.72 s 同形状差 3×，全在脚本外的 cargo/两阶段与并行度上）。
> 对拍 `[OK] K=64 … 电路↔宿主逐字一致` ✓。
>
> 另注：`min_batch_hands=1` 时仍可能产出 1–2 手的批，而现部署 verifier 的
> `batchN=4` 要求"每证明 4 条语句"⇒ **1–2 手批需要凑批或补位才能上链**。
> 这条不是本次改动引入的（K=64 时同样存在），已单列为缺口跟踪。

运维硬约束（都在源码/文档里，汇总到一处，避免部署时漏）：

1. **`work_dir` 别放小盘**。`FoldConfig::default()` 是 `/tmp/zgame-batch-poster`
   （K=64 峰值 ~3.4 GiB 内存 + 25 MB/批 产物）；Linux 上 `/tmp` 若是 tmpfs，
   12.5 MB × 2 的 `proof.json` 会直接吃掉 tmpfs 配额。WAL 侧同理。**2026-10-13 已接进门**：
   `scripts/deploy-config-lint.sh --poster-only deploy/batch-poster.env` 现在断言
   `TEXAS_POSTER_PROVE_WORK_DIR` **必须显式写出、绝对路径、不落 /tmp**（模板里已给
   `/opt/texas/poster-work`），并把"env 名必须在 `batch-poster/src` 或 `texas/src` 有读取点"
   这条同名纪律扩到 poster 侧。`--self-test` 里 `/tmp` 工作目录是植入违规之一（必须被检出，
   实测 exit=1），撤掉后原模板 PASS。
2. **`RUST_MIN_STACK=67108864`（64 MiB）**：runbook §5d 记的是 `texas` 侧出证线程是裸
   `std::thread::spawn`、2026-10-09 实测一 settle 就 stack overflow 整进程消失。
   本轮 `prove-batch.sh`/`prove-hand` **没带这个变量也全绿**，说明这条约束属于 `texas` 进程；
   但同一台机上并跑两者时 env 里必须带着，别按进程区分叉。
3. **cargo 在出证热路径里**：`prove-batch.sh:50,64` 每批起两次 `cargo run -q -p stark-recursion`。
   实测开销：树干净 **≈+1 s/批**（7 个 K 全一致）；**树被改过 ⇒ 第一次 +27.7 s**（依赖重建，
   含 `groth16-wrap`）。服务器口径二选一：①发布后先手动跑一次把 cargo 暖掉再放流量；
   ②预编译 `batch-inputs` 并把脚本改成直调二进制（更稳，但要改脚本）。
4. **冷 exec-cache 很便宜，不是风险**：`--no-exec-cache` 实测 `compile 808 ms`
   （`prove-hand` 内容寻址缓存，缓存目录 `proving-tool/.cache/exec-cache`，当前 13 MB / 34 条，
   `PROVE_HAND_CACHE_DIR` 可覆盖）。真正贵的是上面第 3 条。
5. **重试放大**：`max_proof_attempts=3` ⇒ 最坏 3× 时间/内存占用。**出证超时已落（2026-10-13，
   原缺口 #89）**：`ScriptProofSource` 不再用裸 `Command::status()`，改成
   `run_script_bounded()`（`batch-poster/src/proof.rs`）——单次尝试墙钟上限
   `TEXAS_POSTER_PROVE_TIMEOUT_SECS`（缺省 900 s，**0/非法值一律回落缺省，语义永远是"有界"**），
   超时按**进程组** `kill(-pgid, SIGKILL)` 回收（子进程用 `process_group(0)` 自成一组；
   只杀脚本本体会把 `cargo → prove-hand` 那位 GB 级内存的占用者留在场上），出证跑在
   `spawn_blocking` 上所以不再占住 async worker（挂住会连 poster 的 tick 与 `status`
   端点一起冻）。回归测试 4 条（`proof::bounded_prove_tests::*`，同步函数直测，
   **不需要 tokio 运行时也不需要真出证 24 s**；空闲机上整套 0.85 s）：
   挂死桩（`trap '' TERM INT` + 后台孙子）超时后**两个 pid 都必须消失**、快速成功不得被判超时、
   非零退出仍报"退出码"不误报超时、脚本缺失快速失败。
   **断言里刻意不写绝对秒数**：2026-10-13 本机有过一次 0% idle（android emulator 占
   130% CPU），同一套测试在有负载时假红过一次——`spawn`/轮询被压到几秒属于机器忙，
   不属于被测缺陷（与 §7 空载取容量数同一条纪律）。所以只断言"上限生效"（没跑满桩脚本
   自己的 60 s）与"进程组两个 pid 都必须消失"（20 s 轮询窗口，仍远短于 60 s）。
   **反向对照做过两次**：把杀组临时退化成 `child.kill()`（只杀直接子进程）后那条立刻红，
   并报出留下的孤儿（`超时后仍有出证进程存活 [7768]`，阈值改版后再次 `[55688]`）——
   放宽轮询窗口没有把门放掉。
   `cargo test -p batch-poster -- --test-threads=1` = **21 lib + 7 集成全绿**（连跑两次）。
6. **磁盘吞吐/容量**：单批产物 **≈25 MB 且与 K 基本无关**——`du` 实测 K=64 为 24–26 MB
   （`proof.json` 12.55 MB ×2 阶段 + `executable.json` 327 KB + 输入 450 KB + manifest 19 KB），
   **K=8 本轮复测同样 24.85 MB**（`run_a/proof.json` 12,391,120 B + `run_b/proof.json`
   12,462,279 B + 输入 56,650 B ×2 + manifest 3,120 B）——因为 FRI 参数（`n_queries=70`、
   `pow_bits=26`）钉死了证明体大小，K 只改语句不改证明尺寸。**这条直接推翻了旧版这一行写的
   "1 万手/天 ≈ 4.4 批 ≈ 110 MB/天"**（算术不成立：1 万手 ÷ 64 = 156 批 ⇒ **≈3.9 GB/天**）。
   按 K=8 出批则是 1,250 批/天 ⇒ **≈31 GB/天写入**（8×），稳态占用仍只有 ~25 MB/个 `batch-k{K}`
   目录（`proof.rs:112` 复用同名，不堆积），但**写入吞吐与 inode 抖动是 8 倍**，
   tmpfs 上这会直接换算成内存占用。批次的链上留痕要靠 `manifest.json` 落侧车目录。

---

## 8. 上线前必须在目标机重跑的四条（可直接抄）

```bash
# 0) 一次性：备语料（K=64 一批，供后面两条复用；K=8 用同一份 base 输入即可）
cd proving-tool
RUST_MIN_STACK=67108864 ./prove-batch.sh 64 params/base_hand_inputs.e2e.json /tmp/cap64

# 1) STARK 腿：墙钟/CPU/峰值内存
#    对照本文件 §3 的 K=64 = 11.72 s / 68.6 s / 3.38 GiB，
#    以及 §7b 的**新缺省 K=8** = 6.56 s（暖态）/ 41.8–45.1 s / 1.79–2.00 GiB。
#    两条都要跑：K=8 定版后的服务器容量、单元帽与并发路数按 K=8 那条形。
RUST_MIN_STACK=67108864 /usr/bin/time -v ./prove-batch.sh 64 params/base_hand_inputs.e2e.json /tmp/cap64_t
RUST_MIN_STACK=67108864 /usr/bin/time -v ./prove-batch.sh  8 params/base_hand_inputs.e2e.json /tmp/cap8_t
#    Linux 用 time -v：'Maximum resident set size'（KB）、'Elapsed wall clock time'、
#    'User time'+'System time'；并行度 = (user+sys)/wall

# 2) 线程曲线（判该给几个核几路并发；对照 §4）
for T in 1 4 8; do RUST_MIN_STACK=67108864 RAYON_NUM_THREADS=$T \
  /usr/bin/time -v ./target/release/prove-hand --program src/settlement_batch_private.cairo \
  --inputs /tmp/cap64/in_b.json --params params/canonical_small.json --out-dir /tmp/cap_t$T; done

# 3) 包裹腿（决定 RAM 档；产物务必写临时目录，别覆盖仓库已部署的 .sol）
/usr/bin/python3 scripts/real_batch_statements.py /tmp/cap64 /tmp/statements_k64.json
mkdir -p /tmp/wrap_zchain/contracts/monad/{src,test}
RUST_MIN_STACK=67108864 WRAP_ZCHAIN_DIR=/tmp/wrap_zchain \
  /usr/bin/time -v ../target/release/gen-sol-batch --sub-n 4 --sub-count 4 \
  --statements-json /tmp/statements_k64.json
#    期望打印：`setup + N prove done in …（单电路约束 20,365,268）`
#    —— 18,331,967 是 16→17 词迁移**前**的旧形状；今日斜率（§5a）下 `sub_n=4`
#    应为 4×5,091,317+2,231 ≈ 20.37M。约束数若明显偏离两者，说明形状又漂了，
#    §5a 的斜率要重拟合。

# 4) 目标架构的常数包裹腿（RootCircuit；对照 §10a″ 的 8.46 GiB / 69.3 s @4 线程）
#    必须**空载**跑，且**串行**跑（并发会把峰值和墙钟同时污染，本文件的教训）。
#    产物只写 /tmp，`--emit-sol` 不加 ⇒ 不碰仓库里已部署的 .sol。
#    --batch-dir 指向上面 1) 里 K=8 那条的**输出目录**（驱动读 run_b/public_outputs.json
#    + manifest.json，三方对拍不过就直接拒绝出证，不会静默用错语料）。
RUST_MIN_STACK=67108864 RAYON_NUM_THREADS=4 \
  /usr/bin/time -v ../target/release/gen-sol-root --batch-dir /tmp/cap8_t
#    期望打印：`constraints = 3571919`（K 无关，逐字对得上才说明电路没漂）、
#    `settleRoot calldata = 452 B`、verify 正/负例 true/false。
#    判据：Maximum resident set size 若 > 机器可用内存 ⇒ 这台机做不了包裹，
#    把出证挪到 ≥16 GB 专用机（§7a 的结论不会因为这一步翻盘，只会更硬）。
```

要测 `sub_n=8/16` 时，**先把机器上的其它负载清掉**，并且知道失败模式：36 GB 机上
`sub_n=8` 的先例是被 SIGKILL（`gen_sol_batch.rs` 注释），本轮 `sub_n=4` 的实测是
**RSS 16.25 GiB + swap 33 GB + 14.5 min 未出 setup**。目标机内存不足时它不会给你一条错误，
而是把整机拖进颠簸——这就是为什么 §7 按 ≥3× 峰值配 RAM。

---

## 9. 本轮没测/待补（别当已完成引用）

- **L1 批终证腿从未在 cgroup 笼内跑过**。本文件的笼内读数是**借折叠腿的**
  （`out/fold-multitable-implementation-report.md` §6.1，4 vCPU / `MemoryMax=4600M` /
  `MemorySwapMax=0` / `CPUQuota=300%`）。部署前应把 `prove-batch.sh 64` 放进
  `monad-fold@.service` 同纪律的瞬态单元重跑一次，才能把 §1 的 20–60 s 区间收成点数。
  本轮没动 Docker/systemd（未获授权装机/起容器）。
- `sub_n=8/16/32/64` 的**实测** setup/prove 秒数与 RSS（本轮只有 §5a 实测斜率 + §5c 外推）。
- 包裹腿 `sub_n=4` setup 的**完成时间**（本机进 swap 被终止）——**注：`RootCircuit` 常数档
  本轮已跑通并分段计时（§10a），只有大 `sub_n` 的过渡形状仍缺**）。
- `forge build` + `settleBatch` 广播那两段的墙钟（链上侧本轮只有 gas，没有分钟数）。
- 主网/新版本的**配对 precompile 定价**（测试网读到 924 k，是 EIP-197 公式的 5.1×）——
  #87 的第 2 项，重测前 `BATCH_GAS_MODEL.md` 里的 MON 绝对值都不稳。
- `texas` 服务内出证（单手结算腿）与 poster 出证**同机并跑**时的内存叠加，没测过。
- ~~出证超时缺口（§7 第 5 条）：现状 `Command::status()` 无超时，生产要补。~~
  **已修（2026-10-13）**：`run_script_bounded()` + 进程组 SIGKILL + `spawn_blocking`，
  env `TEXAS_POSTER_PROVE_TIMEOUT_SECS`（缺省 900 s，0/非法回落缺省），4 条毫秒级回归测试
  并做过"退化成只杀直接子进程 ⇒ 测试必须红"的反向对照。详见 §7 第 5 条。
- ~~`deploy-config-lint.sh` 的门没检 `TEXAS_POSTER_PROVE_WORK_DIR` 的盘/位置（§7 第 1 条）。~~
  **已接进门（2026-10-13）**：新增 `--poster-only` 一节 3 项断言（变量名读取点 / 工作目录
  显式且不落 /tmp / 超时必须显式且为正整数），`--self-test` 加三条植入违规各只破一件事，
  全绿：`deploy-config-lint.sh` = **24 项 PASS / 0 FAIL**（原 21 项）。
  **仍未做的相邻一条**：`deploy/batch-poster.service` 没有 `User=`/`StateDirectory=`
  （texas.service 有），所以 `/opt/texas/poster-work` 是否真的可写属于运维手工项；
  弹性出证机自身的单元帽（`MemoryMax`/`CPUQuota`）也仍未在这条形状上验过——
  `out/resource-isolation/` 那份只是 out-of-tree 产物。
- **K=8 定版后没测的**（§7b）：①**2 路并发 K=8 批在 4 vCPU/8 GB 笼内**的墙钟与 RSS
  （本机只有单路 1.79/2.00 GiB 两个样本，两路之和是否仍在 8 GB 内**未验证**）；
  ②`min_batch_hands=1` 产出的 1–2 手批与已部署 `batchN=4` 的凑批策略（任务 #90），
  本轮只确认了"8 手 = 2 证明"这一格合法（`SettleBatch.sol:93-94` + 链上读回
  `maxStatements=64 / batchN=4`），没确认 1–2 手批的上链路径。
- **`RootCircuit` 路线已实现并实测（§10），但还没接线也没部署**：
  `gen-sol-root` 是手动驱动（不在 daemon 里、不在 `prove-batch.sh` 里）；
  `scripts/settle_batch_monad.sh` 与 preflight 仍然只认 `settleBatch`；
  `Groth16VerifierRoot`/`SettleRoot` 在测试网上**一个字节都还没落**。
  接线之前必须先定 §10c 那三条（acc 链头取值 / 逐手台账由谁承担 / `aph` 取哪个哈希）。
- **`RootCircuit` 侧仍缺的两个数**：①**Monad 测试网真实 `receipt.gasUsed`**——§10b 的
  ≈1,250,000 是"本地实测分量 + Monad 实测单价"投影，不是链上读数；拿它必须先部署
  `Groth16VerifierRoot` + `SettleRoot`（上轮同类部署实花 **0.179 MON**，operator 现余
  0.641 MON），这是花用户测试网 gas 的动作，**未获点头前没做**。②**Linux cgroup 笼内**的
  峰值 RSS 与墙钟（§10a″ 是 macOS 空载 + 线程钉数；`time -v` 的 KB 口径与 `MemoryMax`
  单元帽行为都还没在这条形状上验过，见 §8 第 4 条）。

---

## 10. RootCircuit 路线已实现并实测（2026-10-13 第二轮）

用户指示「按照 RootCircuit 实现，再实测一下」。新增的不是一份文档口径，是四件真东西：

| 件 | 路径 | 状态 |
| --- | --- | --- |
| 出证驱动 | `stark-recursion/src/bin/gen_sol_root.rs`（`[[bin]] gen-sol-root`，`required-features=["groth16-baseline"]`） | 从 **prove-batch.sh 的真产物**（`run_b/public_outputs.json` 17K+4 段 + `manifest.json`）派生语句，**三方对拍**（宿主 keccak 根 ↔ manifest ↔ 公开段尾 hi/lo）不过就拒绝出证 |
| 常数尺寸 verifier | `contracts/monad/src/Groth16VerifierRoot.sol`（`--emit-sol` 生成，`NUM_PUBS=5`、IC 6 项） | 生成物，重跑字节级一致（固定种子） |
| 结算入口 | `contracts/monad/src/SettleRoot.sol`（`settleRoot(bytes32,(uint256[2],uint256[2][2],uint256[2]),uint256[5])`） | 四道 fail-closed 门 + 累加链头推进，**与 `settleBatch` 逐字不同的语义见 §10c** |
| 测试 | `contracts/monad/test/SettleRoot.t.sol`（12 项） | `forge test` 全套 **169 passed / 0 failed**（含既有 157 项无回归） |

产物：`/tmp/cap8/root_wrap.json`（publics / proof / 两种 fact / 452 B calldata / 分段计时 / 峰值 RSS）。

### 10a. 出证侧实测（真 K=8 批，M3 Pro 12 核 36 GB，release 二进制）

初两次独立跑（**同机有并发抢核，读数是"负载态"**，别当容量口径；空载复跑见 §10a′/§10a″）：

| 量 | run1 | run2 | 备注 |
| --- | --- | --- | --- |
| 约束数 | **3,571,919** | **3,571,919** | 确定性形状；**K 完全不进约束** |
| synthesize | 3.53 s | 3.46 s | 只为数约束 |
| seeded setup | **55.95 s** | **69.03 s** | 形状级一次，可按批缓存（空载 30.5 s） |
| prove | **33.70 s** | **37.95 s** | 每批一次（空载 18.5 s） |
| 本地 verify | 2.42 ms | 2.67 ms | 正例 true / 翻转 `batch_fact` 后 false ✓ |
| 进程峰值 RSS | **5.945 GiB**（6,382,305,280 B） | **5.932 GiB**（6,369,787,904 B） | `getrusage` 自报与 `/usr/bin/time -l` 逐字节一致 |
| 整趟墙钟 / CPU | 94.84 s / 266.7 CPU-s | — | 并行度 ~2.8 核 |
| settleRoot calldata | **452 B 固定** | 同 | 1 证明/批，与 K 无关 |

### 10a′. K=8 与 K=64 出的**是同一个形状**（常数尺寸的直接证据）

同一台机、同一份驱动，喂进真正的 K=64 批（`prove-batch.sh 64` 先出 STARK 批终证，
对拍 `[OK] K=64 … 电路↔宿主逐字一致`，RSS 3.20 GiB / CPU 69.2 s）：

| 量 | K=8 | K=64 | 判定 |
| --- | --- | --- | --- |
| 约束数 | 3,571,919 | **3,571,919（逐字相同）** | **K 完全不进电路**——这是常数尺寸的直接实测证据，比读代码强 |
| `settleRoot` calldata | 452 B | **452 B** | 同上 |
| 本地 verify | 正例 true / 负例 false | 同样 ✓ | VK 与 K 无关（同一份 setup 可复用） |
| setup / prove（空载复跑） | **30.46 s / 18.51 s** | **31.92 s / 19.00 s** | 墙钟 51.78 s / 53.66 s，CPU 224.2 s / 220.2 s ⇒ 空载 12 核下并行度 ~4.3 核，两档同量级（K 无关的直接体现） |
| 峰值 RSS（空载复跑） | **8.52 GiB**（9,145,286,656 B） | **7.48 GiB**（8,031,010,816 B） | **同形状样本 3.96–8.52 GiB**：容量一律按包络 **≤8.6 GiB** 引用（§10a″ 才是给部署机的那个数） |

> 上一版本这一节写的是"5.94/5.93 GiB 实测 ⇒ 包络 ≤6.0 GiB"，**已作废**：那两个样本跑的时候
> 同机有并发在抢核，把峰值压低了。空载复跑同一形状同一二进制拿到 **8.52 / 7.48 GiB**，
> 差 1.4×。另外原来那句"3.96 GiB（自报）/ 4.25 GiB（`time -l`）"**是单位混用造成的假分歧**——
> `4,253,728,768 B ÷ 2^30 = 3.962 GiB`，两种测法从来是一致的；真正的分歧只在 run 与 run 之间。

**同时证伪了我自己的仿射模型**：`3.58 GiB + 0.86 KB×约束` 对 3.57M 约束预测 **6.65 GiB**，
而实测样本从 3.96 一直到 8.52 GiB —— 模型在小形状上连**区间**都给不出（先前写"高估 12%"
是拿一个被负载压低的样本当准，撤回）。原因比原先说的更具体：那个"固定项"是
**FFT 域/PK 尺寸**（随约束数跨 2 的幂档 2^22↔2^23 跳变），**不是**形状无关的常数，
也**不是**单点值；样本之间的散布由**机器当时的负载**造成，而 §10a″ 已经证明它
**与线程数无关**。**低于 5M 约束的形状请直接引用 §10a″。**

### 10a″. 限核实测：4 线程（= 部署机的全部核数）仍是 ~8.5 GiB —— 这条才是给 4 核 8 GB 的答案

上一节留下一个诱人的错误推论：「峰值随并行度伸缩 ⇒ 把线程钉到 4 就能塞进 8 GB」。
这是可以直接证的，于是空载、串行、每档一次跑了 **K=8 同一批同一二进制**：

| `RAYON_NUM_THREADS` | setup | prove | 峰值 RSS | 墙钟 | CPU |
| --- | --- | --- | --- | --- | --- |
| 12（默认，空载） | 30.46 s | 18.51 s | **8.52 GiB**（9,145,286,656 B） | 51.78 s | 224.2 s |
| **4（部署机核数）** | **45.03 s** | **21.48 s** | **8.46 GiB**（9,082,699,776 B） | **69.25 s** | 174.3 s |
| **2** | **72.78 s** | **27.17 s** | **8.71 GiB**（9,356,509,184 B） | **102.62 s** | 170.4 s |

三档同形状、同二进制、同 K=8 批，全部 `verify` 正例 true / 负例 false、calldata 452 B 逐字一致。

**判定：限核不省内存**（8.52 → 8.46 → **8.71** GiB，2 线程反而最高；三档差 <3%，属 run 间噪声），
只把墙钟 51.8 s → 69.3 s → 102.6 s 换慢（CPU 总量 224 → 174 → 170 s：并行少了反而省 CPU 开销）。
⇒ **`RootCircuit` 这条形状的内存需求就是 ~8.5 GiB，与核数无关**，
"4 核机排队跑就能塞下"这条路被实测否掉；8 GB 上跑不了，**任何**Groth16 包裹腿都跑不了
（`sub_n=1` 7.96 GiB、`RootCircuit` 8.46 GiB），要么把包裹挪到 ≥16 GB 的专用机，
要么走"不包裹、直接上 STARK 终证"的路线。机制解释（**未实测，属推断**）：峰值由
setup 阶段一次性物化的 **FFT 域 + ProvingKey** 主导，per-thread scratch 不是大头。
**给部署机的时间口径**：4 线程空载 69.3 s/批是**乐观下界**（那台机上还要和 texas/poster 抢核，
参 §3 的 12 核→4 vCPU 放大比，实际按 1.5–3× 估）。

### 10e. 弹性出证（burst 机跑包裹腿）实测：可行，而且"传 PK"这条路是错的

用户 2026-10-13 提出「换个弹性计算方案，用弹性服务机器出证明」。这条**不需要改任何合约**，
而它的可行性关键不在算力，在**作业形状是否可外包**。本轮为它测了三件事：

| 量 | 实测 | 判定 |
| --- | --- | --- |
| PK 工件大小（`RootCircuit`，压缩序列化） | **702,981,552 B = 670.4 MiB**（与 K 无关） | 比想象中大一个数量级；随镜像分发可行，但冷启动拉 670 MB 不便宜 |
| 同机对测：现场 `seeded_setup` vs 从盘读 PK | setup **57.2 s** ↔ load-pk **246.0 s**（整趟 CPU 258 s ↔ 683 s） | **传 PK 反而慢 4.3×** ⇒ 弹性机的正确姿势是**每次自己跑 setup**，镜像里只放二进制 + 25 MB 的 STARK 产物 |
| 证明可复现性（A=现场 setup 出证，B=读盘 PK 出证） | `proof`/`publics`/`452 B calldata` **逐字节相同** | 出证是**确定性纯函数**（`lib.rs:55/68` 固定种子）⇒ 弹性机可用"重跑 diff"自检，链上那份 VK 不会因为换了机器而拒收 |

慢在哪一步已经定位到函数级：`seeded_setup` 是**并行**的（12 核 258 CPU-s 里 setup 占大头），
而 `deserialize_compressed` 对压缩点**逐点校验且单线程**（700 MB 里有 ~3.5M 个 G1 + ~3.5M 个 G2
点，反序列化多烧了 ~430 CPU-s）。**未验证的优化口子**：`deserialize_compressed_unchecked`
跳过逐点校验，可能把这 246 s 压到读盘量级——但那样工件损坏时不再 fail-closed，
只有链上验证兜底，本轮**没有**测它，别当结论引用。
回归测试：`groth16-wrap/tests/roundtrip.rs::pk_artifact_roundtrip_yields_identical_proof`
（断言往返后 VK 相同 + 证明逐字节相同 + 篡改 fact 被拒）。

> **本轮这两趟跑在残余负载下**（`vm.swapusage` used 7.35/8.19 GB、load average 15–18），
> 所以**绝对秒数不作引用**（同形状的 setup 空载是 30.5 s，这里读到 57.2 s）。
> 相对结论"读盘 PK ≫ 现场 setup"由 CPU 总量 2.6× 支撑，方向稳；要写进 SLA 前需空载复跑。

机制口径顺手校正：上一节"峰值由 FFT 域 + **ProvingKey** 主导"里，PK 那半站不住——
PK 压缩 670 MiB、未压缩 ≈ 1.3 GB，只占 8.5 GiB 峰值的一成多 ⇒ **主导项是 setup/prove 期间的
QAP 与 FFT 域中间量**，不是密钥本身。

**弹性方案的分档结论（把"8 GB 跑不了 Groth16"变成"8 GB 不需要跑 Groth16"）**：

| 路线 | 每批作业数与形状 | 单作业峰值 RAM | 实例档（按 §7 的 ≥3× 纪律） | 要不要改合约 |
| --- | --- | --- | --- | --- |
| **现部署 `settleBatch` + 弹性出 `BatchCircuit` 包裹** | K=8 ⇒ 2 × `sub_n=4`；K=64 ⇒ 16 × `sub_n=4` | **≈20 GiB/个**（§5a） | **≥64 GB**（64 GB 档只能串行跑，K=64 要 16 趟） | **不要**（今天就能落地，零重部署） |
| **`RootCircuit` + 弹性出 1 个常数包裹** | 每批 1 个，大小与 K 无关 | **8.5 GiB** | **≥32 GB**（16 GB 是能跑的底线，余量只有 1.8×） | **要**（新 verifier + `SettleRoot`，且先定 §10c 三条） |
| 弹性跑 STARK 批终证腿（顺带） | 每批 1 个 | 1.79–2.00 GiB（K=8） | 8 GB 就够 ⇒ **这条其实不必外包**，留在现有 4C8G 机上 | 不要 |

两条弹性路线的共同前提（都在代码里，不在云上）：

1. **私钥绝不上弹性机**。弹性作业只读 `run_b/public_outputs.json` + `manifest.json`，
   只写 `root_wrap.json`（或 batch 版产物），签名与广播仍由 poster 在自有机上做。
   `gen-sol-root`/`gen-sol-batch` 本来就不碰密钥，这条边界现在是干净的。
2. ~~**出证必须有超时 + 有界重试**，否则 spot 被回收时 poster 会挂在 `Command::status()` 上~~
   **已落（2026-10-13，原缺口 #89）**：`run_script_bounded()` 单次尝试超时 + 按进程组
   SIGKILL + `spawn_blocking`（§7 第 5 条给了机制、env 名与反向对照证据）。
   走弹性之前它从"该修"升级成"上线前必修"，现在这一项不再是前置阻塞。
3. **批延迟预算要重算**：`max_wait_secs=300` 里要装下 STARK 整趟（实测 23.8 s @K=8）
   \+ 弹性冷启动 + 包裹（69–140 s）+ 广播。**冷启动若超过 ~60 s 就得留一台预热机**，
   否则窗到期就得放宽。
4. **失败降级路径不变**：包裹三次重试耗尽 ⇒ 批死信、成员退回逐手驱动（现行为），
   弹性机挂了不会卡住结算，只丢批压缩。
5. **构建必须锁到生成那份 VK 的依赖版本**：本机 `rustc 1.97.0-nightly (a5c825cd8 2026-04-14)`，
   仓库有两个钉扎（根 `rust-toolchain.toml = nightly-2026-04-15`、
   `proving-tool/rust-toolchain.toml = nightly-2026-01-15`——本来就是两个 workspace），
   `Cargo.lock` 里 `ark-groth16 0.6.0`。弹性镜像里必须
   **`cargo build --locked` 且钉同一 toolchain**；`ark-groth16` 只要换个小版本，
   `generate_random_parameters` 的产物就可能变，**已部署的 verifier 会直接拒收**（这不是理论风险，
   Groth16 的 VK 由 PK 生成过程决定）。
6. **跨架构确定性仍未证**：本轮证的是"同机、走盘 vs 现场 setup ⇒ 证明逐字节相同"。
   macOS/aarch64 → Linux/x86 上同一份源码 + 同一 `Cargo.lock` 是否产出同一份 PK/VK
   **没测过**（域算术是纯整数，理论上应一致，但"理论上应一致"在这份文档里已经被实测打过两次）。
   探针很便宜：在 burst 机上跑 `gen-sol-root --batch-dir <同一份产物> --emit-sol`，
   把 `Groth16VerifierRoot.sol` 与 `root_wrap.json` 的 proof 和 macOS 那份 **md5 对比**；
   一致 ⇒ 弹性机随便换，不一致 ⇒ 包裹腿的"仪式机"必须固定一台（并把 `.sol` 也从那台生成）。
   **2026-10-13 这条已变成可执行判据**：`scripts/elastic-wrap.sh` 在取回产物后强制比对
   弹性机生成的 `Groth16VerifierBatch.sol` 与本文件所依据的**已部署**那份（同 `sub_n` 时
   必须逐字节相同，不等 ⇒ 退出码 7、拒绝安装、拒绝广播；形状不同则点名跳过并警告）。
   但**真 Linux/x86 那一趟仍未跑**——脚本的自检用的是 local 传输 + 仓库真产物当 fixture，
   所以"跨架构"这一维目前只有判据、没有读数。

**落地状态（2026-10-13 路线 A）**：派工链已成型为 `scripts/elastic-wrap.sh` +
`deploy/elastic-wrap.env`（用法与断言见 `docs/MONAD_TESTNET_RUNBOOK.md` §3e）。
自检实测：干净跑 exit 0 + 8 条植入各按预期码被检出（VK 漂移 7 / 产物自相矛盾 6 /
语句被篡改 6 / 语句数 2 / 缺二进制 3 / 挂死超时 4 / 无产物 5 / 校验未过时不许安装）。
`deploy-config-lint.sh` 新增 `--elastic-only` 三项（变量名读取点 / **弹性配置不得含
密钥类变量** / 超时显式给出），全量门 **27 项 PASS**。仍未验的三条已写进 runbook §3e
末尾（真 ssh 腿、真 Linux 出证那一趟、弹性机单元帽）。

### 10b. 链上侧实测 + Monad 投影

本地（foundry，`evm_version=cancun`，EIP-197/196 价，`forge test -vv` 打印）：

| 量 | 本地实测 gas | 出处 |
| --- | --- | --- |
| `Groth16VerifierRoot.verifyProof`（5 publics） | **236,409** | `test_gas_pairingOnly` |
| `SettleRoot.settleRoot` 整调用 | **360,317** | `test_settleRoot_ok_and_state` |
| 外层非预编译分量（四道门 + 3 次 SSTORE + 事件 + 数组拷贝） | **123,908** = 360,317−236,409 | 同一对测量 |
| `GasProbe.pairingOnce`（4 对点） | 183,611 | 本地 EIP-197 = 45k+4×34k ✓ |
| `GasProbe.vkChain(5)` / `(1)` | 43,526 / 11,342 | 本地每信号斜率 ≈8,046（**与 Monad 单价不同，不可混用**） |

Monad 投影（**只用 Monad 已实测的单价**：配对 924,147、每信号 `_mulAdd` 32,446，
`BATCH_GAS_MODEL.md` §1；纯 EVM 那部分用上面本地实测的 123,908 + 12,568）：

```
21,000 (tx 基底) + ≈6,700 (452 B calldata) + 924,147 (配对) + 5×32,446 (五个公开输入)
  + ≈12,568 (verifier 非预编译) + 123,908 (SettleRoot 外层)  ≈  1,250,000 gas/批
```

⇒ **0.127 MON/批**（102 gwei）：

| 批尺寸 | `settleRoot`（本路线） | 现部署 `settleBatch`（`batchN=4`） | 比现部署 |
| --- | --- | --- | --- |
| K=8 | 0.0159 MON/手 | 0.0354 MON/手 | **2.2× 便宜** |
| K=64 | 0.00199 MON/手 | 0.0351 MON/手 | **17.6× 便宜** |

> 唯一还没拿到的数：**Monad 测试网上这笔的真实 `receipt.gasUsed`**。要拿到必须先把
> `Groth16VerifierRoot` + `SettleRoot` 部署上去（上轮同类部署实花 0.179 MON，
> operator 现余 0.641 MON）——这是花用户测试网 gas 的动作，未点头前没做。

### 10c. 实测暴露的两个协议缺口（上链前必须拍板，不是实现细节）

1. **两个 `batch_fact` 不是同一个值。** 批终证电路内算的是
   `poseidon([acc_prev, root_hi, root_lo, k] ‖ 17K 段)`（`stark_final::expected_batch_fact`，
   本轮实测 K=8 = `0x01253ed3…`）；`RootCircuit` 算的是
   `poseidon([aph ‖ 8 词根输出 ‖ acc_prev ‖ hi ‖ lo])`（同一批 = `0x004324a6…`）。
   两者**逐字不同**（驱动把两个都打印了）。`SettleRoot` 把 `accHead` 推进到后者 ⇒
   **`settleRoot` 与 `settleBatch` 的累加链不可混用**，同一批各投一次会分叉出两个链头。
   要么定版 root 侧为唯一累加链，要么让批程序也吸收那个 8 词摘要（改 Cairo 程序 = 换
   program_hash = 三条钉扎同步），不能默认互换。
2. **常数公开输入 = 链上没有逐手台账了。** `SettleBatch` 逐手写 `settledFact[hand_binding]`
   （同一手全局一次性，`SettleBatch.sol:127-131`）；`settleRoot` 的 5 个公开输入里没有 binding ⇒
   **同一手被放进两个不同批次，链上拒不了**，只能靠累加链连续性 + 链下 fact-verify 去重把关。
   这是常数尺寸本身的代价（不是可以调参数补掉的性质）。
3. 附带一条口径待定：驱动默认把 `aph` 取成**批程序哈希**（`0x0397…`，可 `--aph` 覆盖），
   而 `root_circuit.rs` 模块注释里 `aph` 的语义是"终证腿消费的 cairo 验证器程序哈希"
   （`fact-verify` 钉的 `0x744d16d3…`）。上链前必须定一个，因为它进了构造期钉扎。

### 10d. 顺手量到的一个运维风险（与形状无关，现部署也一样）

`test_settleRoot_rejectsTamperedProofPoint` 把证明点 `A[0]` 加 1 后，
`0x08` 静态调用**吃光了转发给它的 gas**（该测试记账 1,024,201,641 gas），最后仍以
`PairingPrecompileFailed` 回退。也就是说**投一个畸形证明的代价不是 ~1.25 M gas，而是整条
gas 上限**。`_pairingCheck` 没有给静态调用设上限（`Groth16VerifierBatch`/`Root` 同一段代码），
所以出证/广播侧**不能盲目重试**——`max_proof_attempts=3` 那类自动重试要配 gas 上限与
"畸形证明先本地校验再上链"的前置门（§7 第 5 条那条无超时缺口正好是同一片区域）。
