import React, { useContext } from 'react';
import styled, { keyframes, css } from 'styled-components';
import contentContext from '../../context/content/contentContext';

/**
 * 玻璃筹码堆（craft 组件）—— 移植自
 * design/proofplay-table/src/flows/flow-1-game-loop/flow1-game-loop.tsx 的 ChipStack。
 *
 * 真实筹码工艺：conic 边纹（色环 + 白条相间）+ 内白盘 + 盘心面额字，
 * 最多三枚、微错位堆叠（旋转 ±7°），面额贪心分解。
 *
 * 面额色（board.json 语义纪律）：
 *   100 = slate #475569、500 = 冰蓝 #3B82F6、1000 = 资金金 #C9A227。
 *   金色只因为「这是真钱筹码」而出现；验证绿绝不进筹码（绿只表已验证）。
 *
 * 读数以文本形式给出（aria-label + title + 可选盘心数字），
 * 因此「下了多少」不依赖颜色单独传达。
 */

const DENOMS: { v: number; color: string }[] = [
  { v: 1000, color: 'var(--pp-chip-1000)' },
  { v: 500, color: 'var(--pp-chip-500)' },
  { v: 100, color: 'var(--pp-chip-100)' },
];

const DENOM_HEX: Record<number, string> = {
  1000: '#C9A227',
  500: '#3B82F6',
  100: '#475569',
};

/** 面额贪心分解：最多 3 枚；不足 100 的零头也用一枚 100 面值示意。 */
export function greedyChips(amount: number) {
  const out: { v: number; color: string; rot: number }[] = [];
  let rest = amount;
  for (const d of DENOMS) {
    while (rest >= d.v && out.length < 3) {
      out.push({ v: d.v, color: d.color, rot: ((out.length * 7) % 15) - 7 });
      rest -= d.v;
    }
    if (out.length >= 3) break;
  }
  if (out.length === 0 && amount > 0) {
    out.push({ v: 100, color: DENOMS[2].color, rot: 0 });
  }
  return out;
}

const fmt = (n: number) => new Intl.NumberFormat().format(n);

/** 筹码落向彩池：短时、单程，reduced-motion 下由全局规则收敛为瞬时 */
const chipIn = keyframes`
  from { opacity: 0; transform: translateY(-12px) scale(0.88); }
  60%  { opacity: 1; }
  to   { opacity: 1; transform: translateY(0) scale(1); }
`;

const Stack = styled.div<{ $animate: boolean }>`
  position: relative;
  height: 28px;
  width: 44px;
  flex: none;
  ${({ $animate }) =>
    $animate &&
    css`animation: ${chipIn} var(--pp-dur-base) var(--pp-ease) backwards;
     @media (prefers-reduced-motion: reduce) { animation: none; opacity: 1; }`}
`;

const Disc = styled.span<{ $bottom: number; $rot: number; $color: string }>`
  position: absolute;
  left: 2px;
  bottom: ${({ $bottom }) => $bottom}px;
  height: 18px;
  width: 38px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  transform: rotate(${({ $rot }) => $rot}deg);
  /* conic 边纹 = 侧边条纹；内白盘 = radial 实心；两层叠加得到真实筹码观感 */
  background: radial-gradient(
      circle at 50% 42%,
      #ffffff 0 34%,
      transparent 35%
    ),
    conic-gradient(
      from 0deg,
      ${({ $color }) => $color} 0deg 24deg,
      #ffffff 24deg 40deg,
      ${({ $color }) => $color} 40deg 64deg,
      #ffffff 64deg 80deg,
      ${({ $color }) => $color} 80deg 104deg,
      #ffffff 104deg 120deg,
      ${({ $color }) => $color} 120deg 144deg,
      #ffffff 144deg 160deg,
      ${({ $color }) => $color} 160deg 184deg,
      #ffffff 184deg 200deg,
      ${({ $color }) => $color} 200deg 224deg,
      #ffffff 224deg 240deg,
      ${({ $color }) => $color} 240deg 264deg,
      #ffffff 264deg 280deg,
      ${({ $color }) => $color} 280deg 304deg,
      #ffffff 304deg 320deg,
      ${({ $color }) => $color} 320deg 344deg,
      #ffffff 344deg 360deg
    );
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.35), inset 0 -1px 2px rgba(15, 23, 42, 0.25);
  b {
    font-family: var(--pp-font-heading);
    font-size: 8px;
  /* 窄屏可读下限：舞台按 1600×900 设计像素等比缩放（TableStage 无下限），
     768–1024 视口下这些微标签会画到 4–5px。只在窄视口把设计单位字号抬上来，
     ≥1100 完全不动 ⇒ 已验收的桌面观感零变化。实测判据见任务 #84。 */
  @media screen and (max-width: 1100px) {
    font-size: 11px;
  }
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    line-height: 1;
  }
`;

export interface ChipStackProps {
  amount: number;
  /** aria/tooltip 前缀（彩池 vs 本座投入） */
  label?: string;
  /** 筹码入场动效（本轮新投入 / 彩池增长时播放） */
  animate?: boolean;
  /** 盘心是否印面额数字（默认印，读数不依赖颜色） */
  showValue?: boolean;
  className?: string;
}

export const ChipStack: React.FC<ChipStackProps> = ({
  amount,
  label,
  animate = false,
  showValue = true,
  className,
}) => {
  // 单位走 locale（旧版硬编码"筹码"，en/de 下筹码堆读数会变中文）。
  // 必须在早退之前调用，否则 amount 归零时 hook 数量变化违反 hooks 规则。
  const { getLocalizedString } = useContext(contentContext)!;
  if (!amount || amount <= 0) return null;
  const chips = greedyChips(amount);
  const text = `${label ? `${label} ` : ''}${fmt(amount)} ${getLocalizedString(
    'game_shell_chips-unit'
  )}`;
  return (
    <Stack $animate={animate} className={className} role="img" aria-label={text} title={text}>
      {chips.map((c, i) => (
        <Disc
          key={i}
          $bottom={i * 6}
          $rot={c.rot}
          $color={DENOM_HEX[c.v] ?? '#475569'}
          aria-hidden="true"
        >
          {showValue && <b style={{ color: DENOM_HEX[c.v] ?? '#475569' }}>{c.v}</b>}
        </Disc>
      ))}
    </Stack>
  );
};

export default ChipStack;
