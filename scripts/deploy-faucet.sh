#!/usr/bin/env bash
# =============================================================================
# deploy-faucet.sh —— 把 dev faucet 这一版推上 apex（服务端换二进制 + 客户端换 dist）
#
# 存在的理由：2026-10-14 09:24 起 SSH 到 apex 持续被重置（kex 阶段），代码与服务器
# 二进制都已就绪却上不去。等链路恢复时要做到"一条命令、带校验、可回滚"，
# 而不是让人去 runbook 里手抄六行。
#
# 用法：
#   ./scripts/deploy-faucet.sh              # 两步都做
#   ./scripts/deploy-faucet.sh --server     # 只做服务端
#   ./scripts/deploy-faucet.sh --client     # 只做客户端（要求 client/dist 已是最新构建）
#
# 失败即停（set -e），并且**先记回滚点再动任何东西**。
# =============================================================================
set -euo pipefail

HOST=${FAUCET_SSH_HOST:-stark}
CTL=/tmp/cm-pp
APX=/opt/proof-play
WEB=/var/www/proof-play
SRC=$APX/src
# 校验基准是"本地 dist ↔ 远端解包"逐字节相同 + 文件数 + 无 macOS AppleDouble，
# 而不是某个写死的 sha（写死会让下一次合法发版被自己的门挡住）。
# 要钉某一次特定构建时才用 EXPECT_INDEX_SHA 覆盖。
EXPECT_INDEX_SHA=${EXPECT_INDEX_SHA:-}

log() { printf '\033[1m[faucet-deploy]\033[0m %s\n' "$*"; }
die() { printf '\033[31mFAIL:\033[0m %s\n' "$*" >&2; exit 1; }

SERVER=1; CLIENT=1
case "${1:-}" in
  --server) CLIENT=0 ;;
  --client) SERVER=0 ;;
  "" ) ;;
  * ) die "未知参数 ${1}（支持 --server / --client）" ;;
esac

# --- 链路：控制主连接不在就重建（DPI 会重置新建连接，所以只在开头握手一次） -------
if ! ssh -o ControlPath=$CTL "$HOST" true 2>/dev/null; then
  log "重建 SSH 控制主连接…"
  for i in 1 2 3 4 5; do
    if ssh -o ControlMaster=auto -o ControlPath=$CTL -o ControlPersist=30m \
         -o ConnectTimeout=20 -fN "$HOST" 2>/dev/null; then break; fi
    echo "  attempt $i 被重置，等 15s"; sleep 15
  done
  ssh -o ControlPath=$CTL "$HOST" true 2>/dev/null \
    || die "SSH 仍不可用（kex 被重置）。等链路恢复后重跑本脚本；不要改用 scp 之外的旁路。"
fi
log "SSH 可用：$(ssh -o ControlPath=$CTL "$HOST" hostname)"

TS=$(date +%Y%m%d-%H%M%S)

# ---------------------------------------------------------------------------
# ① 服务端：备份 → 装新二进制 → 补 env（幂等）→ 重启 → 探针
# ---------------------------------------------------------------------------
if [ "$SERVER" = 1 ]; then
  log "[1/2] 服务端"
  ssh -o ControlPath=$CTL "$HOST" "bash -s" <<EOS
set -euo pipefail
[ -x "$SRC/target/release/texas" ] || { echo "缺编译产物：先在 $SRC 跑 cargo build --release --locked -p texas" >&2; exit 1; }
cp -a "$APX/texas" "$APX/texas.bak-$TS"                       # 回滚点，先记再动
install -m 0755 "$SRC/target/release/texas" "$APX/texas"
grep -q '^TEXAS_DEV_FAUCET_ENABLED=' "$APX/texas.env" || printf '\n# 测试网筹码 faucet（runbook §4n）：只给已登录会话铸 PLAY 筹码，不动真钱。\nTEXAS_DEV_FAUCET_ENABLED=1\nTEXAS_DEV_FAUCET_CHIPS=10000\nTEXAS_DEV_FAUCET_CEILING_CHIPS=50000\n' >> "$APX/texas.env"
systemctl restart proof-play.service
sleep 4
systemctl is-active --quiet proof-play.service || { journalctl -u proof-play.service -n 30 --no-pager; exit 1; }
code_noauth=\$(curl -s -o /dev/null -w '%{http_code}' -X POST http://127.0.0.1:9101/api/funding/dev-faucet)
code_bot=\$(curl -s -o /dev/null -w '%{http_code}' -X POST http://127.0.0.1:9101/api/dev/bot)
echo "  dev-faucet 无 token = \$code_noauth （期望 401；404=开关没生效）"
echo "  dev/bot    无 token = \$code_bot   （期望 404；200/400=匿名 bot 口被误开）"
[ "\$code_noauth" = "401" ] || { echo "faucet 路由探针不符" >&2; exit 1; }
[ "\$code_bot" = "404" ] || { echo "匿名 bot 口被一起开了，立刻撤下开关" >&2; exit 1; }
echo "  回滚点：$APX/texas.bak-$TS"
EOS
  log "服务端 OK"
fi

# ---------------------------------------------------------------------------
# ② 客户端：上传已验证的 dist → 两端 sha 逐字节核对 → 换符号链接
# ---------------------------------------------------------------------------
if [ "$CLIENT" = 1 ]; then
  log "[2/2] 客户端"
  ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
  [ -f "$ROOT/client/dist/index.html" ] || die "client/dist 不在——先 cd client && npm run build"
  LOCAL_SHA=$(shasum -a 256 "$ROOT/client/dist/index.html" | cut -c1-16)
  APPLE=$(find "$ROOT/client/dist" -name '._*' | wc -l | tr -d ' ')
  [ "$APPLE" = "0" ] || die "dist 里有 $APPLE 个 macOS AppleDouble ._ 文件——打包请带 COPYFILE_DISABLE=1"
  if [ -n "$EXPECT_INDEX_SHA" ] && [ "$LOCAL_SHA" != "$EXPECT_INDEX_SHA" ]; then
    die "本地 dist（$LOCAL_SHA）与指定的 EXPECT_INDEX_SHA（$EXPECT_INDEX_SHA）不符"
  fi
  log "本地 index sha=$LOCAL_SHA"
  TARBALL=/tmp/pp-faucet-$TS.tgz
  COPYFILE_DISABLE=1 tar -C "$ROOT/client/dist" -czf "$TARBALL" .
  cat "$TARBALL" | ssh -o ControlPath=$CTL "$HOST" "cat > /tmp/pp-faucet-$TS.tgz"
  REMOTE_SHA=$(ssh -o ControlPath=$CTL "$HOST" "set -e; mkdir -p $WEB/dist-$TS; tar -xzf /tmp/pp-faucet-$TS.tgz -C $WEB/dist-$TS 2>/dev/null; cd $WEB/dist-$TS; N=\$(find . -type f | wc -l); [ \$N -gt 300 ] || { echo '远端文件数骤降: '\$N >&2; exit 1; }; sha256sum index.html | cut -c1-16")
  [ "$REMOTE_SHA" = "$LOCAL_SHA" ] || die "两端 index.html 不一致（local $LOCAL_SHA / remote $REMOTE_SHA）"
  ssh -o ControlPath=$CTL "$HOST" "ln -sfn $WEB/dist-$TS $WEB/dist; echo '  现服务 '\$(readlink $WEB/dist)"
  log "客户端 OK（回滚：ln -sfn $WEB/dist-<上一版> $WEB/dist）"
fi

log "完成。还差一次实机端到端：登录 → 大厅领筹码 → /play 坐下（买入走 ledger 腿）→ 打完一手 → 看凭证。"
