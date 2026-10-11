import styled from 'styled-components';

/**
 * 座位基座（空位态）—— 方案 C 玻璃语言。
 * 从 Seat.tsx 抽出独立文件，避免 Seat.tsx 与 OccupiedSeat.tsx 之间的循环依赖
 * （Seat 导入 OccupiedSeat，OccupiedSeat 又需要 EmptySeat 做 styled 继承）。
 *
 * 观感对齐设计稿的圆形玻璃座碟：半透明白 + 细亮边 + 冰蓝虚线待入座态。
 * 空位/在座除了颜色差，另有文字（SEAT n · 空置）与形状（虚线边）区分。
 */
export const EmptySeat = styled.div`
  display: flex;
  justify-content: center;
  align-items: center;
  text-align: center;
  width: 120px;
  height: 120px;
  padding: 1rem;
  border-radius: 100%;
  background: rgba(255, 255, 255, 0.6);
  backdrop-filter: blur(14px) saturate(1.15);
  -webkit-backdrop-filter: blur(14px) saturate(1.15);
  border: 2px dashed rgba(148, 163, 184, 0.75);
  color: var(--pp-ink-muted);
  box-shadow: 0 6px 18px rgba(15, 23, 42, 0.08);
  transition:
    background-color var(--pp-dur-fast) var(--pp-ease),
    border-color var(--pp-dur-fast) var(--pp-ease),
    transform var(--pp-dur-fast) var(--pp-ease);

  p {
    margin-bottom: 0;
  }
`;
