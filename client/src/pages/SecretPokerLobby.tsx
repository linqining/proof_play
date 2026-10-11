import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import styled from 'styled-components';
import { ListChecks, Store } from 'lucide-react';
import { useGlobalContext } from '../context/global/globalContext';
import { useContentContext } from '../context/content/contentContext';
import { useModalContext } from '../context/modal/modalContext';
import authContext from '../context/auth/authContext';
import socketContext from '../context/websocket/socketContext';
import Text from '../components/typography/Text';
import { PlayerName } from '../components/game/PlayerName';
import UnclaimedFundsBanner from '../components/funds/UnclaimedFundsBanner';
import TableCard from '../components/lobby/TableCard';
import { LobbyEmpty, LobbySkeleton } from '../components/lobby/LobbyStates';
import { api } from '../api/secretPokerClient';
import {
  STAKE_LEVELS,
  lobbyTotals,
  matchesStakeLevel,
  type StakeLevel,
} from '../helpers/lobbyDerived';
import { useTableProofs } from '../hooks/useTableProofs';
import { logger } from '../helpers/logger';
import type { LobbyTableSummary } from '../types/game';

/**
 * 大厅（/lobby）· 方案 C「玻璃实验室」
 * ------------------------------------------------------------------
 * 视觉语言整块换到 design/proofplay-site 那一套（aurora 底 + glass 卡 +
 * Sora 标题 + 冰蓝主色），不再消费 theme.ts 里留给旧界面的纸质槽位；
 * 令牌全部走 styles/Global.ts 暴露的 --pp-* 与 .pp-* 工具类。
 *
 * 数据来源仍是真实链路，没有任何写死的桌数/席位/时长：
 *   桌列表   ← socket RECEIVE_LOBBY_INFO / TABLES_UPDATED → globalContext.tables
 *   买入区间 ← 摘要自带 minBuyIn/maxBuyIn；旧构建按桌补拉 GET /api/tables/:id
 *   证明状态 ← GET /api/tables/:id/history + .../hands/:seq/proof（hooks/useTableProofs）
 *   座位点数 ← helpers/seatLayout.tableSeatCount(table.maxPlayers)（不硬编码 5/9）
 * 缺字段一律显示占位「—」，绝不编一个数。
 */

/* ===== 数据收口 ===== */

const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

/**
 * socket 的 tables 是 unknown[]（服务端 TableSummary，camelCase）。
 * 逐字段收口，不按位置猜；缺字段的旧构建也不炸。
 */
function toLobbyTables(raw: unknown[] | null | undefined): LobbyTableSummary[] {
  return (raw ?? [])
    .filter((t): t is Record<string, unknown> => typeof t === 'object' && t !== null)
    .map((t) => ({
      id: num(t.id) ?? NaN,
      name: typeof t.name === 'string' && t.name ? t.name : undefined,
      maxPlayers: num(t.maxPlayers) ?? undefined,
      currentNumberPlayers: num(t.currentNumberPlayers) ?? undefined,
      smallBlind: num(t.smallBlind) ?? undefined,
      bigBlind: num(t.bigBlind) ?? undefined,
      minBuyIn: num(t.minBuyIn) ?? undefined,
      maxBuyIn: num(t.maxBuyIn) ?? undefined,
      limit: num(t.limit) ?? undefined,
      closed: typeof t.closed === 'boolean' ? t.closed : undefined,
    }))
    .filter((t) => Number.isFinite(t.id))
    .sort((a, b) => a.id - b.id);
}

/* ===== 版式（glass-lab） ===== */

const Page = styled.div`
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  align-items: center;
  /* 顶部避让吸顶导航栏（theme.other.navHeight） */
  padding: calc(${({ theme }) => theme.other.navHeight} + 1rem) 1.5rem 2.5rem;
  background: var(--pp-neutral-50);
  color: var(--pp-ink);
  font-family: var(--pp-font-body);

  @media screen and (max-width: 468px) {
    padding: calc(${({ theme }) => theme.other.navHeight} + 0.5rem) 1rem 2rem;
  }
`;

const Inner = styled.div`
  width: 100%;
  max-width: 1120px;
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
`;

const BannerSlot = styled.div`
  width: 100%;

  &:empty {
    margin: 0;
  }
`;

const Masthead = styled.section`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
  padding: 0.7rem 1rem;
  border-radius: var(--pp-radius-full);
  background: var(--pp-glass);
  backdrop-filter: blur(16px) saturate(1.15);
  -webkit-backdrop-filter: blur(16px) saturate(1.15);
  border: 1px solid var(--pp-glass-border);
  box-shadow: var(--pp-shadow-glass);
`;

const Greeting = styled.span`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.78rem;
  color: var(--pp-ink-muted);

  strong {
    font-family: var(--pp-font-heading);
    font-weight: 600;
    color: var(--pp-ink);
  }
`;

const Heading = styled.header`
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 1rem;
  flex-wrap: wrap;
`;

const TitleBlock = styled.div`
  display: flex;
  flex-direction: column;
  gap: 4px;
`;

const H1 = styled.h1`
  margin: 0;
  font-family: var(--pp-font-heading);
  font-size: 1.75rem;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--pp-ink);

  @media screen and (max-width: 468px) {
    font-size: 1.4rem;
  }
`;

const Lead = styled.p`
  margin: 0;
  font-size: 0.84rem;
  line-height: 1.55;
  color: var(--pp-ink-muted);
  max-width: 52ch;
`;

const Totals = styled.dl`
  display: flex;
  align-items: center;
  gap: 1.25rem;
  margin: 0;
  padding: 0.5rem 0.9rem;
  border-radius: var(--pp-radius-md);
  background: var(--pp-glass);
  border: 1px solid var(--pp-glass-border);

  div {
    display: flex;
    align-items: baseline;
    gap: 6px;
  }

  dt {
    font-size: 10px;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--pp-ink-faint);
  }

  dd {
    margin: 0;
    font-family: var(--pp-font-heading);
    font-variant-numeric: tabular-nums;
    font-size: 1rem;
    font-weight: 600;
    color: var(--pp-ink);
  }

  @media screen and (max-width: 468px) {
    width: 100%;
    justify-content: space-between;
  }
`;

const FilterBar = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px;
  border-radius: var(--pp-radius-full);
  background: var(--pp-glass);
  border: 1px solid var(--pp-glass-border);
  box-shadow: var(--pp-shadow-glass);
`;

const FilterLabel = styled.span`
  font-size: 10px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--pp-ink-faint);
  padding: 0 6px 0 8px;
`;

const FilterButton = styled.button<{ $active: boolean }>`
  appearance: none;
  cursor: pointer;
  font-family: var(--pp-font-heading);
  font-size: 0.76rem;
  font-weight: 600;
  padding: 5px 12px;
  border-radius: var(--pp-radius-full);
  border: 1px solid transparent;
  background: transparent;
  color: var(--pp-ink-muted);
  transition:
    background-color var(--pp-dur-fast) var(--pp-ease),
    color var(--pp-dur-fast) var(--pp-ease);

  &:hover {
    color: var(--pp-primary-700);
  }

  &:focus-visible {
    outline: 2px solid var(--pp-primary-700);
    outline-offset: 2px;
  }

  ${({ $active }) =>
    $active
      ? `
    background: rgba(59, 130, 246, 0.12);
    border-color: rgba(59, 130, 246, 0.32);
    color: var(--pp-primary-700);
  `
      : ''}
`;

const Grid = styled.ul`
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 1rem;
`;

const SectionTitle = styled.h2`
  margin: 0 0 0.6rem;
  font-family: var(--pp-font-heading);
  font-size: 0.78rem;
  font-weight: 600;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--pp-ink-faint);
`;

const SecondaryGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1rem;

  @media screen and (max-width: 468px) {
    grid-template-columns: minmax(0, 1fr);
  }
`;

const SecondaryCard = styled.button`
  appearance: none;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  text-align: left;
  font-family: inherit;
  cursor: pointer;
  gap: 4px;
  padding: 1rem 1.1rem;
  border-radius: var(--pp-radius-lg);
  background: var(--pp-glass);
  backdrop-filter: blur(16px) saturate(1.15);
  -webkit-backdrop-filter: blur(16px) saturate(1.15);
  border: 1px solid var(--pp-glass-border);
  box-shadow: var(--pp-shadow-glass);
  transition:
    transform var(--pp-dur-fast) var(--pp-ease),
    border-color var(--pp-dur-fast) var(--pp-ease),
    box-shadow var(--pp-dur-fast) var(--pp-ease);

  h3 {
    display: flex;
    align-items: center;
    gap: 7px;
    margin: 0;
    font-family: var(--pp-font-heading);
    font-size: 0.9rem;
    font-weight: 600;
    color: var(--pp-ink);

    svg {
      color: var(--pp-primary);
    }
  }

  &:hover {
    transform: translateY(-2px);
    border-color: rgba(59, 130, 246, 0.35);
    box-shadow: var(--pp-shadow-glass-strong);
  }

  &:focus-visible {
    outline: 2px solid var(--pp-primary-700);
    outline-offset: 2px;
  }

  @media (prefers-reduced-motion: reduce) {
    &:hover {
      transform: none;
    }
  }
`;

const SecondaryDesc = styled.p`
  margin: 0;
  font-size: 0.78rem;
  line-height: 1.5;
  color: var(--pp-ink-muted);
`;

const Meta = styled.footer`
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin-top: 0.5rem;
  font-size: 10px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--pp-ink-faint);

  @media screen and (min-width: 900px) {
    justify-content: flex-start;
  }
`;

const LiveDot = styled.span<{ $on: boolean }>`
  width: 7px;
  height: 7px;
  border-radius: var(--pp-radius-full);
  /* 连接态不是「已验证」，用主色而非验证绿（语义纪律） */
  background: ${({ $on }) => ($on ? 'var(--pp-primary)' : 'var(--pp-neutral-300)')};
`;

/* ===== Component ===== */

export default function Lobby() {
  const navigate = useNavigate();
  const { userName, tables } = useGlobalContext();
  const { getLocalizedString: t } = useContentContext();
  const { openModal, closeModal } = useModalContext();
  const { isLoggedIn, walletAddress } = useContext(authContext)!;
  const { isConnected } = useContext(socketContext)!;
  const hasWallet = !!walletAddress;

  const lobbyTables = useMemo(() => toLobbyTables(tables), [tables]);
  const [level, setLevel] = useState<StakeLevel>('all');
  const visible = useMemo(
    () => lobbyTables.filter((tb) => matchesStakeLevel(tb, level)),
    [lobbyTables, level],
  );
  const totals = useMemo(() => lobbyTotals(lobbyTables), [lobbyTables]);
  const proofStats = useTableProofs(useMemo(() => lobbyTables.map((tb) => tb.id), [lobbyTables]));

  /* 买入区间：新服务端在桌台摘要里就带 minBuyIn/maxBuyIn；旧构建只在下发的
     牌桌快照里有 → 按桌补拉一次 GET /api/tables/:id。拉不到就显示「—」。 */
  const [buyInDetail, setBuyInDetail] = useState<
    Record<number, { min: number | null; max: number | null }>
  >({});
  const requestedRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    const missing = lobbyTables.filter(
      (tb) =>
        (tb.minBuyIn == null || tb.maxBuyIn == null) &&
        buyInDetail[tb.id] === undefined &&
        !requestedRef.current.has(tb.id),
    );
    if (missing.length === 0) return;
    missing.forEach((tb) => requestedRef.current.add(tb.id));

    // 注意：不要在 cleanup 里丢弃结果。dev 的 StrictMode 会双挂载，若按
    // 「卸载即作废」处理，第一次挂载拉到的快照会被扔掉、第二次又被
    // requestedRef 挡住，买入区间就永远停在「—」。这里只在真正失败/成功时
    // 合并进 state（对已卸载组件的 setState 在 React 18 是无害的空操作）。
    void Promise.all(
      missing.map(async (tb) => {
        try {
          const snap = await api.getTableSnapshot(tb.id);
          return [tb.id, { min: num(snap?.minBuyIn), max: num(snap?.maxBuyIn) }] as const;
        } catch (err) {
          logger.warn('[Lobby] buy-in snapshot failed for table', tb.id, err);
          return [tb.id, { min: null, max: null }] as const;
        }
      }),
    ).then((pairs) => {
      setBuyInDetail((prev) => {
        const next = { ...prev };
        pairs.forEach(([id, val]) => {
          next[id] = val;
        });
        return next;
      });
    });
  }, [lobbyTables, buyInDetail]);

  const joinTable = (tableId: number) => {
    if (!isLoggedIn && !hasWallet) {
      openModal(
        () => <Text textAlign="center">{t('game_login-required_text')}</Text>,
        t('login_page-header_txt'),
        t('navbar-login_btn'),
        () => {
          closeModal();
          navigate('/', { state: { showLogin: true } });
        },
      );
      return;
    }
    navigate('/play', { state: { tableId } });
  };

  /**
   * 列表尚未到达 = 骨架屏（socket 还没连上，或连上了还没收到
   * RECEIVE_LOBBY_INFO）。连上且服务端确实一张桌都没有 = 空态。
   * 两者分开，才不会出现「断线时谎称没有桌」。
   */
  const waitingForList = !isConnected || tables === null;
  const levelLabel = t(`lobby_filter-${level}`);

  return (
    <Page className="pp-bg-aurora">
      <Inner>
        <BannerSlot>
          <UnclaimedFundsBanner />
        </BannerSlot>

        {/* 会话条：只留「你是谁」。品牌名/Logo 与钱包地址胶囊已由上方 Navbar 承担，
            这里再重复一遍 ProofPlay Poker 会让首屏出现两块同一身份。 */}
        <Masthead>
          <Greeting>
            {t('main_page-salutation')}{' '}
            <strong>
              <PlayerName name={userName ?? t('main_page-guest-name')} />
            </strong>
          </Greeting>
        </Masthead>

        <Heading>
          <TitleBlock>
            <H1 className="pp-font-heading">{t('lobby_tables-heading')}</H1>
            <Lead>{t('lobby_tables-subtitle')}</Lead>
          </TitleBlock>

          <Totals>
            <div>
              <dt>{t('lobby_totals-open')}</dt>
              <dd className="pp-num">{totals.open}</dd>
            </div>
            <div>
              <dt>{t('lobby_totals-seated')}</dt>
              <dd className="pp-num">{totals.seated}</dd>
            </div>
          </Totals>
        </Heading>

        <FilterBar role="group" aria-label={t('lobby_filter-label')}>
          <FilterLabel>{t('lobby_filter-label')}</FilterLabel>
          {STAKE_LEVELS.map((l) => (
            <FilterButton
              key={l}
              type="button"
              role="tab"
              aria-selected={l === level}
              $active={l === level}
              onClick={() => setLevel(l)}
            >
              {t(`lobby_filter-${l}`)}
            </FilterButton>
          ))}
        </FilterBar>

        {waitingForList ? (
          <Grid aria-busy="true" aria-label={t('lobby_tables-loading')}>
            <LobbySkeleton count={3} />
          </Grid>
        ) : lobbyTables.length === 0 ? (
          <LobbyEmpty
            title={t('lobby_tables-empty')}
            desc={t('lobby_empty-desc')}
            actionLabel={t('lobby_empty-back-home')}
            onAction={() => navigate('/')}
          />
        ) : visible.length === 0 ? (
          <LobbyEmpty
            title={t('lobby_empty-filtered-title').replace('{level}', levelLabel)}
            desc={t('lobby_empty-filtered-desc')}
            actionLabel={t('lobby_empty-filtered-clear')}
            onAction={() => setLevel('all')}
          />
        ) : (
          <Grid aria-live="polite">
            {visible.map((tb, i) => (
              <TableCard
                key={tb.id}
                table={tb}
                index={i}
                detail={buyInDetail[tb.id]}
                proof={proofStats[tb.id]}
                onJoin={joinTable}
              />
            ))}
          </Grid>
        )}

        <section>
          <SectionTitle className="pp-font-heading">{t('lobby_secondary-heading')}</SectionTitle>
          <SecondaryGrid>
            <SecondaryCard
              type="button"
              onClick={() => {
                openModal(
                  () => <Text textAlign="center">{t('main_page-modal_text')}</Text>,
                  t('main_page-modal_heading'),
                  t('main_page-modal_button_text'),
                );
              }}
            >
              <h3>
                <Store size={15} />
                {t('main_page-open_shop')}
              </h3>
              <SecondaryDesc>{t('lobby_desc-open_shop')}</SecondaryDesc>
            </SecondaryCard>

            <SecondaryCard type="button" onClick={() => navigate('/game-rules')}>
              <h3>
                <ListChecks size={15} />
                {t('main_page-open_rules')}
              </h3>
              <SecondaryDesc>{t('lobby_desc-open_rules')}</SecondaryDesc>
            </SecondaryCard>
          </SecondaryGrid>
        </section>

        <Meta>
          <LiveDot $on={isConnected} />
          {isConnected ? t('lobby_meta-live') : t('lobby_meta-offline')} ·{' '}
          {window.location.host}
        </Meta>
      </Inner>
    </Page>
  );
}
