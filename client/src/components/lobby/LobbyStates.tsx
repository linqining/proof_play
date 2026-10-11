/**
 * 大厅的加载/空态件（玻璃实验室）。
 * proofplay-site 只有 Landing + Fairness，桌列表的骨架屏与空态是这条迁移按
 * 同一套 tokens 补的设计：骨架 = glass 卡轮廓 + 中性微光扫过；
 * 空态 = 虚线玻璃面板 + 冰蓝主操作（没有假数据、没有装饰性验证绿）。
 */
import styled, { keyframes } from 'styled-components';
import { CircleDashed, ListChecks } from 'lucide-react';

const shimmer = keyframes`
  from { background-position: 200% 0; }
  to   { background-position: -200% 0; }
`;

const Bar = styled.div`
  height: 10px;
  border-radius: var(--pp-radius-full);
  background: linear-gradient(
    90deg,
    rgba(148, 163, 184, 0.16),
    rgba(148, 163, 184, 0.3),
    rgba(148, 163, 184, 0.16)
  );
  background-size: 200% 100%;
  animation: ${shimmer} 1.5s ease-in-out infinite;

  @media (prefers-reduced-motion: reduce) {
    animation: none;
  }
`;

const SkeletonCard = styled.li`
  list-style: none;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: var(--pp-space-md);
  border-radius: var(--pp-radius-lg);
  background: var(--pp-glass);
  border: 1px solid var(--pp-glass-border);
  box-shadow: var(--pp-shadow-glass);
`;

/** 与真实桌卡同尺寸占位（渲染 n 张由调用方决定）。 */
export function LobbySkeleton({ count = 3 }: { count?: number }) {
  return (
    <>
      {Array.from({ length: count }).map((_, i) => (
        <SkeletonCard key={i} aria-hidden="true">
          <Bar style={{ height: 30 }} />
          <div>
            <Bar style={{ width: '58%', height: 12 }} />
            <Bar style={{ width: '34%', height: 8, marginTop: 6 }} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <Bar style={{ height: 26 }} />
            <Bar style={{ height: 26 }} />
          </div>
          <Bar style={{ width: '70%' }} />
          <Bar style={{ height: 36 }} />
        </SkeletonCard>
      ))}
    </>
  );
}

const EmptyPanel = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 3rem 1.5rem;
  text-align: center;
  border-radius: var(--pp-radius-lg);
  border: 1px dashed var(--pp-border-strong);
  background: rgba(255, 255, 255, 0.55);
  backdrop-filter: blur(12px) saturate(1.1);
  -webkit-backdrop-filter: blur(12px) saturate(1.1);
  color: var(--pp-ink-muted);
`;

const EmptyTitle = styled.strong`
  font-family: var(--pp-font-heading);
  font-size: 1rem;
  font-weight: 600;
  color: var(--pp-ink);
`;

const EmptyDesc = styled.p`
  margin: 0;
  max-width: 46ch;
  font-size: 0.84rem;
  line-height: 1.6;
  color: var(--pp-ink-muted);
`;

const ActionButton = styled.button`
  appearance: none;
  margin-top: 6px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  font-family: var(--pp-font-heading);
  font-size: 0.82rem;
  font-weight: 600;
  padding: 8px 16px;
  border-radius: var(--pp-radius-md);
  border: 1px solid var(--pp-primary-700);
  background: var(--pp-primary);
  color: #fff;
  transition: background-color var(--pp-dur-fast) var(--pp-ease);

  &:hover {
    background: var(--pp-primary-700);
  }

  &:focus-visible {
    outline: 2px solid var(--pp-primary-700);
    outline-offset: 2px;
  }
`;

export interface LobbyEmptyProps {
  title: string;
  desc: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function LobbyEmpty({ title, desc, actionLabel, onAction }: LobbyEmptyProps) {
  return (
    <EmptyPanel role="status">
      <CircleDashed size={30} />
      <EmptyTitle>{title}</EmptyTitle>
      <EmptyDesc>{desc}</EmptyDesc>
      {actionLabel && onAction && (
        <ActionButton type="button" onClick={onAction}>
          <ListChecks size={14} />
          {actionLabel}
        </ActionButton>
      )}
    </EmptyPanel>
  );
}
