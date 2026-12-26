// =============================================================================
// privyGuestAuth.test.ts — 运行时读 Privy 控制台的 guest_auth
//
// 这条腿的全部意义是"公开站点上不留死按钮，开关一翻又自己出现"，所以判据围绕
// 三件事：① 只有明确读到 `guest_auth: true` 才算开（形状不认识/请求失败/被拒
// 一律当关）；② 成功结果缓存、**失败不缓存**（一次网络抖动不能把这条腿关掉整个
// 会话，否则用户翻了控制台还是看不到按钮，且没有任何重试入口）；③ 请求本身
// 带 privy-app-id 头（不带会被判 missing app id，读回来的永远是关）。
// =============================================================================

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('./privyMonad', () => ({ privyAppId: () => 'cmv46pe7o011a0fkz5epp2o0i' }));

import {
  fetchPrivyGuestAuth,
  loadPrivyGuestAuth,
  privyGuestAuthEnabled,
  readGuestAuth,
  resetPrivyGuestAuthCache,
} from './privyGuestAuth';

type FetchInit = { headers?: Record<string, string>; signal?: unknown };

const respond = (body: unknown, ok = true, status = 200) =>
  vi.fn(async () => ({
    ok,
    status,
    json: async () => body,
  })) as unknown as typeof fetch;

describe('readGuestAuth（纯形状判定）', () => {
  it('只认真布尔值', () => {
    expect(readGuestAuth({ guest_auth: true })).toBe(true);
    expect(readGuestAuth({ guest_auth: false })).toBe(false);
  });

  it('缺字段、字符串 "true"、非对象 → null（当成"读不懂"，不是"读到了"）', () => {
    expect(readGuestAuth({})).toBeNull();
    expect(readGuestAuth({ guest_auth: 'true' })).toBeNull();
    expect(readGuestAuth(null)).toBeNull();
    expect(readGuestAuth('nope')).toBeNull();
  });
});

describe('fetchPrivyGuestAuth', () => {
  beforeEach(() => {
    resetPrivyGuestAuthCache();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    resetPrivyGuestAuthCache();
  });

  it('guest_auth=true → 开，且请求带上 privy-app-id 与 app id 路径', async () => {
    const f = respond({ guest_auth: true });
    vi.stubGlobal('fetch', f);
    await expect(fetchPrivyGuestAuth()).resolves.toBe(true);
    const [url, init] = (f as unknown as { mock: { calls: [string, FetchInit][] } }).mock.calls[0];
    expect(url).toContain('/api/v1/apps/cmv46pe7o011a0fkz5epp2o0i');
    expect(init.headers?.['privy-app-id']).toBe('cmv46pe7o011a0fkz5epp2o0i');
  });

  it('guest_auth=false → 关（当前 app 的真实形态，2026-10-14 实测）', async () => {
    vi.stubGlobal('fetch', respond({ guest_auth: false }));
    await expect(fetchPrivyGuestAuth()).resolves.toBe(false);
  });

  it('403 / 形状不认识 / 网络抛错 → 一律关，且不打脏日志把整站带崩', async () => {
    vi.stubGlobal('fetch', respond({ error: 'forbidden' }, false, 403));
    await expect(fetchPrivyGuestAuth()).resolves.toBe(false);
    vi.stubGlobal('fetch', respond({ something_else: 1 }));
    await expect(fetchPrivyGuestAuth()).resolves.toBe(false);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down'); }));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(fetchPrivyGuestAuth()).resolves.toBe(false);
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it('读到 true 之后缓存：再调不发第二个请求', async () => {
    const f = respond({ guest_auth: true });
    vi.stubGlobal('fetch', f);
    await expect(loadPrivyGuestAuth()).resolves.toBe(true);
    await expect(loadPrivyGuestAuth()).resolves.toBe(true);
    expect((f as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(1);
    expect(privyGuestAuthEnabled()).toBe(true);
  });

  it('反向对照：false **不进缓存**——翻了控制台开关后必须能自己读到，不用重开页面', async () => {
    const off = respond({ guest_auth: false });
    vi.stubGlobal('fetch', off);
    await expect(loadPrivyGuestAuth()).resolves.toBe(false);
    expect(privyGuestAuthEnabled()).toBe(false);

    const on = respond({ guest_auth: true });
    vi.stubGlobal('fetch', on);
    await expect(loadPrivyGuestAuth()).resolves.toBe(true);
    expect((off as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(1);
    expect((on as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(1);
    expect(privyGuestAuthEnabled()).toBe(true);
  });

  it('并发只发一次请求（登录框与 provider 预热会同时要）', async () => {
    const f = respond({ guest_auth: true });
    vi.stubGlobal('fetch', f);
    const [a, b] = await Promise.all([loadPrivyGuestAuth(), loadPrivyGuestAuth()]);
    expect(a).toBe(true);
    expect(b).toBe(true);
    expect((f as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(1);
  });
});
