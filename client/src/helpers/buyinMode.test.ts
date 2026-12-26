// =============================================================================
// buyinMode.test.ts — "这笔买入走哪条腿"的判据
//
// 钉的是 2026-10-14 那次误伤：守卫写成"没桥一律禁用"，把"用 note 账上的筹码
// 坐下"这条合法路堵死了（服务端 shortfall 为 0 时本来就不发链上 tx）。
// 所以判据必须是**三条**而不是两条：够筹码=账本腿、不够但有桥=锁 MON、
// 两者都没有=不可成交。
// =============================================================================

import { describe, it, expect } from 'vitest';
import { buyinMode } from './buyinMode';

describe('buyinMode', () => {
  it('note 账上够 → 走账本腿，**与有没有桥无关**（这条就是那次误伤）', () => {
    expect(buyinMode({ bridgeConfigured: false, ledgerChips: 10_000, amount: 10_000 })).toBe('ledger');
    expect(buyinMode({ bridgeConfigured: true, ledgerChips: 10_000, amount: 1_000 })).toBe('ledger');
  });

  it('不够 + 有桥 → 走链上锁仓腿', () => {
    expect(buyinMode({ bridgeConfigured: true, ledgerChips: 500, amount: 1_000 })).toBe('chain');
    expect(buyinMode({ bridgeConfigured: true, ledgerChips: 0, amount: 1_000 })).toBe('chain');
  });

  it('不够 + 没桥 → 不可成交（这才该是禁用主操作的那一格）', () => {
    expect(buyinMode({ bridgeConfigured: false, ledgerChips: 0, amount: 1_000 })).toBe('unavailable');
    expect(buyinMode({ bridgeConfigured: false, ledgerChips: 9_999, amount: 10_000 })).toBe('unavailable');
  });

  it('金额 0 / 负数不许被当成"账本够"（否则空表单会被放行）', () => {
    expect(buyinMode({ bridgeConfigured: false, ledgerChips: 999, amount: 0 })).toBe('unavailable');
    expect(buyinMode({ bridgeConfigured: true, ledgerChips: 999, amount: 0 })).toBe('chain');
    expect(buyinMode({ bridgeConfigured: false, ledgerChips: 999, amount: -5 })).toBe('unavailable');
  });

  it('反向对照：把判据退化成"没桥一律禁用"，第一条就会翻红', () => {
    const buggy = (o: { bridgeConfigured: boolean }) => (o.bridgeConfigured ? 'ok' : 'unavailable');
    // 有筹码、没桥：旧写法判不可成交，新判据判 ledger
    expect(buggy({ bridgeConfigured: false })).toBe('unavailable');
    expect(buyinMode({ bridgeConfigured: false, ledgerChips: 10_000, amount: 10_000 })).toBe('ledger');
  });
});
