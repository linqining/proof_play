/**
 * 大厅「证明状态灯」的数据源（迁移时补齐的 UI：design/proofplay-site 里没有
 * 桌列表，也就没有这块；结构与语义沿用 design/proofplay-table flow-4 的
 * TableCard 证明带，但数字全部来自真实接口）。
 *
 * 真实来源（只读，不新增服务端字段）：
 *   GET /api/tables/:id/history        → 已记录手数 + 最新 handSeq
 *   GET /api/tables/:id/hands/:seq/proof → 该手每层洗牌证明的 verified 标志
 *
 * 语义纪律：绿色只给「最新一手的全部洗牌层证明都已验证」这一种情况；
 * 未验证 / 取不到记录一律中性色，不借用验证绿。
 */
import { useEffect, useRef, useState } from 'react';
import { api } from '../api/secretPokerClient';
import { logger } from '../helpers/logger';

export type ProofState = 'loading' | 'verified' | 'pending' | 'none' | 'unavailable';

export interface TableProofStat {
  state: ProofState;
  /** history 里已落账的手数 */
  handsRecorded: number;
  /** 最新一手已验证的洗牌证明层数 */
  verifiedLayers: number;
  /** 最新一手的洗牌证明层数 */
  totalLayers: number;
}

const LOADING: TableProofStat = {
  state: 'loading',
  handsRecorded: 0,
  verifiedLayers: 0,
  totalLayers: 0,
};

async function loadOne(tableId: number): Promise<TableProofStat> {
  try {
    const history = await api.getHandHistory(tableId);
    const hands = Array.isArray(history) ? history.length : 0;
    if (hands === 0) {
      return { state: 'none', handsRecorded: 0, verifiedLayers: 0, totalLayers: 0 };
    }
    // 不假设服务端返回顺序：手号取最大值
    const latest = history.reduce(
      (max, h) => Math.max(max, Number(h?.handSeq) || 0),
      0,
    );
    if (latest <= 0) {
      return { state: 'unavailable', handsRecorded: hands, verifiedLayers: 0, totalLayers: 0 };
    }
    const proof = await api.getHandProof(tableId, latest);
    const layers = Array.isArray(proof?.layers) ? proof.layers : [];
    if (layers.length === 0) {
      return { state: 'unavailable', handsRecorded: hands, verifiedLayers: 0, totalLayers: 0 };
    }
    const verified = layers.filter((l) => l?.verified === true).length;
    return {
      state: verified === layers.length ? 'verified' : 'pending',
      handsRecorded: hands,
      verifiedLayers: verified,
      totalLayers: layers.length,
    };
  } catch (err) {
    // 旧构建没有 history/proof 端点：显示「取不到」，不显示成已验证
    logger.warn('[useTableProofs] proof status failed for table', tableId, err);
    return { state: 'unavailable', handsRecorded: 0, verifiedLayers: 0, totalLayers: 0 };
  }
}

/**
 * 按桌拉一次证明状态（同表只拉一次；桌列表变化时只补新出现的桌）。
 * 返回 `{ [tableId]: TableProofStat }`，未知桌由调用方按 loading 渲染骨架。
 */
export function useTableProofs(tableIds: number[]): Record<number, TableProofStat> {
  const [stats, setStats] = useState<Record<number, TableProofStat>>({});
  const requested = useRef<Set<number>>(new Set());
  // 依赖用稳定的字符串键，避免每次渲染新建数组导致的重复 effect
  const key = tableIds.join(',');

  useEffect(() => {
    const ids = key
      .split(',')
      .map(Number)
      .filter((id) => Number.isFinite(id) && !requested.current.has(id));
    if (ids.length === 0) return;
    ids.forEach((id) => requested.current.add(id));
    setStats((prev) => {
      const next = { ...prev };
      ids.forEach((id) => {
        next[id] = LOADING;
      });
      return next;
    });

    // 与 SecretPokerLobby 的买入补拉同一口径：不在 cleanup 里作废结果，
    // 否则 dev StrictMode 双挂载会把第一次结果丢掉、状态永远停在 loading。
    void Promise.all(ids.map(async (id) => [id, await loadOne(id)] as const)).then(
      (pairs) => {
        setStats((prev) => {
          const next = { ...prev };
          pairs.forEach(([id, val]) => {
            next[id] = val;
          });
          return next;
        });
      },
    );
  }, [key]);

  return stats;
}
