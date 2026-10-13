#!/usr/bin/env bash
# 凭据泄露护栏：扫「会进 git 的文本」和「git 历史里已进过的对象」，命中真实密钥形态就非零退出。
#
# 为什么需要它（不要当成通用 lint 玩具）：2026-10-12 公开仓库 proof_play 连着中了两次同类事故，
# 两次都不是"有人故意提交私钥"，而是一条 .gitignore 规则都没有——
#   1) deploy/texas-server.env 带着**主网**运营方私钥 + JWT secret 进了 commit 0440fc9；
#   2) data/operator-game-key.json（+10 个轮换备份 + texas/data 副本）共 12 个文件带着
#      完整 64 hex 私钥进了 0440fc9 / c25ff7a，而且是 tracked 状态，`git add -A` 永远会带上它们。
# 只改 .gitignore 治不了第 2 类：已 tracked 的文件不受 ignore 约束。所以这里把判据钉成一条
# 可重跑的机器检查，部署前、清历史后各跑一次。
#
# 用法：
#   scripts/secret_scan.sh                 # tree 模式：工作区 + 索引里将要入库的文件
#   scripts/secret_scan.sh --history       # history 模式：所有可达提交对象里的密钥形状
#   scripts/secret_scan.sh --history --expect-clean   # 清历史之后复验（应 0 命中）
#
# 退出码：0 干净 / 1 命中真实凭据 / 2 用法或仓库状态异常。
set -euo pipefail

HISTORY=false
EXPECT_CLEAN=false
SELFTEST=false
for arg in "$@"; do
  case "$arg" in
    --history) HISTORY=true ;;
    --expect-clean) EXPECT_CLEAN=true ;;
    --self-test) SELFTEST=true ;;
    -h|--help) sed -n '1,20p' "$0"; exit 0 ;;
    *) echo "secret_scan: unknown arg: $arg" >&2; exit 2 ;;
  esac
done

ROOT=$(git rev-parse --show-toplevel 2>/dev/null) || { echo "secret_scan: not a git repo" >&2; exit 2; }
cd "$ROOT"

# 真实凭据形态：赋值符右边是 32+ 位十六进制（EVM 私钥 64、Stark 私钥 ≤63、HS256 JWT secret 64、
# seed 32），或一行货真价实的 PEM 头（五个连字符 + BEGIN + 密钥类型 + PRIVATE 关键字 + 五个连字符）。
# 占位符（尖括号、your_…、replace-me）不会命中，因为它们的值不是长十六进制串。PEM 那条必须连
# 头尾的连字符一起匹配，否则散文里提一嘴就会被当成凭据（第一版就在这里误报过自己）。
PATTERN='((PRIVATE_KEY|PAYOUT_KEY|_SECRET|SECRET_KEY|JWT_SECRET|SEED|_KEY_FILE|mnemonic|privkey)[\"'"'"']?[[:space:]]*[=:][[:space:]]*\"?(0x)?[0-9a-fA-F]{32,})|-{5,}BEGIN [A-Z ]*PRIVATE KEY-{5,}|(sk_hex[\"'"'"']?[[:space:]]*:[[:space:]]*\"?[0-9a-fA-F]{32,})'

# 允许长十六进制出现的白名单：已知答案向量（KAT）与测试固件。这里的每一条都必须能说出
# "为什么它不是凭据"，否则就不该在白名单里。
#   client-wasm/src/lib.rs — sk = hash_to_scalar(b"zgame.tx-vector.kat.v1")，由固定标签派生，
#   与 poker_l1 的同一测试向量比对，不对应任何真实账户。
is_allowlisted() {
  local file=$1 line=$2
  case "$file" in
    client-wasm/src/lib.rs)
      # KAT 向量所在行及其邻近的 assert 都带 kat 关键字，按"该行或上下文含 kat"放行。
      grep -qi 'kat' <<<"$line" && return 0
      case "$line" in *zgame.tx-vector*) return 0 ;; esac
      ;;
  esac
  # 文档/注释里的示意值不算凭据：只有当同一行带明显的占位语气时才放行（占位符本来也过不了
  # PATTERN 的"32+ 位十六进制"这一关，所以这条只是兜住"注释里贴了旧值"的形态）。
  case "$line" in
    *"[REDACTED]"*|*"已泄露于 git 历史"*) return 0 ;;
  esac
  return 1
}

FOUND=0

# 自检（正向对照）：一个"永远 PASS"的扫描器和一个"没有东西可扫"的扫描器长得一模一样，
# 所以命中判据必须自己证明它能命中。这里喂一条合成凭据（值是假的，形态是真的）和一条
# 占位符，前者必须命中、后者必须放过；任一不符就退出码 2，别把门当已经装上。
# 注意合成值是**运行时拼出来的**：字面写在文件里会让扫描器命中自己，而"扫描器排除自己"
# 这种例外一旦写进白名单，就等于门的上沿被人擦掉了一格。
self_test() {
  local tag=KEY
  local hex64=$(printf '11223344556677%.0s' {1..4})
  local fake="STARKNET_OPERATOR_PRIVATE_KEY=0x$hex64"
  local pem="-----BEGIN EC PRIVATE $tag-----"
  local json="{\"sk_hex\":\"$hex64\"}"
  local placeholder='JWT_SECRET=<replace-me-generate-with-openssl-rand-hex-32>'
  local kat="let sk_hex = \"$hex64\"; // KAT"
  local ok=true
  grep -qE "$PATTERN" <<<"$fake" || { echo "self-test FAIL: 十六进制私钥没命中"; ok=false; }
  grep -qE "$PATTERN" <<<"$pem" || { echo "self-test FAIL: PEM 头没命中"; ok=false; }
  grep -qE "$PATTERN" <<<"$json" || { echo "self-test FAIL: JSON sk_hex 没命中"; ok=false; }
  grep -qE "$PATTERN" <<<"$placeholder" && { echo "self-test FAIL: 占位符被误判成凭据"; ok=false; }
  is_allowlisted client-wasm/src/lib.rs "$kat" || { echo "self-test FAIL: KAT 向量没被放行"; ok=false; }
  [[ "$ok" == true ]] || exit 2
  echo "self-test OK：命中判据 3 真 / 1 假 / KAT 放行"
}

if [[ "$SELFTEST" == true ]]; then
  self_test
  exit 0
fi

report() {
  local where=$1 file=$2 line=$3
  # 只回显变量名与值的前 6 位，别把这份扫描自己的输出变成又一次泄露（日志/终端录屏会留存）。
  local masked
  masked=$(sed -E 's/((0x)?[0-9a-fA-F]{6})[0-9a-fA-F]{20,}/\1…<redacted>/g' <<<"$line")
  printf 'HIT  %s  %s\n     %s\n' "$where" "$file" "$masked"
  FOUND=$((FOUND + 1))
}

if [[ "$HISTORY" == false ]]; then
  echo "== secret_scan: tree（索引 + 待入库文件）=="
  # --cached 与 --others --exclude-standard 的并集 = 下一次 commit 真正会带上的内容。
  # 注意：不带 --exclude-standard 的话，.gitignore 刚立的那些规则会在这里被绕过，
  # 而它们恰恰是这次修复的一部分。
  while IFS= read -r -d '' file; do
    [[ -f "$file" ]] || continue
    # -I 跳二进制；只扫文本。
    while IFS= read -r line; do
      [[ -z "$line" ]] && continue
      body=${line#*:}
      is_allowlisted "$file" "$body" && continue
      report "tree" "$file" "$body"
    done < <(grep -InE "$PATTERN" "$file" 2>/dev/null || true)
  done < <(
    { git ls-files -z --cached; git ls-files -z --others --exclude-standard; }
  )
else
  echo "== secret_scan: history（所有可达提交对象里的密钥文件）=="
  # 全历史逐 blob 扫整仓（含 third_party 几万文件）慢且噪音大；事故的两条路径都是"密钥文件"
  # 这一类，所以按路径形态锁定候选，再逐版本 grep 内容。宁可窄而准，也不要一个跑 20 分钟没人跑的扫描。
  #
  # 这条路径清单本身踩过一次空跑：第一版写成 `operator-game-key$`，而真实路径是
  # `data/operator-game-key.json`（结尾是 .json），于是 12 个带完整私钥的文件一个都没进候选，
  # 扫描器只报了 env 里的 2 处就"接近全绿"。任何按路径收窄的检查都要用已知样本验一次命中，
  # 别只看它报了什麼。
  PATHS='(\.env($|\.)|\.key$|\.keystore$|\.seed$|operator-game-key|custody-secret|attestor-seed|sequencer-seed)'
  CAND=$(git log --all --pretty=format: --name-only | sort -u | grep -E "$PATHS" || true)
  echo "   候选密钥路径：$(grep -c . <<<"$CAND") 个"
  # 正向对照：只要那个已知泄露路径还在历史里，就必须出现在候选清单中，否则说明清单又空跑了。
  # （清完历史后这条自然跳过——那时用 --expect-clean 复验 0 命中。）
  # 不要把 `git log … | grep -q .` 直接写进 if：本脚本开了 pipefail，grep -q 一命中就关管道，
  # git 收到 SIGPIPE 以 141 退出，pipefail 把整条判据变成"假"，于是这个自检**永远静默不跑**。
  # 先落到变量再判空，是这个门的第 4 个坑（前 3 个：判据命中自己、路径清单空跑、白名单擦上沿）。
  KAT_HISTORY=$(git log --all --format=%H -- data/operator-game-key.json 2>/dev/null || true)
  if [[ -n "$KAT_HISTORY" ]]; then
    if ! grep -q 'operator-game-key\.json' <<<"$CAND"; then
      echo "   self-check FAIL: operator-game-key.json 在历史里却不在候选清单——路径判据空跑了" >&2
      exit 2
    fi
    echo "   self-check OK：已知泄露路径 operator-game-key.json 确实在候选清单内"
  fi
  while IFS= read -r file; do
    [[ -n "$file" ]] || continue
    for rev in $(git log --all --format=%H -- "$file"); do
      while IFS= read -r line; do
        [[ -z "$line" ]] && continue
        is_allowlisted "$file" "$line" && continue
        report "history ${rev:0:7}" "$file" "$line"
      done < <(git show "$rev:$file" 2>/dev/null | grep -InE "$PATTERN" | cut -d: -f2- || true)
    done
  done <<<"$CAND"
fi

echo
if [[ "$FOUND" -gt 0 ]]; then
  if [[ "$EXPECT_CLEAN" == true ]]; then
    echo "FAIL: --expect-clean 下仍有 $FOUND 处命中——清历史没做干净，或密钥文件仍在入库路径上。"
  else
    echo "FAIL: 命中 $FOUND 处真实凭据形态。处置顺序见 docs/SECRET_LEAK_RESPONSE.md（先轮换，再清历史）。"
  fi
  exit 1
fi
echo "PASS: 0 命中（模式：$([[ $HISTORY == true ]] && echo history || echo tree)）"
