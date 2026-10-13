/**
 * REST base 与 socket base 的**同一口径**（部署排查 2026-10-12）。
 *
 * 排查出来的缺陷：`httpClient` 原先把 baseURL 硬编码成 `'/api'`，而 socket
 * 走 `config.socketURI`（读 `VITE_SERVER_URI`）。于是"前后端不同源"的部署形态
 * 下两条腿会分叉——WS 连到游戏服务器、页面能开能入座预检，REST（登录换 token、
 * 出金申请、余额读）全部打到静态资源站上 404。vite.config.ts 的注释早就警告过
 * 这种劈叉（"页面能开、登录 500 / 牌桌重连"），但只在 dev 侧靠代理规避了它。
 *
 * 口径：
 * - **dev**：一律相对 `/api`，走 vite 代理（`/api` 与 `/socket.io` 同目标）。
 *   刻意不跟 `VITE_SERVER_URI` 走绝对地址，免得把已验通的本地流程改成
 *   依赖 CORS 的另一条路。
 * - **prod**：给了 `VITE_SERVER_URI` 就两条腿一起切过去（跨域部署只配一个变量）；
 *   没给就继续相对 `/api` —— 同域反向代理是推荐部署形态，见
 *   `docs/MONAD_TESTNET_RUNBOOK.md` §7。
 */

/** 纯函数：判据全部显式入参，便于单测钉住（模块求值期读 import.meta.env 不可测）。 */
export function resolveApiBaseUrl(input: {
  isProd: boolean;
  serverUri?: string;
}): string {
  if (!input.isProd) return '/api';
  const trimmed = (input.serverUri ?? '').trim();
  if (!trimmed) return '/api';
  // `http://host:9001/` → `http://host:9001`（axios 自己拼 `/api`，多一个斜杠就变 `//api`）
  return `${trimmed.replace(/\/+$/, '')}/api`;
}

export const API_BASE_URL = resolveApiBaseUrl({
  isProd: import.meta.env.PROD,
  serverUri: import.meta.env.VITE_SERVER_URI as string | undefined,
});
