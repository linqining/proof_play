import React from 'react';
import styled, { keyframes } from 'styled-components';
import Loader from './Loader';

const fadeIn = keyframes`
  from { opacity: 0; }
  to { opacity: 1; }
`;

// 玻璃加载屏：neutral 冷底 + 极淡 slate 横纹，只提供尺度感，不做纸面纹理模拟。
const StyledLoadingScreen = styled.div`
  width: 100%;
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  overflow: hidden;
  background: var(--pp-neutral-50);
  animation: ${fadeIn} 0.3s ease-out;

  &::before {
    content: '';
    position: absolute;
    inset: 0;
    background: repeating-linear-gradient(
      180deg,
      transparent 0 27px,
      rgba(15, 23, 42, 0.04) 27px 28px
    );
    pointer-events: none;
  }
`;

const LoadingScreen: React.FC = () => (
  <StyledLoadingScreen>
    <Loader />
  </StyledLoadingScreen>
);

export default LoadingScreen;
