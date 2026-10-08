// PokerCard — 真 pip 排布玻璃扑克牌
// 复制自 proofplay-table/src/flows/flow-1-game-loop/flow1-game-loop.tsx（单一事实源）
// 营销站本地副本，不跨项目 import

export interface PlayingCard {
  /** A K Q J 10 9 … 2 */
  rank: 'A' | 'K' | 'Q' | 'J' | '10' | '9' | '8' | '7' | '6' | '5' | '4' | '3' | '2'
  suit: 'spades' | 'hearts' | 'diamonds' | 'clubs'
  /** 加密背面态（SEALED #n）——发牌后揭示前 */
  sealed: boolean
}

const SUIT_GLYPH: Record<PlayingCard['suit'], string> = {
  spades: '♠',
  hearts: '♥',
  diamonds: '♦',
  clubs: '♣',
}

const suitColor = (s: PlayingCard['suit']) =>
  s === 'hearts' || s === 'diamonds' ? 'text-red-500' : 'text-slate-900'

/** 标准 pip 排布（德式扑克经典点阵）：[x%, y%, 底半区旋转180°] */
export const PIP_LAYOUT: Record<string, [number, number, boolean][]> = {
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
  dealDelay,
}: {
  card: PlayingCard
  size?: 'sm' | 'md' | 'lg'
  /** 传入即启用发牌 stagger 入场（ms）；不传则静态 */
  dealDelay?: number
}) {
  const dims =
    size === 'sm'
      ? 'h-[52px] w-[37px]'
      : size === 'lg'
        ? 'h-[108px] w-[76px]'
        : 'h-[62px] w-[44px]'
  const anim =
    dealDelay !== undefined
      ? 'animate-in fade-in-0 slide-in-from-bottom-2 duration-500'
      : ''
  const animStyle =
    dealDelay !== undefined
      ? { animationDelay: `${dealDelay}ms`, animationFillMode: 'backwards' as const }
      : undefined
  if (card.sealed) {
    return (
      <div
        className={`card-back-lattice shrink-0 rounded-[6px] ${dims} ${anim}`}
        style={animStyle}
        aria-label="Encrypted card"
      />
    )
  }
  const face =
    size === 'sm' ? 'text-[9px]' : size === 'lg' ? 'text-[15px]' : 'text-[11px]'
  const pipSize =
    size === 'sm' ? 'text-[9px]' : size === 'lg' ? 'text-[18px]' : 'text-[11px]'
  const cornerSuit = size === 'lg' ? 'text-[12px]' : 'text-[9px]'
  const isFace = ['J', 'Q', 'K'].includes(card.rank)
  const isAce = card.rank === 'A'
  const acePip =
    size === 'sm' ? 'text-[18px]' : size === 'lg' ? 'text-[40px]' : 'text-[24px]'
  return (
    <div
      className={`relative flex shrink-0 flex-col justify-between overflow-hidden rounded-[6px] border border-black/5 bg-white px-[3px] py-[2px] shadow-[0_1px_2px_rgb(15_23_42/0.18),0_3px_8px_rgb(15_23_42/0.10)] ${dims} ${anim}`}
      style={animStyle}
    >
      {/* 角标 ×2（上正下倒） */}
      <span className={`z-10 flex flex-col items-center leading-none font-semibold ${face} ${suitColor(card.suit)}`}>
        {card.rank}
        <span className={cornerSuit}>{SUIT_GLYPH[card.suit]}</span>
      </span>
      <span className={`absolute inset-0 flex rotate-180 flex-col items-center justify-end leading-none font-semibold ${face} ${suitColor(card.suit)}`}>
        {card.rank}
        <span className={cornerSuit}>{SUIT_GLYPH[card.suit]}</span>
      </span>

      {/* 中央：数字牌 = pip 点阵；J/Q/K = 框式字母 */}
      {isFace ? (
        <span className={`absolute flex items-center justify-center rounded-sm border border-slate-300 ${size === 'lg' ? 'inset-[14px]' : 'inset-[9px]'}`}>
          <span className={`flex flex-col items-center leading-none font-bold ${size === 'sm' ? 'text-sm' : size === 'lg' ? 'text-3xl' : 'text-base'} ${suitColor(card.suit)}`}>
            {card.rank}
            <span className={size === 'lg' ? 'text-[12px]' : 'text-[8px]'}>{SUIT_GLYPH[card.suit]}</span>
          </span>
        </span>
      ) : (
        <span className="absolute inset-x-[15%] inset-y-[13%]">
          {(PIP_LAYOUT[card.rank] ?? PIP_LAYOUT.A).map(([x, y, flip], i) => (
            <span
              key={i}
              className={`absolute font-semibold ${isAce ? acePip : pipSize} ${suitColor(card.suit)}`}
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
