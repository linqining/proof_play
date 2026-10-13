// =============================================================================
// potRakeRow.test.tsx — 彩池拆解里"桌台累计台费"这一行的出现/不出现规则
//
// 钉住 #58：服务端原先只有一个台费字段 `rakeCollected`，它是**本手**口径（每手开局
// 清零），于是"这桌一共抽了多少"在接口上恒读 0；现在多了一个跨手不清零的
// `rakeCollectedTotal`（写入口与幂等口径见 texas `pokergame::rake::book_hand_rake`）。
// 客户端这边的责任有两条，都得是可执行的断言而不是"看着对"：
//   1. 两个口径**同时**出现时各读各的——累计行不得顶掉本手行（小票/证明对账都按单手读）；
//   2. 没抽过钱（0 / 老服务端不下发这个字段）时整行不渲染——0 值进牌桌是噪音，
//      而且 `undefined` 走 `fmt()` 会渲染成 "NaN"，那是界面层最容易漏的一种坏状态。
// =============================================================================

import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import contentContext from '../../../context/content/contentContext';
import type { ContentContextType } from '../../../context/content/contentContext';
import { PotBlock } from './PotBlock';
import type { Table } from '../../../types/game';

// 组件只用 getLocalizedString；测试里让"文案"就是 key 本身，这样断言钉的是
// "这一行走的是本地化 key"，而不是某个具体译文（译文在 locales/*.json 里另有覆盖）。
const ctx: ContentContextType = {
  isLoading: false,
  staticPages: null,
  getLocalizedString: (key: string) => key,
};

function makeTable(overrides: Partial<Table>): Table {
  return {
    id: 1,
    name: 'T1',
    limit: 0,
    maxPlayers: 9,
    players: {},
    seats: {},
    board: [],
    deck: null,
    button: 1,
    turn: 1,
    pot: 285,
    mainPot: 285,
    callAmount: null,
    minBet: 100,
    minRaise: 200,
    smallBlind: 50,
    bigBlind: 100,
    handOver: true,
    winMessages: [],
    winEvents: [],
    wentToShowdown: true,
    sidePots: [],
    rakeCollected: 15,
    rakeBps: 500,
    rakeCap: 1000,
    ...overrides,
  } as unknown as Table;
}

const fmt = (n: number) => new Intl.NumberFormat().format(n);

function renderBlock(table: Table) {
  return render(
    <contentContext.Provider value={ctx}>
      <PotBlock table={table} />
    </contentContext.Provider>,
  );
}

afterEach(cleanup);

describe('PotBlock 台费累计行', () => {
  it('本手与累计两个口径同时在场，各占一行、各读各的字段', () => {
    renderBlock(makeTable({ rakeCollected: 15, rakeCollectedTotal: 1234 }));

    // 本手行：标签带费率（5% = rakeBps/100），值是本手台费。
    // 注：本仓 vitest 没装 jest-dom，所以一律用 queryByText + not.toBeNull()。
    expect(screen.queryByText(/^game_pot_rake-lbl/)).not.toBeNull();
    expect(screen.queryByText(fmt(15))).not.toBeNull();

    // 累计行：独立标签 + 独立数值。
    expect(screen.queryByText('game_pot_rake-table-total-lbl')).not.toBeNull();
    expect(screen.queryByText(fmt(1234))).not.toBeNull();
  });

  it('抽过钱但本手是免抽手（本手 0）时，累计行仍然在场——它不该跟着单手清零', () => {
    renderBlock(makeTable({ rakeCollected: 0, rakeCollectedTotal: 145 }));
    // 本手 0 → 老设计回落"待收"文案，不显示数字
    expect(screen.queryByText('game_pot_rake-at-showdown')).not.toBeNull();
    expect(screen.queryByText('game_pot_rake-table-total-lbl')).not.toBeNull();
    expect(screen.queryByText(fmt(145))).not.toBeNull();
  });

  it('累计为 0 时整行不渲染（0 值进牌桌是噪音）', () => {
    renderBlock(makeTable({ rakeCollected: 15, rakeCollectedTotal: 0 }));
    expect(screen.queryByText('game_pot_rake-table-total-lbl')).toBeNull();
  });

  it('老服务端不下发该字段（undefined）时不得渲染出 NaN', () => {
    const { container } = renderBlock(makeTable({ rakeCollected: 15, rakeCollectedTotal: undefined }));
    expect(screen.queryByText('game_pot_rake-table-total-lbl')).toBeNull();
    // fmt(undefined as any) 会得到 "NaN"——界面里出现它说明判空漏了
    expect(container.textContent).not.toContain('NaN');
  });
});
