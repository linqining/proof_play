// =============================================================================
// evmProviders.test.ts —— 注入钱包的枚举 / 命名 / 无创探测
//
// 钉的是 2026-10-14 那个真实缺陷的三条判据：
//   ① 入口上必须显示**钱包自己的名字**（EIP-6963 自报，或已知标记推出来的），
//      绝不再出现含糊的"Monad Wallet"；
//   ② 不应答 EVM 的注入（Starknet 优先的钱包典型如此）**不能进可用列表**，
//      而且判定发生在拉起任何钱包弹窗之前；
//   ③ 探测的结论由 `eth_chainId` 的**形状**决定 —— 所以每条否定式断言都配一个
//      反向对照（把假 provider 改成会答 chainId，断言必须翻绿），
//      否则"永远返回 not ok"的探测器和"永远返回 ok"的一样能通过测试。
// =============================================================================

import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Eip1193Provider } from './monadWallet';
import {
  classifyProbe,
  evmWalletCandidates,
  mergeCandidates,
  nameLegacyProvider,
  probeEvmWallet,
  __resetEvmProviderDiscoveryForTests,
  type EvmProviderInfo,
} from './evmProviders';

/** 可控的假 provider：按 method 返回预设结果或抛预设错误。 */
function fakeProvider(
  impl: (method: string) => unknown,
): Eip1193Provider {
  return { request: vi.fn(async ({ method }: { method: string }) => impl(method)) };
}

/** 一只"Starknet 优先"的注入：EVM 方法一律 -32601。 */
const starknetStyleProvider = (): Eip1193Provider =>
  fakeProvider(() => {
    throw Object.assign(new Error('Method not found'), { code: -32601 });
  });

/** 一只正常 EVM 钱包：报 Monad 测试网 chainId。 */
const evmStyleProvider = (): Eip1193Provider => fakeProvider(() => '0x279f');

const info = (over: Partial<EvmProviderInfo> & { uuid: string }): EvmProviderInfo => ({
  name: 'Wallet',
  icon: '',
  rdns: 'com.example.wallet',
  ...over,
});

describe('evmProviders legacy 命名', () => {
  it('已知标记 → 真名（MetaMask 优先于其它同时存在的标记）', () => {
    expect(nameLegacyProvider({ isMetaMask: true, isRabby: true })).toBe('MetaMask');
    expect(nameLegacyProvider({ isRabby: true })).toBe('Rabby');
    expect(nameLegacyProvider({ isCoinbaseWallet: true })).toBe('Coinbase Wallet');
  });

  it('没标记但带 EIP-6963 providerId → 用 rdns 当名字', () => {
    expect(nameLegacyProvider({ providerId: { rdns: 'io.rabby' } })).toBe('io.rabby');
  });

  it('认不出名字的**不假装是 MetaMask**，返回空串交给上层显示"注入的钱包"', () => {
    expect(nameLegacyProvider({ request: () => undefined })).toBe('');
    expect(nameLegacyProvider(null)).toBe('');
    expect(nameLegacyProvider(undefined)).toBe('');
  });
});

describe('evmProviders 候选合并', () => {
  it('6963 公告排在前面，并按 provider 身份去重（同一只钱包不会被列成两个按钮）', () => {
    const p = evmStyleProvider();
    const out = mergeCandidates(
      [{ ...info({ uuid: 'u1', name: 'MetaMask', rdns: 'io.metamask' }), provider: p }],
      [{ provider: p, name: 'MetaMask' }],
    );
    expect(out).toHaveLength(1);
    expect(out[0].via).toBe('eip6963');
    expect(out[0].key).toBe('io.metamask');
  });

  it('legacy 无名 provider 落到"注入的钱包"，键带序号（多只无名时不撞键）', () => {
    const out = mergeCandidates([], [
      { provider: evmStyleProvider(), name: '' },
      { provider: evmStyleProvider(), name: '' },
    ]);
    expect(out.map((c) => c.name)).toEqual(['注入的钱包', '注入的钱包']);
    expect(new Set(out.map((c) => c.key)).size).toBe(2);
  });
});

describe('evmProviders 无创探测', () => {
  it('eth_chainId 返回合法 hex → 可用', () => {
    expect(classifyProbe({ chainId: '0x279f' })).toEqual({
      ok: true, chainId: '0x279f', reason: null,
    });
  });

  it('-32601（Starknet 注入的典型答复）→ 判不可用并点名原因', () => {
    const v = classifyProbe({ error: { code: -32601, message: 'Method not found' } });
    expect(v.ok).toBe(false);
    expect(v.reason).toContain('不是 EVM 钱包');
  });

  it('chainId 形状不对（十进制串/undefined）→ 判不可用', () => {
    expect(classifyProbe({ chainId: '143' }).ok).toBe(false);
    expect(classifyProbe({ chainId: undefined }).ok).toBe(false);
  });

  it('反向对照：同一只假 provider 会答 chainId 时必须判可用（证明门不是恒假）', async () => {
    const bad = { key: 'k1', name: 'X', icon: null, rdns: '', provider: starknetStyleProvider(), via: 'legacy' as const };
    const good = { key: 'k2', name: 'Y', icon: null, rdns: '', provider: evmStyleProvider(), via: 'legacy' as const };
    expect((await probeEvmWallet(bad)).ok).toBe(false);
    expect((await probeEvmWallet(good)).ok).toBe(true);
  });

  it('探测全程只调 eth_chainId，绝不碰 eth_requestAccounts / 切链（不弹钱包界面）', async () => {
    const p = evmStyleProvider();
    await probeEvmWallet({ key: 'k', name: 'n', icon: null, rdns: '', provider: p, via: 'legacy' });
    const methods = (p.request as unknown as { mock: { calls: Array<[{ method: string }]> } })
      .mock.calls.map(([a]) => a.method);
    expect(methods).toEqual(['eth_chainId']);
  });
});

describe('evmProviders 与 window 的接线（jsdom）', () => {
  beforeEach(() => {
    __resetEvmProviderDiscoveryForTests();
    const w = window as unknown as Record<string, unknown>;
    delete w.ethereum;
  });

  it('EIP-6963 公告过的钱包会出现在候选里，名字来自公告', () => {
    const p = evmStyleProvider();
    window.dispatchEvent(new CustomEvent('eip6963:announceProvider', {
      detail: { info: info({ uuid: 'u9', name: 'Rabby', rdns: 'io.rabby' }), provider: p },
    }));
    const found = evmWalletCandidates();
    expect(found.map((c) => c.name)).toContain('Rabby');
    expect(found.find((c) => c.name === 'Rabby')?.provider).toBe(p);
  });

  it('只有 window.ethereum 且它是 Starknet 优先的注入 → 不进可用列表（原缺陷的复现）', async () => {
    const w = window as unknown as { ethereum?: unknown };
    w.ethereum = Object.assign(starknetStyleProvider(), {});
    const found = evmWalletCandidates();
    expect(found).toHaveLength(1);
    // 关键：它顶着"注入的钱包"这个名字出现在界面上之前，先被探测剔掉。
    const verdicts = await Promise.all(found.map((c) => probeEvmWallet(c)));
    expect(verdicts.every((v) => !v.ok)).toBe(true);
  });

  it('MetaMask 式注入（带标记 + 会答 chainId）→ 保留，且按钮名字是 MetaMask', async () => {
    const w = window as unknown as { ethereum?: unknown };
    const p = Object.assign(evmStyleProvider(), { isMetaMask: true });
    w.ethereum = p;
    const found = evmWalletCandidates();
    expect(found[0].name).toBe('MetaMask');
    expect((await probeEvmWallet(found[0])).ok).toBe(true);
  });
});
