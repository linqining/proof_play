// =============================================================================
// PrivyGuestBind.tsx — guest 会话的「绑定邮箱」入口（抽屉里）
//
// 为什么这条必须存在：guest 会话的钱包只在这台浏览器的 Privy 本地状态里。清缓存、
// 换设备、换个浏览器 = 地址变了 = 那个地址上的 chips 与 MON 再也找不回来。
// 零摩擦路径拿掉的正是"注册"这道门，所以补偿动作（绑邮箱 → 变成可恢复的正式账户）
// 必须摆在玩家看得见的位置，而不是等他自己去找。
//
// 只在 `user.isGuest` 为真时渲染：绑上邮箱后 Privy 把 isGuest 翻成 false，
// 这一行自己消失，不需要额外的状态清理。
//
// 挂在 NavMenu 里，且外层必须已经确认 `isPrivyMounted()`——没有 PrivyProvider 的
// 树里调 usePrivy() 会抛（2026-10-11 那次白屏就是这条规则）。
// =============================================================================

import React from 'react';
import styled from 'styled-components';
import { usePrivy } from '@privy-io/react-auth';
import { Mail } from 'lucide-react';

interface PrivyGuestBindProps {
  ctaLabel: string;
  note: string;
}

const Row = styled.div`
  display: flex;
  align-items: center;
  gap: 0.6rem;
  margin-top: 0.6rem;
  padding: 0.6rem 0.7rem;
  border: 1px solid var(--pp-glass-edge);
  border-radius: var(--pp-radius-sm);
  background: var(--pp-glass);
`;

const Note = styled.p`
  flex: 1;
  margin: 0;
  font-size: 0.72rem;
  line-height: 1.45;
  color: var(--pp-ink-muted);
`;

const Cta = styled.button`
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.4rem 0.7rem;
  border: 1px solid var(--pp-primary-700);
  border-radius: var(--pp-radius-xs);
  background: var(--pp-primary);
  color: #fff;
  font-family: var(--pp-font-heading);
  font-size: 0.74rem;
  font-weight: 600;
  cursor: pointer;

  &:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.35);
  }
`;

const PrivyGuestBind: React.FC<PrivyGuestBindProps> = ({ ctaLabel, note }) => {
  const { ready, authenticated, user, linkEmail } = usePrivy();
  if (!ready || !authenticated || !user?.isGuest) return null;

  return (
    <Row data-testid="guest-bind-email">
      <Note>{note}</Note>
      <Cta type="button" onClick={linkEmail}>
        <Mail size={13} aria-hidden="true" />
        <span>{ctaLabel}</span>
      </Cta>
    </Row>
  );
};

export default PrivyGuestBind;
