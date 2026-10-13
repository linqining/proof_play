// =============================================================================
// overlaySurface.test.ts —— 浮层（弹窗 / 抽屉）材质的三条设计侧判据
//
// 用户报："登录框和侧边栏不像设计，应该是偏白的面板压在冰蓝底上，现在还是灰底"。
// 对着设计文件量下来，**玻璃面本身没配错**（`--pp-glass-strong` 与设计 token 逐字
// 相同），错的是遮罩：design/proofplay-site/src/components/ui/{dialog,sheet}.tsx
// 用的是 `bg-black/10` + `backdrop-blur-xs`，我们三处浮层写的是 45% 的深墨纱。
// 合成下来 88% 白玻璃叠在深纱上 = #F2F3F4，也就是用户看到的"灰"。
// 所以这里钉的不是"好不好看"，而是**遮罩强度决定了玻璃面合成出来是白还是灰**：
//   页面 #F8FAFC → 0.45 深纱 ≈ (143,148,157) → 88% 白 ≈ (242,243,244)  灰
//   页面 #F8FAFC → 0.10 淡纱 ≈ (248,251,255) → 88% 白 ≈ (254,254,255)  冷白
// 三条判据各配一条"实现退回去就必须翻红"的反向对照。
// =============================================================================

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const srcOf = (file: string): string =>
  readFileSync(resolve(__dirname, file), 'utf8');

/** 深墨纱的旧写法：0.3 以上的 slate 遮罩都算（淡纱是 0.10）。 */
const DARK_SCRIM = /rgba\(\s*15,\s*23,\s*42,\s*0\.[3-9]/;

/** 浮层面板（弹窗 / 抽屉）：遮罩必须是淡纱 token。 */
const MODAL_SHELL = '../components/modals/ModalShell.tsx';
const NAV_MENU = '../components/navigation/NavMenu.tsx';
const OVERLAY_FILES = [MODAL_SHELL, NAV_MENU];

describe('浮层遮罩', () => {
  it('Global.ts 给出 scrim / 边缘 token，值与设计侧一致', () => {
    const g = srcOf('./Global.ts');
    expect(g).toMatch(/--pp-scrim:\s*rgba\(15, 23, 42, 0\.10\)/);
    expect(g).toMatch(/--pp-scrim-blur:\s*4px/);
    expect(g).toMatch(/--pp-glass-edge:\s*rgba\(15, 23, 42, 0\.10\)/);
  });

  it('弹窗与抽屉都走 var(--pp-scrim)，且文件里不许再出现深墨纱', () => {
    for (const f of OVERLAY_FILES) {
      const s = srcOf(f);
      expect(s, `${f} 的遮罩没接 --pp-scrim`).toMatch(/var\(--pp-scrim\)/);
      expect(s, `${f} 里还有硬写的深墨纱（会把白玻璃合成成灰）`).not.toMatch(DARK_SCRIM);
    }
  });

  it('白面板的边缘用冷灰 hairline，不用白色亮边（白叠白等于没有边）', () => {
    expect(srcOf(MODAL_SHELL)).toMatch(/border:\s*1px solid var\(--pp-glass-edge\)/);
    expect(srcOf(NAV_MENU)).toMatch(
      /border-left:\s*1px solid var\(--pp-glass-edge\)/,
    );
  });

  it('牌桌结算是**记名的例外**：深色舞台上仍用 --pp-scrim-strong', () => {
    const s = srcOf('../components/game/ledger/HandReceipt.tsx');
    expect(s).toMatch(/var\(--pp-scrim-strong\)/);
    expect(s).not.toMatch(DARK_SCRIM);
    expect(srcOf('./Global.ts')).toMatch(/--pp-scrim-strong:/);
  });

  it('反向对照：把遮罩改回 45% 深纱，上面两条判据必然判红', () => {
    const bad = 'background-color: rgba(15, 23, 42, 0.45);';
    expect(DARK_SCRIM.test(bad)).toBe(true);
    expect(/var\(--pp-scrim\)/.test(bad)).toBe(false);
  });
});

describe('抽屉底部标签', () => {
  /** "zchain · appchain texas" 是已退役的 Starknet appchain 架构名。 */
  const RETIRED = /zchain\s*·\s*appchain/;

  it('抽屉底部不再硬写退役链名，改成复用首页那条网络标签', () => {
    const s = srcOf(NAV_MENU);
    expect(s, '抽屉底部还写着退役的 zchain/appchain 标签').not.toMatch(RETIRED);
    expect(s).toContain("getLocalizedString('homepage_monad-band-meta')");
    expect(s).toContain('MONAD_TESTNET_CHAIN_PARAMS');
  });

  it('反向对照：旧标签必须被这条判据检出', () => {
    expect(RETIRED.test('<MicroFoot>zchain · appchain texas</MicroFoot>')).toBe(true);
  });
});
