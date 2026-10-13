import React from 'react';
import PokerChip from '../icons/PokerChip';
import { Input } from '../forms/Input';
import styled from 'styled-components';

interface ChipsAmountPillProps {
  chipsAmount: number;
  style?: React.CSSProperties;
}

const Wrapper = styled.div`
  position: relative;
  display: inline-block;

  & ${Input} {
    text-align: center;
    padding: 0.5rem 1rem 0.5rem 2rem;
    /* 只读筹码栏：浅灰玻璃底而不是纸底；靠底色+边框表达「不可编辑」，
       不用 opacity（会把等宽数字压成低对比） */
    background: var(--pp-neutral-100);
    color: var(--pp-ink);
    border: 1px solid var(--pp-border);
    border-radius: var(--pp-radius-full);
  }
`;

const IconWrapper = styled.label`
  position: absolute;
  width: 30px;
  height: 30px;
  z-index: 5;
  left: 5px;
  /* Input 基线 44px 后垂直居中 */
  top: 7px;
`;

const ChipsAmountPill: React.FC<ChipsAmountPillProps> = ({ chipsAmount, style }) => {
  return (
    <Wrapper style={style}>
      <IconWrapper htmlFor="chipsAmount">
        <PokerChip width="30" height="30" />
      </IconWrapper>
      <Input
        disabled
        type="text"
        size={10}
        value={new Intl.NumberFormat(document.documentElement.lang).format(
          chipsAmount,
        )}
        name="chipsAmount"
      />
    </Wrapper>
  );
};

export default ChipsAmountPill;
