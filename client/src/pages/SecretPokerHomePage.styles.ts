import styled, { css, keyframes } from 'styled-components';
import { motion } from 'framer-motion';

/**
 * 首页（营销页）· 方案 C「玻璃实验室」
 * ------------------------------------------------------------------
 * 设计源：design/proofplay-site/src/pages/landing.tsx + src/index.css
 *   · 页面底 = 冰蓝 aurora mesh（.pp-bg-aurora 全局类，见 styles/Global.ts）
 *   · 卡片 = 玻璃拟态（--pp-glass / --pp-shadow-glass）
 *   · 排版 = Sora 标题（--pp-font-heading）/ Inter 正文
 *   · 主色 = 冰蓝 --pp-primary；语义三色不在这里装饰性使用：
 *       --pp-verification 绿只出现在「已验证」证明带；
 *       --pp-funds-gold 金只出现在真钱；
 *       --pp-monad 紫只在 Monad 窄带那一段。
 *   · 零渐变发光当品牌元素、零扑克花色做品牌图形（项目硬约束）
 *
 * 令牌全部走 :root 的 --pp-*（styles/Global.ts），不再消费 theme.ts 里
 * 留给旧账本界面的纸质槽位；只有导航栏避让高度仍读 theme.other.navHeight。
 */

/* ── 入场/悬浮微动效（reduced-motion 由各组件的 media query 收敛） ── */
const riseIn = keyframes`
  from { opacity: 0; transform: translateY(14px); }
  to   { opacity: 1; transform: translateY(0); }
`;

/* ===== Buttons ===== */

export const BtnPrimary = styled(motion.button)<{ $lg?: boolean }>`
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 0.6rem 1.35rem;
  border: 1px solid var(--pp-primary-700);
  border-radius: var(--pp-radius-md);
  background: var(--pp-primary);
  color: #ffffff;
  font-family: var(--pp-font-heading);
  font-size: 0.88rem;
  font-weight: 600;
  cursor: pointer;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
  transition:
    background-color var(--pp-dur-fast) var(--pp-ease),
    box-shadow var(--pp-dur-fast) var(--pp-ease),
    transform var(--pp-dur-fast) var(--pp-ease);

  &:hover:not(:disabled) {
    background: var(--pp-primary-700);
    box-shadow: 0 6px 18px rgba(29, 78, 216, 0.22);
    transform: translateY(-1px);
  }

  &:focus-visible {
    outline: 2px solid var(--pp-primary-700);
    outline-offset: 2px;
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  ${(p) => (p.$lg ? `padding: 0.85rem 1.9rem; font-size: 0.95rem;` : '')}

  @media (prefers-reduced-motion: reduce) {
    &:hover:not(:disabled) {
      transform: none;
    }
  }
`;

export const BtnSecondary = styled(motion.button)<{ $lg?: boolean }>`
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 0.6rem 1.35rem;
  border: 1px solid var(--pp-glass-border);
  border-radius: var(--pp-radius-md);
  background: var(--pp-glass);
  backdrop-filter: blur(16px) saturate(1.15);
  -webkit-backdrop-filter: blur(16px) saturate(1.15);
  color: var(--pp-ink);
  font-family: var(--pp-font-heading);
  font-size: 0.88rem;
  font-weight: 600;
  cursor: pointer;
  box-shadow: var(--pp-shadow-glass);
  transition:
    border-color var(--pp-dur-fast) var(--pp-ease),
    background-color var(--pp-dur-fast) var(--pp-ease),
    transform var(--pp-dur-fast) var(--pp-ease);

  &:hover:not(:disabled) {
    background: var(--pp-glass-strong);
    border-color: rgba(59, 130, 246, 0.4);
    transform: translateY(-1px);
  }

  &:focus-visible {
    outline: 2px solid var(--pp-primary-700);
    outline-offset: 2px;
  }

  ${(p) => (p.$lg ? `padding: 0.85rem 1.9rem; font-size: 0.95rem;` : '')}

  @media (prefers-reduced-motion: reduce) {
    &:hover:not(:disabled) {
      transform: none;
    }
  }
`;

/* ===== Home shell ===== */

export const Home = styled.div`
  position: relative;
  min-height: 100dvh;
  overflow-x: clip;
  color: var(--pp-ink);
  font-family: var(--pp-font-body);
  background: var(--pp-neutral-50);
`;

/* 未领取资金横幅槽位：吸顶导航栏（theme.other.navHeight）悬于页面最上层，
   槽位负责让出导航高度并在滚动时吸附其下；横幅返回 null 时 :empty 归零。 */
export const FundsBannerSlot = styled.div`
  position: sticky;
  top: calc(${({ theme }) => theme.other.navHeight} + 0.5rem);
  margin-top: calc(${({ theme }) => theme.other.navHeight} + 0.75rem);
  z-index: 3;

  &:empty {
    margin-top: 0;
  }
`;

/* ===== Hero ===== */

export const Hero = styled.section`
  position: relative;
  z-index: 1;
  scroll-margin-top: 5rem;
  padding: calc(${({ theme }) => theme.other.navHeight} + 2.5rem) 2rem 3rem;

  @media (max-width: 1023px) {
    padding: calc(${({ theme }) => theme.other.navHeight} + 1.5rem) 1.25rem 2.5rem;
  }
`;

export const HeroInner = styled.div`
  max-width: 1100px;
  margin: 0 auto;
  display: grid;
  align-items: center;
  gap: 2.5rem;

  @media (min-width: 1024px) {
    grid-template-columns: 1.05fr 0.95fr;
  }
`;

export const HeroCopy = styled.div`
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1.15rem;
`;

export const HeroBadge = styled(motion.span)`
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 5px 13px;
  border-radius: var(--pp-radius-full);
  background: var(--pp-glass);
  backdrop-filter: blur(14px) saturate(1.15);
  -webkit-backdrop-filter: blur(14px) saturate(1.15);
  border: 1px solid var(--pp-glass-border);
  box-shadow: var(--pp-shadow-glass);
  color: var(--pp-ink-muted);
  font-family: var(--pp-font-body);
  font-size: 11.5px;
  font-weight: 500;
  letter-spacing: 0.02em;

  svg {
    color: var(--pp-primary);
  }
`;

export const HeroTitle = styled(motion.h1)`
  margin: 0;
  font-family: var(--pp-font-heading);
  font-size: clamp(2.4rem, 6vw, 4rem);
  line-height: 1.06;
  font-weight: 700;
  letter-spacing: -0.03em;
  color: var(--pp-ink);
`;

/** hero 强调行：冰蓝实色（硬约束禁止渐变文字当品牌元素） */
export const GradientText = styled.span`
  color: var(--pp-primary-700);
`;

export const HeroDesc = styled(motion.p)`
  margin: 0;
  max-width: 46ch;
  font-size: 1.02rem;
  line-height: 1.7;
  color: var(--pp-ink-muted);
`;

export const HeroActions = styled(motion.div)`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
  padding-top: 0.25rem;
`;

export const HeroStats = styled(motion.div)`
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 0.5rem 1.5rem;
  padding-top: 0.75rem;
`;

export const Stat = styled.div`
  display: flex;
  flex-direction: column;
  gap: 2px;
`;

export const StatValue = styled.span`
  font-family: var(--pp-font-heading);
  font-size: 1.05rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--pp-ink);
`;

export const StatLabel = styled.span`
  font-size: 10.5px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--pp-ink-faint);
`;

export const StatDivider = styled.span`
  width: 1px;
  align-self: stretch;
  background: var(--pp-border);

  @media (max-width: 1023px) {
    display: none;
  }
`;

/** hero 主视觉：玻璃相框包住 AI 素材（design/assets/hero-cards-glass） */
export const HeroMedia = styled.div`
  border-radius: var(--pp-radius-xl);
  padding: 10px;
  background: var(--pp-glass-strong);
  backdrop-filter: blur(24px) saturate(1.2);
  -webkit-backdrop-filter: blur(24px) saturate(1.2);
  border: 1px solid rgba(255, 255, 255, 0.75);
  box-shadow: var(--pp-shadow-glass-strong);
  animation: ${riseIn} var(--pp-dur-slow) var(--pp-ease) both;
  animation-delay: 120ms;

  img {
    display: block;
    width: 100%;
    height: auto;
    border-radius: var(--pp-radius-lg);
  }

  @media (prefers-reduced-motion: reduce) {
    animation: none;
  }
`;

export const HeroCaption = styled.figcaption`
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 6px 2px;
  font-size: 11px;
  color: var(--pp-ink-muted);
`;

/* ===== Proof band（证明带） ===== */

export const ProofBand = styled.section`
  position: relative;
  z-index: 1;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 0.5rem 0.75rem;
  margin: 0 auto;
  max-width: 1100px;
  padding: 1rem 1.5rem;
  border-top: 1px solid var(--pp-border);
  border-bottom: 1px solid var(--pp-border);
`;

export const ProofBandLabel = styled.span`
  margin-right: 0.5rem;
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--pp-ink-faint);
`;

export const ProofPill = styled.span`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 12px;
  border-radius: var(--pp-radius-full);
  background: var(--pp-glass);
  border: 1px solid var(--pp-glass-border);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
  font-size: 11.5px;
  color: var(--pp-ink-soft);

  svg {
    color: var(--pp-verification);
  }
`;

export const ProofBandNote = styled.p`
  margin: 0.5rem auto 0;
  max-width: 62ch;
  text-align: center;
  font-size: 11.5px;
  color: var(--pp-ink-muted);
`;

/* ===== Sections ===== */

export const Section = styled.section<{ $variant?: 'default' | 'alt' | 'how' | 'cta' }>`
  position: relative;
  z-index: 1;
  scroll-margin-top: 5rem;
  padding: 4rem 2rem 3.5rem;

  ${(p) =>
    p.$variant === 'alt'
      ? `
    background: rgba(241, 245, 249, 0.72);
    border-top: 1px solid var(--pp-border);
    border-bottom: 1px solid var(--pp-border);
  `
      : ''}

  ${(p) =>
    p.$variant === 'cta'
      ? `
    background:
      radial-gradient(900px 480px at 12% -8%, rgba(59, 130, 246, 0.14), transparent 60%),
      radial-gradient(760px 420px at 88% 4%, rgba(147, 197, 253, 0.16), transparent 62%),
      var(--pp-neutral-50);
    border-top: 1px solid var(--pp-border);
  `
      : ''}

  @media (max-width: 1023px) {
    padding: 3.25rem 1.25rem 3rem;
  }
`;

export const Container = styled.div`
  max-width: 1100px;
  margin: 0 auto;
`;

export const SectionHeader = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  text-align: center;
  margin-bottom: 2.5rem;
`;

export const SectionTag = styled.span`
  align-self: center;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 12px;
  border-radius: var(--pp-radius-full);
  background: rgba(59, 130, 246, 0.1);
  border: 1px solid rgba(59, 130, 246, 0.28);
  color: var(--pp-primary-700);
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.1em;
  text-transform: uppercase;
`;

export const SectionTitle = styled.h2`
  margin: 0;
  font-family: var(--pp-font-heading);
  font-size: clamp(1.6rem, 4vw, 2.25rem);
  font-weight: 700;
  letter-spacing: -0.02em;
  line-height: 1.2;
  color: var(--pp-ink);
`;

export const SectionSubtitle = styled.p`
  margin: 0 auto;
  max-width: 56ch;
  font-size: 0.98rem;
  line-height: 1.7;
  color: var(--pp-ink-muted);
`;

/* ===== Grids & cards ===== */

export const StaggerGrid = styled(motion.div)`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  gap: 1.15rem;

  @media (max-width: 1023px) {
    grid-template-columns: minmax(0, 1fr);
  }
`;

export const IconTile = styled.span`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  border-radius: var(--pp-radius-md);
  background: var(--pp-primary-100);
  color: var(--pp-primary-700);
  transition: transform var(--pp-dur-base) var(--pp-ease);

  @media (prefers-reduced-motion: reduce) {
    transition: none;
  }
`;

export const FeatureIcon = styled(IconTile)`
  margin-bottom: 0.9rem;
`;

const glassCard = css`
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 1.5rem;
  border-radius: var(--pp-radius-lg);
  background: var(--pp-glass);
  backdrop-filter: blur(16px) saturate(1.15);
  -webkit-backdrop-filter: blur(16px) saturate(1.15);
  border: 1px solid var(--pp-glass-border);
  box-shadow: var(--pp-shadow-glass);
  transition:
    border-color var(--pp-dur-base) var(--pp-ease),
    box-shadow var(--pp-dur-base) var(--pp-ease),
    transform var(--pp-dur-base) var(--pp-ease);

  &:hover {
    border-color: rgba(59, 130, 246, 0.35);
    box-shadow: var(--pp-shadow-glass-strong);
    transform: translateY(-3px);
  }

  &:hover ${IconTile} {
    transform: translateY(-2px);
  }

  h3 {
    margin: 0;
    font-family: var(--pp-font-heading);
    font-size: 1.02rem;
    font-weight: 600;
    color: var(--pp-ink);
  }

  p {
    margin: 0;
    font-size: 0.88rem;
    line-height: 1.65;
    color: var(--pp-ink-muted);
  }

  @media (prefers-reduced-motion: reduce) {
    &:hover {
      transform: none;
    }
    &:hover ${IconTile} {
      transform: none;
    }
  }
`;

export const FeatureCard = styled(motion.div)`
  ${glassCard}
`;

export const ValueCard = styled(motion.div)`
  ${glassCard}
`;

export const ValueHeader = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
`;

export const ValueIcon = styled(IconTile)``;

export const ValueStat = styled.div`
  text-align: right;
`;

export const StatNumber = styled.span`
  display: block;
  font-family: var(--pp-font-heading);
  font-size: 1.35rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  line-height: 1.1;
  color: var(--pp-ink);
`;

export const StatDesc = styled.span`
  font-size: 10px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--pp-ink-faint);
`;

/* ===== Protocol flow（分步条） ===== */

export const ProtocolFlow = styled.div`
  max-width: 720px;
  margin: 0 auto;
`;

export const ProtocolStep = styled.div`
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 1rem;
  padding-bottom: 1.15rem;

  @media (max-width: 1023px) {
    gap: 0.75rem;
    padding-bottom: 1.35rem;
  }
`;

export const StepNumber = styled.div`
  position: relative;
  z-index: 2;
  flex: none;
  width: 44px;
  height: 44px;
  border-radius: var(--pp-radius-full);
  background: var(--pp-glass-strong);
  border: 1px solid rgba(59, 130, 246, 0.3);
  box-shadow: var(--pp-shadow-glass);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--pp-primary-700);
`;

export const StepNum = styled.span`
  position: absolute;
  top: -18px;
  left: 50%;
  transform: translateX(-50%);
  font-family: var(--pp-font-heading);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.1em;
  color: var(--pp-ink-faint);
`;

export const StepIcon = styled.span`
  display: inline-flex;
`;

export const StepContent = styled.div`
  flex: 1;
  padding-top: 0.2rem;

  /* h3：标题层级不跳级（h2 → h3），Lighthouse 无障碍要求 */
  h3 {
    margin: 0 0 0.35rem;
    font-family: var(--pp-font-heading);
    font-size: 1.02rem;
    font-weight: 600;
    color: var(--pp-ink);
  }

  p {
    margin: 0;
    font-size: 0.9rem;
    line-height: 1.6;
    color: var(--pp-ink-muted);
  }
`;

export const StepLine = styled.div`
  position: absolute;
  left: 22px;
  top: 44px;
  bottom: 0;
  width: 1px;
  background: var(--pp-border);
  z-index: 1;
`;

/* ===== CTA ===== */

export const CTAContent = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.9rem;
  text-align: center;
  max-width: 640px;
  margin: 0 auto;

  h2 {
    margin: 0;
    font-family: var(--pp-font-heading);
    font-size: clamp(1.7rem, 4vw, 2.4rem);
    font-weight: 700;
    letter-spacing: -0.02em;
    color: var(--pp-ink);
  }

  p {
    margin: 0;
    font-size: 1rem;
    line-height: 1.7;
    color: var(--pp-ink-muted);
  }
`;

/* ===== Monad band（唯一使用 Monad 紫的段落） ===== */

export const MonadBand = styled.section`
  position: relative;
  z-index: 1;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 0.35rem 0.9rem;
  padding: 1rem 1.5rem;
  background: var(--pp-neutral-900);
  color: rgb(226, 232, 240);
`;

export const MonadDot = styled.span`
  width: 8px;
  height: 8px;
  border-radius: var(--pp-radius-full);
  background: var(--pp-monad);
`;

export const MonadLabel = styled.span`
  font-family: var(--pp-font-heading);
  font-size: 0.86rem;
  font-weight: 600;

  b {
    color: var(--pp-monad);
    font-weight: 600;
  }
`;

export const MonadMeta = styled.span`
  font-size: 0.8rem;
  color: rgb(148, 163, 184);
`;

/* ===== Footer ===== */

export const Footer = styled.footer`
  position: relative;
  z-index: 1;
  scroll-margin-top: 5rem;
  padding: 2.5rem 2rem 3rem;
  border-top: 1px solid var(--pp-border);
  background: rgba(241, 245, 249, 0.6);
`;

export const FooterContent = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 1.5rem;
  max-width: 1100px;
  margin: 0 auto;
`;

export const FooterBrand = styled.div`
  display: flex;
  flex-direction: column;
  gap: 4px;

  span {
    font-family: var(--pp-font-heading);
    font-size: 1.05rem;
    font-weight: 700;
    color: var(--pp-ink);
  }

  p {
    margin: 0;
    font-size: 0.8rem;
    color: var(--pp-ink-muted);
  }
`;

export const FooterLinks = styled.div`
  display: flex;
  gap: 0.6rem;
  align-items: center;
  flex-wrap: wrap;
`;

export const FooterLink = styled(motion.button)`
  padding: 0.4rem 0.95rem;
  border-radius: var(--pp-radius-full);
  border: 1px solid var(--pp-border);
  background: var(--pp-glass);
  color: var(--pp-ink-soft);
  font-family: var(--pp-font-heading);
  font-size: 0.8rem;
  font-weight: 600;
  cursor: pointer;
  transition:
    border-color var(--pp-dur-fast) var(--pp-ease),
    color var(--pp-dur-fast) var(--pp-ease);

  &:hover {
    border-color: rgba(59, 130, 246, 0.45);
    color: var(--pp-primary-700);
  }

  &:focus-visible {
    outline: 2px solid var(--pp-primary-700);
    outline-offset: 2px;
  }
`;

export const FooterTech = styled.div`
  span {
    display: block;
    font-size: 0.75rem;
    color: var(--pp-ink-muted);
    margin-bottom: 0.4rem;
  }
`;

export const TechTags = styled.div`
  display: flex;
  gap: 0.4rem;
  flex-wrap: wrap;

  span {
    padding: 0.22rem 0.6rem;
    border-radius: var(--pp-radius-full);
    background: var(--pp-glass);
    border: 1px solid var(--pp-border);
    font-size: 0.72rem;
    color: var(--pp-ink-muted);
    cursor: default;
    transition:
      border-color var(--pp-dur-fast) var(--pp-ease),
      color var(--pp-dur-fast) var(--pp-ease);

    &:hover {
      border-color: rgba(59, 130, 246, 0.45);
      color: var(--pp-primary-700);
    }
  }
`;

export const FooterRef = styled.div`
  span {
    display: block;
    font-size: 0.75rem;
    color: var(--pp-ink-muted);
    margin-bottom: 0.2rem;
  }

  a {
    color: var(--pp-primary-700);
    font-size: 0.8rem;
    font-weight: 600;
    transition: color var(--pp-dur-fast) var(--pp-ease);

    &:hover {
      color: var(--pp-primary-900);
    }
  }
`;

/* ===== Scroll nav ===== */

export const ScrollNav = styled.nav`
  position: fixed;
  right: 1.35rem;
  top: 50%;
  transform: translateY(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.85rem;
  z-index: 50;

  @media (max-width: 1023px) {
    display: none;
  }
`;

export const ScrollLabel = styled.span`
  position: absolute;
  right: 1.25rem;
  top: 50%;
  transform: translateY(-50%) translateX(4px);
  white-space: nowrap;
  font-size: 0.7rem;
  font-weight: 500;
  color: var(--pp-ink-muted);
  background: var(--pp-glass-strong);
  border: 1px solid var(--pp-glass-border);
  padding: 0.25rem 0.6rem;
  border-radius: var(--pp-radius-md);
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--pp-dur-fast) var(--pp-ease),
    transform var(--pp-dur-fast) var(--pp-ease);
`;

export const ScrollDot = styled.button<{ $active?: boolean }>`
  position: relative;
  width: 10px;
  height: 10px;
  padding: 0;
  border: none;
  cursor: pointer;
  border-radius: var(--pp-radius-full);
  background: rgba(148, 163, 184, 0.45);
  transition:
    background-color var(--pp-dur-fast) var(--pp-ease),
    transform var(--pp-dur-fast) var(--pp-ease),
    box-shadow var(--pp-dur-fast) var(--pp-ease);

  &:hover ${ScrollLabel} {
    opacity: 1;
    transform: translateY(-50%) translateX(0);
  }

  &:focus-visible {
    outline: 2px solid var(--pp-primary-700);
    outline-offset: 2px;
  }

  ${(p) =>
    p.$active
      ? `
    background: var(--pp-primary);
    transform: scale(1.25);
    box-shadow: 0 0 0 4px rgba(59, 130, 246, 0.16);
  `
      : ''}

  @media (prefers-reduced-motion: reduce) {
    transition: none;
    transform: none;
  }
`;
