import React, { useContext } from 'react';
import styled, { keyframes, css } from 'styled-components';
import contentContext from '../../../context/content/contentContext';
import { Table } from '../../../types/game';
import ChipStack from '../ChipStack';

/**
 * 彩池胶囊（design/proofplay-table PotPill 的迁移版，保留主池/边池/待跟/台费拆解行）。
 *
 * 绑定真实字段：table.pot（合计）/ mainPot（主池）/ sidePots（边池，含可争人数）
 * / callAmount（待跟）/ rakeCollected + rakeBps + rakeCap（台费口径）。
 * 金色只出现在筹码堆（资金语义）；验证绿不进这里（绿只表已验证）。
 */

const potPop = keyframes`
  0%   { transform: scale(1); }
  40%  { transform: scale(1.045); }
  100% { transform: scale(1); }
`;

const Wrap = styled.div<{ $bump: boolean }>`
  position: relative;
  background: var(--pp-glass-strong, rgba(255, 255, 255, 0.88));
  backdrop-filter: blur(22px) saturate(1.2);
  -webkit-backdrop-filter: blur(22px) saturate(1.2);
  border: 1px solid rgba(255, 255, 255, 0.75);
  border-radius: var(--pp-radius-lg);
  padding: 8px 14px 9px;
  overflow: hidden;
  box-shadow: var(--pp-shadow-glass-strong);
  width: 316px;
  max-width: 90%;
  ${({ $bump }) =>
    $bump &&
    css`animation: ${potPop} var(--pp-dur-base) var(--pp-ease);
     @media (prefers-reduced-motion: reduce) { animation: none; }`}
`;

const HeadRow = styled.div`
  position: relative;
  display: flex;
  align-items: baseline;
  gap: 8px;
`;

const Label = styled.div`
  font-family: var(--pp-font-heading);
  font-size: 9px;
  letter-spacing: 0.15em;
  text-transform: uppercase;
  color: var(--pp-ink-faint);
  display: flex;
  align-items: center;
  gap: 7px;
`;

const Amount = styled.div`
  position: relative;
  font-family: var(--pp-font-heading);
  font-variant-numeric: tabular-nums;
  font-size: 24px;
  font-weight: 700;
  letter-spacing: -0.4px;
  line-height: 1.15;
  margin: 1px 0 0;
  display: flex;
  align-items: baseline;
  gap: 5px;
  color: var(--pp-ink);
  .u {
    font-size: 10px;
    font-weight: 500;
    letter-spacing: 0.08em;
    color: var(--pp-ink-faint);
  }
`;

const Break = styled.div`
  position: relative;
  margin-top: 4px;
  border-top: 1px solid rgba(226, 232, 240, 0.9);
  padding-top: 1px;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0 16px;
`;

const Row = styled.div`
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 3px 0;
  font-size: 11px;
  .k {
    color: var(--pp-ink-muted);
    font-size: 10.5px;
    min-width: 0;
  }
  .v {
    margin-left: auto;
    font-family: var(--pp-font-heading);
    font-variant-numeric: tabular-nums;
    text-align: right;
    color: var(--pp-ink);
    white-space: nowrap;
  }
  .v.dim {
    color: var(--pp-ink-faint);
  }
  .v.bad {
    color: var(--pp-danger);
  }
`;

const fmt = (n: number) => new Intl.NumberFormat().format(n);

export interface PotBlockProps {
  table: Table;
  /** 本轮涨池时由父级置真，播放一次筹码入池的弹动 */
  chipBump?: boolean;
}

export const PotBlock: React.FC<PotBlockProps> = ({ table, chipBump = false }) => {
  const { getLocalizedString: t } = useContext(contentContext)!;
  const seatBet = table.callAmount ?? 0;
  const rows: Array<{ k: string; v: string; cls?: string }> = [];
  rows.push({ k: t('game_pot_main'), v: fmt(table.mainPot ?? 0) });
  table.sidePots.forEach((sp, i) => {
    const eligible = sp.players?.length;
    rows.push({
      k: eligible
        ? `${t('game_pot_side')} ${i + 1} (${eligible} ${t('game_pot_side-eligible')})`
        : `${t('game_pot_side')} ${i + 1}`,
      v: fmt(sp.amount),
    });
  });
  if (seatBet > 0 && !table.handOver) {
    rows.push({ k: t('game_pot_to-call'), v: fmt(seatBet) });
  }
  // 台费拆两行：费率跟在标签后（"Rake 5%"），上限单独一行。
  // 合成一行时 142px 的拆解列会把标签折成三行（1280×720 实机走查）。
  rows.push({
    k: `${t('game_pot_rake-lbl')}${table.rakeBps ? ` ${table.rakeBps / 100}%` : ''}`,
    v:
      table.rakeCollected > 0
        ? fmt(table.rakeCollected)
        : table.rakeBps
          ? t('game_pot_rake-at-showdown')
          : '0',
    cls: table.rakeCollected > 0 ? 'bad' : 'dim',
  });
  if (table.rakeBps && table.rakeCap) {
    rows.push({
      k: t('game_pot_rake-cap-lbl'),
      v: fmt(table.rakeCap),
      cls: 'dim',
    });
  }
  // 桌台累计台费（跨手不清零的那个口径，见 `types/game.ts::rakeCollectedTotal`）。
  // 抽过钱才占一行：0 值出现在牌桌上是噪音。
  if (table.rakeCollectedTotal && table.rakeCollectedTotal > 0) {
    rows.push({
      k: t('game_pot_rake-table-total-lbl'),
      v: fmt(table.rakeCollectedTotal),
      cls: 'dim',
    });
  }

  return (
    <Wrap $bump={chipBump} role="group" aria-label={t('game_pot_total')}>
      <HeadRow>
        <div>
          <Label>
            {t('game_pot_total')}
            {!table.handOver && seatBet > 0 ? ` · ${t('game_pot_incl-round')}` : ''}
          </Label>
          <Amount>
            {fmt(table.pot ?? 0)} <span className="u">{t('game_shell_chips-unit')}</span>
          </Amount>
        </div>
        <div style={{ marginLeft: 'auto' }}>
          <ChipStack amount={table.pot ?? 0} label={t('game_pot_total')} animate={chipBump} />
        </div>
      </HeadRow>
      <Break>
        {rows.map((r) => (
          <Row key={r.k}>
            <span className="k">{r.k}</span>
            <span className={`v ${r.cls ?? ''}`}>{r.v}</span>
          </Row>
        ))}
      </Break>
    </Wrap>
  );
};

export default PotBlock;
