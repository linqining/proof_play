# 凭据泄露事件与处置（2026-10-12）

> 状态：**未结案**。代码侧能修的部分已修完并验通；密钥轮换与 git 历史清除是仓库所有者/运维动作，
> 必须由人执行——**这两步没做完之前不要把任何服务器交给这套配置上线。**

## 1. 一句话结论

公开仓库 `github.com/linqining/proof_play`（GitHub API 实测 `"private": false`）的 **HEAD 上现在就有 4 行真实凭据**，
不需要翻历史、不需要认证就能下载：

| # | 凭据 | 所在文件 | 控制什么 | 严重度 |
|---|---|---|---|---|
| 1 | `STARKNET_OPERATOR_PRIVATE_KEY` = `0x996ecd…` | `deploy/texas-server.env:40`（commit `0440fc9`） | 主网账户 `0x412e…121a6` = 四个合约的 **owner**、register/settle 提交方、**同时也是 rake 收款地址**（`STARKNET_TREASURY_ADDRESS` 同址）；账户内实测记录 ~77 STRK | 致命 |
| 2 | `JWT_SECRET` = `dac008e9…` | 同上 `:24` | HS256 会话令牌 **可被任意伪造**：任何人可冒充任何玩家（`x-auth-token`），进而对其余额发起提现申请 | 致命 |
| 3 | `sk_hex` = `02243b…` | `data/operator-game-key.json`（`0440fc9`） | 嵌入式托管模型的牌局运营方签名密钥（`texas/src/pokergame/receipts.rs`） | 高 |
| 4 | `sk_hex` = `00598b…` | `texas/data/operator-game-key.json`（`0440fc9`） | 同上，另一份副本 | 高 |

证据是三重交叉的，不是"我看着像"：

```bash
# ① 仓库是公开的
curl -s https://api.github.com/repos/linqining/proof_play | python3 -c "import sys,json;d=json.load(sys.stdin);print(d['html_url'],d['private'],d['pushed_at'])"
#   → https://github.com/linqining/proof_play False 2026-10-06T05:13:34Z

# ② 公开 HEAD 的 blob 与本地 commit 0440fc9 逐字节相同（同一 git sha 即内容相同）
git rev-parse 0440fc9:deploy/texas-server.env          # bf021d7d551ab92b3d5b7f3a449efab8b1645136
curl -s https://api.github.com/repos/linqining/proof_play/contents/deploy/texas-server.env | python3 -c "import sys,json;print(json.load(sys.stdin)['sha'])"
#   → bf021d7d551ab92b3d5b7f3a449efab8b1645136   same=YES，且真实凭据行数=2

# ③ 全历史扫描（不依赖上面的推断）
./scripts/secret_scan.sh --history     # 见 §5
```

## 2. 还没扩散出去的部分（同样重要，别一起折腾）

| 项目 | 状态 | 判据 |
|---|---|---|
| `data/operator-game-key.*.bak.json` ×10 + `data/operator-game-key.json` 的新值（commit `c25ff7a`，2026-10-11） | **未推送**：本地 `origin/main` 与 GitHub commits API 都停在 `0440fc9` | 只是"下一次 `git push` 就会公开"，所以已从索引里撤下（§4） |
| Monad 测试网运营方私钥（`0x3729F2b2…415C5A`，当前资金链路的签名钥匙） | **不在仓库里**，只放在 `~/.config/proof-play/monad_testnet_operator.key`（chmod 600，仓库外） | `secret_scan.sh --history` 对 `*.key` 零命中 |
| appchain `custody-secret` / `attestor-seed` / `sequencer-seed` | 不在仓库里，落在 WAL 目录 | 但它们在 **`/tmp/texas-appchain`** ——见 §6 第 4 条，服务器上要换目录 |
| 玩家 appchain 身份 | 无法从已泄露内容推出：派生需要 `custody_secret`（`keys.rs` 的 v2 域标签），它没泄露 | `texas/src/starknet/appchain/keys.rs` 头部信任模型 |

**注意顺序**：git 历史清除 **不等于** 止损。仓库公开了约 6 天（`cf2725e` 起就 public），任何爬取/克隆/fork 都不受后续 force-push 影响。
**先轮换，再清历史**；反过来做只是给自己一个安心的错觉。

## 3. 处置顺序（人来做，按编号）

**0. 先决定 Starknet 主网这条线还留不留。** 当前产品 L1 已迁到 Monad 测试网（`deploy/texas-monad-testnet.env`），
`deploy/texas-server.env` 整体是迁移前的历史记录。若主网合约不再承载资金，第 2 步可以缩成"把 `0x412e…` 账户里的 STRK 转干净然后弃用"；
若还要留作审计/演示，则完整走所有权迁移。

**1. 生成新的主网运营方账户（密钥永不进仓库）**

```bash
# 新账户（示例用 starknet-rs/katana 任意可用签名工具；也可用现有部署脚本的 key 生成路径）
umask 077; install -d ~/.config/proof-play
# 新私钥写进 ~/.config/proof-play/starknet_mainnet_operator.key（600），仓库内一律不出现值
```

**2. 资金与权限搬离旧账户（顺序不能颠倒）**
   1. 旧账户（仍持 ~77 STRK，实测 `starknet_getBalance` 在 publicnode 上返回 `-32601 Method Not Found`，**本次没能独立核到余额**——动手前先用你信任的 RPC 复核，若余额已为 0 就说明已被搬走，按"已利用"处理并全量轮换）。
   2. 用**当前 owner**（旧账户）逐个调 `transferOwnership` → 新账户，涉及 `STARKNET_VAULT_ADDRESS` / `STARKNET_SETTLEMENT_ADDRESS` / `STARKNET_DUAL_SETTLEMENT_ADDRESS` / `STARKNET_CLAIM_HELPER_ADDRESS`（地址见 `deploy/texas-server.env:28-31`）。
   3. `STARKNET_TREASURY_ADDRESS` 改成新账户（配置项），已收到的 rake 余额一并搬走。
   4. 旧账户清空后弃用，不再出现在任何 env 里。

**3. 换 JWT secret**：`JWT_SECRET=$(openssl rand -hex 32)`，只注入到部署机。旧 secret 签出的 token **全部视为可伪造**——要么接受"所有用户重新登录"，要么给旧 token 设一个立即失效的吊销时间。

**4. 轮换 appchain 运营方密钥**：`data/operator-game-key.json` 是 load-or-generate 的（`receipts.rs:184-190`），删掉文件即会重新派生。
`scripts/dev-monad.sh:43-45` 本来每次启动就轮换一次。代价：**旧凭证/收据的签名方变了**，历史小票的验证口径要按旧密钥留档说明。

**5. 清 git 历史**（在**全新克隆**上操作，避免本地 reflog/stash 把旧对象带回去）：

```bash
python3 -m venv /tmp/fr && . /tmp/fr/bin/activate && pip install git-filter-repo
git clone --mirror git@github.com:linqining/proof_play.git && cd proof_play.git
git filter-repo --invert-paths \
  --path deploy/texas-server.env \
  --path data/operator-game-key.json \
  --path texas/data/operator-game-key.json
# 若还要撤 c25ff7a 那批备份文件，再加：--path-glob 'data/operator-game-key.*.bak.json'
git push --mirror --force
```
   - `deploy/*.env` 里只有 `texas-server.env` 需要清除（另外三个模板历史上就没有真实值——`secret_scan.sh --history` 对它们零命中）。
   - 清完后**必须**请 GitHub 清缓存并处理 fork：`Support` → "remove cached views / force a garbage collection"，否则 commit 页面与已克隆的 fork 仍能取回旧 blob。
   - 改写历史会打掉所有 PR/branch 引用；协作者需要重新克隆，不要在他们机器上 `git pull --rebase`。

**6. 复验**（两道都必须 0 命中才算完）：

```bash
./scripts/secret_scan.sh                          # tree：下一次 commit 会带上的内容 → PASS
./scripts/secret_scan.sh --history --expect-clean  # history：所有可达对象 → 清干净前 FAIL 是对的
```

## 4. 本次代码侧改了什么（已完成，待你 commit）

1. `deploy/texas-server.env` 工作副本里的两行真值改成占位符 + 文件头写明事故与收尾清单（上一轮已做）。
2. **12 个 `operator-game-key*.json` 从索引撤下**（`git rm --cached`，文件仍在磁盘上，服务照跑），并补 `.gitignore`：
   `data/operator-game-key*.json`、`texas/data/operator-game-key*.json`、`*.bak.json`、`**/custody-secret`、
   `**/attestor-seed`、`**/sequencer-seed`、`*.key`、`*.keystore`。
   之所以必须撤下而不是只写 ignore：**已 tracked 的文件不受 .gitignore 约束**，`git add -A` 会永远把它们带上。
3. 新增 `scripts/secret_scan.sh`（tree / history / self-test 三模式，见 §5）。
4. 部署模板 `deploy/texas-monad-testnet.env` 与 `deploy/texas.service` 保持"值全占位、真值走 `EnvironmentFile=/opt/texas/texas.env`（0600，仓库外）"。

## 5. 复发防护：`scripts/secret_scan.sh`

```bash
./scripts/secret_scan.sh                    # 提交前/部署前：扫索引 + 待入库文件
./scripts/secret_scan.sh --history          # 事件复盘：扫所有可达提交里的密钥文件
./scripts/secret_scan.sh --history --expect-clean   # 清完历史后的复验
./scripts/secret_scan.sh --self-test        # 正向对照：证明判据真的能命中
```

输出会把值掩码成前 6 位，避免扫描日志本身成为第二次泄露。

**这个脚本自己踩过的四个坑（写下来是为了下次别再造一个假门）**：

1. 判据字面写在文件里 → 扫描器命中自己 → 想"排除自己"就等于把门的上沿擦掉一格。改成**运行时拼**合成值。
2. 历史模式按路径收窄时写成 `operator-game-key$`，真实路径结尾是 `.json` → 12 个文件一个都没进候选，
   扫描只报了 env 的 2 处就"接近全绿"。现在加了正向对照：已知泄露路径必须在候选清单里，否则 `exit 2`。
3. `set -o pipefail` + `git log … | grep -q .`：`grep -q` 一命中就关管道，`git` 以 141 退出，整条判据恒假 →
   **那个正向对照本身静默不跑**。先落到变量再判空。
4. 白名单只允许按"具体文件 + 该行含 `kat`"放行（`client-wasm/src/lib.rs` 的已知答案向量，值由
   `hash_to_scalar(b"zgame.tx-vector.kat.v1")` 派生，不对应任何真实账户）；不做全局正则豁免。

## 6. 与"给服务器部署"直接相关的四条（同一批改动里必须一起处理）

1. **别把带真值的 env 放进 git**：`/opt/texas/texas.env` 由部署机生成（`umask 077`），仓库里只有模板。
2. **`EnvironmentFile` 已存在于 `deploy/texas.service:17`**，但这一版以前根本没有它——那时密钥只能靠手工 `export`，
   于是就有了"顺手写进 deploy/*.env"的通路。
3. **`TEXAS_APPCHAIN_WAL_DIR` 不要用 `/tmp`**（本机现在就是 `/tmp/texas-appchain`）。那目录里是
   `custody-secret`/`attestor-seed`/`sequencer-seed`——**身份性秘密**：`/tmp` 被周期性清理或重启清空 = 全部 note 永久不可达（等价于钱消失），
   而且 `/tmp` 的目录列举对同机其他用户可见。换到 `/var/lib/texas-appchain`（0700、服务用户所有、纳入备份）。
4. **部署前把 `./scripts/secret_scan.sh` 当成硬门**跑一次；tree 模式不 PASS 就不要 push、不要 rsync。
