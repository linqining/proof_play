import React from 'react';
import styled, { keyframes, css } from 'styled-components';
import type { Card } from '../../types/game';
import { useContentContext } from '../../context/content/contentContext';

/**
 * 玻璃扑克牌（craft 组件）—— 移植自
 * design/proofplay-table/src/flows/shared/poker-card.tsx / flow1-game-loop.tsx。
 *
 * 精致牌面 = 真 pip 点阵（A–10 德式经典排布）+ 角标 ×2（上正下倒）
 * + J/Q/K 框式字母 + 加密态花纹牌背，替代旧的整张 PNG 牌面（assets/cards）。
 *
 * Props 契约（stage 1 迁移期保持向后兼容）：
 *   card        —— 缺省 / null 时渲染密封牌背（旧 PaperCard 的 sealedIndex 语义）
 *   width / minWidth / maxWidth —— 旧调用方（HandHistoryPanel）传 CSS 宽度字符串，
 *                  内部所有字号按 var(--cw) 等比派生，传 rem/vw/px 都成立式
 *   size        —— 'sm' | 'md'，牌桌内用的档位（等价设计稿 h-52/w-37 · h-62/w-44）
 *   dealDelay   —— 发牌入场的错峰延时（ms）
 *   flip        —— 由牌背翻到牌面的揭示动效（true 时用 flip-in 而非 slide-in）
 */

const SUIT_GLYPH: Record<string, string> = {
  s: '♠',
  h: '♥',
  d: '♦',
  c: '♣',
  S: '♠',
  H: '♥',
  D: '♦',
  C: '♣',
  spades: '♠',
  hearts: '♥',
  diamonds: '♦',
  clubs: '♣',
};

const RED_SUITS = new Set(['h', 'H', 'hearts', 'd', 'D', 'diamonds']);

const normalizeRank = (rank: string): string => {
  if (!rank) return rank;
  const r = rank === 'T' ? '10' : rank;
  return r.length === 1 ? r.toUpperCase() : r;
};

/** 标准 pip 排布（德式扑克经典点阵）：[x%, y%, 底半区旋转 180°] */
const PIP_LAYOUT: Record<string, [number, number, boolean][]> = {
  A: [[50, 50, false]],
  '2': [[50, 18, false], [50, 82, true]],
  '3': [[50, 18, false], [50, 50, false], [50, 82, true]],
  '4': [[28, 18, false], [72, 18, false], [28, 82, true], [72, 82, true]],
  '5': [[28, 18, false], [72, 18, false], [50, 50, false], [28, 82, true], [72, 82, true]],
  '6': [[28, 18, false], [72, 18, false], [28, 50, false], [72, 50, false], [28, 82, true], [72, 82, true]],
  '7': [[28, 18, false], [72, 18, false], [50, 34, false], [28, 50, false], [72, 50, false], [28, 82, true], [72, 82, true]],
  '8': [[28, 18, false], [72, 18, false], [50, 34, false], [28, 50, false], [72, 50, false], [50, 66, true], [28, 82, true], [72, 82, true]],
  '9': [[28, 18, false], [72, 18, false], [28, 39, false], [72, 39, false], [50, 50, false], [28, 61, true], [72, 61, true], [28, 82, true], [72, 82, true]],
  '10': [[28, 18, false], [72, 18, false], [50, 29, false], [28, 39, false], [72, 39, false], [28, 61, true], [72, 61, true], [50, 71, true], [28, 82, true], [72, 82, true]],
};

interface WrapperProps {
  $minWidth?: string;
  $maxWidth?: string;
  $delay: number;
  $flip: boolean;
}

/** CSS 自定义属性注入（牌宽 = 所有内部字号的唯一标尺） */
const cardVars = (cw: string): React.CSSProperties =>
  ({ '--cw': cw } as React.CSSProperties);

const dealIn = keyframes`
  from { opacity: 0; transform: translateY(10px) scale(0.94); }
  to   { opacity: 1; transform: translateY(0) scale(1); }
`;

const flipIn = keyframes`
  from { opacity: 0; transform: rotateY(88deg) scale(0.96); }
  55%  { opacity: 1; }
  to   { opacity: 1; transform: rotateY(0deg) scale(1); }
`;

/**
 * 尺寸全部从 --cw（牌宽）派生：牌宽可以是 44px / 2rem / 5vw，
 * 角标、pips、内衬都随之等比缩放，无需 JS 测量。
 */
const Face = styled.div<WrapperProps>`
  position: relative;
  display: inline-block;
  flex: none;
  width: var(--cw, 44px);
  min-width: ${({ $minWidth }) => $minWidth || 'auto'};
  max-width: ${({ $maxWidth }) => $maxWidth || 'none'};
  aspect-ratio: 44 / 62;
  border-radius: calc(var(--cw) * 0.14);
  border: 1px solid rgba(15, 23, 42, 0.06);
  background: var(--pp-surface);
  box-shadow: var(--pp-shadow-card);
  overflow: hidden;
  isolation: isolate;
  font-family: var(--pp-font-body);
  line-height: 1;
  /* 发牌/揭示微动效：时长极短，尊重 prefers-reduced-motion */
  animation: ${({ $flip }) => ($flip ? css`${flipIn}` : css`${dealIn}`)}
    var(--pp-dur-slow) var(--pp-ease) backwards;
  animation-delay: ${({ $delay }) => $delay}ms;
  @media (prefers-reduced-motion: reduce) {
    animation: none;
    opacity: 1;
  }
`;

/** 角标（左上正、右下倒） */
const Index = styled.span<{ $flip?: boolean }>`
  position: absolute;
  left: calc(var(--cw) * 0.07);
  top: calc(var(--cw) * 0.05);
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: calc(var(--cw) * 0.02);
  font-weight: 600;
  font-size: calc(var(--cw) * 0.26);
  font-variant-numeric: tabular-nums;
  & > span {
    font-size: calc(var(--cw) * 0.22);
  }
  ${({ $flip }) =>
    $flip &&
    css`
      left: auto;
      top: auto;
      right: calc(var(--cw) * 0.07);
      bottom: calc(var(--cw) * 0.05);
      transform: rotate(180deg);
    `}
`;

const PipField = styled.span`
  position: absolute;
  left: 15%;
  right: 15%;
  top: 13%;
  bottom: 13%;
`;

const Pip = styled.span<{ $x: number; $y: number; $turn: boolean }>`
  position: absolute;
  left: ${({ $x }) => $x}%;
  top: ${({ $y }) => $y}%;
  font-size: calc(var(--cw) * 0.24);
  font-weight: 500;
  transform: translate(-50%, -50%) ${({ $turn }) => ($turn ? 'rotate(180deg)' : 'none')};
`;

/** J/Q/K：细框字母（框式牌面，不做插画） */
const FaceFrame = styled.span`
  position: absolute;
  inset: calc(var(--cw) * 0.2);
  border: 1px solid var(--pp-border-strong);
  border-radius: calc(var(--cw) * 0.06);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: calc(var(--cw) * 0.03);
  font-weight: 700;
  font-size: calc(var(--cw) * 0.36);
  font-family: var(--pp-font-heading);
  & > span {
    font-size: calc(var(--cw) * 0.18);
    font-weight: 500;
  }
`;

const Back = styled.div<{ $delay: number }>`
  --cw: 44px;
  position: relative;
  display: inline-block;
  flex: none;
  width: var(--cw);
  aspect-ratio: 44 / 62;
  border-radius: calc(var(--cw) * 0.14);
  animation: ${dealIn} var(--pp-dur-slow) var(--pp-ease) backwards;
  animation-delay: ${({ $delay }) => $delay}ms;
  @media (prefers-reduced-motion: reduce) {
    animation: none;
    opacity: 1;
  }
  & > .seal {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--pp-primary-700);
    font-size: calc(var(--cw) * 0.2);
    font-weight: 600;
    letter-spacing: 0.06em;
    text-shadow: 0 1px 0 rgba(255, 255, 255, 0.8);
  }
`;

const ink = (red: boolean) => (red ? '#DC2626' : 'var(--pp-neutral-900)');

interface PokerCardProps {
  card?: Card | null;
  /** 旧调用方的宽度（CSS 长度字符串），同时驱动内部字号 */
  width?: string;
  minWidth?: string;
  maxWidth?: string;
  /** 牌桌档位：sm 37×52 / md 44×62（设计稿原值） */
  size?: 'sm' | 'md';
  /** 密封牌背显示的牌序（#n），仅 card 缺省时生效 */
  sealedIndex?: number;
  /** 发牌错峰延时（ms） */
  dealDelay?: number;
  /** 揭示动效：牌背→牌面的翻牌（true 用 rotateY） */
  flip?: boolean;
  className?: string;
}

const PokerCard: React.FC<PokerCardProps> = ({
  card,
  width,
  minWidth,
  maxWidth,
  size = 'md',
  sealedIndex,
  dealDelay = 0,
  flip = false,
  className,
}) => {
  // hook 必须在 `if (!card)` 提前返回之前（与 ChipStack 同一纪律：提前返回
  // 会让 hook 数量在渲染间变化，违反 hooks 规则）。
  const { getLocalizedString } = useContentContext();
  const cw = width || (size === 'sm' ? '37px' : '44px');

  if (!card) {
    return (
      <Back
        $delay={dealDelay}
        className="pp-card-back-lattice"
        style={cardVars(cw)}
        role="img"
        aria-label={
          sealedIndex != null
            ? `${getLocalizedString('game_a11y_sealed-card')} ${sealedIndex}`
            : getLocalizedString('game_a11y_encrypted-card')
        }
      >
        <span className="seal" aria-hidden="true">
          SEALED
        </span>
      </Back>
    );
  }

  const suitGlyph = SUIT_GLYPH[card.suit] ?? card.suit;
  const rank = normalizeRank(card.rank);
  const red = RED_SUITS.has(card.suit);
  const color = ink(red);
  const pips = PIP_LAYOUT[rank] ?? PIP_LAYOUT.A;
  const isFace = rank === 'J' || rank === 'Q' || rank === 'K';
  const label = `${rank}${suitGlyph}`;

  return (
    <Face
      style={cardVars(cw)}
      $minWidth={minWidth}
      $maxWidth={maxWidth}
      $delay={dealDelay}
      $flip={flip}
      className={className}
      role="img"
      aria-label={label}
    >
      <Index style={{ color }} aria-hidden="true">
        {rank}
        <span>{suitGlyph}</span>
      </Index>
      <Index style={{ color }} $flip aria-hidden="true">
        {rank}
        <span>{suitGlyph}</span>
      </Index>
      {isFace ? (
        <FaceFrame style={{ color }} aria-hidden="true">
          {rank}
          <span>{suitGlyph}</span>
        </FaceFrame>
      ) : (
        <PipField aria-hidden="true">
          {pips.map(([x, y, turn], i) => (
            <Pip key={i} $x={x} $y={y} $turn={turn} style={{ color }}>
              {suitGlyph}
            </Pip>
          ))}
        </PipField>
      )}
    </Face>
  );
};

export default PokerCard;
