import 'styled-components';

export interface ThemeColors {
  // === Primary Brand Colors ===
  primaryCta: string;
  primaryCtaDarker: string;
  secondaryCta: string;
  secondaryCtaDarker: string;
  secondaryCtaDarkest: string;

  // === Brand Purple (formerly hardcoded #764ba2) ===
  brandPurple: string;
  brandPurpleHover: string;
  brandPurpleLight: string;
  brandPurpleRgb: string; // '118, 75, 162' (for rgba())
  brandPurpleAlpha04: string; // rgba(118,75,162,0.04)
  brandPurpleAlpha10: string; // rgba(118,75,162,0.10)
  brandPurpleAlpha15: string; // rgba(118,75,162,0.15)
  brandGradient: string;
  brandGradientHover: string;

  // === Brand Indigo (secondary CTA #667eea) ===
  brandIndigo: string;     // #667eea
  brandIndigoRgb: string;  // '102, 126, 234' (for rgba())
  brandIndigoAlpha06: string; // rgba(102,126,234,0.06)
  brandIndigoAlpha10: string; // rgba(102,126,234,0.10)
  brandIndigoAlpha12: string; // rgba(102,126,234,0.12)
  brandIndigoAlpha15: string; // rgba(102,126,234,0.15)
  brandIndigoAlpha20: string; // rgba(102,126,234,0.20)
  brandIndigoAlpha25: string; // rgba(102,126,234,0.25)
  brandIndigoAlpha35: string; // rgba(102,126,234,0.35)

  // === Brand Blue ===
  brandBlue: string;
  brandBlueAlpha08: string;
  brandBlueAlpha20: string;

  // === Backgrounds ===
  darkBg: string;
  lightBg: string;
  lightestBg: string;

  // === Font Colors ===
  fontColorLight: string;
  fontColorDark: string;
  fontColorDarkLighter: string;
  mutedText: string;       // #475569
  softText: string;        // #64748b
  softerText: string;      // #94a3b8

  // === Surfaces (glass / muted) ===
  surfaceGlass: string;    // rgba(255,255,255,0.95)
  surfaceMuted: string;    // rgba(241,245,249,0.8)
  surfaceSubtle: string;   // rgba(241,245,249,0.9)
  surfaceMutedPlain: string; // #f1f5f9
  surfaceMutedPlainRgb: string; // '241, 245, 249' (for rgba())

  // === Borders ===
  borderSubtle: string;    // rgba(226,232,240,0.9)
  borderSubtleRgb: string; // '226, 232, 240'
  borderMuted: string;     // rgba(203,213,225,0.8)
  borderMutedRgb: string;  // '203, 213, 225'

  // === Status Colors ===
  success: string;         // #10b981
  successStrong: string;   // #059669
  successAlpha06: string;  // rgba(16,185,129,0.06)
  successAlpha12: string;  // rgba(16,185,129,0.12)
  successAlpha20: string;  // rgba(16,185,129,0.20)

  // === ProofPlay 语义色（board.json 方案 C；与 Global.ts 的 --pp-* 同源）===
  // 这三个槽位有语义纪律，禁止当装饰色用：
  verification: string;        // #18A66A 只表「已验证 / 证明通过」
  verificationStrong: string;  // #0E7A4E 验证绿的可读加深档（文字用）
  verificationWash: string;    // rgba(24,166,106,.08) 验证绿浅底
  fundsGold: string;           // #C9A227 只表真钱 / 筹码面额
  fundsGoldStrong: string;     // #8A6D12 金字可读档
  monad: string;               // #836EF9 仅 Monad 专属条带
  // 玻璃拟态面（牌桌壳）
  glass: string;               // rgba(255,255,255,0.72)
  glassStrong: string;         // rgba(255,255,255,0.88)
  glassBorder: string;         // rgba(255,255,255,0.65)
  iceBlue: string;             // #3B82F6 = 主色（与 primaryCta 并存槽位，供牌桌直接引用）
  iceBlueWash: string;         // rgba(59,130,246,.10)
  leather: string;             // 台缘皮轨深档
  leatherDark: string;         // 台缘皮轨最深档
  danger: string;          // #ef4444
  dangerStrong: string;    // #dc2626
  dangerLighter: string;   // hsl(0,100%,56%) — legacy
  dangerBase: string;      // hsl(0,100%,46%) — legacy
  dangerAlpha06: string;   // rgba(239,68,68,0.06)
  dangerAlpha95: string;   // rgba(239,68,68,0.95)
  warning: string;         // #f59e0b
  warningDark: string;     // #b45309
  gold: string;            // #ffd700
  goldDarker: string;      // #d4a843
  goldChip: string;        // #f7f2dc (chip background)
  goldChipAlpha80: string; // rgba(247,242,220,0.8) (empty seat)
  info: string;            // #3b82f6
  infoCyan: string;        // #06b6d4

  // === Other legacy ===
  playingCardBg: string;
  playingCardBgLighter: string;
  goldenColorDarker: string;
  goldenColor: string;
  dangerColorLighter: string;
  dangerColor: string;

  // === Pill (chip) colors ===
  pillDark: string;        // #282215
  pillDarkText: string;    // #fffefc
  pillBorder: string;      // #5b96b5
  pillBackgroundLight: string; // #245069

  // === Disabled ===
  disabled: string;        // rgba(0,0,0,0.3) — used for greyed state
  disabledText: string;    // #94a3b8

  // === Tooltip ===
  tooltipBg: string;       // #1e293b
  tooltipText: string;     // #f8fafc
}

interface ThemeFonts {
  fontFamilySerif: string;
  fontFamilySansSerif: string;
  fontLineHeight: string;
  fontSizeRoot: string;
  fontSizeRootMobile: string;
  fontSizeH1: string;
  fontSizeH2: string;
  fontSizeH3: string;
  fontSizeH4: string;
  fontSizeH5: string;
  fontSizeH6: string;
  fontSizeParagraph: string;
}

interface ThemeRadius {
  pill: string;
  xxl: string;
  xl: string;
  lg: string;
  md: string;
  sm: string;
  xs: string;
  xxs: string;
}

interface ThemeFontSize {
  xxs: string;
  xs: string;
  sm: string;
  base: string;
  md: string;
  lg: string;
  xl: string;
  '2xl': string;
}

interface ThemeTiming {
  fast: string;
  base: string;
  slow: string;
  emphasis: string;
  critical: string;
}

interface ThemeEasing {
  easeOutCubic: string;
  easeStandard: string;
}

interface ThemeZIndex {
  base: number;        // 0
  hidden: number;      // -1
  watermark: number;   // -99
  backdrop: number;    // 100
  nav: number;         // 300
  overlay: number;     // 400
  modal: number;       // 500
  drawer: number;      // 600
  popover: number;     // 700
  toast: number;       // 800
  loading: number;     // 900
  critical: number;    // 1000
}

interface ThemeBreakpoints {
  sm: number;          // 480
  md: number;          // 768
  lg: number;          // 1024
  xl: number;          // 1280
  /** 媒体查询字符串（min-width） */
  up: { sm: string; md: string; lg: string; xl: string };
  /** 媒体查询字符串（max-width） */
  down: { sm: string; md: string; lg: string; xl: string };
}

interface ThemeOther {
  stdBorderRadius: string;
  cardDropShadow: string;
  navMenuDropShadow: string;
  /** 吸顶导航栏高度——fixed 定位后所有页面顶部内容/吸附锚点的
   * 唯一避让依据（Navbar min-height 与此保持一致）。 */
  navHeight: string;
  /** iOS safe-area helpers */
  safeAreaTop: string;
  safeAreaBottom: string;
  safeAreaLeft: string;
  safeAreaRight: string;
}

export interface Theme {
  colors: ThemeColors;
  fonts: ThemeFonts;
  radius: ThemeRadius;
  fontSize: ThemeFontSize;
  timing: ThemeTiming;
  easing: ThemeEasing;
  zIndex: ThemeZIndex;
  breakpoints: ThemeBreakpoints;
  other: ThemeOther;
}

declare module 'styled-components' {
  // eslint-disable-next-line @typescript-eslint/no-empty-interface
  export interface DefaultTheme extends Theme {}
}

const up = (bp: number) => `@media (min-width: ${bp}px)`;
const down = (bp: number) => `@media (max-width: ${bp - 1}px)`;

// ============================================================================
// 主题（stage 2 · 全站统一）：board.json 方案 C「玻璃实验室」。
//   · 令牌层：Global.ts :root 的 --pp-* CSS 变量 + verification / fundsGold /
//     monad / glass / iceBlue / leather 语义槽位（牌桌壳与工艺组件读这些）。
//   · legacy 槽位：**2026-10-12 已一并换成新值**（用户口径：全站一次做完，
//     不留两套）。primaryCta / surfaceGlass / radius / 背景与文字色等以前
//     保持 paper 值的槽位，现在全部指向玻璃实验室色板，凡读主题色的共享组件
//     （Button / Input / Text / ModalShell / 表单 / 排印）随之脱离账本风。
//   · 字体：Sora 标题 / Inter 正文 + ui-monospace 数字位（board.json typography）。
//
// 映射原则（不变）：保持既有 Theme 接口形状 —— 全部存量 styled-components
// 零改动即可编译，换色只动值：
//   primaryCta   紫 #4f46e5 →（stage 1）felt 翡翠 →（stage 2）primary #3B82F6
//   surfaceGlass 纸白 #fffdf7 → 半透玻璃 rgba(255,255,255,0.72)
//   radius 方角 3px/6px      → board.json sm 4 / md 8 / lg 16 / xl 24 / pill full
//   success → verification #18A66A（只用于"已验证/证明通过"语义，不作装饰）
//   gold（筹码）→ fundsGold #C9A227（只用于托管/真实资产语义）
//   背景/边框/文字 → neutral 50/100 + slate 200/300 + slate 900/700/500/400
// ============================================================================
const theme: Theme = {
  // Colors
  colors: {
    // Primary Brand Colors（board.json C 玻璃实验室：primary #3B82F6）
    primaryCta: '#3B82F6',
    primaryCtaDarker: '#1D4ED8',
    secondaryCta: '#1E3A8A',
    secondaryCtaDarker: '#172E6E',
    secondaryCtaDarkest: '#101F4A',
    // Brand Purple 槽位 = 主品牌蓝（新设计里品牌色只有蓝紫系，无紫红）
    brandPurple: '#3B82F6',
    brandPurpleHover: '#1D4ED8',
    brandPurpleLight: '#93C5FD',
    brandPurpleRgb: '59, 130, 246',
    brandPurpleAlpha04: 'rgba(59, 130, 246, 0.04)',
    brandPurpleAlpha10: 'rgba(59, 130, 246, 0.10)',
    brandPurpleAlpha15: 'rgba(59, 130, 246, 0.15)',
    brandGradient: '#3B82F6',
    brandGradientHover: '#1D4ED8',
    // Brand Indigo → 深蓝 ink 语义（primary_scale 900）
    brandIndigo: '#1E3A8A',
    brandIndigoRgb: '30, 58, 138',
    brandIndigoAlpha06: 'rgba(30, 58, 138, 0.06)',
    brandIndigoAlpha10: 'rgba(30, 58, 138, 0.10)',
    brandIndigoAlpha12: 'rgba(30, 58, 138, 0.12)',
    brandIndigoAlpha15: 'rgba(30, 58, 138, 0.15)',
    brandIndigoAlpha20: 'rgba(30, 58, 138, 0.20)',
    brandIndigoAlpha25: 'rgba(30, 58, 138, 0.25)',
    brandIndigoAlpha35: 'rgba(30, 58, 138, 0.35)',
    // Brand Blue → primary
    brandBlue: '#3B82F6',
    brandBlueAlpha08: 'rgba(59, 130, 246, 0.08)',
    brandBlueAlpha20: 'rgba(59, 130, 246, 0.20)',
    // Backgrounds（neutral 100 / 50 / 白）
    darkBg: '#f1f5f9',
    lightBg: '#f8fafc',
    lightestBg: '#ffffff',
    // Font Colors（neutral 900 / slate 700 / 500 / 400）
    fontColorLight: '#f8fafc',
    fontColorDark: '#0f172a',
    fontColorDarkLighter: '#475569',
    mutedText: '#475569',
    softText: '#64748b',
    softerText: '#94a3b8',
    // Surfaces（玻璃面：半透白 + slate 雾面）
    surfaceGlass: 'rgba(255, 255, 255, 0.72)',
    surfaceMuted: 'rgba(241, 245, 249, 0.9)',
    surfaceSubtle: 'rgba(248, 250, 252, 0.95)',
    surfaceMutedPlain: '#f1f5f9',
    surfaceMutedPlainRgb: '241, 245, 249',
    // Borders（slate 200 / 300）
    borderSubtle: '#e2e8f0',
    borderSubtleRgb: '226, 232, 240',
    borderMuted: '#cbd5e1',
    borderMutedRgb: '203, 213, 225',
    // Status Colors（verification 绿 = 唯一"通过"语义色）
    success: '#18a66a',
    successStrong: '#0e7a4e',
    successAlpha06: 'rgba(24, 166, 106, 0.06)',
    successAlpha12: '#e7f6ee',
    successAlpha20: 'rgba(24, 166, 106, 0.20)',
    // ProofPlay 语义色（board.json C：验证绿 / 资金金 / Monad 紫 + 玻璃面）
    verification: '#18A66A',
    verificationStrong: '#0E7A4E',
    verificationWash: 'rgba(24, 166, 106, 0.08)',
    fundsGold: '#C9A227',
    fundsGoldStrong: '#8A6D12',
    monad: '#836EF9',
    glass: 'rgba(255, 255, 255, 0.72)',
    glassStrong: 'rgba(255, 255, 255, 0.88)',
    glassBorder: 'rgba(255, 255, 255, 0.65)',
    iceBlue: '#3B82F6',
    iceBlueWash: 'rgba(59, 130, 246, 0.10)',
    leather: '#334155',
    leatherDark: '#0F172A',
    danger: '#dc2626',
    dangerStrong: '#b91c1c',
    dangerLighter: '#ef4444',
    dangerBase: '#dc2626',
    dangerAlpha06: 'rgba(220, 38, 38, 0.06)',
    dangerAlpha95: 'rgba(220, 38, 38, 0.95)',
    warning: '#b45309',
    warningDark: '#92400e',
    gold: '#c9a227',
    goldDarker: '#8a6d12',
    goldChip: '#fdecc8',
    goldChipAlpha80: 'rgba(253, 236, 200, 0.8)',
    info: '#1d4ed8',
    infoCyan: '#3b82f6',
    // Other（牌面 = 白底 + 蓝纹，非纸黄）
    playingCardBg: '#ffffff',
    playingCardBgLighter: '#ffffff',
    goldenColorDarker: '#8a6d12',
    goldenColor: '#c9a227',
    dangerColorLighter: '#ef4444',
    dangerColor: '#dc2626',
    // Pill（chip）→ slate 墨底等宽
    pillDark: '#0f172a',
    pillDarkText: '#f8fafc',
    pillBorder: '#cbd5e1',
    pillBackgroundLight: '#475569',
    // Disabled
    disabled: 'rgba(15, 23, 42, 0.10)',
    disabledText: '#94a3b8',
    // Tooltip（slate 墨底白字反转）
    tooltipBg: '#0f172a',
    tooltipText: '#f8fafc',
  },
  // Fonts（令牌层：Sora 标题 / Inter 正文，board.json typography）
  // 槽位名沿用 legacy：fontFamilySerif = 标题/数字位（现指向 Sora），
  // fontFamilySansSerif = 正文位（现指向 Inter），存量组件零改动即可换字面。
  fonts: {
    fontFamilySerif: "'Sora', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', Roboto, sans-serif",
    fontFamilySansSerif: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', Roboto, Arial, sans-serif",
    // Use clamp() so portrait phones don't blow up H1
    fontLineHeight: '1.55',
    fontSizeRoot: '1em',
    fontSizeRootMobile: '0.9em',
    fontSizeH1: 'clamp(1.6rem, 4.5vmin + 1rem, 2.5rem)',
    fontSizeH2: 'clamp(1.4rem, 4vmin + 0.9rem, 2.1rem)',
    fontSizeH3: 'clamp(1.25rem, 3.5vmin + 0.85rem, 1.85rem)',
    fontSizeH4: 'clamp(1.15rem, 3vmin + 0.8rem, 1.6rem)',
    fontSizeH5: 'clamp(1.05rem, 2.5vmin + 0.75rem, 1.4rem)',
    fontSizeH6: 'clamp(1rem, 2vmin + 0.7rem, 1.2rem)',
    fontSizeParagraph: '1.2rem',
  },
  // Radius（board.json：sm 4 / md 8 / lg 16 / xl 24 / full 9999）
  radius: {
    pill: '9999px',
    xxl: '24px',
    xl: '24px',
    lg: '16px',
    md: '8px',
    sm: '8px',
    xs: '4px',
    xxs: '4px',
  },
  // Font size scale
  fontSize: {
    xxs: '0.7rem',
    xs: '0.75rem',
    sm: '0.85rem',
    base: '1rem',
    md: '1.1rem',
    lg: '1.3rem',
    xl: '1.5rem',
    '2xl': '1.6rem',
  },
  // Animation timing tokens
  timing: {
    fast: '0.2s',
    base: '0.3s',
    slow: '0.4s',
    emphasis: '0.6s',
    critical: '1s',
  },
  // Easing curves
  easing: {
    easeOutCubic: 'cubic-bezier(0.22, 1, 0.36, 1)',
    easeStandard: 'ease',
  },
  // Z-index scale
  zIndex: {
    base: 0,
    hidden: -1,
    watermark: -99,
    backdrop: 100,
    nav: 300,
    overlay: 400,
    modal: 500,
    drawer: 600,
    popover: 700,
    toast: 800,
    loading: 900,
    critical: 1000,
  },
  // Breakpoints
  breakpoints: {
    sm: 480,
    md: 768,
    lg: 1024,
    xl: 1280,
    up: {
      sm: up(480),
      md: up(768),
      lg: up(1024),
      xl: up(1280),
    },
    down: {
      sm: down(480),
      md: down(768),
      lg: down(1024),
      xl: down(1280),
    },
  },
  // Other styles（玻璃面：16px 主圆角 + 抬升阴影，不再是账簿 1px 底线）
  other: {
    stdBorderRadius: '16px',
    cardDropShadow: '0 10px 30px rgba(15, 23, 42, 0.08)',
    navMenuDropShadow: '-6px 0 24px rgba(15, 23, 42, 0.10)',
    navHeight: '5.5rem',
    safeAreaTop: 'env(safe-area-inset-top, 0px)',
    safeAreaBottom: 'env(safe-area-inset-bottom, 0px)',
    safeAreaLeft: 'env(safe-area-inset-left, 0px)',
    safeAreaRight: 'env(safe-area-inset-right, 0px)',
  },
};

/** 账簿等宽字体（哈希/地址/金额专用；tokens.json font.mono 同源）。 */
export const fontMono =
  "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace";

export default theme;
