import styled from 'styled-components';

/**
 * 行动区容器（牌桌页脚右侧）。
 *
 * 迁移要点（对齐设计稿 flow1-game-loop 的教训）：行动栏走 **文档流**，
 * 不再 position:fixed —— 旧的浮层 HUD 会盖住下沿/右下座位卡（设计稿
 * 同一条注释：action bar in normal flow, NOT absolutely positioned）。
 * 现在它坐在 PlayLedger 的 Footer 里，与英雄卡同一行，缩放由外层
 * ledger/TableStage 统一处理，因此这里不再需要 responsiveScale 台阶。
 */
export const UIWrapper = styled.div`
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  grid-gap: 0.5rem;
  flex: 1;
  min-width: 0;
  width: 100%;
  /* 外层 Footer 已经是玻璃板；这里再叠一层不透明玻璃会读成"白板上又贴了块白板"
     （1280×720 实机走查）。改成轻透的嵌入式面板：只留细边 + 极淡底。 */
  background: rgba(255, 255, 255, 0.38);
  backdrop-filter: blur(10px) saturate(1.1);
  -webkit-backdrop-filter: blur(10px) saturate(1.1);
  border: 1px solid rgba(255, 255, 255, 0.55);
  border-radius: var(--pp-radius-lg);
  padding: 0.85rem 1rem;
  /* Avoid overscroll chaining from the HUD into the page */
  overscroll-behavior: contain;
  max-width: 100%;

  /* 窄屏（舞台缩放后仍拥挤时）行动钮换两列，保证 44px 触控目标不被压扁 */
  @media screen and (max-width: 860px) {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
`;
