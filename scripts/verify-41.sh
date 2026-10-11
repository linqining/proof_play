#!/usr/bin/env bash
# #41 复验：等构建 → 重启 → 注入真存款 bot → 观察 batch/seal 是否恢复、
# proven 水位是否随手数增长。判据写在末尾的 SUMMARY 里，不做主观解读。
set -uo pipefail
cd /Users/mac/projects/proof_play
LOG=/tmp/pp_verify41.log
: >"$LOG"
say(){ echo "[$(date -u +%H:%M:%S)] $*" | tee -a "$LOG"; }

# 1) 等编译/测试结束
for i in $(seq 1 240); do
  grep -q "BUILD_EXIT=" /tmp/pp_build41.log 2>/dev/null && break
  sleep 10
done
say "build log tails:"
grep -E "TEST_EXIT=|BUILD_EXIT=|^test result:|panicked|error\[E" /tmp/pp_build41.log | tee -a "$LOG"
BUILD_EXIT=$(grep -oE "BUILD_EXIT=[0-9]+" /tmp/pp_build41.log | tail -1 | cut -d= -f2)
[[ "${BUILD_EXIT:-1}" == "0" ]] || { say "SKIP restart: build 非 0"; exit 1; }

# 2) 记下旧日志的 batch/seal 计数与水位，重启后对比
BEFORE_BATCH=$(grep -acE "\[appchain-(batch|frame|seal|pipeline)\]|batch sealed|frame sealed" /tmp/texas.log 2>/dev/null || echo 0)
say "旧日志 batch 类行数=$BEFORE_BATCH"

./scripts/dev-monad.sh >>"$LOG" 2>&1
sleep 25
curl -sf -m 3 http://127.0.0.1:9001/api/tables >/dev/null && say "服务端就绪" || say "服务端未就绪"

# 3) 三个钱包真存款（各 3 MON），再顺序入座
B=0x5FbDB2315678afecb367f032d93F642f64180aa3
PK=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
WALLETS="0x444ce7099d2b5386a11ce7099d2b5386a11ce714 0x555ce7099d2b5386a11ce7099d2b5386a11ce715 0x666ce7099d2b5386a11ce7099d2b5386a11ce716"
for W in $WALLETS; do
  cast send --rpc-url http://127.0.0.1:8545 --private-key $PK \
    "$B" 'depositNative(address)' "$W" --value 3ether >>"$LOG" 2>&1 && say "deposit ok $W"
done

n=1
for W in $WALLETS; do
  curl -sX POST http://127.0.0.1:9001/api/dev/bot -H 'content-type: application/json' \
    -d "{\"wallet\":\"$W\",\"depositTxHash\":\"\",\"seatId\":$n}" | tee -a "$LOG"; echo >>"$LOG"
  say "bot seat $n ($W)"
  n=$((n+1)); sleep 13
done

# 4) 观察 12 分钟：每 2 分钟记录 batch 行数、parity、proven 计数、note not proven 计数
for i in $(seq 1 6); do
  sleep 120
  B2=$(grep -acE "batch sealed|frame sealed|\[appchain-exit\]" /tmp/texas.log 2>/dev/null || echo 0)
  P=$(grep -acE "parity OK" /tmp/texas.log 2>/dev/null || echo 0)
  PP=$(grep -acE "proven=true" /tmp/texas.log 2>/dev/null || echo 0)
  NP=$(grep -acE "note not proven" /tmp/texas.log 2>/dev/null || echo 0)
  say "tick$i batchlines=$B2 parity=$P proven_true=$PP note_not_proven=$NP"
done

echo "=== SUMMARY ===" | tee -a "$LOG"
grep -aE "proven=true" /tmp/texas.log | sed -e 's/\x1b\[[0-9;]*m//g' | tail -5 | tee -a "$LOG"
grep -aE "appchain-exit" /tmp/texas.log | sed -e 's/\x1b\[[0-9;]*m//g' | tail -5 | tee -a "$LOG"
tail -3 /tmp/texas.log | sed -e 's/\x1b\[[0-9;]*m//g' | tee -a "$LOG"
