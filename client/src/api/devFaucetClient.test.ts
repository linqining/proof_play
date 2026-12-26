// =============================================================================
// devFaucetClient.test.ts — faucet 客户端的三条硬约束
//
// ① **请求体恒为空对象**：收款方与金额都不许由客户端提供（服务端 dev_faucet.rs
//    的 handler_takes_no_body_parameters 钉的是同一件事，两边各钉一次）。
// ② 失败分类必须各归各的：404/405=这条部署没开口、503=服务端 runtime 拒、
//    409=已达终身上限——这三种都不是"用户点错了"，文案与是否值得重试都不一样。
// ③ wei → chips 是整数除，**只向下取整**（宁可少显示，也不显示一个不存在的余额）。
// =============================================================================

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { requestDevFaucet, weiToChips } from './devFaucetClient';

const h = vi.hoisted(() => ({
  post: vi.fn(async (_url: string, _body: unknown) => ({
    data: { credited: '10000000000000000000000', creditedChips: 10000, balanceWei: '10000000000000000000000' },
  })),
}));

vi.mock('../helpers/httpClient', () => ({ httpClient: { post: (u: string, b: unknown) => h.post(u, b) } }));

const statusErr = (status: number) => ({ response: { status } });

describe('requestDevFaucet', () => {
  beforeEach(() => h.post.mockClear());

  it('POST /funding/dev-faucet，请求体是空对象（不发地址也不发金额）', async () => {
    const out = await requestDevFaucet();
    expect(out.ok).toBe(true);
    expect(out.creditedChips).toBe(10000);
    const [url, body] = h.post.mock.calls[0];
    expect(url).toBe('/funding/dev-faucet');
    expect(body).toEqual({});
    expect(JSON.stringify(body)).toBe('{}');
  });

  it('缺 creditedChips 时按 credited(wei) 换算，且只向下取整', async () => {
    h.post.mockResolvedValueOnce({
      data: { credited: 999n * 10n ** 15n, balanceWei: '0' },
    } as never);
    const out = await requestDevFaucet();
    expect(out.creditedChips).toBe(999); // 0.999 chip 不进位成 1
  });

  it('五种失败各归各类，未知状态算 network', async () => {
    const cases: [number, string][] = [
      [401, 'unauthorized'],
      [403, 'unauthorized'],
      [404, 'disabled'],
      [405, 'disabled'],
      [409, 'ceiling'],
      [503, 'chain'],
      [500, 'network'],
    ];
    for (const [status, reason] of cases) {
      h.post.mockRejectedValueOnce(statusErr(status) as never);
      const out = await requestDevFaucet();
      expect(out.ok, String(status)).toBe(false);
      expect(out.reason, String(status)).toBe(reason);
    }
  });

  it('抛非 axios 形状（网络断）也不能把异常漏到调用方', async () => {
    h.post.mockRejectedValueOnce(new Error('Network Error') as never);
    await expect(requestDevFaucet()).resolves.toEqual({ ok: false, reason: 'network' });
  });
});

describe('weiToChips', () => {
  it('1 chip = 1e15 wei，向下取整，大数不丢精度', () => {
    expect(weiToChips('1000000000000000000')).toBe(1000);
    expect(weiToChips('1999999999999999999')).toBe(1999);
    expect(weiToChips(0n)).toBe(0);
    // 反例形状：走 Number 除法的话，(1e18+1)/1e15 会因浮点丢精度而虚高
    expect(weiToChips('1000000000000000001')).toBe(1000);
  });
});
