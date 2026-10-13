import styled from 'styled-components';

/* 信息条（玻璃语言）：浅灰玻璃 + 细边，不再是纸墨反白胶囊。
   不用 opacity 降淡——半透会让 11px 正文掉到不可读对比度。 */
export const InfoPill = styled.div`
  display: flex;
  justify-content: center;
  width: 100%;
  align-items: center;
  padding: 0.5rem 2rem;
  text-align: center;
  background: var(--pp-neutral-100);
  margin: 0.5rem 0;
  color: var(--pp-ink-soft);
  border: 1px solid var(--pp-border);
  border-radius: var(--pp-radius-full);
`;
