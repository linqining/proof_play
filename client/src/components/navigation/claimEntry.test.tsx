// =============================================================================
// claimEntry.test.ts — Claim（money-OUT）入口已摘，但实现一个字都没删
//
// 判据分两组，缺一组都会漏：
//   ① **入口确实不见了**：胶囊不再渲染可点的 Claim 按钮、横幅整条不渲染
//      （包括它那句"钱不会自动回到钱包"的警告——没有出路的警告比不警告更糟）；
//   ② **实现还在**：弹窗组件、出金 REST 客户端、服务端提现路由、三语文案全部
//      原样保留，回挂只改 claimEntry.ts 那一行。
// 每组都配反向对照：把开关当成 true 时入口必须立刻回来，否则"隐藏"这条断言
// 只是因为组件本身渲染坏了而假绿（2026-10-14 的教训：绿不等于对）。
// =============================================================================

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen } from '@testing-library/react';
import { ThemeProvider } from 'styled-components';
import type { ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import theme from '../../styles/theme';
import en from '../../context/localization/locales/en.json';
import zh from '../../context/localization/locales/zh.json';
import de from '../../context/localization/locales/de.json';
import authContext from '../../context/auth/authContext';
import contentContext from '../../context/content/contentContext';
import globalContext from '../../context/global/globalContext';
import { CLAIM_ENTRY_ENABLED } from '../../helpers/claimEntry';

// 开关用 getter 代理，好让同一个文件里既测"关"也测"开"（反向对照）。
const flag = vi.hoisted(() => ({ enabled: false }));
vi.mock('../../helpers/claimEntry', () => ({
  get CLAIM_ENTRY_ENABLED() {
    return flag.enabled;
  },
}));

// 弹窗本身有 Privy/starknet 依赖，测试只关心"有没有被挂上来"。
vi.mock('../modals/ClaimRewardsModal', () => ({
  default: () => <div data-testid="claim-modal" />,
}));

import WalletPill from './WalletPill';
import UnclaimedFundsBanner from '../funds/UnclaimedFundsBanner';

const ROOT = resolve(__dirname, '../../../..');
const NAVBAR = readFileSync(resolve(__dirname, 'Navbar.tsx'), 'utf-8');
const BANNER = readFileSync(resolve(__dirname, '../funds/UnclaimedFundsBanner.tsx'), 'utf-8');
const MODAL = readFileSync(resolve(ROOT, 'client/src/components/modals/ClaimRewardsModal.tsx'), 'utf-8');
const CLIENT = readFileSync(resolve(ROOT, 'client/src/api/withdrawalClient.ts'), 'utf-8');
const SERVER = readFileSync(resolve(ROOT, 'texas/src/main.rs'), 'utf-8');
const FLAT = { en, zh, de } as Record<'en' | 'zh' | 'de', Record<string, string>>;

const withTheme = (node: React.ReactElement) => <ThemeProvider theme={theme}>{node}</ThemeProvider>;

const pillProps = {
  balance: '0.05',
  balanceTitle: 'MON balance: 0.05 MON',
  logoAlt: 'MON',
  claimLabel: en['navbar-claim_btn'],
  claimTitle: en['navbar-claim_tip'],
  onClaim: () => {},
};

const bannerWith = (chipsAmount: number | null) =>
  render(
    withTheme(
      <authContext.Provider value={{ isLoggedIn: true } as never}>
        <contentContext.Provider
          value={{ isLoading: false, staticPages: null, getLocalizedString: (k: string) => k } as never}
        >
          <globalContext.Provider value={{ chipsAmount } as never}>
            <UnclaimedFundsBanner />
          </globalContext.Provider>
        </contentContext.Provider>
      </authContext.Provider>,
    ),
  );

describe('总开关', () => {
  it('真实常量就是 false（mock 只服务反向对照，不能替实现说话）', async () => {
    const actual = await vi.importActual<typeof import('../../helpers/claimEntry')>(
      '../../helpers/claimEntry',
    );
    expect(actual.CLAIM_ENTRY_ENABLED).toBe(false);
    expect(CLAIM_ENTRY_ENABLED).toBe(false);
  });
});

describe('钱包胶囊', () => {
  afterEach(() => cleanup());

  it('开关关闭：一个按钮都不渲染，余额读数照常', () => {
    flag.enabled = false;
    const { container } = render(withTheme(<WalletPill {...pillProps} showClaim={CLAIM_ENTRY_ENABLED} />));
    expect(container.querySelector('button')).toBeNull();
    expect(container.textContent).toContain('0.05');
    expect(container.textContent).not.toContain(en['navbar-claim_btn']);
  });

  it('反向对照：开关打开后 Claim 按钮必须立刻回来', () => {
    flag.enabled = true;
    const { container } = render(withTheme(<WalletPill {...pillProps} showClaim={CLAIM_ENTRY_ENABLED} />));
    expect(container.querySelectorAll('button').length).toBe(1);
    expect(container.textContent).toContain(en['navbar-claim_btn']);
  });

  it('Navbar 把开关接到胶囊上，而不是写死 true', () => {
    expect(NAVBAR).toMatch(/showClaim=\{CLAIM_ENTRY_ENABLED\}/);
    // 反例形状：一旦有人图省事直接删掉这一行，胶囊会永远只剩余额段
    expect(NAVBAR).not.toMatch(/showClaim=\{true\}/);
  });
});

describe('未领取资金横幅', () => {
  afterEach(() => cleanup());

  it('开关关闭：金库有钱也不渲染（警告 + CTA 整条消失，弹窗更不挂）', () => {
    flag.enabled = false;
    bannerWith(500);
    expect(screen.queryByTestId('claim-modal')).toBeNull();
    expect(document.querySelectorAll('section').length).toBe(0);
    expect(document.body.textContent).not.toContain('funds-banner_title');
  });

  it('反向对照：开关打开 + chips>0 时横幅和领取 CTA 必须回来', () => {
    flag.enabled = true;
    bannerWith(500);
    expect(document.querySelector('section')).toBeTruthy();
    expect(document.body.textContent).toContain('funds-banner_title');
    expect(document.querySelectorAll('button').length).toBe(2); // CTA + 关闭
  });

  it('反向对照 2：chips=0 时即便开关开着也不该催办', () => {
    flag.enabled = true;
    bannerWith(0);
    expect(document.querySelectorAll('section').length).toBe(0);
  });

  it('横幅的守卫读的是开关本身（不是把组件删了）', () => {
    expect(BANNER).toMatch(/!CLAIM_ENTRY_ENABLED/);
    expect(BANNER).toContain('ClaimCta');
    expect(BANNER).toContain('<ClaimRewardsModal');
  });
});

describe('代码与台账全留（回挂只需一行）', () => {
  it('领取弹窗实现还在，且仍导出默认组件', () => {
    expect(MODAL).toMatch(/const ClaimModal: React\.FC<ClaimRewardsModalProps>/);
    expect(MODAL).toMatch(/export default ClaimModal/);
  });

  it('服务端提现路由与 REST 客户端仍注册（入口藏了，账本接口没拆）', () => {
    for (const route of ['/withdrawal/request', '/withdrawals']) {
      expect(SERVER, `提现路由 ${route} 被删了`).toContain(route);
    }
    expect(CLIENT).toContain('export async function requestWithdrawal');
  });

  it('三语 claim 文案一个都没删（隐藏 ≠ 抹掉口径）', () => {
    for (const [loc, dict] of Object.entries(FLAT)) {
      for (const k of ['navbar-claim_btn', 'navbar-claim_tip', 'funds-banner_title', 'funds-banner_cta']) {
        expect(dict[k], `${loc} 缺 ${k}`).toBeTruthy();
      }
    }
  });

  it('离桌提示不再承诺"随时可领"（入口没了，话术不能还指向它）', () => {
    for (const [loc, dict] of Object.entries(FLAT)) {
      expect(dict['funds-leave_suffix'], `${loc} 仍在承诺随时领取`).not.toMatch(
        /随时领取|claim anytime|jederzeit abholbar/i,
      );
    }
  });
});
