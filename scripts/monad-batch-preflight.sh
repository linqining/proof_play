#!/usr/bin/env bash
# =============================================================================
# monad-batch-preflight.sh —— 服务器交付前的只读体检（不写链、不花 gas）
#
# 面向「等我把项目交给你，你在服务器上部署」这一步：把散在 runbook 里的前置条件
# 变成一条能跑的检查。判据全部来自实测（RPC 口径、字序口径、根一次性口径），
# 不做"看起来对就行"的猜测性放行——任何硬项 FAIL 即非零退出。
#
# 用法：
#   scripts/monad-batch-preflight.sh                 # 全量体检
#   MONAD_KEY_FILE=/secure/path/key scripts/monad-batch-preflight.sh
#   WITH_CLIENT=1 scripts/monad-batch-preflight.sh   # 顺带体检前端（Privy/依赖）
#
# 退出码：0 = 可以跑结算（可能有 WARN）；1 = 有 FAIL，先修再上线。
#
# 环境变量（与 settle_batch_monad.sh 同一套命名）：
#   MONAD_TESTNET_RPC_URL / MONAD_KEY_FILE / MON_MIN_BALANCE
#   SETTLEBATCH_ADDR / ZCHAIN_CONTRACTS / CAST / PY / WITH_CLIENT
# =============================================================================
set -uo pipefail
cd "$(dirname "$0")/.."

RPC="${MONAD_TESTNET_RPC_URL:-https://testnet-rpc.monad.xyz}"
CHAIN_ID=10143
KEY_FILE="${MONAD_KEY_FILE:-${HOME}/.config/proof-play/monad_testnet_operator.key}"
CAST="${CAST:-$(command -v cast 2>/dev/null || echo "$HOME/.foundry/bin/cast")}"
# 产物目录必须与 deploy_wrap_batch_monad.sh 的选取口径**完全一致**：
# 显式 ZCHAIN_CONTRACTS 优先，否则本仓库 contracts/monad（有 out/solc/*.bin 时），
# 最后才回落兄弟仓库。以前这里写死 ../zchain，于是本仓库刚重编的新 .bin 根本没被
# 审计过——门禁对着一个部署不会读的目录报 FAIL（真阴的假红），反过来若 zchain 那份
# 恰好更新，它会对着真正要部署的旧 bytecode 报 PASS（更危险的假绿）。
ROOT="$(pwd)"
CANDIDATES=()
if [[ -n "${ZCHAIN_CONTRACTS:-}" ]]; then
  CANDIDATES=("$ZCHAIN_CONTRACTS")
else
  for c in "$ROOT/contracts/monad" "$ROOT/../zchain/contracts/monad"; do
    compgen -G "$c/out/solc/*.bin" >/dev/null 2>&1 && CANDIDATES+=("$c")
  done
fi
[[ ${#CANDIDATES[@]} -gt 0 ]] || CANDIDATES=("contracts/monad")
CONTRACTS_DIR="${CANDIDATES[0]}"
# 门槛 0.5 MON 的理由（数字全部 2026-10-12 本地 anvil 跑真金向量实测，不是估算）：
#   2026-10-12 用免费 eth_call 实测：链上三个已部署 verifier 带的都是迁移前的旧 VK
#   （新金向量证明 verifyProof 全 false），所以广播前**必须**先 MODE=expand 现部署
#   一对新实例。expand 一条命令要花的是「两台合约 + 一笔结算」：
#     部署 Groth16VerifierBatch  limit   862,222 / gasUsed   783,838
#     部署 SettleBatch           limit   877,396 / gasUsed   797,632
#     settleBatch（K=4 真批）    limit 1,541,020 / gasUsed 1,397,855
#   按项目的 limit×price 保守口径、公共测试网 102 gwei：
#     部署 ≈0.177 MON + 结算 ≈0.157 MON = ≈0.335 MON（按 gasUsed ≈0.304 MON）
#   门槛取 0.5：够实测支出，又给报价波动留余量。留在 0.05 会放行一条注定在半路
#   花光 gas 的命令——先炸部署腿、再炸结算腿，钱花了事没成。
MIN_SETTLE_WEI="${MON_MIN_BALANCE:-500000000000000000}"
GOLDEN_SOL="contracts/monad/test/WrapBatchGolden.sol"

FAILS=0
WARNS=0
pass() { printf '  \033[32mPASS\033[0m %s\n' "$1"; }
warn() { printf '  \033[33mWARN\033[0m %s\n' "$1"; WARNS=$((WARNS + 1)); }
fail() { printf '  \033[31mFAIL\033[0m %s\n' "$1"; FAILS=$((FAILS + 1)); }
retry() {  # 测试网公共 RPC 抖动是常态：读面重试，写面不重试
  local i out
  for i in 1 2 3 4 5 6; do
    out="$("$@" 2>/dev/null)" || out=""
    [[ -n "$out" ]] && { printf '%s\n' "$out"; return 0; }
    sleep 2
  done
  printf '%s\n' "$out"; return 1
}

echo "== 1. 工具链 =="
if [[ -x "$CAST" ]]; then
  pass "cast = $CAST（$("$CAST" --version 2>/dev/null | head -1)）"
else
  fail "找不到 cast（用 CAST=/path/to/cast 指定，或装 foundry）"
fi
PY_OK=""
for c in "${PY:-}" "$(command -v python3 2>/dev/null || true)" /usr/bin/python3; do
  [[ -n "$c" && -x "$c" ]] || continue
  if "$c" -c 'import sys' >/dev/null 2>&1; then PY_OK="$c"; break; fi
done
if [[ -n "$PY_OK" ]]; then
  # removeprefix 是 3.9+：deploy_wrap_batch_monad.sh 依赖它
  if "$PY_OK" -c 'print("".removeprefix(""))' >/dev/null 2>&1; then
    pass "python3 = $PY_OK（$("$PY_OK" -V 2>&1)，支持 str.removeprefix）"
  else
    fail "python3 $PY_OK 太旧（<3.9，部署脚本用到 str.removeprefix）"
  fi
else
  fail "没有可执行的 python3（存在≠可跑：本机曾有坏掉的 x86 构建在 PATH 上）"
fi

echo "== 2. 部署私钥 =="
if [[ -f "$KEY_FILE" ]]; then
  PERM="$(stat -c '%a' "$KEY_FILE" 2>/dev/null || stat -f '%Lp' "$KEY_FILE")"
  if [[ "$PERM" == "600" || "$PERM" == "400" ]]; then
    pass "key file 权限 $PERM（仅属主可读）"
  else
    warn "key file 权限 $PERM —— 建议 chmod 600 $KEY_FILE"
  fi
  OPERATOR="$("$CAST" wallet address --private-key "$(tr -d '[:space:]' < "$KEY_FILE")" 2>/dev/null)"
  if [[ "$OPERATOR" =~ ^0x[0-9a-fA-F]{40}$ ]]; then
    pass "operator = $OPERATOR（私钥本身不打印、不入库）"
  else
    fail "无法从 $KEY_FILE 导出地址（单行 hex？前缀 0x 可省）"
  fi
else
  fail "key file 不存在：$KEY_FILE（MONAD_KEY_FILE 可覆写；私钥永远不进仓库）"
fi

echo "== 3. 链与节点 =="
CID="$(retry "$CAST" chain-id --rpc-url "$RPC" || true)"
if [[ "$CID" == "$CHAIN_ID" || "$CID" == "0x279f" ]]; then
  pass "chainId = $CID（Monad 测试网）"
else
  fail "chainId 读到 ${CID:-<空>}，期望 $CHAIN_ID / 0x279f —— RPC 地址或节点状态不对"
fi
GP="$(retry "$CAST" gas-price --rpc-url "$RPC" || true)"
[[ -n "$GP" ]] && pass "gasPrice = $GP wei" || warn "gas-price 读不到（节点抖动）"
if [[ -n "${OPERATOR:-}" ]]; then
  source scripts/lib/wei.sh   # 同一份 wei 比较口径（bash (( )) 在 >9.22 MON 会溢出）
  BAL="$(retry "$CAST" balance "$OPERATOR" --rpc-url "$RPC" | tr -d '[:space:]')"
  # 批形状从金向量本身读，不写死：改出证规模（K、证明数）后这里必须跟着变，
  # 否则门禁会拿旧形状的 cost 放行新形状的命令。放在余额判断**之前**——
  # 缺钱的人最需要知道「这一批是多大、要充多少」，而不是只看见一句「余额不足」。
  SHAPE=""
  if [[ -s "$GOLDEN_SOL" ]]; then
    PROOFS_N="$(grep -oE 'SUB_COUNT = [0-9]+' "$GOLDEN_SOL" | head -1 | grep -oE '[0-9]+')"
    STMT_N="$(grep -oE 'TOTAL_STATEMENTS = [0-9]+' "$GOLDEN_SOL" | head -1 | grep -oE '[0-9]+')"
    [[ "$PROOFS_N" =~ ^[0-9]+$ && "$STMT_N" =~ ^[0-9]+$ ]] && SHAPE=ok
  fi
  if [[ -n "$SHAPE" ]]; then
    pass "金向量批形状 = $PROOFS_N 个 wrap 证明 / $STMT_N 语句（K=4 真出证，2026-10-12）"
    [[ "$PROOFS_N" -lt 2 ]] && warn "只有 1 个证明 → MODE=subset 不可用（其 SUB_PROOFS 默认 2 > 1），只能 MODE=expand"
  else
    warn "读不到金向量形状（$GOLDEN_SOL 缺失？）——cost 判断退回默认 0.5 MON 门槛"
  fi
  if is_wei "$BAL" && wei_ge "$BAL" "$MIN_SETTLE_WEI"; then
    pass "余额 $BAL wei ≥ 门槛 $MIN_SETTLE_WEI"
    # expand 一条命令 = 部署两腿 + 结算一腿，实测上限 ≈0.335 MON（见上方 §3 头注）
    [[ -n "$SHAPE" ]] \
      && { wei_ge "$BAL" 335000000000000000 \
             && pass "余额够 MODE=expand 全命令（实测上限 ≈0.335 MON）" \
             || warn "余额 ≥ 门槛但 < 实测上限 0.335 MON：deploy 腿可能先失败——补 https://faucet.monad.xyz"; }
    # 历史口径留档：16 证明 / 64 语句的「生产形状」实测 2.42 MON，但那是迁移前旧形状
    # 的测量，且当前树里没有该形状产物（statements.json 只有 K=4）。不在这里当门槛。
    wei_ge "$BAL" 2500000000000000000 \
      && pass "余额也够旧口径的生产形状全批（16 证明，历史实测 ≈2.42 MON）" \
      || warn "若日后重跑出证到 16 证明/64 语句，需 ≈2.42 MON（现形状只需 ≈0.335 MON）"
  else
    fail "余额 ${BAL:-<读取失败>} wei < 门槛 $MIN_SETTLE_WEI —— MODE=expand 全命令实测需 ≈0.335 MON（门槛取 0.5），到 https://faucet.monad.xyz 给 $OPERATOR 领（需人工过 Cloudflare）"
  fi
fi

echo "== 4. 合约产物新鲜度（gen-sol-batch 会重写 .sol，旧 .bin 是最阴的坑）=="
echo "  审计目录 = $CONTRACTS_DIR（与 deploy 脚本同一选取口径）"
for f in Groth16VerifierBatch SettleBatch; do
  BIN="$CONTRACTS_DIR/out/solc/$f.bin"
  SOL="contracts/monad/src/$f.sol"
  if [[ ! -s "$BIN" ]]; then
    fail "缺产物 $BIN（先 forge build 再把 bytecode 落 .bin，见 runbook §1）"
    continue
  fi
  if [[ -f "$SOL" && "$SOL" -nt "$BIN" ]]; then
    fail "$SOL 比 $BIN 新 —— VK 常量已变而 bytecode 是旧的，必须重编再部署"
  else
    pass "$f.bin $(wc -c <"$BIN" | tr -d ' ') bytes，不旧于源码"
  fi
done
# 兄弟仓库里那份是另一个仓库自己的源码副本：它旧不代表本次部署有问题（deploy 不读它），
# 但两仓的 .sol 已经分叉（proof_play 走九人桌 17 词段，zchain 仍是旧 16 词），
# 谁哪天从 zchain 部署就会拿到旧形状的 verifier。这里只 WARN，把分叉显形不判红。
for other in "${CANDIDATES[@]:1}"; do
  for f in Groth16VerifierBatch SettleBatch; do
    OBIN="$other/out/solc/$f.bin"
    [[ -s "$OBIN" ]] || continue
    [[ "contracts/monad/src/$f.sol" -nt "$OBIN" ]] \
      && warn "兄弟副本 $OBIN 比本仓库源码旧（本次不部署它，但两仓已分叉）"
  done
done

echo "== 5. 链上配对与台账（只读，走 settle 脚本的 DRY 口径，不重复实现编码）=="
SB="${SETTLEBATCH_ADDR:-0x37901e99315be9cc8d210465a7c037ff911cfc0e}"
CODE="$(retry "$CAST" code "$SB" --rpc-url "$RPC" || true)"
if [[ -n "$CODE" && "$CODE" != "0x" ]]; then
  pass "SettleBatch $SB 有字节码（长度 ${#CODE} hex）"
else
  fail "SettleBatch $SB 上无代码 —— 地址错或链重置过（MODE=expand 重新部署）"
fi
# DRY 用的 MODE 必须跟出证形状一致。只有 1 个证明时 MODE=subset 的 SUB_PROOFS
# 默认 2 > 1，settle 脚本会在参数自检里直接 exit 1 —— 于是这道门把"形状不可用"
# 误报成"链上配对有问题"（实测 1 证明/4 语句形状下报 "SUB_PROOFS 必须在 1..1"，
# 那反映的是门自己传错 mode，不是链的状态）。上面已经按同一规则 warn 过只能
# MODE=expand，这里就照同一个 PROOFS_N 判据取 mode，别让两处口径分叉。
DRY_MODE=subset
[[ "${PROOFS_N:-1}" -lt 2 ]] && DRY_MODE=expand
DRY_OUT="$(DRY=1 MODE="$DRY_MODE" SETTLEBATCH_ADDR="$SB" CAST="$CAST" bash scripts/settle_batch_monad.sh 2>&1)"
DRY_RC=$?
case "$DRY_RC" in
  0) pass "DRY 全绿：verifyProof(proof#0)=1、估算与 dry eth_call 通过（可发送）" ;;
  6) warn "该实例台账已用满（根或绑定一次性）——不是故障：MODE=expand 换新实例" ;;
  4) fail "已部署 verifier 不收当前金向量证明 —— .sol 与链上 VK 不同钥，重部署后再上线" ;;
  3) fail "余额低于本笔上限成本 —— 先充值" ;;
  7) warn "RPC/gas 读取失败（测试网公共节点抖动）：$(printf '%s' "$DRY_OUT" | tail -2 | tr '\n' ' ')" ;;
  *) fail "DRY 未预期退出 $DRY_RC：$(printf '%s' "$DRY_OUT" | tail -3 | tr '\n' ' ')" ;;
esac

if [[ "${WITH_CLIENT:-0}" == "1" ]]; then
  echo "== 6. 前端（Privy 与依赖）=="
  if command -v pnpm >/dev/null 2>&1; then
    pass "pnpm 可用（client 有 link: 依赖，npm 装不动）"
  else
    fail "缺 pnpm —— client 用 npm 会 EUNSUPPORTEDPROTOCOL"
  fi
  if [[ -d client/node_modules/@privy-io ]]; then
    pass "@privy-io/react-auth 已安装"
  else
    fail "client/node_modules/@privy-io 缺失（cd client && pnpm install）"
  fi
  # 与 client/src/components/auth/PrivyProviderShell.tsx 的 PRIVY_APP_ID_RE 同式。
  # 真实 Privy app id 是 20+ 位小写字母数字、**不带** app_ 前缀（2026-10-12 实测）。
  APP_ID="$(grep -h '^VITE_PRIVY_APP_ID=' client/.env.development.local client/.env.production.local 2>/dev/null | head -1 | cut -d= -f2- | tr -d '[:space:]')"
  if [[ -z "$APP_ID" ]]; then
    warn "未配 VITE_PRIVY_APP_ID —— Privy 整体惰性，登录框只有注入钱包（可用状态）"
  elif [[ "$APP_ID" =~ ^[A-Za-z0-9_-]{20,64}$ ]]; then
    pass "VITE_PRIVY_APP_ID 形状合规（真实 appId 下的嵌入式买入仍需实测）"
  else
    fail "VITE_PRIVY_APP_ID=$APP_ID 形状不合 —— PrivyProvider 会在 render 期抛（boundary 兜住，但按钮不会出现）"
  fi
fi

# ---------------------------------------------------------------------------
# 凭据门：交付服务器之前必须先过这道。理由不是"顺手加个 lint"——2026-10-12 实测
# 公开仓库 HEAD 上就带着主网运营方私钥 + JWT secret + 两份牌局运营方密钥（取证与
# 处置见 docs/SECRET_LEAK_RESPONSE.md）。把这套配置原样交给服务器，等于把泄露里的
# 权限直接部署上线；所以这里 fail-closed：扫描命中就判 FAIL，别指望人记得先跑它。
# 顺带跑 --self-test：一个从没命中过东西的扫描器不能算门（它可能是空跑的）。
# ---------------------------------------------------------------------------
echo
echo "== 凭据门 =="
if ./scripts/secret_scan.sh --self-test >/dev/null 2>&1; then
  pass "secret_scan 自检（命中判据能真的命中）"
else
  fail "secret_scan 自检不通过 —— 判据失效，这道门现在是空的"
fi
if SCAN_OUT=$(./scripts/secret_scan.sh 2>&1); then
  pass "工作区/索引无凭据形态（tree 模式 0 命中）"
else
  fail "会入库的内容里仍有真实凭据形态 —— 先按 docs/SECRET_LEAK_RESPONSE.md 处置"
  printf '%s\n' "$SCAN_OUT" | grep -E '^HIT|^     ' | head -20
fi

echo
# ---------------------------------------------------------------------------
# 部署资产门：env 模板 × systemd unit × 源码 × nginx 发布形态 自洽（判据见脚本头注）。
# 这一族缺陷的表现不是"跑不起来"，而是"跑起来了但形态不对"：unit 缺
# EnvironmentFile 时服务以 provider=mock 起来，界面照常发牌而买入/出金一条链
# 都不碰；钥匙路径靠服务用户的 ~ 时，读不到就按 auto 静默降级 simulated；
# nginx 按扩展名给 immutable 时，public/ 那些**裸名**素材（新设计的
# /images/hero-cards-glass.jpg、/images/dealer-plate.png、出证 /wasm/*.wasm）
# 会被钉在用户浏览器里一年，重新部署看不到新界面。
# 这类假绿灯只能做成非零退出，写进文档是拦不住的。
# 同样先跑 --self-test：没有正向对照的门不知道自己是不是空跑的。
# ---------------------------------------------------------------------------
echo "== 部署资产门 =="
if LINT_SELF=$(./scripts/deploy-config-lint.sh --self-test 2>&1); then
  # 报"被采用的结论"而不是手写一句"自检通过"：这轮自检已经扩到 env + nginx 两组植入
  printf '%s\n' "$LINT_SELF" | grep -E '^  PASS self-test' | sed 's/^  /  pass: /'
  pass "deploy-config-lint 自检通过（env 变量名 + nginx 缓存形态各有正向对照）"
else
  fail "deploy-config-lint 自检不通过 —— 这道门现在是空的："
  printf '%s\n' "$LINT_SELF" | grep -E '^  FAIL' | head -5
fi
if LINT_OUT=$(./scripts/deploy-config-lint.sh 2>&1); then
  lint_sum="$(printf '%s\n' "$LINT_OUT" | sed -n 's/^结论：\(.*\)$/\1/p' | tail -1)"
  pass "部署资产自洽（env 名×源码 / systemd unit / nginx 发布形态）—— ${lint_sum:-未报数}"
else
  fail "部署资产不一致 —— 交给服务器前先修这几条："
  printf '%s\n' "$LINT_OUT" | grep -E '^  FAIL' | head -10
fi

echo
if (( FAILS > 0 )); then
  echo "结论：$FAILS 项 FAIL、$WARNS 项 WARN —— 先修 FAIL 再上服务器（runbook §1/§2/§3）"
  exit 1
fi
echo "结论：可以跑（$WARNS 项 WARN，见上）。结算命令：MODE=expand scripts/settle_batch_monad.sh"
