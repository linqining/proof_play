import { createGlobalStyle } from 'styled-components';

/**
 * 设计令牌照抄层（tokens layer）—— 单一事实源
 * spark-output/context/board.json（方案 C「玻璃实验室」）
 * + design/proofplay-table/src/index.css（:root 变量 / glass / table-felt / chip）。
 *
 * 为什么用 CSS 自定义属性而不是只写进 styled-components theme：
 * 迁移按阶段推进，牌桌壳先落（stage 1），其余界面后续阶段再消费同一批令牌。
 * 令牌挂在 :root 上，任何一层（全局类、styled-component、内联 style、将来可能的
 * 第三方组件）都能直接 var(--pp-*) 读取，不需要等 theme 槽位改名。
 *
 * 语义纪律（项目硬约束，勿在别处复用）：
 *   --pp-verification 绿 = 只表「已验证 / 证明通过」
 *   --pp-funds-gold   金 = 只表真钱 / 筹码面额
 *   --pp-monad        紫 = 只在 Monad 专属条带，不上桌
 */
const GlobalStyles = createGlobalStyle`
  :root {
    /* ── 主色 / 中性（ice blue + slate） ── */
    --pp-primary: #3B82F6;
    --pp-primary-300: #93C5FD;
    --pp-primary-700: #1D4ED8;
    --pp-primary-100: #DBEAFE;
    --pp-primary-900: #1E3A8A;
    --pp-neutral-50: #F8FAFC;
    --pp-neutral-100: #F1F5F9;
    --pp-neutral-300: #CBD5E1;
    --pp-neutral-500: #64748B;
    --pp-neutral-700: #475569;
    --pp-neutral-900: #0F172A;
    --pp-surface: #FFFFFF;
    --pp-border: #E2E8F0;
    --pp-border-strong: #CBD5E1;
    --pp-ink: #0F172A;
    --pp-ink-soft: #475569;
    --pp-ink-muted: #64748B;
    --pp-ink-faint: #94A3B8;

    /* ── 语义色（唯一点亮时刻，不作装饰） ── */
    --pp-verification: #18A66A;
    --pp-verification-strong: #0E7A4E;
    --pp-verification-wash: rgba(24, 166, 106, 0.08);
    --pp-funds-gold: #C9A227;
    --pp-funds-gold-strong: #8A6D12;
    --pp-monad: #836EF9;
    --pp-danger: #DC2626;
    --pp-danger-wash: rgba(220, 38, 38, 0.07);
    --pp-urgent: #B45309;

    /* ── 筹码面额色环（100 slate / 500 blue / 1000 gold） ── */
    --pp-chip-100: #475569;
    --pp-chip-500: #3B82F6;
    --pp-chip-1000: #C9A227;

    /* ── 玻璃面（工具类与 styled-component 共用同一组值） ── */
    --pp-glass: rgba(255, 255, 255, 0.72);
    --pp-glass-strong: rgba(255, 255, 255, 0.88);
    --pp-glass-border: rgba(255, 255, 255, 0.65);

    /* ── 浮层遮罩（scrim）：设计侧 dialog/sheet 用的是 bg-black/10 + blur(4px) ──
       遮罩只负责"把浮层从页面里提出来"，不负责压暗整屏。以前这里写 0.45 的深纱，
       于是 88% 的白玻璃面叠上去合成出 #F2F3F4 —— 用户报的"弹窗/侧边栏是灰底"
       根因在遮罩，不在玻璃面本身（--pp-glass-strong 与设计 token 逐字相同）。
       算法：页面 #F8FAFC → 深纱后 ≈(143,148,157) → 88% 白后 ≈(242,243,244) 灰；
       换成 0.10 淡纱后页面 ≈(248,251,255) → 88% 白后 ≈(254,254,255) 偏冷白。 */
    --pp-scrim: rgba(15, 23, 42, 0.10);
    --pp-scrim-blur: 4px;
    /* 深色舞台上的浮层专用（牌桌里的结算回执）：牌桌本体是暗色皮革+毛毡，
       0.10 的淡纱不足以把白单据从台面里推出来，所以这一处保留深纱——
       它是**有例外的**例外，写成 token 而不是散落的魔数，便于以后核对。 */
    --pp-scrim-strong: rgba(15, 23, 42, 0.45);
    /* 白面板叠在白页面上时，白色亮边会直接消失、浮层糊成一片；边界必须由冷灰
       hairline + 阴影给（设计侧 dialog 的 ring-foreground/10、sheet 的 border
       同一口径）。--pp-glass-border 保留给页面上的玻璃卡（叠在冰蓝画布上仍成立）。 */
    --pp-glass-edge: rgba(15, 23, 42, 0.10);

    /* ── 字体（Sora 标题 / Inter 正文 / 等宽读数） ── */
    --pp-font-heading: 'Sora', 'Inter', -apple-system, 'PingFang SC', sans-serif;
    --pp-font-body: 'Inter', -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif;
    --pp-font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace;

    /* ── 间距 / 圆角 / 阴影（board.json spacing + radius） ── */
    --pp-space-xs: 4px;
    --pp-space-sm: 8px;
    --pp-space-md: 16px;
    --pp-space-lg: 24px;
    --pp-space-xl: 32px;
    --pp-radius-sm: 4px;
    --pp-radius-md: 8px;
    --pp-radius-lg: 16px;
    --pp-radius-xl: 24px;
    --pp-radius-full: 9999px;
    --pp-shadow-glass: 0 1px 2px rgba(15, 23, 42, 0.04), 0 8px 24px rgba(15, 23, 42, 0.06);
    --pp-shadow-glass-strong: 0 2px 6px rgba(15, 23, 42, 0.05), 0 16px 40px rgba(15, 23, 42, 0.08);
    --pp-shadow-card: 0 1px 2px rgba(15, 23, 42, 0.18), 0 3px 8px rgba(15, 23, 42, 0.1);

    /* ── 时长（微动效一律短；reduced-motion 由下方全局收敛） ── */
    --pp-dur-fast: 140ms;
    --pp-dur-base: 240ms;
    --pp-dur-slow: 420ms;
    --pp-ease: cubic-bezier(0.22, 1, 0.36, 1);

    box-sizing: border-box;
    font-size: ${(props) => props.theme.fonts.fontSizeRoot};
  }

  /* ── 玻璃拟态工具类（移植 index.css 的 @utility glass / glass-strong） ── */
  .pp-glass {
    background: var(--pp-glass);
    backdrop-filter: blur(16px) saturate(1.15);
    -webkit-backdrop-filter: blur(16px) saturate(1.15);
    border: 1px solid var(--pp-glass-border);
    box-shadow: var(--pp-shadow-glass);
  }
  .pp-glass-strong {
    background: var(--pp-glass-strong);
    backdrop-filter: blur(24px) saturate(1.2);
    -webkit-backdrop-filter: blur(24px) saturate(1.2);
    border: 1px solid rgba(255, 255, 255, 0.75);
    box-shadow: var(--pp-shadow-glass-strong);
  }
  /* 页面氛围：冰蓝 aurora mesh（替代账簿米色纸面，仅牌桌舞台使用） */
  .pp-bg-aurora {
    background:
      radial-gradient(900px 480px at 12% -8%, rgba(59, 130, 246, 0.14), transparent 60%),
      radial-gradient(760px 420px at 88% 4%, rgba(147, 197, 253, 0.16), transparent 62%),
      radial-gradient(680px 520px at 78% 96%, rgba(203, 213, 225, 0.22), transparent 60%),
      var(--pp-neutral-50);
  }
  /* 台面：冰蓝绒面 + 中央顶光 */
  .pp-table-felt {
    background:
      radial-gradient(58% 72% at 50% 30%, rgba(255, 255, 255, 0.55), transparent 70%),
      radial-gradient(80% 100% at 50% 110%, rgba(59, 130, 246, 0.12), transparent 60%),
      linear-gradient(160deg, #EFF6FF 0%, #DBEAFE 48%, #C7D9F7 100%);
  }
  /* 加密牌背：交叉细网 + 冰蓝底 */
  .pp-card-back-lattice {
    background:
      repeating-linear-gradient(45deg, rgba(59, 130, 246, 0.5) 0 5px, transparent 5px 10px),
      repeating-linear-gradient(-45deg, rgba(59, 130, 246, 0.5) 0 5px, transparent 5px 10px),
      linear-gradient(160deg, #DBEAFE, #BFDBFE);
    border: 3px solid #FFFFFF;
    box-shadow: inset 0 0 0 1px rgba(59, 130, 246, 0.35), 0 1px 3px rgba(15, 23, 42, 0.15);
  }
  .pp-font-heading {
    font-family: var(--pp-font-heading);
  }
  .pp-num {
    font-family: var(--pp-font-heading);
    font-variant-numeric: tabular-nums;
  }

  /* 牌桌冷色画布（2026-10-09）：/play 此前一直坐在旧纸质画布上（实测 body
     background = rgb(255,253,247) 米白、页面上没有任何 aurora 层），而大厅与
     首页已经自己画了冷色玻璃底——于是全站最该像产品的那块屏，反而是唯一还带
     纸味的地方。由 Play.tsx 挂载时给 body 打 data-pp-canvas="cold"、卸载时摘掉，
     不全局改 body：规则页等仍按纸色对比度配色的页面还在，强推冷底会把它们
     的文字对比一起弄坏。 */
  body[data-pp-canvas="cold"] {
    background:
      radial-gradient(1200px 620px at 18% -10%, rgba(59, 130, 246, 0.16), transparent 60%),
      radial-gradient(900px 520px at 88% 8%, rgba(131, 110, 249, 0.1), transparent 62%),
      linear-gradient(180deg, #F7FAFF 0%, #EEF4FC 55%, #E7EFFA 100%);
    background-attachment: fixed;
  }

  /* Cartridge Controller 的挂载层 #controller 是一个铺满视口的 div
     （pointer-events:auto），内部只有一个 0x0 的隐藏 keychain iframe——
     不可见却吞掉全页点击（登出/入座等按钮全部点不动）。让容器不再拦截；
     iframe 自身恢复 auto：空闲时 0x0 无面积不影响页面，弹窗打开时自身
     尺寸展开且可正常接收点击。 */
  #controller {
    pointer-events: none;
  }
  #controller iframe {
    pointer-events: auto;
  }

  *,
  *::before,
  *::after {
    margin: 0;
    padding: 0;
    scrollbar-width: thin;
    scrollbar-color: ${(props) => props.theme.colors.secondaryCta} ${(props) =>
  props.theme.colors.lightBg};
    box-sizing: inherit;
  }

  /* Use :focus-visible (keyboard-only) so touch users don't get rings.
     iOS / Android still get visual focus via :focus-visible when an
     external keyboard / assistive switch is connected. */
  *:focus-visible {
    outline: 2px solid ${(props) => props.theme.colors.primaryCta};
    outline-offset: 2px;
  }

  *::-webkit-scrollbar {
    width: 0.75rem;
    transition: background-color ${(props) => props.theme.timing.base} ${(props) =>
  props.theme.easing.easeStandard};
  }

  *::-webkit-scrollbar-track {
    background: ${(props) => props.theme.colors.lightBg};
  }

  *::-webkit-scrollbar-thumb {
    background-color: ${(props) => props.theme.colors.secondaryCta};
    border-radius: ${(props) => props.theme.radius.pill};
  }

  *::-webkit-scrollbar-thumb:hover {
    background-color: ${(props) => props.theme.colors.primaryCta};
  }

  ::-moz-selection {
    background: ${(props) => props.theme.colors.primaryCta};
    color: #ffffff;
  }

  ::selection {
    background: ${(props) => props.theme.colors.primaryCta};
    color: #ffffff;
  }

  html {
    /* Prevent rubber-band scroll chaining and accidental pull-to-refresh */
    overscroll-behavior-y: contain;
    /* Better touch behavior on iOS */
    -webkit-text-size-adjust: 100%;
    /* 平滑滚动（锚点跳转/程序滚动）。曾经的文档级 scroll-snap 已移除：
       hero 是 100dvh 首屏，上方还有条件渲染的资金横幅，snap 锚点几何
       随视口/内容变化经常不可达——Chrome 的重吸附会劫持程序滚动并在
       窗口 resize 后落在几十 px 的杂散偏移上（导航栏被顶出、内容错位，
       2026-09-06 两次线上排版事故同源）。各 section 保留
       scroll-margin-top 仅供锚点定位使用。 */
    scroll-behavior: smooth;
    /* 吸顶导航栏（theme.other.navHeight）悬于页面最上层——锚点定位
       与滚动统一预留导航高度 + 一档呼吸位。 */
    scroll-padding-top: calc(${(props) => props.theme.other.navHeight} + 0.5rem);
  }

  body {
    background-color: ${(props) => props.theme.colors.lightestBg};
    color: ${(props) => props.theme.colors.fontColorDark};
    font-family: ${(props) => props.theme.fonts.fontFamilySansSerif};
    line-height: ${(props) => props.theme.fonts.fontLineHeight};
    font-weight: 400;
    /* Prevent horizontal scroll bleed when fixed positioned UI overflows */
    overflow-x: hidden;
    /* Better touch behavior — disable double-tap zoom and other gestures */
    touch-action: manipulation;
    /* Safe area support (iPhone notch) */
    padding-top: ${(props) => props.theme.other.safeAreaTop};
    padding-bottom: ${(props) => props.theme.other.safeAreaBottom};
    padding-left: ${(props) => props.theme.other.safeAreaLeft};
    padding-right: ${(props) => props.theme.other.safeAreaRight};
  }

  /* 前庭障碍用户（WCAG 2.3.3）：系统声明减弱动态效果时，把装饰性
     动画/过渡收敛为瞬时完成。framer-motion 部分由 Providers 里的
     <MotionConfig reducedMotion="user"> 负责豁免 transform 动画。 */
  @media (prefers-reduced-motion: reduce) {
    *,
    *::before,
    *::after {
      animation-duration: 0.01ms !important;
      animation-iteration-count: 1 !important;
      transition-duration: 0.01ms !important;
      scroll-behavior: auto !important;
    }
  }

  hr {
    background-color: ${(props) => props.theme.colors.darkBg};
    height: 1px;
  }

  a {
    text-decoration: none;
    color: ${(props) => props.theme.colors.primaryCta};
    font-weight: bold;

    &:visited {
      color: ${(props) => props.theme.colors.primaryCta};
    }

    &:hover {
      color: ${(props) => props.theme.colors.primaryCtaDarker};
    }

    &:active {
      color: ${(props) => props.theme.colors.primaryCtaDarker};
    }
  }

  h1,
  h2,
  h3,
  h4,
  h5,
  h5 {
    font-family: ${(props) => props.theme.fonts.fontFamilySerif};
    font-weight: 400;
    margin-bottom: 1.5rem;
  }

  h1,
  .h1 {
    font-size: ${(props) => props.theme.fonts.fontSizeH1};
  }

  h2,
  .h2 {
    font-size: ${(props) => props.theme.fonts.fontSizeH2};
  }

  h3,
  .h3 {
    font-size: ${(props) => props.theme.fonts.fontSizeH3};
  }

  h4,
  .h4 {
    font-size: ${(props) => props.theme.fonts.fontSizeH4};
  }

  h5,
  .h5 {
    font-size: ${(props) => props.theme.fonts.fontSizeH5};
  }

  h6,
  .h6 {
    font-size: ${(props) => props.theme.fonts.fontSizeH6};
  }

  p {
    font-family: ${(props) => props.theme.fonts.fontFamilySansSerif};
    font-size: ${(props) => props.theme.fonts.fontSizeParagraph};
    font-weight: 400;
    line-height: ${(props) => props.theme.fonts.fontLineHeight};
    margin-bottom: 1rem;
  }

  input,
  textarea,
  button,
  div,
  select,
  a {
    -webkit-tap-highlight-color: rgba(0,0,0,0);
  }

  img {
    max-width: 100%;
  }

  @media screen and (max-width: 1023px) {
    :root {
      font-size: ${(props) => props.theme.fonts.fontSizeRootMobile};
    }
  }
`;

export default GlobalStyles;
