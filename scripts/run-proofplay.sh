#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FOUNDRY_BIN="${HOME}/.foundry/bin"
MONAD_RPC_URL="${MONAD_RPC_URL:-http://127.0.0.1:8545}"

echo "=== [1/4] Starting Local Monad Devnet (Anvil ChainId 10143) ==="
if ! lsof -i :8545 >/dev/null 2>&1; then
  "${FOUNDRY_BIN}/anvil" --chain-id 10143 --port 8545 >/tmp/proofplay-anvil.log 2>&1 &
  sleep 1.5
fi

echo "=== [2/4] Deploying ProofPlay Monad Settlement Contracts ==="
GENESIS_OUT="$("${ROOT_DIR}/platform/target/release/proofplay-server" --print-genesis)"
echo "${GENESIS_OUT}"

DEPLOY_OUT="$(cd "${ROOT_DIR}/contracts/monad" && "${FOUNDRY_BIN}/forge" script script/DeployProofPlay.s.sol --rpc-url "${MONAD_RPC_URL}" --broadcast)"
INBOX_ADDR="$(echo "${DEPLOY_OUT}" | awk '/ProofPlayInbox/ {print $NF}' | tail -n 1)"
echo "  Deployed ProofPlayInbox: ${INBOX_ADDR}"

echo "=== [3/4] Starting MagnetarVM + poker_protocol Gateway (:9090) ==="
MONAD_RPC_URL="${MONAD_RPC_URL}" MONAD_INBOX_ADDRESS="${INBOX_ADDR}" \
  "${ROOT_DIR}/platform/target/release/proofplay-server" >/tmp/proofplay-server.log 2>&1 &
sleep 1

echo "=== [4/4] Starting ProofPlay Next.js Web Platform (:3000) ==="
cd "${ROOT_DIR}/web"
exec pnpm start
