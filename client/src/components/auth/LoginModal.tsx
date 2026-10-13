import React, { useCallback, useContext, useEffect, useState } from 'react';
import ReactDOM from 'react-dom';
import styled from 'styled-components';
import { useAccount, useDisconnect } from '@starknet-react/core';
import { activeAddress } from '../../starknet/devAccount';
import {
  evmWalletCandidates,
  probeEvmWallet,
  rediscoverEvmWallets,
  setSelectedEvmWallet,
  type EvmProbeVerdict,
  type EvmWalletCandidate,
} from '../../starknet/evmProviders';
import { isPrivyMounted } from '../../starknet/privyMonad';
import authContext from '../../context/auth/authContext';
import contentContext from '../../context/content/contentContext';
import CloseButton from '../buttons/CloseButton';
import ModalShell from '../modals/ModalShell';
import PrivyLoginEntry from './PrivyLoginEntry';
import { WalletButton, WalletGlyph } from './WalletButton';

const IconWrapper = styled.div`
  position: absolute;
  top: 0.875rem;
  right: 0.875rem;
  z-index: 1;
`;

const ModalContent = styled.div`
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: 0.875rem;
`;

const Eyebrow = styled.div`
  font-family: var(--pp-font-mono);
  font-size: 0.66rem;
  font-weight: 500;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--pp-ink-faint);
`;

const ModalHeading = styled.h2`
  font-family: var(--pp-font-heading);
  font-size: 1.15rem;
  font-weight: 700;
  color: var(--pp-ink);
  letter-spacing: -0.02em;
  margin: 0;
`;

const LoginSection = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  width: 100%;
`;

const Note = styled.div`
  font-size: 0.72rem;
  /* --pp-ink-muted 在白玻璃面上对比度 4.8:1，满足 WCAG AA */
  color: var(--pp-ink-muted);
  text-align: center;
  margin-top: 0.25rem;
  line-height: 1.45;
`;

interface LoginModalProps {
  isOpen: boolean;
  onClose: () => void;
}

/** 一次最多摆几只注入钱包入口（再多就把弹窗变成列表页，且没人会点第四只）。 */
const MAX_INJECTED_ENTRIES = 3;

const LoginModal: React.FC<LoginModalProps> = ({ isOpen, onClose }) => {
  const isLoggedIn = useContext(authContext)!.isLoggedIn;
  const { getLocalizedString: t } = useContext(contentContext)!;
  const { loginWithZChain, loginWithMonad } = useContext(authContext)!;
  const [zchainPending, setZchainPending] = useState(false);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<EvmWalletCandidate[]>([]);
  const [verdicts, setVerdicts] = useState<Record<string, EvmProbeVerdict>>({});
  const [probing, setProbing] = useState(false);
  const connected = useAccount();
  // 连接的钱包（Ready/Cartridge）优先，dev 直签账户（VITE_DEV_ACCOUNT_*）
  // 仅作无钱包时兜底——这里只用来判断「是否已连 Starknet 账户」以显示断开项。
  const address = activeAddress(connected.address);
  const { disconnect } = useDisconnect();

  // Starknet 钱包登录入口已整段移除（连同 connector 可用性探测与 Ready 安装
  // 引导）：买入/出金只认 Monad L1Bridge 的 `depositNative`，一条走不通的登录
  // 路径留在弹窗里比没有更糟——用户会以为自己在用产品。

  /**
   * 枚举 + 无创探测。每次打开都重跑一遍：扩展可能在页面加载之后才装上，
   * 而探测（eth_chainId）不产生用户手势、不会弹任何钱包界面，所以便宜。
   *
   * 这一步存在的理由是 2026-10-14 那个真实缺陷：旧口径把"window.ethereum 上
   * 有 .request"当成"是 Monad 钱包"，于是 Starknet 优先的注入（Ready 那类）
   * 也会顶着"Monad Wallet"这个名字出现在这里，点下去弹的是别家的授权界面。
   * 现在每只入口都显示**它自己的名字**，不应答 EVM 的直接不进列表。
   */
  useEffect(() => {
    if (!isOpen) return undefined;
    let cancelled = false;
    setProbing(true);
    rediscoverEvmWallets();
    const found = evmWalletCandidates();
    void Promise.all(found.map(async (c) => [c.key, await probeEvmWallet(c)] as const)).then((pairs) => {
      if (cancelled) return;
      setCandidates(found);
      setVerdicts(Object.fromEntries(pairs));
      setProbing(false);
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && isLoggedIn) {
      onClose();
    }
  }, [isOpen, isLoggedIn, onClose]);

  // If a wallet is already connected but we're not logged in, the auth flow
  // will trigger automatically via useAuth. We close the modal in that case.
  // 注意：只按"真实连接的钱包地址"判断 —— dev 直签账户（VITE_DEV_ACCOUNT_*）
  // 的 address 恒非空，不能拿来关弹窗（否则弹窗一打开就闪退）。
  useEffect(() => {
    if (isOpen && connected.address) {
      onClose();
    }
  }, [isOpen, connected.address, onClose]);

  const usable = candidates.filter((c) => verdicts[c.key]?.ok).slice(0, MAX_INJECTED_ENTRIES);
  const rejected = candidates.filter((c) => !verdicts[c.key]?.ok);
  const privyOn = isPrivyMounted();

  const connectWith = useCallback(
    async (c: EvmWalletCandidate): Promise<void> => {
      setSelectedEvmWallet(c.key);
      setPendingKey(c.key);
      try {
        await loginWithMonad();
      } finally {
        setPendingKey(null);
      }
    },
    [loginWithMonad],
  );

  if (!isOpen) return null;

  const entryLabel = (name: string): string =>
    t('login_connect-with').replace('{wallet}', name);

  return ReactDOM.createPortal(
    <ModalShell
      width="360px"
      onBackdropClick={onClose}
      ariaLabel={t('login_sign-in')}
    >
      <IconWrapper>
        <CloseButton clickHandler={onClose} ariaLabel="Close login modal" />
      </IconWrapper>
      <ModalContent>
        <Eyebrow>{t('login_eyebrow')}</Eyebrow>
        <ModalHeading>{t('login_sign-in')}</ModalHeading>

        <LoginSection>
          {/* ProofPlay Wallet：浏览器装了 zchain 扩展时的原生登录入口 */}
          {typeof window !== 'undefined'
            && (window as { zchain?: { isZChain?: boolean } }).zchain?.isZChain === true && (
            <WalletButton
              $tone={privyOn ? 'glass' : 'primary'}
              type="button"
              data-testid="login-zchain"
              disabled={zchainPending}
              onClick={async () => {
                setZchainPending(true);
                try {
                  await loginWithZChain();
                } finally {
                  setZchainPending(false);
                }
              }}
            >
              <WalletGlyph kind="evm" />
              <span>ProofPlay Wallet</span>
            </WalletButton>
          )}

          {/* 注入式 EVM 钱包：一只按钮对应一只真实钱包，名字用钱包自报的
              （EIP-6963）或已知标记推出来的。绝不写"Monad Wallet"这种含糊话——
              按钮上写着什么，点下去就该弹出什么。 */}
          {usable.map((c, i) => (
            <WalletButton
              key={c.key}
              $tone={!privyOn && i === 0 ? 'primary' : 'glass'}
              type="button"
              data-testid="login-injected-wallet"
              data-wallet={c.name}
              disabled={pendingKey !== null || probing}
              onClick={() => void connectWith(c)}
            >
              <WalletGlyph icon={c.icon} kind="evm" />
              <span>{entryLabel(c.name)}</span>
            </WalletButton>
          ))}

          {/* Privy 嵌入式钱包：配了 VITE_PRIVY_APP_ID 才出现。拿到 provider 后
              复用同一条 loginWithMonad（personal_sign → /auth/wallet）。
              四条状态文案在这里取：本 app 的 embedded wallet 是
              create_on_login='off'，"认证成功但没有钱包"是要显示给用户的正常分支。 */}
          {privyOn && (
            <PrivyLoginEntry
              label={t('login_privy-wallet')}
              onConnected={loginWithMonad}
              strings={{
                needWallet: t('login_privy-need-wallet'),
                creating: t('login_privy-creating'),
                walletFailed: t('login_privy-wallet-failed'),
                loginFailed: t('login_privy-login-failed'),
              }}
            />
          )}

          {probing && candidates.length > 0 && (
            <Note data-testid="login-detecting">{t('login_detecting')}</Note>
          )}

          {/* 探到了注入、但全被无创探测剔掉 ⇒ 不管 Privy 在不在都要点名说明。
              否则用户的观感是"我的钱包按钮凭空消失了"，而这恰恰是原缺陷最容易
              被误报成"Privy 坏了"的地方。 */}
          {!probing && rejected.length > 0 && usable.length === 0 && (
            <Note data-testid="login-no-evm-wallet">{t('login_no-evm-wallet')}</Note>
          )}

          {/* 什么都没探到、也没启用 Privy：给明确的安装指引
              （MetaMask/Rabby），不再引导 Starknet 插件。 */}
          {!probing && candidates.length === 0 && !privyOn && (
            <Note>{t('login_no-wallet')}</Note>
          )}

          {address && (
            <WalletButton $tone="glass" type="button" onClick={() => disconnect()}>
              <span>{t('login_disconnect')}</span>
            </WalletButton>
          )}
        </LoginSection>

        <Note>{t('login_wallet-note')}</Note>
      </ModalContent>
    </ModalShell>,
    document.getElementById('modal') as HTMLElement,
  );
};

export default LoginModal;
