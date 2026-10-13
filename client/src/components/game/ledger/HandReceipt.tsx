import React, { useContext, useEffect, useState } from 'react';
import styled from 'styled-components';
import contentContext from '../../../context/content/contentContext';
import { api, type HandHistoryRecord, type HandProofResponse } from '../../../api/secretPokerClient';
import { StreetRailLite } from './StreetRailLite';
import {
  actionLabel,
  showdownRankLabel,
  streetLabel,
  settlementStatusLabel,
} from '../../../helpers/actionLabels';
import { fontMono } from '../../../styles/theme';
import { ShieldCheck, CheckCircle2, AlertTriangle } from 'lucide-react';

/**
 * 本手凭证（design/table T6 · 玻璃语言）：一张浮层玻璃卡，三段同页——
 * ① 牌局流水（街段轨 + 逐动作）② 彩池结算（每家净结果 + 台费）③ 公平性证明
 * （洗牌层 + 结算回执 + 链上元数据，数据源 D1 证明通道）。
 * 容器统一 --pp-glass-strong + 冷墨遮罩；分隔线为实底细线，无票据齿孔与印章斜置。
 */

const Overlay = styled.div`
  position: fixed;
  inset: 0;
  z-index: 500;
  /* 深色牌桌上的白单据：这一处用 --pp-scrim-strong（淡纱不足以把它从台面推出来），
     其余浮层（弹窗/抽屉）一律 --pp-scrim，见 Global.ts 的 scrim 注释。 */
  background: var(--pp-scrim-strong);
  backdrop-filter: blur(2px);
  -webkit-backdrop-filter: blur(2px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 2vh 1rem;
`;

const Doc = styled.div`
  position: relative;
  width: min(1080px, 94vw);
  max-height: 86vh;
  overflow: auto;
  background: var(--pp-glass-strong);
  backdrop-filter: blur(18px) saturate(1.15);
  -webkit-backdrop-filter: blur(18px) saturate(1.15);
  border: 1px solid var(--pp-glass-border);
  border-radius: var(--pp-radius-xl);
  box-shadow: var(--pp-shadow-glass-strong);
  color: var(--pp-ink);
`;

const Head = styled.div`
  display: flex;
  align-items: baseline;
  gap: 14px;
  padding: 12px 56px 12px 18px;
  background: rgba(255, 255, 255, 0.72);
  border-bottom: 1px solid var(--pp-border);
  flex-wrap: wrap;
`;

const Title = styled.div`
  font-family: var(--pp-font-heading);
  font-size: 16px;
  font-weight: 700;
  display: flex;
  align-items: baseline;
  gap: 9px;
  flex-wrap: wrap;
  .hand {
    font-family: var(--pp-font-body);
    font-size: 11px;
    font-weight: 500;
    color: var(--pp-ink-muted);
    letter-spacing: 0.06em;
  }
`;

const HeadRight = styled.div`
  margin-left: auto;
  display: flex;
  gap: 7px;
  align-items: center;
  flex-wrap: wrap;
`;

const NetChip = styled.span`
  font-family: var(--pp-font-heading);
  font-variant-numeric: tabular-nums;
  font-size: 10.5px;
  color: var(--pp-ink-soft);
  border: 1px solid var(--pp-border);
  border-radius: var(--pp-radius-full);
  padding: 3px 10px;
  background: rgba(255, 255, 255, 0.8);
  white-space: nowrap;
  b {
    color: var(--pp-ink);
    font-weight: 600;
  }
`;

/* 结算状态标（原语出「印章」斜置样式）：安静胶囊，绿只用于「已验证/已结算」语义 */
const Seal = styled.span<{ $ok: boolean }>`
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-family: var(--pp-font-heading);
  font-size: 9.5px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  padding: 4px 11px;
  border: 1px solid
    ${({ $ok }) => ($ok ? 'rgba(24, 166, 106, 0.35)' : 'rgba(220, 38, 38, 0.3)')};
  border-radius: var(--pp-radius-full);
  font-weight: 600;
  color: ${({ $ok }) => ($ok ? 'var(--pp-verification-strong)' : 'var(--pp-danger)')};
  background: ${({ $ok }) =>
    $ok ? 'rgba(24, 166, 106, 0.08)' : 'rgba(220, 38, 38, 0.07)'};
`;

const Body = styled.div`
  display: grid;
  grid-template-columns: 1.1fr 1fr 1.15fr;
  @media (max-width: 1023px) {
    grid-template-columns: 1fr;
  }
`;

const Col = styled.section`
  padding: 14px 16px;
  border-left: 1px solid var(--pp-border);
  min-width: 0;
  &:first-child {
    border-left: none;
  }
  @media (max-width: 1023px) {
    border-left: none;
    border-top: 1px solid ${({ theme }) => theme.colors.borderSubtle};
    &:first-child {
      border-top: none;
    }
  }
`;

const SecT = styled.h3`
  font-family: ${({ theme }) => theme.fonts.fontFamilySansSerif};
  font-size: 9.5px;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: ${({ theme }) => theme.colors.softerText};
  font-weight: 500;
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 9px;
  &::after {
    content: '';
    flex: 1;
    height: 1px;
    background: ${({ theme }) => theme.colors.borderSubtle};
  }
`;

const LR = styled.div`
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 6px 0;
  border-bottom: 1px solid ${({ theme }) => theme.colors.borderSubtle};
  font-size: 12px;
  &:last-child {
    border-bottom: none;
  }
  .k {
    color: ${({ theme }) => theme.colors.mutedText};
    flex: none;
    max-width: 52%;
    font-size: 11px;
  }
  .v {
    margin-left: auto;
    font-family: ${({ theme }) => theme.fonts.fontFamilySansSerif};
    font-variant-numeric: tabular-nums;
    text-align: right;
    color: ${({ theme }) => theme.colors.fontColorDark};
    font-size: 11.5px;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .v.pos {
    color: ${({ theme }) => theme.colors.success};
  }
  .v.bad {
    color: ${({ theme }) => theme.colors.danger};
  }
  .v.dim {
    color: ${({ theme }) => theme.colors.softerText};
  }
`;

const ActionList = styled.div`
  border: 1px solid var(--pp-border);
  border-radius: var(--pp-radius-md);
  background: rgba(255, 255, 255, 0.8);
  padding: 2px 10px;
  max-height: 240px;
  overflow: auto;
`;

const ActionRow = styled.div`
  display: grid;
  grid-template-columns: 44px 1fr auto;
  gap: 10px;
  align-items: center;
  padding: 7px 0;
  border-bottom: 1px solid ${({ theme }) => theme.colors.borderSubtle};
  &:last-child {
    border-bottom: none;
  }
  .tk {
    width: 22px;
    height: 22px;
    border: 1px solid var(--pp-border);
    border-radius: var(--pp-radius-sm);
    display: flex;
    align-items: center;
    justify-content: center;
    font-family: var(--pp-font-heading);
    font-size: 10px;
    font-weight: 700;
    color: var(--pp-ink-muted);
    background: var(--pp-neutral-100);
  }
  .n {
    font-size: 12px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .s {
    font-size: 10px;
    color: ${({ theme }) => theme.colors.softerText};
    font-family: ${({ theme }) => theme.fonts.fontFamilySansSerif};
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .r {
    font-family: ${({ theme }) => theme.fonts.fontFamilySansSerif};
    font-variant-numeric: tabular-nums;
    font-size: 12px;
    font-weight: 600;
    text-align: right;
  }
`;

const LayerRow = styled.div`
  display: grid;
  grid-template-columns: 22px 1fr auto;
  gap: 9px;
  align-items: center;
  padding: 7px 0;
  border-bottom: 1px solid ${({ theme }) => theme.colors.borderSubtle};
  &:last-child {
    border-bottom: none;
  }
  .ic {
    width: 22px;
    height: 22px;
    border: 1px solid rgba(24, 166, 106, 0.35);
    border-radius: var(--pp-radius-sm);
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--pp-verification);
    background: var(--pp-verification-wash);
  }
  .ic.bad {
    color: var(--pp-danger);
    border-color: rgba(220, 38, 38, 0.3);
    background: var(--pp-danger-wash);
  }
  b {
    display: block;
    font-family: ${({ theme }) => theme.fonts.fontFamilySansSerif};
    font-size: 10.5px;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    font-weight: 600;
  }
  span {
    display: block;
    font-family: ${({ theme }) => theme.fonts.fontFamilySansSerif};
    font-size: 9.5px;
    color: ${({ theme }) => theme.colors.softerText};
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .t {
    font-family: ${({ theme }) => theme.fonts.fontFamilySansSerif};
    font-size: 9.5px;
    color: ${({ theme }) => theme.colors.softerText};
    text-align: right;
    flex: none;
  }
`;

const SettleCard = styled.div`
  border: 1px solid var(--pp-border);
  border-radius: var(--pp-radius-md);
  background: rgba(255, 255, 255, 0.8);
  padding: 10px 12px;
  margin-bottom: 10px;
`;

/* 链上回执原文：摘要串走等宽字体，浅灰洗底而不是纸底 */
const Raw = styled.div`
  font-family: var(--pp-font-mono);
  font-size: 9.5px;
  color: var(--pp-ink-muted);
  background: var(--pp-neutral-100);
  border: 1px solid var(--pp-border);
  border-radius: var(--pp-radius-md);
  padding: 8px 10px;
  word-break: break-all;
  line-height: 1.65;
`;

const fmt = (n: number) => new Intl.NumberFormat().format(n);

interface HandReceiptProps {
  tableId: number;
  handSeq: number;
  visible: boolean;
  onClose: () => void;
}

export const HandReceipt: React.FC<HandReceiptProps> = ({ tableId, handSeq, visible, onClose }) => {
  const { getLocalizedString: t } = useContext(contentContext)!;
  const [record, setRecord] = useState<HandHistoryRecord | null>(null);
  const [proof, setProof] = useState<HandProofResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setRecord(null);
    setProof(null);
    setError(null);
    Promise.all([
      api.getHandRecord(tableId, handSeq),
      api.getHandProof(tableId, handSeq).catch(() => null),
    ])
      .then(([r, p]) => {
        setRecord(r);
        setProof(p);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [visible, tableId, handSeq]);

  if (!visible) return null;

  const actions = record?.actions ?? [];
  const layers = proof?.layers ?? [];
  const settlement = proof?.settlement ?? null;
  const chain = proof?.chain ?? null;
  const startedAt = record?.handStartedAt ?? 0;
  const duration =
    startedAt > 0 ? Math.max(0, Math.round((record!.handOverAt - startedAt) / 1000)) : null;
  const seats = record?.seats ?? {};
  const nets = record?.nets ?? [];
  const ranks = record?.showdownHandRanks ?? [];

  return (
    <Overlay role="dialog" aria-label={t('game_rc_title')} onClick={onClose}>
      <Doc onClick={(e) => e.stopPropagation()}>
        <button
          onClick={onClose}
          aria-label={t('game_rc_close-aria')}
          style={{
            position: 'absolute',
            top: 10,
            right: 12,
            width: 28,
            height: 28,
            border: '1px solid var(--pp-border)',
            borderRadius: 'var(--pp-radius-full)',
            background: 'rgba(255, 255, 255, 0.85)',
            color: 'var(--pp-ink-soft)',
            fontSize: 14,
            cursor: 'pointer',
            zIndex: 2,
          }}
        >
          ✕
        </button>
        <Head>
          <Title>
            {t('game_rc_table-lbl')} {tableId} · {t('game_rc_hand-lbl')}{' '}
            {handSeq}
            <span className="hand">
              {record
                ? new Date(record.handOverAt).toLocaleString() +
                  ` · ${Object.keys(seats).length} ${t('game_rc_players-lbl')}` +
                  (record.wentToShowdown ? ` · ${t('game_rc_showdown')}` : '')
                : ''}
            </span>
          </Title>
          <HeadRight>
            <NetChip>
              {t('game_rc_number')} <b>R-{handSeq}-{tableId}</b>
            </NetChip>
            {duration != null && (
              <NetChip>
                {t('game_rc_duration')} <b>{duration}s</b>
              </NetChip>
            )}
            <NetChip>
              {t('game_rc_gross-pot')} <b>{fmt(record?.grossPot ?? 0)}</b>
            </NetChip>
            <Seal $ok={settlement?.status === 'settled'}>
              {settlement?.status === 'settled' ? (
                <>
                  <ShieldCheck size={11} strokeWidth={2} />{' '}
                  {settlement.simulated
                    ? t('game_rc_settled-sim')
                    : t('game_rc_settled-onchain')}
                </>
              ) : (
                <>
                  <AlertTriangle size={11} strokeWidth={2} />{' '}
                  {settlementStatusLabel(settlement?.status, t)}
                </>
              )}
            </Seal>
          </HeadRight>
        </Head>

        {error && (
          <div style={{ padding: '12px 18px', color: 'var(--pp-danger)', fontSize: 12 }}>{error}</div>
        )}

        <Body>
          <Col>
            <SecT>{t('game_rc_action-log')}</SecT>
            {record && (
              <StreetRailLite
                boardCount={record.board.length}
                showdown={record.wentToShowdown}
              />
            )}
            <div style={{ height: 8 }} />
            <ActionList>
              {actions.map((a, i) => {
                const seatKey = String(a.seat);
                const name = a.player || seats[seatKey]?.player?.username || `#${a.seat}`;
                return (
                  <ActionRow key={i}>
                    <div className="tk">{i + 1}</div>
                    <div>
                      <div className="n">{name}</div>
                      <div className="s">
                        {streetLabel(a.street, t)}
                        {a.auto ? ` · ${t('game_rc_auto')}` : ''}
                      </div>
                    </div>
                    <div className="r">
                      {actionLabel(a.action, t)}
                      {a.amount > 0 ? ` ${fmt(a.amount)}` : ''}
                    </div>
                  </ActionRow>
                );
              })}
              {actions.length === 0 && (
                <ActionRow>
                  <div className="tk">—</div>
                  <div className="s">{t('game_rc_no-actions')}</div>
                  <div />
                </ActionRow>
              )}
            </ActionList>
          </Col>

          <Col>
            <SecT>{t('game_rc_settlement')}</SecT>
            <LR>
              <span className="k">{t('game_rc_gross-pot')}</span>
              <span className="v">{fmt(record?.grossPot ?? 0)}</span>
            </LR>
            {(record?.sidePots ?? []).map((sp, i) => (
              <LR key={i}>
                <span className="k">
                  {t('game_pot_side')} {i + 1}
                  {sp.players?.length
                    ? ` (${sp.players.length} ${t('game_pot_side-eligible')})`
                    : ''}
                </span>
                <span className="v">{fmt(sp.amount)}</span>
              </LR>
            ))}
            <LR>
              <span className="k">{t('game_pot_rake-lbl')}</span>
              <span className={(record?.rakeCollected ?? 0) > 0 ? 'v bad' : 'v dim'}>
                {fmt(record?.rakeCollected ?? 0)}
              </span>
            </LR>
            <div style={{ height: 10 }} />
            <SecT>{t('game_rc_net')}</SecT>
            {nets.map(([seat, net]) => {
              const seatKey = String(seat);
              const name = seats[seatKey]?.player?.username || seats[seatKey]?.player?.id || `#${seat}`;
              const rank = ranks.find((h) => h.seat === seat)?.rank;
              return (
                <LR key={seat}>
                  <span className="k">
                    {name}
                    {rank ? ` · ${showdownRankLabel(rank, t)}` : ''}
                  </span>
                  <span className={net >= 0 ? 'v pos' : 'v bad'}>
                    {net >= 0 ? '+' : ''}
                    {fmt(net)}
                  </span>
                </LR>
              );
            })}
            {settlement && (
              <>
                <div style={{ height: 10 }} />
                <SecT>{t('game_rc_binding')}</SecT>
                <Raw>
                  hand_binding {settlement.handBinding}
                  <br />
                  batch_root {settlement.batchRoot ?? '—'} · op #{settlement.settleOpIndex ?? '—'} ·{' '}
                  {settlement.proven ? t('game_rc_proven') : t('game_rc_unproven')}
                </Raw>
              </>
            )}
          </Col>

          <Col>
            <SecT>{t('game_rc_proof')}</SecT>
            <LayerList layers={layers} />
            <div style={{ height: 10 }} />
            <SecT>{t('game_rc_onchain')}</SecT>
            <SettleCard>
              <LR>
                <span className="k">{t('game_rc_status')}</span>
                <span className={settlement?.status === 'settled' ? 'v pos' : 'v bad'}>
                  {settlement?.status === 'settled'
                    ? settlement.simulated
                      ? t('game_rc_settled-sim')
                      : t('game_rc_settled')
                    : settlementStatusLabel(settlement?.status, t)}
                </span>
              </LR>
              {/* 模拟腿必须显式说明：dev 模式只出 calldata，不上链，
                  txDigests 是 SIMSETT1 前缀的合成标识，不是链上交易。 */}
              {settlement?.simulated && (
                <LR>
                  <span className="k">{t('game_rc_method')}</span>
                  <span className="v dim">{t('game_rc_method-sim')}</span>
                </LR>
              )}
              {settlement?.txDigests && settlement.txDigests.length > 0 && (
                <LR>
                  <span className="k">Digest</span>
                  <span className="v dim" style={{ fontFamily: fontMono }}>
                    {settlement.txDigests.length} {t('game_rc_digests-lbl')} ·{' '}
                    {settlement.txDigests[0].slice(0, 12)}…
                  </span>
                </LR>
              )}
              <LR>
                <span className="k">{t('game_rc_exit')}</span>
                <span className="v">{settlement?.exit ?? chain?.exit ?? '—'}</span>
              </LR>
              <LR>
                <span className="k">{t('game_rc_verifier')}</span>
                <span className="v">{settlement?.verifier ?? chain?.verifier ?? '—'}</span>
              </LR>
              {settlement?.contract && (
                <LR>
                  <span className="k">{t('game_rc_contract')}</span>
                  <span className="v" style={{ fontFamily: fontMono }}>
                    {settlement.contract.slice(0, 10)}…{settlement.contract.slice(-6)}
                  </span>
                </LR>
              )}
              {settlement?.blockNumber != null && (
                <LR>
                  <span className="k">{t('game_rc_block')}</span>
                  <span className="v">#{fmt(settlement.blockNumber)}</span>
                </LR>
              )}
              {settlement?.gasFee && (
                <LR>
                  <span className="k">Gas</span>
                  <span className="v dim">{settlement.gasFee}</span>
                </LR>
              )}
              {chain?.gateway && (
                <LR>
                  <span className="k">Explorer</span>
                  <span className="v dim">{t('game_rc_gateway-config')}</span>
                </LR>
              )}
            </SettleCard>
            {layers[0]?.globalChallenge && (
              <>
                <SecT>{t('game_rc_commitment')}</SecT>
                <Raw>
                  global_challenge {layers[0].globalChallenge}
                  <br />
                  aggregate_pk {proof?.aggregatePk?.slice(0, 34) ?? '—'}… · deck {proof?.deckSize ?? 52}
                </Raw>
              </>
            )}
          </Col>
        </Body>
      </Doc>
    </Overlay>
  );
};

const LayerList: React.FC<{ layers: HandProofResponse['layers'] }> = ({ layers }) => {
  const { getLocalizedString: t } = useContext(contentContext)!;
  if (layers.length === 0) {
    return (
      <LayerRow>
        <div className="ic bad">
          <AlertTriangle size={12} strokeWidth={2} />
        </div>
        <div>
          <b>{t('game_rc_no-proof-title')}</b>
          <span>{t('game_rc_no-proof-note')}</span>
        </div>
        <div className="t">—</div>
      </LayerRow>
    );
  }
  return (
    <>
      {layers.map((l, i) => (
        <LayerRow key={i}>
          <div className={`ic ${l.verified ? '' : 'bad'}`}>
            {l.verified ? <CheckCircle2 size={12} strokeWidth={2} /> : <AlertTriangle size={12} strokeWidth={2} />}
          </div>
          <div>
            <b>
              {l.proofVersion === 2 ? 'shuffle·v2' : 'shuffle·v1'} ·{' '}
              {t('game_rc_layer-lbl')} {l.round}
            </b>
            <span>
              {l.playerName || l.playerPk.slice(0, 10)} · challenge {l.globalChallenge?.slice(0, 12) ?? '—'}…
            </span>
          </div>
          <div className="t">
            {l.verified ? `✓ ${t('game_rc_verified')}` : `✗ ${t('game_rc_failed')}`}
          </div>
        </LayerRow>
      ))}
    </>
  );
};

export default HandReceipt;
