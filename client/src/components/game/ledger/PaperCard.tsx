import React from 'react';
import type { Card } from '../../../types/game';
import PokerCard from '../PokerCard';

/**
 * 牌桌用的牌面适配层（stage 1 迁移）：
 * 旧「账簿纸牌」（白卡 + 单个中央 glyph + 密封信封牌背）已换成 craft 组件
 * PokerCard（真 pip 点阵 + 角标 ×2 + J/Q/K 框式 + 冰蓝花纹牌背）。
 *
 * 保留这层适配器的原因：ledger 内的调用点（公共牌 / 摊牌亮牌 / 英雄手牌）
 * 用的是 PaperCard 的旧 props 口径（card? / sealedIndex / small），
 * 一次性换组件会把三处调用同时改动，适配器让迁移可分步落地。
 */

/** 兼容旧导出：花色字形映射（PokerCard 内部同表） */
export const SUIT_GLYPH: Record<string, string> = {
  s: '♠',
  h: '♥',
  d: '♦',
  c: '♣',
  S: '♠',
  H: '♥',
  D: '♦',
  C: '♣',
};

interface PaperCardProps {
  card?: Card | null;
  /** 牌背（未开牌）：显示牌序号 */
  sealedIndex?: number;
  small?: boolean;
  /** 发牌错峰延时（ms） */
  dealDelay?: number;
  /** 揭示翻牌动效（开牌 / 摊牌亮牌时用） */
  flip?: boolean;
}

export const PaperCard: React.FC<PaperCardProps> = ({
  card,
  sealedIndex,
  small,
  dealDelay = 0,
  flip = false,
}) => (
  <PokerCard
    card={card}
    size={small ? 'sm' : 'md'}
    /* 台面上的牌比设计稿略大：舞台按 1600×900 设计像素缩放，5 张公共牌留白刚好 */
    width={small ? '38px' : '52px'}
    sealedIndex={sealedIndex}
    dealDelay={dealDelay}
    flip={flip}
  />
);

export default PaperCard;
