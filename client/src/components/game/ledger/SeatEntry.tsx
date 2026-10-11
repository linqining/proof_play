import React, { useContext, useEffect, useState } from 'react';
import styled, { keyframes, css } from 'styled-components';
import {
  ArrowDownToLine,
  Check,
  CircleSlash,
  Hourglass,
  Timer,
  WifiOff,
} from 'lucide-react';
import contentContext from '../../../context/content/contentContext';
import gameContext from '../../../context/game/gameContext';
import { Table } from '../../../types/game';
import { fontMono } from '../../../styles/theme';
import { PaperCard } from './PaperCard';
import { showdownRankLabel } from '../../../helpers/actionLabels';

/**
 * 玻璃座位卡（craft 组件）—— 移植自 design/proofplay-table 的 SeatCard：
 * 半透明白玻璃 + 细亮边 + 冰蓝焦点环，替代旧账簿纸卡。
 *
 * 状态契约（全部来自真实服务端字段，不以颜色单独表意）：
 *   seat.player=null            → 虚线空位 + 行内「入座」
 *   seat.turn                   → 冰蓝 ring + 呼吸脉冲 + 计时行（绑定 bettingStartedAt/TimeoutMs）
 *   seat.folded（真弃牌）        → 划销 + ⊘ 弃牌章
 *   seat.isWaiting / 未行动 folded → ⏳ 等待下一手
 *   seat.sittingOut             → 离线图标 + 离场章（与弃牌分列，旧实现合并了两者）
 *   seat.stack === 0            → ↓ 全下章
 *   table.button / dealerSeatId → D 盘
 *   handOver + seat.hand        → 摊牌亮牌（两张真牌面）
 *   lastAction === 'WINNER'     → 账目行回填牌型与金额
 */

/** 状态章的图标位：形状 + 文案双通道，色盲/高对比模式下仍读得出 */
type Tone = 'idle' | 'acted' | 'acting' | 'allin' | 'folded' | 'waiting' | 'out';

const SeatWrap = styled.div<{ $turn: boolean; $dim: boolean }>`
  position: relative;
  /* 舞台设计像素：环桌座卡固定宽度（9 席环布仍不重叠），随舞台等比缩放 */
  width: 176px;
  opacity: ${({ $dim }) => ($dim ? 0.62 : 1)};
  transition: opacity var(--pp-dur-base) var(--pp-ease);
`;

const pulseRing = keyframes`
  0%, 100% { box-shadow: 0 6px 18px rgba(15, 23, 42, 0.1), 0 0 0 0 rgba(59, 130, 246, 0.34); }
  50%      { box-shadow: 0 6px 18px rgba(15, 23, 42, 0.1), 0 0 0 6px rgba(59, 130, 246, 0); }
`;

const Card = styled.div<{ $turn: boolean; $folded: boolean; $hero: boolean }>`
  position: relative;
  background: ${({ $turn }) =>
    $turn ? 'rgba(255, 255, 255, 0.92)' : 'rgba(255, 255, 255, 0.76)'};
  backdrop-filter: blur(16px) saturate(1.15);
  -webkit-backdrop-filter: blur(16px) saturate(1.15);
  border: 1px solid
    ${({ $turn, $folded }) =>
      $folded
        ? 'dashed 1px rgba(203, 213, 225, 0.9)'
        : $turn
          ? '1px solid rgba(59, 130, 246, 0.85)'
          : '1px solid rgba(255, 255, 255, 0.7)'};
  border-radius: var(--pp-radius-md);
  box-shadow: ${({ $folded }) =>
    $folded ? '0 2px 8px rgba(15, 23, 42, 0.06)' : '0 6px 18px rgba(15, 23, 42, 0.1)'};
  padding: 7px 9px;
  display: grid;
  grid-template-columns: 28px 1fr auto;
  gap: 8px;
  align-items: center;
  /* 本人座：左侧冰蓝标尺（与对手座区分不靠文字颜色） */
  ${({ $hero }) =>
    $hero &&
    `&::after { content: ''; position: absolute; left: -1px; top: 8px; bottom: 8px; width: 3px;
       border-radius: 2px; background: var(--pp-primary); }`}
  ${({ $turn }) =>
    $turn &&
    css`animation: ${pulseRing} 1.6s var(--pp-ease) infinite;
     @media (prefers-reduced-motion: reduce) { animation: none; box-shadow: 0 0 0 3px rgba(59,130,246,.28); }`}
`;

const Tag = styled.span`
  position: absolute;
  top: -8px;
  left: 9px;
  font-family: var(--pp-font-heading);
  font-size: 8.5px;
  letter-spacing: 0.1em;
  color: var(--pp-primary-700);
  background: rgba(248, 250, 252, 0.92);
  border: 1px solid rgba(226, 232, 240, 0.9);
  border-radius: var(--pp-radius-full);
  padding: 0 6px;
  white-space: nowrap;
`;

const Avatar = styled.div<{ $dim: boolean }>`
  width: 28px;
  height: 28px;
  border-radius: var(--pp-radius-md);
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  font-size: 11px;
  font-family: var(--pp-font-heading);
  color: #fff;
  /* 冰蓝玻璃头像块：dim 态（弃牌/离场）降饱和而不是只改文字色 */
  background: ${({ $dim }) =>
    $dim
      ? 'linear-gradient(160deg, #94A3B8, #64748B)'
      : 'linear-gradient(160deg, var(--pp-primary), var(--pp-primary-700))'};
  box-shadow: 0 2px 6px rgba(15, 23, 42, 0.14);
`;

const NameCol = styled.div<{ $folded: boolean }>`
  min-width: 0;
  b {
    display: block;
    font-size: 12px;
    font-weight: 600;
    color: var(--pp-ink);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    ${({ $folded }) => ($folded ? 'text-decoration: line-through; text-decoration-thickness: 1px;' : '')}
  }
`;

const Stack = styled.span`
  display: flex;
  align-items: baseline;
  gap: 4px;
  font-family: var(--pp-font-heading);
  font-variant-numeric: tabular-nums;
  font-size: 13px;
  font-weight: 700;
  color: var(--pp-ink);
  white-space: nowrap;
  margin-top: 1px;
`;

const StatusChip = styled.span<{ $tone: Tone }>`
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-family: var(--pp-font-heading);
  font-size: 9px;
  letter-spacing: 0.05em;
  padding: 2px 7px;
  border: 1px solid rgba(203, 213, 225, 0.9);
  border-radius: var(--pp-radius-full);
  white-space: nowrap;
  font-weight: 600;
  align-self: center;
  color: var(--pp-ink-muted);
  background: rgba(241, 245, 249, 0.75);
  svg {
    flex: none;
  }
  ${({ $tone }) => {
    const map: Record<Tone, string> = {
      idle: '',
      acted: `color: var(--pp-primary-700); border-color: rgba(59,130,246,.35); background: rgba(59,130,246,.08);`,
      acting: `color: var(--pp-primary-700); border-color: rgba(59,130,246,.6); background: rgba(59,130,246,.14);`,
      allin: `color: var(--pp-danger); border-color: rgba(220,38,38,.4); background: rgba(220,38,38,.07);`,
      folded: `color: var(--pp-ink-faint); border-color: rgba(203,213,225,.95); background: rgba(241,245,249,.7);`,
      waiting: `color: var(--pp-urgent); border-color: rgba(180,83,9,.35); background: rgba(180,83,9,.07);`,
      out: `color: var(--pp-ink-muted); border-color: rgba(148,163,184,.6); background: rgba(241,245,249,.6);`,
    };
    return map[$tone];
  }}
`;

const TimerRow = styled.div`
  margin-top: 6px;
  display: flex;
  align-items: center;
  gap: 7px;
  background: rgba(255, 255, 255, 0.9);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  border: 1px solid rgba(255, 255, 255, 0.7);
  border-radius: var(--pp-radius-md);
  padding: 4px 8px;
  box-shadow: 0 4px 12px rgba(15, 23, 42, 0.1);
  svg {
    flex: none;
    color: var(--pp-primary);
  }
  .num {
    font-family: var(--pp-font-heading);
    font-variant-numeric: tabular-nums;
    font-size: 10.5px;
    color: var(--pp-ink);
    font-weight: 700;
    letter-spacing: 0.04em;
  }
`;

const Meter = styled.div<{ $urgent: boolean }>`
  flex: 1;
  height: 4px;
  background: rgba(226, 232, 240, 0.9);
  border-radius: var(--pp-radius-full);
  overflow: hidden;
  i {
    display: block;
    height: 100%;
    border-radius: var(--pp-radius-full);
    background: ${({ $urgent }) =>
      $urgent ? 'var(--pp-danger)' : 'var(--pp-primary)'};
    transition: width 250ms linear;
  }
`;

/* 摊牌 / 胜者账目行：座卡下沿的玻璃行 */
const LedgerLine = styled.div`
  margin-top: 6px;
  display: flex;
  align-items: baseline;
  gap: 6px;
  padding: 5px 9px;
  background: rgba(255, 255, 255, 0.85);
  border: 1px solid rgba(226, 232, 240, 0.9);
  border-radius: var(--pp-radius-md);
  font-size: 10.5px;
  color: var(--pp-ink-muted);
  box-shadow: 0 4px 12px rgba(15, 23, 42, 0.08);
  .lead {
    flex: 1;
    border-bottom: 1px dotted rgba(203, 213, 225, 0.95);
    transform: translateY(-3px);
    min-width: 14px;
  }
  .amt {
    font-family: var(--pp-font-heading);
    font-variant-numeric: tabular-nums;
    font-weight: 700;
    color: var(--pp-ink);
    font-size: 12px;
  }
  .amt.win {
    color: var(--pp-funds-gold-strong);
  }
  .amt.dim {
    font-weight: 500;
    color: var(--pp-ink-faint);
  }
`;

// 摊牌亮牌：服务端在 showdown 广播所有未弃牌座位的明牌（ClientSeat.hand）。
// 弃牌座位底牌不公开。两张真牌面交叠置于座卡下沿、牌型行之上。
const SeatHand = styled.div`
  margin-top: 6px;
  display: flex;
  align-items: flex-start;
  filter: drop-shadow(0 4px 10px rgba(15, 23, 42, 0.16));
`;

const VacantCard = styled.div`
  position: relative;
  background: rgba(255, 255, 255, 0.5);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border: 1px dashed rgba(148, 163, 184, 0.7);
  border-radius: var(--pp-radius-md);
  box-shadow: 0 4px 12px rgba(15, 23, 42, 0.06);
  padding: 10px 9px;
  text-align: center;
`;

const VacLabel = styled.div`
  font-family: var(--pp-font-heading);
  font-size: 8.5px;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--pp-ink-muted);
`;

const SitButton = styled.button`
  margin-top: 7px;
  height: 28px;
  padding: 0 14px;
  font-size: 11.5px;
  font-weight: 600;
  font-family: var(--pp-font-heading);
  border: none;
  border-radius: var(--pp-radius-full);
  background: var(--pp-primary);
  color: #fff;
  cursor: pointer;
  box-shadow: 0 2px 8px rgba(59, 130, 246, 0.3);
  transition:
    background-color var(--pp-dur-fast) var(--pp-ease),
    transform var(--pp-dur-fast) var(--pp-ease);
  &:hover {
    background: var(--pp-primary-700);
  }
  &:active {
    transform: translateY(1px);
  }
  &:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.35);
  }
`;

/* 庄家钮：座卡右上角的 D 盘 */
const DealerDisk = styled.span`
  position: absolute;
  top: -8px;
  right: -7px;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: #fff;
  border: 1.5px solid var(--pp-neutral-700);
  box-shadow: 0 2px 5px rgba(15, 23, 42, 0.2);
  display: flex;
  align-items: center;
  justify-content: center;
  font-family: var(--pp-font-heading);
  font-size: 10px;
  font-weight: 700;
  color: var(--pp-neutral-900);
  z-index: 1;
`;

const fmt = (n: number) => new Intl.NumberFormat().format(n);

/** 线性回合计时（T-XX 读数 + 细条），绑定服务端 bettingStartedAt + bettingTimeoutMs。 */
export const SeatTimer: React.FC<{ deadline: number; totalMs: number }> = ({ deadline, totalMs }) => {
  const { getLocalizedString } = useContext(contentContext)!;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const iv = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(iv);
  }, [deadline]);
  const total = totalMs > 0 ? totalMs : 15000;
  const remaining = Math.max(deadline - now, 0);
  const frac = Math.min(remaining / total, 1);
  /* 读数按 total 钳制：客户端时钟偏差不应显示出比配置更长的剩余时间 */
  const secs = Math.ceil(Math.min(remaining, total) / 1000);
  const urgent = frac <= 0.25;
  return (
    <TimerRow
      role="timer"
      aria-label={`${getLocalizedString('game_seat_timer-aria')} ${secs}s`}
    >
      <Timer size={11} strokeWidth={2} aria-hidden="true" />
      <span className="num">T-{String(secs).padStart(2, '0')}</span>
      <Meter $urgent={urgent}>
        <i style={{ width: `${frac * 100}%` }} />
      </Meter>
    </TimerRow>
  );
};

export interface SeatEntryProps {
  table: Table;
  seatNumber: number;
  /** 角色标注（小盲/大盲；null 不显示） */
  blindLabel?: string | null;
  /** 空位点击入座（父级打开买入单据弹窗） */
  onSitDown?: (seatNumber: number) => void;
  /** 观战模式：空位不显示入座钮 */
  canSit?: boolean;
  /** 摊牌胜者信息（本手结束 + WINNER 座位时回填账目行）；金额缺失显示 — */
  winnerInfo?: { rank: string; amount: number | null } | null;
  /** 摊牌牌型（showdownHandRanks 广播的各家 rank，明牌不下发时用它） */
  showdownRank?: string | null;
  /** 本手庄家位（table.button / dealerSeatId）：座卡右上角 D 盘 */
  isDealer?: boolean;
}

/** 状态章图标（形状通道，配合文案；不单靠颜色区分座位状态） */
const ToneIcon: React.FC<{ tone: Tone }> = ({ tone }) => {
  const p = { size: 10, strokeWidth: 2, 'aria-hidden': true } as const;
  switch (tone) {
    case 'acting':
      return <Timer {...p} />;
    case 'allin':
      return <ArrowDownToLine {...p} />;
    case 'folded':
      return <CircleSlash {...p} />;
    case 'waiting':
      return <Hourglass {...p} />;
    case 'out':
      return <WifiOff {...p} />;
    case 'acted':
      return <Check {...p} />;
    default:
      return null;
  }
};

export const SeatEntry: React.FC<SeatEntryProps> = ({
  table,
  seatNumber,
  blindLabel,
  onSitDown,
  canSit,
  winnerInfo,
  showdownRank,
  isDealer,
}) => {
  const { getLocalizedString } = useContext(contentContext)!;
  const { seatId } = useContext(gameContext)!;
  const seat = table.seats[seatNumber];
  const seatTag = `SEAT ${seatNumber}${blindLabel ? ` · ${blindLabel}` : ''}`;
  const seatNo = seatNumber.toString();

  if (!seat || !seat.player) {
    return (
      <SeatWrap $turn={false} $dim={false}>
        <VacantCard>
          <Tag>{seatTag}</Tag>
          <VacLabel>{getLocalizedString('game_table_empty-seat')}</VacLabel>
          {canSit && (
            <div style={{ marginTop: 7 }}>
              <SitButton onClick={() => onSitDown?.(seatNumber)}>
                {getLocalizedString('game_sitdown-btn')}
              </SitButton>
            </div>
          )}
        </VacantCard>
      </SeatWrap>
    );
  }

  // 服务端 Seat::new 以 folded=true 作为「未参与本手」哨兵：刚买入/等待
  // 入局的座位也带 folded=true，但从未行动过（lastAction 为空）。真正
  // 弃牌必然经过 fold() → lastAction='fold'。据此区分三态：
  // - 等待入局（isWaiting 或 folded 且无行动记录）→「等待下一手」
  // - 主动离席（sittingOut）→「离场」
  // - 真弃牌 → 弃牌章（划销样式）
  const waitingToEnter =
    !!seat.isWaiting || (!!seat.folded && !seat.lastAction && !seat.sittingOut);
  const sittingOut = !!seat.sittingOut && !waitingToEnter;
  const folded = !waitingToEnter && !sittingOut && !!seat.folded;
  const allIn = !folded && !sittingOut && !waitingToEnter && seat.stack === 0;
  const acting = !!seat.turn && !table.handOver;
  const isHero = seatId === seat.id;

  const tone: Tone = folded
    ? 'folded'
    : sittingOut
      ? 'out'
      : acting
        ? 'acting'
        : waitingToEnter
          ? 'waiting'
          : allIn
            ? 'allin'
            : seat.lastAction
              ? 'acted'
              : 'idle';

  const statusText = folded
    ? getLocalizedString('game_seat-folded-lbl')
    : sittingOut
      ? getLocalizedString('game_seat-sittingout-lbl')
      : waitingToEnter
        ? getLocalizedString('game_seat-waiting-lbl')
        : acting
          ? getLocalizedString('game_seat-acting-lbl')
          : allIn
            ? getLocalizedString('game_ui_all-in')
            : seat.lastAction
              ? getLocalizedString('game_seat-acted-lbl')
              : getLocalizedString('game_seat-online-lbl');

  const name = seat.player.name || seat.player.pkHex.slice(0, 10);
  const initials = name.slice(0, 2).toUpperCase();

  // 摊牌亮牌：服务端对未弃牌座位下发明牌（ClientSeat.hand）。
  const revealedCards =
    table.handOver && !folded && !sittingOut && Array.isArray(seat.hand)
      ? seat.hand.slice(0, 2)
      : [];

  const deadline =
    table.bettingStartedAt && table.bettingTimeoutMs
      ? table.bettingStartedAt + table.bettingTimeoutMs
      : null;

  const dim = folded || sittingOut || waitingToEnter;

  return (
    <SeatWrap $turn={acting} $dim={dim}>
      <Card $turn={acting} $folded={folded || sittingOut} $hero={isHero}>
        <Tag>
          {seatTag}
          {isHero ? ` · ${getLocalizedString('game_shell_hero-you')}` : ''}
        </Tag>
        <Avatar $dim={dim}>{initials}</Avatar>
        <NameCol $folded={folded}>
          <b>{name}</b>
          <Stack>{fmt(seat.stack)}</Stack>
        </NameCol>
        <StatusChip $tone={tone}>
          <ToneIcon tone={tone} />
          {statusText}
        </StatusChip>
        {isDealer && (
          <DealerDisk aria-label={getLocalizedString('game_seat_dealer-aria')}>D</DealerDisk>
        )}
      </Card>
      {revealedCards.length >= 2 && (
        <SeatHand>
          {revealedCards.map((c, i) => (
            <span key={i} style={{ marginLeft: i > 0 ? -11 : 0 }}>
              <PaperCard card={c} small dealDelay={i * 90} flip />
            </span>
          ))}
        </SeatHand>
      )}
      {acting && deadline && (
        <SeatTimer deadline={deadline} totalMs={table.bettingTimeoutMs ?? 15000} />
      )}
      {seat.lastAction === 'WINNER' && table.handOver && (
        <LedgerLine>
          <span style={{ fontFamily: fontMono }}>
            {winnerInfo
              ? showdownRankLabel(winnerInfo.rank, getLocalizedString)
              : getLocalizedString('game_seat_winner-lbl')}
          </span>
          <span className="lead" />
          <span className="amt win">
            {winnerInfo?.amount != null ? `+${fmt(winnerInfo.amount)}` : '—'}
          </span>
        </LedgerLine>
      )}
      {table.handOver && seat.lastAction !== 'WINNER' && !folded && showdownRank && (
        <LedgerLine>
          <span style={{ fontFamily: fontMono }}>
            {showdownRankLabel(showdownRank, getLocalizedString)}
          </span>
          <span className="lead" />
          <span className="amt dim">—</span>
        </LedgerLine>
      )}
      <span data-seat={seatNo} style={{ display: 'none' }} />
    </SeatWrap>
  );
};

export default SeatEntry;
