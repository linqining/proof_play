import React from 'react';
import styled from 'styled-components';
/**
 * MON 标记走 public 目录的 URL 直引，**不要** `import x from '/mon-logo.svg'`：
 * Vite 会把 import 到的静态资源内联成 data URI 并缓存该模块，改过
 * `public/mon-logo.svg` 之后热更新与整页刷新都仍可能拿到旧字节（实测裂图标）。
 * URL 直引每次请求现读磁盘，和 Seat.tsx 的买入行同一口径。
 */
const MON_LOGO_SRC = '/mon-logo.svg';
import { nativeCurrencySymbol } from '../../helpers/sessionCurrency';

/**
 * 钱包胶囊：余额段（只读）+ Claim 段（打开领取弹窗），一颗胶囊两段式。
 * 替代旧的余额/领取两个散落 pill——统一高度/圆角/字号，颜色走 theme token。
 *
 * `showClaim=false` 时 Claim 段与其分隔线整块不渲染，胶囊退化为单段余额——
 * 出金腿未上线（见 helpers/claimEntry.ts）就走这个形态，而不是渲染一个点了
 * 没用的按钮。
 */

interface WalletPillProps {
  /** 格式化后的余额（如 "12.34"）；null = 加载中，显示 "—" 而非误导性的 0 */
  balance: string | null;
  /** 悬浮提示：换算后的完整 STRK 数值（而非 wei 原始值） */
  balanceTitle: string;
  logoAlt: string;
  claimLabel: string;
  claimTitle: string;
  onClaim: () => void;
  /** 有可领奖励时亮绿点（可领状态查询后续接入，先留视觉位） */
  hasClaimable?: boolean;
  /** Claim 段是否渲染（出金腿未上线时由 Navbar 传 false） */
  showClaim?: boolean;
}

// 玻璃实验室：胶囊整体走 --pp-* 令牌（余额是数字读数，用中性墨色；
// Claim 是操作，用冰蓝主色——验证绿只留给「已验证」，资金金只标真钱金额）
const PillWrapper = styled.div`
  display: inline-flex;
  align-items: stretch;
  height: 40px;
  background: var(--pp-glass);
  backdrop-filter: blur(16px) saturate(1.15);
  -webkit-backdrop-filter: blur(16px) saturate(1.15);
  border: 1px solid var(--pp-glass-border);
  border-radius: var(--pp-radius-full);
  box-shadow: var(--pp-shadow-glass);
  overflow: hidden;
`;

const BalanceSegment = styled.div`
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0 0.85rem;
  color: var(--pp-ink);
  font-family: var(--pp-font-heading);
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  font-size: ${({ theme }) => theme.fontSize.sm};
  white-space: nowrap;

  img {
    width: 16px;
    height: 16px;
    flex-shrink: 0;
  }
`;

const Divider = styled.span`
  width: 1px;
  background: var(--pp-border);
`;

const ClaimSegment = styled.button`
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0 0.9rem;
  border: none;
  background: rgba(59, 130, 246, 0.1);
  color: var(--pp-primary-700);
  font-family: var(--pp-font-heading);
  font-weight: 600;
  font-size: ${({ theme }) => theme.fontSize.sm};
  cursor: pointer;
  white-space: nowrap;
  transition: background-color var(--pp-dur-fast) var(--pp-ease);

  &:hover {
    background: rgba(59, 130, 246, 0.18);
  }

  &:focus-visible {
    outline: none;
    box-shadow: inset 0 0 0 2px rgba(59, 130, 246, 0.4);
  }
`;

const ClaimDot = styled.span`
  position: absolute;
  top: 6px;
  right: 6px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--pp-primary);
  box-shadow: 0 0 0 2px var(--pp-glass-strong);
`;

const ClaimIcon = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
    style={{ flexShrink: 0 }}
  >
    <path
      d="M12 4v13m0 0l-6-6m6 6l6-6"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const WalletPill: React.FC<WalletPillProps> = ({
  balance,
  balanceTitle,
  logoAlt,
  claimLabel,
  claimTitle,
  onClaim,
  hasClaimable = false,
  showClaim = true,
}) => (
  <PillWrapper>
    <BalanceSegment title={balanceTitle} aria-label={balanceTitle}>
      <img src={MON_LOGO_SRC} alt={logoAlt} />
      <span>{balance ?? '—'}</span>
      <span className="pill-strk-suffix">{nativeCurrencySymbol()}</span>
    </BalanceSegment>
    {showClaim && (
      <>
        <Divider aria-hidden="true" />
        <ClaimSegment type="button" onClick={onClaim} title={claimTitle} aria-label={claimTitle}>
          <ClaimIcon />
          <span>{claimLabel}</span>
          {hasClaimable && <ClaimDot />}
        </ClaimSegment>
      </>
    )}
  </PillWrapper>
);

export default WalletPill;
