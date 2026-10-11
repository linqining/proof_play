import React, { useContext } from 'react';
import styled from 'styled-components';
import contentContext from '../../context/content/contentContext';
import Button from '../buttons/Button';
import { BetSlider } from './BetSlider';
import { UIWrapper } from './UIWrapper';
import { Table } from '../../types/game';
import {
  potOdds,
  percentOfStack,
  raisePresets,
  toCallAmount,
} from '../../helpers/tableDerived';

/**
 * 行动钮（玻璃实验室令牌版）。
 * 主操作 = 冰蓝实底；次操作 = 玻璃描边；加注 = 主色实底；弃牌 = 危险色玻璃。
 * 验证绿 / 资金金 / Monad 紫都不出现在行动栏（语义纪律：绿仅「已验证」）。
 */
const ActionButton = styled(Button)<{ $tone?: 'primary' | 'neutral' | 'danger' }>`
  && {
    border-radius: var(--pp-radius-full);
    font-family: var(--pp-font-heading);
    font-size: ${({ theme }) => theme.fontSize.sm};
    font-weight: 600;
    min-height: 44px;
    padding: 0 1rem;
    border: 1px solid transparent;
    box-shadow: 0 2px 8px rgba(15, 23, 42, 0.08);
    transition:
      background-color var(--pp-dur-fast) var(--pp-ease),
      box-shadow var(--pp-dur-fast) var(--pp-ease),
      transform var(--pp-dur-fast) var(--pp-ease);
  }
  ${({ $tone }) => {
    if ($tone === 'primary')
      return `&& { background: var(--pp-primary); color: #fff; border-color: transparent; }
        &&:hover:not(:disabled) { background: var(--pp-primary-700); }`;
    if ($tone === 'danger')
      return `&& { background: rgba(220, 38, 38, 0.07); color: var(--pp-danger);
        border-color: rgba(220, 38, 38, 0.4); }
        &&:hover:not(:disabled) { background: rgba(220, 38, 38, 0.12); }`;
    return `&& { background: rgba(255, 255, 255, 0.7); color: var(--pp-ink);
      border-color: rgba(203, 213, 225, 0.95); }
      &&:hover:not(:disabled) { background: #fff; border-color: var(--pp-primary-300); }`;
  }}
  &&:active:not(:disabled) {
    transform: translateY(1px);
  }
  &&:disabled {
    opacity: 0.55;
    cursor: not-allowed;
    box-shadow: none;
  }
  &&:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.35);
  }
`;

/** 跟注钮：主色描边玻璃（与加注实底区分，同设计稿 Call=outline / Raise=filled） */
const CallButton = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid rgba(59, 130, 246, 0.55);
  border-radius: var(--pp-radius-full);
  background: rgba(59, 130, 246, 0.08);
  color: var(--pp-primary-700);
  font-family: var(--pp-font-heading);
  font-weight: 600;
  font-size: ${({ theme }) => theme.fontSize.sm};
  min-height: 44px;
  padding: 0 1rem;
  cursor: pointer;
  transition:
    background-color var(--pp-dur-fast) var(--pp-ease),
    border-color var(--pp-dur-fast) var(--pp-ease);
  &:hover:not(:disabled) {
    background: rgba(59, 130, 246, 0.14);
    border-color: var(--pp-primary);
  }
  &:disabled {
    background: rgba(148, 163, 184, 0.12);
    color: var(--pp-ink-faint);
    border-color: rgba(203, 213, 225, 0.8);
    cursor: not-allowed;
    opacity: 0.6;
  }
  &:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.35);
  }
`;

/** 决策信息行（玻璃小字 + 冰蓝读数） */
const InfoRow = styled.div`
  grid-column: 1 / -1;
  display: flex;
  gap: 0.6rem;
  justify-content: center;
  flex-wrap: wrap;
  font-size: 0.75rem;
  color: var(--pp-ink-muted);
  strong {
    font-family: var(--pp-font-heading);
    font-variant-numeric: tabular-nums;
    color: var(--pp-ink);
  }
`;

interface GameUIProps {
  currentTable: Table;
  seatId: number;
  bet: number;
  setBet: (bet: number) => void;
  raise: (amount: number) => void;
  fold: () => void;
  check: () => void;
  call: () => void;
  isActionLoading?: boolean;
}

export const GameUI: React.FC<GameUIProps> = ({
  currentTable,
  seatId,
  bet,
  setBet,
  raise,
  fold,
  check,
  call,
  isActionLoading = false,
}) => {
  const { getLocalizedString } = useContext(contentContext)!;
  const seat = currentTable.seats[seatId];
  const fmt = new Intl.NumberFormat(document.documentElement.lang);

  // 决策信息（设计稿 T3）：全部由现有 Table 字段推导
  const toCall = toCallAmount(currentTable, seatId);
  const odds = potOdds(currentTable, seatId);
  const callPct = percentOfStack(currentTable, seatId, toCall);
  const invested = seat?.totalBet;
  const presets = raisePresets(currentTable, seatId);
  // 滑杆以「本轮增量」为值域（raise(bet + seat.bet) 同口径），档位为加注到总额
  const maxDelta = Math.min(seat?.stack ?? 0, currentTable.limit);
  const applyPreset = (raiseTo: number) =>
    setBet(Math.max(Math.min(raiseTo - seat.bet, maxDelta), 0));

  return (
    <UIWrapper>
      {/* 决策信息行：需跟 / 底池赔率 / 跟注占余量 / 本手已投入 */}
      <InfoRow>
        <span>
          {getLocalizedString('game_ui_to-call-lbl')}{' '}
          <strong>{fmt.format(toCall)}</strong>
        </span>
        {odds != null && (
          <span>
            · {getLocalizedString('game_ui_pot-odds-lbl')}{' '}
            <strong>{odds} : 1</strong>
          </span>
        )}
        {callPct != null && (
          <span>
            · {getLocalizedString('game_ui_call-pct-lbl')}{' '}
            <strong>{callPct}%</strong>
          </span>
        )}
        {invested != null && invested > 0 && (
          <span>
            · {getLocalizedString('game_ui_invested-lbl')}{' '}
            <strong>{fmt.format(invested)}</strong>
          </span>
        )}
      </InfoRow>

      <div style={{ gridColumn: '1 / -1' }}>
        <BetSlider
          currentTable={currentTable}
          seatId={seatId}
          bet={bet}
          setBet={setBet}
        />
      </div>

      {/* 加注四档位：最小 / 半池 / 底池 / 全下（均为「加注到」总额） */}
      {presets && maxDelta > 0 && (
        <div
          style={{
            gridColumn: '1 / -1',
            display: 'grid',
            gridTemplateColumns: 'repeat(4, 1fr)',
            gap: '0.4rem',
          }}
        >
          <ActionButton small $tone="neutral" disabled={isActionLoading} onClick={() => applyPreset(presets.min)}>
            {getLocalizedString('game_ui_preset-min')} {fmt.format(presets.min)}
          </ActionButton>
          <ActionButton small $tone="neutral" disabled={isActionLoading} onClick={() => applyPreset(presets.halfPot)}>
            {getLocalizedString('game_ui_preset-half')} {fmt.format(presets.halfPot)}
          </ActionButton>
          <ActionButton small $tone="neutral" disabled={isActionLoading} onClick={() => applyPreset(presets.pot)}>
            {getLocalizedString('game_ui_preset-pot')} {fmt.format(presets.pot)}
          </ActionButton>
          <ActionButton small $tone="neutral" disabled={isActionLoading} onClick={() => applyPreset(presets.allIn)}>
            {getLocalizedString('game_ui_preset-allin')} {fmt.format(presets.allIn)}
          </ActionButton>
        </div>
      )}

      {/* 主行动键：滑杆增量为 0 时它其实无事可做（历史上仍可点，发出 raise(seat.bet)
          这种"加注 0"的非法动作，被 VM 记成 bet_fail）。现在 0 增量直接禁用，并把
          标签改成**加注到总额**——与上方四档位（都是总额）同一口径，避免"Bet 100"
          实际下注 150 的读解歧义（2026-10-09 1280×720 实机走查发现）。 */}
      <ActionButton
        small
        $tone="primary"
        disabled={isActionLoading || bet <= 0}
        title={bet <= 0 ? getLocalizedString('game_ui_bet_hint-need-amount') : undefined}
        onClick={() => raise(bet + currentTable.seats[seatId].bet)}
      >
        {/* 增量为 0 时按钮是禁用态，读数 "Bet 0" 只会让人以为可以下 0 —— 只留标签 */}
        {getLocalizedString('game_ui_bet')}
        {bet > 0 ? ` ${fmt.format(bet + currentTable.seats[seatId].bet)}` : ''}
      </ActionButton>
      <ActionButton small $tone="danger" disabled={isActionLoading} onClick={fold}>
        {getLocalizedString('game_ui_fold')}
      </ActionButton>
      <ActionButton
        small
        $tone="neutral"
        disabled={
          isActionLoading ||
          (currentTable.callAmount !== currentTable.seats[seatId].bet &&
          currentTable.callAmount > 0)
        }
        onClick={check}
      >
        {getLocalizedString('game_ui_check')}
      </ActionButton>
      <CallButton
        disabled={
          isActionLoading ||
          currentTable.callAmount === 0 ||
          currentTable.seats[seatId].bet >= currentTable.callAmount
        }
        onClick={call}
      >
        {getLocalizedString('game_ui_call')}{' '}
        {currentTable.callAmount &&
        currentTable.seats[seatId].bet < currentTable.callAmount &&
        currentTable.callAmount <= currentTable.seats[seatId].stack
          ? currentTable.callAmount - currentTable.seats[seatId].bet
          : ''}
      </CallButton>
      <ActionButton
        small
        $tone="neutral"
        disabled={isActionLoading}
        onClick={() => {
          const totalPossible =
            currentTable.seats[seatId].stack + currentTable.seats[seatId].bet;
          if (totalPossible <= currentTable.callAmount) {
            call();
          } else {
            raise(totalPossible);
          }
        }}
      >
        {getLocalizedString('game_ui_all-in')} (
        {currentTable.seats[seatId].stack})
      </ActionButton>
    </UIWrapper>
  );
};
