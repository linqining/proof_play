#!/usr/bin/env bash
# 结算腿终态证据：用**合法 felt** 的 dev 钱包（<2^251）注入 2 个 bot，看
# parity OK 与 [appchain-exit] … proven=true 是否在批驱动心跳下重新出现。
# 上一轮 128 次 [hand-abort] VOID (unprovable) 的原因是注入用的
# 0x444c…/0x555c…/0x666c… 首字节 ≥0x80 之外的量级（超过 Stark 域素数），
# live mirror bootstrap 报 `bad wallet felt`——这是坑 1 的同一件事，不是服务缺陷。
set -uo pipefail
export PATH="$HOME/.foundry/bin:$PATH"
cd /Users/mac/projects/proof_play
LOG=/tmp/pp_verify43.log; : >"$LOG"
say(){ echo "[$(date -u +%H:%M:%S)] $*" | tee -a "$LOG"; }
# 先干净重启：上一批无效钱包的 bot 还占着座位，会继续把每手打成 VOID
./scripts/dev-monad.sh >/tmp/pp_run44.log 2>&1
say "server restarted pid=$(pgrep -f 'target/debug/texas' | head -1)"
sleep 20
RPC=http://127.0.0.1:8545
B=0x5FbDB2315678afecb367f032d93F642f64180aa3
PK=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
W="0x70997970C51812dcC4a07c1F358b243Be0052621 0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC"
for x in $W; do
  cast send --rpc-url $RPC --private-key $PK "$B" 'depositNative(address)' "$x" --value 3ether >>"$LOG" 2>&1 \
    && say "deposit ok $x" || say "deposit FAILED $x"
done
sleep 20
say "deposit mint lines = $(grep -ac 'deposit mint' /tmp/texas.log)"
n=1
for x in $W; do
  printf '[%s] bot seat %s -> ' "$(date -u +%H:%M:%S)" "$n" | tee -a "$LOG"
  curl -s -m 8 -w ' [http %{http_code}]\n' -X POST http://127.0.0.1:9001/api/dev/bot \
    -H 'content-type: application/json' -d "{\"wallet\":\"$x\",\"depositTxHash\":\"\",\"seatId\":$n}" | tee -a "$LOG"
  n=$((n+1)); sleep 13
done
for i in $(seq 1 40); do
  sleep 20
  sed -e 's/\x1b\[[0-9;]*m//g' /tmp/texas.log > /tmp/t53.txt
  PP=$(grep -ac 'proven=true' /tmp/t53.txt); PAR=$(grep -ac 'parity OK' /tmp/t53.txt)
  say "tick$i parity=$PAR proven_true=$PP bad_felt=$(grep -ac 'bad wallet felt' /tmp/t53.txt) unprovable=$(grep -ac unprovable /tmp/t53.txt) sealed=$(grep -ac 'batch sealed' /tmp/t53.txt)"
  [ "${PP:-0}" -ge 1 ] && break
done
echo "=== SUMMARY ===" | tee -a "$LOG"
grep -a 'appchain-exit\|batch sealed' /tmp/t53.txt | tail -6 | cut -c1-200 | tee -a "$LOG"
