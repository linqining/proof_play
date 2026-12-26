// =============================================================================
// devFaucetClient.ts — 测试网筹码 faucet 的 REST 客户端
//
// 端点 `POST /api/funding/dev-faucet`（服务端 `texas/src/dev_faucet.rs`）：
// **没有请求体参数** —— 收款方恒为会话钱包，金额与每地址终身上限都在服务端 env。
// 所以这里连 `{}` 之外都不发，客户端也不接受任何"帮我铸这么多"的入参：
// 那正是旧内联 handler 的形状（`{"wallet","amountWei"}` 随便填 + 匿名可调），
// 在公网不可开。
//
// 404 = 这条部署没开这个口（release 构建默认不注册）；503 = runtime 不是
// 嵌入式/PLAY 桌面（REAL 一律 fail-closed 拒）。两者都不是"用户点错了"，
// 界面上要落到"当前不可用"而不是"失败重试"。
// =============================================================================

import { httpClient } from '../helpers/httpClient';
import { logger } from '../helpers/logger';

export interface DevFaucetOutcome {
  ok: boolean;
  /** 本次铸出的筹码数（成功时）。 */
  creditedChips?: number;
  /** 铸后 note 余额（wei，字符串承载防溢出）。 */
  balanceWei?: string;
  /** 人读得懂的失败原因分类。 */
  reason?: 'unauthorized' | 'disabled' | 'ceiling' | 'chain' | 'network';
}

interface FaucetResponse {
  credited: number | string;
  creditedChips: number | string;
  balanceWei: string;
}

const WEI_PER_CHIP = 1_000_000_000_000_000n;

/** wei → chips（整数除，绝不四舍五入成"看起来更多"）。 */
export function weiToChips(wei: string | number | bigint): number {
  const w = BigInt(wei);
  return Number(w / WEI_PER_CHIP);
}

export async function requestDevFaucet(): Promise<DevFaucetOutcome> {
  try {
    const res = await httpClient.post<FaucetResponse>('/funding/dev-faucet', {});
    const creditedChips =
      res.data.creditedChips !== undefined
        ? Number(res.data.creditedChips)
        : weiToChips(res.data.credited);
    return { ok: true, creditedChips, balanceWei: res.data.balanceWei };
  } catch (e: unknown) {
    const status = (e as { response?: { status?: number } })?.response?.status;
    const reason: DevFaucetOutcome['reason'] =
      status === 401 || status === 403
        ? 'unauthorized'
        : status === 404 || status === 405
          ? 'disabled'
          : status === 409
            ? 'ceiling'
            : status === 503
              ? 'chain'
              : 'network';
    logger.warn('[devFaucet] request failed:', status, e);
    return { ok: false, reason };
  }
}
