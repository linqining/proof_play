// =============================================================================
// WalletFundingPanel.tsx — 「往这只钱包转入 MON」这一个动作的面板
//
// 为什么存在：买入腿要求钱包里**已经有** native MON（`L1Bridge.depositNative`
// 连金额带 gas 都从钱包出），而 Privy 的 on-ramp 资产表里根本没有 MON
// （见 docs/MONAD_TESTNET_RUNBOOK.md §4g），我们自己的 `/dev/faucet` 在 release
// 构建里也没注册。结果就是新用户登录后无处充值，只能对着失败的签名弹窗猜。
// 这个面板把两条可行的路放在一起：**把地址亮出来让人转进来**（二维码 + 复制），
// 以及**测试网一键领取**（服务端 `POST /api/funding/testnet-airdrop`，每地址一次）。
//
// 它同时替换掉两个死路：抽屉里那颗 "Shop"（原先只弹 `shop-coming_soon-*` 占位）
// 和地址那一栏——用户要的是"我怎么把钱弄进来"，不是一个 coming soon。
//
// 安全口径：二维码与文本都只编码**会话自己的** checksummed 地址，面板里没有任何
// 金额输入框；领取请求也不带地址参数（服务端只认 JWT 会话里的地址）。地址形状
// 不合法时宁可不画码——扫一段垃圾比没有码更危险。
// =============================================================================

import React, { useCallback, useContext, useEffect, useState } from 'react';
import styled from 'styled-components';
import { QRCodeSVG } from 'qrcode.react';
import { Check, Copy, RefreshCw, Wallet } from 'lucide-react';
import contentContext from '../../context/content/contentContext';
import httpClient from '../../helpers/httpClient';
import { logger } from '../../helpers/logger';
import {
  MONAD_TESTNET_CHAIN_ID_DEC,
  MONAD_TESTNET_CHAIN_PARAMS,
  monadGetBalance,
} from '../../starknet/monadWallet';

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/** 只有合法 EVM 地址才值得被编进二维码；不合法就不画（返回 null）。 */
export function fundingQrValue(address: string | null | undefined): string | null {
  const trimmed = (address ?? '').trim();
  return ADDRESS_RE.test(trimmed) ? trimmed : null;
}

/** wei → MON 文本：整数部分照给，小数最多 4 位，不做浮点乘。 */
export function formatMonWei(wei: bigint): string {
  const neg = wei < 0n;
  const abs = neg ? -wei : wei;
  const whole = abs / 10n ** 18n;
  const frac = (abs % 10n ** 18n) / 10n ** 14n; // 截到 4 位小数
  const fracStr = frac.toString().padStart(4, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${whole.toString()}${fracStr ? `.${fracStr}` : ''}`;
}

/** 领取端点的响应/错误 → 面板状态（纯函数，好测）。 */
export function airdropStateFromError(status: number | undefined, reason?: string): string {
  if (status === 409) return 'claimed';
  if (status === 503) {
    if (reason === 'wrong_network') return 'wrong_network';
    if (reason === 'no_key') return 'no_key';
    if (reason === 'disabled') return 'disabled';
    return 'chain';
  }
  return 'failed';
}

const Stack = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  width: 100%;
`;

const Eyebrow = styled.div`
  font-family: var(--pp-font-heading);
  font-size: 0.66rem;
  font-weight: 600;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--pp-ink-muted);
`;

const QrFrame = styled.div`
  /* 二维码必须落在不透明的白底上并留 quiet zone：直接画在玻璃面上，
     对比度会被背后内容吃掉，扫码成功率骤降。 */
  align-self: center;
  padding: 0.625rem;
  background: #FFFFFF;
  border: 1px solid var(--pp-glass-edge);
  border-radius: var(--pp-radius-lg);
  box-shadow: var(--pp-shadow-card);
  display: grid;
  place-items: center;
`;

const AddressRow = styled.div`
  display: flex;
  align-items: center;
  gap: 0.5rem;
  width: 100%;
`;

const AddressText = styled.code`
  flex: 1;
  min-width: 0;
  font-family: var(--pp-font-mono);
  font-size: 0.72rem;
  line-height: 1.45;
  word-break: break-all;
  color: var(--pp-ink);
`;

const GhostBtn = styled.button`
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  flex-shrink: 0;
  padding: 0.35rem 0.5rem;
  border-radius: var(--pp-radius-md);
  border: 1px solid var(--pp-border);
  background: var(--pp-surface);
  color: var(--pp-ink-soft);
  font-size: 0.7rem;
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
`;

const Note = styled.div`
  font-size: 0.72rem;
  line-height: 1.45;
  color: var(--pp-ink-muted);
`;

const Warn = styled(Note)`
  color: var(--pp-ink-soft);
  border-left: 2px solid var(--pp-primary-300);
  padding-left: 0.55rem;
`;

const BalanceRow = styled.div`
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.5rem;
  font-size: 0.8rem;
  color: var(--pp-ink-soft);

  b {
    font-family: var(--pp-font-mono);
    font-size: 0.95rem;
    color: var(--pp-ink);
  }
`;

const PrimaryBtn = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.45rem;
  width: 100%;
  min-height: 42px;
  padding: 0.6rem 0.8rem;
  border: none;
  border-radius: var(--pp-radius-md);
  background: var(--pp-primary);
  color: #FFFFFF;
  font-family: var(--pp-font-heading);
  font-size: 0.88rem;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color var(--pp-dur-base) var(--pp-ease),
    transform var(--pp-dur-fast) var(--pp-ease);

  &:hover:not(:disabled) {
    background: var(--pp-primary-700);
  }

  &:active:not(:disabled) {
    transform: scale(0.985);
  }

  &:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  &:focus-visible {
    outline: 2px solid var(--pp-primary-700);
    outline-offset: 2px;
  }
`;

const Status = styled.div<{ $tone: 'info' | 'ok' | 'warn' }>`
  font-size: 0.72rem;
  line-height: 1.45;
  color: ${({ $tone }) => ($tone === 'ok'
    ? 'var(--pp-verification-strong)'
    : $tone === 'warn' ? 'var(--pp-danger)' : 'var(--pp-ink-muted)')};
  word-break: break-all;
`;

const Hash = styled.span`
  font-family: var(--pp-font-mono);
  font-size: 0.7rem;
`;

interface WalletFundingPanelProps {
  /** 会话自己的钱包地址；null 时面板只提示登录。 */
  address: string | null | undefined;
  /** 领取成功后要让外层刷新余额/筹码（可选）。 */
  onFunded?: () => void;
}

const WalletFundingPanel: React.FC<WalletFundingPanelProps> = ({ address, onFunded }) => {
  const { getLocalizedString: t } = useContext(contentContext)!;
  const qrValue = fundingQrValue(address);
  const [copied, setCopied] = useState<'idle' | 'ok' | 'failed'>('idle');
  const [balance, setBalance] = useState<bigint | null>(null);
  const [checking, setChecking] = useState(false);
  const [claim, setClaim] = useState<{ state: string; hash?: string } | null>(null);
  const [claiming, setClaiming] = useState(false);

  const refreshBalance = useCallback(async (): Promise<void> => {
    if (!qrValue) return;
    setChecking(true);
    try {
      setBalance(await monadGetBalance(qrValue));
    } catch (e) {
      logger.error('[funding] eth_getBalance failed:', e);
      setBalance(null);
    } finally {
      setChecking(false);
    }
  }, [qrValue]);

  useEffect(() => {
    void refreshBalance();
  }, [refreshBalance]);

  const copy = useCallback(async (): Promise<void> => {
    if (!qrValue) return;
    try {
      await navigator.clipboard.writeText(qrValue);
      setCopied('ok');
    } catch {
      // 非安全上下文 / 用户拒绝授权时 clipboard 直接抛，这里必须让用户知道
      setCopied('failed');
    }
    window.setTimeout(() => setCopied('idle'), 1800);
  }, [qrValue]);

  const claimMon = useCallback(async (): Promise<void> => {
    setClaiming(true);
    setClaim(null);
    try {
      const res = await httpClient.post('/funding/testnet-airdrop', {});
      const data = (res.data ?? {}) as { txHash?: string };
      setClaim({ state: 'sent', hash: data.txHash });
      onFunded?.();
      void refreshBalance();
    } catch (e) {
      const err = e as { response?: { status?: number; data?: { reason?: string } } };
      setClaim({
        state: airdropStateFromError(err.response?.status, err.response?.data?.reason),
      });
      logger.error('[funding] testnet airdrop failed:', e);
    } finally {
      setClaiming(false);
    }
  }, [onFunded, refreshBalance]);

  if (!qrValue) {
    return (
      <Stack data-testid="funding-panel">
        <Eyebrow>{t('fund_eyebrow')}</Eyebrow>
        <Note>{t('fund_no-address')}</Note>
      </Stack>
    );
  }

  const claimLabel = (): string => {
    if (claiming) return t('fund_airdrop_sending');
    return t('fund_airdrop_btn');
  };

  const claimStatus = (): { text: string; tone: 'info' | 'ok' | 'warn' } | null => {
    if (!claim) return null;
    switch (claim.state) {
      case 'sent':
        return {
          text: `${t('fund_airdrop_sent')}${claim.hash ? ` ${claim.hash.slice(0, 14)}…` : ''}`,
          tone: 'ok',
        };
      case 'claimed':
        return { text: t('fund_airdrop_claimed'), tone: 'info' };
      case 'disabled':
      case 'wrong_network':
      case 'no_key':
      case 'chain':
        return { text: t('fund_airdrop_unavailable'), tone: 'warn' };
      default:
        return { text: t('fund_airdrop_failed'), tone: 'warn' };
    }
  };

  const status = claimStatus();

  return (
    <Stack data-testid="funding-panel">
      <Eyebrow>{t('fund_eyebrow')}</Eyebrow>

      <QrFrame>
        <QRCodeSVG
          value={qrValue}
          size={168}
          level="M"
          bgColor="#FFFFFF"
          fgColor="#0F172A"
          aria-label={t('fund_qr_aria')}
          data-testid="funding-qr"
        />
      </QrFrame>

      <AddressRow>
        <AddressText>{qrValue}</AddressText>
        <GhostBtn type="button" onClick={() => void copy()} aria-label={t('fund_copy')}>
          {copied === 'ok' ? <Check size={14} /> : <Copy size={14} />}
          <span>{copied === 'ok' ? t('fund_copied') : t('fund_copy')}</span>
        </GhostBtn>
      </AddressRow>

      <Warn>
        {t('fund_chain-warning')
          .replace('{chainName}', MONAD_TESTNET_CHAIN_PARAMS.chainName)
          .replace('{chainId}', String(MONAD_TESTNET_CHAIN_ID_DEC))}
      </Warn>

      <BalanceRow>
        <span>{t('fund_balance_lbl')}</span>
        <span>
          <b>{balance === null ? '—' : `${formatMonWei(balance)} MON`}</b>
          <GhostBtn
            type="button"
            onClick={() => void refreshBalance()}
            aria-label={t('fund_refresh')}
            style={{ marginLeft: '0.4rem' }}
          >
            <RefreshCw size={12} />
            <span>{checking ? '…' : t('fund_refresh')}</span>
          </GhostBtn>
        </span>
      </BalanceRow>

      <PrimaryBtn
        type="button"
        data-testid="funding-airdrop"
        disabled={claiming || claim?.state === 'sent'}
        onClick={() => void claimMon()}
      >
        <Wallet size={15} />
        <span>{claimLabel()}</span>
      </PrimaryBtn>

      {status && (
        <Status $tone={status.tone} data-testid="funding-status">
          {status.text}
        </Status>
      )}

      <Note>{t('fund_airdrop_note')}</Note>
    </Stack>
  );
};

export default WalletFundingPanel;
