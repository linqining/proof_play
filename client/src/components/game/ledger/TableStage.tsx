import React, { useLayoutEffect, useState } from 'react';
import styled from 'styled-components';

/**
 * 牌桌舞台 —— 游戏引擎 stage 模型的 DOM 等价物：
 * - 固定设计分辨率（1600×900）排版，内部元素用设计像素定位，
 *   窗口缩放不再触发牌桌重排/折行；
 * - 整体按 min(w/W, h/H) 等比缩放（FIT 模式）+ 居中留边（letterbox）；
 * - transform 缩放后浏览器自动处理命中测试，按钮/表单交互不受影响；
 * - 舞台内的 position:fixed 子元素（如 ZK 面板）以舞台为包含块，
 *   随舞台一起等比缩放。
 *
 * 不引入 canvas/游戏引擎的原因：牌桌是文本密集型 UI（真牌面、等宽
 * 数字、按钮、表单、模态），DOM 渲染的文字清晰度与可访问性远优于
 * canvas 精灵；舞台化已完整获得引擎的缩放语义，引擎仅剩动画收益。
 */
const DESIGN_W = 1600;
const DESIGN_H = 900;

/**
 * 缩放下限。纯 FIT（min(w/1600,h/900)）在 768×900 这类窄横屏把整张桌压到
 * 0.48，实测筹码额/盲注这类微标签画出来只有 4–5px（`PlayLedger` 的 8px、
 * `ChipStack` 的 8px 是设计单位，缩放后就是 4px 级），看不清等于没有界面。
 * 低于本下限改为**保下限 + 允许平移**：舞台按 0.62 渲染，容器出横向滚动，
 * 玩家拖动看两边座位，而不是把所有内容压成看不见的像素。
 * 1024×900 的 fit=0.64 已在下限之上 ⇒ 已验收的桌面/平板观感零变化。
 */
const MIN_SCALE = 0.62;

/* 舞台底：冰蓝 aurora（设计稿 bg-aurora）——牌桌壳的环境层，非品牌光晕 */
const Backdrop = styled.div`
  position: fixed;
  inset: 0;
  overflow: auto;
  display: grid;
  place-items: center;
  background:
    radial-gradient(900px 480px at 12% -8%, rgba(59, 130, 246, 0.14), transparent 60%),
    radial-gradient(760px 420px at 88% 4%, rgba(147, 197, 253, 0.16), transparent 62%),
    radial-gradient(680px 520px at 78% 96%, rgba(203, 213, 225, 0.22), transparent 60%),
    var(--pp-neutral-50, #f8fafc);
`;

/* 布局盒 = 缩放后的**视觉**尺寸：舞台用 transform-origin: top left 缩放，
   所以这里给容器显式的缩放后宽高，浏览器就不会把 1600×900 的原始布局盒
   算进可滚动区域（否则保下限时会凭空多出一段滚动长度）。 */
const Frame = styled.div<{ $w: number; $h: number }>`
  width: ${({ $w }) => $w}px;
  height: ${({ $h }) => $h}px;
  flex: none;
`;

const Stage = styled.div<{ $scale: number }>`
  width: ${DESIGN_W}px;
  height: ${DESIGN_H}px;
  flex: none;
  transform: scale(${({ $scale }) => $scale});
  transform-origin: top left;
`;

export const TableStage: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [scale, setScale] = useState(1);

  useLayoutEffect(() => {
    const compute = () => {
      const fit = Math.min(window.innerWidth / DESIGN_W, window.innerHeight / DESIGN_H);
      setScale(Math.max(MIN_SCALE, fit));
    };
    compute();
    window.addEventListener('resize', compute);
    window.visualViewport?.addEventListener('resize', compute);
    return () => {
      window.removeEventListener('resize', compute);
      window.visualViewport?.removeEventListener('resize', compute);
    };
  }, []);

  return (
    <Backdrop>
      <Frame $w={DESIGN_W * scale} $h={DESIGN_H * scale}>
        <Stage $scale={scale}>{children}</Stage>
      </Frame>
    </Backdrop>
  );
};

export default TableStage;
