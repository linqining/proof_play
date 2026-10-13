import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import styled from 'styled-components';
import { ArrowLeft, CircleCheck, ScrollText, ShieldCheck } from 'lucide-react';
import { useContentContext } from '../context/content/contentContext';
import { api } from '../api/secretPokerClient';
import { logger } from '../helpers/logger';
import type { TableSnapshotSummary } from '../types/game';

/**
 * 规则与公平性页（/game-rules）· 方案 C「玻璃实验室」
 * ------------------------------------------------------------------
 * 存在理由：大厅的「Rules」卡片与 404 页的出口按钮都指向 `/game-rules`
 * （`main_page-open_rules` / `lobby_desc-open_rules` 两条文案早就在 locale 里），
 * 但路由表里一直没有这条路由 —— 点进去落到 `*` → 404 页，而 404 页自己的一个
 * 出口又是这条死链，等于把"随便打错一个 URL"的用户关在闭环里。
 *
 * 数据纪律（与大厅同源）：**牌桌参数一律读实时接口**，不写死。
 *   盲注/座位上限/买入区间/台费费率与上限 ← GET /api/tables/:id（服务端
 *   `rake_params()` 与桌台配置才是权威）；取不到就显示「—」，绝不编一个数，
 *   也绝不把某次开发环境的配置当产品事实印在页面上。
 * 玩法与公平性条目是产品语义（发牌顺序、"no flop no drop"、逐手证明与链上结算），
 * 全部走 locale（en/zh/de），不在组件里留英文字面量。
 */

const Page = styled.div`
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  align-items: center;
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
  max-width: 900px;
  display: flex;
  flex-direction: column;
  gap: 1.1rem;
`;

const Masthead = styled.header`
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
  padding: 0.9rem 1rem;
  border-radius: var(--pp-radius-lg);
  background: var(--pp-glass);
  backdrop-filter: blur(16px) saturate(1.15);
  -webkit-backdrop-filter: blur(16px) saturate(1.15);
  border: 1px solid var(--pp-glass-border);
  box-shadow: var(--pp-shadow-glass);
`;

const Title = styled.h1`
  margin: 0;
  font-family: var(--pp-font-heading);
  font-size: 1.15rem;
  letter-spacing: 0.01em;
  color: var(--pp-ink);
`;

const Sub = styled.p`
  margin: 0.35rem 0 0;
  font-size: 0.82rem;
  line-height: 1.5;
  color: var(--pp-ink-soft);
  max-width: 52ch;
`;

const Back = styled(Link)`
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.4rem 0.75rem;
  border-radius: var(--pp-radius-full);
  border: 1px solid var(--pp-glass-border);
  background: transparent;
  color: var(--pp-ink-soft);
  font-size: 0.78rem;
  text-decoration: none;
  white-space: nowrap;

  &:hover {
    color: var(--pp-primary-700);
    border-color: var(--pp-primary-300);
  }
`;

const Card = styled.section`
  padding: 0.9rem 1rem 1rem;
  border-radius: var(--pp-radius-lg);
  background: var(--pp-glass-strong, rgba(255, 255, 255, 0.88));
  border: 1px solid var(--pp-glass-border);
  box-shadow: var(--pp-shadow-glass);
`;

const CardTitle = styled.h2`
  display: flex;
  align-items: center;
  gap: 0.4rem;
  margin: 0 0 0.7rem;
  font-family: var(--pp-font-heading);
  font-size: 0.72rem;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--pp-ink-faint);
`;

const Params = styled.dl`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 0.55rem 0.9rem;
  margin: 0;
`;

const Param = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0.15rem;

  dt {
    font-size: 0.68rem;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--pp-ink-faint);
  }

  dd {
    margin: 0;
    font-family: var(--pp-font-heading);
    font-variant-numeric: tabular-nums;
    font-size: 0.98rem;
    color: var(--pp-ink);
  }
`;

const Note = styled.p`
  margin: 0.7rem 0 0;
  font-size: 0.72rem;
  line-height: 1.5;
  color: var(--pp-ink-faint);
`;

const Flow = styled.ol`
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  counter-reset: step;
`;

const Step = styled.li`
  display: grid;
  grid-template-columns: 1.4rem 1fr;
  gap: 0.6rem;
  align-items: baseline;
  font-size: 0.86rem;
  line-height: 1.55;

  &::before {
    counter-increment: step;
    content: counter(step);
    font-family: var(--pp-font-heading);
    font-variant-numeric: tabular-nums;
    font-size: 0.74rem;
    color: var(--pp-primary-700);
  }
`;

const Bullets = styled.ul`
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
`;

const Bullet = styled.li`
  display: grid;
  grid-template-columns: 1rem 1fr;
  gap: 0.55rem;
  align-items: start;
  font-size: 0.86rem;
  line-height: 1.55;

  svg {
    margin-top: 0.15rem;
    color: var(--pp-primary-500);
  }
`;

const Links = styled.div`
  display: flex;
  gap: 0.5rem;
  flex-wrap: wrap;
`;

const Ghost = styled.button`
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.45rem 0.85rem;
  border-radius: var(--pp-radius-full);
  border: 1px solid var(--pp-glass-border);
  background: transparent;
  color: var(--pp-ink-soft);
  font-family: var(--pp-font-body);
  font-size: 0.8rem;
  cursor: pointer;

  &:hover {
    color: var(--pp-primary-700);
    border-color: var(--pp-primary-300);
  }
`;

/** 实时参数缺值一律占位「—」：宁缺不编（与大厅同一纪律）。 */
const dash = (v: number | undefined | null, suffix = ''): string =>
  typeof v === 'number' && Number.isFinite(v) ? `${v.toLocaleString('en-US')}${suffix}` : '—';

// locale key 清单（三语各一份，缺 key 由 ContentProvider 回落英文）
const FLOW_KEYS = [
  'rules_flow_blinds',
  'rules_flow_preflop',
  'rules_flow_flop',
  'rules_flow_turn',
  'rules_flow_river',
  'rules_flow_showdown',
];
const RAKE_KEYS = ['rules_rake_rate', 'rules_rake_cap', 'rules_rake_noflop', 'rules_rake_uncalled'];
const FAIR_KEYS = [
  'rules_fair_deck',
  'rules_fair_shuffle',
  'rules_fair_settle',
  'rules_fair_receipt',
  'rules_fair_exit',
];

export default function GameRules() {
  const { getLocalizedString: t } = useContentContext();
  const navigate = useNavigate();
  const [params, setParams] = useState<TableSnapshotSummary | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let alive = true;
    // 桌 1 = 服务端启动即建的默认桌；取不到就整块走占位，不重试轰炸接口。
    api
      .getTableSnapshot(1)
      .then((snap) => {
        if (alive) setParams(snap ?? null);
      })
      .catch((e: unknown) => {
        if (!alive) return;
        setUnavailable(true);
        // 可自愈的读失败：warn 不是 error（页面仍能完整讲清玩法与公平性）
        logger.warn('[game-rules] 实时牌桌参数读取失败，界面回落占位：', e);
      });
    return () => {
      alive = false;
    };
  }, []);

  const rakePct =
    typeof params?.rakeBps === 'number' && Number.isFinite(params.rakeBps)
      ? `${(params.rakeBps / 100).toLocaleString('en-US')}%`
      : '—';

  return (
    <Page>
      <Inner>
        <Masthead>
          <div>
            <Title className="pp-font-heading">{t('rules_heading')}</Title>
            <Sub>{t('rules_sub')}</Sub>
          </div>
          <Back to="/lobby">
            <ArrowLeft size={14} />
            {t('navbar_lobby_btn')}
          </Back>
        </Masthead>

        <Card>
          <CardTitle>
            <ScrollText size={14} />
            {t('rules_params_title')}
          </CardTitle>
          <Params>
            <Param>
              <dt>{t('rules_params_blinds')}</dt>
              <dd>
                {dash(params?.smallBlind)} / {dash(params?.bigBlind)}
              </dd>
            </Param>
            <Param>
              <dt>{t('rules_params_seats')}</dt>
              <dd>{dash(params?.maxPlayers)}</dd>
            </Param>
            <Param>
              <dt>{t('rules_params_buyin')}</dt>
              <dd>
                {dash(params?.minBuyIn)} – {dash(params?.maxBuyIn)}
              </dd>
            </Param>
            <Param>
              <dt>{t('rules_params_rake')}</dt>
              <dd>{rakePct}</dd>
            </Param>
            <Param>
              <dt>{t('rules_params_cap')}</dt>
              <dd>{dash(params?.rakeCap)}</dd>
            </Param>
          </Params>
          <Note>{unavailable ? t('rules_params_offline') : t('rules_params_note')}</Note>
        </Card>

        <Card>
          <CardTitle>{t('rules_flow_title')}</CardTitle>
          <Flow>
            {FLOW_KEYS.map((k) => (
              <Step key={k}>{t(k)}</Step>
            ))}
          </Flow>
        </Card>

        <Card>
          <CardTitle>{t('rules_rake_title')}</CardTitle>
          <Bullets>
            {RAKE_KEYS.map((k) => (
              <Bullet key={k}>
                <CircleCheck size={15} />
                <span>{t(k)}</span>
              </Bullet>
            ))}
          </Bullets>
        </Card>

        <Card>
          <CardTitle>
            <ShieldCheck size={14} />
            {t('rules_fair_title')}
          </CardTitle>
          <Bullets>
            {FAIR_KEYS.map((k) => (
              <Bullet key={k}>
                <CircleCheck size={15} />
                <span>{t(k)}</span>
              </Bullet>
            ))}
          </Bullets>
          <Links>
            <Ghost type="button" onClick={() => navigate('/play')}>
              {t('rules_play_cta')}
            </Ghost>
          </Links>
        </Card>
      </Inner>
    </Page>
  );
}
