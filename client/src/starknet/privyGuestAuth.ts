// =============================================================================
// privyGuestAuth.ts — 运行时读 Privy 控制台「Guest sessions」开关
//
// 为什么要在运行时读，而不是写个构建期常量：guest 那条腿开不开**不在我们仓库里**，
// 它是 Privy 控制台的一个 app 级开关（`guest_auth`）。构建期常量的后果是要么现在
// 就把按钮摆上去（当下点必 403 `disallowed_login_method`，公开站点上一颗死按钮），
// 要么等开关开了再改代码重新构建上线（一次无谓的发布）。读一次配置两个都省了：
// 开关一翻，下一次页面加载按钮自己出现。
//
// 这条 GET 是**公开**的：`GET https://auth.privy.io/api/v1/apps/<id>` 只要
// `privy-app-id` 头（runbook §4e 实测），不受 app 的 `allowed_domains` 门限制，
// 并且对允许的来源回 `access-control-allow-origin`（2026-10-14 实测两个 origin
// 都回显），所以浏览器里能直接读。
//
// fail-closed：任何失败（网络被挡 / appId 无效 / 响应形状变了）都算"没开"，
// 界面上就不摆 guest 按钮——邮箱与注入钱包两条腿完全不受影响。失败**不进缓存**，
// 下次还会重试（否则一次网络抖动会把这条腿关掉整个会话）。
// =============================================================================

import { logger } from '../helpers/logger';
import { privyAppId } from './privyMonad';

const PRIVY_APP_CONFIG_URL = 'https://auth.privy.io/api/v1/apps';
const TIMEOUT_MS = 5000;

let cached: boolean | null = null;
let inflight: Promise<boolean> | null = null;

/** 同步读：只有明确读到 `guest_auth: true` 才算开（null=还没读到）。 */
export function privyGuestAuthEnabled(): boolean {
  return cached === true;
}

/** 从响应里取 guest_auth。形状不认识就当没开（返回 null 表示"读到了但不认"）。 */
export function readGuestAuth(body: unknown): boolean | null {
  if (!body || typeof body !== 'object') return null;
  const v = (body as { guest_auth?: unknown }).guest_auth;
  if (typeof v === 'boolean') return v;
  return null;
}

export async function fetchPrivyGuestAuth(): Promise<boolean> {
  const appId = privyAppId();
  if (!appId || typeof fetch !== 'function') return false;
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), TIMEOUT_MS) : null;
  try {
    const res = await fetch(`${PRIVY_APP_CONFIG_URL}/${appId}`, {
      headers: { 'privy-app-id': appId },
      signal: ctrl?.signal,
    });
    if (!res.ok) return false;
    const flag = readGuestAuth(await res.json());
    return flag === true;
  } catch (e) {
    logger.warn('[Privy] 读 guest_auth 失败，按"未开启"处理：', e);
    return false;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

/**
 * 读一次并缓存成功结果。并发调用共用同一个请求；失败不缓存（下次重试）。
 */
export function loadPrivyGuestAuth(): Promise<boolean> {
  if (cached !== null) return Promise.resolve(cached);
  if (!inflight) {
    inflight = fetchPrivyGuestAuth().then((v) => {
      if (v) cached = true;
      inflight = null;
      return v;
    });
  }
  return inflight;
}

/** 测试用：把模块回到"没读过"的初态。 */
export function resetPrivyGuestAuthCache(): void {
  cached = null;
  inflight = null;
}
