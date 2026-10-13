#!/usr/bin/env bash
# =============================================================================
# deploy_wrap_batch_monad.sh — 部署批量包裹合约栈到 Monad 测试网（E2E 批量腿）。
#
# 部署件：contracts/monad/src/Groth16VerifierBatch.sol（K4 批量 VK，gen-sol-batch
#         生成；同形状电路共享 VK——2×K4 两证明同钥连验）
#         contracts/monad/src/SettleBatch.sol（settleBatch → BatchSettled 事件
#         + settledFact 逐手登记 + keccak 批根一次性）
#
# 前置：
#   1. build_solc.sh 产物在盘（Groth16VerifierBatch.bin / SettleBatch.bin）；
#      注意 gen-sol-batch 会重写 Groth16VerifierBatch.sol——部署前必须重编。
#   2. 私钥：env MONAD_KEY_FILE（默认 ~/.config/proof-play/monad_testnet_operator.key）
#   3. 余额门槛：MON_MIN_BALANCE（默认 1 MON）。
#
# gas 纪律：每笔先 eth_estimateGas，limit = est×1.1（向上取整），
#           gasPrice 取节点建议价——Monad 按 gas_limit×price 计费。
#
# 用法：scripts/deploy_wrap_batch_monad.sh
# 输出：末尾两行 `Groth16VerifierBatch = 0x…` / `SettleBatch = 0x…`
# =============================================================================
set -euo pipefail
cd "$(dirname "$0")/.."

ROOT="$(pwd)"
# 编译产物目录（solc 工程根）。本仓库 contracts/monad 与兄弟仓库
# ../zchain/contracts/monad 都可能是"谁跑了 build_solc.sh"的那一份，
# 而 gen-sol-batch 写 .sol 的目标由 WRAP_ZCHAIN_DIR 决定 —— 两边一旦选错，
# 部署的是旧 VK、投的是新证明，链上只会在 verifyProof 处 revert BadProof。
# 口径：显式 ZCHAIN_CONTRACTS 最优先；否则取"确实编出过 .bin"的那一份，
# 本仓库优先（runbook 的部署实例都出自这里）。
CONTRACTS_DIR="${ZCHAIN_CONTRACTS:-}"
if [[ -z "$CONTRACTS_DIR" ]]; then
  for c in "$ROOT/contracts/monad" "$ROOT/../zchain/contracts/monad"; do
    if compgen -G "$c/out/solc/*.bin" >/dev/null 2>&1; then CONTRACTS_DIR="$c"; break; fi
  done
fi
ZCHAIN_CONTRACTS="${CONTRACTS_DIR:-$ROOT/../zchain/contracts/monad}"
RPC="${MONAD_TESTNET_RPC_URL:-https://testnet-rpc.monad.xyz}"
CHAIN_ID=10143
KEY_FILE="${MONAD_KEY_FILE:-${HOME}/.config/proof-play/monad_testnet_operator.key}"
MIN_BALANCE_WEI="${MON_MIN_BALANCE:-1000000000000000000}"
BATCH_N="${BATCH_N:-4}"
MAX_STATEMENTS="${MAX_STATEMENTS:-8}"
# 可移植性：cast/python3 一律 env 覆写 + PATH 探测（服务器是 Linux）。
CAST="${CAST:-$(command -v cast 2>/dev/null || echo "$HOME/.foundry/bin/cast")}"
pick_py() {
  local c
  for c in "${PY:-}" "$(command -v python3 2>/dev/null || true)" /usr/bin/python3; do
    [[ -n "$c" && -x "$c" ]] || continue
    if "$c" -c 'import sys' >/dev/null 2>&1; then printf '%s\n' "$c"; return 0; fi
  done
  return 1
}
PY_BIN="$(pick_py)" || { echo "error: 找不到可执行的 python3（用 PY=/path/to/python3 指定）" >&2; exit 1; }
SOLC_DIR="$ZCHAIN_CONTRACTS/out/solc"
echo "contracts 工程 = $ZCHAIN_CONTRACTS"

for tool in "$CAST" "$PY_BIN"; do
  command -v "$tool" >/dev/null 2>&1 || { echo "error: missing $tool" >&2; exit 1; }
done
for f in Groth16VerifierBatch SettleBatch; do
  [[ -f "$SOLC_DIR/$f.bin" ]] || { echo "error: $f.bin 缺失（先 ./build_solc.sh）" >&2; exit 1; }
done

[[ -f "$KEY_FILE" ]] || { echo "error: key file $KEY_FILE 不存在" >&2; exit 1; }
source scripts/lib/wei.sh   # wei 不能用 (( ))：>9.22 MON 的账户会溢出被判成"余额不足"
KEY="$(tr -d '[:space:]' < "$KEY_FILE")"
OPERATOR="$("$CAST" wallet address --private-key "$KEY")"
BALANCE="$("$CAST" balance "$OPERATOR" --rpc-url "$RPC" | tr -d '[:space:]')"
echo "operator = $OPERATOR"
echo "balance  = $BALANCE wei"
if ! is_wei "$BALANCE"; then
  echo "error: 余额读取不是十进制整数（RPC 抖动或地址无效）：'$BALANCE'。不写链。" >&2
  exit 7
fi
if wei_lt "$BALANCE" "$MIN_BALANCE_WEI"; then
  echo "error: 余额不足（<$MIN_BALANCE_WEI wei）——按环境约定 escalate，不写链" >&2
  exit 3
fi

gas_price() { "$CAST" gas-price --rpc-url "$RPC"; }
estimate_create() {
  local est_hex
  est_hex="$("$CAST" rpc eth_estimateGas \
    "{\"from\":\"$OPERATOR\",\"data\":\"0x$1\"}" --rpc-url "$RPC" | tr -d '"')"
  "$PY_BIN" -c "print(int('$est_hex', 16) * 11 // 10 + 1)"
}

echo "==> deploy Groth16VerifierBatch"
V_BIN="$("$PY_BIN" -c "print(open('$SOLC_DIR/Groth16VerifierBatch.bin').read().strip().removeprefix('0x'))")"
V_LIMIT="$(estimate_create "$V_BIN")"
V_PRICE="$(gas_price)"
echo "    gas limit = $V_LIMIT (est×1.1), gasPrice = $V_PRICE"
V_HASH="$("$CAST" send --gas-limit "$V_LIMIT" --gas-price "$V_PRICE" --chain-id "$CHAIN_ID" \
  --private-key "$KEY" --rpc-url "$RPC" --create "$V_BIN" --json |
  "$PY_BIN" -c "import json,sys; print(json.load(sys.stdin)['transactionHash'])")"
VERIFIER="$("$CAST" receipt "$V_HASH" --rpc-url "$RPC" --json |
  "$PY_BIN" -c "import json,sys; print(json.load(sys.stdin)['contractAddress'])")"
echo "    Groth16VerifierBatch = $VERIFIER  (tx $V_HASH)"

echo "==> deploy SettleBatch(verifier, batchN=$BATCH_N, maxStatements=$MAX_STATEMENTS)"
S_BIN="$("$PY_BIN" -c "print(open('$SOLC_DIR/SettleBatch.bin').read().strip().removeprefix('0x'))")"
CTOR="$("$CAST" abi-encode "constructor(address,uint256,uint256)" "$VERIFIER" "$BATCH_N" "$MAX_STATEMENTS" | sed 's/^0x//')"
S_LIMIT="$(estimate_create "$S_BIN$CTOR")"
S_PRICE="$(gas_price)"
echo "    gas limit = $S_LIMIT (est×1.1), gasPrice = $S_PRICE"
S_HASH="$("$CAST" send --gas-limit "$S_LIMIT" --gas-price "$S_PRICE" --chain-id "$CHAIN_ID" \
  --private-key "$KEY" --rpc-url "$RPC" --create "$S_BIN$CTOR" --json |
  "$PY_BIN" -c "import json,sys; print(json.load(sys.stdin)['transactionHash'])")"
SETTLEBATCH="$("$CAST" receipt "$S_HASH" --rpc-url "$RPC" --json |
  "$PY_BIN" -c "import json,sys; print(json.load(sys.stdin)['contractAddress'])")"
echo "    SettleBatch = $SETTLEBATCH  (tx $S_HASH)"

echo ""
echo "=== batch deploy done (Monad testnet chainId=$CHAIN_ID) ==="
echo "Groth16VerifierBatch = $VERIFIER"
echo "SettleBatch          = $SETTLEBATCH"
echo "note: on-chain claim is hash-consistency (operator endorsement + circuit match), NOT trustless STARK verification;"
echo "      VK from fixed-seed one-party ceremony; mainnet must replace with MPC powers-of-tau ceremony."
