import React, { useContext } from 'react';
import styled from 'styled-components';
import contentContext from '../../../context/content/contentContext';

/**
 * 凭证内嵌街段轨（按公共牌数 + 是否摊牌推导；HandReceipt 用）。
 */
const Rail = styled.div`
  display: flex;
  align-items: center;
  gap: 0;
  margin-bottom: 8px;
`;

const Node = styled.span<{ $done: boolean }>`
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-family: ${({ theme }) => theme.fonts.fontFamilySansSerif};
  font-size: 9px;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: ${({ $done }) => ($done ? 'var(--pp-primary-700)' : 'var(--pp-ink-faint)')};
  i {
    width: 8px;
    height: 8px;
    border: 1.5px solid currentColor;
    background: ${({ $done }) => ($done ? 'currentColor' : 'transparent')};
    display: inline-block;
  }
`;

const Line = styled.span<{ $done: boolean }>`
  flex: 1;
  height: 1px;
  margin: 0 4px;
  background: ${({ $done }) =>
    $done ? 'var(--pp-primary-300)' : 'var(--pp-border)'};
`;

const LABEL_KEYS = [
  'game_rail_preflop',
  'game_rail_flop',
  'game_rail_turn',
  'game_rail_river',
  'game_rail_showdown',
];

export const StreetRailLite: React.FC<{ boardCount: number; showdown: boolean }> = ({
  boardCount,
  showdown,
}) => {
  const { getLocalizedString } = useContext(contentContext)!;
  const cur =
    showdown || boardCount >= 5 ? 4 : boardCount === 4 ? 3 : boardCount === 3 ? 2 : boardCount > 0 ? 1 : 0;
  return (
    <Rail>
      {LABEL_KEYS.map((key, i) => (
        <React.Fragment key={key}>
          {i > 0 && <Line $done={i <= cur} />}
          <Node $done={i <= cur}>
            <i />
            {getLocalizedString(key)}
          </Node>
        </React.Fragment>
      ))}
    </Rail>
  );
};

export default StreetRailLite;
