import { describe, it, expect } from 'vitest';
import { settlementEventLine } from './actionLabels';

/**
 * `settlementEventLine` 的回归钉板。
 *
 * 起因是 2026-10-12 实机 DOM 里牌桌消息条显示
 * `Hand #1791779585: settlement settled (appchain · binding 0x17696…)`：
 * 「settlement」这个标签后面直接跟服务端原词 `settled`（与凭证印章上修掉的
 * 同一族缺陷，只是另一条渲染腿），而 `#1791779585` 是 handId（unix 时间戳），
 * 不是手数。
 */

// t 只登记本函数用到的 key；未登记的 key 原样回显，
// 于是「用了没登记的 key」在断言里会显形成 key 名本身。
const LEXICON: Record<string, string> = {
  'game_hd_hand-lbl': 'Hand',
  'game_rc_binding': 'On-chain anchor',
  'game_rc_block': 'Block',
  'game_evt_settlement-this-hand': 'This hand',
  'settlement_settled-stamp': 'settled on-chain',
  'settlement_refused-stamp': 'settlement refused (reconciliation)',
  'settlement_failed-stamp': 'settlement failed',
  'settlement_pending-stamp': 'pending on-chain',
  'game_rc_no-settlement': 'no settlement record',
};
const t = (k: string) => LEXICON[k] ?? k;

describe('settlementEventLine', () => {
  it('手数存在时用手数，状态走 settlementStatusLabel（不再出现 "settlement settled"）', () => {
    const line = settlementEventLine(
      { handSeq: 110, status: 'settled', exit: 'appchain' },
      t,
    );
    expect(line).toBe('Hand #110: settled on-chain · appchain');
    // 反向钉板：标签与原词并排就是这次要修的形态
    expect(line.includes('settlement settled')).toBe(false);
  });

  it('手数缺失时不把手 id（unix 时间戳）当手数印出来', () => {
    const line = settlementEventLine({ status: 'settled', exit: 'legacy' }, t);
    expect(line).toContain('This hand');
    expect(/\b17\d{8}\b/.test(line)).toBe(false);
    expect(line).toBe('This hand: settled on-chain · legacy');
  });

  it('出口串保持原样不翻译（协议身份，译它等于改元数据）', () => {
    const line = settlementEventLine(
      { handSeq: 3, status: 'settled', exit: 'legacy(dev)' },
      t,
    );
    expect(line).toContain('legacy(dev)');
  });

  it('链上锚与区块用本地化标签，锚值截断展示', () => {
    const line = settlementEventLine(
      {
        handSeq: 7,
        status: 'settled',
        exit: 'dual',
        handBinding: '0x17696abcdef123456789',
        blockNumber: 4211,
      },
      t,
    );
    expect(line).toBe(
      'Hand #7: settled on-chain · dual · On-chain anchor 0x17696abcde… · Block #4211',
    );
  });

  it('未登记的状态枚举原样透出（新状态必须在 QA 眼里显形）', () => {
    const line = settlementEventLine(
      { handSeq: 1, status: 'reverted', exit: 'appchain' },
      t,
    );
    expect(line).toContain('reverted');
  });

  it('状态为空时不生成半截句子', () => {
    const line = settlementEventLine({ handSeq: 1 }, t);
    expect(line).toBe('Hand #1: no settlement record');
  });
});
