// =============================================================================
// privyMonad.ts — Privy 嵌入式钱包 ↔ monadWallet 的桥
//
// 设计口径（为什么是"桥"而不是"替换"）：
// monadWallet.ts 的全部资金/身份动作（eth_requestAccounts、personal_sign、
// eth_estimateGas/eth_sendTransaction、eth_getBalance）只依赖一个东西——
// `provider(): Eip1193Provider`。Privy 的 `wallet.getEthereumProvider()`
// 返回的正是标准 EIP-1193 provider（d.ts 实证：
// getEthereumProvider: () => Promise<EIP1193Provider>），所以接入方式是
// **把 Privy 的 provider 注册进本模块**，由 monadWallet.provider() 按会话
// 来源择一使用：
//   · 会话来源 = 'privy'  → 用注册进来的 Privy provider；
//   · 其余（含未装 Privy、未配 appId）→ 维持原样走 window.ethereum。
// 注入钱包（MetaMask/Rabby/本地 dev anvil 代理）路径零改动，Privy 缺席时
// 行为与今天逐字一致。
//
// appId 从 VITE_PRIVY_APP_ID 读；未配置时本模块整体惰性（isPrivyEnabled()
// false → 不渲染 PrivyProvider、登录框不出现 Privy 按钮），因此仓库不需要
// 任何密钥即可构建运行。
//
// 私钥永远不进前端：Privy 嵌入式钱包的密钥由 Privy 侧托管（TEE/分片），
// 本模块只拿到一个能签名的 provider。
// =============================================================================

import type { Eip1193Provider } from './monadWallet';
import { logger } from '../helpers/logger';

/** 会话来源标记（与 monadAddress 同生命周期，决定 provider() 走哪条腿）。 */
export const MONAD_PROVIDER_SOURCE_KEY = 'monadProviderSource';
export type MonadProviderSource = 'privy' | 'injected';

/**
 * viem `Chain` 的结构子集。这里**不 import viem**：pnpm 严格布局下 viem 只是
 * Privy 的传递依赖，直接引会依赖提升运气；Privy 的 supportedChains 接受的就是
 * 这个形状的对象。字段名与 viem defineChain 输出一一对应。
 */
export interface PrivyChainLike {
  id: number;
  name: string;
  nativeCurrency: { name: string; symbol: string; decimals: number };
  rpcUrls: Record<string, { http: string[]; webSocket?: string[] }>;
  blockExplorers?: Record<string, { name: string; url: string }>;
  testnet?: boolean;
}

/**
 * Monad 测试网（10143）。@privy-io/chains 只导出 monadMainnet（143），
 * 测试网必须自带——这也是 Privy 文档「any chain that supports EVM RPC
 * requests」的落地方式。rpcUrls.default.http 用与 monadWallet 同一端点。
 *
 * 这两个字面量与 monadWallet 的 MONAD_TESTNET_CHAIN_ID_{DEC,HEX} 是同一事实的
 * 两处书写：本模块刻意不 import 它们（monadWallet 反向依赖本模块的 provider
 * 注册表，值导入会成初始化环），一致性由
 * src/starknet/privyMonad.test.ts 钉死。
 */
const MONAD_TESTNET_CHAIN_ID_DEC = 10143;
const MONAD_TESTNET_CHAIN_ID_HEX = '0x279f';

export const MONAD_TESTNET_PRIVY_CHAIN: PrivyChainLike = {
  id: MONAD_TESTNET_CHAIN_ID_DEC,
  name: 'Monad Testnet',
  nativeCurrency: { name: 'MON', symbol: 'MON', decimals: 18 },
  rpcUrls: { default: { http: ['https://testnet-rpc.monad.xyz'] } },
  testnet: true,
};

/** 构建期是否启用 Privy（配了 appId 才启用）。 */
export function privyAppId(): string | null {
  const raw = (import.meta.env.VITE_PRIVY_APP_ID as string | undefined)?.trim();
  return raw ? raw : null;
}

export function isPrivyEnabled(): boolean {
  return privyAppId() !== null;
}

/**
 * PrivyProvider 是否**真的**挂上了。LoginModal 只在它为 true 时渲染
 * PrivyLoginEntry——否则 usePrivy() 会在没有 provider 的树里抛错，把整站
 * 打死（2026-10-11 实测：无效 appId 让 PrivyProvider render 期抛，React
 * 卸载整棵树 → 白屏；只靠 isPrivyEnabled() 判空不够）。
 */
let privyMounted = false;

export function setPrivyMounted(v: boolean): void {
  privyMounted = v;
}

export function isPrivyMounted(): boolean {
  return privyMounted;
}

// ---------------------------------------------------------------------------
// provider 注册表（模块级单例：Privy 的 provider 只在内存，不落盘）
// ---------------------------------------------------------------------------

let privyEip1193: Eip1193Provider | null = null;

/**
 * provider 注册变化的订阅者。
 *
 * 存在的理由是一个时序问题，不是设计偏好：Privy 的会话恢复（读 token → 连回
 * 上次的钱包 → 给出 provider）比首帧慢，而 Navbar/买入弹窗的余额抓取挂在
 * mount effect 上，必然跑在前面。没有这个订阅口，读侧只能"失败一次然后显示 —"，
 * 用户看到的就是钱凭空不见了（2026-10-12 实机：控制台两条
 * `Privy 钱包未就绪`，胶囊空白，而几百毫秒后 provider 其实已经注册好了）。
 */
type PrivyProviderListener = (p: Eip1193Provider | null) => void;
const privyProviderListeners = new Set<PrivyProviderListener>();

/** 由 PrivySessionBridge / PrivyLoginEntry 在拿到 getEthereumProvider() 后调用。 */
export function registerPrivyProvider(p: Eip1193Provider | null): void {
  privyEip1193 = p;
  logger.log('[Privy] provider registered:', p !== null);
  // 订阅者各自失败不能影响别人（一个读取方抛错不该把通知链掐断）
  for (const listener of [...privyProviderListeners]) {
    try {
      listener(p);
    } catch (e) {
      logger.warn('[Privy] provider 订阅者抛错：', e);
    }
  }
}

/** 订阅 provider 注册；返回取消函数。注册成功时立刻有值可读。 */
export function subscribePrivyProvider(listener: PrivyProviderListener): () => void {
  privyProviderListeners.add(listener);
  return () => privyProviderListeners.delete(listener);
}

/** 当前注册的 Privy provider（未注册返回 null）。 */
export function privyProvider(): Eip1193Provider | null {
  return privyEip1193;
}

/** 会话来源（localStorage，决定刷新后 provider() 走哪条腿）。 */
export function monadProviderSource(): MonadProviderSource {
  try {
    return localStorage.getItem(MONAD_PROVIDER_SOURCE_KEY) === 'privy' ? 'privy' : 'injected';
  } catch {
    return 'injected';
  }
}

export function setMonadProviderSource(src: MonadProviderSource): void {
  try {
    localStorage.setItem(MONAD_PROVIDER_SOURCE_KEY, src);
  } catch {
    /* ignore */
  }
}

/**
 * 刷新后 Privy 会话仍在（Privy 自己持久化），但我们的 provider 注册表是内存态，
 * 需要 PrivyBridge 重新注册。在注册完成前，privy 会话的 provider 请求必须
 * **显式失败**而不是悄悄退回 window.ethereum——退回注入钱包会用错账户，
 * 买入资金会锁到别人的地址上。
 */
export function privyProviderPending(): boolean {
  return monadProviderSource() === 'privy' && privyEip1193 === null;
}

export function clearPrivySession(): void {
  // 走 registerPrivyProvider 而不是直接赋值：清掉同样要让读侧重取
  // （否则胶囊继续显示上一个账户的余额，比显示「—」更糟）。
  registerPrivyProvider(null);
  try {
    localStorage.removeItem(MONAD_PROVIDER_SOURCE_KEY);
  } catch {
    /* ignore */
  }
}

/** 断言 provider 已在 Monad 测试网；返回规范化 chainId（小写 hex）。 */
export function assertMonadChain(chainIdHex: string): void {
  if (chainIdHex.toLowerCase() !== MONAD_TESTNET_CHAIN_ID_HEX) {
    throw new Error(
      `wrong network: wallet on chain ${chainIdHex}, expected ${MONAD_TESTNET_CHAIN_ID_HEX} (Monad Testnet)`,
    );
  }
}
