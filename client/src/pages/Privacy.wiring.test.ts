import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PRIVACY_KEYS } from './Privacy';
import enRaw from '../context/localization/locales/en.json';
import zhRaw from '../context/localization/locales/zh.json';
import deRaw from '../context/localization/locales/de.json';

/**
 * /privacy 页的接线与三语覆盖契约（任务 #82）。
 *
 * 背景：CookieBanner 的次要按钮一直是 `<Link to="/privacy">`，而静态页只来自
 * Contentful，本仓没有凭据 → 这条路由从来没被注册过，实机打开 `/privacy`
 * 落进 404。这个文件钉两件事：**路由接上了**，以及**页面上每个 key 在三语
 * 包里都真有值**（缺 key 时 ContentProvider 回落英文，界面就会印出键名 ——
 * 德语包缺 172 条那个缺陷就是这个形状）。
 */

// locale JSON 历史上是混合形状（扁平文案键 + `whitepaper.*` 那棵嵌套树），所以
// 只能经 unknown 转成"按键查字符串"的视图 —— 直接 as Record<string,string> 会被
// TS 拒（嵌套对象与索引签名不兼容）。那棵树已随白皮书页面撤下、现在三语包全扁平，
// 但这条写法保留：将来再塞嵌套对象时，本文件只会报"某个 key 取不到字符串"，
// 而不是在编译期就把整个测试文件弄红。
type Flat = Record<string, string>;
const dicts: Record<'en' | 'zh' | 'de', Flat> = {
  en: enRaw as unknown as Flat,
  zh: zhRaw as unknown as Flat,
  de: deRaw as unknown as Flat,
};

const CJK = /[一-鿿]/;
const srcOf = (file: string) => readFileSync(resolve(__dirname, file), 'utf8');

describe('/privacy 接线与三语覆盖（#82）', () => {
  it('CookieBanner 指向的 /privacy 在路由表里真的注册了（不再是死链）', () => {
    const routes = srcOf('../components/routing/Routes.tsx');
    const banner = srcOf('../components/cookies/CookieBanner.tsx');

    expect(banner.includes('to="/privacy"')).toBe(true);
    // 正向对照：路由必须真的渲染 Privacy 组件，而不是只出现这个字符串。
    expect(routes).toMatch(/path="\/privacy"\s+element=\s*\{[\s\S]*?<Privacy \/>/);
    expect(routes.includes("import Privacy from '../../pages/Privacy'")).toBe(true);
  });

  it('Privacy.tsx 里每一个 t(\'priv_*\') 都在 PRIVACY_KEYS 清单内', () => {
    const page = srcOf('./Privacy.tsx');
    const used = [...page.matchAll(/\bt\('(priv_[a-z0-9_-]+)'\)/g)].map((m) => m[1]);

    expect(used.length).toBeGreaterThan(20); // 断言不能对着空清单跑
    const unlisted = used.filter((k) => !PRIVACY_KEYS.includes(k));
    expect(unlisted).toEqual([]);
  });

  it('三语包对每个 priv_* key 都有非空值（缺 key = 界面印键名）', () => {
    const missing: string[] = [];
    for (const key of PRIVACY_KEYS) {
      for (const lang of ['en', 'zh', 'de'] as const) {
        const v = dicts[lang][key];
        if (typeof v !== 'string' || v.trim() === '') missing.push(`${lang}:${key}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('en/de 的值里不残留中文（zh 才该有），且值不等于 key 名本身', () => {
    const bad: string[] = [];
    for (const key of PRIVACY_KEYS) {
      const env = dicts.en[key];
      const dev = dicts.de[key];
      if (CJK.test(env)) bad.push(`en:${key} 含中文`);
      if (CJK.test(dev)) bad.push(`de:${key} 含中文`);
      if (env === key) bad.push(`en:${key} 值等于键名`);
      if (dev === key) bad.push(`de:${key} 值等于键名`);
    }
    expect(bad).toEqual([]);
    // zh 必须真是中文，否则上面那条"不含中文"可能只是三份空表在互相印证。
    expect(CJK.test(dicts.zh.priv_heading)).toBe(true);
  });

  it('Cookie 段写的名字与代码里真实的那一枚一致（防页面与实现分叉）', () => {
    // 实测来源：layouts/_MainLayout.tsx 用 useCookie('cookies-accepted')，
    // hooks/useCookie.ts 按 expirationDays 算 expires 并写 path=/。
    const layout = srcOf('../layouts/_MainLayout.tsx');
    const hook = srcOf('../hooks/useCookie.ts');
    expect(layout.includes("useCookie('cookies-accepted'")).toBe(true);
    expect(hook.includes('expires=')).toBe(true);

    for (const lang of ['en', 'zh', 'de'] as const) {
      expect(dicts[lang].priv_cookie_lead).toContain('cookies-accepted');
    }
    // 反面：不许出现"只此一枚 cookie"式的绝对话 —— 本机 `document.cookie`
    // 实测能看到 Privy 的 privy-session / privy-token，那样写就是不实。
    const absolute = /不写任何|没有任何 cookie|只有一枚|exactly one cookie|genau ein cookie/i;
    for (const lang of ['en', 'zh', 'de'] as const) {
      expect(absolute.test(dicts[lang].priv_cookie_lead), `${lang} cookie_lead`).toBe(false);
    }
    // 正向对照：上面那条否定必须真能咬住一句违规话，否则它是空断言。
    expect(absolute.test('Exactly one cookie is written, and no cookie you did not accept.')).toBe(true);
    expect(absolute.test('只有一枚，且只在你点同意之后写入。')).toBe(true);
    expect(absolute.test('Genau ein Cookie wird geschrieben.')).toBe(true);
  });

  it('横幅按钮的承诺与页面标题是同一个名词（承诺 privacy policy 就不能标成别的）', () => {
    // cookiebanner-info_aria 三语都明写"阅读隐私政策/Datenschutzerklärung"，
    // 所以 /privacy 的标题必须用同一个词，否则点进来的用户看到的是另一件事。
    const term: Record<'en' | 'zh' | 'de', string> = {
      en: 'privacy policy',
      zh: '隐私政策',
      de: 'datenschutzerkl',
    };
    for (const lang of ['en', 'zh', 'de'] as const) {
      const heading = dicts[lang].priv_heading.toLowerCase();
      const aria = dicts[lang]['cookiebanner-info_aria'];
      expect(heading).toContain(term[lang]);
      expect(aria.toLowerCase()).toContain(term[lang]);
    }
  });

  it('植入一条没值的 key 时，覆盖断言必须红（防清单空跑的自检）', () => {
    const planted = ['priv_heading', 'priv_not_a_real_key_zzz'];
    const missing: string[] = [];
    for (const key of planted) {
      for (const lang of ['en', 'zh', 'de'] as const) {
        const v = dicts[lang][key];
        if (typeof v !== 'string' || v.trim() === '') missing.push(`${lang}:${key}`);
      }
    }
    expect(missing).toEqual([
      'en:priv_not_a_real_key_zzz',
      'zh:priv_not_a_real_key_zzz',
      'de:priv_not_a_real_key_zzz',
    ]);
  });
});
