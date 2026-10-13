# =============================================================================
# scripts/lib/wei.sh — wei 量级的比较原语（settle/deploy/preflight 共用一份口径）
#
# 为什么不用 bash 的 (( ))：bash 算术是**有符号 64 位**，上限 9.22e18 wei，
# 也就是 **9.22 MON**。实测踩到：anvil 账户 9990.99 MON（9.99e21 wei）在
# `(( BALANCE < MIN ))` 里溢出成垃圾值，被 gas 门判成「余额不足 < 0.05 MON」
# 直接 exit 3 —— 症状是**恰恰充了钱的账户被拒**，空账户反而能正常报缺钱，
# 所以这个 bug 在没钱的开发机上永远复现不出来，只在 gas 到账那一刻炸。
# 公共测试网领满一次 5 MON 不溢出，但两次 faucet、或任何大额账户都会翻车。
#
# 全部按十进制字符串比大小（先比长度再字典序），不碰任何算术；
# 需要乘积（limit × price）的地方用 python3 精确大整数算完再传进来。
# =============================================================================

# 去掉所有非数字字符与前导零；空串归零。
_norm_wei() {
  local v
  v="$(printf '%s' "${1:-0}" | tr -cd '0-9')"
  v="${v#"${v%%[!0]*}"}"
  printf '%s' "${v:-0}"
}

# wei_lt A B → A < B（十进制非负整数字符串）
wei_lt() {
  local a b
  a="$(_norm_wei "$1")"; b="$(_norm_wei "$2")"
  if [[ ${#a} -ne ${#b} ]]; then
    [[ ${#a} -lt ${#b} ]]
  else
    [[ "$a" < "$b" ]]
  fi
}

# wei_ge A B → A >= B
wei_ge() {
  ! wei_lt "$1" "$2"
}

# is_wei A → A 是纯十进制整数（RPC 读到错误串时用它挡一下，别把垃圾当 0）
is_wei() {
  [[ "${1:-}" =~ ^[0-9]+$ ]]
}

# wei_mul A B → A*B 的十进制结果（大整数，交给 python3）
wei_mul() {
  "${PY:-python3}" -c 'import sys; print(int(sys.argv[1]) * int(sys.argv[2]))' \
    "$(_norm_wei "$1")" "$(_norm_wei "$2")"
}

# wei_sub A B → max(A-B, 0) 的十进制结果（同样是 python3 大整数；负数夹到 0，
# 因为调用方都是「花了多少」这种展示量，RPC 时间差造成的微小反向读不该打印负数）
wei_sub() {
  "${PY:-python3}" -c 'import sys; a=int(sys.argv[1]); b=int(sys.argv[2]); print(a-b if a>b else 0)' \
    "$(_norm_wei "$1")" "$(_norm_wei "$2")"
}
