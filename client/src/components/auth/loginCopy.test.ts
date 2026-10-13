// =============================================================================
// loginCopy.test.ts —— 登录入口文案与图形的三条硬约束
//
// 这个文件钉的是 2026-10-14 那轮修复的**界面侧**：
//   ① 入口按钮必须按"使用 {wallet} 登录"这种带真名的模板出文案，
//      三语都得有 `{wallet}` 占位（缺占位符就等于把钱包名字吞掉）；
//   ② 那个含糊的 `login_monad-wallet`（"Monad Wallet"）必须**不存在**——
//      它正是"点下去弹出 Starknet 钱包"能发生的语义前提；
//   ③ 登录相关文件里不许再出现"六边形/菱形/链条"这类 Unicode 文本字符当图标
//      （跨平台字形不一致，是"账本风 + 没做完"最重的一处观感）。
// 三条都是纯文本断言，毫秒级，且每条都配了"如果实现退回去，这条必红"的形状。
// =============================================================================

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import en from '../../context/localization/locales/en.json';
import zh from '../../context/localization/locales/zh.json';
import de from '../../context/localization/locales/de.json';

type Flat = Record<string, string>;
const dicts: Record<'en' | 'zh' | 'de', Flat> = {
  en: en as unknown as Flat,
  zh: zh as unknown as Flat,
  de: de as unknown as Flat,
};

const srcOf = (file: string): string =>
  readFileSync(resolve(__dirname, file), 'utf8');

const LOGIN_FILES = [
  './LoginModal.tsx',
  './PrivyLoginEntry.tsx',
  './WalletButton.tsx',
];

describe('登录入口文案', () => {
  it('三语都有 login_connect-with 且带 {wallet} 占位符', () => {
    for (const [loc, d] of Object.entries(dicts)) {
      const v = d['login_connect-with'];
      expect(v, `${loc} 缺 login_connect-with`).toBeTruthy();
      expect(v, `${loc} 的 login_connect-with 没有 {wallet} 占位`).toContain('{wallet}');
    }
  });

  it('三语都有 login_eyebrow / login_detecting / login_no-evm-wallet（缺 key 界面会印出键名）', () => {
    for (const [loc, d] of Object.entries(dicts)) {
      for (const k of ['login_eyebrow', 'login_detecting', 'login_no-evm-wallet']) {
        expect(d[k], `${loc} 缺 ${k}`).toBeTruthy();
      }
    }
  });

  it('含糊的 "Monad Wallet" 标签已从三语包里撤掉，且不许被引回组件', () => {
    for (const [loc, d] of Object.entries(dicts)) {
      expect(d['login_monad-wallet'], `${loc} 又出现了 login_monad-wallet`).toBeUndefined();
    }
    for (const f of LOGIN_FILES) {
      expect(srcOf(f), `${f} 又把入口叫回 Monad Wallet`).not.toMatch(/login_monad-wallet/);
    }
  });

  it('LoginModal 真的用带名字的模板出按钮（不是写死一个入口名）', () => {
    const modal = srcOf('./LoginModal.tsx');
    expect(modal).toContain("t('login_connect-with')");
    expect(modal).toContain('{wallet}');
  });
});

describe('Privy 失败提示', () => {
  /**
   * 2026-10-14 apex 实测：邮箱登录失败时界面那句写着「Try again or use Monad
   * Wallet」，而"Monad Wallet"按钮在同一天早些时候已被撤掉（它就是那次
   * "点登录却拉起 Starknet 钱包"的元凶）——失败提示把一个已经不存在的出口
   * 指给用户，等于告诉用户去按一颗找不到的按钮。
   */
  const DEAD_BUTTON_NAMES = [/Monad\s*Wallet/i, /Monad\s*钱包/, /Monad-Wallet/];
  /** 必须指向还存在的出口：注入浏览器钱包那排入口（"Continue with {wallet}"）。 */
  const LIVE_POINTER: Record<'en' | 'zh' | 'de', RegExp> = {
    en: /browser wallet/i,
    zh: /浏览器钱包/,
    de: /Browser-Wallet/i,
  };

  it('三语失败句既不指向已撤掉的按钮，也给出可用的替代出口', () => {
    for (const [loc, d] of Object.entries(dicts)) {
      const v = d['login_privy-login-failed'];
      expect(v, `${loc} 缺 login_privy-login-failed`).toBeTruthy();
      for (const re of DEAD_BUTTON_NAMES) {
        expect(v, `${loc} 的失败句还指向已撤掉的按钮`).not.toMatch(re);
      }
      expect(v, `${loc} 的失败句没给出可用的替代出口`).toMatch(LIVE_POINTER[loc as 'en' | 'zh' | 'de']);
    }
  });

  it('反向对照：改回旧文案这条必然判红（形状真能咬住）', () => {
    const old = 'Privy login did not complete. Try again or use Monad Wallet.';
    expect(DEAD_BUTTON_NAMES.some((re) => re.test(old))).toBe(true);
    expect(LIVE_POINTER.en.test(old)).toBe(false);
  });

  /**
   * Privy 的失败原因只能靠 console.error 落到线上控制台：logger.warn 被 isDev
   * 门住（helpers/logger.ts），生产构建里 warn 整条不打印，于是那次 403
   * `Origin not allowed` 在现场留下一行痕迹都没有。
   */
  it('onError 用 logger.error 而非 warn，且 logger 确实只放行 error', () => {
    const log = srcOf('../../helpers/logger.ts');
    expect(log).toMatch(/warn:[\s\S]*isDev/);
    expect(log).toMatch(/error:[\s\S]*console\.error/);

    const entry = srcOf('./PrivyLoginEntry.tsx');
    const onError = entry.slice(entry.indexOf('onError: (error)'), entry.indexOf('onError: (error)') + 700);
    expect(onError).toMatch(/logger\.error\(/);
    expect(onError).not.toMatch(/logger\.warn\(/);
  });

  it('反向对照：把 onError 改回 logger.warn，上面那条判据必然判红', () => {
    const bad = "onError: (error) => {\n  logger.warn('x');\n}";
    expect(/logger\.error\(/.test(bad)).toBe(false);
  });
});

describe('登录入口图形', () => {
  // ⬡ 六边形 / ◈ 菱形 / ⛓ 链条：以前直接当图标塞在 <span> 里。
  const TEXT_GLYPHS = ['⬡', '◈', '⛓'];

  it('登录相关文件不再用 Unicode 文本字符当图标', () => {
    for (const f of LOGIN_FILES) {
      const src = srcOf(f);
      for (const g of TEXT_GLYPHS) {
        expect(src, `${f} 里还有文本字符图标 ${g}`).not.toContain(g);
      }
    }
  });

  it('反向对照：断言的形状真能咬住（把字符放进字符串里就必须被检出）', () => {
    const bad = '<span>⬡</span>';
    expect(TEXT_GLYPHS.some((g) => bad.includes(g))).toBe(true);
  });

  it('图标走真图形组件：WalletGlyph 有 data-URI 优先 + lucide 兜底两条出口', () => {
    const btn = srcOf('./WalletButton.tsx');
    expect(btn).toContain('lucide-react');
    expect(btn).toMatch(/icon \? \(/);
  });
});
