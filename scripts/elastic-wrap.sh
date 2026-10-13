#!/usr/bin/env bash
# =============================================================================
# elastic-wrap.sh —— 路线 A：把 Groth16 包裹腿搬到按需弹性大内存机
#
# 背景（docs/PROVING_CAPACITY.md §7a/§10e，全部实测，不是估算）：
#   部署机只有 4 核 8 GB，而包裹腿**任何形状都要 >8 GB**——过渡形状 `BatchCircuit`
#   的内存由"每证明语句数 sub_n"决定（`sub_n=1` 实测 7.96 GiB / 146.3 s，
#   `sub_n=4` ~20 GiB / 573.9 s），常数档 `RootCircuit` 限 4 线程实测仍 8.46 GiB，
#   而且**限核不省内存**（12/4/2 线程 = 8.52/8.46/8.71 GiB）。
#   所以正确拆法不是把 8 GB 机榨干，而是：本机只做 app + STARK 批终证
#   （K=8 实测 1.79–2.00 GiB，不必外包）+ 签名广播，把包裹这一趟搬到大内存机跑完即销。
#   **零合约改动**：现部署的 `Groth16VerifierBatch` + `SettleBatch`（测试网
#   `0xb1825790…` / `0x51e4f40d…`，`maxStatements()=64 / batchN()=4`）原样可用，
#   K=8 ⇒ 2 个 `sub_n=4` 证明，不需要新仪式。
#
# 它把原先四条手工命令里最容易出错的那一段（runbook §3b 的"装载→包裹"）收成一条：
#   1) 本机   scripts/real_batch_statements.py <tier1> <statements.json>   ← 不在本脚本里
#   2) 本脚本 打包 statements.json → 投到弹性机 → 有界跑 gen-sol-batch
#   3) 本脚本 取回三件产物 → **本地 fail-closed 校验**（含跨架构 VK 逐字节比对）→ staging
#   4) 本机   GOLDEN_SOL=<staging>/… scripts/settle_batch_monad.sh          ← 签名广播仍在本地
#
# 三条不可协商的纪律：
#   · **私钥绝不上弹性机**：弹性侧只见 statements.json（公开输入），产物回传后
#     签名与广播仍在本机做（出金腿自签 raw tx 也留在本机）。
#   · **不要传 PK**：PK 压缩后 670 MiB，从盘读回 246 s > 现场 `seeded_setup` 57.2 s
#     （`deserialize_compressed` 逐点校验且单线程，多烧 ~430 CPU-s）⇒ 每次让弹性机
#     自己跑 setup，镜像里只放二进制 + toolchain/Cargo.lock 钉扎。
#   · **换机器不许换 VK**：§10e 第 6 条"跨架构确定性未证"在这里变成可执行判据——
#     同 `sub_n` 下产物 `Groth16VerifierBatch.sol` 必须与仓库里**已部署**那份逐字节
#     相同（setup 是固定种子的确定性纯函数）。不等 ⇒ 退出码 7，不安装、不广播。
#
# 退出码（self-test 按码断言"是哪条咬住的"，而不是只看非零）：
#   0 OK · 2 配置/输入 · 3 远端预检或投递 · 4 出证失败或超时 · 5 产物取回缺失
#   6 产物一致性校验失败 · 7 VK 与已部署那份不一致（跨架构钉扎失败）
#
# 用法：
#   scripts/elastic-wrap.sh --print-config              # 打印被采用的配置与下一步命令
#   ELASTIC_STATEMENTS_JSON=… scripts/elastic-wrap.sh   # 真跑一趟
#   scripts/elastic-wrap.sh --self-test                 # 反向对照（植入违规必须被抓）
#
# 传输：
#   ELASTIC_TRANSPORT=ssh   生产形态（默认）。需 ELASTIC_SSH_TARGET=user@host，
#                           远端要有 release 版 gen-sol-batch + 钉扎的 toolchain。
#   ELASTIC_TRANSPORT=local 演练/自检形态："远端"=本机另一个目录，生产者可用
#                           ELASTIC_PRODUCER_CMD 换成桩，不要求本机跑得动大形状。
# =============================================================================
set -uo pipefail
cd "$(dirname "$0")/.."
PY="${PYTHON_BIN:-/usr/bin/python3}"

# ---- 配置（全 env；--print-config 报的是**被采用的值**，不是手写的理由）----
TRANSPORT="${ELASTIC_TRANSPORT:-ssh}"
SUB_N="${ELASTIC_SUB_N:-4}"
SUB_COUNT="${ELASTIC_SUB_COUNT:-1}"
STATEMENTS="${ELASTIC_STATEMENTS_JSON:-}"
SSH_TARGET="${ELASTIC_SSH_TARGET:-}"
REMOTE_REPO="${ELASTIC_REMOTE_REPO:-/opt/proof-play}"
REMOTE_WORK="${ELASTIC_REMOTE_WORK:-/var/tmp/elastic-wrap}"
REMOTE_BIN="${ELASTIC_BIN:-$REMOTE_REPO/target/release/gen-sol-batch}"
EXPECTED_REV="${ELASTIC_EXPECTED_REV:-}"
# `sub_n=4 --sub-count 1` 串行实测 573.9 s ⇒ 缺省 1800 s ≈ 3×；生产 K=8 那一格是
# `--sub-count 2`（两趟串行 ~1,150 s），按 3600 s 配。
PROVE_TIMEOUT="${ELASTIC_PROVE_TIMEOUT_SECS:-1800}"
# 投递单独一档：statements.json 是 KB 级，卡在这里只可能是网络/主机不通，
# 不该动用出证的预算去等它。
SHIP_TIMEOUT="${ELASTIC_SHIP_TIMEOUT_SECS:-120}"
# 弹性机内存底线（KiB，读 /proc/meminfo 的 MemAvailable）。sub_n=4 峰值 ~20 GiB，
# 按 §7 的"≥3× 余量"纪律 ⇒ 缺省 40 GiB 可用。
MIN_AVAIL_KIB="${ELASTIC_MIN_AVAIL_KIB:-41943040}"
STAGE_DIR="${ELASTIC_STAGE_DIR:-}"
REFERENCE_SOL="${ELASTIC_REFERENCE_SOL:-contracts/monad/src/Groth16VerifierBatch.sol}"
PARALLEL=""; [[ "${ELASTIC_PARALLEL:-0}" == "1" ]] && PARALLEL="--parallel"
PRODUCER_CMD="${ELASTIC_PRODUCER_CMD:-}"
INSTALL="${ELASTIC_INSTALL:-0}"
INSTALL_DIR="${ELASTIC_INSTALL_DIR:-contracts/monad}"

say() { echo "[elastic-wrap] $*"; }
die() { local rc="$1"; shift; echo "[elastic-wrap] FATAL(rc=$rc): $*" >&2; exit "$rc"; }

# ---- 有界执行：没有 coreutils `timeout` 时的自管退路（macOS 开发机）----
run_bounded() { # <secs> <命令字符串>；超时返回 124（与 timeout 同码）
  local secs="$1" cmd="$2"
  if command -v timeout >/dev/null 2>&1; then timeout -k 30 "$secs" bash -c "$cmd"; return $?; fi
  if command -v gtimeout >/dev/null 2>&1; then gtimeout -k 30 "$secs" bash -c "$cmd"; return $?; fi
  local start=$SECONDS
  bash -c "$cmd" & local p=$!
  while kill -0 "$p" 2>/dev/null; do
    if (( SECONDS - start >= secs )); then
      kill -TERM "$p" 2>/dev/null; sleep 1; kill -KILL "$p" 2>/dev/null
      wait "$p" 2>/dev/null
      return 124
    fi
    sleep 0.2
  done
  wait "$p"; return $?
}

# ---- 自检：植入违规必须被抓（每例只破一件事）----
#  fixture 全部从仓库里**已部署**的那份金向量派生（WrapBatchGolden.json 的
#  program_hash / hand_bindings / facts），所以"干净跑"是拿真形状验链路本身，
#  不需要一台 64 GB 的机，也不需要真出证。
if [[ "${1:-}" == "--self-test" ]]; then
  FIX="$(mktemp -d -t elastic-wrap)"
  mkdir -p "$FIX/remote" "$FIX/bin" "$FIX/install/src" "$FIX/install/test"
  # 占位"弹性机二进制"：自检里它只被预检的 test -x 摸一下，真正干活的是桩生产者。
  printf '#!/bin/sh\nexit 0\n' > "$FIX/bin/gen-sol-batch"; chmod +x "$FIX/bin/gen-sol-batch"

  # 由已部署金向量造 statements.json（17 词段：[0]=16 前缀、[1]=MAGIC、[5]=binding）
  "$PY" - "$FIX/statements.json" <<'PYFIX'
import json, sys
g = json.load(open("contracts/monad/test/WrapBatchGolden.json"))
hands = []
for i, (b, f) in enumerate(zip(g["hand_bindings"], g["facts"])):
    seg = ["0x10", "0x5350324d5f4f4b",              # 长度前缀 16 + 'SP2M_OK'
           "0x1", "0x2", "0x9",                      # hand_id / registered_digest / n_expected
           b] + [f"0x{100+j}" for j in range(9)] + ["0x10", "0x11"]  # cm_0..cm_8 / total / action
    assert seg[5] == b and len(seg) == 17, seg
    hands.append({"hand_binding": b, "fact": f, "output": seg})
json.dump({"program_hash": g["program_hash"], "hands": hands}, open(sys.argv[1], "w"))
print(f"fixture statements: {len(hands)} 手，program_hash={g['program_hash'][:10]}…")
PYFIX

  # ---- 生产者桩：产物写进 $ELASTIC_OUT（RUN 脚本用 env 把出证目录交给它）----
  printf '%s\n' 'set -e' \
    'cp contracts/monad/src/Groth16VerifierBatch.sol "$ELASTIC_OUT/contracts/monad/src/"' \
    'cp contracts/monad/test/WrapBatchGolden.sol "$ELASTIC_OUT/contracts/monad/test/"' \
    'cp contracts/monad/test/WrapBatchGolden.json "$ELASTIC_OUT/contracts/monad/test/"' \
    > "$FIX/stub_clean.sh"
  chmod +x "$FIX/stub_clean.sh"

  # 改名值篡改器：按**常量名**定位再翻最后一个 hex，比按行号/第几个 hex 稳
  printf '%s\n' 'import re, sys' 'path, name = sys.argv[1], sys.argv[2]' 's = open(path).read()' \
    'm = re.search("(" + name + r"\s*=\s*0x)([0-9a-fA-F]{64})", s)' \
    'if not m:' '    sys.exit(f"{name} 在 {path} 里找不到（桩植入失败 ⇒ 自检结论无效）")' \
    'v = m.group(2)' 'tail = "0" if v[-1] != "0" else "1"' \
    'open(path, "w").write(s[:m.end(2) - 1] + tail + s[m.end(2):])' \
    'print(f"mutated {name} in {path}")' > "$FIX/mutate.py"

  # JSON 侧同构篡改器（验"产物↔语句"那条比对：发过去的语句被改一个 fact）
  printf '%s\n' 'import json, sys' 'p = sys.argv[1]' 'd = json.load(open(p))' \
    'f = d["hands"][0]["fact"]' 'd["hands"][0]["fact"] = "0x" + ("0" if f[2] != "0" else "1") + f[3:]' \
    'json.dump(d, open(p, "w"))' 'print("tampered statements facts[0]")' > "$FIX/tamper_stmt.py"

  # 三个植入桩 = 干净桩 + 一次单点篡改（每例只破一件事）
  cp "$FIX/stub_clean.sh" "$FIX/stub_vk.sh"
  printf '%s\n' '"$PY_BIN" "$MUTATE_PY" "$ELASTIC_OUT/contracts/monad/src/Groth16VerifierBatch.sol" VK_ALPHA1_X' >> "$FIX/stub_vk.sh"
  cp "$FIX/stub_clean.sh" "$FIX/stub_fact.sh"
  printf '%s\n' '"$PY_BIN" "$MUTATE_PY" "$ELASTIC_OUT/contracts/monad/test/WrapBatchGolden.sol" FACT0' >> "$FIX/stub_fact.sh"

  base_env=(ELASTIC_TRANSPORT=local
            ELASTIC_STATEMENTS_JSON="$FIX/statements.json"
            ELASTIC_SUB_N=4 ELASTIC_SUB_COUNT=1
            ELASTIC_REMOTE_WORK="$FIX/remote"
            ELASTIC_BIN="$FIX/bin/gen-sol-batch"
            ELASTIC_MIN_AVAIL_KIB=1
            ELASTIC_REFERENCE_SOL=contracts/monad/src/Groth16VerifierBatch.sol
            ELASTIC_STAGE_DIR="$FIX/stage"
            PY_BIN="$PY" MUTATE_PY="$FIX/mutate.py")

  rc_of() { local want="$1" label="$2"; shift 2
    local got=0
    env "${base_env[@]}" "$@" bash scripts/elastic-wrap.sh >"$FIX/log" 2>&1 || got=$?
    if [[ "$got" != "$want" ]]; then
      echo "  FAIL self-test: $label —— 期望 exit=$want 实得 $got" >&2
      tail -25 "$FIX/log" >&2
      exit 1
    fi
    echo "  PASS self-test: $label（exit=$want）"
  }

  # ⓪ 干净跑必须 PASS——否则后面每一条"检出"都可能只是"什么都通不过"
  rc_of 0 "干净跑：投递→桩出证→取回→一致性校验→VK 与已部署那份逐字节相同" \
        ELASTIC_PRODUCER_CMD="$FIX/stub_clean.sh"

  # ① VK 漂一个 hex（= 弹性机依赖/toolchain 与生成已部署 VK 时不同）⇒ 必须是 7
  rc_of 7 "产物 Groth16VerifierBatch.sol 的 VK 被改一个 hex ⇒ 跨架构钉扎必须拦" \
        ELASTIC_PRODUCER_CMD="$FIX/stub_vk.sh"

  # ② 只破 .sol 的 FACT0（.json 不动 ⇒ 两个产物自相矛盾）⇒ 一致性必须是 6，不是 7
  rc_of 6 "WrapBatchGolden.sol 的 FACT0 与 .json 不符 ⇒ 产物内部一致性必须拦" \
        ELASTIC_PRODUCER_CMD="$FIX/stub_fact.sh"

  # ③ 发过去的语句被改一个 fact ⇒ 产物↔语句比对必须拦（这条不是 VK 的事）
  cp "$FIX/statements.json" "$FIX/statements_bad.json"
  "$PY" "$FIX/tamper_stmt.py" "$FIX/statements_bad.json" >/dev/null
  rc_of 6 "statements 的 facts[0] 与产物不符 ⇒ 必须判成跑错批而不是静默放过" \
        ELASTIC_PRODUCER_CMD="$FIX/stub_clean.sh" \
        ELASTIC_STATEMENTS_JSON="$FIX/statements_bad.json"

  # ④ 语句数与请求形状不符（4 手段却按 sub_count=2 派工）⇒ 输入侧必须是 2
  rc_of 2 "statements 只有 4 手却按 total=8 派工 ⇒ 输入侧必须挡住" \
        ELASTIC_PRODUCER_CMD="$FIX/stub_clean.sh" ELASTIC_SUB_COUNT=2

  # ⑤ 弹性机上没有出证二进制 ⇒ 预检必须是 3（挡在花钱之前）
  rc_of 3 "远端二进制不存在 ⇒ 预检必须挡住" \
        ELASTIC_BIN="$FIX/nonexistent-gen-sol-batch" \
        ELASTIC_PRODUCER_CMD="$FIX/stub_clean.sh"

  # ⑥ 生产者挂死 ⇒ 有界超时必须是 4（spot 被回收的形态）
  rc_of 4 "出证挂死 ⇒ 超时必须终止并点名本地兜底" \
        ELASTIC_PRODUCER_CMD="exec sleep 60" ELASTIC_PROVE_TIMEOUT_SECS=1

  # ⑦ 出证"成功"但一个产物都没写 ⇒ 取回必须是 5
  rc_of 5 "生产者退出 0 却没有产物 ⇒ 取回步骤必须挡住" \
        ELASTIC_PRODUCER_CMD="true"

  # ⑧ 校验没过时**不许**安装：VK 漂移 + ELASTIC_INSTALL=1 ⇒ 退出 7 且目标文件
  #    必须仍与仓库原样逐字节相同（这条是"防线会不会自己覆盖部署资产"的对照）
  cp contracts/monad/src/Groth16VerifierBatch.sol "$FIX/install/src/Groth16VerifierBatch.sol"
  cp contracts/monad/test/WrapBatchGolden.sol "$FIX/install/test/WrapBatchGolden.sol"
  cp contracts/monad/test/WrapBatchGolden.json "$FIX/install/test/WrapBatchGolden.json"
  rc_of 7 "VK 漂移 + ELASTIC_INSTALL=1 ⇒ 必须失败退出" \
        ELASTIC_INSTALL=1 ELASTIC_INSTALL_DIR="$FIX/install" \
        ELASTIC_PRODUCER_CMD="$FIX/stub_vk.sh"
  if cmp -s "$FIX/install/src/Groth16VerifierBatch.sol" contracts/monad/src/Groth16VerifierBatch.sol; then
    echo "  PASS self-test: 校验未过时部署资产没被覆盖（install 目标仍与仓库逐字节相同）"
  else
    echo "  FAIL self-test: 校验未过却把产物装进了 $FIX/install —— 安装腿的防线失效" >&2
    exit 1
  fi

  rm -rf "$FIX"
  echo "  PASS self-test: 干净跑 + 8 条植入各按预期码退出（VK 漂移 7 / 产物自相矛盾 6 /"
  echo "        语句被篡改 6 / 语句数 2 / 缺二进制 3 / 挂死超时 4 / 无产物 5），"
  echo "        且校验未过时安装腿不动仓库"
  exit 0
fi

# ---- 配置校验 ----
[[ "$SUB_N" =~ ^[0-9]+$ && "$SUB_COUNT" =~ ^[0-9]+$ ]] \
  || die 2 "ELASTIC_SUB_N/SUB_COUNT 必须是整数（读到 $SUB_N/$SUB_COUNT）"
(( (SUB_N & (SUB_N-1)) == 0 && (SUB_COUNT & (SUB_COUNT-1)) == 0 )) \
  || die 2 "sub_n 与 sub_count 须为 2 的幂（与 gen-sol-batch 同口径）"
(( SUB_N * SUB_COUNT <= 64 )) || die 2 "语句总数 $((SUB_N*SUB_COUNT)) > 64（方案口径）"
[[ "$PROVE_TIMEOUT" =~ ^[0-9]+$ && "$PROVE_TIMEOUT" -gt 0 ]] \
  || die 2 "ELASTIC_PROVE_TIMEOUT_SECS=$PROVE_TIMEOUT 必须是正整数（弹性作业不许无界等待）"
[[ "$SHIP_TIMEOUT" =~ ^[0-9]+$ && "$SHIP_TIMEOUT" -gt 0 ]] \
  || die 2 "ELASTIC_SHIP_TIMEOUT_SECS=$SHIP_TIMEOUT 必须是正整数"
case "$TRANSPORT" in
  ssh)   [[ -n "$SSH_TARGET" ]] || die 2 "TRANSPORT=ssh 必须给 ELASTIC_SSH_TARGET=user@host（演练用 ELASTIC_TRANSPORT=local）" ;;
  local) ;;
  *)     die 2 "ELASTIC_TRANSPORT 只认 ssh|local，读到 $TRANSPORT" ;;
esac
[[ -z "$PRODUCER_CMD" || "$TRANSPORT" == "local" ]] \
  || die 2 "ELASTIC_PRODUCER_CMD 是桩替换口，只在 TRANSPORT=local 下允许（生产不许把出证换成假的）"

TOTAL=$((SUB_N * SUB_COUNT))
RUN_ID="$(date -u +%Y%m%dT%H%M%SZ)-$$"
[[ -n "$STAGE_DIR" ]] || STAGE_DIR="/tmp/elastic-wrap/$RUN_ID"
mkdir -p "$STAGE_DIR/out/contracts/monad/src" "$STAGE_DIR/out/contracts/monad/test" \
  || die 2 "建 staging 目录失败: $STAGE_DIR"
IN_DIR="$STAGE_DIR/input"; mkdir -p "$IN_DIR/payload"
REMOTE_IN="$REMOTE_WORK/$RUN_ID/in"
REMOTE_OUT="$REMOTE_WORK/$RUN_ID/out"
TARBALL="$IN_DIR/bundle.tgz"

if [[ "${1:-}" == "--print-config" ]]; then
  cat <<EOF
transport     = $TRANSPORT
statements    = ${STATEMENTS:-（未设置）}  (须 $TOTAL 手段)
shape         = sub_n=$SUB_N sub_count=$SUB_COUNT total=$TOTAL parallel='${PARALLEL:-串行}'
remote        = target='${SSH_TARGET:-（local 无）}' repo=$REMOTE_REPO bin=$REMOTE_BIN
                in=$REMOTE_IN out=$REMOTE_OUT
timeouts      = prove=${PROVE_TIMEOUT}s ship=${SHIP_TIMEOUT}s
内存底线      = MemAvailable ≥ ${MIN_AVAIL_KIB} KiB
staging       = $STAGE_DIR
VK 对照       = $REFERENCE_SOL（只有同 sub_n 才检；形状不同则点名跳过，不假绿）
install       = $INSTALL → $INSTALL_DIR
出证成功后的接回命令：
  GOLDEN_SOL=$STAGE_DIR/out/contracts/monad/test/WrapBatchGolden.sol \\
    DRY=1 scripts/settle_batch_monad.sh
EOF
  exit 0
fi

[[ -n "$STATEMENTS" && -f "$STATEMENTS" ]] \
  || die 2 "ELASTIC_STATEMENTS_JSON 必须指向 real_batch_statements.py 的产物（当前: ${STATEMENTS:-未设置}）"

# ---- 输入侧 fail-closed ----
# 宽松判定的后果不是报错而是"看起来对"：段形状不符 ⇒ gen-sol-batch 那边按形状建
# 电路后 keccak 根与 manifest 不符；binding 错位 ⇒ 链上写错 settledFact 槽位。
"$PY" - "$STATEMENTS" "$TOTAL" <<'PYIN' || die 2 "statements.json 未通过输入侧校验"
import json, sys
path, total = sys.argv[1], int(sys.argv[2])
d = json.load(open(path))
MAGIC = 0x5350324D5F4F4B
hands = d.get("hands") or []
if len(hands) != total:
    sys.exit(f"语句数 {len(hands)} != sub_n×sub_count = {total}（先按批尺寸装载再派工）")
ph = d.get("program_hash", "")
if not (isinstance(ph, str) and len(ph) == 66 and ph.startswith("0x")):
    sys.exit(f"program_hash 形状不符: {ph!r}")
for i, h in enumerate(hands):
    out = [int(x, 16) if isinstance(x, str) else int(x) for x in h.get("output", [])]
    if len(out) != 17:
        sys.exit(f"hand {i}: 段长 {len(out)} != 17（17 词迁移后 gen-sol-batch 必失败）")
    if out[0] != 16:
        sys.exit(f"hand {i}: 段首词 {out[0]} != 16")
    if out[1] != MAGIC:
        sys.exit(f"hand {i}: output[1] 不是 MAGIC 'SP2M_OK'")
    if out[5] != int(h["hand_binding"], 16):
        sys.exit(f"hand {i}: output[5] 与 hand_binding 不符（绑定错位）")
    if not (isinstance(h.get("fact"), str) and len(h["fact"]) == 66):
        sys.exit(f"hand {i}: fact 形状不符")
if len({h["hand_binding"] for h in hands}) != total:
    sys.exit("hand_binding 有重复（同一手进了两个槽位，链上 DuplicateBinding）")
print(f"[elastic-wrap] 输入校验 OK：{total} 手，program_hash={ph[:10]}…")
PYIN

SHAFN="$(command -v sha256sum >/dev/null 2>&1 && echo sha256sum || echo 'shasum -a 256')"
cp "$STATEMENTS" "$IN_DIR/payload/statements.json" || die 3 "复制 statements 失败"
COPYFILE_DISABLE=1 tar czf "$TARBALL" -C "$IN_DIR/payload" statements.json || die 3 "打包失败"
TAR_SHA="$(eval "$SHAFN" "$TARBALL" | awk '{print $1}')"
TAR_BYTES="$(wc -c <"$TARBALL" | tr -d ' ')"
STMT_SHA="$(eval "$SHAFN" "$STATEMENTS" | awk '{print $1}')"
say "bundle ${TAR_BYTES} B / sha256=$TAR_SHA（只含 statements.json：不含 PK、不含私钥、不含 STARK 证明体）"

# ---- 远端传输的两个出口 ----
run_remote() { # <脚本文件> <档位超时>
  local f="$1" tmo="$2"
  case "$TRANSPORT" in
    ssh) run_bounded "$tmo" "ssh -o BatchMode=yes -o ConnectTimeout=15 '$SSH_TARGET' 'bash -s' < '$f'"; return $? ;;
    local) run_bounded "$tmo" "bash '$f'"; return $? ;;
  esac
}
copy_to()   { case "$TRANSPORT" in ssh) scp -o BatchMode=yes -q "$1" "$SSH_TARGET:$2";; local) cp "$1" "$2";; esac; }
copy_from() { case "$TRANSPORT" in ssh) scp -o BatchMode=yes -q "$SSH_TARGET:$1" "$2";; local) cp "$1" "$2";; esac; }

# ---- ① 远端预检：在花钱之前把三条挡住 ----
# sub_n=4 那一趟要 ~10 分钟与 20 GiB；预检漏一条就是白跑一趟弹性机（spot 还照收费）。
PREF="$STAGE_DIR/preflight.sh"
cat > "$PREF" <<EOF
set -e
test -x '$REMOTE_BIN' || { echo "error: 弹性机上没有可执行的出证二进制: $REMOTE_BIN"; exit 31; }
if [ -d '$REMOTE_REPO/.git' ]; then
  rev=\$(git -C '$REMOTE_REPO' rev-parse HEAD)
  if [ -n '$EXPECTED_REV' ] && [ "\$rev" != '$EXPECTED_REV' ]; then
    echo "error: 弹性机 rev \$rev != 钉扎 $EXPECTED_REV"
    echo "       —— ark-groth16 换个小版本 PK/VK 就变，已部署的 verifier 会直接拒收"
    exit 32
  fi
  echo "remote_rev=\$rev${EXPECTED_REV:+（已核对钉扎）}"
else
  # 要求核对钉扎却核不了 ⇒ 不能派工：这条比"rev 不符"更阴，因为机器上可能压根
  # 没有源码树，跑的是谁什么时候编的二进制没人知道。
  if [ -n '$EXPECTED_REV' ]; then
    echo "error: 给了 ELASTIC_EXPECTED_REV 但 $REMOTE_REPO 不是 git 树 ⇒ 弹性机的依赖来源无法核对"
    exit 32
  fi
  echo "remote_rev=（$REMOTE_REPO 不是 git 树，未核对钉扎）"
fi
avail=\$(awk '/MemAvailable/{print \$2}' /proc/meminfo 2>/dev/null || echo 0)
if [ "\${avail:-0}" -eq 0 ]; then
  echo "remote_mem_available_kib=（读不到 /proc/meminfo，非 Linux 演练形态：内存底线未核）"
elif [ "\$avail" -lt '$MIN_AVAIL_KIB' ]; then
  echo "error: MemAvailable \${avail}KiB < 底线 $MIN_AVAIL_KIB KiB（sub_n=$SUB_N 峰值 ~20 GiB，按 ≥3× 余量配机）"
  exit 33
else
  echo "remote_mem_available_kib=\$avail"
fi
mkdir -p '$REMOTE_IN' '$REMOTE_OUT'
echo "remote_dirs_ok=1"
EOF
run_remote "$PREF" "$SHIP_TIMEOUT" || die 3 "弹性机预检未通过（二进制 / rev 钉扎 / 内存底线 三条之一）"

# ---- ② 投递 + 落点校验（sha256 必须在远端复核，别信"scp 没报错"）----
copy_to "$TARBALL" "$REMOTE_WORK/bundle-$RUN_ID.tgz" || die 3 "投递失败（网络/主机不可达）"
SHIP="$STAGE_DIR/ship.sh"
cat > "$SHIP" <<EOF
set -e
cd '$REMOTE_WORK'
# 哈希命令在**弹性机侧**现取：本机是 macOS（shasum -a 256）而弹性机是 Linux
# （sha256sum），把本机的命令抄过去会在远端找不到命令，然后报成"校验失败"。
if command -v sha256sum >/dev/null 2>&1; then SH=sha256sum; else SH="shasum -a 256"; fi
echo '$TAR_SHA  bundle-$RUN_ID.tgz' | \$SH -c - \\
  || { echo 'error: 弹性机上的 bundle sha256 与本机不一致（传输被截断，或远端目录撞了 RUN_ID）'; exit 41; }
tar xzf bundle-$RUN_ID.tgz -C '$REMOTE_IN'
ls -l '$REMOTE_IN/statements.json'
EOF
run_remote "$SHIP" "$SHIP_TIMEOUT" || die 3 "投递后在弹性机上校验/解包失败"

# ---- ③ 出证（有界）----
# 真实生产者 = 远端 gen-sol-batch；local 模式可换桩（self-test 用它注入违规产物）。
if [[ -n "$PRODUCER_CMD" ]]; then
  # 桩/自定义生产者：出证目录经 env 交给它（$ELASTIC_OUT / $ELASTIC_IN /
  # $ELASTIC_STMTS），省得在命令串里做路径模板替换——上一版那样写，引号嵌套
  # 三层之后没人能读懂，也测不出自己到底替换了什么。
  RUN="$STAGE_DIR/prove.sh"
  {
    echo 'set -e'
    echo "export ELASTIC_OUT='$REMOTE_OUT' ELASTIC_IN='$REMOTE_IN' ELASTIC_STMTS='$REMOTE_IN/statements.json'"
    echo 'mkdir -p "$ELASTIC_OUT/contracts/monad/src" "$ELASTIC_OUT/contracts/monad/test"'
    printf '%s\n' "$PRODUCER_CMD"
  } > "$RUN"
  PROVE_SLACK=5
else
  RUN="$STAGE_DIR/prove.sh"
  {
    echo 'set -e'
    echo "command -v timeout >/dev/null 2>&1 || { echo 'error: 弹性机上没有 coreutils timeout：出证必须能被有界终止'; exit 42; }"
    printf 'WRAP_ZCHAIN_DIR=%s timeout -k 30 %s %s --sub-n %s --sub-count %s --statements-json %s %s\n' \
      "'$REMOTE_OUT'" "$PROVE_TIMEOUT" "'$REMOTE_BIN'" "$SUB_N" "$SUB_COUNT" \
      "'$REMOTE_IN/statements.json'" "$PARALLEL"
  } > "$RUN"
  # 生产形态：远端自己有 timeout，本地这层只是"ssh 通道挂死"的兜底，
  # 所以留 +120 s 让远端那一档先咬。
  PROVE_SLACK=120
fi
say "出证开始：sub_n=$SUB_N sub_count=$SUB_COUNT total=$TOTAL 上限 ${PROVE_TIMEOUT}s parallel='${PARALLEL:-no}'"
T0=$SECONDS
# tee 到本机日志：弹性侧的 stdout 是唯一能事后回答"那趟到底卡在哪一步"的东西
# （setup 还是 prove、约束数、OOM 前的最后一条）。
# 状态从 ${PIPESTATUS[0]} 取而不是 $?——`if ! cmd; then rc=$?` 里的 $? 是**取反后**
# 的条件状态（永远 0），上一版就是这么把"出证失败"报成 "rc=0" 的。
run_remote "$RUN" "$((PROVE_TIMEOUT + PROVE_SLACK))" 2>&1 | tee "$STAGE_DIR/prove.log"
rc="${PIPESTATUS[0]}"
if [[ "$rc" != 0 ]]; then
  say "prove.log 尾 15 行："
  tail -15 "$STAGE_DIR/prove.log"
  # 本地兜底超时（124）与远端 timeout 是两回事：前者说明 **ssh 通道挂死**或远端
  # 根本没有 coreutils timeout，后者才是出证真的跑不完。两种处置不同，必须分开报。
  if [[ "$rc" == "124" ]]; then
    die 4 "弹性出证被本地兜底超时终止（$((PROVE_TIMEOUT + PROVE_SLACK))s）——远端 timeout 没兜住或 ssh 通道挂死"
  fi
  die 4 "弹性出证失败（rc=$rc）"
fi
WALL=$((SECONDS - T0))
say "弹性出证耗时 ${WALL}s（上限 ${PROVE_TIMEOUT}s）"

# ---- ④ 取回三件产物 ----
GEN_SOL="$REMOTE_OUT/contracts/monad/src/Groth16VerifierBatch.sol"
GOLD_SOL="$REMOTE_OUT/contracts/monad/test/WrapBatchGolden.sol"
GOLD_JSON="$REMOTE_OUT/contracts/monad/test/WrapBatchGolden.json"
for f in "$GEN_SOL" "$GOLD_SOL" "$GOLD_JSON"; do
  name="$(basename "$f")"
  copy_from "$f" "$STAGE_DIR/out/contracts/monad/$(basename "$(dirname "$f")")/$name" \
    || die 5 "产物取回失败: $f"
  [[ -s "$STAGE_DIR/out/contracts/monad/$(basename "$(dirname "$f")")/$name" ]] \
    || die 5 "产物是空文件: $name（弹性机没写完就退出，不能用）"
done
say "三件产物已落 $STAGE_DIR/out/contracts/monad/{src,test}"

# ---- ⑤ 本地 fail-closed 一致性校验 ----
# 两道校验各自防不同的坏：
#   (a) 产物 ↔ 我们发过去的语句必须逐手对得上（防"跑错批/串了目录"）；
#   (b) 产物 ↔ 仓库里**已部署**那份 .sol 在**同 sub_n** 下必须逐字节相同
#       （防"弹性机依赖飘了 ⇒ 生成另一个 VK"，这条同时就是跨架构确定性的探针）。
"$PY" - "$STAGE_DIR/out/contracts/monad" "$STATEMENTS" "$SUB_N" "$SUB_COUNT" <<'PYV' || die 6 "产物一致性校验失败"
import json, re, sys
root, stmt_path, sub_n, sub_count = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
total = sub_n * sub_count
sol = open(f"{root}/test/WrapBatchGolden.sol").read()
gen = json.load(open(f"{root}/test/WrapBatchGolden.json"))
st = json.load(open(stmt_path))

def const(name, text=sol):
    m = re.search(rf'{name}\s*=\s*(0x[0-9a-fA-F]+|\d+)\s*;', text)
    if not m:
        sys.exit(f"{name} 读不到（WrapBatchGolden.sol 形状漂移，产物不是本 CLI 生成的）")
    return m.group(1)

for name, want in (("SUB_N", str(sub_n)), ("SUB_COUNT", str(sub_count)),
                   ("TOTAL_STATEMENTS", str(total))):
    got = const(name)
    if got != want:
        sys.exit(f"产物里 {name}={got} != 请求 {want}（拿错批了）")

if int(gen["batch_n"]) != sub_n:
    sys.exit(f"json batch_n={gen['batch_n']} != sub_n={sub_n}")
if len(gen["proofs"]) != sub_count:
    sys.exit(f"proofs {len(gen['proofs'])} != sub_count={sub_count}")
for i, pb in enumerate(gen["publics"]):
    if len(pb) != 2 * sub_n + 1:
        sys.exit(f"publics[{i}] 长度 {len(pb)} != 2·sub_n+1 = {2*sub_n+1}")

# (a) 产物 ↔ 语句：program_hash 与逐手 binding/fact 必须与发过去的一致
want = {h["hand_binding"].lower(): h["fact"].lower() for h in st["hands"]}
if len(want) != total:
    sys.exit(f"语句去重后只有 {len(want)} 条（应有 {total}）")
got = {b.lower(): f.lower() for b, f in zip(gen["hand_bindings"], gen["facts"])}
if set(got) != set(want):
    sys.exit(f"binding 集合不符：产物多 {sorted(set(got)-set(want))[:1]} / 少 {sorted(set(want)-set(got))[:1]}")
bad = [b for b in got if got[b] != want[b]]
if bad:
    sys.exit(f"fact 与语句不符：{bad[:2]}（产物描述的语句面 ≠ 我们发过去的那批）")
if const("PROGRAM_HASH") != st["program_hash"]:
    sys.exit("program_hash 不符：产物的批程序哈希 ≠ statements.json 的")

# (a′) 两个产物之间也不许自相矛盾（.sol 是广播腿读的，.json 是离线对拍读的）
sol_facts = [const(f"FACT{i}").lower() for i in range(total)]
if sol_facts != [f.lower() for f in gen["facts"]]:
    sys.exit("WrapBatchGolden.sol 的 FACT{i} 序列与 .json 的 facts 不一致")
sol_hbs = [const(f"HB{i}").lower() for i in range(total)]
if sol_hbs != [b.lower() for b in gen["hand_bindings"]]:
    sys.exit("WrapBatchGolden.sol 的 HB{i} 序列与 .json 的 hand_bindings 不一致")
if const("KECCAK_ROOT").lower() != gen["keccak_root"].lower():
    sys.exit("WrapBatchGolden.sol 与 .json 的 keccak 根不一致")
print(f"产物一致性 OK：{total} 语句 / {sub_count} 证明 / publics {2*sub_n+1} 长 / keccak {const('KECCAK_ROOT')[:10]}…")
PYV

# (b) VK 钉扎：同 sub_n 才可比；不同形状**点名跳过**而不是当通过
REF_SUB_N="$(sed -n 's/.*internal constant SUB_N = \([0-9]\{1,\}\);.*/\1/p' "$REFERENCE_SOL" 2>/dev/null | head -1)"
if [[ -z "$REF_SUB_N" ]]; then
  die 6 "对照件 $REFERENCE_SOL 里读不到 SUB_N（VK 钉扎没法做，别绕过这一步）"
elif [[ "$REF_SUB_N" != "$SUB_N" ]]; then
  say "WARN: 跳过 VK 逐字节比对——已部署那份是 sub_n=$REF_SUB_N，本次请求 sub_n=$SUB_N。"
  say "      这趟产物**不能**直接喂现部署的 verifier；要么按已部署形状出证，要么重新做一次部署。"
  VK_VERDICT="skipped-shape-mismatch"
else
  REF_SHA="$(eval "$SHAFN" "$REFERENCE_SOL" | awk '{print $1}')"
  GOT_SHA="$(eval "$SHAFN" "$STAGE_DIR/out/contracts/monad/src/Groth16VerifierBatch.sol" | awk '{print $1}')"
  VK_VERDICT="mismatch"
  if [[ "$REF_SHA" == "$GOT_SHA" ]]; then
    VK_VERDICT="identical"
    say "VK 钉扎通过：弹性机产物与已部署那份逐字节相同（sha256=${GOT_SHA:0:16}…）"
    say "  ⇒ 这同时就是 §10e 第 6 条要的那次跨架构确定性实测（本机 $TRANSPORT 传输形态）"
  else
    say "两处 .sol 的 VK 行差异（前 12 行）："
    diff <(grep -E 'uint256 constant (IC|ALPHA|BETA|GAMMA|DELTA)' "$REFERENCE_SOL") \
         <(grep -E 'uint256 constant (IC|ALPHA|BETA|GAMMA|DELTA)' "$STAGE_DIR/out/contracts/monad/src/Groth16VerifierBatch.sol") \
      | head -12
    die 7 "弹性机生成的 VK 与已部署那份不一致 ⇒ 链上 verifier 会拒收（或验一个没审过的 VK）。不安装、不广播。"
  fi
fi

# ---- ⑥ 台账 ----
# 事后追查"这笔上链的产物是哪台机、哪份语句、哪个 rev 生成的"全靠这一份。
cat > "$STAGE_DIR/job.json" <<EOF
{
  "run_id": "$RUN_ID",
  "transport": "$TRANSPORT",
  "ssh_target": "${SSH_TARGET:-}",
  "remote_repo": "$REMOTE_REPO",
  "remote_bin": "$REMOTE_BIN",
  "expected_rev": "${EXPECTED_REV:-}",
  "sub_n": $SUB_N,
  "sub_count": $SUB_COUNT,
  "total_statements": $TOTAL,
  "parallel": "${PARALLEL:-serial}",
  "prove_timeout_secs": $PROVE_TIMEOUT,
  "prove_wall_secs": $WALL,
  "statements_sha256": "$STMT_SHA",
  "bundle_sha256": "$TAR_SHA",
  "bundle_bytes": $TAR_BYTES,
  "vk_verdict": "$VK_VERDICT",
  "stage_dir": "$STAGE_DIR",
  "install": $INSTALL
}
EOF
"$PY" -c 'import json,sys; json.load(sys.stdin)' < "$STAGE_DIR/job.json" \
  || die 6 "job.json 自身不是合法 JSON（台账写坏了，别当已交付）"

# ---- ⑦ 可选安装（只有全部校验过了才动仓库里的部署资产）----
if [[ "$INSTALL" == "1" ]]; then
  if [[ "$VK_VERDICT" != "identical" ]]; then
    say "拒绝安装：VK 判定是 $VK_VERDICT（只有 identical 才允许覆盖 $INSTALL_DIR）"
  else
    cp "$STAGE_DIR/out/contracts/monad/src/Groth16VerifierBatch.sol" "$INSTALL_DIR/src/Groth16VerifierBatch.sol"
    cp "$STAGE_DIR/out/contracts/monad/test/WrapBatchGolden.sol"     "$INSTALL_DIR/test/WrapBatchGolden.sol"
    cp "$STAGE_DIR/out/contracts/monad/test/WrapBatchGolden.json"    "$INSTALL_DIR/test/WrapBatchGolden.json"
    say "已安装到 $INSTALL_DIR（三件）"
  fi
fi

say "完成。台账 $STAGE_DIR/job.json"
say "接回提交腿（签名与广播仍在本地）："
echo "  GOLDEN_SOL=$STAGE_DIR/out/contracts/monad/test/WrapBatchGolden.sol DRY=1 scripts/settle_batch_monad.sh"
exit 0
