import React, { useContext } from 'react';
import styled, { keyframes } from 'styled-components';
import contentContext from '../../context/content/contentContext';

// 加载态：一张牌面（A♠）绕纵轴翻转 + 品牌题字与副标。
// 牌面口径与 craft 牌面（game/PokerCard）一致：白底、冷墨 hairline、圆角 + 卡片阴影。
const spin = keyframes`
  0% { transform: rotateY(0deg); }
  100% { transform: rotateY(360deg); }
`;

const Wrapper = styled.div`
  perspective: 800px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
`;

const CardContainer = styled.div`
  width: clamp(56px, 14vw, 72px);
  height: clamp(78px, 20vw, 102px);
  transform-style: preserve-3d;
  animation: ${spin} 1.6s ease-in-out infinite;
`;

const CardFace = styled.div`
  width: 100%;
  height: 100%;
  background: var(--pp-surface);
  border: 1px solid rgba(15, 23, 42, 0.06);
  border-radius: var(--pp-radius-md);
  box-shadow: var(--pp-shadow-card);
  position: relative;
  color: ${({ theme }) => theme.colors.fontColorDark};

  /* 牌面内衬：距边 5px 的一圈细 hairline，让翻转的牌面读起来像一张真牌 */
  &::before {
    content: '';
    position: absolute;
    inset: 5px;
    border: 1px solid var(--pp-border);
    border-radius: var(--pp-radius-sm);
  }
`;

const Corner = styled.span`
  position: absolute;
  left: 7px;
  top: 5px;
  font-family: ${({ theme }) => theme.fonts.fontFamilySansSerif};
  font-variant-numeric: tabular-nums;
  font-size: clamp(14px, 3.4vw, 17px);
  font-weight: 700;
  line-height: 1.05;
  letter-spacing: -0.02em;
  text-align: center;

  i {
    display: block;
    font-style: normal;
    font-size: 0.85em;
    line-height: 1;
  }
`;

const Pip = styled.span`
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: clamp(22px, 5.6vw, 30px);
  line-height: 1;
`;

const LogoText = styled.div`
  margin-top: 1.8rem;
  font-family: var(--pp-font-heading);
  font-size: 1.35rem;
  font-weight: 700;
  color: ${({ theme }) => theme.colors.fontColorDark};
  letter-spacing: -0.01em;
`;

const Tagline = styled.div`
  margin-top: 0.45rem;
  font-family: ${({ theme }) => theme.fonts.fontFamilySansSerif};
  font-size: 0.72rem;
  /* 原来是大写 + 0.18em 字距的注记腔，现在收敛为普通浅灰说明文字 */
  color: var(--pp-ink-muted);
  letter-spacing: 0.04em;
`;

const Loader: React.FC = () => {
  const { getLocalizedString } = useContext(contentContext)!;
  return (
    <Wrapper>
      <CardContainer>
        <CardFace>
          <Corner>
            A
            <i>♠</i>
          </Corner>
          <Pip>♠</Pip>
        </CardFace>
      </CardContainer>
      <LogoText>ProofPlay Poker</LogoText>
      <Tagline>{getLocalizedString('common_loading')}</Tagline>
    </Wrapper>
  );
};

export default Loader;
