# ProofPlay · Vivid Proof — Material Expressive 设计方案

> v0.1 · 2026-11-17 · 范围：平台官网（Landing / Fairness / 风格规范板 / 移动端）
> 方向：**Material Design 3 Expressive × 可验证扑克** —— 大胆色彩、巨型标题、pill 组件、签名式不对称圆角。
> 与旧方案（`design/proofplay-site` 的 board C「玻璃实验室」）完全独立，可对比评审。

## 成图（shots/，全部 2x 高清）

| 文件 | 内容 | 尺寸（CSS px） |
|---|---|---|
| `styleboard.png` | 风格规范板：色板 / 字体阶梯 / 圆角与阴影 / 按钮·chips·标签 / 卡片 / 游戏组件 / 动效纪律 | 1440 × 3331 |
| `landing-full.png` | Landing 全长设计稿 | 1440 × 4380 |
| `landing-hero.png` | Landing 首屏特写 | 1440 × 1010 |
| `fairness.png` | Fairness 页核心段（5 节点回执 + 浏览器内验证终端 + 信任层级） | 1440 × 2906 |
| `mobile.png` | Landing 移动端（390 视口）全长 | 390 × 7893 |
| `table-screen-a.png` | **牌桌首屏特写**（9-max 桌面 · 行动轮 · river 决策 · **Mint 默认主题**） | 1440 × 960 |
| `table-themes.png` | **备选主题两屏**：Violet（品牌）/ Sand（暖调）同手牌对照 | 1440 × 1920 |
| `table-mobile.png` | **牌桌移动端两屏**（竖屏 390×844 + 横屏 844×390） | 1440 × 1660 |
| `table.png` | **牌桌设计稿全长**：Screen A **Mint 默认** / A-2 Violet / A-3 Sand 三主题行动轮 / Screen B 摊牌全绿 / Screen C 手机竖屏 / Screen D 手机横屏 / Themes 说明 / Motion 动效分镜板（ANIM-1~6）/ 工艺特写 + MBTI 头像规范板 | 1440 × 8899 |
| `games.png` | **Games 大厅页**：featured 德州扑克卡（实时统计）+ coming soon 占位 + live tables（每桌证明计数） | 1440 × 2554 |
| `protocol.png` | **Protocol 协议页**：三层叙事（玩家回执 / mental poker 三步 / 批量证明管线）+ 19 方法 AIR 家族表 + Monad 合约带 | 1440 × 4163 |

## 页面清单（与 IA 对应）

| IA 路由 | 源文件 | 成图 |
|---|---|---|
| `/` Landing | `landing.html` | `landing-full.png` · `landing-hero.png` · `mobile.png` |
| `/games` 大厅 | `games.html` | `games.png` |
| `/fairness` 公平性 | `fairness.html` | `fairness.png` |
| `/protocol` 协议 | `protocol.html` | `protocol.png` |
| 牌桌 app | `table.html` | `table.png` · `table-screen-a.png` · `table-mobile.png` |
| 设计系统 | `styleboard.html` | `styleboard.png` |

## 默认头像 · MBTI 16（avatars/ 目录，16 个独立 SVG）

- **四家族四色系**：NT 分析家·紫 `#5B48F5` / NF 外交家·柠檬 `#7FA31E` / SJ 守护者·橘 `#E4501F` / SP 探险家·玫红 `#F0609D`
- 每型独立：发型（12 种）· 眼神（8 种，含眼镜/墨镜/闭合/眨眼）· 眉形（5 种）· 嘴形（6 种）· 配饰（领带/耳机/星夹/花夹/腮红/耳环/星尘/颜料痕）
- 头像为**装饰性身份色**，不与语义色（验证绿/资金金）混用；SVG 带 aria-label；任意尺寸清晰（24px 座位牌 ~ 108px 规范板）
- 分配规则：未注册用户按昵称哈希取型；空位占位沿用青色下箭头（对齐 mtt 真桌机制），不占 MBTI 色
- 生成管线：`mbti.js`（浏览器端 parametric 渲染 + Node 导出）→ `node tools/gen-avatars.js` 重新生成

## 牌桌设计（table.html）—— 9-max · Vivid Proof 明快游戏之夜风

> 设计语言与全站一致（Material 3 Expressive × 明亮色块），刻意**不做**赌场老钱风（黑底/皮革/鎏金/暗光均弃用）。

- **几何**：标准 **赛道形（stadium）**——两个半圆端 + 上下直边（整体 `border-radius: 999px` 钳制生成），外廓 **1240 × 700**；**lime 轨 → 白环 → violet 毡**同心三层（#BFEF45 + ink 缝线 / 白 / #5B48F5→#33249F）；九席按百分比锚定桌沿（顶 3 / 两侧各 2 / 底 3 含 BTN），座位牌跨轨骑线，两侧席位外移至弧段圆心带上
- **明快元素**：纸白底 + violet/lime/tangerine 柔光斑 + 淡紫网格；座位牌/彩池/下注额/行动条全部**白卡 + ink 字**；状态徽章语义色——CALL=验证绿 / BET·RAISE=tangerine / THINKING=violet / FOLD=灰
- **筹码**：ink(100) / tangerine(500) / gold(1000，真金语义) 三色侧视 3D 堆；金色仅出现在真金语义
- **牌背**：白边 lattice，violet / tangerine 两副牌桌主题
- **三套视口**：桌面 1440（全信息）/ 手机竖屏 390×844（等比舞台 + 底部 sheet + 底牌独立层）/ 手机横屏 844×390（**700×330 大舞台（2.1:1）+ 悬浮紧凑行动条**：底牌 + 三操作 + 滑杆单行，高 ≤82px，底席收进毡面）；同一布局函数 + `min(w/1240, h/700)` 等比系数，触点同函数反算

牌面工艺：纸感渐变 + 155° 左上光源统一 + 标准 5-band pip 阵 + 框式 JQK；SVG feTurbulence 噪点给毡面纹理。

### 三主题（table.html `data-theme`）

同一套组件 / 布局函数，仅切换 4 个色槽（rail / ring / felt / ambient）：

| 主题 | 轨 rail | 毡 felt | 定位 |
|---|---|---|---|
| **Mint**（产品默认 ✅） | #EAF6D2 → #A9D56E | #EFF8DF → #BEDF8C | 牌桌全部屏（A/B/C/D）与 landing/games 迷你桌 |
| **Sand**（备选 · 暖调） | #FFEFDD → #FFB46F | #FFF6EA → #FFD0A2 | 休闲桌 / 白天场景 |
| **Violet**（品牌变体） | #DCF36F → #93C427 | #7C6CFF → #33249F | 营销主场、演示（保留在主题对照中） |

> 2026-11-17 用户确认：**Mint 为产品默认主题**；Violet 降为品牌变体（landing hero 迷你桌同款 Mint，品牌紫色由 page 背景承担）。

纪律：淡色主题下公共牌 / 底牌加 1px `--card-edge` 描边 + 更实投影，保证白牌在浅毡上的边界；三个主题共用同一套筹码与语义徽章，不改任何功能色。

### 动效规格（源自 `~/projects/mtt_mobile/docs/animation-spec-table.md` 真测数据，转译为 Vivid Proof 语言）

| 编号 | 动效 | 规格 |
|---|---|---|
| ANIM-1 | 行动倒计时环 | 15s 线性；**锚点 12 点固定，前端顺时针消耗**；弧长=剩余占比；三段 tint violet→tangerine→red；归零**补满一圈→隐藏→1s 宽限**后自动动作；重绘 ≤30fps、秒数逐秒；实现用**环贴图扇形填充**（对齐 mtt `Countdown.ts` 机制，非描边弧） |
| ANIM-2 | 发牌 burst | 每张 400ms cubic-bezier(.2,.7,.3,1) · 同桌 stagger 60ms · 落位 shadow 24→10px · 行动条 +120ms 滑入 |
| ANIM-3 | 筹码入池 | 350ms ease-out 抛物线 + 缩放 1→0.86 · 落池彩池数额 +120ms 滚动 |
| ANIM-4 | 赢池结算 | 滑向赢家 400ms · 印章 240ms scale 1.15→1 · 赢家 lime 呼吸 2 次 · 数额滚动 500ms |
| ANIM-5 | 入座 | 0.2s 半透明入场 → ≈2.2s 实体化+筹码 count-up · 同窗全桌买入入口退场 |
| ANIM-6 | 微动效 | 150/240/360ms 三档 · ease-out 族 · prefers-reduced-motion 停用装饰动效 |

> mtt 侧「不得臆造」红线已遵守：座位重排位移动画依赖槽位分配，未按“居中→左移”臆造；倒计时保留线性语义（不复刻 web 90° 偏移）。

### 适配口径（源自 mtt_mobile 适配审计的三分类模型）

- **等比 STAGE**：毛毡/座位/筹码/公共牌整体 `min(w/1180, h/660)` 等比缩放，触点同函数反算
- **钉死 PINNED / 拉伸 FLEX**：顶栏 56px 钉死内容 flex；行动条底部安全区 + 触达 ≥44px
- **字号 CLAMP**：保真优先不随系统字阶放大，全部 maxLines 兜底
- **断点**：≥1200 桌面全席位 · 768–1199 平板等比 · <768 手机竖屏（行动条转底部 sheet）

## 设计语言速览

- **色板**：ink `#14122B` · violet `#5B48F5`（主色，呼应 Monad）· lime `#BFEF45`（大色块）· tangerine `#FF6B3D`（点睛）· paper `#F6F6FA`
- **语义纪律**：验证绿 `#12B76A` 只表达「已验证 ✓」；资金金 `#C9A227` 只表达真实资金（MON / 买入 / 1000 筹码）。装饰只许 violet / lime / tangerine。
- **字体**：Outfit 700/800（展示，Google Sans 开源替身）· Inter（正文）· Roboto Mono（数据/哈希/eyebrow）
- **形状**：卡片签名不对称圆角 `28/28/28/10`，面板 `36/36/36/14`，按钮与 chips 全 pill
- **签名元素**：**Proof Chip Rail** —— 证明回执做成 Material filter-chips（事件 + 哈希 + 绿勾），Landing 上以跑马灯呈现；单卡为 `.pchip`
- **动效**：chip 点亮 240ms ease-out · 卡片 hover 150ms · 区块入场 360ms · 跑马灯 40s linear（prefers-reduced-motion 停用）
- **不做**：玻璃拟态、渐变光斑、3D、霓虹描边

## 审查修复记录（2026-11-17）

按内部设计审查结论完成 P0 全部 + P1 关键项：

| 项 | 修复 |
|---|---|
| **绿=已验证 被动作徽章占用** | CALL/CHECK 徽章改白底 ink 字（table.html `.act--call`）；赢池金额 `.won` / `.won2` 去绿改 ink |
| **金色挪用（pot 用 gold）** | site.css `.pot`、games `.potnum`、styleboard 彩池全部改**白 pill + ink 字**；金只留 MON/买入/1000 筹码 |
| **跨页牌桌双轨** | site.css `.felt` 升级为「violet 毡 + lime 轨 + 白环 + 赛道形」迷你版；landing hero / games 迷你桌与牌桌同源 |
| **fairness 牌面硬错误** | 牌面改 `7♦8♣9♣10♥J♠`（jack-high straight 成立） |
| **token 化不彻底** | tokens.css 新增：ink alpha ladder（a05–a96）、rail/felt 渐变、chip 三色、`--r-accent:8px`、motion tokens、阴影组；全页 rgba(20,18,43,x) 字面量清零（7 文件 0 残留） |
| **动效 token 缺失** | 新增 `motion.css`：`--dur-*` / `--ease-*` + ANIM 关键帧（deal / chip / seal / plate / breath / marquee）+ `.stagger` + reduced-motion |
| **styleboard 失真** | 重出 `styleboard v2`：色板含筹码/毡色/alpha 阶梯、6 档字阶、圆角 8px 规则、白 pill 牌桌组件、motion token 表、规范红线卡 |
| **圆角 accent 失控** | 全站小角统一 8px（28/10、18/6、16/5、26/10 等全部归一） |
| **字阶失控** | 新增 `.t-h1` 类，替换 3 页 inline clamp；规范禁止 inline font-size |
| **筹码色双轨** | site.css `.dchip--100` violet → ink，与牌桌统一 |
| **头像遮罩不一致** | plate 内头像 50% 圆 → **27% 方角遮罩**，与 SVG 原图一致 |
| **可访问性** | 全站 `:focus-visible` 2.5px violet outline；`--ink-faint` 加深至 `#6E6B85`（4.6:1）；FOLD 文字 a55→a65 |
| **重复 CSS** | table.html `.mstage-l .bet` 重复段去重；landing 旧 games-grid/game-main 重复块清理 |
| **组件双轨** | stack3 / plate / act / timer / cback / pot-plaque / plaque / mini-cards 抽取到 **site.css 共享层**，styleboard 与页面同源 |
| **规格示教注记** | protocol σ 公式标 `illustrative` |

**未包含（P2 建议后续）**：fairness/games/protocol 的 390 移动稿、组件尺寸 API（pcard xs/sm/md/lg）、动效板里运行时约束与视觉规格分栏。

## 源文件

- `tokens.css` — 单一事实源（色彩/字体/圆角/阴影 token）
- `site.css` — 共享组件（导航、按钮、chips、印章、卡片、牌、筹码、桌台、CTA 带、footer）
- `pips.js` — 真实扑克 pip 排布渲染器（标准 5-band 阵，A–10 + JQK 框式牌面）
- `landing.html` / `fairness.html` / `styleboard.html` — 三个页面
- `landing-mobile.html` — 由 `landing.html` 自动生成（注入 `html{zoom:1.282051}`，用于绕过 Chrome 最小窗宽 500px 的限制拍真 390 布局）
- `fonts/` — 本地化 woff2（latin 子集）

## 重新出图

```bash
cd design/proposals/material-expressive
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
# 桌面（注意：macOS 上 Chrome headless 最小窗宽 500，桌面 1440 不受影响）
"$CHROME" --headless --disable-gpu --no-first-run --mute-audio --hide-scrollbars \
  --force-prefers-reduced-motion --user-data-dir=/tmp/pp-chrome \
  --screenshot=shots/landing-raw.png --window-size=1440,8200 \
  --force-device-scale-factor=2 "file://$PWD/landing.html"
python3 tools/trim.py shots/landing-raw.png shots/landing-full.png   # 自动裁掉底部留白
# 移动端需先重新生成 landing-mobile.html（zoom 500/390），再以 --window-size=500,H 拍摄并按 390/500 缩放
```

`tools/trim.py`：PIL 精确裁底（默认白底，第三个参数可传 `246,246,250` 匹配 paper-dim 页面）。
