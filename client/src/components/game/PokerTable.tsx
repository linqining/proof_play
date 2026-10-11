import React from 'react';
import styled from 'styled-components';
import DealerFigure from './DealerFigure';

/**
 * 牌桌台面（craft 组件·方案 C 玻璃实验室）—— 移植自
 * design/proofplay-table/src/flows/flow-1-game-loop/flow1-game-loop.tsx 的 TableOval：
 *   皮轨包边（slate 深档）→ 冰蓝绒面台心（.pp-table-felt）→ 内圈刻线 → 庄位立绘。
 *
 * 与旧版差异：不再是一张 assets/game/table.svg 贴图，而是与令牌层同源的
 * DOM 台面——缩放、座位环几何、语义色都由真实状态/令牌驱动。
 *
 * 几何契约（重要）：Root 铺满父级（PlayLedger 的 FeltBody），台缘/台心的 inset
 * 沿用旧 Rail/Felt 的数值，helpers/seatLayout 的座位环百分比（FELT_CENTER 50/46、
 * 长短半轴 43/38）因此继续成立，座数由 table.maxPlayers 决定，不在此处写死。
 *
 * 缩放：整张桌由 ledger/TableStage 以固定设计分辨率（1600×900）+ min(w/W,h/H)
 * 等比缩放，取代设计稿的 max-xl 0.85 / max-lg 0.6 断点缩放台阶——同一 FIT 语义，
 * 座位环在小屏下不会折行或互相遮挡。
 */

const Root = styled.div`
  position: absolute;
  inset: 0;
  z-index: 0;
  pointer-events: none;
`;

/* 皮轨：slate 皮革深档包边 + 顶缘高光 + 外阴影（设计稿 slate-600→950 同档） */
const Rail = styled.div`
  position: absolute;
  inset: 10px 14px;
  border-radius: 999px;
  background: linear-gradient(180deg, #475569 0%, #1e293b 42%, #0f172a 100%);
  box-shadow:
    0 14px 36px rgba(15, 23, 42, 0.28),
    inset 0 1px 0 rgba(255, 255, 255, 0.18),
    inset 0 -3px 10px rgba(2, 6, 23, 0.6);
`;

/* 台心：冰蓝玻璃绒面 + 内侧高光 + 下沿冷阴影 */
const Felt = styled.div`
  position: absolute;
  inset: 22px 26px;
  border-radius: 999px;
  overflow: hidden;
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.8),
    inset 0 -6px 16px rgba(15, 23, 42, 0.08),
    inset 0 0 0 1px rgba(255, 255, 255, 0.4);
`;

const FeltSurface = styled.div`
  position: absolute;
  inset: 0;
  border-radius: 999px;
  /* 绒面细纹：与玻璃面叠加，做出布料而非塑料的反光 */
  background-image: repeating-linear-gradient(
      115deg,
      rgba(255, 255, 255, 0.05) 0 2px,
      transparent 2px 5px
    );
  mix-blend-mode: soft-light;
`;

/* 内圈刻线（设计稿 inset-4 border-white/70）：庄位处开口，避免穿过立绘 */
const InnerRing = styled.div`
  position: absolute;
  inset: 34px 40px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.7);
  box-shadow: inset 0 0 0 1px rgba(59, 130, 246, 0.06);
`;

/* 庄位：顶部中央空档（座位环 5/6 之间），先于座位层绘制、低于座位层 z-index */
const DealerMount = styled.div`
  position: absolute;
  left: 50%;
  top: -10px;
  transform: translateX(-50%);
  z-index: 1;
  filter: drop-shadow(0 10px 18px rgba(15, 23, 42, 0.18));
  /* 1280×720 实机走查：140×170 时发牌员下摆压住"公共区"标签与五条公共牌
     （1200 以下宽度尤其明显）。收到 120×146 并上提 10px，让人物下沿落在
     公共牌行之上；比例不变，避免手部与牌的距离变形。
     素材版（img）与兜底版（svg）共用同一挂载尺寸，切换不改牌桌几何。 */
  svg,
  img {
    width: 120px;
    height: 146px;
    display: block;
  }
`;

export interface PokerTableProps {
  /** 台心内容（公共牌 / 彩池 / 状态提示），由父级按既有坐标摆放 */
  children?: React.ReactNode;
  /** 庄位立绘开关（默认开；素材未就位时可关） */
  showDealer?: boolean;
  className?: string;
}

const PokerTable: React.FC<PokerTableProps> = ({
  children,
  showDealer = true,
  className,
}) => (
  <Root className={className}>
    <Rail />
    <Felt className="pp-table-felt">
      <FeltSurface />
    </Felt>
    <InnerRing />
    {showDealer && (
      <DealerMount aria-hidden="true">
        <DealerFigure />
      </DealerMount>
    )}
    {children}
  </Root>
);

export default PokerTable;
