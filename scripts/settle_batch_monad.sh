#!/usr/bin/env bash
# =============================================================================
# settle_batch_monad.sh —— 把批量递归证明（Groth16 包裹）真提交到 Monad 测试网。
#
# 这条腿是「出证真实 + 上链真做」的收口：编码一律走 cast 对
# contracts/monad/test/WrapBatchGolden.sol 常量的重放（与 forge 测试同一字序，
# EIP-197 G2 = [c1,c0]），批根按 SettleBatch 的叶子/折叠规则本地重算，
# 提交后从链上读回三件证据：
#   1. receipt.status == 0x1 且 logs 含 BatchSettled(operator, root, ph, n, count)；
#   2. settledRoots(root) == true（根一次性）；
#   3. batchFactOf(hand_binding) == fact 逐手抽查（批首/批末）。
# 任一不符即非零退出——不允许「发了 tx 就算成功」。
#
# 两种口径（按已部署实例的 maxStatements 选）：
#   MODE=subset   只投前 SUB_PROOFS 个证明，打**已部署**的实例（不需要新部署）。
#   MODE=expand   先部署 maxStatements=MAX_STATEMENTS 的扩容实例
#                 （复用 scripts/deploy_wrap_batch_monad.sh），再投**全部**证明。
#
# 默认模式跟着金向量形状走（2026-10-12）：金向量现在是 1 个 wrap 证明 × K=4 语句
# （SUB_COUNT=1），而 subset 至少要 2 个证明才成立 → 默认自动落到 expand，
# SUB_PROOFS 也自动取全部。老的「16 证明 / 64 语句」批已不是现状。
#
# gas 纪律：每笔先 eth_estimateGas，limit = est×1.1+1，gasPrice 取节点建议价
#           （Monad 按 gas_limit×price 计费，不是 used）。
#
# 前置：
#   私钥：MONAD_KEY_FILE（默认 ~/.config/proof-play/monad_testnet_operator.key，单行 hex）
#   余额：MON_MIN_BALANCE（默认 0.05 MON）；不足直接退出 3 并打印待充值地址
#   产物：MODE=expand 需要编好的 out/solc/*.bin —— 部署脚本会在
#         contracts/monad（本仓库）与 ../zchain/contracts/monad 之间自动取
#         "真的编出过 .bin" 的那一份；显式 ZCHAIN_CONTRACTS=… 可覆写。
#
# 用法：
#   scripts/settle_batch_monad.sh                          # 默认（现形状 = expand）
#   MODE=subset SUB_PROOFS=1 scripts/settle_batch_monad.sh # 打现有实例（单证明）
#   DRY=1 scripts/settle_batch_monad.sh                    # 只估气+eth_call，不发送
#
# 两条「重跑不是失败」的运营口径（2026-10-11 链上实测，脚本已预检并给出建议）：
#   1. 根一次性是**按实例**的：同一台 SettleBatch 上第二次投同一批根必然
#      AlreadySettledRoot，换实例即可（MODE=expand 部署新实例，或显式
#      SETTLEBATCH_ADDR=<新地址>）。批根本身别抄常量——现读
#      WrapBatchGolden.sol 的 KECCAK_ROOT（形状迁移后已换值，旧文档里的
#      0xfe5f776a…/0x649657eb… 属旧 16 证明批，已不存在）。
#      另一条更要紧的口径：金向量形状一变，VK 就跟着变（gen-sol-batch 重生成
#      verifier），**旧实例带旧 VK，投不动新证明**（脚本会先 eth_call 探
#      verifier，不收就按退出码 4 停下）。所以迁移后的第一次上链必须走
#      MODE=expand 成对部署，不能指望复用 0x37901e99…。
#   2. anchor 腿只有 L1Inbox.authority() 能发（onlyAuthority）。现有测试网
#      Inbox 的 authority 是 0xbcD7eCD6…，私钥已丢 → 默认自动跳过 anchor，
#      结算腿照常真发。要真锚定：用 script/Deploy.s.sol 以当前 operator 作
#      AUTHORITY_ADDRESS 重部署 Inbox/Outbox/Bridge，再 ANCHOR_THROUGH_OP=<帧号>。
#
# 退出码：0 成功 / 1 缺工具或缺产物 / 3 余额不足 / 4 已部署 verifier 不收证明
#         5 链上读回证据不完整 / 6 目标实例已结算该根 / 7 RPC 或 gas 读取失败
#         （所有失败都必须带着一行原因退出——set -e 下的静默终止曾把
#          eth_estimateGas 的回退吞成「无输出退出」，见 must_retry/显式 || 分支）
# =============================================================================
set -euo pipefail
cd "$(dirname "$0")/.."

RPC="${MONAD_TESTNET_RPC_URL:-https://testnet-rpc.monad.xyz}"
CHAIN_ID=10143
KEY_FILE="${MONAD_KEY_FILE:-${HOME}/.config/proof-play/monad_testnet_operator.key}"
# 可移植性（服务器是 Linux，路径与本机不同）：一律 env 覆写 + PATH 探测，
# 内嵌 Python 通过 CAST_BIN 环境变量拿同一把 cast，避免两处口径分叉。
CAST="${CAST:-$(command -v cast 2>/dev/null || echo "$HOME/.foundry/bin/cast")}"
export CAST_BIN="$CAST"
# 金向量/真实批工件的 .sol 路径（gen-sol-batch --statements-json 的真批产物
# 写在临时目录时：GOLDEN_SOL=/tmp/real-batch/contracts/monad/test/WrapBatchGolden.sol）
GOLDEN_SOL="${GOLDEN_SOL:-contracts/monad/test/WrapBatchGolden.sol}"
# 结算明细（根/语句/回执）落盘位置。**不放 /tmp**：2026-10-12 本机重启把 /tmp
# 清空，连带丢了运维私钥与整批中间产物——链上回执这类证据必须活过重启动。
DETAIL_OUT="${MONAD_DETAIL_OUT:-${HOME}/.local/share/proof-play/monad-batch-settle.json}"
mkdir -p "$(dirname "$DETAIL_OUT")"

# 金向量里有几个证明是从 .sol 现读的，默认口径跟着它走：SUB_COUNT==1 时 subset
# 需要 ≥2 个证明才成立，因此默认直接 expand（部署新实例 + 投全批）。
# 显式给过 MODE 一律尊重手值。读不到 SUB_COUNT 时保持 subset（原行为）。
_GOLDEN_SUB_COUNT="$(sed -n 's/.*uint256 constant SUB_COUNT = \([0-9]\{1,\}\);.*/\1/p' "$GOLDEN_SOL" 2>/dev/null | head -1)"
_MODE_DEFAULT=subset
if [[ "$_GOLDEN_SUB_COUNT" == "1" ]]; then
  _MODE_DEFAULT=expand
  echo "note: 金向量只有 1 个证明（SUB_COUNT=1），MODE=subset 不成立 → 默认 MODE=expand"
fi
MODE="${MODE:-$_MODE_DEFAULT}"
# 口径校验：写错一个字母就会带着 subset 去撞 "SUB_PROOFS 必须在 1..1"（2026-10-12
# 我自己就是这么把默认值改坏的——变量名少个下划线，note 照常打印、mode 仍是 subset）。
if [[ "$MODE" != "subset" && "$MODE" != "expand" ]]; then
  echo "error: MODE 只能是 subset 或 expand（当前: $MODE）" >&2; exit 1
fi
# SUB_PROOFS：subset 模式默认 2 个证明；expand 模式默认投全部证明
# （下面按"用户是否显式给过"决定，不静默覆盖手值）。
_SUB_PROOFS_SET=1
[[ -n "${SUB_PROOFS:-}" ]] || _SUB_PROOFS_SET=0
SUB_PROOFS="${SUB_PROOFS:-2}"
BATCH_N="${BATCH_N:-4}"
MAX_STATEMENTS="${MAX_STATEMENTS:-64}"
DRY="${DRY:-0}"
# 现有测试网实例（SettleBatch 首实例 / L1Inbox / 其 verifier）
SETTLEBATCH="${SETTLEBATCH_ADDR:-0x37901e99315be9cc8d210465a7c037ff911cfc0e}"
INBOX="${INBOX_ADDR:-0x60ecddd1359356a43a69de84a1cf235a69a30e71}"
# anchor 的 WAL 帧号：金向量批覆盖的帧口径，运营可覆写；0 = 跳过 anchor
ANCHOR_THROUGH_OP="${ANCHOR_THROUGH_OP:-10822}"
MIN_BALANCE_WEI="${MON_MIN_BALANCE:-50000000000000000}"   # 0.05 MON（subset 腿的粗门）
# expand 模式要一次付两台新合约 + 一笔结算，门必须按两腿的和来定，不能被 subset 的
# 粗门放行后死在部署腿里。实测口径（2026-10-12，本地 anvil 跑真金向量，按项目的
# 「limit×price 计费」保守口径，公共测试网 102 gwei）：
#   部署 Groth16VerifierBatch  limit  862,222（gasUsed 783,838）
#   部署 SettleBatch           limit  877,396（gasUsed 797,632）
#   settleBatch（K=4 真批）    limit 1,541,020（gasUsed 1,397,855）
#   → 上限合计 3,280,638 gas ≈ 0.335 MON；按 gasUsed 合计 ≈0.304 MON
# 门取 0.5 MON：够 0.335 的实际支出，又给 gasPrice 波动和后面加语句数留余量。
# 注意：deploy_wrap_batch_monad.sh 自己的默认门是 1 MON，比实测支出保守 3 倍——
# 以前两条腿各用一套数（1 / 0.05 / preflight 0.5），会让「充 0.5 MON」的人被部署腿
# 以 1 MON 的门拒掉。这里显式把同一个门下传给子脚本，用户仍可用 MON_MIN_BALANCE 收紧。
MIN_EXPAND_BALANCE_WEI="${MON_MIN_EXPAND_BALANCE:-500000000000000000}"   # 0.5 MON

# 解释器要"能跑"而不是"存在"：本机曾有 PATH 上的 /usr/local/bin/python3 是
# 坏掉的 x86 构建（存在但一跑就挂），所以逐个候选做一次最小执行探针。
pick_py() {
  local c
  for c in "${PY:-}" "$(command -v python3 2>/dev/null || true)" /usr/bin/python3; do
    [[ -n "$c" && -x "$c" ]] || continue
    if "$c" -c 'import sys' >/dev/null 2>&1; then printf '%s\n' "$c"; return 0; fi
  done
  return 1
}
PY="$(pick_py)" || { echo "error: 找不到可执行的 python3（用 PY=/path/to/python3 指定）" >&2; exit 1; }
export PY_BIN="$PY"
for tool in "$CAST" "$PY"; do
  [[ -x "$tool" ]] || { echo "error: missing $tool" >&2; exit 1; }
done
[[ -f "$GOLDEN_SOL" ]] || { echo "error: 金向量缺失 $GOLDEN_SOL" >&2; exit 1; }
[[ -f "$KEY_FILE" ]] || { echo "error: key file $KEY_FILE 不存在" >&2; exit 1; }
KEY="$(tr -d '[:space:]' < "$KEY_FILE")"
OPERATOR="$("$CAST" wallet address --private-key "$KEY")"
BALANCE="$("$CAST" balance "$OPERATOR" --rpc-url "$RPC" | tr -d '[:space:]')"

# wei 比较原语：与 deploy/preflight 共用同一份口径（溢出事故见 lib/wei.sh 头注）。
source scripts/lib/wei.sh

echo "operator = $OPERATOR"
echo "balance  = $BALANCE wei   (mode=$MODE dry=$DRY)"
if ! is_wei "$BALANCE"; then
  echo "error: 余额读取不是十进制整数（RPC 抖动或地址无效）：'$BALANCE'。不写链。" >&2
  exit 7
fi
# 门按模式取：expand 要覆盖「两台新合约 + 一笔结算」，subset 只要一笔结算。
FLOOR_WEI="$MIN_BALANCE_WEI"
[[ "$MODE" == "expand" ]] && FLOOR_WEI="$MIN_EXPAND_BALANCE_WEI"
if wei_lt "$BALANCE" "$FLOOR_WEI"; then
  echo "error: 余额不足（< $FLOOR_WEI wei，mode=$MODE）。到 https://faucet.monad.xyz 给" >&2
  echo "       $OPERATOR 领测试网 MON（需要人工过 Cloudflare 验证），或把已充值" >&2
  echo "       私钥写入 $KEY_FILE。不写链。" >&2
  exit 3
fi

# 测试网公共 RPC 抖动（tls handshake eof / "failed to retrieve chain ID" /
# 空响应）实测会随机出现；读面一律重试，写面不重试（nonce 语义）。
cast_retry() {
  local out="" i
  for i in 1 2 3 4 5 6; do
    out="$("$CAST" "$@" 2>/dev/null)" || out=""
    [[ -n "$out" ]] && { printf '%s\n' "$out"; return 0; }
    sleep 3
  done
  printf '%s\n' "$out"; return 1
}

gas_price() {
  local p
  p="$(cast_retry gas-price --rpc-url "$RPC")" || { echo "error: gas-price 读取失败（RPC 抖动 6 次未通）" >&2; return 1; }
  printf '%s\n' "$(printf '%s' "$p" | tr -d '[:space:]')"
}

# 回退 data 的 4 字节选择子翻成 SettleBatch 自定义错误名。只在失败路径跑，
# 每次现算 keccak（不硬编码选择子——源码新增错误不会让这里的表过期）。
# 与 PLAN_PY 同纪律：heredoc 落盘再执行，不嵌进 $( … )。
DECODE_PY="$(mktemp -t settle-decode)"
cat >"$DECODE_PY" <<'PY'
import os, re, subprocess, sys
CAST = os.environ["CAST_BIN"]
blob = " ".join(sys.argv[1:])
m = re.search(r"data:\s*\"?(0x[0-9a-fA-F]{8})", blob) or re.search(r"\b(0x[0-9a-fA-F]{8})\b", blob)
if not m:
    print(blob.strip().splitlines()[0][:160] if blob.strip() else "<节点无响应>")
    raise SystemExit(0)
sel = m.group(1).lower()
for name in ("BadProof", "BadPublicInputsLength", "BadBatchShape", "RootMismatch",
             "AlreadySettledRoot", "DuplicateBinding"):
    s = subprocess.run([CAST, "keccak", f"{name}()"], capture_output=True, text=True)
    if s.stdout.strip()[:10].lower() == sel:
        print(f"{name}（{sel}）")
        raise SystemExit(0)
print(f"未知回退码 {sel}｜原文 {blob[:120]}")
PY

decode_revert() { "$PY" "$DECODE_PY" "$1"; }

# eth_estimateGas：cast 对回退还打印 `Error: server returned an error response`
# 并以非零退出。这里把回退原因翻成人话，否则 set -e 下只看见静默终止。
estimate_gas() {
  local to="$1" data="$2" out="" err=""
  out="$(cast_retry rpc eth_estimateGas \
      "{\"from\":\"$OPERATOR\",\"to\":\"$to\",\"data\":\"$data\"}" --rpc-url "$RPC")" || {
    err="$("$CAST" rpc eth_estimateGas \
        "{\"from\":\"$OPERATOR\",\"to\":\"$to\",\"data\":\"$data\"}" --rpc-url "$RPC" 2>&1 \
        | tr '\n' ' ')"
    echo "  回退原因: $(decode_revert "$err")" >&2
    return 1
  }
  printf '%s\n' "$("$PY" -c "import sys;print(int(sys.argv[1].strip().strip('\"'),16))" "$out")"
}


# ---- 0. expand 模式：默认投**全部**证明（sub_count 从 .sol 现读，不靠记忆）
# 之前 expand 会带着 subset 的默认 SUB_PROOFS=2 直接撞进 "必须在 1..1" 而退出
# （真实 4 语句批 = 1 证明时必踩，2026-10-12 实测）。显式给过 SUB_PROOFS 则尊重手值。
if [[ "$MODE" == "expand" && $_SUB_PROOFS_SET -eq 0 ]]; then
  SC="${_GOLDEN_SUB_COUNT:-$(sed -n 's/.*uint256 constant SUB_COUNT = \([0-9]\{1,\}\);.*/\1/p' "$GOLDEN_SOL" | head -1)}"
  [[ -n "$SC" ]] || { echo "error: $GOLDEN_SOL 里读不到 SUB_COUNT" >&2; exit 1; }
  echo "MODE=expand：SUB_PROOFS 取全部 $SC 个证明"
  SUB_PROOFS="$SC"
fi

# ---- 1. 从 .sol 常量重放金向量（证明 + 公开输入），算子批 keccak 根 ----------
# heredoc 写盘再执行：bash 对 `$( … <<'PY' … PY )` 嵌套引号的处理不稳，
# 直接把 Python 落到临时文件是唯一可靠口径。
PLAN_PY="$(mktemp -t settle-plan)"
trap 'rm -f "$PLAN_PY" "$DECODE_PY"' EXIT
cat >"$PLAN_PY" <<'PY'
import json, os, re, subprocess, sys
sol, sub_proofs, batch_n = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
src = open(sol).read()
m = re.search(r'uint256 constant SUB_COUNT = (\d+);', src)
sub_count = int(m.group(1))
assert batch_n == int(re.search(r'uint256 constant SUB_N = (\d+);', src).group(1)), "SUB_N 不符"
if sub_proofs <= 0 or sub_proofs > sub_count:
    raise SystemExit(f"SUB_PROOFS 必须在 1..{sub_count}")

def consts(j):
    d = {}
    for part in ["A0", "A1", "B0", "B1", "B2", "B3", "C0", "C1"]:
        mm = re.search(rf'uint256 constant P{j}_{part} = (0x[0-9a-fA-F]+);', src)
        if not mm:
            raise SystemExit(f"P{j}_{part} 未找到")
        d[part] = mm.group(1)
    blk = re.search(rf'if \(j == {j}\) \{{(.*?)\n        \}}', src, re.S)
    pubs = re.findall(r'p\[\d+\] = (0x[0-9a-fA-F]+);', blk.group(1))
    if len(pubs) != 2 * batch_n + 1:
        raise SystemExit(f"proof {j}: 公开输入 {len(pubs)} 条，应为 {2*batch_n+1}")
    return d, pubs

def keccak(hexdata):
    return subprocess.run([os.environ["CAST_BIN"], "keccak", hexdata],
                          capture_output=True, text=True).stdout.strip()

def w32(x):
    v = int(x, 16) if isinstance(x, str) else int(x)
    return v.to_bytes(32, "big").hex()

proofs, pubs_all = [], []
for j in range(sub_proofs):
    c, p = consts(j)
    proofs.append(c)
    pubs_all.append(p)
ph = pubs_all[0][0]
for j, p in enumerate(pubs_all):
    if p[0] != ph:
        raise SystemExit(f"proof {j} program_hash 与批内其他不一致")

# leaf_i = keccak(uint32(i) ‖ ph ‖ hb ‖ fact)，i = j*batch_n + k
# 全部字段一律 int→32B 大端规范化（链上实测口径：见 scripts/settle_batch_monad.sh
# 的 DRY=1 干跑对 deployed SettleBatch 的 RootMismatch/成功对照）。
leafs = []
for j, p in enumerate(pubs_all):
    for k in range(batch_n):
        idx = j * batch_n + k
        leafs.append(keccak("0x" + int(idx).to_bytes(4, "big").hex()
                            + w32(ph) + w32(p[1 + 2 * k]) + w32(p[2 + 2 * k])))
count = len(leafs)
if count & (count - 1):
    raise SystemExit(f"语句数 {count} 非 2 的幂")
level = leafs
while len(level) > 1:
    level = [keccak("0x" + level[i][2:] + level[i + 1][2:]) for i in range(0, len(level), 2)]
root = level[0]

def arr(xs):
    return "[" + ",".join(xs) + "]"

proofs_arg = "[" + ",".join(
    "(" + arr([c["A0"], c["A1"]]) + ","
    + arr([arr([c["B0"], c["B1"]]), arr([c["B2"], c["B3"]])]) + ","
    + arr([c["C0"], c["C1"]]) + ")"
    for c in proofs) + "]"
pubs_arg = "[" + ",".join(arr(p) for p in pubs_all) + "]"
print(json.dumps({"root": root, "count": count, "proof_count": sub_proofs,
                  "program_hash": ph, "proofs_arg": proofs_arg, "pubs_arg": pubs_arg,
                  "p0_a": arr([proofs[0]["A0"], proofs[0]["A1"]]),
                  "p0_b": arr([arr([proofs[0]["B0"], proofs[0]["B1"]]),
                               arr([proofs[0]["B2"], proofs[0]["B3"]])]),
                  "p0_c": arr([proofs[0]["C0"], proofs[0]["C1"]]),
                  "p0_pubs": arr(pubs_all[0]),
                  "hand_bindings": [p[1] for p in pubs_all],
                  "first_hb": pubs_all[0][1], "first_fact": pubs_all[0][2],
                  "last_hb": pubs_all[-1][-2], "last_fact": pubs_all[-1][-1]}))
PY
PLAN="$("$PY" "$PLAN_PY" "$GOLDEN_SOL" "$SUB_PROOFS" "$BATCH_N")"
ROOT="$(printf '%s' "$PLAN" | "$PY" -c 'import json,sys;print(json.load(sys.stdin)["root"])')"
COUNT="$(printf '%s' "$PLAN" | "$PY" -c 'import json,sys;print(json.load(sys.stdin)["count"])')"
PH="$(printf '%s' "$PLAN" | "$PY" -c 'import json,sys;print(json.load(sys.stdin)["program_hash"])')"
PROOFS_ARG="$(printf '%s' "$PLAN" | "$PY" -c 'import json,sys;print(json.load(sys.stdin)["proofs_arg"])')"
PUBS_ARG="$(printf '%s' "$PLAN" | "$PY" -c 'import json,sys;print(json.load(sys.stdin)["pubs_arg"])')"
echo "batch    : root=$ROOT statements=$COUNT program_hash=$PH"

# ---- 2. expand 模式：先部署扩容实例 -----------------------------------------
if [[ "$MODE" == "expand" ]]; then
  echo "==> deploy expanded SettleBatch (maxStatements=$MAX_STATEMENTS)"
  # 两条腿共用一个门：子脚本默认 1 MON（比实测的 ≈0.335 MON 保守 3 倍），且它比的是
  # 部署前的余额——留着它就会出现「preflight 说 0.5 够、部署腿说 1 不够」的自相矛盾。
  # 用户显式设了更高的 MON_MIN_BALANCE 时尊重用户（取较大值），只放宽不收紧安全门。
  DEPLOY_FLOOR_WEI="$MIN_EXPAND_BALANCE_WEI"
  if [[ -n "${MON_MIN_BALANCE:-}" ]] && ! wei_lt "$MON_MIN_BALANCE" "$DEPLOY_FLOOR_WEI"; then
    DEPLOY_FLOOR_WEI="$MON_MIN_BALANCE"
  fi
  # 落盘完整部署输出：原来 `| tail -6` 会把失败原因（尤其是子脚本自己的余额门）截掉，
  # 父脚本只剩一句「部署未回吐 SettleBatch 地址」，看不出真正卡在哪。
  DEP_LOG="$(dirname "$DETAIL_OUT")/deploy-expand.log"
  DEP_RC=0
  BATCH_N="$BATCH_N" MAX_STATEMENTS="$MAX_STATEMENTS" MONAD_KEY_FILE="$KEY_FILE" \
      MON_MIN_BALANCE="$DEPLOY_FLOOR_WEI" \
      ZCHAIN_CONTRACTS="${ZCHAIN_CONTRACTS:-}" \
      MONAD_TESTNET_RPC_URL="$RPC" scripts/deploy_wrap_batch_monad.sh >"$DEP_LOG" 2>&1 || DEP_RC=$?
  DEP_OUT="$(tail -6 "$DEP_LOG")"
  echo "$DEP_OUT"
  if [[ $DEP_RC -ne 0 ]]; then
    echo "error: 部署腿失败（rc=$DEP_RC）。完整输出 $DEP_LOG，末尾如下；不发送结算。" >&2
    tail -15 "$DEP_LOG" >&2
    exit 4
  fi
  # 部署脚本回吐形如 `SettleBatch          = 0x…`，按行首词取该行的 40 位地址
  SETTLEBATCH="$(printf '%s\n' "$DEP_OUT" | awk '/^SettleBatch/ {print $NF}')"
  VERIFIER="$(printf '%s\n' "$DEP_OUT" | awk '/^Groth16VerifierBatch/ {print $NF}')"
  [[ -n "$SETTLEBATCH" ]] || { echo "error: 部署未回吐 SettleBatch 地址" >&2; exit 4; }
  echo "    SETTLEBATCH = $SETTLEBATCH  VERIFIER = $VERIFIER"
  # 部署已经花掉真 gas：后面的成本门必须对**剩余**余额比，不能拿脚本开头读的那个数。
  # 不刷新的后果实测可推：充 0.5 MON 跑 expand（部署 ≈0.3 + 结算 ≈0.16），顶部门按
  # 0.5 放行 → 部署吃掉 0.3 → 结算腿仍按 0.5 判「够」→ cast send 在半路因余额不足失败，
  # 留下两台没人结算的新合约。读失败一律 fail-closed（不带着旧数字继续写链）。
  BALANCE_AFTER_DEPLOY="$("$CAST" balance "$OPERATOR" --rpc-url "$RPC" | tr -d '[:space:]')"
  if ! is_wei "$BALANCE_AFTER_DEPLOY"; then
    echo "error: 部署后余额重读不是十进制整数：'$BALANCE_AFTER_DEPLOY'。" >&2
    echo "       已部署 SETTLEBATCH=$SETTLEBATCH VERIFIER=$VERIFIER；不发送结算。" >&2
    exit 7
  fi
  echo "    部署已花 $(wei_sub "$BALANCE" "$BALANCE_AFTER_DEPLOY") wei；剩余 $BALANCE_AFTER_DEPLOY wei"
  BALANCE="$BALANCE_AFTER_DEPLOY"
fi

# ---- 2b. 实例台账预检：根一次性 + 逐手绑定一次性 ----------------------------
# SettleBatch 有两道一次性门（contracts/monad/src/SettleBatch.sol:125-137）：
#   settledRoots[root]      —— 同实例同根不可重投
#   settledFact[handBinding] —— 同实例内每手绑定全局只记一次
# 第二道更容易踩：subset 批（绑定 base+0..7）是 expand 批（base+0..63）的子集，
# 所以投过全批的实例连 subset 也会被 DuplicateBinding 拒。两者都必须在估气之前
# 预检——AlreadySettledRoot/DuplicateBinding 会让 eth_estimateGas 一起回退，
# 不预检就只能看到「估气失败」，看不到「该换实例」这个结论。
"$PY" - "$SETTLEBATCH" "$ROOT" "$PLAN" "$RPC" <<'PY'
import json, os, subprocess, sys, time
sb, root, plan_s, rpc = sys.argv[1:5]
plan = json.loads(plan_s)
CAST = os.environ["CAST_BIN"]
def read(callee, fn, *args):
    out = ""
    for _ in range(6):
        r = subprocess.run([CAST, "call", "--rpc-url", rpc, callee, fn, *args],
                           capture_output=True, text=True)
        out = (r.stdout.strip() or r.stderr.strip())
        if out and not out.startswith("Error"):
            return out
        time.sleep(2)
    raise SystemExit(f"error: {fn} 读取失败：{out[:160]}")
settled = read(sb, "settledRoots(bytes32)(bool)", root)
print(f"    settledRoots(root) on {sb} = {settled}")
if settled not in ("true", "false"):
    raise SystemExit(f"error: settledRoots 返回值不可解析：{settled[:120]}")
first_fact = read(sb, "batchFactOf(uint256)", plan["first_hb"])
# cast call 对 uint 可能回十进制也可能回 0x 十六进制，两种都要吃
as_int = int(first_fact, 16) if first_fact.startswith("0x") else int(first_fact)
print(f"    batchFactOf(first hb) on {sb} = {first_fact}{'（已记账）' if as_int else '（未占用）'}")
reason = None
if settled == "true":
    reason = "该批根已在目标实例结算（settledRoots 一次性）"
elif as_int != 0:
    reason = "批内首手绑定已在该实例记账（settledFact 一次性 → DuplicateBinding）"
if reason:
    print(f"error: {reason}", file=sys.stderr)
    print("       金向量本身没问题——换一台实例即可：MODE=expand（部署新实例并投全批），"
          "或 SETTLEBATCH_ADDR=0x<新实例> MODE=subset scripts/settle_batch_monad.sh",
          file=sys.stderr)
    sys.exit(6)
PY

# ---- 3. 链上预检：verifier 配平 + settleBatch eth_call 干跑 ------------------
V_ADDR="$("$PY" - "$SETTLEBATCH" "$RPC" <<'PY'
import os, re, subprocess, sys, time
sb, rpc = sys.argv[1], sys.argv[2]
out = ""
for _ in range(6):  # 测试网偶发超时/broken pipe：与 check_wrap_onchain.sh 同纪律
    r = subprocess.run([os.environ["CAST_BIN"], "call", "--rpc-url", rpc, sb, "verifier()"],
                       capture_output=True, text=True)
    out = r.stdout.strip()
    if re.fullmatch(r"0x[0-9a-fA-F]{24,66}", out or "x"):
        break
    time.sleep(2)
else:
    raise SystemExit(f"verifier() 读取失败: {out!r}")
print("0x" + out[-40:])
PY
)"
P0_A="$(printf '%s' "$PLAN" | "$PY" -c 'import json,sys;print(json.load(sys.stdin)["p0_a"])')"
P0_B="$(printf '%s' "$PLAN" | "$PY" -c 'import json,sys;print(json.load(sys.stdin)["p0_b"])')"
P0_C="$(printf '%s' "$PLAN" | "$PY" -c 'import json,sys;print(json.load(sys.stdin)["p0_c"])')"
P0_PUBS="$(printf '%s' "$PLAN" | "$PY" -c 'import json,sys;print(json.load(sys.stdin)["p0_pubs"])')"
echo "==> pre-flight eth_call verifyProof(proof#0) on deployed verifier $V_ADDR"
OK="$(cast_retry call --rpc-url "$RPC" "$V_ADDR" \
    "verifyProof(uint256[2],uint256[2][2],uint256[2],uint256[])" \
    "$P0_A" "$P0_B" "$P0_C" "$P0_PUBS" 2>&1 | head -2 || true)"
echo "    verifyProof -> $OK"
case "$OK" in
  0x0000000000000000000000000000000000000000000000000000000000000001) ;;
  *) echo "error: 已部署 verifier 不接受金向量 proof#0（VK/字序与当前产源不一致），不发送" >&2; exit 4 ;;
esac

SETTLE_DATA="$("$PY" - "$SETTLEBATCH" "$ROOT" "$PROOFS_ARG" "$PUBS_ARG" <<'PY'
import json, os, subprocess, sys
sb, root, proofs, pubs = sys.argv[1:5]
r = subprocess.run([os.environ["CAST_BIN"], "calldata",
                    "settleBatch(bytes32,(uint256[2],uint256[2][2],uint256[2])[],uint256[][])",
                    root, proofs, pubs], capture_output=True, text=True)
if r.returncode != 0:
    raise SystemExit("calldata 编码失败: " + r.stderr[:200])
print(r.stdout.strip())
PY
)"
echo "    settleBatch calldata = $(printf '%s' "$SETTLE_DATA" | wc -c | tr -d ' ') bytes"
EST="$(estimate_gas "$SETTLEBATCH" "$SETTLE_DATA")" \
  || { echo "error: settleBatch eth_estimateGas 失败——若上面 settledRoots=false，" >&2
       echo "       则多为 verifier 与证明字序不配平（pre-flight 已验过则看节点报错原文）。不发送。" >&2
       exit 7; }
LIMIT="$("$PY" -c "print(int('$EST')*11//10+1)")"
PRICE="$(gas_price)" || exit 7
echo "==> settle: est=$EST limit=$LIMIT (est×1.1) gasPrice=$PRICE"
# 注：foundry 1.8.3 的 `cast call` 没有 --gas 选项（只有 --gas-price），
# 干跑一律用节点默认 gas；真正的 gas 上界在发送腿用 --gas-limit 强制。
DRY_CALL="$(cast_retry call --rpc-url "$RPC" "$SETTLEBATCH" \
  "settleBatch(bytes32,(uint256[2],uint256[2][2],uint256[2])[],uint256[][])" \
  "$ROOT" "$PROOFS_ARG" "$PUBS_ARG" 2>&1 | head -3 || true)"
if [[ -z "${DRY_CALL//[$'\n' ]/}" || "$DRY_CALL" == "0x" ]]; then
  # settleBatch 是 void：eth_call 成功时节点回 "0x"（空返回数据）。
  # 空串/0x 之外的一律当回退处理——空结果本身不可判定，所以这里显式写死口径。
  echo "    dry-run eth_call -> 0x（void 成功，发送腿会真结算）"
else
  echo "    dry-run eth_call -> $(decode_revert "$DRY_CALL")"
fi
if [[ "$DRY" == "1" ]]; then
  echo "DRY=1：只估气与干跑，不发送。root=$ROOT statements=$COUNT"
  exit 0
fi
# 上限成本 = limit × price，同样不能走 bash 64 位（扩容实例 23,761,560 × 102 gwei
# 已经到 2.4e18，再大一点就溢出），用 python3 精确算。
COST_WEI="$("$PY" -c 'import sys; print(int(sys.argv[1]) * int(sys.argv[2]))' "$LIMIT" "$PRICE")"
if wei_lt "$BALANCE" "$COST_WEI"; then
  echo "error: 余额低于本笔上限成本 $COST_WEI wei，不发送" >&2
  exit 3
fi

# ---- 4. anchor（可选，先过权限门）：L1Inbox.submitBatch(index, root, throughOp)
# submitBatch 是 onlyAuthority。不先读 authority 就发，这笔必回退，而 set -e
# 会把已经排好的结算腿一起带走（默认 ANCHOR_THROUGH_OP=10822 正是这种情形）。
ANCHOR_TX=""
lower() { printf '%s' "$1" | tr 'A-F' 'a-f'; }
if [[ "$ANCHOR_THROUGH_OP" != "0" ]]; then
  AUTH_RAW="$(cast_retry call --rpc-url "$RPC" "$INBOX" "authority()(address)" || true)"
  AUTH="$(lower "0x${AUTH_RAW: -40}")"
  if [[ -z "$AUTH" || "$AUTH" == "0x" ]]; then
    echo "WARN: authority() 读取失败，跳过 anchor（结算腿不受影响）" >&2
  elif [[ "$AUTH" != "$(lower "$OPERATOR")" ]]; then
    echo "WARN: 跳过 anchor —— L1Inbox.authority()=$AUTH 不是 operator $(lower "$OPERATOR")。"
    echo "      onlyAuthority 必回退，所以这条只打印不发送。结算腿照常真发。"
    echo "      要真锚定：用 script/Deploy.s.sol 以当前 operator 作 AUTHORITY_ADDRESS 重部署"
    echo "      Inbox/Outbox/Bridge，或找回该账户私钥（链上仍持有余额）。"
  else
    IDX="$(cast_retry call --rpc-url "$RPC" "$INBOX" "batchCount()(uint64)" || true)"
    [[ -n "$IDX" ]] || { echo "error: batchCount 读取失败，跳过 anchor" >&2; }
    if [[ -n "$IDX" ]]; then
      IDX_DEC="$("$PY" -c "import sys;print(int(sys.argv[1].strip().strip('\"'),16))" "$IDX")"
      A_DATA="$("$CAST" calldata "submitBatch(uint64,bytes32,uint64)" "$IDX_DEC" "$ROOT" "$ANCHOR_THROUGH_OP")"
      A_EST="$(estimate_gas "$INBOX" "$A_DATA")" || A_EST=""
      if [[ -z "$A_EST" ]]; then
        echo "WARN: anchor eth_estimateGas 失败，跳过 anchor（结算腿照常）" >&2
      else
        A_LIMIT="$("$PY" -c "print(int('$A_EST')*11//10+1)")"
        echo "==> anchor L1Inbox.submitBatch(index=$IDX_DEC, throughOp=$ANCHOR_THROUGH_OP) limit=$A_LIMIT"
        ANCHOR_TX="$("$CAST" send --gas-limit "$A_LIMIT" --gas-price "$PRICE" --chain-id "$CHAIN_ID" \
            --private-key "$KEY" --rpc-url "$RPC" "$INBOX" "submitBatch(uint64,bytes32,uint64)" \
            "$IDX_DEC" "$ROOT" "$ANCHOR_THROUGH_OP" --json | "$PY" -c 'import json,sys;print(json.load(sys.stdin)["transactionHash"])')"
        echo "    anchor tx = $ANCHOR_TX"
      fi
    fi
  fi
fi

# ---- 5. 真发送 ---------------------------------------------------------------
echo "==> settleBatch send"
SETTLE_TX="$("$CAST" send --gas-limit "$LIMIT" --gas-price "$PRICE" --chain-id "$CHAIN_ID" \
    --private-key "$KEY" --rpc-url "$RPC" "$SETTLEBATCH" \
    "settleBatch(bytes32,(uint256[2],uint256[2][2],uint256[2])[],uint256[][])" \
    "$ROOT" "$PROOFS_ARG" "$PUBS_ARG" --json | "$PY" -c 'import json,sys;print(json.load(sys.stdin)["transactionHash"])')"
echo "    settle tx = $SETTLE_TX"

# ---- 6. 链上读回三件证据 -----------------------------------------------------
"$PY" - "$SETTLEBATCH" "$ROOT" "$PH" "$COUNT" "$SETTLE_TX" "$ANCHOR_TX" "$OPERATOR" "$RPC" "$DETAIL_OUT" \
    "$PLAN" "$BATCH_N" <<'PY'
import json, os, subprocess, sys
sb, root, ph, count, tx, anchor_tx, operator, rpc, out, plan_s, n = sys.argv[1:12]
plan = json.loads(plan_s)
n = int(n)
CAST = os.environ["CAST_BIN"]
def cast(*a):
    r = subprocess.run([CAST] + list(a) + ["--rpc-url", rpc], capture_output=True, text=True)
    return (r.stdout.strip() or ("ERR:" + r.stderr.strip()[:160]))
rec = json.loads(cast("receipt", tx, "--json"))
status = rec.get("status"); logs = rec.get("logs", [])
topic0 = subprocess.run([CAST, "keccak", "BatchSettled(address,bytes32,uint256,uint256,uint256)"],
                        capture_output=True, text=True).stdout.strip()
ev = [l for l in logs if l.get("topics") and l["topics"][0] == topic0]
def dec_u(x): return int(x, 16)
ev_info = None
if ev:
    t = ev[0]["topics"]; data = ev[0]["data"][2:]
    ev_info = {"operator": "0x" + t[1][-40:], "root": "0x" + t[2][2:],
               "programHash": "0x" + t[3][2:],
               "proofCount": dec_u("0x" + data[0:64]),
               "statementCount": dec_u("0x" + data[64:128])}
root_reg = cast("call", sb, "settledRoots(bytes32)", root)
first = cast("call", sb, "batchFactOf(uint256)", plan["first_hb"])
last = cast("call", sb, "batchFactOf(uint256)", plan["last_hb"])
detail = {
    "chain": {"name": "Monad Testnet", "chainId": 10143, "rpc": rpc},
    "settleBatch": sb, "operator": operator,
    "batch": {"root": root, "programHash": ph, "statements": int(count),
              "proofs": plan["proof_count"], "batchN": n},
    "settleTx": {"hash": tx, "status": status, "blockNumber": rec.get("blockNumber"),
                 "gasUsed": rec.get("gasUsed"), "contractAddress": rec.get("contractAddress")},
    "anchorTx": {"hash": anchor_tx} if anchor_tx else None,
    "event_BatchSettled": ev_info,
    "readback": {"settledRoots": root_reg,
                 "batchFactOf_first": first, "expect_first": plan["first_fact"],
                 "batchFactOf_last": last, "expect_last": plan["last_fact"]},
}
json.dump(detail, open(out, "w"), indent=2, ensure_ascii=False)
ok = (status == "0x1" and ev_info and root_reg.endswith("1")
      and first.lower() == plan["first_fact"].lower()
      and last.lower() == plan["last_fact"].lower())
print("---- 读回 ----")
print("  receipt.status   =", status)
print("  BatchSettled     =", json.dumps(ev_info, ensure_ascii=False))
print("  settledRoots     =", root_reg)
print("  batchFactOf[0]   =", first, "expect", plan["first_fact"])
print("  batchFactOf[-1]  =", last, "expect", plan["last_fact"])
print("  detail           =", out)
if not ok:
    print("FAIL: 链上证据不完整（见上）", file=sys.stderr)
    sys.exit(5)
print("OK: 批量递归证明已在 Monad 测试网结算并通过链上读回")
PY
