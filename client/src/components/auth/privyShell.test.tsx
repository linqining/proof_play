// =============================================================================
// privyShell.test.tsx — PrivyProviderShell 的「可选增强不得打死主流程」回归
//
// 钉住 2026-10-11 线上实测的那个缺陷：appId 无效时真实的 PrivyProvider 在
// render 期直接抛，React 卸载整棵树 → 全站白屏。修复是两道闸：
//   1) appId 形状明显不对（长度/字符集）→ 根本不构造 PrivyProvider；
//   2) 构造了仍在 render 期抛 → PrivyBootBoundary 兜住，退回注入钱包子树。
// 这里用假 PrivyProvider 把两条路径都跑成真断言（不依赖真实 SDK 行为）。
//
// 第二道闸的存在理由就是第一道闸必然漏：2026-10-12 我按"app_ + hex"写的形状
// 门把用户真实 appId（小写字母数字、无前缀）判成非法 → 嵌入式按钮静默消失。
// 所以这里既测"占位符必须被挡"，也测"真实格式必须放行"。
// =============================================================================

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// 形状与真实 Privy app id 一致（25 位小写字母数字，含 z 这类非 hex 字符），
// 值是**编的**：真实的 appId 在 client/.env.development.local（已 gitignore），
// 而且别把仓库里任何一个字符串当成"能用的 id"——2026-10-12 实测
// `cmq0t20xx0c6oiq018z2l77lq` 被 Privy 判 400 missing_or_invalid_privy_app_id，
// 形状门只管格式，有效性只有 `GET auth.privy.io/api/v1/apps/<id>` 说了算。
const GOOD_APP_ID = 'cmzzzzzzzzzzzzzzzzzzzzzzz';
const BOOM_APP_ID = 'cmdeadbeefdeadbeefdeadbeef';

const h = vi.hoisted(() => ({
  constructed: [] as Array<{ appId: string; config: Record<string, unknown> }>,
  // PrivySessionReconciler / PrivySessionBridge 读这三样决定动作
  privy: { ready: true, authenticated: false },
  wallets: [] as Array<{ type: string; getEthereumProvider: () => Promise<unknown> }>,
  registered: [] as unknown[],
}));

vi.mock('@privy-io/react-auth', async () => {
  const ReactLib = await import('react');
  const PrivyProvider = (props: {
    appId: string;
    config: Record<string, unknown>;
    children?: React.ReactNode;
  }) => {
    h.constructed.push({ appId: props.appId, config: props.config });
    if (props.appId === BOOM_APP_ID) {
      throw new Error('Privy boot failure (simulated: invalid app id)');
    }
    return ReactLib.createElement('div', { 'data-testid': 'privy-root' }, props.children);
  };
  return {
    PrivyProvider,
    usePrivy: () => h.privy,
    useWallets: () => ({ wallets: h.wallets }),
  };
});

// mock 之后再引被测件（vitest 会把 vi.mock 提到 import 之前执行）
import PrivyProviderShell from './PrivyProviderShell';
import {
  clearPrivySession,
  isPrivyMounted,
  monadProviderSource,
  privyAppId,
  privyProvider,
  setMonadProviderSource,
} from '../../starknet/privyMonad';

function mount(appId: string | undefined): void {
  vi.stubEnv('VITE_PRIVY_APP_ID', appId ?? '');
  render(
    <PrivyProviderShell>
      <p>app-tree</p>
    </PrivyProviderShell>,
  );
}

describe('PrivyProviderShell', () => {
  beforeEach(() => {
    h.constructed.length = 0;
    h.privy.ready = true;
    h.privy.authenticated = false;
    h.wallets = [];
    clearPrivySession();
    setMonadProviderSource('injected');
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    setMonadProviderSource('injected');
  });

  it('未配置 appId：不构造 PrivyProvider，children 原样渲染，isPrivyMounted=false', () => {
    mount(undefined);
    expect(privyAppId()).toBe(null);
    expect(h.constructed).toHaveLength(0);
    expect(screen.queryByTestId('privy-root')).toBeNull();
    expect(screen.getByText('app-tree')).toBeTruthy();
    expect(isPrivyMounted()).toBe(false);
  });

  it('appId 明显不对（占位符/含空白/超长）：同样不构造——第一道闸', () => {
    for (const bad of ['app_changeme', '   ', 'x'.repeat(100), 'cmq0t20 xx0c6oiq']) {
      mount(bad);
      expect(h.constructed, `appId=${JSON.stringify(bad)}`).toHaveLength(0);
      expect(isPrivyMounted()).toBe(false);
      expect(screen.getByText('app-tree')).toBeTruthy();
      cleanup();
    }
  });

  it('真实格式的 appId（小写字母数字、无 app_ 前缀、含非 hex 字符）必须放行', () => {
    // 回归 2026-10-12 的自我伤害：^app_[0-9a-f]{16,}$ 把真 id 判非法，
    // 结果是"什么都不发生"而不是报错——嵌入式钱包永远不会出现且无人知晓。
    expect(GOOD_APP_ID).toMatch(/^[A-Za-z0-9_-]{20,64}$/);
    mount(GOOD_APP_ID);
    expect(h.constructed).toHaveLength(1);
    expect(isPrivyMounted()).toBe(true);
  });

  it('合法 appId：构造 PrivyProvider，且链配置锁定 Monad 测试网 10143', () => {
    mount(GOOD_APP_ID);
    expect(h.constructed).toHaveLength(1);
    const { appId, config } = h.constructed[0];
    expect(appId).toBe(GOOD_APP_ID);
    const supported = config.supportedChains as Array<{ id: number; rpcUrls: Record<string, { http: string[] }> }>;
    expect(supported).toHaveLength(1);
    expect(supported[0].id).toBe(10143);
    // 与 monadWallet 同一 RPC 端点：两处书写必须是同一个网络
    expect(supported[0].rpcUrls.default.http[0]).toBe('https://testnet-rpc.monad.xyz');
    expect((config.defaultChain as { id: number }).id).toBe(10143);
    expect((config.embeddedWallets as { showWalletUIs: boolean }).showWalletUIs).toBe(false);
    expect(screen.getByTestId('privy-root')).toBeTruthy();
    expect(screen.getByText('app-tree')).toBeTruthy();
    expect(isPrivyMounted()).toBe(true);
  });

  it('Privy 自带弹窗的配色跟全站主题走：light + 主色蓝（不许退回 dark）', () => {
    // 用户报："priv 的弹窗和主题不匹配"。全站是冰蓝浅玻璃，唯独这道第三方弹窗
    // 深藏青——因为 config 里写死 theme: 'dark'。本 SDK（react-auth 3.48.1）的
    // appearance 只有 theme/accentColor/logo/文案这几样，**没有 overrideStyles**
    // （d.ts 与 dist 里 grep 均 0 命中），所以只能配色对齐，做不到像素级贴合。
    mount(GOOD_APP_ID);
    const { config } = h.constructed[0];
    const ap = config.appearance as { theme: string; accentColor: string };
    expect(ap.theme).toBe('light');
    expect(ap.accentColor).not.toBe('dark');
    // 强调色必须与全站设计 token 同一个值：两处书写由这条钉住，
    // 以后改 --pp-primary 忘了改这里就是判红，而不是"弹窗悄悄变了颜色"。
    const globalCss = readFileSync(resolve(__dirname, '../../styles/Global.ts'), 'utf8');
    expect(globalCss).toMatch(new RegExp(`--pp-primary:\\s*${ap.accentColor}`, 'i'));
  });

  it('PrivyProvider 在 render 期抛错：boundary 兜住，主树不白屏，且降级为未挂载', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => mount(BOOM_APP_ID)).not.toThrow();
    // children 作为 fallback 仍在（注入钱包路径继续可用）
    expect(screen.getByText('app-tree')).toBeTruthy();
    // 关键：LoginModal 据此不再渲染 Privy 入口，否则 usePrivy() 会在
    // 没有 provider 的树里再抛一次。
    expect(isPrivyMounted()).toBe(false);
    errSpy.mockRestore();
  });

  it('来源=privy 但 Privy 已无认证用户：清掉来源，交回注入钱包腿（不是永久抛错）', async () => {
    // 实测事故：localStorage 留着 monadProviderSource='privy'，Privy 侧用户已没了
    // → monadWallet.provider() 每次必抛，Navbar 余额每帧报「Privy 钱包未就绪」，
    // 买入/出金全灭且界面无出口。
    setMonadProviderSource('privy');
    h.privy.ready = true;
    h.privy.authenticated = false;
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    mount(GOOD_APP_ID);
    await screen.findByText('app-tree');
    expect(monadProviderSource()).toBe('injected');
    expect(warnSpy.mock.calls.some((c) => /交回注入钱包腿/.test(String(c[0])))).toBe(true);
    warnSpy.mockRestore();
  });

  it('来源=privy 且 Privy 仍认证（provider 还没注册回来）：必须继续 fail-closed', async () => {
    // 这条是上一片的反面：窗口期把来源清掉 = 悄悄退回 window.ethereum，
    // 买入会签给另一个账户（privyMonad.ts:127-133 的原始理由）。
    setMonadProviderSource('privy');
    h.privy.ready = true;
    h.privy.authenticated = true;
    mount(GOOD_APP_ID);
    await screen.findByText('app-tree');
    expect(monadProviderSource()).toBe('privy');
  });

  it('刷新后 Privy 仍认证且钱包在：桥必须把 provider 重新注册回来（2026-10-12 实机缺口）', async () => {
    // 实机形态：privy:token/refresh_token 都还在，来源=privy，但内存态注册表
    // 是空的 → monadWallet.provider() 每帧抛「Privy 钱包未就绪」。重注册入口
    // 以前只在登录弹窗里，不重开弹窗就永远不通。
    const provider = { request: async () => '0x279f' };
    setMonadProviderSource('privy');
    h.privy.ready = true;
    h.privy.authenticated = true;
    h.wallets = [{ type: 'ethereum', getEthereumProvider: async () => provider }];
    expect(privyProvider()).toBe(null);
    mount(GOOD_APP_ID);
    await waitFor(() => expect(privyProvider()).toBe(provider));
  });

  it('注入钱包会话（来源=injected）：桥不得把 Privy provider 塞进注册表', async () => {
    const provider = { request: async () => '0x279f' };
    h.privy.ready = true;
    h.privy.authenticated = true;
    h.wallets = [{ type: 'ethereum', getEthereumProvider: async () => provider }];
    mount(GOOD_APP_ID);
    await screen.findByText('app-tree');
    await new Promise((r) => setTimeout(r, 0));
    expect(privyProvider()).toBe(null);
    expect(monadProviderSource()).toBe('injected');
  });
});
