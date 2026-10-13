// =============================================================================
// privyLoginEntry.test.tsx — Privy → monadWallet 的交接语义
//
// PrivyLoginEntry 的口径是「只做 provider 交接，不做第二套身份系统」：
//   Privy 认证 → wallet.getEthereumProvider() → 会话来源记 'privy'
//   → 注册 provider → 调 onConnected()（= useAuth.loginWithMonad）。
// 这里验的是交接的三件实事，外加「一次认证只交接一次」的幂等门——
// 重复登录会重复签 personal_sign、重复打 /auth/wallet，牌桌上就是抖动。
// =============================================================================

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({
  privy: {
    ready: true,
    authenticated: false,
  },
  wallets: [] as unknown[],
  // 2026-10-12 起，登录走 useLogin（能接 onComplete/onError），建钱包走
  // useCreateWallet——两个都必须能从测试里驱动。
  login: (null as unknown) as (...a: unknown[]) => void,
  loginCb: null as null | { onComplete?: () => void; onError?: (e: unknown) => void },
  createWallet: (null as unknown) as () => Promise<unknown>,
  createCalls: 0,
}));

vi.mock('@privy-io/react-auth', () => ({
  usePrivy: () => h.privy,
  useWallets: () => ({ wallets: h.wallets }),
  useLogin: (cb: { onComplete?: () => void; onError?: (e: unknown) => void }) => {
    h.loginCb = cb;
    return { login: h.login };
  },
  useCreateWallet: () => ({
    createWallet: async () => {
      h.createCalls += 1;
      return h.createWallet();
    },
  }),
}));

// WalletButton 自 2026-10-14 起住在自己的文件里（原先从 LoginModal export，
// 于是两个组件互相 import 成环）。单测只关心交接，把按钮换成最小壳子，
// 避免把主题/Provider 树整棵拖进来。
vi.mock('./WalletButton', async () => {
  const ReactLib = await import('react');
  const stub = (props: Record<string, unknown>) =>
    ReactLib.createElement('button', {
      'data-testid': props['data-testid'] as string,
      type: 'button',
      disabled: props.disabled as boolean,
      onClick: props.onClick as () => void,
    }, props.children as React.ReactNode);
  return {
    WalletButton: stub,
    WalletGlyph: () => ReactLib.createElement('span', { 'data-glyph': 'stub' }),
  };
});

import PrivyLoginEntry from './PrivyLoginEntry';
import {
  clearPrivySession,
  monadProviderSource,
  privyProvider,
  setMonadProviderSource,
} from '../../starknet/privyMonad';
import type { Eip1193Provider } from '../../starknet/monadWallet';

/** 微任务/Effect 刷一次：交接是 async 的，断言前先让它落地。 */
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function makeWallet(registered: Eip1193Provider) {
  return {
    type: 'ethereum',
    getEthereumProvider: vi.fn(async () => registered),
  };
}

describe('PrivyLoginEntry', () => {
  beforeEach(() => {
    clearPrivySession();
    setMonadProviderSource('injected');
    h.privy.ready = true;
    h.privy.authenticated = false;
    h.login = vi.fn();
    h.loginCb = null;
    h.createCalls = 0;
    h.createWallet = vi.fn(async () => ({ address: '0x0000000000000000000000000000000000000001' }));
    h.wallets = [];
  });

  afterEach(() => {
    cleanup();
  });

  it('已认证且有以太坊钱包：自动交接 = 来源置 privy + 注册 provider + 调 onConnected，且只做一次', async () => {
    const provider: Eip1193Provider = { request: async () => '0x279f' };
    const wallet = makeWallet(provider);
    h.privy.authenticated = true;
    h.wallets = [wallet];
    const onConnected = vi.fn(async () => undefined);

    const tree = <PrivyLoginEntry label="Privy 钱包" onConnected={onConnected} />;
    const { rerender } = render(tree);

    await waitFor(() => expect(onConnected).toHaveBeenCalledTimes(1));
    expect(wallet.getEthereumProvider).toHaveBeenCalledTimes(1);
    expect(monadProviderSource()).toBe('privy');
    expect(privyProvider()).toBe(provider);

    // wallets 数组换了引用（Privy 每次渲染给新对象）也不能二次交接：
    // 重复登录 = 重复 personal_sign + 重复打 /auth/wallet，牌桌上就是抖动。
    // 注意必须给**新元素对象**再 rerender——同一个 element 引用 React 会直接
    // 复用，等于没重渲染，这条幂等断言就成了假绿（2026-10-12 实测踩到）。
    const second = makeWallet(provider);
    h.wallets = [second];
    rerender(<PrivyLoginEntry label="Privy 钱包" onConnected={onConnected} />);
    await flush();
    expect(onConnected).toHaveBeenCalledTimes(1);
    expect(second.getEthereumProvider).not.toHaveBeenCalled();
  });

  it('未认证：点击只开 Privy 登录弹窗，不注册 provider、不置 privy 会话', () => {
    const onConnected = vi.fn();
    render(<PrivyLoginEntry label="Privy 钱包" onConnected={onConnected} />);
    fireEvent.click(screen.getByTestId('login-privy'));
    expect(h.login).toHaveBeenCalledTimes(1);
    expect(onConnected).not.toHaveBeenCalled();
    expect(privyProvider()).toBe(null);
    // 资金安全：来源不能是 privy，否则 monadWallet 会拒绝用 window.ethereum
    expect(monadProviderSource()).toBe('injected');
  });

  it('已认证但钱包还没连上：不交接，点击改成「建钱包」而不是再开一次登录弹窗', async () => {
    // 口径变更（2026-10-12）：app 的 embedded_wallet_config.create_on_login = 'off'
    // 意味着「认证成功但没有钱包」是正常终态。旧实现在这里回去调 login()，
    // 用户看到的就是「登录成功了，但按钮什么也没发生」——现在点击必须走
    // useCreateWallet，且不重复拉登录弹窗。
    h.privy.authenticated = true;
    h.wallets = [{ type: 'solana', getEthereumProvider: undefined }];
    const onConnected = vi.fn();
    render(<PrivyLoginEntry label="Privy 钱包" onConnected={onConnected} />);
    fireEvent.click(screen.getByTestId('login-privy'));
    await flush();
    expect(onConnected).not.toHaveBeenCalled();
    expect(privyProvider()).toBe(null);
    expect(h.createCalls).toBe(1);
    expect(h.login).not.toHaveBeenCalled();
  });

  it('登录完成但没有钱包：提示「再点一次创建」，不自动弹 Privy 的 passcode 流程', async () => {
    h.privy.authenticated = true;
    h.wallets = [];
    render(
      <PrivyLoginEntry
        label="Privy 钱包"
        onConnected={vi.fn()}
        strings={{ needWallet: 'NEED_WALLET', creating: 'CREATING' }}
      />,
    );
    // Privy 的 onComplete 由 SDK 调用：测试里直接触发它登记的回调
    h.loginCb?.onComplete?.();
    await flush();
    expect(screen.getByTestId('login-privy-status').textContent).toBe('NEED_WALLET');
    // 提示归提示，不许替用户拉起建钱包 UI（那道弹窗要用户设 passcode）
    expect(h.createCalls).toBe(0);
  });

  it('建钱包成功后钱包出现：自动完成交接', async () => {
    const provider: Eip1193Provider = { request: async () => '0x279f' };
    h.privy.authenticated = true;
    h.wallets = [];
    const onConnected = vi.fn(async () => undefined);
    const { rerender } = render(
      <PrivyLoginEntry
        label="Privy 钱包"
        onConnected={onConnected}
        strings={{ creating: 'CREATING' }}
      />,
    );
    fireEvent.click(screen.getByTestId('login-privy'));
    await flush();
    expect(h.createCalls).toBe(1);

    // Privy 建完钱包会把它塞进 useWallets()：给新钱包再渲染一次
    h.wallets = [makeWallet(provider)];
    rerender(
      <PrivyLoginEntry
        label="Privy 钱包"
        onConnected={onConnected}
        strings={{ creating: 'CREATING' }}
      />,
    );
    await waitFor(() => expect(onConnected).toHaveBeenCalledTimes(1));
    expect(monadProviderSource()).toBe('privy');
    expect(privyProvider()).toBe(provider);
    expect(screen.queryByTestId('login-privy-status')).toBeNull();
  });

  it('建钱包失败：界面上必须留一行原因，不能静默回到「按了没反应」', async () => {
    h.privy.authenticated = true;
    h.wallets = [];
    h.createWallet = async () => {
      throw new Error('wallet creation not enabled');
    };
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(
      <PrivyLoginEntry
        label="Privy 钱包"
        onConnected={vi.fn()}
        strings={{ walletFailed: 'WALLET_FAILED' }}
      />,
    );
    fireEvent.click(screen.getByTestId('login-privy'));
    await waitFor(() =>
      expect(screen.getByTestId('login-privy-status').textContent).toBe('WALLET_FAILED'),
    );
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it('登录流程报错：界面留原因，日志留痕迹（warn 在生产构建里会被 logger 丢掉）', async () => {
    render(
      <PrivyLoginEntry
        label="Privy 钱包"
        onConnected={vi.fn()}
        strings={{ loginFailed: 'LOGIN_FAILED' }}
      />,
    );
    // 实测形态一：Privy 弹窗选 Browser Extension 却 `Detected injected providers: []`，
    // SDK 关弹窗、界面无声——必须由 onError 给出可见出口。
    // 实测形态二（2026-10-14 apex）：邮箱登录 403 `Origin not allowed`，Privy 只显
    // 示 "Something went wrong"。当时 onError 用的是 logger.warn，而 logger.warn 只在
    // DEV 打印，线上控制台一行痕迹都没有，排查只能靠开 Network 面板猜。
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    h.loginCb?.onError?.('Origin not allowed');
    await flush();
    expect(screen.getByTestId('login-privy-status').textContent).toBe('LOGIN_FAILED');
    // SDK 给的原因必须进 console.error（唯一会打进生产构建的那条道）
    expect(errSpy.mock.calls.flat().map(String).join(' ')).toContain('Origin not allowed');
    expect(warnSpy).not.toHaveBeenCalled();
    errSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it('建钱包防重入：连点两次只发一次 createWallet', async () => {
    let release: (() => void) | null = null;
    h.privy.authenticated = true;
    h.wallets = [];
    h.createWallet = () =>
      new Promise((resolve) => {
        release = () => resolve({ address: '0x0000000000000000000000000000000000000002' });
      });
    render(<PrivyLoginEntry label="Privy 钱包" onConnected={vi.fn()} />);
    const btn = screen.getByTestId('login-privy');
    fireEvent.click(btn);
    fireEvent.click(btn);
    await flush();
    expect(h.createCalls).toBe(1);
    // 放掉挂起的 promise，避免下一个用例看到未落地的异步
    (release as unknown as () => void)?.();
    await flush();
  });

  it('Privy 还在初始化（ready=false）：按钮禁用，点不出第二套登录', () => {
    h.privy.ready = false;
    const onConnected = vi.fn();
    render(<PrivyLoginEntry label="Privy 钱包" onConnected={onConnected} />);
    const btn = screen.getByTestId('login-privy') as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(onConnected).not.toHaveBeenCalled();
  });

  it('交接失败（getEthereumProvider 抛错）：不留下 privy 会话指向空 provider', async () => {
    h.privy.authenticated = true;
    h.wallets = [{ type: 'ethereum', getEthereumProvider: vi.fn(async () => { throw new Error('privy down'); }) }];
    const onConnected = vi.fn();
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(<PrivyLoginEntry label="Privy 钱包" onConnected={onConnected} />);

    await waitFor(() => expect(errSpy).toHaveBeenCalled());
    expect(onConnected).not.toHaveBeenCalled();
    expect(privyProvider()).toBe(null);
    // 交接半途失败时，会话来源必须还指向注入钱包那一腿——否则会留下
    // 「privy 会话 + 空 provider」，买入直接显式失败（见 privyMonad.test.ts）。
    expect(monadProviderSource()).toBe('injected');
    errSpy.mockRestore();
  });

  it('ready 永远不来（appId 被 Privy 判无效）：超时后整条入口摘掉，不留死灰按钮', async () => {
    // 实测形态：auth.privy.io/api/v1/apps/<id> 回 400 `Invalid Privy app ID`
    // 是异步失败，不抛在 render 期 → boundary 接不到，只有 ready 一直 false。
    const { act } = await import('@testing-library/react');
    vi.useFakeTimers();
    try {
      h.privy.ready = false;
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      render(<PrivyLoginEntry label="Privy 钱包" onConnected={vi.fn()} />);
      expect(screen.getByTestId('login-privy')).toBeTruthy();
      act(() => { vi.advanceTimersByTime(9000); });
      expect(screen.queryByTestId('login-privy')).toBeNull();
      expect(warnSpy.mock.calls.some((c) => /未 ready/.test(String(c[0])))).toBe(true);
      warnSpy.mockRestore();
    } finally {
      vi.useRealTimers();
    }
  });

  it('SDK 在超时窗口内 ready：入口保留（不得把慢启动误判成不可用）', async () => {
    const { act } = await import('@testing-library/react');
    vi.useFakeTimers();
    try {
      h.privy.ready = false;
      const onConnected = vi.fn();
      const { rerender } = render(<PrivyLoginEntry label="Privy 钱包" onConnected={onConnected} />);
      act(() => { vi.advanceTimersByTime(3000); });
      h.privy.ready = true;
      // 必须给**新的元素对象**：同一个 element 引用再 render 一次 React 会直接
      // 复用，Effect 不会重跑，超时定时器也不会被清（这一条本身就是教训）。
      rerender(<PrivyLoginEntry label="Privy 钱包" onConnected={onConnected} />);
      act(() => { vi.advanceTimersByTime(9000); });
      expect(screen.getByTestId('login-privy')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});
