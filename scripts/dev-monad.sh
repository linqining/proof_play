#!/usr/bin/env bash
# Monad 本地全流程启动（anvil 当 Monad devnet）——可复现的「跑通」入口。
#
#   ./scripts/dev-monad.sh            # 起服务端 + client（:5174）
#   ./scripts/dev-monad.sh --rebuild  # 先 cargo build -p texas
#
# 与 scripts/dev.sh 的区别：dev.sh 是 Starknet-devnet 主线，会把
# client/.env.development.local 覆写成 Starknet 变量；本脚本用 .env.smoke
# 的 Monad 组合，不写任何 env 文件。
set -euo pipefail
cd "$(dirname "$0")/.."

ANVIL_RPC=${MONAD_RPC_URL:-http://127.0.0.1:8545}
CLIENT_PORT=${CLIENT_PORT:-5174}

# 1) 载入 .env.smoke（JWT_SECRET / TEXAS_PROVER_MODE / TEXAS_APPCHAIN_PROVIDER /
#    MONAD_* / STARKNET_TREASURY_ADDRESS / MAX_PLAYERS_PER_TABLE）
if [[ ! -f .env.smoke ]]; then
  echo "✗ 缺少 .env.smoke（服务端启动必需）" >&2
  exit 1
fi
set -a; . ./.env.smoke; set +a

# 2) anvil 必须在跑，否则买入（L1Bridge.depositNative）与出金（payout）都无链可发
if ! curl -sf -m 2 -X POST "$ANVIL_RPC" -H 'content-type: application/json' \
     -d '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' >/dev/null; then
  echo "✗ anvil 未响应 $ANVIL_RPC —— 先起：anvil --chain-id 10143"
  echo "  桥未部署时再跑：forge script script/DeployDevL1Bridge.s.sol --rpc-url $ANVIL_RPC --broadcast"
  exit 1
fi

# 2b) 证明线程栈必须到位：tokio 的 builder 管不到上游 poker_appchain pipeline 的
#     裸 std::thread::spawn，缺 RUST_MIN_STACK 时一手 settle 出证就会栈溢出并 abort
#     整个服务进程（2026-10-09 实测死于第 13 手）。缺了就当场补，别让冒烟跑一半消失。
if [[ -z "${RUST_MIN_STACK:-}" ]]; then
  export RUST_MIN_STACK=67108864
  echo "↻ RUST_MIN_STACK 未设置，已补为 64 MiB（证明线程栈下限，见 .env.smoke 注释）"
fi

# 3) 轮换 operator 游戏密钥：跨重启复用旧 key 会让 VM mirror 与牌桌相位分叉
#    （reveal 报「decrypted plaintext is not a canonical Texas Poker card」，
#     整桌卡在 mirror=Waiting / server=Flop，无手可打）。
if [[ -f data/operator-game-key.json ]]; then
  mv data/operator-game-key.json "data/operator-game-key.$(date +%s).bak.json"
  echo "↻ 已轮换 data/operator-game-key.json（避免跨重启 deck 分叉）"
fi

if [[ "${1:-}" == "--rebuild" ]]; then
  echo "▶ cargo build -p texas"
  cargo build -p texas
fi

# 4) 服务端（:9001）
pkill -f 'target/debug/texas' 2>/dev/null || true
sleep 1
nohup ./target/debug/texas > /tmp/texas.log 2>&1 &
echo "▶ texas :${PORT:-9001} → /tmp/texas.log"

# 5) client（:5174；5173 常被其它项目 strictPort 占用，故显式指定端口）
cd client
if [[ ! -d node_modules ]]; then pnpm install; fi
nohup ./node_modules/.bin/vite --port "$CLIENT_PORT" --strictPort \
  > /tmp/proofplay-client.log 2>&1 &
echo "▶ client http://localhost:$CLIENT_PORT → /tmp/proofplay-client.log"
echo
echo "── 冒烟：注入「真存款已买入」的 bot（顺序，间隔 13s；并发入座会撞 InvalidRemaskProof）"
echo "  2026-10-09 实测：只有走真 depositNative 的座位才会打通结算终态——"
echo "  无存款的 bot 买入是 note 侧 mock，链条终态（appchain-exit proven=true）拿不到。"
echo "  # 1) 三个钱包各自在 L1Bridge 存 3 MON（anvil 解锁账户 #0 付 gas）"
echo "  B=0x5FbDB2315678afecb367f032d93F642f64180aa3"
echo "  for W in 0x444ce7099d2b5386a11ce7099d2b5386a11ce714 0x555ce7099d2b5386a11ce7099d2b5386a11ce715 0x666ce7099d2b5386a11ce7099d2b5386a11ce716; do"
echo "    cast send --rpc-url $ANVIL_RPC --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 \\"
echo "      \$B 'depositNative(address)' \$W --value 3ether; done"
echo "  # 2) 顺序入座（depositTxHash 留空：服务端按事件扫 note，不依赖你贴的哈希）"
echo "  n=1; for W in 同上三个钱包; do"
echo "    curl -sX POST http://127.0.0.1:9001/api/dev/bot -H 'content-type: application/json' \\"
echo "      -d '{\"wallet\":\"'\"\$W\"'\",\"depositTxHash\":\"\",\"seatId\":'\$n'}'; sleep 13; n=\$((n+1)); done"
echo "  # 3) 判跑通看 parity OK 与 [appchain-exit] … proven=true（不是 settled: 计数——"
echo "  #    弃牌获胜的手不打印 settled:）；节奏 ~2-5 分钟/手"
echo "  grep -cE 'parity OK' /tmp/texas.log; grep 'appchain-exit' /tmp/texas.log | tail"
