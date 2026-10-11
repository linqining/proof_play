/**
 * 大厅派生数据（玻璃实验室 / 方案 C 迁移阶段新增）。
 *
 * 纪律：
 * · 一切数字都来自服务端下发的真实字段（桌台摘要 maxPlayers /
 *   currentNumberPlayers / smallBlind / bigBlind / minBuyIn / maxBuyIn / closed），
 *   缺字段就返回 null，由 UI 显示占位「—」，绝不编一个数。
 * · 座位点数量 = tableSeatCount(table.maxPlayers)（helpers/seatLayout 与牌桌同源），
 *   不硬编码 5 或 9。
 * · 档位筛选是真的按 bigBlind 过滤，不是原型的纯视觉 tabs。
 */
import type { LobbyTableSummary } from '../types/game';
import { tableSeatCount } from './seatLayout';

export type StakeLevel = 'all' | 'micro' | 'low' | 'mid';

/** 筛选档位顺序（UI tabs 直接用这个数组渲染）。 */
export const STAKE_LEVELS: StakeLevel[] = ['all', 'micro', 'low', 'mid'];

/**
 * bigBlind → 档位阈值：≤100 micro，≤500 low，其余 mid。
 * 阈值只用于「筛选」这一显示维度，不改变任何服务端金额。
 */
export function stakeLevelOf(bigBlind: number | undefined): Exclude<StakeLevel, 'all'> {
  const bb = typeof bigBlind === 'number' && Number.isFinite(bigBlind) ? bigBlind : 0;
  if (bb <= 100) return 'micro';
  if (bb <= 500) return 'low';
  return 'mid';
}

export function matchesStakeLevel(table: LobbyTableSummary, level: StakeLevel): boolean {
  return level === 'all' || stakeLevelOf(table.bigBlind) === level;
}

/** 桌卡状态：只由 closed 标志 + 真实在座人数推导。 */
export type TableStatus = 'closed' | 'full' | 'almost-full' | 'running' | 'waiting';

export interface TableDerived {
  status: TableStatus;
  /** 已入座人数（服务端 currentNumberPlayers，缺省 0） */
  taken: number;
  /** 座位上限：与牌桌座位环同一推导（maxPlayers 优先） */
  seats: number;
  /** 买入区间：摘要没有就等 REST 快照补，两边都没有 → null */
  buyInMin: number | null;
  buyInMax: number | null;
}

export function deriveTable(
  table: LobbyTableSummary,
  detail?: { min: number | null; max: number | null },
): TableDerived {
  const seats = tableSeatCount(table.maxPlayers);
  const taken = Math.max(0, table.currentNumberPlayers ?? 0);
  const closed = table.closed === true;

  const status: TableStatus = closed
    ? 'closed'
    : taken >= seats
      ? 'full'
      : taken >= Math.max(2, seats - 1)
        ? 'almost-full'
        : taken > 0
          ? 'running'
          : 'waiting';

  return {
    status,
    taken,
    seats,
    buyInMin: table.minBuyIn ?? detail?.min ?? null,
    buyInMax: table.maxBuyIn ?? detail?.max ?? null,
  };
}

/** 大厅页头的真实汇总（有几张桌开着、共多少人入座）。 */
export function lobbyTotals(tables: LobbyTableSummary[]): {
  open: number;
  seated: number;
} {
  return tables.reduce(
    (acc, t) => {
      if (t.closed === true) return acc;
      acc.open += 1;
      acc.seated += Math.max(0, t.currentNumberPlayers ?? 0);
      return acc;
    },
    { open: 0, seated: 0 },
  );
}
