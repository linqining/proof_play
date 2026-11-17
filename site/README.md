# ProofPlay site（实现版）

按 `design/proposals/material-expressive/`（Vivid Proof 设计系统）实现的营销站：4 个页面 + 零依赖 Node 后端。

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

## API（演示后端）

| 端点 | 说明 |
|---|---|
| `GET /api/health` | 健康检查 |
| `GET /api/tables` | live tables（座位/彩池/证明计数，5s 桶内稳定、跨桶抖动） |
| `GET /api/proofs/recent` | 最近证明事件（landing 跑马灯数据源） |
| `GET /api/hand/4821` | 手牌回执（牌面 `7♦8♣9♣10♥J♠`、winner、5 条 check） |
| `POST /api/verify/4821` | 模拟验证：返回逐条 check 结果 + ms（演示用） |

> ⚠️ 当前 `/api/*` 为**内存 mock**，只为驱动页面交互。真实产品中应由 `texas` 服务提供网关数据；
> 浏览器端验证应调用仓库里的 `client-wasm`（σ 证明验证）而不是信任该端点——页面上也标注了 "no server trust"。

## 前端实现要点

- 完全复用设计系统：`tokens.css` / `site.css` / `motion.css` / `pips.js`（真实牌面渲染）
- 交互只有三处，均遵守动效规范与 `prefers-reduced-motion`：
  1. landing 跑马灯 → `GET /api/proofs/recent`
  2. games 桌列表 → `GET /api/tables`（失败时保留静态回退 + 降级文案）
  3. fairness 验证按钮 → `POST /api/verify/4821`（按钮 disabled → 日志逐行揭示 → 印章点亮；失败文案在界面音里）
- 所有按钮为真实 `<button>`/`<a>`，带焦点环（`:focus-visible`）；导航互链可完整走通 4 页

## 目录

```
site/
├── server.js            # 静态服务 + 演示 API（零依赖）
├── package.json         # npm start（无 install）
└── public/
    ├── index.html · games.html · fairness.html · protocol.html
    ├── tokens.css · site.css · motion.css · site-app.css
    ├── pips.js · mbti.js · app.js
    ├── fonts/           # Outfit / Inter / Roboto Mono（latin woff2）
    └── avatars/         # MBTI 16 默认头像 SVG（预留：排行榜/好友列表）
```

## 后续接线（TODO）

- `/api/tables`、`/api/proofs/recent` → 代理 `texas` 服务（axum）真实接口
- `/api/verify` → 移除；改为页面内 `client-wasm` 本地验证（真验证语义）
- 登录 / Play now → 指向真实牌桌客户端（`client/`）
- 静态资源指纹与压缩（生产部署时由前置 CDN/反向代理处理）
