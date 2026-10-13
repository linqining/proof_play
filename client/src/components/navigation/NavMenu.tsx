import React, { useContext, useEffect, useRef, useState } from 'react';
import styled from 'styled-components';
import { ChevronDown, QrCode } from 'lucide-react';
import CloseButton from '../buttons/CloseButton';
import Button from '../buttons/Button';
import Text from '../typography/Text';
import ColoredText from '../typography/ColoredText';
import { PlayerName } from '../game/PlayerName';
import ChipsAmount from '../user/ChipsAmount';
import WalletFundingPanel from '../funds/WalletFundingPanel';
import { Link } from 'react-router-dom';
import lobbyIcon from '../../assets/icons/lobby-icon.svg';
import userIcon from '../../assets/icons/user-icon.svg';
import contentContext from '../../context/content/contentContext';
import authContext from '../../context/auth/authContext';
import globalContext from '../../context/global/globalContext';
import LanguageSwitcher from './LanguageSwitcher';
import PlayerKeyPanel from './PlayerKeyPanel';
import {
  MONAD_TESTNET_CHAIN_ID_DEC,
  MONAD_TESTNET_CHAIN_PARAMS,
} from '../../starknet/monadWallet';
import { fontMono } from '../../styles/theme';

const NavMenuWrapper = styled.div`
  position: fixed;
  display: flex;
  justify-content: center;
  align-items: center;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  z-index: ${({ theme }) => theme.zIndex.drawer};
  /* 遮罩：与设计侧 sheet 同一条 bg-black/10 + blur(4px)。深纱会让 88% 白玻璃
     合成成灰——抽屉"看着是灰底"就是这么来的（见 Global.ts --pp-scrim）。 */
  background-color: var(--pp-scrim);
  backdrop-filter: blur(var(--pp-scrim-blur));
  -webkit-backdrop-filter: blur(var(--pp-scrim-blur));
  overscroll-behavior: contain;
`;

const StyledNavMenu = styled.div`
  position: fixed;
  display: flex;
  flex-direction: column;
  top: 0;
  right: 0;
  width: 320px;
  height: 100%;
  /* 抽屉：强玻璃面 + 磨砂；左缘一条冷灰 hairline（白面板叠白页面，亮边等于没边） */
  background: var(--pp-glass-strong);
  backdrop-filter: blur(18px) saturate(1.15);
  -webkit-backdrop-filter: blur(18px) saturate(1.15);
  border-left: 1px solid var(--pp-glass-edge);
  box-shadow: ${({ theme }) => theme.other.navMenuDropShadow};
  overflow: hidden;

  @media screen and (max-width: 400px) {
    width: 85vw;
  }
`;

const MenuHeader = styled.div`
  padding: 1rem 1.25rem 0;
  justify-self: flex-start;
`;

const MenuItem = styled(Link)`
  display: flex;
  padding: 0.85rem 1.25rem;
  justify-content: space-between;
  align-items: center;
  width: 100%;
  text-align: right;
  font-family: ${({ theme }) => theme.fonts.fontFamilySansSerif};
  color: ${({ theme }) => theme.colors.fontColorDark} !important;
  border-bottom: 1px solid ${({ theme }) => theme.colors.borderSubtle};
  background-color: transparent !important;
  border-left: 3px solid transparent;
  font-size: 0.95rem;
  font-weight: 500;
  text-decoration: none;
  transition:
    background-color var(--pp-dur-base) var(--pp-ease),
    color var(--pp-dur-base) var(--pp-ease),
    border-left-color var(--pp-dur-base) var(--pp-ease);

  img {
    opacity: 0.6;
    transition: opacity var(--pp-dur-base) var(--pp-ease);
  }

  /* 悬停/聚焦态用主色蓝：绿色在本产品里只保留给「已验证」语义 */
  &:hover {
    background-color: ${({ theme }) => theme.colors.iceBlueWash} !important;
    border-left-color: ${({ theme }) => theme.colors.primaryCta};
    color: ${({ theme }) => theme.colors.fontColorDark} !important;

    img {
      opacity: 1;
    }
  }

  &:focus {
    outline: none;
    border-left: 3px solid ${({ theme }) => theme.colors.primaryCta};
  }
`;

const MenuBody = styled.div`
  overflow-y: auto;
  overscroll-behavior: contain;
  margin-top: 0.5rem;

  &::-webkit-scrollbar {
    width: 0.4rem;
  }

  &::-webkit-scrollbar-track {
    background: transparent;
  }

  &::-webkit-scrollbar-thumb {
    background: ${({ theme }) => theme.colors.borderMuted};
    border-radius: ${({ theme }) => theme.radius.pill};
  }
`;

const MenuFooter = styled.div`
  padding: 1rem 1.25rem;
  margin: auto 0 0 0;
  border-top: 1px solid ${({ theme }) => theme.colors.borderSubtle};
`;

/* Single source of truth for nav menu icon dimensions. The audit (P1-47)
   flagged that the prior version set both HTML width="22" AND an inline
   `style={{ width: '22px' }}` for every menu icon — the inline style won
   but duplicated the literal. Centralize here. */
const MenuIcon = styled.img`
  width: 22px;
  height: 22px;
  flex-shrink: 0;
`;

const HorizontalWrapper = styled.div`
  display: flex;
  margin: 1.5rem auto;
  justify-content: space-between;
  align-items: center;
  gap: 0.75rem;

  ${Button} {
    min-width: 6.5rem;
    background: ${({ theme }) => theme.colors.primaryCta} !important;
    color: #ffffff !important;
    border: none !important;
    border-radius: ${({ theme }) => theme.radius.md} !important;
    box-shadow: none !important;
  }
`;

const SalutationText = styled(Text)`
  font-family: ${({ theme }) => theme.fonts.fontFamilySansSerif};
  font-size: 1.25rem;
  font-weight: 700;
  color: ${({ theme }) => theme.colors.fontColorDark};
  letter-spacing: -0.02em;

  /* 问候里的玩家名用主色蓝点亮（绿色保留给「已验证」语义，不作装饰色） */
  ${ColoredText} {
    color: ${({ theme }) => theme.colors.primaryCta};
  }
`;

const OnlineText = styled(Text)`
  font-family: ${({ theme }) => theme.fonts.fontFamilySansSerif};
  font-size: 0.85rem;
  color: ${({ theme }) => theme.colors.softerText};
  margin-top: 0.25rem;

  /* 在线人数读数：主色蓝 + 等宽数字（不再占用验证绿） */
  ${ColoredText} {
    color: ${({ theme }) => theme.colors.primaryCta};
    font-weight: 600;
    font-family: ${({ theme }) => theme.fonts.fontFamilySansSerif};
    font-variant-numeric: tabular-nums;
  }
`;

const IconWrapper = styled.div`
  position: absolute;
  top: 0.75rem;
  right: 0.75rem;

  button {
    color: ${({ theme }) => theme.colors.softerText} !important;

    &:hover {
      color: ${({ theme }) => theme.colors.fontColorDark} !important;
    }
  }
`;

/* 退出登录：描边次级按钮（非主操作；危险色只在登出这一真实破坏性动作上出现） */
const LogoutButton = styled.button`
  width: 100%;
  padding: 0.5rem 0.75rem;
  border: 1px solid ${({ theme }) => theme.colors.borderMuted};
  border-radius: ${({ theme }) => theme.radius.md};
  background: transparent;
  color: ${({ theme }) => theme.colors.danger};
  font-size: 0.85rem;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color var(--pp-dur-fast) var(--pp-ease),
    border-color var(--pp-dur-fast) var(--pp-ease);

  &:hover {
    background: ${({ theme }) => theme.colors.dangerAlpha06};
    border-color: ${({ theme }) => theme.colors.danger};
  }
`;

/* 抽屉脚注：一行安静的产品注记（原稿的印章式大写 + 宽字距已收敛） */
const MicroFoot = styled.div`
  margin-top: 0.6rem;
  font-family: ${({ theme }) => theme.fonts.fontFamilySansSerif};
  font-size: 10px;
  letter-spacing: 0.02em;
  color: ${({ theme }) => theme.colors.softerText};
  text-align: center;
`;

/**
 * 地址栏的展开触发器：抽屉里"我这笔钱怎么进来"此前只有那颗写着 coming soon 的
 * Shop 按钮，点了什么也不能做。现在地址那一行本身就是出口（展开＝收款码 + 领取）。
 */
const FundToggle = styled.button`
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  margin-top: 0.5rem;
  padding: 0.4rem 0.6rem;
  min-height: 36px;
  border-radius: ${({ theme }) => theme.radius.md};
  border: 1px solid var(--pp-border);
  background: var(--pp-surface);
  color: var(--pp-ink-soft);
  font-family: var(--pp-font-heading);
  font-size: 0.78rem;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color var(--pp-dur-fast) var(--pp-ease),
    border-color var(--pp-dur-fast) var(--pp-ease),
    color var(--pp-dur-fast) var(--pp-ease);

  &:hover {
    border-color: var(--pp-primary-300);
    color: var(--pp-primary-700);
  }

  &:focus-visible {
    outline: 2px solid var(--pp-primary);
    outline-offset: 2px;
  }

  svg {
    flex-shrink: 0;
  }
`;

const FundDisclosure = styled.div`
  margin-top: 0.6rem;
  padding: 0.85rem 0.75rem;
  border: 1px solid var(--pp-border);
  border-radius: ${({ theme }) => theme.radius.lg};
  background: var(--pp-glass);
  backdrop-filter: blur(16px) saturate(1.15);
  -webkit-backdrop-filter: blur(16px) saturate(1.15);
  box-shadow: var(--pp-shadow-glass);
`;

interface NavMenuProps {
  onClose: () => void;
  userName: string | null;
  chipsAmount: number | null;
  lang?: string;
  setLang?: React.Dispatch<React.SetStateAction<string>>;
  /** 登出（MainLayout 传入：清 socket + 断钱包 + 清登录态） */
  onLogout?: () => void;
  loggedIn?: boolean;
}

const NavMenu: React.FC<NavMenuProps> = ({
  onClose,
  userName,
  chipsAmount,
  onLogout,
  loggedIn,
}) => {
  const { players } = useContext(globalContext)!;
  const { getLocalizedString } = useContext(contentContext)!;
  const { walletAddress } = useContext(authContext)!;
  const menuRef = useRef<HTMLDivElement>(null);
  /** 地址栏的收款/领取面板是否展开（抽屉内展开，不再叠一层弹窗）。 */
  const [showFund, setShowFund] = useState(false);

  // 抽屉是对话框：Esc 关闭、打开期间锁定 body 滚动、关闭后焦点还原
  useEffect(() => {
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const savedOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = savedOverflow;
      previouslyFocused?.focus();
    };
  }, [onClose]);

  // Tab 循环限制在抽屉内
  const onTabKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab') return;
    const menu = menuRef.current;
    if (!menu) return;
    const items = Array.from(
      menu.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((el) => el.offsetParent !== null);
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  /** 抽屉内展开收款/领取面板（取代原来那颗只弹 "coming soon" 的 Shop 按钮）。 */
  const openFunding = () => setShowFund(true);

  return (
    <NavMenuWrapper
      id="wrapper"
      onClick={(e) => {
        if ((e.target as HTMLElement).id === 'wrapper') {
          onClose();
        }
      }}
    >
      <StyledNavMenu
        ref={menuRef}
        role="dialog"
        aria-modal="true"
        aria-label={getLocalizedString('navmenu-aria_label')}
        onKeyDown={onTabKeyDown}
      >
        <IconWrapper>
          <CloseButton clickHandler={onClose} autoFocus />
        </IconWrapper>
        <MenuHeader>
          <SalutationText textAlign="left">
            {getLocalizedString('main_page-salutation')}
            <br />
            <ColoredText><PlayerName name={userName ?? getLocalizedString('main_page-guest-name')} />!</ColoredText>
          </SalutationText>
          <FundToggle
            type="button"
            data-testid="navmenu-fund-toggle"
            aria-expanded={showFund}
            aria-controls="navmenu-fund-panel"
            onClick={() => setShowFund((v) => !v)}
          >
            <QrCode size={14} />
            <span>{getLocalizedString('fund_shop_heading')}</span>
            <ChevronDown size={13} style={{ transform: showFund ? 'rotate(180deg)' : 'none' }} />
          </FundToggle>
          {players && (
            <OnlineText textAlign="left">
              {getLocalizedString('game_online-lbl')} <ColoredText>{players.length}</ColoredText>
            </OnlineText>
          )}
          <HorizontalWrapper>
            <ChipsAmount
              chipsAmount={chipsAmount ?? 0}
              clickHandler={openFunding}
            />
            <Button onClick={openFunding} small primary>
              {getLocalizedString('fund_shop_heading')}
            </Button>
          </HorizontalWrapper>
          {showFund && (
            <FundDisclosure id="navmenu-fund-panel">
              <WalletFundingPanel address={walletAddress} />
            </FundDisclosure>
          )}
        </MenuHeader>
        <MenuBody>
          <MenuItem
            to="/"
            onClick={() => {
              onClose();
            }}
          >
            {getLocalizedString('navmenu-menu_item-lobby_txt')}
            <MenuIcon
              src={lobbyIcon}
              alt={getLocalizedString('navbar_lobby-alt')}
            />
          </MenuItem>
          <MenuItem
            to="/dashboard"
            onClick={() => {
              onClose();
            }}
          >
            {getLocalizedString('navmenu-menu_item-dashboard_txt')}
            <MenuIcon
              src={userIcon}
              alt={getLocalizedString('navbar_dashboard-alt')}
            />
          </MenuItem>

        </MenuBody>
        <PlayerKeyPanel />
        <MenuFooter>
          <LanguageSwitcher />
          {loggedIn && onLogout && (
            <LogoutButton
              type="button"
              style={{ marginTop: '0.75rem' }}
              onClick={() => {
                onClose();
                onLogout();
              }}
            >
              {getLocalizedString('navmenu-logout')}
            </LogoutButton>
          )}
          {/* 网络标签：这里以前硬写着一条 "旧链 · 旧 appchain 名" 的组合——那是已退役的
              Starknet appchain 架构标签，而且没进 locale。现在复用首页那条
              {chainName} · chain ID {chainId}，三语与链常量都只有一份真相。 */}
          <MicroFoot>
            {getLocalizedString('homepage_monad-band-meta')
              .replace('{chainName}', MONAD_TESTNET_CHAIN_PARAMS.chainName)
              .replace('{chainId}', String(MONAD_TESTNET_CHAIN_ID_DEC))}
          </MicroFoot>
        </MenuFooter>
      </StyledNavMenu>
    </NavMenuWrapper>
  );
};

export default NavMenu;
