// =============================================================================
// buyinSurface.test.ts — 买入弹窗只许有一层盒子
//
// 2026-10-14 用户判"两层太丑"：弹窗白卡（ModalShell）里面又套了一块蓝底 + 四边
// 描边 + 圆角的账目卡，琥珀警示再套一块金底描边卡——一个对话框里叠了三个盒子。
// 改后的口径：**弹窗是唯一的面**，账目区靠行分隔线（hairline）分栏，警示靠金色左规。
// 这里钉的就是"盒子不许回来"，以及"删掉的重复信息不许用新盒子回来"。
// =============================================================================

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import en from '../../context/localization/locales/en.json';
import zh from '../../context/localization/locales/zh.json';
import de from '../../context/localization/locales/de.json';

const SEAT = readFileSync(resolve(__dirname, 'Seat.tsx'), 'utf-8');
/** 买入表单的容器：它以前在 ≥1024px 自带一层白卡 + 阴影，才是"两层"的主凶。 */
const FORM = readFileSync(resolve(__dirname, '../forms/Form.tsx'), 'utf-8');
const src = (rel: string): string => readFileSync(resolve(__dirname, rel), 'utf-8');

/** 取 `const Name = styled.x\`` 到下一个反引号结束的那一段。 */
const blockOf = (name: string): string => {
  const start = SEAT.indexOf(`const ${name} = styled`);
  expect(start, `Seat.tsx 里找不到 ${name}`).toBeGreaterThanOrEqual(0);
  const end = SEAT.indexOf('`;', start);
  return SEAT.slice(start, end);
};

/** 四边描边/填充/圆角（`background`、`background-color`、`border`、`border-radius`）——
 *  `border-top`/`border-left` 这类单边不算。 */
const BOX = /(^|\n)\s*(background(-color)?|border-radius|border)\s*:/;

describe('买入弹窗的面层', () => {
  it('Form 容器不得自带面（弹窗白卡就是唯一那层）', () => {
    expect(FORM).not.toMatch(BOX);
    expect(FORM).not.toMatch(/box-shadow/);
    // 反例形状：旧写法是"≥1024px 再给一层 lightBg + 圆角 + 卡片阴影"
    expect(FORM).not.toMatch(/min-width:\s*1024px/);
  });

  it('账目区 BuyinInfo 不得再有填充或四边描边', () => {
    expect(blockOf('BuyinInfo')).not.toMatch(BOX);
  });

  it('琥珀警示不得再有填充/圆角，只许留单边左规', () => {
    const note = blockOf('RealAssetNote');
    expect(note).not.toMatch(BOX);
    expect(note).toMatch(/border-left:\s*3px/);
  });

  it('分栏靠行分隔线：BuyinInfoRow 必须有 hairline，且首行不画线', () => {
    const row = blockOf('BuyinInfoRow');
    expect(row).toMatch(/border-top:\s*1px solid var\(--pp-border\)/);
    expect(row).toMatch(/&:first-child\s*\{[^}]*border-top:\s*none/);
  });

  it('页脚溯源行整条撤掉（座位/桌号在抬头，费率在账目区，第三遍是噪声）', () => {
    expect(SEAT).not.toMatch(/TraceFoot/);
    expect(SEAT).toMatch(/<BuyinContext>/);
  });

  it('反向对照：把填充盒子加回去，上面两条判据必须咬住', () => {
    // 不是空断言——先证明这条正则真的会拒绝旧写法（旧 BuyinInfo 就是这个形状：
    // 蓝底 + 四边描边 + 圆角）。写成纯 CSS 形状而不是 styled-components 插值，
    // 是因为 `tsc -b` 会把模板串里的 ${...} 当真代码解析。
    const legacy = `
  padding: 0.75rem 1rem;
  background-color: #eef2ff;
  border: 1px solid #dbe4ff;
  border-radius: 12px;
`;
    expect(legacy).toMatch(BOX);
    // 单边写法（新口径）必须放行，否则这条门会把正确实现也判红。
    expect('\n  border-top: 1px solid var(--pp-border);\n').not.toMatch(BOX);
    expect('\n  border-left: 3px solid #c9a227;\n').not.toMatch(BOX);
  });
});

/**
 * 买入的可用性守卫（2026-10-14 apex 实机报错）：链上买入的前置是
 * `VITE_MONAD_L1BRIDGE_ADDRESS`，公网测试网至今没有已部署的桥（§5g），
 * 而客户端一路点到 `monadBuyInDeposit` 才抛 `L1Bridge 未配置（…）`——
 * 用户看到的是一条 config 异常。口径：**没配桥就把主操作按住并说清原因**，
 * 提交路径与按钮两处都要拦（只拦一处 = 回车还能撞上去）。
 */
describe('买入的桥配置守卫', () => {
  it('读地址、判腿路、拦提交、拦按钮、留说明，缺一即红', () => {
    expect(SEAT).toMatch(/monadL1BridgeAddress\(\)\s*!==\s*null/);
    expect(SEAT).toMatch(/buyinMode\(\{ bridgeConfigured, ledgerChips, amount \}\)/);
    expect(SEAT).toMatch(/canSubmit &&[\s\S]{0,80}!unaffordable/);
    expect(SEAT).toMatch(/disabled=\{!canSubmit\}/);
    expect(SEAT).toMatch(/data-testid="buyin-no-bridge"/);
    // 状态必须挂在**那条说明本身**上，不能靠文件里别处的 role="status" 蒙过。
    expect(SEAT).toMatch(/data-testid="buyin-no-bridge"[\s\S]{0,60}role="status"/);
    // 三条腿各有各的话：账本腿必须说"不发链上交易"
    expect(SEAT).toMatch(/mode === 'ledger'[\s\S]{0,120}buyin-ledger-mode/);
    expect(SEAT).toMatch(/mode === 'chain'[\s\S]{0,80}<RealAssetNote>/);
  });

  it('三语都得有两条状态文案（缺 key 界面会直接印出键名）', () => {
    for (const [loc, d] of Object.entries(
      { en, zh, de } as Record<'en' | 'zh' | 'de', Record<string, string>>,
    )) {
      const off = d['seat_buyin-no-bridge'];
      expect(off, `${loc} 缺 seat_buyin-no-bridge`).toBeTruthy();
      expect(off, `${loc} 的说明没提到 L1Bridge`).toMatch(/L1Bridge/i);
      const ledger = d['seat_buyin-ledger-mode'];
      expect(ledger, `${loc} 缺 seat_buyin-ledger-mode`).toBeTruthy();
      expect(ledger, `${loc} 没说清"不发链上交易"`).toMatch(/on-chain|链上|On-chain/i);
    }
  });

  it('每一个 BuyinForm 调用点都必须传 ledgerChips（漏一个 = 那条入口永远判成不可成交）', () => {
    const files = ['./Seat.tsx', '../../pages/Play.tsx'].map((f) => [f, src(f)] as const);
    for (const [name, text] of files) {
      const call = text.match(/availableChips=\{[^}]+\}/g) ?? [];
      const ledger = text.match(/ledgerChips=\{/g) ?? [];
      expect(ledger.length, `${name}: ${call.length} 处调用只传了 ${ledger.length} 次 ledgerChips`).toBe(
        call.length,
      );
      expect(call.length, `${name} 里找不到 BuyinForm 调用点（被改名了？）`).toBeGreaterThan(0);
    }
  });

  it('反向对照：没有守卫的写法必须被上面第一条咬住', () => {
    const unguarded = '<ConfirmButton primary type="submit" fullWidth>';
    expect(unguarded).not.toMatch(/disabled=\{!canSubmit\}/);
  });
});
