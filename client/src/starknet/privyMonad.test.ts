/**
 * privyMonad 单元测试：Privy 桥的三条不变量。
 *
 * 1) 链常量一致性——privyMonad 刻意不 import monadWallet 的链常量（值导入会
 *    与 monadWallet→privyMonad 的 provider 注册表依赖成初始化环），所以两处
 *    书写的 10143/0x279f 必须由本测试钉死，漂移即红。
 * 2) 未配 appId 时整条 Privy 腿惰性（isPrivyEnabled false）——保证仓库无密钥
 *    也能构建运行，注入钱包路径不受影响。
 * 3) 会话来源 = privy 而 provider 尚未注册时，monadWallet 必须**显式失败**，
 *    绝不静默退回 window.ethereum：那会拿另一条钱包的账户去签买入，资金锁到
 *    错误地址上（本测试用 window.ethereum 摆一个"能成功"的假 provider 来证明
 *    它确实没被用到）。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  MONAD_TESTNET_CHAIN_ID_DEC,
  MONAD_TESTNET_CHAIN_ID_HEX,
  monadGetBalance,
  type Eip1193Provider,
} from './monadWallet';
import {
  MONAD_PROVIDER_SOURCE_KEY,
  MONAD_TESTNET_PRIVY_CHAIN,
  assertMonadChain,
  clearPrivySession,
  isPrivyEnabled,
  monadProviderSource,
  privyAppId,
  privyProvider,
  privyProviderPending,
  subscribePrivyProvider,
  registerPrivyProvider,
  setMonadProviderSource,
} from './privyMonad';

// node 环境无 localStorage：给一个最小实现（本模块只用 getItem/setItem/removeItem）
const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
});

beforeEach(() => {
  store.clear();
  registerPrivyProvider(null);
  vi.unstubAllGlobals();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
  });
});

describe('链常量与 Privy 配置对齐', () => {
  it('privyMonad 自带的 10143/0x279f 与 monadWallet 逐字一致', () => {
    expect(MONAD_TESTNET_PRIVY_CHAIN.id).toBe(MONAD_TESTNET_CHAIN_ID_DEC);
    expect(`0x${MONAD_TESTNET_PRIVY_CHAIN.id.toString(16)}`).toBe(MONAD_TESTNET_CHAIN_ID_HEX);
  });

  it('RPC 端点与 monadWallet 同源（买入与余额读必须打到同一条链）', () => {
    expect(MONAD_TESTNET_PRIVY_CHAIN.rpcUrls.default.http[0]).toBe('https://testnet-rpc.monad.xyz');
  });

  it('assertMonadChain 大小写宽容、错链拒绝', () => {
    expect(() => assertMonadChain(MONAD_TESTNET_CHAIN_ID_HEX)).not.toThrow();
    expect(() => assertMonadChain(MONAD_TESTNET_CHAIN_ID_HEX.toUpperCase())).not.toThrow();
    expect(() => assertMonadChain('0x1')).toThrow(/wrong network/);
  });
});

describe('未配置 appId 时 Privy 整体惰性', () => {
  it('privyAppId/isPrivyEnabled 均为假', () => {
    expect(privyAppId()).toBeNull();
    expect(isPrivyEnabled()).toBe(false);
  });

  it('会话来源默认 injected', () => {
    expect(monadProviderSource()).toBe('injected');
  });
});

describe('privy 会话的 provider 择路（资金安全）', () => {
  it('来源为 privy 且 provider 未注册 → pending 为真', () => {
    setMonadProviderSource('privy');
    expect(monadProviderSource()).toBe('privy');
    expect(privyProviderPending()).toBe(true);
  });

  it('注册后 pending 解除', () => {
    setMonadProviderSource('privy');
    registerPrivyProvider({ request: async () => '0x1' } as Eip1193Provider);
    expect(privyProviderPending()).toBe(false);
  });

  it('provider() 绝不静默退回 window.ethereum', async () => {
    // 摆一个"会成功"的注入 provider：若 monadWallet 退回它，本测试会拿到 7。
    const spy = vi.fn(async () => '0x7');
    vi.stubGlobal('window', { ethereum: { request: spy } as unknown as Eip1193Provider });
    setMonadProviderSource('privy');
    registerPrivyProvider(null);

    await expect(monadGetBalance('0xbcD7eCD68D55ca2536F3F50dcbCB44EDb0d97aA6')).rejects.toThrow(
      /Privy 钱包未就绪/,
    );
    expect(spy).not.toHaveBeenCalled();
  });

  it('clearPrivySession 同时清来源标记（避免半截状态）', () => {
    setMonadProviderSource('privy');
    registerPrivyProvider({ request: async () => '0x1' } as Eip1193Provider);
    clearPrivySession();
    expect(store.has(MONAD_PROVIDER_SOURCE_KEY)).toBe(false);
    expect(monadProviderSource()).toBe('injected');
    expect(privyProviderPending()).toBe(false);
  });

  it('provider 注册会通知订阅者，取消后不再通知（余额胶囊靠这条自愈）', () => {
    const seen: unknown[] = [];
    const off = subscribePrivyProvider((p) => seen.push(p));
    const p = { request: async () => '0x1' } as Eip1193Provider;
    registerPrivyProvider(p);
    expect(seen).toEqual([p]);
    off();
    registerPrivyProvider(null);
    // 取消订阅后那次不得再到达
    expect(seen).toEqual([p]);
  });

  it('订阅者抛错不能掐断其他订阅者，也不能吞掉注册本身', () => {
    const got: unknown[] = [];
    const offBad = subscribePrivyProvider(() => {
      throw new Error('listener blew up');
    });
    const offGood = subscribePrivyProvider((p) => got.push(p));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const p = { request: async () => '0x1' } as Eip1193Provider;
    registerPrivyProvider(p);
    expect(privyProvider()).toBe(p);
    expect(got).toEqual([p]);
    offBad();
    offGood();
    warnSpy.mockRestore();
  });
});
