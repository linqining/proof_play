// =============================================================================
// PrivyProviderShell.tsx — 仅在配置了 VITE_PRIVY_APP_ID 时挂 PrivyProvider
//
// 未配置时**原样返回 children**：不引入 Privy 的弹窗/iframe/react-query 状态，
// 构建产物里也没有 Privy 运行时路径被触达，注入钱包（MetaMask/Rabby/dev anvil
// 代理）流程与接入 Privy 之前逐字一致。这是"Privy 是新增连接器而非替换"的落点。
//
// 放在 QueryClientProvider 之内：Privy SDK 内部用 react-query，共用外层 client
// 可避免两套缓存实例互相看不见（登录态变化 → 余额轮询要能立刻失效）。
// =============================================================================

import React, { useEffect, useRef } from 'react';
import { PrivyProvider, usePrivy, useWallets } from '@privy-io/react-auth';
import { logger } from '../../helpers/logger';
import {
  MONAD_TESTNET_PRIVY_CHAIN,
  clearPrivySession,
  monadProviderSource,
  privyAppId,
  registerPrivyProvider,
  setPrivyMounted,
} from '../../starknet/privyMonad';
import type { Eip1193Provider } from '../../starknet/monadWallet';

interface PrivyProviderShellProps {
  children: React.ReactNode;
}

/**
 * Privy app id 形状（第一道闸：明显不对就别挂）。
 *
 * 实测口径（2026-10-12 逐个 `GET https://auth.privy.io/api/v1/apps/<id>` 验过）：
 * Privy 的 app id 是 20+ 位小写字母数字串，**不带** `app_` 前缀、也**不是**
 * 十六进制——本项目用的是 `cmv46pe7o011a0fkz5epp2o0i`（app 名 SecretPoker，HTTP 200），
 * 而 `cmq0t20xx0c6oiq018z2l77lq` 回 400 `missing_or_invalid_privy_app_id`（别用它）。
 * 我先前写的 `^app_[0-9a-f]{16,}$` 是按"看着像 dashboard 格式"想当然来的，
 * 会把真 id 判非法 → Privy 整体惰性、登录框里根本没有嵌入式按钮
 * （比白屏更隐蔽：一切"正常"，只是功能静默缺席）。
 *
 * 这里只做长度/字符集的门（挡住空串、占位符、带空格或换行的粘贴事故）；
 * 真正的兜底是下面的 PrivyBootBoundary —— appId 无效时 SDK 在 render 期抛，
 * boundary 退回无 Privy 子树（2026-10-11 实测白屏事故）。
 */
const PRIVY_APP_ID_RE = /^[A-Za-z0-9_-]{20,64}$/;

interface BootBoundaryState {
  failed: boolean;
}

/** Privy 挂载期抛错时退回"无 Privy"子树（注入钱包路径继续可用）。 */
class PrivyBootBoundary extends React.Component<
  { children: React.ReactNode; fallback: React.ReactNode },
  BootBoundaryState
> {
  state: BootBoundaryState = { failed: false };

  static getDerivedStateFromError(): BootBoundaryState {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    setPrivyMounted(false);
    logger.error('[Privy] PrivyProvider 挂载失败，已退回注入钱包路径：', error);
  }

  render(): React.ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/**
 * 会话来源对账（常驻，渲染 null）。
 *
 * 这一条管的是「来源=privy，但 Privy 侧已经没有认证用户」的半截状态（登出 /
 * token 过期 / 换了 app）：provider 注册表是内存态，于是每次刷新都是
 * 「来源=privy + provider=null」，`monadWallet.provider()` 按 fail-closed 设计
 * **必然抛**（不能悄悄退回 window.ethereum：用错账户会把买入锁进别人的地址，
 * 见 privyMonad.ts:127-133）——余额每帧报错、买入/出金全灭，而界面上没有任何出口。
 * 既然 Privy 自己都说没有用户，这个来源标记就是死状态：清掉它，交回注入钱包腿。
 *
 * 2026-10-12 实机抓到的那次事故**不是**这一条（那次 Privy 仍认证，`privy:token`
 * 还在，是"刷新后没人重注册 provider"，由上面的 PrivySessionBridge 收口）。
 * 这条覆盖的是它的补集，条件必须窄：Privy 仍认证时清来源 = 把钱路悄悄换到
 * 另一个账户，正是原 fail-closed 要挡的窗口。
 */
const PrivySessionReconciler: React.FC = () => {
  const { ready, authenticated } = usePrivy();
  useEffect(() => {
    if (!ready || authenticated) return;
    if (monadProviderSource() !== 'privy') return;
    logger.warn(
      '[Privy] 会话来源记的是 privy，但 Privy 已无认证用户 —— 清掉来源标记，交回注入钱包腿',
    );
    clearPrivySession();
  }, [ready, authenticated]);
  return null;
};

/**
 * 刷新后的 provider 重注册桥（常驻，渲染 null）。
 *
 * 实测缺口（2026-10-12，浏览器里真跑出来的）：Privy 登录成功后 localStorage 有
 * `privy:token/refresh_token/connections`（连接地址就是当时那个钱包），我们的来源
 * 标记也写成了 'privy'；但 provider 注册表 `privyEip1193` 是**内存态**，刷新即空。
 * 当时唯一的重注册入口在 PrivyLoginEntry 里——它只在登录弹窗打开时才挂载，于是
 * 「刷新后不重开登录框」= 永远停在「来源=privy + provider=null」，
 * `monadWallet.provider()` 每次必抛：Navbar 余额每帧报 `Privy 钱包未就绪`，
 * 买入/出金全灭，而且这条状态 Privy 自己认为是登录着的，连对账门都不会清。
 * privyMonad.ts:129 那句注释里写的「需要 PrivyBridge 重新注册」——组件此前不存在。
 *
 * 只做重注册，不替用户做游戏登录（`loginWithMonad` 要 personal_sign，
 * 自动签等于替用户按按钮）：会话还在，补上 provider 这条腿，钱路就通。
 */
const PrivySessionBridge: React.FC = () => {
  const { ready, authenticated } = usePrivy();
  const { wallets } = useWallets();
  /** 只注册一次；失败时放开，让 wallets 引用变化能重试。 */
  const doneRef = useRef(false);

  useEffect(() => {
    if (!ready || !authenticated || doneRef.current) return;
    // 注入钱包会话（来源不是 privy）不能碰：把 window.ethereum 塞进 privy 槽位
    // 会让两处 provider 口径分叉，而 monadWallet 是按来源选腿的。
    if (monadProviderSource() !== 'privy') return;
    const wallet = wallets.find((w) => w.type === 'ethereum');
    if (!wallet) return;
    doneRef.current = true;
    void (async () => {
      try {
        const p = await wallet.getEthereumProvider();
        registerPrivyProvider(p as unknown as Eip1193Provider);
        logger.log('[Privy] 刷新后 provider 已重新注册，Monad 钱路恢复');
      } catch (e) {
        doneRef.current = false;
        logger.warn('[Privy] 刷新后重新注册 provider 失败（下次 wallets 变化会重试）：', e);
      }
    })();
  }, [ready, authenticated, wallets]);

  return null;
};

const PrivyProviderShell: React.FC<PrivyProviderShellProps> = ({ children }) => {
  const appId = privyAppId();
  if (!appId || !PRIVY_APP_ID_RE.test(appId)) {
    setPrivyMounted(false);
    return <>{children}</>;
  }
  setPrivyMounted(true);

  return (
    <PrivyBootBoundary fallback={children}>
      <PrivyProvider
        appId={appId}
        config={{
          // 只支持 Monad 测试网：supportedChains 是 Privy 的护栏——不在表内的链，
          // sendTransaction/switchChain 直接抛错（d.ts 注释实证）。defaultChain
          // 决定嵌入式钱包初始化落网，必须显式给，否则嵌入式钱包会落在 Privy 的
          // 默认链（Ethereum）上，买入会打到错误网络。
          supportedChains: [MONAD_TESTNET_PRIVY_CHAIN as never],
          defaultChain: MONAD_TESTNET_PRIVY_CHAIN as never,
          // 嵌入式钱包的签名/交易确认浮层关掉：牌桌抬头与买入弹层是自有 UI，
          // 重叠会挡住点击（Cartridge #controller 覆盖层的前车之鉴）。
          embeddedWallets: { showWalletUIs: false },
          /**
           * Privy 自己那层弹窗的配色（邮箱/钱包二选一那一屏）。
           *
           * 能改的就这些：本 SDK 版本（react-auth 3.48.1）的 `appearance` 只有
           * theme / accentColor / logo / landingHeader / loginMessage /
           * showWalletLoginFirst / walletList / walletChainType / loginOrder /
           * textLocalization / termsAndConditionsUrl / privacyPolicyUrl，
           * **没有 overrideStyles，也没有 fonts/borderRadius**（d.ts 与 dist 里
           * grep 均 0 命中）——所以第三方弹窗只能"配色对齐"，做不到像素级贴合。
           *
           * 以前写死 `theme: 'dark'`，于是全站是冰蓝浅玻璃，唯独这道弹窗是深藏青
           * （用户报"和主题不匹配"）。`theme` 除 'light'|'dark' 外还收 HexColor
           * （d.ts 第 1677 行），但我们用 'light' 让 Privy 自己保证前景/背景对比度，
           * 而不是给一个自定义底色把它的文字对比一起弄坏。
           */
          appearance: {
            theme: 'light',
            // 与设计 token --pp-primary / --primary 同值；覆盖控制台侧的 accent_color
            accentColor: '#3B82F6',
          },
        }}
      >
        {children}
        <PrivySessionBridge />
        <PrivySessionReconciler />
      </PrivyProvider>
    </PrivyBootBoundary>
  );
};

export default PrivyProviderShell;
