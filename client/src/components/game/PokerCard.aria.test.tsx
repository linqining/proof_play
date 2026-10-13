import React from 'react';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import PokerCard from './PokerCard';
import contentContext from '../../context/content/contentContext';

/**
 * 牌背的无障碍标签必须走 i18n。
 *
 * 这两条标签以前是硬编码（`sealed card ${n}` 与 `加密牌（未开牌）`）：英文界面
 * 读到小写自造串，中文界面的读屏用户反倒没事——是"哪种语言的用户拿到坏文本"
 * 这种不对称缺陷。测试用桩 `getLocalizedString` 回显 `[key]`，因此一旦有人把
 * 文案改回硬编码，断言立刻失败。
 */
const stub = (value: string) => ({
  isLoading: false,
  staticPages: null,
  getLocalizedString: (key: string) => `[${key}]${value}`,
});

const wrap = (el: React.ReactNode, value = '') =>
  render(<contentContext.Provider value={stub(value)}>{el}</contentContext.Provider>);

describe('PokerCard sealed back aria-label', () => {
  it('有牌序时用手牌序，标签本体来自 locale key', () => {
    const { container } = wrap(<PokerCard card={null} sealedIndex={3} />);
    const back = container.querySelector('[aria-label]');
    expect(back).not.toBeNull();
    expect(back!.getAttribute('aria-label')).toBe('[game_a11y_sealed-card] 3');
  });

  it('没有牌序时用通用「加密牌」标签，且不残留硬编码中文', () => {
    const { container } = wrap(<PokerCard card={null} />);
    const label = container.querySelector('[aria-label]')!.getAttribute('aria-label');
    expect(label).toBe('[game_a11y_encrypted-card]');
    expect(label!.includes('加密牌')).toBe(false);
  });

  it('牌面本身不受影响：有牌时不渲染牌背', () => {
    const { container } = wrap(<PokerCard card={{ suit: 'h', rank: 'A' }} />);
    expect(container.querySelector('.pp-card-back-lattice')).toBeNull();
  });
});
