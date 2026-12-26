// =============================================================================
// logoAssets.test.ts — 换 logo 的验收门：界面用的那一个 + 图标集必须一起换
//
// 换品牌标最容易漏的不是 `<img src>`，是**图标集**：favicon / .ico / apple-touch-icon
// ×10 / android ×8 / ms tile / manifest / og.png 共 30 多个文件，漏掉任何一个，
// 用户仍会在标签页、主屏、聊天软件预览里看到旧标。所以这里不测"新标好不好看"，
// 只测两件事：
//   ① 界面上真正 import 的那两个 SVG 已经是新品牌家族，旧的"卡牌 + 黑桃"图形不许复活；
//   ② index.html / manifest.json / browserconfig.xml 里**声明过的每个图标文件**都在
//      public/ 里存在，且尺寸就是声明的那个尺寸（og 必须是 1200×630）。
// =============================================================================

import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const CLIENT = resolve(__dirname, '../../..');
const PUB = resolve(CLIENT, 'public');
const read = (p: string) => readFileSync(p, 'utf-8');

/** PNG IHDR：宽/高是大端 uint32，固定在字节 16 与 20。 */
function pngSize(path: string): [number, number] | null {
  if (!existsSync(path)) return null;
  const b = readFileSync(path);
  if (b.slice(0, 8).toString('hex') !== '89504e470d0a1a0a') return null;
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

const INDEX_HTML = read(resolve(CLIENT, 'index.html'));
const MANIFEST = JSON.parse(read(resolve(PUB, 'manifest.json')));
const BROWSERCONFIG = read(resolve(PUB, 'browserconfig.xml'));

/** 三个声明源里出现过的所有 /public 图标文件名（去重）。
 *  先把绝对 URL 整条摘掉——`og:image` 写的是 `https://…/og.png`，
 *  不摘就会把 `strk.secretpokers.com/og.png` 当成本地路径去查。 */
const referenced = [...new Set(
  [INDEX_HTML, JSON.stringify(MANIFEST), BROWSERCONFIG]
    .join('\n')
    .replace(/https?:\/\/[^\s"'>)]+/g, ' ')
    .match(/[\w./-]+\.(?:png|ico)/g)!
    .map((s) => s.replace(/^\//, '')),
)];

describe('站点 logo 资产（pic-i 芯片标）', () => {
  const LOCKUP = resolve(CLIENT, 'src/assets/img/logo_with_text.svg');
  const MARK = resolve(CLIENT, 'src/assets/img/logo-icon-transparent.svg');
  const SPLASH = resolve(PUB, 'logo_with_text.svg');

  it('界面与启动屏用的三个 SVG 都在，且都是透明底的芯片家族', () => {
    for (const f of [LOCKUP, MARK, SPLASH]) {
      const svg = read(f);
      expect(svg, f).toContain('viewBox');
      // 新家族的品牌色：墨 #101512 + 记号里那颗绿点（浅底用 #18A66A、深底用 #0E7A4E）
      expect(svg, `${f} 不是芯片标配色`).toMatch(/#101512/i);
      expect(svg, `${f} 记号缺了那颗绿点`).toMatch(/#18A66A|#0E7A4E/i);
      // 旧标（深卡牌 + 黑桃 + 渐变 + 柔影）不许复活
      expect(svg, `${f} 里旧卡牌图形回来了`).not.toMatch(/cardFill|softShadow|#112F59/i);
      // 透明底：站点是冷玻璃面，带米色底板的原稿会糊成一块补丁
      expect(svg, `${f} 还带着不透明底板`).not.toMatch(/<rect width="[\d.]+" height="[\d.]+" fill="#(F3F0E7|101512)"\/>/);
    }
  });

  it('声明过的每个图标文件都存在，且尺寸与声明一致', () => {
    expect(referenced.length).toBeGreaterThan(20);
    for (const name of referenced) {
      const path = resolve(PUB, name);
      expect(existsSync(path), `public/${name} 缺失（旧标还挂在上面）`).toBe(true);
      if (!name.endsWith('.png')) continue;
      const m = name.match(/-(\d+)x(\d+)\.png$/);
      if (!m) continue;
      const [w, h] = pngSize(path) ?? [-1, -1];
      expect([w, h], `${name} 实际 ${w}×${h}，声明 ${m[1]}×${m[2]}`).toEqual([+m[1], +m[2]]);
    }
  });

  it('favicon.ico 是合法 ICO 且带 16/32/48 三帧', () => {
    const b = readFileSync(resolve(PUB, 'favicon.ico'));
    expect(b.slice(0, 4).toString('hex')).toBe('00000100');
    expect(b.readUInt16LE(4)).toBeGreaterThanOrEqual(3); // 目录项数
  });

  it('og.png 是社交预览要求的 1200×630', () => {
    expect(pngSize(resolve(PUB, 'og.png'))).toEqual([1200, 630]);
  });

  it('预览图必须指向**发这个文件的站**（strk 上那份仍是旧品牌标）', () => {
    const images = INDEX_HTML.match(/(?:og|twitter):image" content="[^"]+"/g) ?? [];
    expect(images.length).toBe(2);
    for (const tag of images) {
      expect(tag, 'og/twitter 图还指旧站 ⇒ 分享出去是旧 logo').not.toMatch(/strk\.secretpokers\.com/);
      expect(tag).toContain('https://secretpokers.com/og.png');
    }
    // canonical 仍指 strk 是 §5g 第 6 条的有意取舍，这条门不许顺手改它
    expect(INDEX_HTML).toMatch(/rel="canonical" href="https:\/\/strk\.secretpokers\.com\/"/);
  });

  it('manifest 的 theme/background 跟着站点画布走，不留旧纸色', () => {
    expect(MANIFEST.theme_color).toBe('#f8fafc');
    expect(MANIFEST.background_color).toBe('#f8fafc');
    expect(INDEX_HTML).toMatch(/name="theme-color" content="#f8fafc"/);
  });

  it('启动屏（index.html）里旧的黑桃牌面图形必须彻底没了', () => {
    // 这一处最容易漏：它不是文件资产，是内联 SVG，换 logo 时只换了引用的那几个文件。
    expect(INDEX_HTML).not.toMatch(/\u2660/);
    expect(INDEX_HTML).not.toMatch(/softShadow/);
    expect(INDEX_HTML).toMatch(/proofplay-mark\.svg/);
    expect(INDEX_HTML).toMatch(/stroke="#101512"/);
  });

  it('反向对照：尺寸解析真的会咬住错尺寸', () => {
    // 没有这条，上面那条"尺寸一致"可能只是因为 pngSize 恒返回 null 而空转。
    expect(pngSize(resolve(PUB, 'favicon-16x16.png'))).toEqual([16, 16]);
    expect(pngSize(resolve(PUB, 'apple-icon-180x180.png'))).not.toEqual([16, 16]);
  });
});
