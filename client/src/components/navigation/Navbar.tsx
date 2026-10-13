import React, { useCallback, useContext, useEffect, useState } from 'react';
import styled from 'styled-components';
import LogoWithText from '../logo/LogoWithText';
import Logo from '../logo/LogoIcon';
import Container from '../layout/Container';
import { Link, useNavigate } from 'react-router-dom';
import Hider from '../layout/Hider';
import Button from '../buttons/Button';
import HamburgerButton from '../buttons/HamburgerButton';
import Spacer from '../layout/Spacer';
import contentContext from '../../context/content/contentContext';
import authContext from '../../context/auth/authContext';
import { useGlobalContext } from '../../context/global/globalContext';
import { STRK_DECIMALS } from '../../starknet/config';
import { nativeCurrencySymbol, withSessionCurrency } from '../../helpers/sessionCurrency';
import { isMonadSession, monadGetBalance } from '../../starknet/monadWallet';
import {
  privyProviderPending,
  subscribePrivyProvider,
} from '../../starknet/privyMonad';
import { getStrkBalance } from '../../starknet/starknetGameActions';
import { logger } from '../../helpers/logger';
import { CLAIM_ENTRY_ENABLED } from '../../helpers/claimEntry';
import ClaimRewardsModal from '../modals/ClaimRewardsModal';
import WalletPill from './WalletPill';
import AccountMenu from './AccountMenu';

interface NavbarProps {
  loggedIn: boolean;
  chipsAmount: number | null;
  openNavMenu: () => void;
  onSignIn?: () => void;
  onLogout?: () => void;
  className?: string;
  variant?: 'light' | 'dark';
}

const StyledNav = styled.nav`
  padding: 1rem 0;
  /* 吸顶：文档级 scroll-snap 在窗口宽度变化后会重新吸附（产生几十 px 的
     滚动），absolute 定位的导航栏会跟着滚出视口上沿——logo 被切半、原位
     置露出一条白带，看起来像整页排版坏了（2026-09-06 线上截图复现）。
     fixed 让导航栏始终盖住视口顶部，微小的重吸附滚动不再可见。 */
  position: fixed;
  top: 0;
  left: 0;
  z-index: ${({ theme }) => theme.zIndex.nav};
  width: 100%;
  /* 高度与 theme.other.navHeight 保持一致——页面顶部避让和 scroll
     padding 都引用该令牌，改这里要同步改令牌。 */
  min-height: ${({ theme }) => theme.other.navHeight};
  box-sizing: border-box;
  /* 玻璃实验室：导航栏 = glass-strong 浮层（/play 不渲染本组件，
     牌桌观感不受影响；令牌见 styles/Global.ts） */
  background: var(--pp-glass-strong);
  backdrop-filter: blur(24px) saturate(1.2);
  -webkit-backdrop-filter: blur(24px) saturate(1.2);
  border-bottom: 1px solid var(--pp-border);
  color: var(--pp-ink);
`;

const StyledHamburgerButton = styled(HamburgerButton)`
  .hamburger-line {
    background-color: var(--pp-ink);
  }
`;

// 玻璃实验室：主操作 = 冰蓝实底（验证绿/资金金/Monad 紫都不用于通用强调）
const LoginButton = styled(Button)`
  background: var(--pp-primary);
  color: #ffffff;
  border: 1px solid var(--pp-primary-700);
  border-radius: var(--pp-radius-md);
  font-family: var(--pp-font-heading);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
  &:hover {
    transform: none;
    background: var(--pp-primary-700);
    box-shadow: 0 4px 12px rgba(29, 78, 216, 0.2);
  }
`;

/** bigint wei → STRK 十进制字符串；maxFrac 控制小数位（展示 4 位，tooltip 全精度） */
const formatStrk = (raw: bigint, maxFrac: number): string => {
  const scale = BigInt(10) ** BigInt(STRK_DECIMALS);
  const whole = raw / scale;
  const frac = (raw % scale)
    .toString()
    .padStart(STRK_DECIMALS, '0')
    .slice(0, maxFrac)
    .replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole.toString();
};

const Navbar: React.FC<NavbarProps> = ({
  loggedIn,
  chipsAmount,
  openNavMenu,
  onSignIn,
  onLogout,
  className,
}) => {
  const { getLocalizedString } = useContext(contentContext)!;
  const { walletAddress } = useContext(authContext)!;
  const { strkBalance, setStrkBalance } = useGlobalContext();
  const navigate = useNavigate();
  const [showClaim, setShowClaim] = useState(false);

  /**
   * 胶囊显示的是**链上原生元币余额**（Monad 会话 = MON wei，其余会话 = 原生
   * STRK），不是 chips——chips 是牌桌内口径，只在买入弹窗/座位卡出现，两个
   * 口径塞进同一颗 pill 必然误导（2026-10-09 定的口径）。
   *
   * 之前这里只读全局 `strkBalance`，而写入方 `setStrkBalance` 在全仓**没有任
   * 何调用点**（旧注释指向的"useAuth 统一拉取"并不存在），所以已登录也恒显
   * 「—」。STRK_DECIMALS=18 与 MON 的小数位数一致，格式化可直接复用。
   */
  const refreshBalance = useCallback(async () => {
    if (!walletAddress) {
      setStrkBalance(null);
      return;
    }
    try {
      const wei = isMonadSession()
        ? await monadGetBalance(walletAddress)
        : await getStrkBalance(walletAddress);
      setStrkBalance(BigInt(wei));
    } catch (err) {
      // 读不到就退回 null（胶囊显示「—」），绝不显示成 0 让用户以为钱没了。
      //
      // 但「Privy 会话还没把 provider 注册回来」不是读取失败，是首帧时序：
      // Privy 恢复会话比这个 effect 慢，注册完成时 subscribePrivyProvider
      // 会再叫一次 refreshBalance。这里报 error 只会在控制台刷出两条
      // 永远"自愈"了的假警报（2026-10-12 实机就是这样）。
      if (privyProviderPending()) {
        logger.warn('[Navbar] Privy provider 尚未恢复，等注册事件重取余额');
      } else {
        logger.error('[Navbar] native balance fetch failed:', err);
      }
      setStrkBalance(null);
    }
  }, [walletAddress, setStrkBalance]);

  useEffect(() => {
    refreshBalance();
  }, [refreshBalance]);

  // Privy 的会话恢复比首帧慢：provider 注册到达时补取一次，胶囊才不会停在「—」。
  useEffect(() => subscribePrivyProvider((p) => {
    if (p) void refreshBalance();
  }), [refreshBalance]);

  // 买入/出金都会改链上余额；回到前台补一次，免得胶囊停在旧值上骗人。
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') refreshBalance();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refreshBalance]);

  const strkDisplay = strkBalance === null ? null : formatStrk(strkBalance, 4);
  const strkFull = strkBalance === null ? '' : formatStrk(strkBalance, STRK_DECIMALS);
  const balanceLabel = withSessionCurrency(getLocalizedString('seat_strk-balance-label'));
  const balanceTitle =
    strkBalance === null
      ? balanceLabel
      : `${balanceLabel}: ${strkFull} ${nativeCurrencySymbol()}`;

  const handleSignIn = () => {
    if (onSignIn) {
      onSignIn();
    } else {
      navigate('/');
    }
  };

  if (!loggedIn) {
    return (
      <StyledNav className={className}>
        <Container contentCenteredMobile>
          <Link to="/">
            <LogoWithText />
          </Link>
          <Spacer>
            <LoginButton onClick={handleSignIn}>
              {getLocalizedString('navbar-signin_btn')}
            </LoginButton>
          </Spacer>
        </Container>
      </StyledNav>
    );
  }

  return (
    <StyledNav className={className}>
      <Container>
        <Link to="/">
          <Hider hideOnMobile>
            <LogoWithText />
          </Hider>
          <Hider hideOnDesktop>
            <Logo />
          </Hider>
        </Link>
        <Spacer>
          <WalletPill
            balance={strkDisplay}
            balanceTitle={balanceTitle}
            logoAlt={withSessionCurrency(getLocalizedString('seat_strk-logo-alt'))}
            claimLabel={getLocalizedString('navbar-claim_btn')}
            claimTitle={getLocalizedString('navbar-claim_tip')}
            hasClaimable={(chipsAmount ?? 0) > 0}
            showClaim={CLAIM_ENTRY_ENABLED}
            onClaim={() => setShowClaim(true)}
          />
          {walletAddress && (
            <AccountMenu
              address={walletAddress}
              copyLabel={getLocalizedString('navbar-copy-address')}
              copiedLabel={getLocalizedString('navbar-copied')}
              logoutLabel={getLocalizedString('navmenu-logout_btn')}
              onLogout={onLogout}
            />
          )}
          <StyledHamburgerButton clickHandler={openNavMenu} />
        </Spacer>
      </Container>
      {showClaim && (
        <ClaimRewardsModal
          isOpen={showClaim}
          chipsAmount={chipsAmount}
          onClose={() => setShowClaim(false)}
        />
      )}
    </StyledNav>
  );
};

export default Navbar;
