import { describe, it, expect } from 'vitest';
import { friendlyWalletError, walletFailure } from './strk20';

/**
 * 钱包错误 → locale key 的唯一映射口。
 *
 * 这段文案以前是硬编码中文整段塞进 `res.error`，UI 直接 `setError(res.error)`，
 * 于是英语/德语玩家在领取弹窗里读到中文排障指引。现在模块只回 key + 原始
 * 片段，翻译责任在 UI 侧。测试钉住三件事：命中的码给 key、未命中的保留原文、
 * 任何返回值里都不出现中文字面量。
 */
const CJK = /[\u4e00-\u9fff]/;

describe('friendlyWalletError', () => {
  it.each([
    ['code: 118 NOT_REGISTERED', 'claim_err_pool-not-registered'],
    ['code 119 INSUFFICIENT_PRIVATE_BALANCE', 'claim_err_pool-balance-low'],
    ['151 TOKEN_NOT_SUPPORTED', 'claim_err_token-not-supported'],
    ['code":163,"message":"UNKNOWN_ERROR"', 'claim_err_wallet-internal'],
  ])('%s → %s', (msg, key) => {
    const hit = friendlyWalletError(msg);
    expect(hit?.key).toBe(key);
  });

  it('114 / 162 保留原始错误片段（数据不译）', () => {
    const a = friendlyWalletError('code: 114 INVALID_REQUEST_PAYLOAD something');
    expect(a?.key).toBe('claim_err_schema-review-failed');
    expect(a?.detail).toContain('INVALID_REQUEST_PAYLOAD');
    const b = friendlyWalletError('code: 162 API_VERSION_NOT_SUPPORTED');
    expect(b?.key).toBe('claim_err_api-version');
    expect(b?.detail).toContain('API_VERSION_NOT_SUPPORTED');
  });

  it('认不出来的错误返回 null（交给调用方原样透出）', () => {
    expect(friendlyWalletError('user rejected the request')).toBeNull();
  });

  it('映射表里不存在任何中文字面量', () => {
    for (const msg of ['118', '119', '114', '162', '151', '163']) {
      const hit = friendlyWalletError(`code: ${msg} ${msg}`);
      expect(CJK.test(JSON.stringify(hit ?? {}))).toBe(false);
    }
  });
});

describe('walletFailure', () => {
  it('命中映射：回 key，不再把原文塞进 error', () => {
    const r = walletFailure('code: 118 NOT_REGISTERED');
    expect(r.success).toBe(false);
    expect(r.errorKey).toBe('claim_err_pool-not-registered');
    expect(r.error).toBeUndefined();
  });

  it('未命中映射：原始文本留在 error，玩家至少能看到真发生了什么', () => {
    const raw = 'wallet blew up: 0xdeadbeef';
    const r = walletFailure(raw);
    expect(r.errorKey).toBeUndefined();
    expect(r.error).toBe(raw);
  });

  it('干跑诊断作为第二条 key + 根因片段一并带出', () => {
    const r = walletFailure('code: 151 TOKEN_NOT_SUPPORTED', {
      key: 'claim_err_dryrun-failed',
      detail: 'pool rejected ticket',
    });
    expect(r.errorKey).toBe('claim_err_token-not-supported');
    expect(r.errorDiagKey).toBe('claim_err_dryrun-failed');
    expect(r.errorDetail).toContain('pool rejected ticket');
    expect(CJK.test(JSON.stringify(r))).toBe(false);
  });
});
