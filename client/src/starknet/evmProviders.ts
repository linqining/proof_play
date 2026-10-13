// =============================================================================
// evmProviders.ts —— 注入式 EVM 钱包的**发现、命名与无创探测**
//
// 这条模块存在的理由是一个真实缺陷（2026-10-14 用户报）：登录弹窗里写着
// "Monad Wallet" 的按钮，点下去弹出来的是 **Starknet 那家钱包（Ready）**。
// 根因不在签名/买入那条链路上，在**入口的判定口径**：
//
//   旧口径 `isMonadProvider()` ≡ "window.ethereum 上有个 .request 函数"。
//   而 window.ethereum 是全浏览器共享的一块地皮：多链钱包、Starknet 优先的
//   钱包、甚至钓鱼脚本都能往上挂对象。于是"有注入"被当成"是 EVM 钱包"，
//   按钮上却写着一个含糊的"Monad Wallet"——用户完全无法预期要点开谁。
//
// 本模块把三件事分开做，每件都可单测：
//   ① **枚举**：优先走 EIP-6963（`eip6963:announceProvider`）——钱包自己报名字、
//      rdns 和图标，多家共存时不再靠"谁最后覆盖 window.ethereum 谁赢"；
//      没有 6963 时才退回 legacy `window.ethereum`（含 MetaMask 早期的
//      `.providers` 数组），并按已知标记给它一个**真名**，绝不写"Monad Wallet"。
//   ② **探测**：在拉起任何钱包弹窗**之前**，用 `eth_chainId` 做一次无用户手势、
//      不弹界面的调用。不答 EVM 方法的（Starknet-only 注入典型如此）直接剔掉，
//      并把原因带回界面——这一步是唯一能把"点了弹错钱包"变成"根本不给这个按钮"的。
//   ③ **选中**：`setSelectedEvmWallet(key)` 记下用户挑的那只，`monadWallet.provider()`
//      只认它，不再默认吃 `window.ethereum`。
//
// 不做的事：不引入 viem/ethers/wagmi（与 monadWallet.ts 同一纪律，零新依赖）。
// =============================================================================

import { logger } from '../helpers/logger';
import type { Eip1193Provider } from './monadWallet';

/** EIP-6963 的 provider 信息（钱包自报）。 */
export interface EvmProviderInfo {
  uuid: string;
  name: string;
  icon: string;
  rdns: string;
}

/** 一个候选钱包。`via` 只用于诊断展示与测试断言，不参与业务判断。 */
export interface EvmWalletCandidate {
  /** 稳定键：rdns 优先，其次 uuid，legacy 用 `legacy:<name>#<序号>`。 */
  key: string;
  /** 界面要显示的真名（MetaMask / Rabby / Ready / 注入的钱包…）。 */
  name: string;
  icon: string | null;
  rdns: string;
  provider: Eip1193Provider;
  via: 'eip6963' | 'legacy';
}

/** 探测结论：`ok=false` 时 reason 点名为什么这只不能用来登录。 */
export interface EvmProbeVerdict {
  ok: boolean;
  chainId: string | null;
  reason: string | null;
}

/** 6963 公告表（按 uuid 去重；同一只钱包重复公告只刷新信息）。 */
const announced = new Map<string, EvmProviderInfo & { provider: Eip1193Provider }>();
let discoveryInstalled = false;

/** legacy 标记 → 人话名字。顺序即优先级（MetaMask 会同时带多个标记）。 */
const LEGACY_FLAGS: ReadonlyArray<readonly [string, string]> = [
  ['isMetaMask', 'MetaMask'],
  ['isRabby', 'Rabby'],
  ['isCoinbaseWallet', 'Coinbase Wallet'],
  ['isBraveWallet', 'Brave Wallet'],
  ['isTally', 'Tally'],
  ['isPhantom', 'Phantom'],
  ['isTokenPocket', 'TokenPocket'],
  ['isOKXWallet', 'OKX Wallet'],
];

/**
 * 给一个 legacy provider 取真名。认不出的**不假装是 MetaMask**，
 * 也不写"Monad Wallet"——按钮上名字错比没有名字更坑人。
 */
export function nameLegacyProvider(p: Record<string, unknown> | null | undefined): string {
  if (!p || typeof p !== 'object') return '';
  for (const [flag, name] of LEGACY_FLAGS) {
    if (p[flag] === true) return name;
  }
  // EIP-6963 时代的 MetaMask 会把 rdns 挂在 provider 上（不止在公告里）。
  const rdns = (p as { providerId?: { rdns?: unknown } }).providerId?.rdns;
  if (typeof rdns === 'string' && rdns.trim()) return rdns;
  return '';
}

/**
 * 合并 6963 公告与 legacy 注入，产出去重后的候选列表。
 * 去重键用 provider 对象身份：MetaMask 在 6963 时代同时仍占着 window.ethereum，
 * 按名字/rdns 去重会把同一只钱包拆成两个按钮。
 */
export function mergeCandidates(
  from6963: ReadonlyArray<EvmProviderInfo & { provider: Eip1193Provider }>,
  legacy: ReadonlyArray<{ provider: Eip1193Provider; name: string }>,
): EvmWalletCandidate[] {
  const out: EvmWalletCandidate[] = [];
  const seen = new Set<Eip1193Provider>();
  for (const a of from6963) {
    if (!a?.provider || seen.has(a.provider)) continue;
    seen.add(a.provider);
    out.push({
      key: a.rdns || a.uuid,
      name: a.name || a.rdns || a.uuid,
      icon: a.icon || null,
      rdns: a.rdns || '',
      provider: a.provider,
      via: 'eip6963',
    });
  }
  let unlabeled = 0;
  for (const l of legacy) {
    if (!l?.provider || seen.has(l.provider)) continue;
    seen.add(l.provider);
    const named = (l.name || '').trim();
    if (!named) unlabeled += 1;
    out.push({
      key: named ? `legacy:${named}` : `legacy:injected#${unlabeled}`,
      name: named || '注入的钱包',
      icon: null,
      rdns: '',
      provider: l.provider,
      via: 'legacy',
    });
  }
  return out;
}

/**
 * 把一次 `eth_chainId` 的结果归类成结论。**纯函数**：网络调用在外面，
 * 这里只判形状，所以能对着"抛 -32601 / 返回 undefined / 返回 0x…"逐一断言。
 */
export function classifyProbe(outcome: { chainId?: unknown; error?: unknown }): EvmProbeVerdict {
  if (outcome.error !== undefined && outcome.error !== null) {
    const e = outcome.error as { code?: unknown; message?: unknown };
    const code = typeof e.code === 'number' ? e.code : null;
    // -32601 Method not found：典型是 Starknet-only 注入（Ready/Argent 那类）。
    if (code === -32601) {
      return { ok: false, chainId: null, reason: '这个浏览器注入的不是 EVM 钱包（不支持 eth_chainId）' };
    }
    const msg = typeof e.message === 'string' ? e.message : String(outcome.error);
    return { ok: false, chainId: null, reason: `钱包没有应答 EVM 请求：${msg}` };
  }
  const v = outcome.chainId;
  if (typeof v !== 'string' || !/^0x[0-9a-fA-F]{1,}$/i.test(v)) {
    return { ok: false, chainId: null, reason: '钱包返回的 chainId 不是 EVM 数量格式' };
  }
  return { ok: true, chainId: v.toLowerCase(), reason: null };
}

/** 无创探测一只 provider（不产生用户手势、不弹钱包界面）。 */
export async function probeEvmProvider(p: Eip1193Provider): Promise<EvmProbeVerdict> {
  try {
    const chainId = await p.request({ method: 'eth_chainId' });
    return classifyProbe({ chainId });
  } catch (error) {
    return classifyProbe({ error });
  }
}

/** 探测候选的便捷包装（界面层用）。 */
export async function probeEvmWallet(c: EvmWalletCandidate): Promise<EvmProbeVerdict> {
  return probeEvmProvider(c.provider);
}

/**
 * "这不是 EVM 钱包"的专用错误。界面必须能把它和"用户拒绝了签名"分开显示——
 * 前者要给出下一步（换一只钱包或用 Privy），后者只需要重试。
 */
export class NotEvmWalletError extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super(reason);
    this.name = 'NotEvmWalletError';
    this.reason = reason;
  }
}

/** 装一次 6963 监听（幂等）。SSR/测试环境没有 window 时直接跳过。 */
export function installEvmProviderDiscovery(): void {
  if (typeof window === 'undefined' || discoveryInstalled) return;
  discoveryInstalled = true;
  window.addEventListener('eip6963:announceProvider', (ev: Event) => {
    const detail = (ev as CustomEvent).detail as
      | { info?: EvmProviderInfo; provider?: Eip1193Provider }
      | undefined;
    const info = detail?.info;
    const provider = detail?.provider;
    if (!info?.uuid || !provider || typeof provider.request !== 'function') return;
    announced.set(info.uuid, { ...info, provider });
  });
  // 让晚到的钱包补一次公告（各家扩展都监听这个事件）。
  try {
    window.dispatchEvent(new Event('eip6963:requestProviderDiscovery'));
  } catch {
    /* jsdom 等环境里 dispatch 不会失败，这里只是防御性兜住 */
  }
}

/** 再催一次公告（弹窗每次打开时调，捕获中途装上的扩展）。 */
export function rediscoverEvmWallets(): void {
  if (typeof window === 'undefined') return;
  installEvmProviderDiscovery();
  try {
    window.dispatchEvent(new Event('eip6963:requestProviderDiscovery'));
  } catch {
    /* 同上 */
  }
}

/** 从 window 上读当前所有候选（6963 优先，legacy 兜底）。 */
export function evmWalletCandidates(): EvmWalletCandidate[] {
  if (typeof window === 'undefined') return [];
  installEvmProviderDiscovery();
  const w = window as unknown as {
    ethereum?: (Eip1193Provider & { providers?: unknown[] }) | null;
  };
  const list = Array.from(announced.values());
  const legacy: Array<{ provider: Eip1193Provider; name: string }> = [];
  const eth = w.ethereum;
  if (eth && typeof eth.request === 'function') {
    // MetaMask 多账户/多注入时期会把子 provider 列在 .providers 上；
    // 那些才是真正该被点名的对象（window.ethereum 只是个路由器）。
    const subs = Array.isArray(eth.providers) ? (eth.providers as unknown[]) : [];
    for (const s of subs) {
      const p = s as Partial<Eip1193Provider> & Record<string, unknown>;
      if (p && typeof p.request === 'function') {
        legacy.push({ provider: p as Eip1193Provider, name: nameLegacyProvider(p) });
      }
    }
    legacy.push({ provider: eth as Eip1193Provider, name: nameLegacyProvider(eth as unknown as Record<string, unknown>) });
  }
  const merged = mergeCandidates(list, legacy);
  if (merged.some((m) => m.name === '注入的钱包')) {
    logger.warn('[evmProviders] 有一只注入钱包认不出名字，按钮将显示"注入的钱包"');
  }
  return merged;
}

/** 当前选中要用的那只（null = 还没选，provider() 会取第一只可用的）。 */
let selectedKey: string | null = null;

export function setSelectedEvmWallet(key: string | null): void {
  selectedKey = key;
}

export function selectedEvmWalletKey(): string | null {
  return selectedKey;
}

/** 清掉公告表（只给单测用；线上没有"卸载扩展"这种生命周期）。 */
export function __resetEvmProviderDiscoveryForTests(): void {
  announced.clear();
  selectedKey = null;
}

// 模块加载即装监听：钱包多半在页面启动那一刻公告一次（是否响应后来的
// `eip6963:requestProviderDiscovery` 各家不一）。等到有人调
// `evmWalletCandidates()` 才装监听，就会把那一波错过——本仓的单测就是这样
// 复现出"公告过却查不到"的，所以这条不是防御性写法，是必要写法。
installEvmProviderDiscovery();
