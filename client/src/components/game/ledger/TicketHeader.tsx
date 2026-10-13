import React, { useContext } from 'react';
import styled from 'styled-components';
import contentContext from '../../../context/content/contentContext';
import { Table } from '../../../types/game';
import { tableSeatCount } from '../../../helpers/seatLayout';

/**
 * 抬头（design/table .tb-hd）：桌名 + 手数 + 盲注/最小加注/买入区间/链上锚点。
 * 玻璃顶栏语言（--pp-glass + 细亮边 + 冷墨文字），无票据齿孔线。
 */
/* 抬头（设计稿 glass-strong 顶栏）：半透明白玻璃 + 细亮边，无票据齿孔 */
const Wrap = styled.header`
  flex: none;
  display: flex;
  align-items: flex-start;
  gap: 14px;
  padding: 10px 22px 12px;
  background: rgba(255, 255, 255, 0.72);
  backdrop-filter: blur(18px) saturate(1.15);
  -webkit-backdrop-filter: blur(18px) saturate(1.15);
  border-bottom: 1px solid rgba(255, 255, 255, 0.65);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
  color: var(--pp-ink);
`;

const Kind = styled.div`
  font-family: var(--pp-font-heading);
  font-size: 9.5px;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--pp-ink-faint);
`;

const Title = styled.div`
  font-family: var(--pp-font-heading);
  font-size: 17px;
  font-weight: 700;
  letter-spacing: 0.01em;
  margin-top: 2px;
  display: flex;
  align-items: baseline;
  gap: 9px;
  flex-wrap: wrap;
`;

const Hand = styled.span`
  font-family: var(--pp-font-body);
  font-variant-numeric: tabular-nums;
  font-size: 11px;
  font-weight: 500;
  color: var(--pp-ink-muted);
  letter-spacing: 0.06em;
`;

const Right = styled.div`
  margin-left: auto;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 5px;
  flex: none;
  padding-top: 2px;
`;

const NetsRow = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  justify-content: flex-end;
`;

const Net = styled.span`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-family: var(--pp-font-heading);
  font-variant-numeric: tabular-nums;
  font-size: 10.5px;
  color: var(--pp-ink-soft);
  border: 1px solid rgba(226, 232, 240, 0.95);
  border-radius: var(--pp-radius-full);
  padding: 3px 10px;
  background: rgba(255, 255, 255, 0.8);
  white-space: nowrap;
`;

/* 抬头工具行：安静的墨线小钮（离桌 / 记录 / 凭证），不与主操作抢色 */
const ToolRow = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
  justify-content: flex-end;
  flex-wrap: wrap;
`;

export const ToolButton = styled.button`
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 10px;
  font-family: var(--pp-font-heading);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.04em;
  color: var(--pp-ink-soft);
  background: rgba(255, 255, 255, 0.8);
  border: 1px solid rgba(226, 232, 240, 0.95);
  border-radius: var(--pp-radius-full);
  cursor: pointer;
  white-space: nowrap;
  transition:
    color var(--pp-dur-fast) var(--pp-ease),
    border-color var(--pp-dur-fast) var(--pp-ease),
    background-color var(--pp-dur-fast) var(--pp-ease);

  &:hover:not(:disabled) {
    color: var(--pp-primary-700);
    border-color: var(--pp-primary-300);
    background: #fff;
  }
  &:disabled {
    color: var(--pp-ink-faint);
    cursor: not-allowed;
    opacity: 0.6;
  }
  &:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.35);
  }
`;

const fmt = (n: number) => new Intl.NumberFormat().format(n);

interface TicketHeaderProps {
  table: Table;
  /** 状态注（如「等待开盘」「轮到我行动」） */
  statusNote?: string;
  /** 右侧工具钮行（首页/大厅/离桌/记录/凭证），由 Play 装配 */
  toolbar?: React.ReactNode;
}

export const TicketHeader: React.FC<TicketHeaderProps> = ({ table, statusNote, toolbar }) => {
  const { getLocalizedString: t } = useContext(contentContext)!;
  const name = table.name || table.id;
  // 席位数跟着服务端 maxPlayers（不下发时兜底 9），与 PlayLedger 的座位环同源
  const seats = tableSeatCount(table.maxPlayers);
  return (
    <Wrap>
      <div style={{ minWidth: 0 }}>
        <Kind>
          Texas Hold'em · No Limit · {seats} {t('game_hd_seats-suffix')}
        </Kind>
        <Title>
          {name}
          <Hand>
            {t('game_hd_hand-lbl')} #{table.handId ?? '—'}
            {statusNote ? ` · ${statusNote}` : ''}
          </Hand>
        </Title>
      </div>
      <Right>
        <ToolRow>{toolbar}</ToolRow>
        <NetsRow>
          <Net>
            {t('game_hd_blinds-lbl')} {fmt(table.smallBlind)} /{' '}
            {fmt(table.bigBlind)}
          </Net>
          {!!table.minRaise && (
            <Net>
              {t('game_hd_min-raise-lbl')} {fmt(table.minRaise)}
            </Net>
          )}
          <Net>
            {t('game_hd_min-buyin-lbl')} {fmt(table.minBuyIn)}
          </Net>
          <Net>
            {t('game_hd_max-buyin-lbl')} {fmt(table.maxBuyIn)}
          </Net>
        </NetsRow>
      </Right>
    </Wrap>
  );
};

export default TicketHeader;
