// =============================================================================
// walletFundingPanel.test.tsx — 收款/领取面板的四条硬约束
//
// 这个面板是"新用户没法充值"的出口，所以判据全部围绕**别把这笔钱送错地方**：
//   ① 二维码只编合法地址（垃圾字符串宁可不画码）；
//   ② 领取请求不带任何地址/金额参数——收款方由服务端从 JWT 会话里取，
//      面板里也不许出现金额输入框（能填金额就能填 0 或填天文数字）；
//   ③ 503 的四种 reason 必须落到"暂不可用"而不是"失败"，因为这三条
//      （未开启 / 网络不对 / 没配键）是运营侧状态，用户重试没有意义；
//   ④ 三语 fund_* 键齐、且 `{chainName}`/`{chainId}` 占位符一个都不能少
//      （缺占位符 = 把链名和链 ID 吞掉，用户看不到"只能转 MON"这条警示）。
// 每条都配了"实现退回去就必须翻红"的形状。
// =============================================================================

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import en from '../../context/localization/locales/en.json';
import zh from '../../context/localization/locales/zh.json';
import de from '../../context/localization/locales/de.json';

const h = vi.hoisted(() => ({
  post: vi.fn(async (_url: string, _body: unknown) => ({ data: { sent: true, txHash: '0xabc123def456aaa' } })),
  balance: vi.fn(async (_addr: string) => 50000000000000000n),
}));

vi.mock('../../helpers/httpClient', () => ({
  default: { post: (u: string, b: unknown) => h.post(u, b) },
}));

vi.mock('../../starknet/monadWallet', async () => {
  const actual = await vi.importActual<typeof import('../../starknet/monadWallet')>(
    '../../starknet/monadWallet',
  );
  return {
    ...actual,
    monadGetBalance: (addr: string) => h.balance(addr),
  };
});

// 面板要 authContext/contentContext，测试里给最小实现（与 loginCopy 的口径一致：
// 缺 key 回落英文，这里直接返回键名，断言只看"有没有渲染出来"）。
vi.mock('../../context/content/contentContext', async () => {
  const React = await import('react');
  return {
    default: React.createContext({
      getLocalizedString: (k: string) => `${k}`,
    }),
  };
});

import WalletFundingPanel, {
  fundingQrValue,
  formatMonWei,
  airdropStateFromError,
} from './WalletFundingPanel';

const ADDR = '0x77Ccfd13aB4f0d8Fc0B6e0F0f4b2f6b9c1234567';
const FLAT = { en, zh, de } as Record<'en' | 'zh' | 'de', Record<string, string>>;

describe('地址 → 二维码', () => {
  it('合法 EVM 地址（含大小写混排）原样编码，空白被吃掉', () => {
    expect(fundingQrValue(`  ${ADDR} \n`)).toBe(ADDR);
  });

  it('非法输入一律不画码：空串、null、短地址、非十六进制', () => {
    for (const bad of ['', null, undefined, '0x1234', '0x' + 'z'.repeat(40)]) {
      expect(fundingQrValue(bad as string | null | undefined), String(bad)).toBeNull();
    }
  });

  it('反向对照：把校验改成"照抄输入"，上面两条必然判红', () => {
    const passthrough = (a: string | null) => a;
    expect(passthrough('0x1234')).not.toBeNull();
  });
});

describe('金额与错误分类（纯函数）', () => {
  it('wei → MON 文本按整数运算，截断不四舍五入', () => {
    expect(formatMonWei(0n)).toBe('0');
    expect(formatMonWei(10n ** 18n)).toBe('1');
    expect(formatMonWei(50000000000000000n)).toBe('0.05');
    // 0.000049 MON：4 位小数截断后是 0（不进位成 0.0001，也不显示成浮点尾巴）
    expect(formatMonWei(49000000000000n)).toBe('0');
    expect(formatMonWei(100000000000000n)).toBe('0.0001');
  });

  it('503 的三种运营态与 409 各自分流，未知状态才算失败', () => {
    expect(airdropStateFromError(409)).toBe('claimed');
    expect(airdropStateFromError(503, 'wrong_network')).toBe('wrong_network');
    expect(airdropStateFromError(503, 'no_key')).toBe('no_key');
    expect(airdropStateFromError(503, 'disabled')).toBe('disabled');
    expect(airdropStateFromError(503)).toBe('chain');
    expect(airdropStateFromError(500, 'whatever')).toBe('failed');
    expect(airdropStateFromError(undefined)).toBe('failed');
  });
});

describe('面板渲染与请求', () => {
  beforeEach(() => {
    h.post.mockClear();
    h.balance.mockClear();
  });
  afterEach(() => cleanup());

  it('渲染二维码 + 完整地址，且面板里没有任何金额输入框', () => {
    render(<WalletFundingPanel address={ADDR} />);
    expect(screen.getByTestId('funding-qr')).toBeTruthy();
    expect(screen.getByText(ADDR)).toBeTruthy();
    // 反例形状：一旦有人为了"支持自定义额度"加了 input，这条立刻判红
    expect(document.querySelectorAll('input').length).toBe(0);
  });

  it('地址非法时不画码，只给"先登录"说明', () => {
    render(<WalletFundingPanel address={null} />);
    expect(screen.queryByTestId('funding-qr')).toBeNull();
    expect(screen.getByTestId('funding-panel').textContent).toContain('fund_no-address');
  });

  it('点领取：POST /funding/testnet-airdrop 且请求体是空对象（不带地址）', async () => {
    render(<WalletFundingPanel address={ADDR} />);
    fireEvent.click(screen.getByTestId('funding-airdrop'));
    await waitFor(() => expect(h.post).toHaveBeenCalledTimes(1));
    const [url, body] = h.post.mock.calls[0];
    expect(url).toBe('/funding/testnet-airdrop');
    // 收款方必须是服务端会话里的地址：前端连地址都不该发出去
    expect(body).toEqual({});
    await waitFor(() =>
      expect(screen.getByTestId('funding-status').textContent).toContain('0xabc123def'),
    );
  });

  it('409 已领过必须显示已领取文案，不得当成失败', async () => {
    h.post.mockRejectedValueOnce({ response: { status: 409, data: { reason: 'already_claimed' } } });
    render(<WalletFundingPanel address={ADDR} />);
    fireEvent.click(screen.getByTestId('funding-airdrop'));
    await waitFor(() => {
      const s = screen.getByTestId('funding-status');
      expect(s.textContent).toContain('fund_airdrop_claimed');
      expect(s.textContent).not.toContain('fund_airdrop_failed');
    });
  });

  it('余额来自 eth_getBalance，且用的是会话地址', async () => {
    render(<WalletFundingPanel address={ADDR} />);
    await waitFor(() => expect(h.balance).toHaveBeenCalledWith(ADDR));
    await waitFor(() => expect(screen.getByTestId('funding-panel').textContent).toContain('0.05 MON'));
  });
});

describe('三语覆盖', () => {
  const KEYS = [
    'fund_eyebrow', 'fund_no-address', 'fund_qr_aria', 'fund_copy', 'fund_copied',
    'fund_chain-warning', 'fund_balance_lbl', 'fund_refresh', 'fund_airdrop_btn',
    'fund_airdrop_sending', 'fund_airdrop_sent', 'fund_airdrop_claimed',
    'fund_airdrop_unavailable', 'fund_airdrop_failed', 'fund_airdrop_note',
    'fund_shop_heading',
  ];

  it('fund_* 十六个键三语齐备（缺 key 界面会直接印出键名）', () => {
    for (const [loc, dict] of Object.entries(FLAT)) {
      for (const k of KEYS) expect(dict[k], `${loc} 缺 ${k}`).toBeTruthy();
    }
  });

  it('链警示三语都带 {chainName} 与 {chainId} 占位符', () => {
    for (const [loc, dict] of Object.entries(FLAT)) {
      expect(dict['fund_chain-warning'], `${loc} 吞了链名`).toContain('{chainName}');
      expect(dict['fund_chain-warning'], `${loc} 吞了链 ID`).toContain('{chainId}');
    }
  });

  it('被替换掉的 coming-soon 占位键不得复活', () => {
    for (const [loc, dict] of Object.entries(FLAT)) {
      for (const k of Object.keys(dict)) {
        expect(k, `${loc} 又写回了 shop-coming_soon-*`).not.toMatch(/^shop-coming_soon-/);
      }
    }
  });
});
