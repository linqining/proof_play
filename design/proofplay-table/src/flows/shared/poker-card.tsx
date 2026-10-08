// ProofPlay 牌桌原型 · 共享组件：玻璃扑克牌
// 与 flow-1-game-loop 内 PokerCard 同一实现（真 pip 排布：A–10 德式点阵 + JQK 框式
// + 角标 ×2 + sealed 花纹背面）；flow-1 保留本地副本，本文件供 Flow ④⑤ 等新 flow 复用
import type { Card as PlayingCard } from './types'

const SUIT_GLYPH: Record<PlayingCard['suit'], string> = {
  spades: '♠',
  hearts: '♥',
  diamonds: '♦',
  clubs: '♣',
}
const suitColor = (s: PlayingCard['suit']) =>
  s === 'hearts' || s === 'diamonds' ? 'text-red-500' : 'text-slate-900'

/** 标准 pip 排布（德式扑克经典点阵）：[x%, y%, 底半区旋转180°] */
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
}

/** 玻璃扑克牌（精致牌面：角标 ×2 + 标准 pip 点阵；J/Q/K 框式；sealed = 花纹背面） */
export function PokerCard({
  card,
  size = 'md',
  dealDelay = 0,
}: {
  card: PlayingCard
  size?: 'sm' | 'md'
  dealDelay?: number
}) {
  const dims = size === 'sm' ? 'h-[52px] w-[37px]' : 'h-[62px] w-[44px]'
  const anim = dealDelay
    ? 'animate-in fade-in-0 slide-in-from-bottom-2 duration-500'
    : ''
  const animStyle = dealDelay
    ? { animationDelay: `${dealDelay}ms`, animationFillMode: 'backwards' as const }
    : undefined
  if (card.sealed) {
    return (
      <div
        className={`card-back-lattice shrink-0 rounded-[6px] ${dims} ${anim}`}
        style={animStyle}
        aria-label="Sealed card"
      />
    )
  }
  const face = size === 'sm' ? 'text-[9px]' : 'text-[11px]'
  const pipSize = size === 'sm' ? 'text-[9px]' : 'text-[11px]'
  const isFace = ['J', 'Q', 'K'].includes(card.rank)
  return (
    <div
      className={`relative flex shrink-0 flex-col justify-between overflow-hidden rounded-[6px] border border-black/5 bg-white px-[3px] py-[2px] shadow-[0_1px_2px_rgb(15_23_42/0.18),0_3px_8px_rgb(15_23_42/0.10)] ${dims} ${anim}`}
      style={animStyle}
    >
      {/* 角标 ×2（上正下倒） */}
      <span className={`z-10 flex flex-col items-center leading-none font-semibold ${face} ${suitColor(card.suit)}`}>
        {card.rank}
        <span className="text-[9px]">{SUIT_GLYPH[card.suit]}</span>
      </span>
      <span className={`absolute inset-0 flex rotate-180 flex-col items-center justify-end leading-none font-semibold ${face} ${suitColor(card.suit)}`}>
        {card.rank}
        <span className="text-[9px]">{SUIT_GLYPH[card.suit]}</span>
      </span>

      {/* 中央：数字牌 = pip 点阵；J/Q/K = 框式字母 */}
      {isFace ? (
        <span className="absolute inset-[9px] flex items-center justify-center rounded-sm border border-slate-300">
          <span className={`flex flex-col items-center leading-none font-bold ${size === 'sm' ? 'text-sm' : 'text-base'} ${suitColor(card.suit)}`}>
            {card.rank}
            <span className="text-[8px]">{SUIT_GLYPH[card.suit]}</span>
          </span>
        </span>
      ) : (
        <span className="absolute inset-x-[15%] inset-y-[13%]">
          {(PIP_LAYOUT[card.rank] ?? PIP_LAYOUT.A).map(([x, y, flip], i) => (
            <span
              key={i}
              className={`absolute font-semibold ${pipSize} ${suitColor(card.suit)}`}
              style={{
                left: `${x}%`,
                top: `${y}%`,
                transform: `translate(-50%, -50%) ${flip ? 'rotate(180deg)' : ''}`,
              }}
            >
              {SUIT_GLYPH[card.suit]}
            </span>
          ))}
        </span>
      )}
    </div>
  )
}
