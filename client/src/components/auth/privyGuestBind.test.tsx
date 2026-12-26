// =============================================================================
// privyGuestBind.test.tsx — guest 会话的「绑定邮箱」那一行
//
// 判据只有一条主线：**该出现的时候出现，不该出现的时候一条 DOM 都不留**。
// guest 会话（user.isGuest=true）必须看得见这行——它背后是"清缓存就丢钱包"；
// 而绑过邮箱的正式账户、未登录、SDK 还没 ready 这三种形态下必须彻底不渲染
// （留着就是一句和当前身份无关的恐吓）。点击只发 linkEmail()，不碰别的。
// =============================================================================

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';

const h = vi.hoisted(() => ({
  privy: {
    ready: true,
    authenticated: true,
    user: { id: 'did_k_guest', isGuest: true } as { id: string; isGuest: boolean } | null,
    linkEmail: vi.fn(),
  },
}));

vi.mock('@privy-io/react-auth', () => ({
  usePrivy: () => h.privy,
}));

import PrivyGuestBind from './PrivyGuestBind';

const PROPS = { ctaLabel: 'LINK_EMAIL', note: 'ONLY_IN_THIS_BROWSER' };

const renderBind = () => render(<PrivyGuestBind {...PROPS} />);

describe('PrivyGuestBind', () => {
  beforeEach(() => {
    h.privy.ready = true;
    h.privy.authenticated = true;
    h.privy.user = { id: 'did_k_guest', isGuest: true };
    h.privy.linkEmail = vi.fn();
  });
  afterEach(() => cleanup());

  it('guest 会话：渲染说明 + 按钮，点击只发 linkEmail()', () => {
    renderBind();
    const row = screen.getByTestId('guest-bind-email');
    expect(row.textContent).toContain('ONLY_IN_THIS_BROWSER');
    fireEvent.click(screen.getByText('LINK_EMAIL'));
    expect(h.privy.linkEmail).toHaveBeenCalledTimes(1);
  });

  it('绑过邮箱（isGuest=false）：整行消失，不留一句无关的警告', () => {
    h.privy.user = { id: 'did_k_real', isGuest: false };
    renderBind();
    expect(screen.queryByTestId('guest-bind-email')).toBeNull();
  });

  it('未登录 / 没有 user / SDK 还没 ready：都不渲染', () => {
    h.privy.authenticated = false;
    renderBind();
    expect(screen.queryByTestId('guest-bind-email')).toBeNull();
    cleanup();

    h.privy.authenticated = true;
    h.privy.user = null;
    renderBind();
    expect(screen.queryByTestId('guest-bind-email')).toBeNull();
    cleanup();

    h.privy.user = { id: 'did_k_guest', isGuest: true };
    h.privy.ready = false;
    renderBind();
    expect(screen.queryByTestId('guest-bind-email')).toBeNull();
    // 反向对照：ready 一回来就必须出现（否则"不渲染"可能只是组件坏了）
    h.privy.ready = true;
    cleanup();
    renderBind();
    expect(screen.getByTestId('guest-bind-email')).toBeTruthy();
  });
});
