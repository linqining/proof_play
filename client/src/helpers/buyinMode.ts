// =============================================================================
// buyinMode.ts — 这张买入单会走哪条腿（纯判据，不碰钱包/不碰 env）
//
// 2026-10-14 apex 实机点 Sit Down 抛 `L1Bridge 未配置`，第一版守卫写成
// "没桥就一律禁用"，结果把"用 note 账上的筹码坐下"这条完全合法的路一起堵死。
// 服务端本来就是这个口径（`useGameActions.ts` 里 shortfall 为 0 就
// "skipping on-chain deposit"），所以禁用条件必须贴着**这条腿真的走不通**，
// 而不是贴着**某个配置项没配**。判据单独成文件是为了能被真单元测试到，
// 而不是只在源码里做正则。
// =============================================================================

export type BuyinMode = 'ledger' | 'chain' | 'unavailable';

export function buyinMode(o: {
  /** 构建期有没有配 L1Bridge 地址（`VITE_MONAD_L1BRIDGE_ADDRESS`）。 */
  bridgeConfigured: boolean;
  /** 服务端 note 账上已有的筹码（`chipsAmount`）。 */
  ledgerChips: number;
  /** 本次想买入的筹码数。 */
  amount: number;
}): BuyinMode {
  if (o.amount > 0 && o.ledgerChips >= o.amount) return 'ledger';
  return o.bridgeConfigured ? 'chain' : 'unavailable';
}
