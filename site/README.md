# ProofPlay site（实现版）

按 `design/proposals/material-expressive/`（Vivid Proof 设计系统）实现的营销站 + **可玩 9 人德州桌**：5 个页面 + 零依赖 Node 后端。

## 运行

```bash
cd site
node server.js          # → http://127.0.0.1:8787
# 或 npm start（无任何依赖，无需 install）
```

## 页面

| 路由 | 文件 | 说明 |
|---|---|---|
| `/` | `public/index.html` | Landing：hero 迷你牌局、证明跑马灯、三支柱、三步上手、公平性、Games、CTA |
| `/games` | `public/games.html` | 游戏大厅：featured 德州扑克 + **实时桌列表（15s 轮询）** + 证明计数 |
| `/fairness` | `public/fairness.html` | 公平性：5 节点回执 + **可交互验证流程（点击 Verify，逐行跑校验）** |
| `/protocol` | `public/protocol.html` | 协议三层叙事 + AIR 家族表 + Monad 合约带 |
| `/play` | `public/play.html` | **可玩牌桌**：你（seat 0）+ 8 个模拟真人 bot，完整德州流程，不上链、play chips |

## API

### 营销站（演示后端）

| 端点 | 说明 |
|---|---|
| `GET /api/health` | 健康检查 |
| `GET /api/tables` | live tables（座位/彩池/证明计数，5s 桶内稳定、跨桶抖动） |
| `GET /api/proofs/recent` | 最近证明事件（landing 跑马灯数据源） |
| `GET /api/hand/4821` | 手牌回执（牌面 `7♦8♣9♣10♥J♠`、winner、5 条 check） |
| `POST /api/verify/4821` | 模拟验证：返回逐条 check 结果 + ms（演示用） |

### 可玩牌桌（`/api/game/*`，真实德州逻辑）

| 端点 | 说明 |
|---|---|
| `GET /api/game/state` | 当前桌面全量状态（v 版本号、街道、底池、9 席、你的合法动作、倒计时、日志） |
| `POST /api/game/action` | 人类行动：`{action: fold\|check\|call\|raise, to?}`；非法动作返回 400 + 错误码 |
| `POST /api/game/reset` | 重开一桌（ stacks 回 3,000） |

> `/api/game/*` 的牌局逻辑是**真实的无上限德州规则引擎**（见下），不是 mock；只有上链/证明部分按需求省略。

## 德州引擎（`site/game/`）

> ⚠️ **demo prototype**：规则真源在 `texas/`（Rust：pokergame + VM 裁决 + 证明/结算）。
> 本 JS 引擎只是营销站演示桌的语义镜像（有 111k 断言测试防明显漂移），
> 长期方向是 `/play` 对接 texas dev 模式后移除本模块。

| 文件 | 职责 |
|---|---|
| `engine.js` | 纯规则引擎（同步、零依赖）：52 张牌、牌力评估（5/6/7 张 best-5，含 wheel）、下注轮（min-raise、短 all-in 不重开行动、BB option、heads-up 盲注位）、边池（死钱/uncalled 退回）、摊牌分池 |
| `bots.js` | 「真人模拟」AI：蒙特卡洛胜率（220 手采样）+ 底池赔率 + 性格（紧凶谱系）+ 人类噪声；思考延时 750–2000ms |
| `driver.js` | 游戏循环：bot 轮流行动、街道推进节奏、all-in 快进摊牌、你 15s+1s 倒计时（ANIM-1 规范）超时自动 check/fold、破产自动 rebuy、常驻单桌 |

## 测试（真人模拟测试）

```bash
# 1) 引擎单测 + 全流程不变量（≈111k 断言：牌力、边池、加注规则、500 手模拟钱守恒、牌唯一性）
node tools/test-engine.js

# 2) 服务端 E2E：脚本扮演人类走 HTTP 接口打满 3+ 手（街道推进/摊牌/非法动作被拒/自动续手）
node tools/test-server-game.js     # 需 server 已启动
```

浏览器端（手动或 DevTools 驱动）：`/play` 页面轮询 `/api/game/state`（450ms），按钮/滑杆走真实 `POST /api/game/action`。已验证：翻前 check/call、滑杆 min-raise、超时 auto-check/fold、摊牌亮牌 + 胜者横幅、边池分堆、自动续手、赢池后 stacks 守恒。

## 前端实现要点

- 完全复用设计系统：`tokens.css` / `site.css` / `motion.css` / `pips.js`（真实牌面渲染）
- `/play` 桌面 = 设计稿 Screen A（mint 默认主题）：1240×700 舞台按视口宽高双向等比缩放，9 席百分比锚点与设计稿一致
- 交互遵守动效规范与 `prefers-reduced-motion`：ANIM-1 行动倒计时环（12 点锚点顺时针消耗、violet→tangerine→red）、ANIM-2 发牌 stagger、ANIM-3 筹码入池、印章点亮
- 营销页交互三处：landing 跑马灯、games 桌列表（失败降级文案）、fairness 验证流程

## 目录

```
site/
├── server.js            # 静态服务 + 演示 API + 游戏路由（零依赖）
├── package.json         # npm start（无 install）
├── game/
│   ├── engine.js        # 德州规则引擎（纯逻辑，可独立测试）
│   ├── bots.js          # 蒙特卡洛 AI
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

- `/api/tables`、`/api/proofs/recent` → 代理 `texas` 服务（axum）真实接口
- `/api/verify` → 移除；改为页面内 `client-wasm` 本地验证（真验证语义）
- `/play` 引擎 → 对接 `texas` 网关（多人真人对战），bot 逻辑可复用为掉线托管
- `/play` 移动端竖屏可玩（当前桌面优先，窄屏等比缩放可用）
- 静态资源指纹与压缩（生产部署时由前置 CDN/反向代理处理）
