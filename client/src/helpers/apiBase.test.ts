import { describe, expect, it } from 'vitest';

import { resolveApiBaseUrl } from './apiBase';

/**
 * 钉住的事实：REST 与 socket 在同一次部署里必须指向同一台服务器。
 * dev 永远相对 `/api`（走 vite 代理）；prod 只有显式给了 VITE_SERVER_URI 才切绝对。
 */
describe('resolveApiBaseUrl', () => {
  it('dev 忽略 VITE_SERVER_URI，走 vite 代理', () => {
    expect(resolveApiBaseUrl({ isProd: false })).toBe('/api');
    expect(
      resolveApiBaseUrl({ isProd: false, serverUri: 'http://127.0.0.1:9001/' }),
    ).toBe('/api');
  });

  it('prod 未配置时保持同源相对路径（推荐反代形态）', () => {
    expect(resolveApiBaseUrl({ isProd: true })).toBe('/api');
    expect(resolveApiBaseUrl({ isProd: true, serverUri: '   ' })).toBe('/api');
  });

  it('prod 配置了就用绝对地址，并剥掉尾斜杠避免 //api', () => {
    expect(resolveApiBaseUrl({ isProd: true, serverUri: 'http://api.example.com:9001' })).toBe(
      'http://api.example.com:9001/api',
    );
    expect(resolveApiBaseUrl({ isProd: true, serverUri: ' https://api.example.com/ ' })).toBe(
      'https://api.example.com/api',
    );
    expect(resolveApiBaseUrl({ isProd: true, serverUri: 'http://h:9001///' })).toBe(
      'http://h:9001/api',
    );
  });

  it('跨域部署下与 socket 的判据同源（都只看 VITE_SERVER_URI）', () => {
    // clientConfig.socketURI 的口径：给了就用给定值，没给 prod 也是 undefined（同源）
    const serverUri = undefined;
    expect(resolveApiBaseUrl({ isProd: true, serverUri })).toBe('/api');
  });
});
