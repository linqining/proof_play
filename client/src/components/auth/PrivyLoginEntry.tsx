// =============================================================================
// PrivyLoginEntry.tsx — 登录框里的 Privy 嵌入式钱包入口
//
// 只在 isPrivyEnabled()（配了 VITE_PRIVY_APP_ID）时被渲染，因此 usePrivy()
// 一定在 PrivyProvider 之内（React hook 不能条件调用，故独立成组件而不是在
// LoginModal 里 if 判断）。
//
// 交接（handoff）语义：本组件**不做**游戏登录。它只负责
//   Privy 认证 → wallet.getEthereumProvider() → 记会话来源 'privy'
//   → 注册 provider → 调 props.onConnected()（= useAuth.loginWithMonad）。
// 之后 personal_sign 登录、/auth/wallet、买入签名全部复用注入钱包那条既有
// 路径——Privy 在这里只是"另一个 EIP-1193 provider 来源"，不是第二套身份系统。
//
// 「认证通过 ≠ 有钱包」是本组件存在的主因，也是 2026-10-12 实探抓到的缺陷：
// app「SecretPoker」的配置是 embedded_wallet_config.mode =
// "user-controlled-server-wallets-only" 且 create_on_login = "off"（用
// `GET https://auth.privy.io/api/v1/apps/<id>` 现读到的，不是猜的），Privy 的
// 类型注释也明说这种配置下 onComplete 会在「认证成功但没有钱包」时就跑。
// 旧实现只等 `authenticated && ethereumWallet`，于是这条路走到底就是
// 「用户登录成功了，但我们的按钮什么也没发生」——没有提示、没有重试、没有出口
// （实机另一形态是选 Browser Extension 却探不到注入钱包，弹窗直接关掉，同样
// 一声不响）。现在这两条都显式收口：缺钱包就按 SDK 的 createWallet() 补建，
// 任何失败都必须在界面上留一行原因。
// =============================================================================

import React, { useCallback, useEffect, useRef, useState } from 'react';
import styled from 'styled-components';
import {
  useCreateWallet,
  useLogin,
  usePrivy,
  useWallets,
} from '@privy-io/react-auth';
import { WalletButton, WalletGlyph } from './WalletButton';
import { registerPrivyProvider, setMonadProviderSource } from '../../starknet/privyMonad';
import type { Eip1193Provider } from '../../starknet/monadWallet';
import { logger } from '../../helpers/logger';

/**
 * 四条状态文案（缺省时用英文；LoginModal 会按 locale 传覆盖，
 * 与项目既有「缺 key 回落英文」口径一致）。
 */
export interface PrivyEntryStrings {
  /** 认证成功但账号下还没有以太坊钱包：点一下去建。 */
  needWallet: string;
  /** 正在建钱包（Privy 会拉起它自己的用户侧恢复流程，可能要用户设 passcode）。 */
  creating: string;
  /** createWallet 失败。 */
  walletFailed: string;
  /** Privy 登录流程本身失败（含探不到注入钱包那类）。 */
  loginFailed: string;
}

const DEFAULT_STRINGS: PrivyEntryStrings = {
  needWallet: 'Logged in, but no wallet yet — click again to create one.',
  creating: 'Creating your Privy wallet…',
  walletFailed: 'Could not create the Privy wallet. Try again.',
  loginFailed: 'Privy login did not complete. Try again or use your browser wallet.',
};

interface PrivyLoginEntryProps {
  label: string;
  /** 交接完成后要跑的既有登录流程（useAuth.loginWithMonad）。 */
  onConnected: () => void | Promise<void>;
  strings?: Partial<PrivyEntryStrings>;
}

/**
 * Privy SDK 初始化超时的兜底窗口。
 *
 * 实测失败形态（2026-10-12，appId 被 Privy 判 `Invalid Privy app ID`）：
 * SDK 的 appId 校验是 **异步** 的（`GET https://auth.privy.io/api/v1/apps/<id>`
 * 回 400），所以它不会在 render 期抛——`PrivyBootBoundary` 那道闸接不到这类
 * 失败，`ready` 只是**永远不翻 true**。不处理的话登录框里会留一颗
 * 永远点不动的灰按钮：用户不知道为什么不能点，也没有任何出口。
 * 超时即把入口整条摘掉（注入钱包路径不受影响），并把原因写进日志。
 */
const PRIVY_READY_TIMEOUT_MS = 8000;

const Status = styled.div<{ $tone: 'info' | 'error' }>`
  font-size: 0.72rem;
  text-align: center;
  margin-top: 0.3rem;
  line-height: 1.4;
  color: ${({ $tone }) => ($tone === 'error' ? 'var(--pp-danger)' : 'var(--pp-neutral-700)')};
`;

const PrivyLoginEntry: React.FC<PrivyLoginEntryProps> = ({
  label,
  onConnected,
  strings: stringsProp,
}) => {
  const { ready, authenticated } = usePrivy();
  // user.wallet 只是描述符（无方法）；能拿 EIP-1193 provider 的是 useWallets()
  // 返回的 ConnectedWallet（getEthereumProvider 定义在 BaseConnectedEthereumWallet）。
  const { wallets } = useWallets();
  const ethereumWallet = wallets.find((w) => w.type === 'ethereum');
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: 'info' | 'error' } | null>(null);
  /** 一次认证只交接一次，避免 user/wallet 对象引用变化触发重复登录。 */
  const handedRef = useRef(false);
  /** createWallet 重入闸：Privy 的建钱包是异步弹自己的 UI，点两下会开两层。 */
  const creatingRef = useRef(false);
  const t: PrivyEntryStrings = { ...DEFAULT_STRINGS, ...stringsProp };

  // ready 一直不来 → 判定 Privy 不可用（appId 无效 / 网络被挡 / app 未开通）。
  useEffect(() => {
    if (ready) return;
    const timer = setTimeout(() => {
      logger.warn(
        `[Privy] SDK ${PRIVY_READY_TIMEOUT_MS}ms 内未 ready（appId 无效或初始化被挡），已隐藏嵌入式钱包入口`,
      );
      setUnavailable(true);
    }, PRIVY_READY_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [ready]);

  const handoff = useCallback(async (): Promise<void> => {
    if (!ethereumWallet) {
      // 不再是"记一行日志就完了"：这条正是 createOnLogin='off' 下的正常形态，
      // 必须让用户看得见并给出下一步（见文件头注）。
      logger.warn('[Privy] authenticated but no connected wallet');
      setNotice({ text: t.needWallet, tone: 'info' });
      setBusy(false);
      return;
    }
    const p = await ethereumWallet.getEthereumProvider();
    setMonadProviderSource('privy');
    registerPrivyProvider(p as unknown as Eip1193Provider);
    setNotice(null);
    await onConnected();
  }, [ethereumWallet, onConnected, t.needWallet]);

  const { createWallet } = useCreateWallet();

  /**
   * 认证成功但没有钱包 → 用 SDK 建第一只（HD index 0）。
   * `user-controlled-server-wallets-only` 模式下 Privy 会自己拉起用户侧
   * passcode/恢复流程，所以这里只负责发起、防重入、和把失败摊到界面上。
   */
  const ensureWallet = useCallback(async (): Promise<void> => {
    if (creatingRef.current) return;
    creatingRef.current = true;
    setBusy(true);
    setNotice({ text: t.creating, tone: 'info' });
    try {
      const w = await createWallet();
      logger.log(`[Privy] embedded wallet created: ${w?.address ?? '<none>'}`);
      // 钱包进 useWallets() 后，下面的 effect 会接手交接。
      setNotice(null);
    } catch (e) {
      logger.error('[Privy] createWallet failed:', e);
      setNotice({ text: t.walletFailed, tone: 'error' });
    } finally {
      creatingRef.current = false;
      setBusy(false);
    }
  }, [createWallet, t.creating, t.walletFailed]);

  // 登录回调必须走 useLogin：usePrivy().login 不接受 onComplete/onError，
  // 失败就只能靠用户自己发现（SDK 的 PrivyEvents['login'] 就是这两个回调）。
  //
  // onComplete 里**不读** ethereumWallet：SDK 可能把这一帧的回调闭包定存下来，
  // 于是"钱包其实已经存在"会被看成不存在，进而对白烧一只钱包报错。改成置一个
  // 旗子，交给下面的 effect 用**当帧**的 authenticated/ethereumWallet 判断。
  const [loginSettled, setLoginSettled] = useState(false);
  const { login } = useLogin({
    onComplete: () => setLoginSettled(true),
    onError: (error) => {
      // error 而不是 warn：logger 的 warn 只在 DEV 打印（helpers/logger.ts:5），
      // 于是线上构建里 Privy 登录失败**一行日志都不留**。2026-10-14 apex 实测
      // 就是这个形态：Privy 的 /api/v1/passwordless/init 回 403
      // `{"error":"Origin not allowed"}`（app 的 allowed_domains 只有
      // localhost:5174），界面上只有一句 "Something went wrong"，控制台只有裸的
      // 403——不打开 Network 面板根本看不出是域名白名单没配。
      logger.error('[Privy] login error:', error);
      setNotice({ text: t.loginFailed, tone: 'error' });
    },
  });

  // 认证好了但没有以太坊钱包（createOnLogin='off' 的正常形态）：只提示，
  // 不自动弹 Privy 的建钱包/设 passcode 流程——那是一道要用户输入密码的弹窗，
  // 登录刚结束就顶上去很侵入。用户再点一次按钮即进入 ensureWallet。
  useEffect(() => {
    if (!loginSettled) return;
    setLoginSettled(false);
    if (!authenticated || ethereumWallet) return;
    setNotice({ text: t.needWallet, tone: 'info' });
  }, [loginSettled, authenticated, ethereumWallet, t.needWallet]);

  /** 交接一次：置幂等门、跑 handoff、失败必须留一行原因。 */
  const run = useCallback((): void => {
    if (handedRef.current) return;
    handedRef.current = true;
    setBusy(true);
    void handoff()
      .catch((e) => {
        logger.error('[Privy] handoff failed:', e);
        setNotice({ text: t.loginFailed, tone: 'error' });
        handedRef.current = false;
      })
      .finally(() => setBusy(false));
  }, [handoff, t.loginFailed]);

  // Privy 自带弹窗登录成功、钱包连上后走这里（onClick 只负责把弹窗开起来）。
  useEffect(() => {
    if (!authenticated || !ethereumWallet) return;
    run();
  }, [authenticated, ethereumWallet, run]);

  const onClick = (): void => {
    if (authenticated && !ethereumWallet) {
      // 已经登进来了：别再开一次登录弹窗，直接补建钱包。
      void ensureWallet();
      return;
    }
    if (authenticated && ethereumWallet) {
      // 登进来了且钱包在（例如上一轮交接失败过）：重试交接，不再拉 Privy 弹窗。
      run();
      return;
    }
    handedRef.current = false;
    setNotice(null);
    login();
  };

  if (unavailable) return null;

  return (
    <>
      <WalletButton
        $tone="primary"
        type="button"
        data-testid="login-privy"
        disabled={!ready || busy}
        onClick={onClick}
      >
        <WalletGlyph kind="privy" />
        <span>{busy ? '…' : label}</span>
      </WalletButton>
      {notice && (
        <Status $tone={notice.tone} data-testid="login-privy-status">
          {notice.text}
        </Status>
      )}
    </>
  );
};

export default PrivyLoginEntry;
