import React, { useContext } from 'react';
import styled from 'styled-components';
import contentContext from '../../../context/content/contentContext';
import { Table } from '../../../types/game';

/**
 * 街段进度轨（方案 C 版）—— 设计稿 flow1-game-loop 的 PHASE_STEPS 玻璃药丸条：
 * 翻前 / 翻牌 / 转牌 / 河牌 / 摊牌，由 roundState + 公共牌数推导。
 *
 * 配色纪律：当前街 = 冰蓝实底（主色），已过 = slate 文字，待 = 更淡 slate。
 * 旧的「done = 翡翠实心」换掉了——绿色在本产品里只表示「已验证」，
 * 阶段进度不是验证语义。
 */
const Rail = styled.div`
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 4px 8px;
  border-radius: var(--pp-radius-full);
  background: rgba(255, 255, 255, 0.72);
  backdrop-filter: blur(16px) saturate(1.15);
  -webkit-backdrop-filter: blur(16px) saturate(1.15);
  border: 1px solid rgba(255, 255, 255, 0.65);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04), 0 8px 24px rgba(15, 23, 42, 0.06);
`;

const Step = styled.span<{ $state: 'done' | 'cur' | 'todo' }>`
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border-radius: var(--pp-radius-full);
  padding: 3px 10px;
  font-family: var(--pp-font-heading);
  font-size: 10px;
  letter-spacing: 0.04em;
  white-space: nowrap;
  transition:
    background-color var(--pp-dur-base) var(--pp-ease),
    color var(--pp-dur-base) var(--pp-ease);
  /* 当前街：实底 + 白字 + 前置圆点；已过 slate；待 = 更淡。形状 + 底色双通道，
     不单靠颜色区分（读字即可判断进度）。 */
  ${({ $state }) => {
    if ($state === 'cur')
      return `background: var(--pp-primary); color: #fff; font-weight: 600;`;
    if ($state === 'done') return `color: var(--pp-ink-muted);`;
    return `color: rgba(148, 163, 184, 0.85);`;
  }}
  i {
    width: 5px;
    height: 5px;
    border-radius: 50%;
    display: block;
    flex: none;
    background: currentColor;
    opacity: ${({ $state }) => ($state === 'cur' ? 1 : 0.5)};
  }
`;

const STREET_KEYS = [
  'game_rail_preflop',
  'game_rail_flop',
  'game_rail_turn',
  'game_rail_river',
  'game_rail_showdown',
] as const;

export function currentStreetIndex(table: Table): number {
  // reveal 子阶段与其下注街同节点；showdown* → 摊牌
  const rs = table.roundState;
  if (rs === 'showdown' || rs === 'showdownReveal' || rs === 'handComplete') return 4;
  const n = table.board?.length ?? 0;
  if (rs === 'preFlop' || rs === 'preFlopReveal' || n === 0) return 0;
  if (rs === 'flop' || rs === 'flopReveal' || n === 3) return 1;
  if (rs === 'turn' || rs === 'turnReveal' || n === 4) return 2;
  if (rs === 'river' || rs === 'riverReveal' || n === 5) return 3;
  return 0;
}

export const StreetRail: React.FC<{ table: Table }> = ({ table }) => {
  const { getLocalizedString } = useContext(contentContext)!;
  const cur = currentStreetIndex(table);
  return (
    <Rail role="group" aria-label={getLocalizedString('game_rail_aria')}>
      {STREET_KEYS.map((key, i) => {
        const label = getLocalizedString(key);
        const state = i < cur ? 'done' : i === cur ? 'cur' : 'todo';
        return (
          <Step
            key={key}
            as="span"
            $state={state}
            aria-current={state === 'cur' ? 'step' : undefined}
          >
            <i aria-hidden="true" />
            {label}
          </Step>
        );
      })}
    </Rail>
  );
};

export default StreetRail;
