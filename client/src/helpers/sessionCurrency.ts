/**
 * 币种标签的单一入口。
 *
 * 两件事不要混：
 * 1. **元币（native token）**——钱包会话决定它是谁：Monad 钱包会话是 MON，
 *    Starknet 会话是 STRK。金库余额 / 买入花费 / 领取金额都是这个单位。
 * 2. **筹码（chips）**——牌桌内的一切金额（买入额、余量、底池、下注签）都是
 *    chips，1 元币 = 1,000 chips（`starknet/config.CHIPS_PER_STRK`），
 *    筹码永远不叫 STRK，也不随链上币种改名。
 *
 * 组件里不要再自己拼 `' STRK'` 字面量，也不要为两种会话开两套 locale key：
 * 文案带币种的一律过 `withSessionCurrency()`，金额带单位的一律过
 * `formatSessionMoney()`。
 */
import { isMonadSession } from '../starknet/monadWallet';
import { chipsToStrkText } from '../starknet/config';

/** 当前会话的元币符号（Monad 会话 = MON，其余 = STRK）。 */
export function nativeCurrencySymbol(): 'MON' | 'STRK' {
  return isMonadSession() ? 'MON' : 'STRK';
}

/**
 * 把 locale 文案里的元币名改写成当前会话的币种：
 * "STRK Balance" → "MON Balance"，"Rate: 1 STRK = 1,000 chips" →
 * "Rate: 1 MON = 1,000 chips"。
 * `\bSTRK\b` 不碰 "STRK20"（那是合约/钱包 API 的名字，不是单位）。
 */
export function withSessionCurrency(text: string): string {
  return text.replace(/\bSTRK\b/g, nativeCurrencySymbol());
}

/**
 * 金库筹码余额 → 「6.1000 MON」形式的会货币种文本（按 1 元币 = 1,000 chips
 * 折算，与领取弹窗 / 买入弹窗同一口径）。
 */
export function formatSessionMoney(chips: number): string {
  return `${chipsToStrkText(chips)} ${nativeCurrencySymbol()}`;
}
