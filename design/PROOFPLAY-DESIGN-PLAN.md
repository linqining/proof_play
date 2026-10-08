# ProofPlay 设计方案 — Monad Metropolis 黑客松

> 版本 v0.1 · 2026-10-09
> 范围：ProofPlay 游戏平台网站 + 站内德州扑克游戏
> 设计基调：board C「玻璃实验室」· 精致工艺（refined, not flashy）

---

## 一、产品叙事（黑客松评委视角的一句话）

**ProofPlay 是一个「每一手牌都能被数学验证」的链游平台**——自研去中心化扑克协议 + circle-STARK 零知识证明，跑在 Monad 上获得高性能、低延迟、原生代币买入的真实链游体验。

三个差异化支柱，所有设计都围绕它们展开：

| 支柱 | 设计表达 | 反面（不做什么） |
|---|---|---|
| **可验证公平**（ZK 证明） | 证明不是后台日志，是一等 UI 公民：洗牌/发牌/揭面/结算每个环节都有可点开的证明回执 | 不喊「trustless」口号，不给技术黑话堆砌页 |
| **自研去中心化协议** | 「协议页」把 19 个方法 AIR、σ 协议、DLEQ 揭面讲成普通人能看懂的三层故事 | 不做白皮书式的文档墙 |
| **Monad 高性能低延迟** | 买入即坐下的流畅度本身就是演示：L1Bridge 存款 → 收据验证 → 铸 note → 入座，全程可视 | 不暴露链上术语给娱乐玩家（note/gas/wei 全部翻译成人话） |

娱乐向、非赌博联想：全站不出现筹码堆成山、美金符号、赌场霓虹这类视觉符号； chips 是「游戏积分」的视觉语言，资金色（金）只出现在真实的 Monad 余额/存款场景。

---

## 二、设计原则（从牌桌原型沉淀，全站通用）

1. **真材实料**：牌是真实 pip 排布的牌，筹码是有面值、有配色的筹码，桌台是有皮革包边和毛毡纹理的桌台。任何「示意图级别」的绘制都视为粗制滥造。
2. **语义色纪律**：验证绿 `#18A66A` 只表达「已验证」，资金金 `#C9A227` 只表达「真钱」。两者永不用于装饰。筹码配色里刻意不用绿，避免语义污染。
3. **玻璃拟态有节制**：`glass` / `glass-strong` 只用于浮层（顶栏、抽屉、弹窗、徽章），牌桌本体是皮革+毛毡的物理质感，两类材质不混用。
4. **微动效，不炫技**：发牌 stagger 入场、证明徽章点亮、买入进度步进——动效幅度小、时长短（≤500ms）、有明确的信息含义。不要 3D 翻桌、粒子爆炸。
5. **证明可见但可选**：默认给玩家一个安静的绿色徽章（一切正常时它不吵），想深究的人一层层点进去能看到完整证据链。

---

## 三、平台网站设计（新 scope）

### 3.1 信息架构

```
proofplay（平台站）
├── /                    Landing — 首页
├── /games               游戏大厅 — 游戏目录（德州扑克首发，占位扩展位）
├── /games/poker         德州扑克产品页 → 进入游戏（牌桌 web app）
├── /fairness            公平性 — 可验证公平的交互式解释页 ★核心差异页
├── /protocol            协议 — ProofPlay 去中心化游戏协议技术页
└── /developers          开发者 — SDK / 证明验证工具 / Monad 集成文档入口
```

牌桌 web app（独立路由域，已有原型基础）：

```
play.proofplay / app 子路由
├── /lobby               牌桌大厅 — 选桌（待设计）
└── /table/:id           牌桌 — 已有 3 Flow / 13 屏原型
```

### 3.2 页面逐一说明

#### P1 · Landing `/`

目标：30 秒让评委记住「每一手牌都能验证」。

| 区块 | 内容 | 设计要点 |
|---|---|---|
| Hero | 大标题「Every hand. Provably fair.」+ 副标（ZK 证明 × Monad 高性能链游平台）+ 双 CTA（Play Poker / Verify a Hand） | 玻璃实验室风格 hero：aurora 渐变底 + 玻璃 CTA；右侧或下方嵌一个**真实可点的迷你牌局演示**（静态牌面 + 证明徽章，点开弹验证回执） |
| 证明带 | 横向滚动的一行「证明事件」：Shuffle #1791262433 ✓ · Deal ✓ · Reveal ✓ · Settle ✓ | 用牌桌原型已有的 ProofMiniRail 视觉语言缩小复用；验证绿只出现在 ✓ 上 |
| 三支柱 | 零知识证明 / 去中心化协议 / Monad 低延迟，三张玻璃卡 | 每卡一句话 + 一个小图标，链到对应页面 |
| 游戏目录预览 | 德州扑克卡（可点）+ 「More games coming」占位卡 ×2 | 暗示平台可扩展性（黑客松叙事点） |
| Monad 带 | 一条窄带：Built on Monad · chainId 143 · 亚秒确认 | 深色带 + Monad 品牌紫点缀（仅此处，不污染主色板） |
| Footer | 协议、文档、GitHub、品牌资产 | 常规 |

#### P2 · 游戏大厅 `/games`

- 网格卡片：游戏封面图 + 名称 + 「Provably Fair」徽章 + 在线人数/当前桌数。
- 德州扑克为唯一可用卡；其余位置放 2–3 张「Coming soon」占位卡（象棋？二十一点？只放剪影，不承诺）。
- 占位卡同样带玻璃质感和「Protocol-ready」角标——传达「协议是通用的，扑克只是第一个游戏」。

#### P3 · 公平性 `/fairness` ★

这是评委最可能深看的页，做成**交互式验证演示**而非文字说明：

1. **一手真实牌局的回放条**：从洗牌承诺 → 加密发牌 → 揭面 → 结算，每个节点显示证明哈希与「Verify」按钮。
2. 点 Verify → 现场调用 wasm 验证器（client-wasm 已有浏览器内 σ 验证能力）→ 绿色打勾 + 验证耗时（「verified in your browser, 83ms」）。
3. 「Why it matters」三段：你不需要信任我们 / 你不需要信任其他玩家 / 你甚至不需要信任服务器——数学保证。
4. 技术深潜入口 → `/protocol`。

#### P4 · 协议 `/protocol`

- 三层叙事：**玩家层**（牌怎么被证明没换过）→ **协议层**（shuffle/remask/reveal 的 σ 协议与 DLEQ）→ **证明层**（circle-STARK，19 个方法 AIR，batch 证明）。
- 每层层配一张精致的技术示意图（SVG 手绘风格，不用 stock 3D 图）。
- 底部：开源仓库链接 + 方法 AIR 清单表。

#### P5 · 开发者 `/developers`

- SDK、证明验证工具、Monad 集成（L1Bridge 合约地址、存入 calldata 示例）、本地无链开发模式（TEXAS_PROVER_MODE=dev）四个入口卡。

### 3.3 平台站与牌桌的关系

平台站是「营销 + 信任建立」层，牌桌是「产品」层。两者共享 board C tokens 与全部设计原则，但牌桌内不出现营销语言，平台站不出现游戏操作 UI（除 hero 迷你演示）。

---

## 四、德州扑克游戏设计（在已有原型上收口）

### 4.1 已完成（design/proofplay-table，13 屏可运行原型）

| Flow | 屏幕 | 状态 |
|---|---|---|
| Flow 1 · 对局主循环 | 等待开局 / 发牌 / 行动轮 / 摊牌 / 一手完成 共 5 屏 | ✅ 完成，含精致化一轮 |
| Flow 2 · 入座买入（Monad L1Bridge） | 选座 / 买入单（差额逻辑+余额不足态）/ 钱包确认（4 步进度，拒绝与失败分态）/ 入座成功 共 4 屏 | ✅ 完成 |
| Flow 3 · 证明核验面板 | 折叠徽章 / 时间线抽屉（7 类证明事件）/ 事件详情（可复制哈希）/ 全绿印章 共 4 屏 | ✅ 完成 |
| App Shell | 原型导航（3 组 13 路由切换器） | ✅ 完成 |

工艺资产（可复用组件）：真 pip 排布 PokerCard（A–10 Deutsches 阵 + JQK 框式牌面 + 角标 ×2 + 发牌 stagger）、面值配色筹码 ChipStack（100 slate / 500 ice-blue / 1000 champagne gold，同心渐变边）、皮革包边椭圆桌台 TableOval、证明迷你轨 ProofMiniRail。

### 4.2 待补齐（黑客松前必做）

| 项 | 内容 | 优先级 |
|---|---|---|
| **牌桌大厅 /lobby** | 桌列表：盲注级别、人数 6-max、买入范围、每桌一个迷你证明状态灯（本桌已验证手数 n/m） | P0 — 目前用户直接落在牌桌上，缺入口层 |
| **手牌回执页** | 一手结束后可分享的「Hand Receipt」：完整牌局记录 + 全部证明哈希 + 浏览器内一键重验。这是社交媒体传播物料 | P0 — 黑客松演示的「哇，这真的能验证」时刻 |
| **动效规范** | 把已有的发牌 stagger、徽章点亮、买入步进整理成 duration/easing 表（quick 150ms / standard 300ms / slow 500ms，缓动曲线统一），防止后续开发各写各的 | P1 |
| **响应式降级** | 牌桌在 1280px 以下的降级方案（目前原型按桌面设计） | P1 |
| **迁移路径** | 原型组件 → 真实 client/（styled-components 技术栈不同）：tokens 先迁（CSS 变量层），组件按 PokerCard → ChipStack → TableOval 顺序逐个替换，最后接真实 socket 数据 | P0 — 决定原型是不是一次性 |

### 4.3 牌桌内的差异化设计决策（已定型，供参考）

- **买入即叙事**：Flow 2 把「L1Bridge 存款 → 事件验证 → 铸 note → 入座」做成用户可见的 4 步进度，链上确认等待从「焦虑空白」变成「平台在为你验证」的信任建立时刻。
- **证明默认安静**：正常时 ProofMiniRail 只是一个安静的绿色计数徽章；pending 时显示进度；失败时才变红并给出举报入口。
- **钱包拒绝 ≠ 交易失败**：Flow 2 Screen 3 把「你在钱包里取消了」和「链上失败」分成两种状态和两套文案——这是链游最常见的用户困惑点。

---

## 五、视觉语言（board C · 玻璃实验室）

| 令牌 | 值 | 用途纪律 |
|---|---|---|
| primary | `#3B82F6`（冰蓝） | 主操作、链接、选中态 |
| neutrals | slate 系 | 文字 / 背景 / 边框 |
| accent.verification | `#18A66A` / `#0E7A4E` | **仅**「已验证」语义 |
| funds gold | `#C9A227` | **仅**真实资金（MON 余额、存款、1000 面值筹码） |
| 字体 | Sora Variable（标题）/ Inter（正文） | — |
| 质感 | `glass` / `glass-strong` 浮层 + `table-felt` / 皮革 桌台 + `card-back-lattice` 牌背 + `bg-aurora` 营销区背景 | 两类材质不混用 |
| 圆角 | `--radius: 0.75rem` | — |

tokens 单一事实源：`spark-output/context/board.json`，已同步进 `design/proofplay-table/src/index.css`（shadcn :root 覆盖 + @utility）。

---

## 六、黑客松交付路线

| 阶段 | 交付物 | 状态 |
|---|---|---|
| ① 牌桌原型 | 3 Flow 13 屏 + 工艺组件 | ✅ 已完成 |
| ② 平台站设计 | 本文档 IA + P1–P5 页面设计（建议用 flow-web 技能逐页生成，Landing 和 Fairness 优先） | ✅ 已实现（见下） |
| ③ 平台站实现 | `design/proofplay-site`（Vite + 共享 tokens）：Landing（hero 素材 + 迷你牌局演示 + 证明带 + 三支柱 + 游戏目录 + Monad 带）与 Fairness（5 节点交互式验证时间线 + 全绿印章 + Why it matters）两页已上线，build 通过 | ✅ 已完成 |
| ④ 牌桌收口 | 大厅（Flow 4 · Tables 桌列表 + 空态建桌）与手牌回执（Flow 5 · Hand Receipt + 浏览器内一键重验 + 印章）已实现并接入原型导航；动效规范与响应式降级仍待做 | 🔶 部分完成 |
| ⑤ 真实迁移 | 组件迁入 client/ 接真实数据，替换现有账本风 UI | 待启动 |
| ⑥ 演示叙事 | 演示脚本：开一手牌 → 亮证明 → Fairness 页现场重验 → Monad 买入秒坐 | 黑客松前 |

**素材资产**（`design/assets/`，AI 生成 + 水印裁切）：hero-cards-glass（Landing hero）、cover-texas-holdem（游戏封面/大厅桌卡）、cover-coming-soon-chess / cover-coming-soon-mystery（占位封面）、fairness-zk-proof（Fairness 主视觉）。源文件在 `vibe_images/`。

**剩余待办**：Protocol / Developers 两页（平台站置灰入口）；动效规范文档；牌桌 1280px 以下响应式降级；Flow 1–3 旧屏中文文案统一为英文。
