#!/usr/bin/env bash
# =============================================================================
# deploy-config-lint.sh —— 部署资产自洽检查（env 模板 × systemd unit × 代码）
#
# 为什么需要它：给服务器之前，部署资产里最贵的一类错不是"跑不起来"，而是
# **跑起来了但形态不对**。2026-10-12 实测到的两条例子：
#   - texas.service 曾**根本没有 EnvironmentFile**，env 文件从来没被读过，
#     服务以 provider=mock 起来：界面照常发牌，买入/出金一条链都不碰。
#   - 出金签名钥匙路径原先靠"服务用户的 ~"，而 unit 里既没有 User=，也没人
#     知道那个 HOME 是什么；代码门是 mode & 0o077 即拒（组可读也不行），
#     于是"有钥匙但被判定没配"→ 静默降级 simulated。
# 这两类都不报错，所以只能靠断言把它们逼成非零退出。
#
# 检查项（任一 FAIL 即退出 1）：
#   1. env 模板里每条**未被注释**的变量名，都必须真的被 texas 源码读取
#      （名字打错 = 那条配置永远不生效，而日志不会说）。
#   2. unit 必须 EnvironmentFile= 指向仓库外真实文件，且必须显式 User=/Group=
#      （进程会读私钥，不给它专用账号就是把权限门交给 root 自己管）。
#   3. env 与 unit 的路径必须互相自洽：WAL 目录与签名钥匙都在 StateDirectory
#      之下（WorkingDirectory=/opt/texas 是放二进制与 unit 的地方，不是数据区）。
#   4. env 必须显式给出 MONAD_PAYOUT_KEY_FILE 与 TEXAS_APPCHAIN_WAL_DIR
#      （两者的缺省值一个依赖 HOME、一个是 /tmp —— 都是"看起来能用"的坑）。
#   5. deploy/texas-nginx.conf 的发布形态：SPA 回落、壳每次回源校验、长期
#      immutable 只准贴在带 hash 的 /assets/ 上、裸名素材必须短 TTL、
#      /api/ 与 /socket.io/ 必须用 ^~ 赢过扩展名正则（`--nginx-only` 可单跑）。
#   6. deploy/batch-poster.env 的出证腿形态（`--poster-only` 可单跑）：变量名
#      必须在源码里有读取点、出证工作目录显式给出且不落 /tmp、出证超时显式给出
#      且为正整数（弹性/burst 出证的前置：挂死的出证子进程会连累整个 poster tick）。
#   7. deploy/elastic-wrap.env 的派工链形态（`--elastic-only` 可单跑）：变量名必须
#      在 scripts/elastic-wrap.sh 里有 `${NAME}` 读取点、**不得含任何密钥类变量**
#      （路线 A 的信任边界：私钥绝不上弹性机）、出证超时显式给出。
#   8. --self-test：15 例植入，分六组，每例只破一件事（分组计数变了要同步这里）：
#      env 假变量名 1 + nginx 发布形态 3（immutable 泄漏 / 壳头缺失 / gzip 开了却
#      压不到 .js）+ apex 反代端口 2 + apex 实例 3 + poster 出证腿 3 + elastic 派工 3。
#      每组都带"原文件必须通过"的反向对照，检出侧还断言**是哪条消息**咬住的，
#      并且植入要喂给**真正负责那一类**的那节入口（gzip 走 --nginx-only，
#      走 --apex-only 会得到 rc=0 的假信号）。没有这些正向对照，"全绿"可能
#      只是因为清单没读到任何东西。
#
# 用法：
#   scripts/deploy-config-lint.sh                  # 检查（env+unit+nginx+poster+elastic）
#   scripts/deploy-config-lint.sh --lint-only ENV  # 只查 env 变量名
#   scripts/deploy-config-lint.sh --nginx-only CONF # 只查 nginx 发布形态
#   scripts/deploy-config-lint.sh --poster-only ENV # 只查 poster 出证腿形态
#   scripts/deploy-config-lint.sh --elastic-only ENV# 只查弹性派工链
#   scripts/deploy-config-lint.sh --self-test      # 自检（必须失败才算通过）
# =============================================================================
set -uo pipefail
cd "$(dirname "$0")/.."

ENV_TEMPLATE="deploy/texas-monad-testnet.env"
UNIT="deploy/texas.service"
NGINX_CONF="deploy/texas-nginx.conf"
APEX_NGX_CONF="deploy/proof-play-apex-nginx.conf"
POSTER_ENV_TEMPLATE="deploy/batch-poster.env"
ELASTIC_ENV_TEMPLATE="deploy/elastic-wrap.env"
STATE_DIR="/var/lib/proof-play"
pass=0; fail=0
ok()   { echo "  PASS $1"; pass=$((pass+1)); }
bad()  { echo "  FAIL $1" >&2; fail=$((fail+1)); }

[[ -f "$ENV_TEMPLATE" ]] || { echo "error: 缺 $ENV_TEMPLATE" >&2; exit 1; }
[[ -f "$UNIT" ]] || { echo "error: 缺 $UNIT" >&2; exit 1; }

# ---- nginx 静态与反代口径（2026-10-12 对着真 client/dist 加的一组）----
# 为什么：这一版以前长缓存是**按扩展名**给的，而 dist 根下有 42 个裸名文件是
# public/ 原样拷过去的（没有内容 hash）：新设计的主视觉 `/images/hero-cards-glass.jpg`、
# 庄位立绘 `/images/dealer-plate.png`、玻璃背景 `/textures/bubbles.svg`、出证
# `/wasm/client_wasm_bg.wasm`、图标与 manifest 全在这一类。文件名不变而内容会变
# 的东西被 immutable 钉一年 = 换图换不到、wasm 换不动，而且没有头能把它冲掉；
# 另一半是 `index.html` 一条缓存头都没有，浏览器按启发式新鲜度直接用旧壳，
# 里面引用的还是旧 hash bundle。两种表现都是"部署成功但界面没变"。
nginx_lint() {
  local conf="${1:-deploy/texas-nginx.conf}"
  # 反代目标端口按调用方给的对拍（texas 生产是 9001，apex 新实例是 9101）。
  # 写死 9001 会让第二套站点没法进门——而"进门"正是这类形态缺陷唯一的拦截点。
  local port="${2:-9001}"
  [[ -f "$conf" ]] || { bad "缺 $conf（前端发布形态无资产可查）"; return; }

  grep -qE 'try_files[[:space:]]+\$uri[[:space:]]+\$uri/[[:space:]]+/index\.html;' "$conf" \
    && ok "SPA 回落齐（/play /privacy /game-rules 等深链接不会 404）" \
    || bad "缺 try_files → /index.html 回落：把这些 URL 直接发给别人就是 nginx 的 404"

  # 壳每次回源校验
  grep -qE 'location[[:space:]]*=[[:space:]]*/index\.html[[:space:]]*\{' "$conf" \
    && ok "index.html 有精确匹配块" \
    || bad "缺 location = /index.html：没缓存头时浏览器按启发式新鲜度用旧壳（旧壳指旧 bundle）"
  if grep -A2 -E 'location[[:space:]]*=[[:space:]]*/index\.html[[:space:]]*\{' "$conf" \
     | grep -q 'Cache-Control "no-cache'; then
    ok "index.html 标 no-cache, must-revalidate"
  else
    bad "index.html 的块里没有 Cache-Control \"no-cache…\""
  fi

  # 长期 immutable 只准贴在带 hash 的 /assets/ 上，且全文件只准出现一次
  grep -qE 'location[[:space:]]*\^~[[:space:]]*/assets/[[:space:]]*\{' "$conf" \
    && ok "带 hash 的 /assets/ 用 ^~ 前缀块（正则抢不走）" \
    || bad "缺 location ^~ /assets/：长缓存无处安放"
  local imm
  # 只数真正发头的那行：文件头的说明文字里也出现 "immutable" 这个词。
  imm="$(grep -c 'add_header.*immutable' "$conf")"
  if [[ "$imm" -eq 1 ]] && grep -B3 'add_header.*immutable' "$conf" | grep -q '/assets/'; then
    ok "immutable 只出现 1 次且落在 /assets/ 块内（裸名素材没被钉死）"
  else
    bad "immutable 出现 $imm 次且不只属于 /assets/ —— 裸名素材（/images /textures /wasm 图标 manifest）会被钉一年"
  fi

  # 裸名素材必须强制回源校验
  if grep -qE 'Cache-Control "public, max-age=300, must-revalidate"' "$conf"; then
    ok "裸名静态文件走短 TTL + must-revalidate（换图/换 wasm 下一次访问就生效）"
  else
    bad "裸名静态文件没有 must-revalidate 档"
  fi

  # 反代前缀必须赢过扩展名正则
  grep -qE 'location[[:space:]]*\^~[[:space:]]*/api/[[:space:]]*\{' "$conf" \
    && ok "/api/ 用 ^~（不会被 .js 一类正则抢走）" \
    || bad "/api/ 没加 ^~：按扩展名的正则会把它当静态文件处理"
  grep -qE 'location[[:space:]]*\^~[[:space:]]*/socket\.io/[[:space:]]*\{' "$conf" \
    && ok "/socket.io/ 用 ^~" || bad "/socket.io/ 没加 ^~"

  grep -qE "proxy_pass[[:space:]]+http://127\.0\.0\.1:$port;" "$conf" \
    && ok "反代目标 127.0.0.1:$port（与 env 的 PORT / systemd 单元同一口径）" \
    || bad "反代目标不是 127.0.0.1:$port（读到的：$(grep -oE 'proxy_pass[^;]*' "$conf" | sort -u | tr '\n' ' ')）"
  grep -q 'proxy_set_header Upgrade $http_upgrade;' "$conf" \
    && grep -q 'proxy_set_header Connection "upgrade";' "$conf" \
    && ok "WebSocket 头齐（Upgrade + Connection upgrade）" \
    || bad "WebSocket 升级头缺失 → 牌桌 socket 在 prod 连不上"

  # 压缩：gzip_types 按**响应 Content-Type** 匹配，不看扩展名。nginx 1.27 起
  # mime.types 把 .js 映射成 text/javascript（不再是 application/javascript），
  # 2026-10-13 就栽过一次：gzip 配齐、reload 成功、壳（text/html 恒压）确实压了，
  # 而 3,154,006 B 的主 bundle 仍裸传——"配置在、没生效"没有任何一处会报错。
  if grep -qE '^[[:space:]]*gzip[[:space:]]+on;' "$conf"; then
    local gt
    gt="$(grep -A3 -E '^[[:space:]]*gzip_types' "$conf" | tr '\n' ' ')"
    if ! grep -qw --text 'text/javascript' <<<"$gt"; then
      bad "$conf 开了 gzip 但 gzip_types 里没有 text/javascript —— 主 bundle 仍会裸传（nginx 1.27+ 的 .js 是 text/javascript，不是 application/javascript）"
    elif ! grep -qw --text 'application/wasm' <<<"$gt"; then
      bad "$conf 的 gzip_types 缺 application/wasm —— 出证 wasm（/wasm/client_wasm_bg.wasm）裸传"
    else
      ok "gzip 生效口径对（gzip_types 含 text/javascript 与 application/wasm，不只是 application/javascript）"
    fi
  else
    echo "  SKIP $conf 未配 gzip（低带宽机上首个大 bundle 会裸传；本轮只对已开 gzip 的文件验'真的生效'）"
  fi
}

# ---- 出证腿形态（batch-poster.env × 弹性/burst 出证的前置）----
# 为什么单独立一节：2026-10-13 定"用弹性服务机器出证明"这条路（§10e）之后，
# 出证子进程从"本机脚本，挂了再说"变成"远端作业，随时可能被回收"。那时两条
# 配置形态直接决定失败模式是"丢一批压缩"还是"poster 永久挂住 + 状态端点一起冻"：
#   - 出证工作目录落在 /tmp：Linux 上 /tmp 常是 tmpfs，单批产物 ~25 MB 且**几乎不随
#     K 缩**（FRI 参数钉死证明体），K=8 时每手写入是 8× —— 吃掉的是内存配额。
#   - 出证超时没显式配：代码缺省虽为 900 s，但"模板里没这行"= 没人知道它的存在，
#     而 0/垃圾值会被解析回落缺省（永不无限等）。这一条要求它被写出来。
poster_lint() {
  local env_file="${1:-deploy/batch-poster.env}"
  [[ -f "$env_file" ]] || { bad "缺 $env_file（出证腿没有配置可查）"; return; }

  # ① 未注释变量名必须有源码读取点（与 texas 侧同一条纪律，但那是另一段循环、
  #    搜的是另一棵源码树，所以这里要自己的正向对照）。
  local names n nm=0
  names="$(grep -oE '^[A-Z][A-Z0-9_]*=' "$env_file" | tr -d '=' | sort -u)"
  if [[ -z "$names" ]]; then
    bad "$env_file 一条变量都没读到（空清单会让本节全绿没有意义）"
    return
  fi
  for n in $names; do
    case "$n" in
      RUST_LOG|RUST_MIN_STACK) continue ;;
    esac
    # 定长匹配、两棵源码树取并集：STARKNET_CHAIN_ID 由 texas 的 appchain 层读，
    # poster 侧不读——它不是免检，是"读取点在另一棵树"。
    if ! grep -rqF "\"$n\"" batch-poster/src texas/src 2>/dev/null; then
      bad "poster env 里的 $n 在 batch-poster/src 与 texas/src 都找不到读取点（拼错或已废弃）"
      nm=$((nm+1))
    fi
  done
  if [[ "$nm" -eq 0 ]]; then
    ok "poster env 里 $(printf '%s\n' "$names" | wc -l | tr -d ' ') 个变量名都能在源码找到读取点"
  else
    fail=$((fail+nm))
  fi

  # ② 出证工作目录：显式给出 + 绝对路径 + 不落 /tmp。
  local wd_line wd_val
  wd_line="$(grep -E '^TEXAS_POSTER_PROVE_WORK_DIR=' "$env_file" || true)"
  wd_val="${wd_line#TEXAS_POSTER_PROVE_WORK_DIR=}"
  if [[ -z "$wd_line" ]]; then
    bad "TEXAS_POSTER_PROVE_WORK_DIR 未显式写出（代码缺省是 /tmp/zgame-batch-poster：tmpfs 下 25 MB/批 直接吃内存配额，且出证目录此前不在任何门里）"
  elif [[ "$wd_val" != /* ]]; then
    bad "TEXAS_POSTER_PROVE_WORK_DIR 不是绝对路径：$wd_val（WorkingDirectory 一变就飘，飘了出证全败）"
  elif [[ "$wd_val" == /tmp || "$wd_val" == /tmp/* || "$wd_val" == */tmp/* ]]; then
    bad "TEXAS_POSTER_PROVE_WORK_DIR 指着 /tmp：$wd_val"
  else
    ok "出证工作目录显式给出、绝对、不落 /tmp（$wd_val）"
  fi

  # ③ 出证超时：显式给出 + 正整数（0 会被代码当非法回落缺省 = 等于没配）。
  local to_line to_val
  to_line="$(grep -E '^TEXAS_POSTER_PROVE_TIMEOUT_SECS=' "$env_file" || true)"
  to_val="${to_line#TEXAS_POSTER_PROVE_TIMEOUT_SECS=}"
  if [[ -z "$to_line" ]]; then
    bad "TEXAS_POSTER_PROVE_TIMEOUT_SECS 未显式写出：弹性机被回收时，没有超时的出证作业会永久占住 batch-k{k} 目录与 poster 的 tick"
  elif [[ ! "$to_val" =~ ^[0-9]+$ ]] || (( to_val == 0 )); then
    bad "TEXAS_POSTER_PROVE_TIMEOUT_SECS=$to_val 不是正整数（0/非法值按代码口径回落缺省，等于这条没配）"
  else
    ok "出证单次尝试超时显式给出：$to_val s（有界；重试上限另由 TEXAS_POSTER_MAX_PROVE_ATTEMPTS 管）"
  fi
}

# ---- 弹性派工链（scripts/elastic-wrap.sh × deploy/elastic-wrap.env）----
# 单独一段（而不是塞进 poster_lint）有两个理由：① 它是**另一个文件**，混在一
# 个函数里会让 `--poster-only <植入副本>` 检不到弹性侧的违规（我自己就是这样
# 把植入案例检成 24 项 FAIL 的）；② 路线 A 的信任边界在这里，不在 poster 侧。
elastic_lint() {
  local env_file="${1:-deploy/elastic-wrap.env}"
  [[ -f "$env_file" ]] || { bad "缺 $env_file（弹性包裹腿的运营配置没有对照模板）"; return; }
  [[ -f scripts/elastic-wrap.sh ]] || { bad "缺 scripts/elastic-wrap.sh（配置无处可接）"; return; }

  # 变量名必须有 `${NAME:-}` / `${NAME}` 形态的读取点。判据带上后续字符是有意的：
  # 裸名匹配会让 ELASTIC_INSTALL 命中 ELASTIC_INSTALL_DIR，拼错的短名字反而检不出来。
  local names n miss=0
  names="$(grep -oE '^[A-Z][A-Z0-9_]*=' "$env_file" | tr -d '=' | sort -u)"
  if [[ -z "$names" ]]; then
    bad "$env_file 一条未注释变量都没读到（空清单会让下面所有检查假绿）"
    return
  fi
  for n in $names; do
    if ! grep -q -e "{$n:-" -e "{$n}" scripts/elastic-wrap.sh 2>/dev/null; then
      bad "elastic-wrap.env 里的 $n 在 scripts/elastic-wrap.sh 里没有 {\$n} 读取点（拼错或已废弃——表现为悄悄用缺省值跑了一趟 20 GiB 作业）"
      miss=$((miss+1))
    fi
  done
  if [[ "$miss" -eq 0 ]]; then
    ok "elastic-wrap.env 的 $(printf '%s\n' "$names" | wc -l | tr -d ' ') 个变量名都有读取点"
  else
    fail=$((fail+miss))
  fi

  # "私钥绝不上弹性机"是这条路线的信任边界，写成断言才不会被顺手加一行破掉。
  local leaks
  leaks="$(grep -nE '^[A-Z0-9_]*(_PRIVATE_KEY|_KEY_FILE|_MNEMONIC|_SECRET|_SEED|_TOKEN)=' "$env_file" || true)"
  if [[ -n "$leaks" ]]; then
    bad "弹性派工配置里出现密钥类变量（弹性机上绝不该有这些东西）：$(printf '%s\n' "$leaks" | tr '\n' ' ')"
  else
    ok "elastic-wrap.env 不含任何密钥类变量（私钥/助记词/secret/seed/token）"
  fi

  # 出证超时必须存在且为正整数——与 poster 侧同一口径：弹性作业不许无界等待。
  local tmo
  tmo="$(grep -E '^ELASTIC_PROVE_TIMEOUT_SECS=' "$env_file" || true)"
  if [[ -z "$tmo" ]]; then
    bad "ELASTIC_PROVE_TIMEOUT_SECS 未显式写出（sub_n=4 串行实测 573.9 s，缺省 1800 s；写出来是为了让运维知道有这一档）"
  elif [[ ! "${tmo#ELASTIC_PROVE_TIMEOUT_SECS=}" =~ ^[0-9]+$ ]] || (( "${tmo#ELASTIC_PROVE_TIMEOUT_SECS=}" == 0 )); then
    bad "ELASTIC_PROVE_TIMEOUT_SECS 不是正整数：$tmo"
  else
    ok "弹性出证超时显式给出：${tmo#ELASTIC_PROVE_TIMEOUT_SECS=} s"
  fi
}

# ---- apex 实例（proof-play.service × proof-play.env × apex nginx）----
# 为什么要给第二套站点单独立一节：这道门存在的全部理由就是"跑起来了但形态不对"，
# 而新实例最容易复刻的正是那三条老坑——单元缺 EnvironmentFile、WAL 落 /tmp、
# 以及 nginx 反代端口与 env 的 PORT 各说各话（表现是满屏 502 而配置各自"看起来对"）。
apex_lint() {
  local unit="${1:-deploy/proof-play.service}" envf="${2:-deploy/proof-play.env}"
  local conf="${3:-deploy/proof-play-apex-nginx.conf}"
  [[ -f "$unit" ]] || { bad "缺 $unit"; return; }
  [[ -f "$envf" ]] || { bad "缺 $envf"; return; }

  grep -qE '^User=proof-play$' "$unit" \
    && ok "apex 单元显式 User=proof-play（进程读得出金私钥与 WAL 身份秘密）" \
    || bad "apex 单元缺 User=proof-play（现网 texas.service 就是这样以 root 跑的）"
  grep -qE '^EnvironmentFile=/opt/proof-play/texas\.env$' "$unit" \
    && ok "apex 单元有 EnvironmentFile（缺了 env 会被整个忽略 → provider=mock 假绿灯）" \
    || bad "apex 单元缺 EnvironmentFile=/opt/proof-play/texas.env"
  grep -qE '^StateDirectory=proof-play' "$unit" \
    && ok "apex 单元有 StateDirectory=proof-play（/var/lib/proof-play 自动建并归服务用户）" \
    || bad "apex 单元缺 StateDirectory=proof-play"

  # 端口口径必须三方一致：env 的 PORT ⇄ nginx 的 proxy_pass
  local port
  port="$(grep -oE '^PORT=[0-9]+' "$envf" | head -1 | cut -d= -f2)"
  if [[ -z "$port" ]]; then
    bad "$envf 没给出数字 PORT（apex 后端端口没口径）"
  elif ! grep -q "http://127.0.0.1:$port;" "$conf"; then
    bad "env 的 PORT=$port 与 $conf 里的 proxy_pass 对不上（表现是全站 502，而两边配置各自'看起来对'）"
  else
    ok "端口口径一致：env PORT=$port == nginx proxy_pass 127.0.0.1:$port"
  fi

  # 模板里绝不允许出现可用的 JWT secret（泄露事故的同一族，只是换把钥匙）
  local jwt
  jwt="$(grep -E '^JWT_SECRET=' "$envf" | head -1 | cut -d= -f2-)"
  if [[ -z "$jwt" ]]; then
    bad "$envf 缺 JWT_SECRET 这一行（漏写会落到代码里那个占位缺省，比泄露更糟的是没人知道）"
  elif [[ "$jwt" == \<* ]]; then
    ok "JWT_SECRET 是占位符（部署时现生成：JWT_SECRET=\$(openssl rand -hex 32)）"
  else
    bad "JWT_SECRET 模板里放了**可用的真值**（长度 ${#jwt}）——模板进 git 就等于又一次泄露"
  fi

  # 数据与密钥的落点：必须持久且在 StateDirectory 下
  local wal key STATE="/var/lib/proof-play"
  wal="$(grep -oE '^TEXAS_APPCHAIN_WAL_DIR=[^ ]*' "$envf" | head -1 | cut -d= -f2)"
  key="$(grep -oE '^MONAD_PAYOUT_KEY_FILE=[^ ]*' "$envf" | head -1 | cut -d= -f2)"
  if [[ -z "$wal" ]]; then bad "$envf 没显式给 TEXAS_APPCHAIN_WAL_DIR（缺省靠 /tmp，重启即清 = note 账本永久不可达）"
  elif [[ "$wal" == /tmp* ]]; then bad "WAL 指着 /tmp：$wal"
  elif [[ "$wal" != "$STATE"* ]]; then bad "WAL 不在 StateDirectory（$STATE）下：$wal"
  else ok "apex WAL 持久且在 StateDirectory 下（$wal）"; fi
  if [[ -z "$key" ]]; then bad "$envf 没显式给 MONAD_PAYOUT_KEY_FILE（缺省靠服务用户的 ~，飘了就静默 simulated）"
  elif [[ "$key" != "$STATE"* ]]; then bad "MONAD_PAYOUT_KEY_FILE 不在 StateDirectory 下：$key"
  else ok "出金 key 路径显式且落在 StateDirectory 下"; fi
}

# ---- 0. 自检：植入不存在的变量名，必须被抓出来 ----
if [[ "${1:-}" == "--self-test" ]]; then
  tmp="$(mktemp -t deploy-lint)"
  cp "$ENV_TEMPLATE" "$tmp"
  # 名字故意拼成 TEXAS_APPCHAIN_PROVIDRR（末字母错），源码里没有它。
  printf '\nTEXAS_APPCHAIN_PROVIDRR=monad\n' >> "$tmp"
  bash scripts/deploy-config-lint.sh --lint-only "$tmp" >/dev/null 2>&1
  rc=$?
  # 反向对照：原模板必须通过，否则"检出自检失败"可能是"什么都通不过"。
  bash scripts/deploy-config-lint.sh --lint-only "$ENV_TEMPLATE" >/dev/null 2>&1
  rc_clean=$?
  rm -f "$tmp"
  if [[ "$rc" -eq 0 ]]; then
    echo "  FAIL self-test: 植入的错误变量名没被检出（检查器是空跑的）" >&2
    exit 1
  fi
  if [[ "$rc_clean" -ne 0 ]]; then
    echo "  FAIL self-test: 原模板本身就没过（$rc_clean），检出无意义" >&2
    exit 1
  fi
  echo "  PASS self-test: 植入名被检出（exit=$rc），原模板通过（exit=$rc_clean）"

  # nginx 那组断言也要各自的正向对照：每次只破一件事，才能知道是哪条咬住的。
  bad_imm="$(mktemp -t lint-nginx-imm)"
  bad_shell="$(mktemp -t lint-nginx-shell)"
  # ① 把 immutable 发给按扩展名的裸名素材（就是本轮改掉的那版形态）
  cp "$NGINX_CONF" "$bad_imm"
  printf '    location ~* \\.(png|svg)$ {\n        expires 1y;\n        add_header Cache-Control "public, immutable";\n    }\n' >> "$bad_imm"
  # ② 只破壳的缓存头，其余不动
  sed '/Cache-Control "no-cache, must-revalidate"/d' "$NGINX_CONF" > "$bad_shell"

  bash scripts/deploy-config-lint.sh --nginx-only "$bad_imm" >/dev/null 2>&1
  rc_imm=$?
  bash scripts/deploy-config-lint.sh --nginx-only "$bad_shell" >/dev/null 2>&1
  rc_shell=$?
  bash scripts/deploy-config-lint.sh --nginx-only "$NGINX_CONF" >/dev/null 2>&1
  rc_nginx_clean=$?
  rm -f "$bad_imm" "$bad_shell"

  [[ "$rc_imm" -ne 0 ]] \
    || { echo "  FAIL self-test: 把 immutable 发给裸名素材没被检出（nginx 组是空跑的）" >&2; exit 1; }
  [[ "$rc_shell" -ne 0 ]] \
    || { echo "  FAIL self-test: 删掉 index.html 的 no-cache 没被检出" >&2; exit 1; }
  [[ "$rc_nginx_clean" -eq 0 ]] \
    || { echo "  FAIL self-test: nginx 原模板本身就没过（$rc_nginx_clean），检出无意义" >&2; exit 1; }
  echo "  PASS self-test: nginx 两条植入各被检出（immutable 泄漏 exit=$rc_imm / 壳头缺失 exit=$rc_shell），原模板通过（exit=$rc_nginx_clean）"

  # apex 那份同理要有自己的正向对照：形状对了不代表端口口径也对得上
  bash scripts/deploy-config-lint.sh --nginx-only "$APEX_NGX_CONF" 9101 >/dev/null 2>&1
  rc_apex_clean=$?
  [[ "$rc_apex_clean" -eq 0 ]] \
    || { echo "  FAIL self-test: apex 发布形态原文件就没过（$rc_apex_clean）" >&2; exit 1; }
  bad_apexport="$(mktemp -t lint-apex-port)"
  sed 's|http://127\.0\.0\.1:9101|http://127.0.0.1:9999|g' "$APEX_NGX_CONF" > "$bad_apexport"
  bash scripts/deploy-config-lint.sh --nginx-only "$bad_apexport" 9101 >/dev/null 2>&1
  rc_apexport=$?
  # 反向：apex 按 9001 去检也必须红（端口口径不是装饰，两套站点不能混检）
  bash scripts/deploy-config-lint.sh --nginx-only "$APEX_NGX_CONF" 9001 >/dev/null 2>&1
  rc_apex_wrongport=$?
  rm -f "$bad_apexport"
  [[ "$rc_apexport" -ne 0 ]] \
    || { echo "  FAIL self-test: apex 反代端口被改掉没被检出" >&2; exit 1; }
  [[ "$rc_apex_wrongport" -ne 0 ]] \
    || { echo "  FAIL self-test: 拿 9001 的口径检 apex 竟然过了（port 参数没生效）" >&2; exit 1; }
  echo "  PASS self-test: apex 两条植入各被检出（反代端口被改 exit=$rc_apexport / 用错端口口径 exit=$rc_apex_wrongport），原文件按 9101 通过（exit=$rc_apex_clean）"

  # apex 实例那一节：同样每例只破一件事，并断言"由哪条检出"。
  bash scripts/deploy-config-lint.sh --apex-only >/dev/null 2>&1
  rc_apex_clean=$?
  [[ "$rc_apex_clean" -eq 0 ]] \
    || { echo "  FAIL self-test: apex 实例原文件就没过（$rc_apex_clean）" >&2; exit 1; }
  apex_case() { # <unit> <env> <conf> <期望字样> <标签>
    local u="$1" e="$2" c="$3" want="$4" label="$5" out rc=0
    out="$(bash scripts/deploy-config-lint.sh --apex-only "$u" "$e" "$c" 2>&1)" || rc=$?
    [[ "$rc" -ne 0 ]] || { echo "  FAIL self-test: $label 没被检出" >&2; exit 1; }
    printf '%s' "$out" | grep -qF "$want" \
      || { echo "  FAIL self-test: $label 退出了（rc=$rc）但没由「$want」检出" >&2
           printf '%s\n' "$out" | tail -6 >&2; exit 1; }
    echo "  PASS self-test: $label（rc=$rc，由「$want」检出）"
  }
  # ① 模板里放了可用的 JWT secret（长度 32 的十六进制，不是 <占位符>）
  # 假值必须**运行时拼**：字面写一串长十六进制会让 secret_scan 命中这份脚本自己，
  # 而"为了放行植入把扫描器排除出扫描范围"等于把门的上沿擦掉一格
  # （同一口径见 scripts/secret_scan.sh:68-69）。
  apex_badjwt="$(mktemp -t lint-apex-jwt)"
  fake_jwt_hex="$(printf 'deadbeef%.0s' {1..5})"
  sed "s|^JWT_SECRET=<.*|JWT_SECRET=$fake_jwt_hex|" deploy/proof-play.env > "$apex_badjwt"
  apex_case deploy/proof-play.service "$apex_badjwt" "$APEX_NGX_CONF" \
    "模板里放了**可用的真值**" "env 模板混进可用 JWT secret"
  # ② 只把 env 的 PORT 改掉 ⇒ 端口口径三方一致这条必须响
  apex_badport="$(mktemp -t lint-apex-port2)"
  sed 's|^PORT=9101|PORT=9102|' deploy/proof-play.env > "$apex_badport"
  apex_case deploy/proof-play.service "$apex_badport" "$APEX_NGX_CONF" \
    "里的 proxy_pass 对不上" "env PORT 与 nginx 反代端口不一致"
  # ③ 只删单元里的 EnvironmentFile ⇒ 那条老坑必须响（现网 texas.service 中的就是它）
  apex_badunit="$(mktemp -t lint-apex-unit)"
  sed '/^EnvironmentFile=\/opt\/proof-play\/texas.env$/d' deploy/proof-play.service > "$apex_badunit"
  apex_case "$apex_badunit" deploy/proof-play.env "$APEX_NGX_CONF" \
    "缺 EnvironmentFile" "apex 单元缺 EnvironmentFile"
  # ④ 只把 gzip_types 里的 text/javascript 抹掉 ⇒ "配置在但没生效"必须响
  #    （2026-10-13 实测：这样写的 gzip 让 3 MB 主 bundle 继续裸传，nginx -t 全绿）。
  #    走 --nginx-only 而不是 --apex-only：nginx 发布形态那一节才检 gzip_types，
  #    apex 一节只管端口/WAL/单元，塞错入口会得到"rc=0 所以没检出"的假信号。
  apex_badgzip="$(mktemp -t lint-apex-gzip)"
  sed 's|text/javascript ||' "$APEX_NGX_CONF" > "$apex_badgzip"
  gzip_out="$(bash scripts/deploy-config-lint.sh --nginx-only "$apex_badgzip" 9101 2>&1)"
  rc_gzip=$?
  [[ "$rc_gzip" -ne 0 ]] \
    || { echo "  FAIL self-test: gzip_types 抹掉 text/javascript 没被检出（nginx 节是空跑的）" >&2; exit 1; }
  printf '%s' "$gzip_out" | grep -qF "gzip_types 里没有 text/javascript" \
    || { echo "  FAIL self-test: gzip 植入退出了（rc=$rc_gzip）但没由 gzip 那条检出" >&2
         printf '%s\n' "$gzip_out" | tail -4 >&2; exit 1; }
  echo "  PASS self-test: gzip 开了却压不到 .js（rc=$rc_gzip，由「gzip_types 里没有 text/javascript」检出）"
  rm -f "$apex_badjwt" "$apex_badport" "$apex_badunit" "$apex_badgzip"
  echo "  PASS self-test: apex 实例三条植入按各自断言检出，原文件通过（exit=$rc_apex_clean）"

  # poster 出证腿那组：三个植入，每个**只破一件事**，才知道是哪条咬住的。
  bad_wd="$(mktemp -t lint-poster-wd)"
  bad_to="$(mktemp -t lint-poster-to)"
  bad_nm="$(mktemp -t lint-poster-nm)"
  # ① 工作目录退回代码缺省的 /tmp（最常见的"抄默认值"形态）
  sed 's|^TEXAS_POSTER_PROVE_WORK_DIR=.*|TEXAS_POSTER_PROVE_WORK_DIR=/tmp/zgame-batch-poster|' \
    "$POSTER_ENV_TEMPLATE" > "$bad_wd"
  # ② 只删超时那一行，其余不动
  sed '/^TEXAS_POSTER_PROVE_TIMEOUT_SECS=/d' "$POSTER_ENV_TEMPLATE" > "$bad_to"
  # ③ 只把一个名字拼错（TIMEOU**T**→TIEMOUT），值照样合法
  cp "$POSTER_ENV_TEMPLATE" "$bad_nm"
  printf '\nTEXAS_POSTER_PROVE_TIEMOUT_SECS=900\n' >> "$bad_nm"

  bash scripts/deploy-config-lint.sh --poster-only "$bad_wd" >/dev/null 2>&1
  rc_wd=$?
  bash scripts/deploy-config-lint.sh --poster-only "$bad_to" >/dev/null 2>&1
  rc_to=$?
  bash scripts/deploy-config-lint.sh --poster-only "$bad_nm" >/dev/null 2>&1
  rc_nm=$?
  bash scripts/deploy-config-lint.sh --poster-only "$POSTER_ENV_TEMPLATE" >/dev/null 2>&1
  rc_poster_clean=$?
  rm -f "$bad_wd" "$bad_to" "$bad_nm"

  [[ "$rc_wd" -ne 0 ]] \
    || { echo "  FAIL self-test: 出证工作目录指向 /tmp 没被检出" >&2; exit 1; }
  [[ "$rc_to" -ne 0 ]] \
    || { echo "  FAIL self-test: 删掉 TEXAS_POSTER_PROVE_TIMEOUT_SECS 没被检出" >&2; exit 1; }
  [[ "$rc_nm" -ne 0 ]] \
    || { echo "  FAIL self-test: poster env 里的拼错名字没被检出（name 循环是空跑的）" >&2; exit 1; }
  [[ "$rc_poster_clean" -eq 0 ]] \
    || { echo "  FAIL self-test: poster 原模板本身就没过（$rc_poster_clean），检出无意义" >&2; exit 1; }
  echo "  PASS self-test: poster 三条植入各被检出（/tmp 工作目录 exit=$rc_wd / 缺超时 exit=$rc_to / 拼错名 exit=$rc_nm），原模板通过（exit=$rc_poster_clean）"

  # 弹性派工配置那组：光看非零不够，要断言**是哪条**咬住的（否则一个错误可能
  # 同时满足两条断言，门就退化成"只要红就行"）。
  elastic_case() { # <植入后的 env> <期望输出里出现的字样> <标签>
    local f="$1" want="$2" label="$3" out rc=0
    out="$(bash scripts/deploy-config-lint.sh --elastic-only "$f" 2>&1)" || rc=$?
    if [[ "$rc" -eq 0 ]]; then
      echo "  FAIL self-test: $label 没被检出" >&2; rm -f "$f"; exit 1
    fi
    if ! printf '%s' "$out" | grep -qF "$want"; then
      echo "  FAIL self-test: $label 退出了（rc=$rc）但没由「$want」这条检出" >&2
      printf '%s\n' "$out" | tail -6 >&2; rm -f "$f"; exit 1
    fi
    echo "  PASS self-test: $label（rc=$rc，由「$want」检出）"
    rm -f "$f"
  }
  # 反向对照：原模板必须过，否则"检出了违规"可能只是"什么都通不过"
  bash scripts/deploy-config-lint.sh --elastic-only "$ELASTIC_ENV_TEMPLATE" >/dev/null 2>&1
  rc_elastic_clean=$?
  [[ "$rc_elastic_clean" -eq 0 ]] \
    || { echo "  FAIL self-test: elastic-wrap 原模板本身就没过（$rc_elastic_clean）" >&2; exit 1; }

  # ① 变量名拼错（少一个下划线）⇒ 必须由"读取点缺失"这条检出
  bad_ewn="$(mktemp -t lint-ew-name)"
  cp "$ELASTIC_ENV_TEMPLATE" "$bad_ewn"; printf '\nELASTIC_SUBN=4\n' >> "$bad_ewn"
  elastic_case "$bad_ewn" "ELASTIC_SUBN 在" "elastic-wrap.env 拼错变量名"
  # ② 密钥类变量混进来 ⇒ 必须由"密钥类变量"这条检出（信任边界）
  bad_ewk="$(mktemp -t lint-ew-key)"
  cp "$ELASTIC_ENV_TEMPLATE" "$bad_ewk"; printf '\nMONAD_PAYOUT_KEY_FILE=/x\n' >> "$bad_ewk"
  elastic_case "$bad_ewk" "弹性派工配置里出现密钥类变量" "弹性配置里混进密钥类变量"
  # ③ 只删掉超时那一行 ⇒ 必须由"未显式写出"这条检出
  bad_ewt="$(mktemp -t lint-ew-tmo)"
  sed '/^ELASTIC_PROVE_TIMEOUT_SECS=/d' "$ELASTIC_ENV_TEMPLATE" > "$bad_ewt"
  elastic_case "$bad_ewt" "ELASTIC_PROVE_TIMEOUT_SECS 未显式写出" "弹性出证超时被删掉"

  echo "  PASS self-test: elastic-wrap 三条植入按各自断言检出，原模板通过（exit=$rc_elastic_clean）"
  exit 0
fi

# ---- 1. env 变量名必须被源码读取 ----
if [[ "${1:-}" == "--nginx-only" ]]; then
  nginx_lint "${2:?--nginx-only 需要一个 nginx conf 路径}" "${3:-9001}"
  echo
  echo "结论：$pass 项 PASS、$fail 项 FAIL"
  [[ "$fail" -eq 0 ]] || exit 1
  exit 0
fi

if [[ "${1:-}" == "--poster-only" ]]; then
  poster_lint "${2:?--poster-only 需要一个 batch-poster env 路径}"
  echo
  echo "结论：$pass 项 PASS、$fail 项 FAIL"
  [[ "$fail" -eq 0 ]] || exit 1
  exit 0
fi

if [[ "${1:-}" == "--elastic-only" ]]; then
  elastic_lint "${2:?--elastic-only 需要一个 elastic-wrap env 路径}"
  echo
  echo "结论：$pass 项 PASS、$fail 项 FAIL"
  [[ "$fail" -eq 0 ]] || exit 1
  exit 0
fi

if [[ "${1:-}" == "--apex-only" ]]; then
  # 三个参数都可单点替换，这样 self-test 能"每次只破一件事"
  apex_lint "${2:-deploy/proof-play.service}" "${3:-deploy/proof-play.env}" "${4:-deploy/proof-play-apex-nginx.conf}"
  echo
  echo "结论：$pass 项 PASS、$fail 项 FAIL"
  [[ "$fail" -eq 0 ]] || exit 1
  exit 0
fi

if [[ "${1:-}" == "--lint-only" ]]; then
  ENV_FILE="${2:?--lint-only 需要一个 env 文件路径}"
  STRICT=1
else
  ENV_FILE="$ENV_TEMPLATE"
  STRICT=0
fi

names="$(grep -oE '^[A-Z][A-Z0-9_]*=' "$ENV_FILE" | tr -d '=' | sort -u)"
if [[ -z "$names" ]]; then
  echo "  FAIL $ENV_FILE 里一条变量都没读到（空清单会让后面所有检查假绿）" >&2
  exit 1
fi
missing=0
for n in $names; do
  # 例外只有这两个：它们由 env_logger / std 运行时消费，不在 texas/src 里出现
  # 字面量。白名单只准点名，不准做成正则——上一次做成正则就把门的上沿擦掉了。
  # 作为交换，下面对这两条各加一条**显式断言**，让它们不是"免检"而是"换检法"。
  case "$n" in
    RUST_LOG|RUST_MIN_STACK) continue ;;
  esac
  # 只认「源码里有这个名字的字符串字面量」这一种读取形态（env::var / env_or
  # 最终都是它），且用 -F 定长匹配：前缀匹配会让 TEXAS_APPCHAIN 命中
  # TEXAS_APPCHAIN_WAL_DIR，那样拼错的短名字反而检不出来。
  if ! grep -rqF "\"$n\"" texas/src 2>/dev/null; then
    echo "  FAIL env 里的 $n 在 texas/src 找不到读取点（拼错或已废弃）" >&2
    missing=$((missing+1))
  fi
done
if [[ "$missing" -eq 0 ]]; then
  ok "env 里 $(printf '%s\n' "$names" | wc -l | tr -d ' ') 个变量名都能在 texas/src 找到读取点"
else
  fail=$((fail+missing))
fi

# ---- 2/3/4 unit 与 env 的口径 ----
if [[ "$STRICT" -eq 1 ]]; then
  echo "  (仅 env 检查)"; exit "$missing"
fi

grep -qE '^EnvironmentFile=-?/opt/texas/texas\.env$' "$UNIT" \
  && ok "unit 有 EnvironmentFile=/opt/texas/texas.env（真实文件在仓库外）" \
  || bad "unit 缺 EnvironmentFile（或路径不是 /opt/texas/texas.env）—— env 会被整个忽略"

grep -qE '^User=proof-play$' "$UNIT" \
  && ok "unit 显式 User=proof-play（进程读得出金私钥，不给专用账号就是把权限门交给 root）" \
  || bad "unit 缺 User=proof-play"

grep -qE '^Group=proof-play$' "$UNIT" \
  && ok "unit 显式 Group=proof-play" \
  || bad "unit 缺 Group=proof-play"

grep -qE "^StateDirectory=proof-play" "$UNIT" \
  && ok "unit 有 StateDirectory=proof-play（$STATE_DIR 归服务用户）" \
  || bad "unit 缺 StateDirectory=proof-play"

key_line="$(grep -E '^MONAD_PAYOUT_KEY_FILE=' "$ENV_FILE" || true)"
if [[ -z "$key_line" ]]; then
  bad "env 没显式给 MONAD_PAYOUT_KEY_FILE（缺省靠 HOME，服务用户的 HOME 未必是你以为的那个）"
elif [[ "$key_line" != *"$STATE_DIR/"* ]]; then
  bad "MONAD_PAYOUT_KEY_FILE 不在 StateDirectory（$STATE_DIR）下：$key_line"
else
  ok "MONAD_PAYOUT_KEY_FILE 落在 StateDirectory 下，与 unit 的 User= 对得上"
fi

wal_line="$(grep -E '^TEXAS_APPCHAIN_WAL_DIR=' "$ENV_FILE" || true)"
if [[ -z "$wal_line" ]]; then
  bad "env 没显式给 TEXAS_APPCHAIN_WAL_DIR（缺省 /tmp/texas-appchain，重启即清 = note 账本与 payouts.jsonl 一起丢）"
elif [[ "$wal_line" == *"/tmp/"* ]]; then
  bad "TEXAS_APPCHAIN_WAL_DIR 指着 /tmp：$wal_line"
elif [[ "$wal_line" != *"$STATE_DIR/"* ]]; then
  bad "TEXAS_APPCHAIN_WAL_DIR 不在 StateDirectory（$STATE_DIR）下：$wal_line"
else
  ok "WAL 目录持久且在 StateDirectory 下"
fi

# 出金腿必须写清模式，否则读到代码缺省的 auto 后没人知道钱到底出不出链
grep -qE '^MONAD_PAYOUT_MODE=' "$ENV_FILE" \
  && ok "MONAD_PAYOUT_MODE 显式写出（auto/real/simulate 三态之一）" \
  || bad "MONAD_PAYOUT_MODE 未显式写出"

# ---- 白名单两条的换检法（它们确实生效，只是不由我们的源码读）----
stack_line="$(grep -E '^RUST_MIN_STACK=' "$ENV_FILE" || true)"
stack_val="${stack_line#RUST_MIN_STACK=}"
if [[ -z "$stack_line" ]]; then
  bad "RUST_MIN_STACK 未设置：出证线程是裸 std::thread::spawn（默认 2 MiB 栈），2026-10-09 实测一 settle 就 stack overflow 整进程消失"
elif [[ "$stack_val" =~ ^[0-9]+$ ]] && (( stack_val >= 67108864 )); then
  ok "RUST_MIN_STACK=$stack_val（≥ 64 MiB，env_logger/std 运行时消费，不经 texas/src）"
else
  bad "RUST_MIN_STACK=$stack_val 小于 67108864（64 MiB）"
fi

grep -qE '^RUST_LOG=' "$ENV_FILE" \
  && ok "RUST_LOG 已设置（env_logger 消费；钱那条腿的降级都以 WARN/ERROR 出在这里）" \
  || bad "RUST_LOG 未设置：出金降级只会以 WARN 出现，没日志就等于没有证据"

# provider 缺省是 mock —— 这条是整个部署里最阴的假绿灯
prov="$(grep -E '^TEXAS_APPCHAIN_PROVIDER=' "$ENV_FILE" || true)"
[[ "$prov" == "TEXAS_APPCHAIN_PROVIDER=monad" ]] \
  && ok "TEXAS_APPCHAIN_PROVIDER=monad（缺省是 mock：mock 下买入/出金都不碰链）" \
  || bad "TEXAS_APPCHAIN_PROVIDER 不是 monad（当前: ${prov:-未设置}）"

echo
echo "== 前端发布形态（nginx × 真 dist 的命名口径）=="
nginx_lint "$NGINX_CONF" 9001

echo
echo "== apex 发布形态（proof-play-apex × :9101）=="
nginx_lint "$APEX_NGX_CONF" 9101

echo
echo "== apex 实例形态（proof-play.service × proof-play.env × 端口口径）=="
apex_lint

echo
echo "== 出证腿形态（batch-poster.env × 弹性出证前置）=="
poster_lint "$POSTER_ENV_TEMPLATE"

echo
echo "== 弹性派工链（elastic-wrap.env × scripts/elastic-wrap.sh）=="
elastic_lint "$ELASTIC_ENV_TEMPLATE"

echo
echo "结论：$pass 项 PASS、$fail 项 FAIL"
[[ "$fail" -eq 0 ]] || exit 1
exit 0
