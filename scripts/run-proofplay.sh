#!/usr/bin/env bash
# ProofPlay v2 — One-Click Full-Stack Orchestrator
# Stack: Local Monad Devnet (Anvil 10143) + Monad Settlement Contracts + MagnetarVM Gateway (:9090) + Next.js Web (:3000)
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export PATH="${HOME}/.foundry/bin:${HOME}/.cargo/bin:${PATH}"

STATE_DIR="${ROOT_DIR}/.proofplay"
PID_DIR="${STATE_DIR}/pids"
LOG_DIR="${STATE_DIR}/logs"
DEPLOY_ENV="${STATE_DIR}/deployment.env"

ANVIL_PORT="${ANVIL_PORT:-8545}"
SERVER_PORT="${SERVER_PORT:-9090}"
WEB_PORT="${WEB_PORT:-3000}"
CHAIN_ID="${CHAIN_ID:-10143}"
MONAD_RPC_URL="${MONAD_RPC_URL:-http://127.0.0.1:${ANVIL_PORT}}"

ACTION="up"
WEB_MODE="prod"
DAEMON_MODE=0
FORCE_REBUILD=0
SKIP_DEPLOY=0
STOP_ALL=0

SPAWNED_ANVIL_PID=""
SPAWNED_SERVER_PID=""
SPAWNED_WEB_PID=""

usage() {
  cat <<'EOF'
ProofPlay v2 One-Click Full-Stack Launcher

Usage:
  ./scripts/run-proofplay.sh [command] [options]

Commands:
  up        Start Anvil (:8545), deploy Monad contracts, start Gateway (:9090) & Web (:3000 prod) [default]
  dev       Start full stack with Next.js in hot-reload dev mode (:3000)
  daemon    Start full stack in background, wait for health checks, and write PIDs to .proofplay/
  status    Show live health of Anvil, MagnetarVM Gateway, Web UI, and deployed contract addresses
  stop      Stop background ProofPlay processes (add --all to also terminate external port listeners)
  logs      Tail .proofplay/logs/{anvil,server,web}.log
  build     Build RV64IM Guest ELFs, proofplay-server, Monad contracts, and Next.js production bundle
  help      Show this message

Options:
  --dev                 Run Next.js in development mode (pnpm dev)
  -d, --daemon          Run all services as background daemons
  --rebuild             Force rebuild of Guest ELFs, proofplay-server, and Next.js bundle
  --no-deploy           Reuse existing contract addresses in .proofplay/deployment.env if on-chain code exists
  --all                 With 'stop', also kill any process listening on ANVIL_PORT/SERVER_PORT/WEB_PORT
  --anvil-port <port>   Override local Monad Anvil RPC port (default: 8545)
  --server-port <port>  Override MagnetarVM Gateway port (default: 9090)
  --web-port <port>     Override Next.js Web port (default: 3000)
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    up|start)
      ACTION="up"
      shift
      ;;
    dev)
      ACTION="up"
      WEB_MODE="dev"
      shift
      ;;
    daemon)
      ACTION="up"
      DAEMON_MODE=1
      shift
      ;;
    status|stop|logs|build)
      ACTION="$1"
      shift
      ;;
    help|-h|--help)
      usage
      exit 0
      ;;
    --dev)
      WEB_MODE="dev"
      shift
      ;;
    -d|--daemon)
      DAEMON_MODE=1
      shift
      ;;
    --rebuild)
      FORCE_REBUILD=1
      shift
      ;;
    --no-deploy)
      SKIP_DEPLOY=1
      shift
      ;;
    --all)
      STOP_ALL=1
      shift
      ;;
    --anvil-port)
      ANVIL_PORT="$2"
      MONAD_RPC_URL="http://127.0.0.1:${ANVIL_PORT}"
      shift 2
      ;;
    --server-port)
      SERVER_PORT="$2"
      shift 2
      ;;
    --web-port)
      WEB_PORT="$2"
      shift 2
      ;;
    *)
      echo "[ERROR] Unknown argument: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

mkdir -p "${PID_DIR}" "${LOG_DIR}"

log_step() {
  printf "\n\033[1;32m==> %s\033[0m\n" "$1"
}

log_info() {
  printf "    %s\n" "$1"
}

log_warn() {
  printf "\033[1;33m[WARN]\033[0m %s\n" "$1" >&2
}

die() {
  printf "\033[1;31m[ERROR]\033[0m %s\n" "$1" >&2
  exit 1
}

require_cmd() {
  local cmd="$1"
  local hint="$2"
  if ! command -v "${cmd}" >/dev/null 2>&1; then
    die "Missing required tool '${cmd}'. ${hint}"
  fi
}

preflight_checks() {
  require_cmd anvil "Install Foundry: curl -L https://foundry.paradigm.xyz | bash && foundryup"
  require_cmd forge "Install Foundry: curl -L https://foundry.paradigm.xyz | bash && foundryup"
  require_cmd cast "Install Foundry: curl -L https://foundry.paradigm.xyz | bash && foundryup"
  require_cmd cargo "Install Rust via https://rustup.rs"
  require_cmd pnpm "Install pnpm: corepack enable && corepack prepare pnpm@latest --activate"
  require_cmd curl "curl is required for service health checks"
  require_cmd lsof "lsof is required for port checks"
}

port_pids() {
  local port="$1"
  lsof -tiTCP:"${port}" -sTCP:LISTEN 2>/dev/null || true
}

kill_pid_file() {
  local name="$1"
  local pid_file="${PID_DIR}/${name}.pid"
  if [[ -f "${pid_file}" ]]; then
    local pid
    pid="$(cat "${pid_file}" 2>/dev/null || true)"
    if [[ -n "${pid}" ]] && kill -0 "${pid}" 2>/dev/null; then
      kill "${pid}" 2>/dev/null || true
      for _ in {1..15}; do
        kill -0 "${pid}" 2>/dev/null || break
        sleep 0.2
      done
      kill -9 "${pid}" 2>/dev/null || true
      log_info "Stopped ${name} (PID ${pid})"
    fi
    rm -f "${pid_file}"
  fi
}

kill_port_listeners() {
  local port="$1"
  local label="$2"
  local pids
  pids="$(port_pids "${port}")"
  if [[ -n "${pids}" ]]; then
    for pid in ${pids}; do
      kill "${pid}" 2>/dev/null || true
    done
    sleep 0.4
    pids="$(port_pids "${port}")"
    for pid in ${pids}; do
      kill -9 "${pid}" 2>/dev/null || true
    done
    log_info "Cleared listener on :${port} (${label})"
  fi
}

rpc_healthy() {
  curl -sf -X POST "${MONAD_RPC_URL}" \
    -H "Content-Type: application/json" \
    --data '{"jsonrpc":"2.0","method":"eth_chainId","params":[],"id":1}' >/dev/null 2>&1
}

wait_for_url() {
  local url="$1"
  local label="$2"
  local retries="${3:-40}"
  for ((i = 1; i <= retries; i++)); do
    if curl -sf "${url}" >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.25
  done
  die "${label} failed to become ready at ${url} (check logs in ${LOG_DIR})"
}

ensure_builds() {
  local guests=("guest-round" "guest-rollup-batch" "guest-challenge")
  for g in "${guests[@]}"; do
    local elf="${ROOT_DIR}/platform/guests/${g}/target/riscv64im-unknown-none-elf/release/${g}"
    if [[ "${FORCE_REBUILD}" -eq 1 || ! -f "${elf}" ]]; then
      log_step "Building MagnetarVM RV64IM Guest Circuit: ${g}"
      (
        cd "${ROOT_DIR}/platform/guests/${g}"
        cargo build --release -Z json-target-spec -Z build-std=core,alloc
      )
    fi
  done

  local server_bin="${ROOT_DIR}/platform/target/release/proofplay-server"
  if [[ "${FORCE_REBUILD}" -eq 1 || ! -x "${server_bin}" ]]; then
    log_step "Building MagnetarVM + poker_protocol Gateway (proofplay-server --release)"
    (
      cd "${ROOT_DIR}/platform"
      cargo build --release -p proofplay-server
    )
  fi

  if [[ ! -d "${ROOT_DIR}/web/node_modules" ]]; then
    log_step "Installing Web Dependencies (pnpm install)"
    (
      cd "${ROOT_DIR}/web"
      pnpm install
    )
  fi

  if [[ "${WEB_MODE}" == "prod" ]]; then
    if [[ "${FORCE_REBUILD}" -eq 1 || ! -f "${ROOT_DIR}/web/.next/BUILD_ID" ]]; then
      log_step "Building Next.js Production Web Bundle"
      (
        cd "${ROOT_DIR}/web"
        PROOFPLAY_SERVER_URL="http://127.0.0.1:${SERVER_PORT}" pnpm build
      )
    fi
  fi
}

cmd_build() {
  preflight_checks
  FORCE_REBUILD=1
  WEB_MODE="prod"
  ensure_builds
  log_step "Building Monad Settlement Contracts (forge build)"
  (
    cd "${ROOT_DIR}/contracts/monad"
    forge build
  )
  log_step "All ProofPlay v2 artifacts built successfully."
}

cmd_stop() {
  log_step "Stopping ProofPlay v2 services"
  kill_pid_file "web"
  kill_pid_file "server"
  kill_pid_file "anvil"
  if [[ "${STOP_ALL}" -eq 1 ]]; then
    kill_port_listeners "${WEB_PORT}" "web"
    kill_port_listeners "${SERVER_PORT}" "proofplay-server"
    kill_port_listeners "${ANVIL_PORT}" "anvil"
  fi
  log_info "Done."
}

cmd_status() {
  printf "\033[1;36m=== ProofPlay v2 Stack Status ===\033[0m\n"
  if rpc_healthy; then
    local block_num
    block_num="$(cast block-number --rpc-url "${MONAD_RPC_URL}" 2>/dev/null || echo "?")"
    printf "  [UP]   Monad Anvil RPC     %s (ChainId %s, Block #%s)\n" "${MONAD_RPC_URL}" "${CHAIN_ID}" "${block_num}"
  else
    printf "  [DOWN] Monad Anvil RPC     %s\n" "${MONAD_RPC_URL}"
  fi

  local health_json
  if health_json="$(curl -sf "http://127.0.0.1:${SERVER_PORT}/api/health" 2>/dev/null)"; then
    printf "  [UP]   MagnetarVM Gateway  http://127.0.0.1:%s/api/health\n" "${SERVER_PORT}"
    printf "         %s\n" "${health_json}"
  else
    printf "  [DOWN] MagnetarVM Gateway  http://127.0.0.1:%s\n" "${SERVER_PORT}"
  fi

  if curl -sf -I "http://127.0.0.1:${WEB_PORT}" >/dev/null 2>&1; then
    printf "  [UP]   ProofPlay Web UI    http://localhost:%s\n" "${WEB_PORT}"
  else
    printf "  [DOWN] ProofPlay Web UI    http://localhost:%s\n" "${WEB_PORT}"
  fi

  if [[ -f "${DEPLOY_ENV}" ]]; then
    printf "\n\033[1;36m=== Deployed Monad Contracts (%s) ===\033[0m\n" "${DEPLOY_ENV#${ROOT_DIR}/}"
    sed 's/^/  /' "${DEPLOY_ENV}"
  fi
}

cmd_logs() {
  log_step "Tailing ProofPlay logs (${LOG_DIR})"
  touch "${LOG_DIR}/anvil.log" "${LOG_DIR}/server.log" "${LOG_DIR}/web.log"
  tail -n 40 -f "${LOG_DIR}/anvil.log" "${LOG_DIR}/server.log" "${LOG_DIR}/web.log"
}

cleanup_foreground() {
  echo ""
  log_step "Shutting down ProofPlay foreground session..."
  if [[ -n "${SPAWNED_WEB_PID}" ]] && kill -0 "${SPAWNED_WEB_PID}" 2>/dev/null; then
    kill "${SPAWNED_WEB_PID}" 2>/dev/null || true
    rm -f "${PID_DIR}/web.pid"
  fi
  if [[ -n "${SPAWNED_SERVER_PID}" ]] && kill -0 "${SPAWNED_SERVER_PID}" 2>/dev/null; then
    kill "${SPAWNED_SERVER_PID}" 2>/dev/null || true
    rm -f "${PID_DIR}/server.pid"
  fi
  if [[ -n "${SPAWNED_ANVIL_PID}" ]] && kill -0 "${SPAWNED_ANVIL_PID}" 2>/dev/null; then
    kill "${SPAWNED_ANVIL_PID}" 2>/dev/null || true
    rm -f "${PID_DIR}/anvil.pid"
  fi
}

extract_kv() {
  local text="$1"
  local key="$2"
  echo "${text}" | awk -v k="${key}" '$1 == k {print $NF}' | tail -n 1
}

extract_deploy_addr() {
  local text="$1"
  local label="$2"
  echo "${text}" | awk -F':' -v k="${label}" '$1 ~ k {gsub(/[[:space:]]/, "", $2); print $2}' | tail -n 1
}

deploy_or_reuse_contracts() {
  local server_bin="${ROOT_DIR}/platform/target/release/proofplay-server"
  local genesis_out
  genesis_out="$("${server_bin}" --print-genesis)"

  local rollup_rom challenge_rom genesis_state genesis_vault
  rollup_rom="$(extract_kv "${genesis_out}" "ROLLUP_ROM_DIGEST")"
  challenge_rom="$(extract_kv "${genesis_out}" "CHALLENGE_ROM_DIGEST")"
  genesis_state="$(extract_kv "${genesis_out}" "GENESIS_STATE_ROOT")"
  genesis_vault="$(extract_kv "${genesis_out}" "GENESIS_VAULT_ROOT")"

  if [[ "${SKIP_DEPLOY}" -eq 1 && -f "${DEPLOY_ENV}" ]]; then
    # shellcheck disable=SC1090
    source "${DEPLOY_ENV}"
    if [[ -n "${MONAD_INBOX_ADDRESS:-}" ]]; then
      local code
      code="$(cast code "${MONAD_INBOX_ADDRESS}" --rpc-url "${MONAD_RPC_URL}" 2>/dev/null || echo "0x")"
      if [[ "${code}" != "0x" && "${#code}" -gt 4 ]]; then
        log_info "Reusing live ProofPlayInbox on ChainId ${CHAIN_ID}: ${MONAD_INBOX_ADDRESS}"
        return 0
      fi
    fi
    log_warn "No bytecode found at saved MONAD_INBOX_ADDRESS; deploying fresh contracts."
  fi

  log_step "[2/4] Deploying ProofPlay Monad Settlement & Anti-Abort Suite"
  log_info "ROLLUP_ROM_DIGEST    = ${rollup_rom}"
  log_info "CHALLENGE_ROM_DIGEST = ${challenge_rom}"
  log_info "GENESIS_STATE_ROOT   = ${genesis_state}"
  log_info "GENESIS_VAULT_ROOT   = ${genesis_vault}"

  local deploy_out
  deploy_out="$(
    cd "${ROOT_DIR}/contracts/monad"
    ROLLUP_ROM_DIGEST="${rollup_rom}" \
    CHALLENGE_ROM_DIGEST="${challenge_rom}" \
    GENESIS_STATE_ROOT="${genesis_state}" \
    GENESIS_VAULT_ROOT="${genesis_vault}" \
    forge script script/DeployProofPlay.s.sol --rpc-url "${MONAD_RPC_URL}" --broadcast 2>&1
  )"
  printf "%s\n" "${deploy_out}" >"${LOG_DIR}/deploy.log"

  local bridge_addr verifier_addr inbox_addr outbox_addr vault_addr escape_addr
  bridge_addr="$(extract_deploy_addr "${deploy_out}" "L1Bridge")"
  verifier_addr="$(extract_deploy_addr "${deploy_out}" "MagnetarVerifier")"
  inbox_addr="$(extract_deploy_addr "${deploy_out}" "ProofPlayInbox")"
  outbox_addr="$(extract_deploy_addr "${deploy_out}" "L1Outbox")"
  vault_addr="$(extract_deploy_addr "${deploy_out}" "HouseVaultLP")"
  escape_addr="$(extract_deploy_addr "${deploy_out}" "EscapeHatch")"

  [[ -n "${inbox_addr}" ]] || die "Failed to parse ProofPlayInbox address (see ${LOG_DIR}/deploy.log)"

  cat >"${DEPLOY_ENV}" <<EOF
MONAD_RPC_URL=${MONAD_RPC_URL}
CHAIN_ID=${CHAIN_ID}
L1_BRIDGE_ADDRESS=${bridge_addr}
MAGNETAR_VERIFIER_ADDRESS=${verifier_addr}
MONAD_INBOX_ADDRESS=${inbox_addr}
L1_OUTBOX_ADDRESS=${outbox_addr}
HOUSE_VAULT_ADDRESS=${vault_addr}
ESCAPE_HATCH_ADDRESS=${escape_addr}
ROLLUP_ROM_DIGEST=${rollup_rom}
CHALLENGE_ROM_DIGEST=${challenge_rom}
GENESIS_STATE_ROOT=${genesis_state}
GENESIS_VAULT_ROOT=${genesis_vault}
EOF

  export MONAD_INBOX_ADDRESS="${inbox_addr}"
  log_info "L1Bridge         : ${bridge_addr}"
  log_info "MagnetarVerifier : ${verifier_addr}"
  log_info "ProofPlayInbox   : ${inbox_addr}"
  log_info "L1Outbox         : ${outbox_addr}"
  log_info "HouseVaultLP     : ${vault_addr}"
  log_info "EscapeHatch      : ${escape_addr}"
}

cmd_up() {
  preflight_checks
  ensure_builds

  log_step "[1/4] Ensuring Local Monad Devnet (Anvil ChainId ${CHAIN_ID} on :${ANVIL_PORT})"
  if rpc_healthy; then
    log_info "Reusing running Monad RPC at ${MONAD_RPC_URL}"
  else
    kill_pid_file "anvil"
    kill_port_listeners "${ANVIL_PORT}" "anvil"
    anvil --chain-id "${CHAIN_ID}" --port "${ANVIL_PORT}" >"${LOG_DIR}/anvil.log" 2>&1 &
    SPAWNED_ANVIL_PID="$!"
    echo "${SPAWNED_ANVIL_PID}" >"${PID_DIR}/anvil.pid"
    for _ in {1..30}; do
      rpc_healthy && break
      sleep 0.2
    done
    rpc_healthy || die "Anvil failed to start on :${ANVIL_PORT} (see ${LOG_DIR}/anvil.log)"
    log_info "Started Anvil (PID ${SPAWNED_ANVIL_PID})"
  fi

  deploy_or_reuse_contracts
  # shellcheck disable=SC1090
  source "${DEPLOY_ENV}"

  log_step "[3/4] Starting MagnetarVM + poker_protocol Gateway (:${SERVER_PORT})"
  kill_pid_file "server"
  kill_port_listeners "${SERVER_PORT}" "proofplay-server"
  PORT="${SERVER_PORT}" \
  MONAD_RPC_URL="${MONAD_RPC_URL}" \
  MONAD_INBOX_ADDRESS="${MONAD_INBOX_ADDRESS}" \
    "${ROOT_DIR}/platform/target/release/proofplay-server" >"${LOG_DIR}/server.log" 2>&1 &
  SPAWNED_SERVER_PID="$!"
  echo "${SPAWNED_SERVER_PID}" >"${PID_DIR}/server.pid"
  wait_for_url "http://127.0.0.1:${SERVER_PORT}/api/health" "MagnetarVM Gateway" 40
  log_info "Gateway ready at http://127.0.0.1:${SERVER_PORT} (PID ${SPAWNED_SERVER_PID})"

  log_step "[4/4] Starting ProofPlay Next.js Web Platform (:${WEB_PORT}, mode=${WEB_MODE})"
  kill_pid_file "web"
  kill_port_listeners "${WEB_PORT}" "web"

  local web_cmd=("pnpm" "start" "-p" "${WEB_PORT}")
  if [[ "${WEB_MODE}" == "dev" ]]; then
    web_cmd=("pnpm" "dev" "-p" "${WEB_PORT}")
  fi

  if [[ "${DAEMON_MODE}" -eq 1 ]]; then
    (
      cd "${ROOT_DIR}/web"
      PROOFPLAY_SERVER_URL="http://127.0.0.1:${SERVER_PORT}" \
        "${web_cmd[@]}" >"${LOG_DIR}/web.log" 2>&1
    ) &
    SPAWNED_WEB_PID="$!"
    echo "${SPAWNED_WEB_PID}" >"${PID_DIR}/web.pid"
    wait_for_url "http://127.0.0.1:${WEB_PORT}" "ProofPlay Web UI" 60
    print_banner
    exit 0
  fi

  trap cleanup_foreground INT TERM EXIT
  (
    cd "${ROOT_DIR}/web"
    PROOFPLAY_SERVER_URL="http://127.0.0.1:${SERVER_PORT}" \
      "${web_cmd[@]}" >"${LOG_DIR}/web.log" 2>&1
  ) &
  SPAWNED_WEB_PID="$!"
  echo "${SPAWNED_WEB_PID}" >"${PID_DIR}/web.pid"
  wait_for_url "http://127.0.0.1:${WEB_PORT}" "ProofPlay Web UI" 60
  print_banner
  printf "\n  Press Ctrl+C to stop all services (or run './scripts/run-proofplay.sh logs' in another terminal).\n\n"
  wait "${SPAWNED_WEB_PID}"
}

print_banner() {
  cat <<EOF

========================================================================
  ProofPlay v2 Full-Stack Platform Ready
========================================================================
  Web Arena     : http://localhost:${WEB_PORT}
  ZK Gateway    : http://127.0.0.1:${SERVER_PORT}/api/health
  Monad Devnet  : ${MONAD_RPC_URL} (ChainId ${CHAIN_ID})
  ProofPlayInbox: ${MONAD_INBOX_ADDRESS}
  HouseVaultLP  : ${HOUSE_VAULT_ADDRESS}
  L1Bridge      : ${L1_BRIDGE_ADDRESS}
  Logs          : ${LOG_DIR#${ROOT_DIR}/}/{anvil,server,web}.log
========================================================================
EOF
}

case "${ACTION}" in
  up)     cmd_up ;;
  status) cmd_status ;;
  stop)   cmd_stop ;;
  logs)   cmd_logs ;;
  build)  cmd_build ;;
  *)      die "Unsupported action: ${ACTION}" ;;
esac
