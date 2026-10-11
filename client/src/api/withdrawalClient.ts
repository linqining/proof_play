// =============================================================================
// withdrawalClient.ts — 出金（money-OUT）REST 客户端
//
// 买入半环（L1Bridge.depositNative → 服务端验回执 → appchain note 余额）的
// 镜像半环：note 余额 → 烧毁 → 托管账出金队列 → 打款腿（本地 anvil 真打款，
// 或明确标注的模拟腿）。服务端实现见 `texas/src/withdrawal.rs`。
//
// 三个端点全部走 `httpClient`（baseURL `/api` + `x-auth-token` 拦截器），
// 与 /api/auth 同一鉴权口径：
//   POST /api/withdrawal/request   {amountChips, address?, idempotencyKey?}
//   GET  /api/withdrawal/:id
//   GET  /api/withdrawals
//
// 幂等：一次「提交动作」一个 idempotencyKey（newIdempotencyKey 生成），同一
// key 重放服务端返回同一张提现单（`duplicate: true`），绝不重复扣款；换 key
// 才是新的一笔。金额单位是 chips（1 chip = 1e15 wei = 0.001 MON）。
// =============================================================================

import httpClient from '../helpers/httpClient';
import generateUUID from '../helpers/generateUUID';
import { logger } from '../helpers/logger';

/** 提现单状态（服务端托管账状态机的读侧投影）。 */
export type WithdrawalStatus = 'accepted' | 'queued' | 'paid';

/** 打款腿形态：`onChain` 真交易 / `simulated` 记账式（未上链）。 */
export interface WithdrawalPayout {
  /** provider 通道名（monad / mock / starknet）。 */
  channel: string;
  completed: boolean;
  /** true = 链上真有一笔可查的交易。 */
  onChain: boolean;
  /** true = 账本已付但链上无交易（本地 dev 出金腿）。 */
  simulated: boolean;
  /** 真实交易哈希；simulated / 未完成时为 null。 */
  txHash: string | null;
  /** 模拟腿的关联标识（带 SIMULAT1 域标签，**不是**交易哈希）。 */
  simulatedRef: string | null;
  paidAmountWei: string | null;
  paidAtMs: number;
  detail: string;
}

export interface WithdrawalRecord {
  id: string;
  status: WithdrawalStatus;
  amountChips: number;
  /** wei 字符串（u64 全精度；JS number 在 2^53 以上会截）。 */
  amountWei: string;
  assetClass: string;
  payoutAddress: string;
  wallet: string;
  idempotencyKey: string;
  duplicate: boolean;
  burnOpIndex: number;
  createdAt: string;
  payAttempts: number;
  payExhausted: boolean;
  custodyQueued: boolean;
  custodyKnown: boolean;
  payout: WithdrawalPayout;
}

export interface WithdrawalRequestInput {
  amountChips: number;
  /** 收款地址，缺省 = 登录钱包（monad 会话必须 0x+20B）。 */
  address?: string;
  /** 幂等键；缺省本模块生成（一次提交动作一个）。 */
  idempotencyKey?: string;
}

export interface SessionChips {
  id: string;
  address: string;
  /** 可用筹码 = note 余额 − 在局锁定（服务端权威口径）。 */
  chipsAmount: number;
  /** note 余额全额（未扣锁定）。 */
  vaultChips: number;
}

/** 带 HTTP 状态码的出金错误（UI 按状态给不同文案）。 */
export class WithdrawalApiError extends Error {
  readonly status: number;
  /** 404/405 = 服务端构建里根本没有出金路由（旧二进制，需重启）。 */
  readonly unsupported: boolean;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'WithdrawalApiError';
    this.status = status;
    this.unsupported = status === 404 && /Cannot (POST|GET)|not found/i.test(message)
      && !/withdrawal not found/i.test(message);
  }
}

/** axios 错误 → 服务端 `{error}` / `{msg}` 文本。 */
export function withdrawalErrorMessage(e: unknown): string {
  const err = e as {
    response?: { status?: number; data?: { error?: string; msg?: string } };
    message?: string;
  };
  const data = err?.response?.data;
  return data?.error || data?.msg || err?.message || String(e);
}

function toError(e: unknown): WithdrawalApiError {
  const status = (e as { response?: { status?: number } })?.response?.status ?? 0;
  return new WithdrawalApiError(withdrawalErrorMessage(e), status);
}

/** 一次提交动作的幂等键（同键重放 = 同一张单）。 */
export function newIdempotencyKey(prefix = 'claim'): string {
  return `${prefix}-${Date.now().toString(36)}-${generateUUID()}`;
}

/**
 * 当前会话的服务端余额（GET /api/auth）。
 *
 * 弹窗打开时必须重读一次：`chipsAmount` 存在全局 context 里，登录时取过之后
 * 不会再自己动（买入/结算都会改它），拿着旧值显示"可领取"就是假数。
 */
export async function fetchSessionChips(): Promise<SessionChips | null> {
  try {
    const res = await httpClient.get('/auth');
    const d = res.data as { _id?: string; address?: string; chipsAmount?: number; vaultChips?: number };
    if (!d || typeof d.chipsAmount !== 'number') return null;
    return {
      id: d._id ?? '',
      address: d.address ?? '',
      chipsAmount: d.chipsAmount,
      vaultChips: typeof d.vaultChips === 'number' ? d.vaultChips : d.chipsAmount,
    };
  } catch (e) {
    logger.warn('[withdrawalApi] GET /api/auth failed:', withdrawalErrorMessage(e));
    return null;
  }
}

/** POST /api/withdrawal/request —— 受理一笔提现（扣款进托管队列）。 */
export async function requestWithdrawal(
  input: WithdrawalRequestInput,
): Promise<{ withdrawal: WithdrawalRecord; availableChips: number }> {
  const body: Record<string, unknown> = {
    amountChips: input.amountChips,
    idempotencyKey: input.idempotencyKey ?? newIdempotencyKey(),
  };
  if (input.address) body.address = input.address;
  try {
    const res = await httpClient.post('/withdrawal/request', body);
    return res.data as { withdrawal: WithdrawalRecord; availableChips: number };
  } catch (e) {
    throw toError(e);
  }
}

/** GET /api/withdrawal/:id —— 单笔状态（未找到/非本人 → null）。 */
export async function fetchWithdrawal(id: string): Promise<WithdrawalRecord | null> {
  try {
    const res = await httpClient.get(`/withdrawal/${id}`);
    return (res.data as { withdrawal: WithdrawalRecord }).withdrawal ?? null;
  } catch (e) {
    const status = (e as { response?: { status?: number } })?.response?.status;
    if (status === 404) return null;
    throw toError(e);
  }
}

/** GET /api/withdrawals —— 当前账号的提现单（新→旧）。 */
export async function listWithdrawals(): Promise<WithdrawalRecord[]> {
  try {
    const res = await httpClient.get('/withdrawals');
    const d = res.data as { withdrawals?: WithdrawalRecord[] };
    return d?.withdrawals ?? [];
  } catch (e) {
    logger.warn('[withdrawalApi] GET /api/withdrawals failed:', withdrawalErrorMessage(e));
    return [];
  }
}

/**
 * 轮询到打款腿完成（paid）或超时。
 *
 * 状态机在服务端是异步的（托管执行器每 `TEXAS_APPCHAIN_POLL_MS` 轮一次打款），
 * 所以受理返回时通常是 `queued`；这里把它跑成 UI 可读的终局。
 * 超时不算错误——返回最后一次读数，由 UI 显示"仍在队列里"。
 */
export async function waitForPayout(
  id: string,
  opts: { timeoutMs?: number; intervalMs?: number; onUpdate?: (w: WithdrawalRecord) => void } = {},
): Promise<WithdrawalRecord | null> {
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const intervalMs = opts.intervalMs ?? 800;
  const deadline = Date.now() + timeoutMs;
  let last: WithdrawalRecord | null = null;
  for (;;) {
    try {
      const w = await fetchWithdrawal(id);
      if (w) {
        last = w;
        opts.onUpdate?.(w);
        if (w.status === 'paid') return w;
      }
    } catch (e) {
      logger.warn('[withdrawalApi] payout poll failed:', withdrawalErrorMessage(e));
    }
    if (Date.now() >= deadline) return last;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}
