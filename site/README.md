# ProofPlay site（实现版）

按 `design/proposals/material-expressive/`（Vivid Proof 设计系统）实现的营销站 + **接入 texas 真后端的可玩牌桌**：5 个页面 + 零依赖 Node 后端 + mental-poker 玩家 agent。

## 运行

```bash
# 1) 真桌后端（dev 模式，无需链 RPC；JWT_SECRET 必填）
cd texas && JWT_SECRET=devsecret RUST_MIN_STACK=67108864 cargo run --bin texas
#    → http://127.0.0.1:9001（debug 构建自动开启 /api/dev/bot 与 /api/funding/dev-faucet）

# 2) 营销站 + 玩家 agent（零依赖）
cd site && node server.js
#    → http://127.0.0.1:8787　/play 即真桌（texas 不可达时自动降级为本地演示桌并显示 DEMO 徽章）
```

`/play` 打开即自动：登录（dev 免链上验签）→ faucet 铸 10,000 chips → 入座 min buy-in → 桌上不足 3 人时注入 2 个 dev bot → 参与 mental-poker 牌局。

## 页面

| 路由 | 文件 | 说明 |
|---|---|---|
| `/` | `public/index.html` | Landing：hero 迷你牌局、证明跑马灯、三支柱、三步上手、公平性、Games、CTA |
| `/games` | `public/games.html` | 游戏大厅：featured 德州扑克 + **实时桌列表（15s 轮询）** + 证明计数 |
| `/fairness` | `public/fairness.html` | 公平性：5 节点回执 + **可交互验证流程（点击 Verify，逐行跑校验）** |
| `/protocol` | `public/protocol.html` | 协议三层叙事 + AIR 家族表 + Monad 合约带 |
| `/play` | `public/play.html` | **真桌**：经 site agent（wasm 协议）接入 texas dev 模式，真人 seat + dev bot 对战；texas 不可达时自动降级为本地演示桌（DEMO 徽章） |

## API

### 真桌（`/api/realtable/*`，texas 是规则与发牌的唯一真源）

| 端点 | 说明 |
|---|---|
| `GET /api/realtable/state` | agent 视角的桌面全量状态（与演示版 stateView 同形：座位/底池/公共牌/你的合法动作/倒计时/日志） |
| `POST /api/realtable/action` | 人类行动 `{action: fold\|check\|call\|raise, amount}` → agent 签名后经 socket.io 发给 texas |
| `POST /api/realtable/sit` | 入座（自动挑空座，默认 min buy-in） |
| `POST /api/realtable/bots` | 注入 dev bot（`POST texas /api/dev/bot`） |

### 演示桌回退（`/api/game/*`，texas 不可达时 /play 自动切换并显示 DEMO 徽章）

| 端点 | 说明 |
|---|---|
| `GET /api/game/state` | 演示桌状态（本地 JS 引擎，见下） |
| `POST /api/game/action` | 演示桌行动：`{action: fold\|check\|call\|raise, to?}` |
| `POST /api/game/reset` | 重开演示桌（stacks 回 3,000） |

### 营销页演示数据（mock）

| 端点 | 说明 |
|---|---|
| `GET /api/health` | 健康检查 |
| `GET /api/tables` | live tables（座位/彩池/证明计数，5s 桶内稳定、跨桶抖动） |
| `GET /api/proofs/recent` | 最近证明事件（landing 跑马灯数据源） |
| `GET /api/hand/4821` | 手牌回执（牌面 `7♦8♣9♣10♥J♠`、winner、5 条 check） |
| `POST /api/verify/4821` | 模拟验证：返回逐条 check 结果 + ms（演示用） |

## 真桌 agent（`site/game/texas-agent.js`）

在 Node 侧扮演一名**真实玩家**，客户端协议实现与 React `client/` 完全同源（复用 `client-wasm/pkg` 与 `client/node_modules/socket.io-client`）：

1. `POST /api/auth/wallet` dev 登录（`STARKNET_AUTH_STRICT=false` 免链上验签）拿 JWT；
2. socket.io 连 texas：`JOIN_TABLE` → `SIT_DOWN_V2`（带 wasm `generate_pk_proof`，dev 模式免 deposit 凭证）；
3. 每手参与 mental-poker 协议：`SHUFFLE_NOTICE`（轮到自己 → 本地 Fisher-Yates 置换 → wasm `shuffle` / `join_game_and_shuffle` 出证明层 → `SHUFFLE_SUBMIT`）、`REVEAL_NOTICE`（`batch_generate_reveal_token` → `REVEAL_SUBMIT`）、`HAND_REVEAL_RESULT`（`decrypt_readable_card` 解自己的底牌）、`RECONSTRUCT_NOTICE`（`reconstruct` → `RECONSTRUCT_SUBMIT`）；
4. 下注动作按 #16 用 wasm `sign_action` 签名（seq 单调）后 emit `FOLD/CHECK/CALL/RAISE`；
5. 自愈：socket 重连后自动补坐；texas 不可达时 boot 每 15s 重试，/play 降级演示桌。

**规则裁决、发牌、边池、台费、30s 超时托管全部在 texas 服务端**——真桌路径上 site 不做任何德州规则计算（agent 只用本地评估器算「你当前牌力」的展示文案）。

## 演示引擎（`site/game/`，仅回退用）

> ⚠️ **demo prototype**：规则真源在 `texas/`（Rust：pokergame + VM 裁决 + 证明/结算）。
> 本 JS 引擎只为 texas 离线时的演示回退保留（111k 断言测试防语义漂移）。

| 文件 | 职责 |
|---|---|
| `engine.js` | 纯规则引擎（同步、零依赖）：52 张牌、牌力评估（5/6/7 张 best-5，含 wheel）、下注轮（min-raise、短 all-in 不重开行动、BB option、heads-up 盲注位）、边池（死钱/uncalled 退回）、摊牌分池 |
| `bots.js` | 「真人模拟」AI：蒙特卡洛胜率（220 手采样）+ 底池赔率 + 性格（紧凶谱系）+ 人类噪声；思考延时 750–2000ms |
| `driver.js` | 游戏循环：bot 轮流行动、街道推进节奏、all-in 快进摊牌、你 15s+1s 倒计时（ANIM-1 规范）超时自动 check/fold、破产自动 rebuy、常驻单桌 |

## 测试（真人模拟测试）

```bash
# 1) 演示引擎单测 + 全流程不变量（≈111k 断言：牌力、边池、加注规则、660 手模拟钱守恒、牌唯一性）
node tools/test-engine.js

# 2) 演示桌服务端 E2E：脚本扮演人类走 HTTP 接口打满 3+ 手（街道推进/摊牌/非法动作被拒/自动续手）
node tools/test-server-game.js     # 需 site server 已启动

# 3) 真桌 agent 冒烟（需 texas dev 已启动）：登录/faucet/入座/加 bot/洗牌层/reveal token/下注/摊牌
node tools/test-realtable-agent.js
```

浏览器端已验证（真桌）：`/play` 轮询 `/api/realtable/state`（450ms 链式 + visibilitychange 即时刷新），按钮/滑杆走真实 `POST /api/realtable/action`。已验证：滑杆 raise、check、call、30s 超时托管代打、摊牌亮牌 + 胜者横幅 + 台费结算、自动续手、赢池后 stacks 变动正确；texas 停机时自动降级 DEMO 徽章并在恢复后自动回到真桌。

## 前端实现要点

- 完全复用设计系统：`tokens.css` / `site.css` / `motion.css` / `pips.js`（真实牌面渲染）
- `/play` 桌面 = 设计稿 Screen A（mint 默认主题）：1240×700 舞台按视口宽高双向等比缩放，9 席百分比锚点与设计稿一致
- 交互遵守动效规范与 `prefers-reduced-motion`：ANIM-1 行动倒计时环（12 点锚点顺时针消耗、violet→tangerine→red）、ANIM-2 发牌 stagger、ANIM-3 筹码入池、印章点亮
- 营销页交互三处：landing 跑马灯、games 桌列表（失败降级文案）、fairness 验证流程

## 目录

```
site/
├── server.js            # 静态服务 + 真桌路由 + 演示 API（零依赖）
├── package.json         # npm start（无 install）
├── game/
│   ├── texas-agent.js   # 真桌玩家 agent（wasm 协议 + socket.io，Node 侧）
│   ├── engine.js        # 演示桌规则引擎（texas 离线回退；纯逻辑，可独立测试）
│   ├── bots.js          # 演示桌蒙特卡洛 AI
│   └── driver.js        # 游戏循环 / 状态视图
├── tools/
│   ├── test-engine.js   # 引擎单测 + 模拟不变量
│   └── test-server-game.js # 服务端 E2E
└── public/
    ├── index.html · games.html · fairness.html · protocol.html · play.html
    ├── tokens.css · site.css · motion.css · site-app.css · play.css
    ├── pips.js · mbti.js · app.js · play.js
    ├── fonts/           # Outfit / Inter / Roboto Mono（latin woff2）
    └── avatars/         # MBTI 16 默认头像（bot 席位使用）
```

## 后续接线（TODO）

- ~~`/play` 对接 `texas` 网关~~ ✅ 已完成（`/api/realtable/*` + `game/texas-agent.js`）
- `/play` 移动端竖屏专用布局（当前桌面优先，窄屏等比缩放可用）
- `/api/tables`、`/api/proofs/recent` → 代理 `texas` 真实大厅/证明接口
- `/api/verify` → 移除；改为页面内 `client-wasm` 本地验证（真验证语义）
- 静态资源指纹与压缩（生产部署时由前置 CDN/反向代理处理）
