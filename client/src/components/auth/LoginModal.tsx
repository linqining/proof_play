import React, { useContext, useEffect, useState } from 'react';
import ReactDOM from 'react-dom';
import styled from 'styled-components';
import { useAccount, useDisconnect } from '@starknet-react/core';
import { activeAddress } from '../../starknet/devAccount';
import { isMonadProvider } from '../../starknet/monadWallet';
import authContext from '../../context/auth/authContext';
import contentContext from '../../context/content/contentContext';
import CloseButton from '../buttons/CloseButton';
import ModalShell from '../modals/ModalShell';

const IconWrapper = styled.div`
  position: absolute;
  top: 0.75rem;
  right: 0.75rem;
  z-index: 1;
`;

const ModalContent = styled.div`
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: 0.875rem;
`;

const ModalHeading = styled.h2`
  font-family: 'Inter', -apple-system, sans-serif;
  font-size: 1.2rem;
  font-weight: 700;
  color: ${({ theme }) => theme.colors.fontColorDark};
  letter-spacing: -0.02em;
  margin: 0;
`;

const LoginSection = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  width: 100%;
`;

const WalletButton = styled.button`
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  width: 100%;
  padding: 0.65rem 0.875rem;
  border-radius: ${({ theme }) => theme.radius.md};
  border: 1px solid #d1d5db;
  background: ${({ theme }) => theme.colors.lightestBg};
  font-size: 0.95rem;
  font-weight: 600;
  color: #1f2937;
  cursor: pointer;
  transition:
    background-color 0.2s ease,
    border-color 0.2s ease,
    transform 0.1s ease;
  min-height: 44px;

  &:hover {
    background: ${({ theme }) => theme.colors.lightBg};
    border-color: #94a3b8;
  }

  &:active {
    transform: scale(0.98);
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .login-btn-icon {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
`;

const Note = styled.div`
  font-size: 0.72rem;
  /* softText 而非 #94a3b8：白底对比度 4.8:1，满足 WCAG AA */
  color: ${({ theme }) => theme.colors.softText};
  text-align: center;
  margin-top: 0.25rem;
  line-height: 1.4;
`;

interface LoginModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const LoginModal: React.FC<LoginModalProps> = ({ isOpen, onClose }) => {
  const isLoggedIn = useContext(authContext)!.isLoggedIn;
  const { getLocalizedString: t } = useContext(contentContext)!;
  const { loginWithZChain, loginWithMonad } = useContext(authContext)!;
  const [zchainPending, setZchainPending] = useState(false);
  const [monadPending, setMonadPending] = useState(false);
  const connected = useAccount();
  // 连接的钱包（Ready/Cartridge）优先，dev 直签账户（VITE_DEV_ACCOUNT_*）
  // 仅作无钱包时兜底——这里只用来判断「是否已连 Starknet 账户」以显示断开项。
  const address = activeAddress(connected.address);
  const { disconnect } = useDisconnect();

  // Starknet 钱包登录入口已整段移除（连同 connector 可用性探测与 Ready 安装
  // 引导）：买入/出金只认 Monad L1Bridge 的 `depositNative`，一条走不通的登录
  // 路径留在弹窗里比没有更糟——用户会以为自己在用产品。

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

  if (!isOpen) return null;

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
        <ModalHeading>{t('login_sign-in')}</ModalHeading>

        <LoginSection>
          {/* ProofPlay Wallet：浏览器装了 zchain 扩展时的原生登录入口 */}
          {typeof window !== 'undefined'
            && (window as { zchain?: { isZChain?: boolean } }).zchain?.isZChain === true && (
            <WalletButton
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
              <span>⛓</span>
              <span>ProofPlay Wallet</span>
            </WalletButton>
          )}
          {/* 唯一入口：Monad 钱包（EIP-1193 注入 provider，MetaMask/Rabby/本地
              dev provider 皆可）。切/加 Monad 链（10143）后 personal_sign 登录。
              Starknet 兜底（Ready/Cartridge connector 列表、Ready 安装引导、
              「STRK20 is used for chip buy-in」）已整段移除——买入/出金现在
              只走 L1Bridge.depositNative，留着那条按钮等于给用户一条必失败的路。 */}
          {typeof window !== 'undefined' && isMonadProvider() && (
            <WalletButton
              type="button"
              data-testid="login-monad"
              disabled={monadPending}
              onClick={async () => {
                setMonadPending(true);
                try {
                  await loginWithMonad();
                } finally {
                  setMonadPending(false);
                }
              }}
            >
              <span>⬡</span>
              <span>{t('login_monad-wallet')}</span>
            </WalletButton>
          )}

          {/* 没探到 EIP-1193 provider：给一条明确的安装指引（MetaMask/Rabby），
              不再引导 Starknet 插件。 */}
          {(typeof window === 'undefined' || !isMonadProvider()) && (
            <Note>{t('login_no-wallet')}</Note>
          )}

          {address && (
            <WalletButton type="button" onClick={() => disconnect()}>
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