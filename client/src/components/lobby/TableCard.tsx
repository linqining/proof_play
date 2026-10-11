/**
 * 大厅桌卡（玻璃实验室 / 方案 C）
 * ---------------------------------------------------------------
 * design/proofplay-site 只有 Landing + Fairness，没有牌桌列表；这张卡是
 * 按 design/proofplay-table/src/flows/flow-4-lobby/flow4-lobby.tsx 的卡片
 * 信息结构补齐的实现，观感对齐 proofplay-site（aurora 底 + glass 卡 + Sora
 * 标题 + 冰蓝主色），数字全部来自真实服务端：
 *   桌名/盲注/买入/席位 ← socket RECEIVE_LOBBY_INFO · TABLES_UPDATED 摘要
 *                        （缺字段时由 GET /api/tables/:id 补，再缺显示「—」）
 *   座位点数           ← helpers/seatLayout.tableSeatCount(table.maxPlayers)
 *   证明状态灯         ← GET /api/tables/:id/history + .../hands/:seq/proof
 *
 * 语义纪律：加入按钮用冰蓝主色（不用验证绿）；绿只出现在「已验证」状态灯；
 * 大厅不显示真钱金额，因此这里不出现资金金。
 */
import styled, { css, keyframes } from 'styled-components';
import { BadgeCheck, ChevronRight, CircleDashed } from 'lucide-react';
import { useContext } from 'react';
import contentContext from '../../context/content/contentContext';
import { deriveTable, type TableStatus } from '../../helpers/lobbyDerived';
import type { LobbyTableSummary } from '../../types/game';
import type { TableProofStat } from '../../hooks/useTableProofs';

/* ── 入场微动效（stagger 由卡片 style 的 animationDelay 给） ── */
const cardRise = keyframes`
  from { opacity: 0; transform: translateY(10px); }
  to   { opacity: 1; transform: translateY(0); }
`;

const Card = styled.li<{ $dim: boolean }>`
  position: relative;
  display: flex;
  flex-direction: column;
  gap: var(--pp-space-md);
  margin: 0;
  list-style: none;
  padding: var(--pp-space-md);
  border-radius: var(--pp-radius-lg);
  background: var(--pp-glass);
  backdrop-filter: blur(16px) saturate(1.15);
  -webkit-backdrop-filter: blur(16px) saturate(1.15);
  border: 1px solid var(--pp-glass-border);
  box-shadow: var(--pp-shadow-glass);
  color: var(--pp-ink);
  opacity: ${({ $dim }) => ($dim ? 0.66 : 1)};
  transition:
    box-shadow var(--pp-dur-base) var(--pp-ease),
    transform var(--pp-dur-base) var(--pp-ease),
    border-color var(--pp-dur-base) var(--pp-ease);
  animation: ${cardRise} var(--pp-dur-slow) var(--pp-ease) both;

  &:hover {
    transform: translateY(-2px);
    border-color: rgba(59, 130, 246, 0.35);
    box-shadow: var(--pp-shadow-glass-strong);
  }

  @media (prefers-reduced-motion: reduce) {
    animation: none;
    &:hover {
      transform: none;
    }
  }
`;

/** 台缘小条：真实座位点坐在冰蓝绒面上（呼应牌桌台面，非装饰渐变）。 */
const FeltRail = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--pp-space-sm);
  flex-wrap: wrap;
  min-width: 0;
  padding: 10px 14px;
  border-radius: var(--pp-radius-md);
  border: 1px solid rgba(255, 255, 255, 0.7);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.8),
    inset 0 -3px 8px rgba(15, 23, 42, 0.06);

  @media (prefers-reduced-motion: reduce) {
    animation: none !important;
  }
`;

const SeatsRow = styled.div`
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  min-width: 0;
`;

const SeatDot = styled.span<{ $taken: boolean }>`
  width: 9px;
  height: 9px;
  border-radius: var(--pp-radius-full);
  display: inline-block;
  background: ${({ $taken }) => ($taken ? 'var(--pp-primary)' : 'transparent')};
  border: 1px solid ${({ $taken }) =>
    $taken ? 'var(--pp-primary-700)' : 'var(--pp-neutral-300)'};
  box-shadow: ${({ $taken }) => ($taken ? 'inset 0 1px 0 rgba(255,255,255,.5)' : 'none')};
`;

const SeatCount = styled.span`
  font-family: var(--pp-font-heading);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.04em;
  color: var(--pp-ink-soft);
  white-space: nowrap;
`;

const Badge = styled.span<{ $tone: 'neutral' | 'play' | 'outline' }>`
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-family: var(--pp-font-body);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  white-space: nowrap;
  padding: 3px 9px;
  border-radius: var(--pp-radius-full);
  ${({ $tone }) => {
    if ($tone === 'play')
      return css`
        color: var(--pp-primary-700);
        background: rgba(59, 130, 246, 0.1);
        border: 1px solid rgba(59, 130, 246, 0.3);
      `;
    if ($tone === 'outline')
      return css`
        color: var(--pp-ink-muted);
        background: transparent;
        border: 1px dashed var(--pp-border-strong);
      `;
    return css`
      color: var(--pp-ink-muted);
      background: rgba(241, 245, 249, 0.75);
      border: 1px solid var(--pp-border);
    `;
  }}
`;

const Head = styled.div`
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--pp-space-sm);
`;

const Title = styled.h3`
  margin: 0;
  font-family: var(--pp-font-heading);
  font-size: 0.98rem;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--pp-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const Sub = styled.span`
  font-family: var(--pp-font-body);
  font-size: 10px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--pp-ink-faint);
  white-space: nowrap;
`;

const StatGrid = styled.dl`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px var(--pp-space-md);
  margin: 0;
`;

const StatCell = styled.div`
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;

  dt {
    font-family: var(--pp-font-body);
    font-size: 9.5px;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--pp-ink-faint);
  }

  dd {
    margin: 0;
    font-family: var(--pp-font-heading);
    font-variant-numeric: tabular-nums;
    font-size: 0.9rem;
    font-weight: 600;
    color: var(--pp-ink);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
`;

const ProofRow = styled.div<{ $tone: 'verified' | 'muted' }>`
  display: flex;
  align-items: center;
  gap: 6px;
  font-family: var(--pp-font-body);
  font-size: 11px;
  line-height: 1.35;
  color: ${({ $tone }) =>
    $tone === 'verified' ? 'var(--pp-verification-strong)' : 'var(--pp-ink-muted)'};

  svg {
    flex: none;
  }
`;

const ProofBar = styled.span`
  display: block;
  width: 108px;
  height: 8px;
  border-radius: var(--pp-radius-full);
  background: linear-gradient(
    90deg,
    rgba(148, 163, 184, 0.18),
    rgba(148, 163, 184, 0.32),
    rgba(148, 163, 184, 0.18)
  );
  background-size: 200% 100%;
  animation: proofSkeleton 1.4s ease-in-out infinite;

  @keyframes proofSkeleton {
    from {
      background-position: 200% 0;
    }
    to {
      background-position: -200% 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    animation: none;
  }
`;

const JoinButton = styled.button`
  appearance: none;
  margin-top: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  cursor: pointer;
  font-family: var(--pp-font-heading);
  font-size: 0.86rem;
  font-weight: 600;
  padding: 10px 16px;
  border-radius: var(--pp-radius-md);
  border: 1px solid var(--pp-primary-700);
  background: var(--pp-primary);
  color: #ffffff;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
  transition:
    background-color var(--pp-dur-fast) var(--pp-ease),
    transform var(--pp-dur-fast) var(--pp-ease),
    box-shadow var(--pp-dur-fast) var(--pp-ease);

  &:hover:not(:disabled) {
    background: var(--pp-primary-700);
    transform: translateY(-1px);
    box-shadow: 0 4px 12px rgba(29, 78, 216, 0.22);
  }

  &:focus-visible {
    outline: 2px solid var(--pp-primary-700);
    outline-offset: 2px;
  }

  &:disabled {
    cursor: not-allowed;
    background: var(--pp-neutral-100);
    border-color: var(--pp-border);
    color: var(--pp-ink-muted);
    box-shadow: none;
  }

  @media (prefers-reduced-motion: reduce) {
    &:hover:not(:disabled) {
      transform: none;
    }
  }
`;

const fmt = (n: number) => new Intl.NumberFormat().format(n);

const statusTone: Record<TableStatus, 'neutral' | 'play' | 'outline'> = {
  waiting: 'outline',
  running: 'play',
  'almost-full': 'play',
  full: 'neutral',
  closed: 'neutral',
};

export interface TableCardProps {
  table: LobbyTableSummary;
  /** REST 快照补来的买入区间（摘要没带时有值） */
  detail?: { min: number | null; max: number | null };
  proof?: TableProofStat;
  /** 入场 stagger 序号 */
  index: number;
  onJoin: (tableId: number) => void;
}

export default function TableCard({ table, detail, proof, index, onJoin }: TableCardProps) {
  const { getLocalizedString: t } = useContext(contentContext)!;
  const d = deriveTable(table, detail);
  const closed = d.status === 'closed';
  const full = d.status === 'full';
  const dim = closed || full;

  const statusLabel: Record<TableStatus, string> = {
    closed: t('lobby_tables-closed'),
    full: t('lobby_tables-full'),
    'almost-full': t('lobby_tables-status-almost-full'),
    running: t('lobby_tables-status-running'),
    waiting: t('lobby_tables-status-waiting'),
  };

  const buyIn =
    d.buyInMin == null && d.buyInMax == null
      ? '—'
      : d.buyInMin != null && d.buyInMax != null
        ? `${fmt(d.buyInMin)} – ${fmt(d.buyInMax)}`
        : fmt((d.buyInMin ?? d.buyInMax) as number);

  const blinds =
    table.smallBlind != null && table.bigBlind != null
      ? `${fmt(table.smallBlind)} / ${fmt(table.bigBlind)}`
      : '—';

  const proofState = proof?.state ?? 'loading';
  const seatsTakenText = t('lobby_tables-seats-taken')
    .replace('{n}', fmt(d.taken))
    .replace('{m}', fmt(d.seats));

  return (
    <Card $dim={dim} style={{ animationDelay: `${Math.min(index, 12) * 60}ms` }}>
      <FeltRail className="pp-table-felt">
        <SeatsRow role="img" aria-label={seatsTakenText}>
          {Array.from({ length: d.seats }).map((_, i) => (
            <SeatDot key={i} $taken={i < d.taken} />
          ))}
        </SeatsRow>
        <SeatCount>
          {fmt(d.taken)} / {fmt(d.seats)}
        </SeatCount>
      </FeltRail>

      <Head>
        <Title>
          {table.name ?? `${t('main_page-join_table')} #${table.id}`}
        </Title>
        <Badge $tone={statusTone[d.status]}>
          {d.status === 'almost-full'
            ? `${d.taken}/${d.seats} · ${statusLabel[d.status]}`
            : statusLabel[d.status]}
        </Badge>
      </Head>

      <Sub>
        {t('lobby_tables-table-id').replace('{id}', String(table.id))} ·{' '}
        {t('lobby_tables-max-seats').replace('{n}', fmt(d.seats))}
      </Sub>

      <StatGrid>
        <StatCell>
          <dt>{t('lobby_tables-blinds')}</dt>
          <dd>{blinds}</dd>
        </StatCell>
        <StatCell>
          <dt>
            {t('lobby_tables-buyin')}
            {buyIn !== '—' ? ` · ${t('lobby_tables-chips-unit')}` : ''}
          </dt>
          <dd>{buyIn}</dd>
        </StatCell>
        <StatCell>
          <dt>{t('lobby_tables-seats')}</dt>
          <dd>
            {fmt(d.taken)} / {fmt(d.seats)}
          </dd>
        </StatCell>
        <StatCell>
          <dt>{t('lobby_tables-hands')}</dt>
          <dd>
            {proof && proofState !== 'loading' && proof.handsRecorded > 0
              ? fmt(proof.handsRecorded)
              : '—'}
          </dd>
        </StatCell>
      </StatGrid>

      <ProofRow
        $tone={proofState === 'verified' ? 'verified' : 'muted'}
        aria-live="polite"
      >
        {proofState === 'loading' ? (
          <ProofBar aria-hidden="true" />
        ) : proofState === 'verified' ? (
          <>
            <BadgeCheck size={14} />
            <span>
              {t('lobby_proof-verified')
                .replace('{n}', fmt(proof?.verifiedLayers ?? 0))
                .replace('{m}', fmt(proof?.totalLayers ?? 0))}
            </span>
          </>
        ) : proofState === 'pending' ? (
          <>
            <CircleDashed size={14} />
            <span>{t('lobby_proof-pending')}</span>
          </>
        ) : proofState === 'none' ? (
          <>
            <CircleDashed size={14} />
            <span>{t('lobby_proof-none')}</span>
          </>
        ) : (
          <>
            <CircleDashed size={14} />
            <span>{t('lobby_proof-unavailable')}</span>
          </>
        )}
      </ProofRow>

      <JoinButton
        type="button"
        disabled={dim}
        onClick={() => onJoin(table.id)}
      >
        {dim ? statusLabel[d.status] : t('lobby_tables-take-seat')}
        {!dim && <ChevronRight size={15} />}
      </JoinButton>
    </Card>
  );
}
