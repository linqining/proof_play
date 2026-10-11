import React from 'react';
import styled from 'styled-components';
import { Shield, ChevronDown, ChevronUp, CheckCircle2, XCircle, Clock } from 'lucide-react';
import CryptoEventStream from '../crypto/CryptoEventStream';
import NarrationOverlay from '../crypto/NarrationOverlay';
import { useContentContext } from '../../context/content/contentContext';
import { fontMono } from '../../styles/theme';
import type { CryptoEvent, Table, SettlementReceipt } from '../../types/game';

interface CryptoPanelProps {
  cryptoEvents: CryptoEvent[];
  currentTable: Table | null;
  showCryptoPanel: boolean;
  onToggle: () => void;
  /** D4 结算终局回执（handId → 最新；T4「已上链结算」印章实时数据源） */
  settlementReceipts?: Record<number, SettlementReceipt>;
}

// ZK 密码学事件浮动面板（可收起，位于右上，不遮挡牌桌核心区域）。
// 方案 C 里的角色 = 设计稿 ProofMiniRail（证明侧条）：玻璃面 + 细亮边，
// 数据全部来自真实 cryptoEvents 流（含已验证计数徽标）。
const PanelContainer = styled.div`
  position: fixed;
  top: 10.4rem;
  right: 0.8rem;
  z-index: 900;
  max-width: 320px;
  width: calc(100vw - 2rem);
  pointer-events: auto;
`;

const ToggleButton = styled.button<{ $expanded: boolean }>`
  display: flex;
  align-items: center;
  gap: 0.4rem;
  width: 100%;
  justify-content: space-between;
  background: var(--pp-glass-strong);
  backdrop-filter: blur(18px) saturate(1.15);
  -webkit-backdrop-filter: blur(18px) saturate(1.15);
  color: var(--pp-ink);
  border: 1px solid var(--pp-glass-border);
  border-radius: ${({ $expanded }) => ($expanded ? '10px 10px 0 0' : 'var(--pp-radius-full)')};
  padding: 0.45rem 0.75rem;
  font-size: 0.68rem;
  font-weight: 600;
  letter-spacing: 0.09em;
  text-transform: uppercase;
  cursor: pointer;
  box-shadow: var(--pp-shadow-glass);
  font-family: var(--pp-font-heading);
  transition: background-color var(--pp-dur-fast) var(--pp-ease);

  &:hover {
    background: #fff;
  }
  &:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.35);
  }
`;

const ToggleLabel = styled.span`
  display: flex;
  align-items: center;
  gap: 0.35rem;
`;

/* 已验证计数：绿色在此处是「已验证」语义（非装饰），符合令牌纪律 */
const EventCountBadge = styled.span`
  font-family: ${fontMono};
  font-variant-numeric: tabular-nums;
  background: var(--pp-verification-wash);
  border: 1px solid rgba(24, 166, 106, 0.4);
  color: var(--pp-verification-strong);
  border-radius: var(--pp-radius-full);
  padding: 0 0.4rem;
  font-size: 0.62rem;
`;

const PanelContent = styled.div`
  background: var(--pp-glass-strong);
  backdrop-filter: blur(22px) saturate(1.2);
  -webkit-backdrop-filter: blur(22px) saturate(1.2);
  border: 1px solid var(--pp-glass-border);
  border-top: none;
  border-radius: 0 0 var(--pp-radius-md) var(--pp-radius-md);
  padding: 0.5rem;
  box-shadow: var(--pp-shadow-glass);
  /* 舞台设计像素（900 高）：40vh 的视口等量改为固定值，保持等比缩放一致 */
  max-height: 360px;
  overflow-y: auto;
  overscroll-behavior: contain;
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
`;

const SettlementStamp = styled.div<{ $status: 'settled' | 'refused' | 'failed' }>`
  display: flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.4rem 0.55rem;
  border-radius: var(--pp-radius-md);
  font-size: 0.7rem;
  font-family: ${fontMono};
  font-variant-numeric: tabular-nums;
  border: 1px solid
    ${({ $status }) =>
      $status === 'settled' ? 'rgba(24, 166, 106, 0.45)' : 'rgba(220, 38, 38, 0.4)'};
  background: ${({ $status }) =>
    $status === 'settled' ? 'var(--pp-verification-wash)' : 'rgba(220, 38, 38, 0.06)'};
  color: ${({ $status }) =>
    $status === 'settled' ? 'var(--pp-verification-strong)' : 'var(--pp-danger)'};
  flex-wrap: wrap;
`;

const StampMeta = styled.span`
  color: ${({ theme }) => theme.colors.softerText};
  font-size: 0.66rem;
`;

export const CryptoPanel: React.FC<CryptoPanelProps> = ({
  cryptoEvents,
  currentTable,
  showCryptoPanel,
  onToggle,
  settlementReceipts,
}) => {
  const { getLocalizedString } = useContentContext();
  // 洗牌层总数 N = 在座非 sitting_out 人数（洗牌发生在开局，此时无人弃牌）
  const shuffleParticipants = currentTable
    ? Object.values(currentTable.seats).filter((s) => s?.player && !s.sittingOut)
        .length || undefined
    : undefined;

  // D4/T4：当前手的最新结算回执（ClientTable.handId 对齐；无回执 = 待上链）
  const currentSettlement =
    settlementReceipts && currentTable?.handId
      ? settlementReceipts[currentTable.handId]
      : Object.values(settlementReceipts ?? {}).slice(-1)[0];

  return (
    <PanelContainer>
      {/* 折叠/展开切换按钮 */}
      <ToggleButton
        $expanded={showCryptoPanel}
        onClick={onToggle}
      >
        <ToggleLabel>
          <Shield size={13} strokeWidth={1.8} />
          {getLocalizedString('play_zk-crypto-events')}
          {cryptoEvents.length > 0 && (
            <EventCountBadge>{cryptoEvents.length}</EventCountBadge>
          )}
        </ToggleLabel>
        {showCryptoPanel ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
      </ToggleButton>

      {/* 展开后的面板内容 */}
      {showCryptoPanel && (
        <PanelContent>
          {/* 当前阶段叙事（一行简短文案） */}
          {currentTable && (
            <NarrationOverlay
              phase={currentTable.roundState}
              cryptoEventCount={cryptoEvents.length}
            />
          )}
          {/* D4/T4：结算印章（settled/refused/failed 三态；无回执 = 待上链不渲染） */}
          {currentSettlement && (
            <SettlementStamp $status={currentSettlement.status}>
              {currentSettlement.status === 'settled' ? (
                <CheckCircle2 size={13} style={{ flexShrink: 0 }} />
              ) : (
                <XCircle size={13} style={{ flexShrink: 0 }} />
              )}
              <strong>
                {getLocalizedString(
                  currentSettlement.status === 'settled'
                    ? 'settlement_settled-stamp'
                    : currentSettlement.status === 'refused'
                      ? 'settlement_refused-stamp'
                      : 'settlement_failed-stamp',
                )}
              </strong>
              <StampMeta>
                hand #{currentSettlement.handSeq ?? currentSettlement.handId} ·{' '}
                {currentSettlement.exit}
              </StampMeta>
              {currentSettlement.blockNumber != null && (
                <StampMeta>
                  <Clock size={10} style={{ verticalAlign: -1, marginRight: 2 }} />
                  #{currentSettlement.blockNumber.toLocaleString()}
                </StampMeta>
              )}
              {currentSettlement.gasFee && <StampMeta>{currentSettlement.gasFee}</StampMeta>}
              {currentSettlement.reason && (
                <StampMeta style={{ flexBasis: '100%' }}>{currentSettlement.reason}</StampMeta>
              )}
            </SettlementStamp>
          )}
          {/* 紧凑版密码学事件流 */}
          <CryptoEventStream
            events={cryptoEvents}
            compact
            compactMaxItems={6}
            shuffleParticipants={shuffleParticipants}
          />
        </PanelContent>
      )}
    </PanelContainer>
  );
};

export default CryptoPanel;
