// =============================================================================
// WalletButton.tsx —— 登录弹窗里"钱包入口"这一类按钮的共用形状
//
// 为什么单独成文件：原先 `WalletButton` 定义在 LoginModal 里再 export 给
// PrivyLoginEntry 用，于是 LoginModal ↔ PrivyLoginEntry 互相 import（一个环），
// 单测只能靠 `vi.mock('./LoginModal')` 把整棵 Provider 树挡掉。拆开后两边都只依赖这里。
//
// 设计口径（对齐首页/大厅那套冷玻璃语言，不再是白底细灰边的账本表单）：
//   · 两档语气 —— `primary` = 当下推荐的那条入口（实心主蓝，与首页 CTA 同一处理），
//     `glass` = 其余候选（玻璃面 + 细亮边 + 抬升阴影）；
//   · 字体走 `--pp-font-heading`（Sora），与首页按钮一致，不再硬写 'Inter'；
//   · 图标一律真图形（扩展自己经 EIP-6963 报上来的 data-URI 图标，或 lucide 线性
//     图标），**不再用六边形/菱形/链条这类 Unicode 文本字符**——那是"账本风 +
//     占位符感"最重的一处：跨平台字形不一致，且看着像没做完。
//   · 命中区 ≥46px、有 :focus-visible 环（键盘用户要能看见自己在哪）。
// =============================================================================

import React from 'react';
import styled, { css } from 'styled-components';
import { KeyRound, Wallet as WalletIcon } from 'lucide-react';

export type WalletButtonTone = 'primary' | 'glass';

export const WalletButton = styled.button<{ $tone: WalletButtonTone }>`
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.625rem;
  width: 100%;
  min-height: 46px;
  padding: 0.7rem 0.9rem;
  font-family: var(--pp-font-heading);
  font-size: 0.92rem;
  font-weight: 600;
  letter-spacing: -0.01em;
  cursor: pointer;
  transition:
    background-color var(--pp-dur-fast) var(--pp-ease),
    border-color var(--pp-dur-fast) var(--pp-ease),
    box-shadow var(--pp-dur-fast) var(--pp-ease),
    transform var(--pp-dur-fast) var(--pp-ease);

  ${({ $tone }) =>
    $tone === 'primary'
      ? css`
          border: 1px solid var(--pp-primary-700);
          background: var(--pp-primary);
          color: #ffffff;
          box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);

          &:hover:not(:disabled) {
            background: var(--pp-primary-700);
            box-shadow: 0 6px 18px rgba(29, 78, 216, 0.22);
            transform: translateY(-1px);
          }

          &:focus-visible {
            outline: 2px solid var(--pp-primary-700);
            outline-offset: 2px;
          }
        `
      : css`
          border: 1px solid var(--pp-border);
          background: var(--pp-glass-strong);
          color: var(--pp-ink);
          box-shadow: var(--pp-shadow-glass);

          &:hover:not(:disabled) {
            border-color: var(--pp-primary-300);
            background: var(--pp-surface);
            box-shadow: var(--pp-shadow-glass-strong);
            transform: translateY(-1px);
          }

          &:focus-visible {
            outline: 2px solid var(--pp-primary);
            outline-offset: 2px;
          }
        `}

  &:active:not(:disabled) {
    transform: scale(0.99);
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
    box-shadow: none;
  }
`;

const IconBox = styled.span`
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  flex-shrink: 0;

  img {
    width: 20px;
    height: 20px;
    border-radius: 4px;
    display: block;
  }
`;

/**
 * 入口图标：优先用钱包自己经 EIP-6963 报上来的 `icon`（data URI，各家真 logo），
 * 没有再退到 lucide 线性图标。`kind` 只决定兜底图形。
 */
export const WalletGlyph: React.FC<{ icon?: string | null; kind?: 'evm' | 'privy' }> = ({
  icon,
  kind = 'evm',
}) => (
  <IconBox className="pp-wallet-icon" aria-hidden="true">
    {icon ? (
      <img src={icon} alt="" />
    ) : kind === 'privy' ? (
      <KeyRound size={18} strokeWidth={1.6} />
    ) : (
      <WalletIcon size={18} strokeWidth={1.6} />
    )}
  </IconBox>
);
