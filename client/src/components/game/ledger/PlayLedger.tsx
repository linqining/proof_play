import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import styled, { keyframes } from 'styled-components';
import { BadgeCheck, Timer } from 'lucide-react';
import contentContext from '../../../context/content/contentContext';
import gameContext from '../../../context/game/gameContext';
import authContext from '../../../context/auth/authContext';
import globalContext from '../../../context/global/globalContext';
import { Table } from '../../../types/game';
import TicketHeader from './TicketHeader';
import StreetRail, { currentStreetIndex } from './StreetRail';
import PotBlock from './PotBlock';
import SeatEntry, { SeatTimer } from './SeatEntry';
import PaperCard from './PaperCard';
import PokerTable from '../PokerTable';
import ChipStack from '../ChipStack';
import { blindRoles, toCallAmount, potOdds } from '../../../helpers/tableDerived';
import {
  betRingPositions,
  seatRingPositions,
  tableSeatCount,
} from '../../../helpers/seatLayout';
import { evaluateBestHand, rankLabel } from '../../../helpers/handEval';
import { winAmountForSeat, winEventLine } from '../../../helpers/actionLabels';
import { fontMono } from '../../../styles/theme';

/**
 * 牌桌壳（stage 1 迁移：账簿 → 方案 C「玻璃实验室」）
 *
 * 结构与设计稿 flow1-game-loop 的 TableShell + TableOval 一一对应：
 *   抬头（TicketHeader）→ 街段进度（StreetRail）→ 台面（PokerTable：皮轨 +
 *   冰蓝绒面 + 庄位立绘）→ 台心（公共牌 + 彩池 + 证明印章）→ 座位环 +
 *   下注筹码堆 → 页脚（英雄卡 + 行动区，走文档流而非绝对定位）。
 *
 * 状态全部来自真实服务端快照（Table / gameContext）：
 *   seatIds 与环几何 ← table.maxPlayers（helpers/seatLayout，座数不写死）
 *   每座余量/本轮投入/弃牌/等待入局/离场 ← table.seats[n]
 *   轮到谁 ← seat.turn + table.bettingStartedAt/bettingTimeoutMs
 *   公共牌 ← communityCards（解密）兜底 table.board
 *   彩池/主池/边池/台费 ← table.pot/mainPot/sidePots/rake*
 *   证明状态 ← cryptoEvents（verified 计数 = 已验证条数）
 */

const Root = styled.div`
  display: flex;
  flex-direction: column;
  /* 牌桌舞台（TableStage 1600×900）内排版：填满舞台而非视口 */
  height: 100%;
  background: transparent;
  color: var(--pp-ink);
  text-align: left;
  font-family: var(--pp-font-body);
`;

const StreetBar = styled.div`
  flex: none;
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 8px 20px;
  flex-wrap: wrap;
`;

/** 状态胶囊（设计稿 .glass 小药丸） */
const Chip = styled.span<{ $tone?: 'urgent' | 'play' | 'default' }>`
  font-family: var(--pp-font-body);
  font-size: 10px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  padding: 3px 9px;
  border: 1px solid var(--pp-glass-border, rgba(255, 255, 255, 0.65));
  border-radius: var(--pp-radius-full);
  color: var(--pp-ink-muted);
  background: rgba(255, 255, 255, 0.72);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  white-space: nowrap;
  font-weight: 500;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.05);
  ${({ $tone }) => {
    if ($tone === 'urgent')
      return `color: var(--pp-urgent); border-color: rgba(180,83,9,.35); background: rgba(180,83,9,.07); font-weight: 600;`;
    if ($tone === 'play')
      return `color: var(--pp-primary-700); border-color: rgba(59,130,246,.3); background: rgba(59,130,246,.08);`;
    return '';
  }}
`;

const BarNote = styled.span`
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: flex-end;
`;

/* ============================================================================
 * 台面之上（PokerTable 画皮轨/绒面/庄位，这里只放内容层）
 * ========================================================================= */

const FeltBody = styled.div`
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
`;

/* 桌沿小字：公共区归属说明（浅色绒面上用 slate 描字） */
const FeltTag = styled.span`
  /* 曾绝对定位在 top:30% —— 与 BoardLabel 压字（1280×720 走查）。
     现在收进 CenterStack，作为公共牌行的下注脚，随堆栈排版。 */
  display: block;
  margin-top: 5px;
  text-align: center;
  font-family: var(--pp-font-heading);
  font-size: 8.5px;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: var(--pp-primary-700);
  opacity: 0.55;
  white-space: nowrap;
  z-index: 1;
`;

/* 台心钢印水印：品牌字标（非渐变光晕，仅一枚压印） */
const FeltMark = styled.div`
  position: absolute;
  left: 50%;
  top: 74%;
  transform: translate(-50%, -50%);
  text-align: center;
  color: rgba(30, 58, 138, 0.16);
  pointer-events: none;
  z-index: 0;
  white-space: nowrap;
  b {
    display: block;
    font-size: 24px;
    font-weight: 700;
    letter-spacing: 0.3em;
    text-indent: 0.3em;
    font-family: var(--pp-font-heading);
  }
  span {
    display: block;
    margin-top: 4px;
    font-size: 8.5px;
    letter-spacing: 0.26em;
    text-indent: 0.26em;
    text-transform: uppercase;
  }
`;

/* 盲注指示盘：台心下方空档（居中，落在彩池卡与底排座位之间的带上）。
   原来固定在 left:12%/top:76%，1280×720 实机走查时正好压在 SEAT 8 的卡面上。 */
const BlindDisks = styled.div`
  /* 曾是绝对定位在 top:70% 的浮层——1280×720 实机量到它正好压在证明印章上
     （盲注盘 y 412–446 vs 印章 y 412–434）。收进 CenterStack 用文档流排，
     台心元素从此不会互相叠字。 */
  display: flex;
  gap: 8px;
  justify-content: center;
`;

const BlindDisk = styled.span`
  width: 38px;
  height: 38px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.88);
  backdrop-filter: blur(16px) saturate(1.2);
  -webkit-backdrop-filter: blur(16px) saturate(1.2);
  border: 1px solid rgba(255, 255, 255, 0.75);
  box-shadow: 0 2px 6px rgba(15, 23, 42, 0.14);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  font-family: var(--pp-font-heading);
  i {
    font-style: normal;
    font-size: 7.5px;
  /* 窄屏可读下限：舞台按 1600×900 设计像素等比缩放（TableStage 无下限），
     768–1024 视口下这些微标签会画到 4–5px。只在窄视口把设计单位字号抬上来，
     ≥1100 完全不动 ⇒ 已验收的桌面观感零变化。实测判据见任务 #84。 */
  @media screen and (max-width: 1100px) {
    font-size: 10px;
  }
    letter-spacing: 0.14em;
    color: var(--pp-ink-faint);
    text-transform: uppercase;
  }
  b {
    font-variant-numeric: tabular-nums;
    font-size: 12.5px;
    font-weight: 700;
    color: var(--pp-ink);
    line-height: 1.15;
  }
`;

/* 座位锚点层：座数由 table.maxPlayers 决定（helpers/seatLayout） */
const SeatsLayer = styled.div`
  position: absolute;
  inset: 0;
  z-index: 3;
  pointer-events: none;
`;

const SeatAnchor = styled.div<{ $x: number; $y: number }>`
  position: absolute;
  left: ${({ $x }) => $x}%;
  top: ${({ $y }) => $y}%;
  transform: translate(-50%, -50%);
  pointer-events: auto;
`;

const BetAnchor = styled.div<{ $x: number; $y: number }>`
  position: absolute;
  left: ${({ $x }) => $x}%;
  top: ${({ $y }) => $y}%;
  transform: translate(-50%, -50%);
  z-index: 2;
  pointer-events: none;
`;

/* 筹码堆 + 读数：投入额以数字给出（不以颜色单独表意） */
const BetWrap = styled.div<{ $allin: boolean }>`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 9px 3px 6px;
  border-radius: var(--pp-radius-full);
  background: rgba(255, 255, 255, 0.78);
  backdrop-filter: blur(14px) saturate(1.15);
  -webkit-backdrop-filter: blur(14px) saturate(1.15);
  border: 1px solid rgba(255, 255, 255, 0.7);
  box-shadow: 0 4px 12px rgba(15, 23, 42, 0.12);
  b {
    font-family: var(--pp-font-heading);
    font-variant-numeric: tabular-nums;
    font-size: 11.5px;
    font-weight: 700;
    color: ${({ $allin }) => ($allin ? 'var(--pp-danger)' : 'var(--pp-ink)')};
    white-space: nowrap;
  }
`;

/* 全下标记：文字章（形状+文字，不仅靠颜色） */
const AllInTag = styled.span`
  font-family: var(--pp-font-heading);
  font-size: 8px;
  /* 窄屏可读下限：舞台按 1600×900 设计像素等比缩放（TableStage 无下限），
     768–1024 视口下这些微标签会画到 4–5px。只在窄视口把设计单位字号抬上来，
     ≥1100 完全不动 ⇒ 已验收的桌面观感零变化。实测判据见任务 #84。 */
  @media screen and (max-width: 1100px) {
    font-size: 11px;
  }
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--pp-danger);
  border: 1px solid rgba(220, 38, 38, 0.45);
  border-radius: var(--pp-radius-sm);
  padding: 1px 4px;
`;

/* 桌心：公共牌 + 彩池 + 证明印章 */
const CenterStack = styled.div`
  position: absolute;
  left: 50%;
  /* 46% + 10px 间距时，台心堆栈（公共牌→盲注盘→彩池卡→证明印章）在 1280×720
     会一直排到 y=455，与底排座位卡（y=453 起）贴边。上移并收紧间距留出 ~16px。 */
  top: 44%;
  transform: translate(-50%, -50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  z-index: 2;
`;

const BoardRow = styled.div`
  display: flex;
  gap: 8px;
  align-items: flex-start;
  justify-content: center;
`;

const BoardLabel = styled.div`
  font-family: var(--pp-font-heading);
  font-size: 8.5px;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--pp-primary-700);
  opacity: 0.7;
  display: flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  justify-content: center;
`;

/* 证明印章：验证绿只在这一刻点亮（本手证明 n/m 全绿 = 已验证） */
const sealStamp = keyframes`
  0%   { opacity: 0; transform: scale(1.18) rotate(-3deg); }
  60%  { opacity: 1; transform: scale(0.97) rotate(0deg); }
  100% { opacity: 1; transform: scale(1) rotate(0deg); }
`;

const ProofSeal = styled.div<{ $allVerified: boolean }>`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 12px;
  border-radius: var(--pp-radius-full);
  font-family: var(--pp-font-heading);
  font-size: 11px;
  font-weight: 600;
  animation: ${sealStamp} var(--pp-dur-slow) var(--pp-ease) both;
  @media (prefers-reduced-motion: reduce) {
    animation: none;
  }
  ${({ $allVerified }) =>
    $allVerified
      ? `color: var(--pp-verification-strong);
         background: var(--pp-verification-wash);
         border: 1px solid rgba(24, 166, 106, 0.45);`
      : `color: var(--pp-ink-muted);
         background: rgba(255, 255, 255, 0.72);
         border: 1px solid rgba(255, 255, 255, 0.65);`}
  box-shadow: 0 2px 8px rgba(15, 23, 42, 0.08);
  svg {
    flex: none;
  }
`;

/* 消息条：台缘左下空档（设计稿同位的右侧留给证明侧条） */
const MsgStrip = styled.div`
  position: absolute;
  left: 40px;
  bottom: 26px;
  display: flex;
  gap: 8px;
  flex-direction: column;
  align-items: flex-start;
  z-index: 4;
  max-width: 280px;
`;

const Msg = styled.div<{ $ok?: boolean; $muted?: boolean }>`
  background: ${({ $muted }) => ($muted ? 'rgba(255, 255, 255, 0.62)' : 'rgba(255, 255, 255, 0.88)')};
  backdrop-filter: blur(20px) saturate(1.2);
  -webkit-backdrop-filter: blur(20px) saturate(1.2);
  border: 1px solid rgba(255, 255, 255, 0.75);
  border-left: 3px solid
    ${({ $ok }) => ($ok ? 'var(--pp-primary)' : 'var(--pp-neutral-300)')};
  border-radius: var(--pp-radius-md);
  padding: 6px 12px;
  font-size: 11.5px;
  color: ${({ $muted }) => ($muted ? 'var(--pp-neutral-500)' : 'var(--pp-ink-soft)')};
  box-shadow: 0 6px 18px rgba(15, 23, 42, 0.1);
  white-space: normal;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
  b,
  .num {
    font-family: var(--pp-font-heading);
    font-variant-numeric: tabular-nums;
    font-weight: 700;
    color: var(--pp-ink);
  }
  button {
    font: inherit;
    border: none;
    background: none;
    cursor: pointer;
    text-decoration: underline;
    color: var(--pp-primary-700);
    padding: 0;
  }
`;

/* ============================================================================
 * 页脚（英雄卡 + 行动区）——文档流，不绝对定位（避免遮挡下沿座位）
 * ========================================================================= */

const Footer = styled.footer`
  flex: none;
  margin: 0 14px 10px;
  background: rgba(255, 255, 255, 0.72);
  backdrop-filter: blur(18px) saturate(1.15);
  -webkit-backdrop-filter: blur(18px) saturate(1.15);
  border: 1px solid rgba(255, 255, 255, 0.7);
  border-radius: var(--pp-radius-lg);
  box-shadow: var(--pp-shadow-glass-strong);
  padding: 12px 16px;
  display: flex;
  align-items: center;
  gap: 16px;
  position: relative;
  flex-wrap: wrap;
`;

const HeroCard = styled.div<{ $accent?: 'turn' | 'idle' }>`
  width: 300px;
  flex: none;
  border: 1px solid
    ${({ $accent }) =>
      $accent === 'turn' ? 'rgba(59, 130, 246, 0.55)' : 'rgba(226, 232, 240, 0.9)'};
  background: ${({ $accent }) =>
    $accent === 'turn' ? 'rgba(59, 130, 246, 0.07)' : 'rgba(255, 255, 255, 0.86)'};
  border-radius: var(--pp-radius-md);
  padding: 9px 11px;
  box-shadow: ${({ $accent }) =>
    $accent === 'turn'
      ? '0 0 0 3px rgba(59, 130, 246, 0.12), 0 4px 14px rgba(15, 23, 42, 0.08)'
      : '0 2px 8px rgba(15, 23, 42, 0.06)'};
`;

const HeroTop = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  b {
    font-size: 12.5px;
    font-weight: 600;
    font-family: var(--pp-font-heading);
    font-variant-numeric: tabular-nums;
    color: var(--pp-ink);
  }
`;

const HeroAv = styled.div`
  width: 28px;
  height: 28px;
  border-radius: var(--pp-radius-md);
  background: linear-gradient(160deg, var(--pp-primary), var(--pp-primary-700));
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 10px;
  font-weight: 700;
  flex: none;
  box-shadow: 0 2px 6px rgba(59, 130, 246, 0.3);
`;

const HeroHand = styled.div`
  display: flex;
  align-items: center;
  gap: 0;
  margin-top: 7px;
  .note {
    font-family: var(--pp-font-heading);
    font-variant-numeric: tabular-nums;
    font-size: 10px;
    color: var(--pp-primary-700);
    font-weight: 600;
    margin-left: 10px;
  }
`;

/* 本手结算章：牌桌只在下沿给出「已结算」文本，验证绿留给证明印章 */
const HeroSeal = styled.span`
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-family: var(--pp-font-heading);
  font-size: 9px;
  letter-spacing: 0.13em;
  text-transform: uppercase;
  padding: 3px 8px;
  border: 1px solid var(--pp-border-strong);
  border-radius: var(--pp-radius-full);
  font-weight: 600;
  color: var(--pp-ink-soft);
  background: rgba(241, 245, 249, 0.8);
`;

const FootNote = styled.div`
  flex: 1;
  min-width: 220px;
  border: 1px solid rgba(226, 232, 240, 0.9);
  border-left: 3px solid var(--pp-primary-300);
  border-radius: var(--pp-radius-md);
  background: rgba(248, 250, 252, 0.85);
  font-size: 11.5px;
  color: var(--pp-ink-soft);
  padding: 10px 12px;
  line-height: 1.55;
  b {
    font-family: var(--pp-font-heading);
    font-variant-numeric: tabular-nums;
    color: var(--pp-ink);
  }
`;

const fmt = (n: number) => new Intl.NumberFormat().format(n);

/**
 * 街段/回合状态注：文案一律走 locale（旧版在此硬编码中文，切到 en/de 后
 * 牌桌仍吐中文——实机走查发现的中英混排就在这里）。key 与 RoundState 枚举
 * 一一对应，未知状态直接回显原值（宁可露出技术串，也不要露出错语言串）。
 */
const STREET_KEYS: Record<string, string> = {
  waiting: 'game_street_waiting',
  shuffling: 'game_street_shuffling',
  shuffleComplete: 'game_street_shuffle-complete',
  preFlopReveal: 'game_street_preflop-reveal',
  preFlop: 'game_street_preflop',
  flopReveal: 'game_street_flop-reveal',
  flop: 'game_street_flop',
  turnReveal: 'game_street_turn-reveal',
  turn: 'game_street_turn',
  riverReveal: 'game_street_river-reveal',
  river: 'game_street_river',
  showdownReveal: 'game_street_showdown-reveal',
  showdown: 'game_street_showdown',
  handComplete: 'game_street_hand-complete',
};

const streetNote = (rs: string, t: (key: string) => string): string => {
  const key = STREET_KEYS[rs];
  return key ? t(key) : rs;
};

export interface PlayLedgerProps {
  table: Table;
  communityCards: { suit: string; rank: string }[];
  decryptedHandCards: string[];
  lastMessage: string | null;
  /**
   * 上一手结算摘要（空桌等待时由 Play 从 /history 拉取，T1）。等待态下
   * winEvents/winMessages 已被服务端清空，结算条本来会是空的——这里补
   * 「上一手 #N · 谁赢了多少 · 台费」，让玩家在下一手开始前有落点。
   */
  lastHandSummary?: string | null;
  onSitDown: (seatNumber: number) => void;
  canSit: boolean;
  /** 页脚右侧动作区（GameUI 或等待提示），由 Play 装配 */
  actionSlot?: React.ReactNode;
  /** 抬头右侧工具钮（离桌 / 牌局记录 / 凭证），由 Play 装配 */
  toolbar?: React.ReactNode;
  onOpenReceipt: () => void;
}

export const PlayLedger: React.FC<PlayLedgerProps> = ({
  table,
  communityCards,
  decryptedHandCards,
  lastMessage,
  lastHandSummary,
  onSitDown,
  canSit,
  actionSlot,
  toolbar,
  onOpenReceipt,
}) => {
  const { getLocalizedString } = useContext(contentContext)!;
  const { seatId, cryptoEvents } = useContext(gameContext)!;
  const { walletAddress } = useContext(authContext)!;
  const { chipsAmount } = useContext(globalContext)!;

  const roles = blindRoles(table);
  const heroSeat = seatId != null ? table.seats[seatId] : null;

  /* 结算条的唯一口径判定：本手有没有自己的赢池行。结构化 winEvents 与散文
   * winMessages 任一非空即「有」。这个布尔必须被结算条和「上一手摘要」共用
   * ——2026-10-12 实机抓到过两行同时挂在一条带上互相打架（绿色行显示
   * 「bot-3 赢 285 · 顺子」， muted 行同时显示「上一手 #111 · bot-2 赢 285」）。 */
  const hasWinLine =
    (table.winEvents?.length ?? 0) > 0 || (table.winMessages?.length ?? 0) > 0;

  /* 座位环：座数由服务端 maxPlayers 决定（不下发时兜底 9）。快照里若出现
   * 更大号位的座位（配置漂移），也并入环内——任何在座座位都必须点得到。
   * 钟位见 helpers/seatLayout：设计稿 9 座基准环（座 1 底中主视角 → 右侧 →
   * 顶部 → 左侧），其余座数按同一台心/半径等分。 */
  const seatCount = useMemo(() => {
    const declared = tableSeatCount(table.maxPlayers);
    const largestSeatId = Object.keys(table.seats || {}).reduce(
      (max, key) => Math.max(max, Number(key) || 0),
      0,
    );
    return Math.max(declared, largestSeatId);
  }, [table.maxPlayers, table.seats]);
  const seatPos = useMemo(() => seatRingPositions(seatCount), [seatCount]);
  /* 下注筹码位：座位→桌心连线 45% 处，随环自动重排 */
  const betPos = useMemo(() => betRingPositions(seatPos), [seatPos]);
  const seatIds = useMemo(
    () => Object.keys(seatPos).map(Number).sort((a, b) => a - b),
    [seatPos],
  );
  const heroHand = useMemo(
    () =>
      decryptedHandCards.map((cardStr) => ({
        suit: cardStr.slice(0, 1),
        rank: cardStr.slice(1),
      })),
    [decryptedHandCards],
  );

  // 自己手牌牌型标注（公共牌齐才可评）
  const heroEval = useMemo(() => {
    if (!heroSeat) return null;
    const cards = [...heroSeat.hand, ...communityCards];
    return evaluateBestHand(cards);
  }, [heroSeat, communityCards]);

  const boardCount = communityCards.length || table.board.length || 0;
  const activeCount = Object.values(table.seats).filter(
    (s) => s?.player && !s.folded && !s.sittingOut,
  ).length;

  const statusNote = table.handOver
    ? getLocalizedString('game_state-info_wait')
    : streetNote(table.roundState, getLocalizedString);

  const toCall = seatId != null ? toCallAmount(table, seatId) : 0;
  const odds = seatId != null ? potOdds(table, seatId) : null;
  const heroStack = heroSeat?.stack ?? 0;
  const heroInvested = heroSeat?.totalBet ?? 0;
  const heroTurn = !!heroSeat?.turn && !table.handOver;

  /* 证明状态（真实事件流）：已验证条数 / 总条数。绿只在这里点亮。 */
  const proofTotal = cryptoEvents?.length ?? 0;
  const proofVerified = (cryptoEvents ?? []).filter((e) => e.verified).length;
  const proofAllGreen = proofTotal > 0 && proofVerified === proofTotal;

  /* 彩池增长的瞬间给筹码堆一次入场动效（只在真的涨池时播放） */
  const prevPot = useRef(table.pot ?? 0);
  const [potBump, setPotBump] = useState(false);
  useEffect(() => {
    if ((table.pot ?? 0) > prevPot.current) {
      setPotBump(true);
      const t = setTimeout(() => setPotBump(false), 420);
      prevPot.current = table.pot ?? 0;
      return () => clearTimeout(t);
    }
    prevPot.current = table.pot ?? 0;
  }, [table.pot]);

  return (
    <Root>
      <TicketHeader table={table} statusNote={statusNote} toolbar={toolbar} />

      <StreetBar>
        <StreetRail table={table} />
        <BarNote>
          <Chip $tone={table.handOver ? 'default' : 'play'}>
            {getLocalizedString('game_shell_state-lbl')} ·{' '}
            {/* 同一个 streetNote：这里以前直接印 `table.roundState`，德语界面
                于是出现 "RUNDENSTATUS · WAITING" 这种原词回显（2026-10-10 实机
                DOM 里看到，与 #48 的 "Settlement settled" 同一族）。 */}
            {streetNote(table.roundState, getLocalizedString)}
          </Chip>
          {!table.handOver && (
            <Chip>
              {getLocalizedString('game_shell_seats-lbl')} {activeCount} /{' '}
              {seatCount}
            </Chip>
          )}
          {toCall > 0 && !table.handOver && (
            <Chip $tone="urgent">
              {getLocalizedString('game_ui_to-call-lbl')}{' '}
              <b style={{ fontFamily: fontMono }}>{fmt(toCall)}</b>
              {odds != null
                ? ` · ${getLocalizedString('game_ui_pot-odds-lbl')} ${odds} : 1`
                : ''}
            </Chip>
          )}
        </BarNote>
      </StreetBar>

      <FeltBody>
        {/* 台面：皮轨 + 冰蓝绒面 + 庄位立绘（craft 组件 PokerTable） */}
        <PokerTable />
        <FeltMark>
          <b>PROOFPLAY</b>
          <span>{getLocalizedString('game_shell_fairness-tag')}</span>
        </FeltMark>

        {/* 环桌座位（含本人座；空位渲染虚线待填卡）。座数 = maxPlayers 决定，
            座 6-9 与 1-5 同环同规则，不写死 5 席。 */}
        <SeatsLayer>
          {seatIds.map((n) => {
            const pos = seatPos[n];
            const betPoint = betPos[n];
            const seat = table.seats[n];
            // 胜者账目行回填：牌型来自 showdownHandRanks，金额优先取结构化
            // winEvents（服务端 record_win_display 与散文同源）；只有旧服务端
            // 不带结构化字段时才回落到对 winMessages 首条做正则解析
            // （"X wins 200 chips"，兼容更早的 "X wins $200"）。
            const rank = table.showdownHandRanks?.find((h) => h.seat === n)?.rank;
            const isWinnerSeat =
              table.handOver && table.seats[n]?.lastAction === 'WINNER';
            const winAmount = (() => {
              if (!isWinnerSeat) return null;
              const fromEvent = winAmountForSeat(table.winEvents, n);
              if (fromEvent != null) return fromEvent;
              const msg = table.winMessages?.[0] ?? '';
              const m = msg.match(/wins\s+\$?([\d,]+)/);
              return m ? Number(m[1].replace(/,/g, '')) : null;
            })();
            const betPill = (() => {
              if (table.handOver) return null;
              if (!seat?.player || seat.folded || seat.sittingOut) return null;
              if (!(seat.bet > 0)) return null;
              const allIn = seat.stack === 0;
              return (
                <BetAnchor key={`bet-${n}`} $x={betPoint.x} $y={betPoint.y}>
                  <BetWrap
                    $allin={allIn}
                    title={`${fmt(seat.bet)} ${getLocalizedString('game_shell_chips-unit')}`}
                  >
                    <ChipStack
                      amount={seat.bet}
                      label={getLocalizedString('game_shell_seat-bet-lbl')}
                      animate
                    />
                    <b>{fmt(seat.bet)}</b>
                    {allIn && (
                      <AllInTag>{getLocalizedString('game_ui_all-in')}</AllInTag>
                    )}
                  </BetWrap>
                </BetAnchor>
              );
            })();
            return (
              <React.Fragment key={n}>
                <SeatAnchor $x={pos.x} $y={pos.y}>
                  <SeatEntry
                    table={table}
                    seatNumber={n}
                    isDealer={table.button === n || table.dealerSeatId === n}
                    winnerInfo={isWinnerSeat && rank ? { rank, amount: winAmount } : null}
                    showdownRank={table.handOver ? (rank ?? null) : null}
                    blindLabel={roles[n] === 'sb' ? getLocalizedString('game_seat-sb-lbl') : roles[n] === 'bb' ? getLocalizedString('game_seat-bb-lbl') : null}
                    onSitDown={onSitDown}
                    canSit={canSit}
                  />
                </SeatAnchor>
                {betPill}
              </React.Fragment>
            );
          })}
        </SeatsLayer>

        <CenterStack>
          <div>
            <BoardLabel>
              {getLocalizedString('game_shell_board-lbl')} {boardCount} / 5 ·{' '}
              {boardCount === 0
                ? getLocalizedString('game_shell_board-sealed')
                : getLocalizedString('game_shell_board-dealt')}
            </BoardLabel>
            <div style={{ height: 6 }} />
            <BoardRow>
              {[0, 1, 2, 3, 4].map((i) =>
                i < boardCount ? (
                  <PaperCard
                    key={i}
                    card={communityCards[i] ?? table.board[i]}
                    dealDelay={i * 70}
                    flip
                  />
                ) : (
                  <PaperCard key={i} sealedIndex={i + 1} />
                ),
              )}
            </BoardRow>
            <FeltTag>{getLocalizedString('game_shell_common-tag')}</FeltTag>
          </div>
          {/* 盲注盘：公共牌与彩池卡之间的空档，随堆栈排版（不再绝对定位压字） */}
          <BlindDisks>
            <BlindDisk>
              <i>SB</i>
              <b>{fmt(table.smallBlind)}</b>
            </BlindDisk>
            <BlindDisk>
              <i>BB</i>
              <b>{fmt(table.bigBlind)}</b>
            </BlindDisk>
          </BlindDisks>
          <PotBlock table={table} chipBump={potBump} />
          {proofTotal > 0 && (
            <ProofSeal $allVerified={proofAllGreen} role="status" aria-live="polite">
              {proofAllGreen ? (
                <BadgeCheck size={13} strokeWidth={2} aria-hidden="true" />
              ) : (
                <Timer size={13} strokeWidth={2} aria-hidden="true" />
              )}
              {getLocalizedString('game_shell_proof-lbl')} {proofVerified}/
              {proofTotal}
              {!proofAllGreen &&
                ` · ${getLocalizedString('game_shell_proof-pending')}`}
            </ProofSeal>
          )}
        </CenterStack>

        <MsgStrip>
          {(() => {
            // 结算条：有结构化 winEvents 就按界面语言拼（牌型名同样走
            // game_handrank_*），否则退回服务端散文 —— 旧服务端宁可显示
            // 英文也不能空着。取"最后一条"沿用原语义（多池时显示末位赢家）。
            if (!hasWinLine) return null;
            const evs = table.winEvents;
            if (evs && evs.length > 0) {
              return <Msg $ok>{winEventLine(evs[evs.length - 1], getLocalizedString)}</Msg>;
            }
            return <Msg $ok>{table.winMessages![table.winMessages!.length - 1]}</Msg>;
          })()}
          {lastMessage && <Msg>{lastMessage}</Msg>}
          {/* 「上一手摘要」只在等待态、且本手没有任何赢池行时显示：一旦快照
           * 带回刚结算那手的信息，摘要就成了滞后一手的矛盾读数。 */}
          {lastHandSummary &&
            table.roundState === 'waiting' &&
            !hasWinLine && <Msg $muted>{lastHandSummary}</Msg>}
          {table.handOver && (
            <Msg>
              <button onClick={onOpenReceipt}>
                {getLocalizedString('game_shell_receipt-btn')}
              </button>
            </Msg>
          )}
        </MsgStrip>
      </FeltBody>

      <Footer>
        {heroSeat ? (
          <HeroCard $accent={heroTurn ? 'turn' : 'idle'}>
            <HeroTop>
              <HeroAv>{getLocalizedString('game_shell_hero-you')}</HeroAv>
              <b>{walletAddress ? `${walletAddress.slice(0, 6)}…${walletAddress.slice(-4)}` : '—'}</b>
              <span style={{ fontFamily: fontMono, fontWeight: 600 }}>{fmt(heroStack)}</span>
              {table.handOver && (
                <HeroSeal>{getLocalizedString('game_shell_settled-stamp')}</HeroSeal>
              )}
            </HeroTop>
            {/* 轮到自己行动：与对手座位同款 T-XX 倒计时（绑定服务端截止） */}
            {heroTurn && table.bettingStartedAt && table.bettingTimeoutMs ? (
              <SeatTimer
                deadline={table.bettingStartedAt + table.bettingTimeoutMs}
                totalMs={table.bettingTimeoutMs}
              />
            ) : null}
            <HeroHand>
              {heroHand.map((c, i) => (
                <span key={i} style={{ marginLeft: i > 0 ? -11 : 0 }}>
                  <PaperCard card={c} small dealDelay={i * 90} flip />
                </span>
              ))}
              {heroEval && (
                <span className="note">
                  {getLocalizedString(heroEval.i18nKey)}
                  {heroEval.category === 'flush' || heroEval.category === 'royal-flush'
                    ? ''
                    : ` ${rankLabel(heroEval.mainRank)}`}
                </span>
              )}
            </HeroHand>
          </HeroCard>
        ) : (
          <HeroCard>
            <HeroTop>
              <HeroAv>?</HeroAv>
              <span style={{ fontSize: 12, color: 'var(--pp-ink-muted)' }}>
                {canSit
                  ? `${getLocalizedString('game_sitdown-prompt')}`
                  : getLocalizedString('game_shell_spectator')}
              </span>
            </HeroTop>
            <div style={{ fontSize: 11, color: 'var(--pp-ink-muted)', marginTop: 6 }}>
              {walletAddress ? (
                <>
                  {getLocalizedString('game_shell_wallet-lbl')}{' '}
                  <span style={{ fontFamily: fontMono }}>
                    {walletAddress.slice(0, 6)}…{walletAddress.slice(-4)}
                  </span>
                  {` · ${getLocalizedString('game_shell_available-lbl')} ${fmt(
                    chipsAmount ?? 0
                  )} ${getLocalizedString('game_shell_chips-unit')}`}
                </>
              ) : (
                getLocalizedString('game_shell_connect-to-sit')
              )}
            </div>
          </HeroCard>
        )}

        {actionSlot ?? (
          <FootNote>
            {heroSeat ? (
              table.handOver ? (
                <>
                  {getLocalizedString('game_shell_settled-lede')}{' '}
                  <b>{fmt(heroInvested)}</b> ·{' '}
                  {getLocalizedString('game_shell_rake-word')}{' '}
                  <b>{fmt(table.rakeCollected)}</b>
                  {' ('}
                  {table.rakeBps
                    ? `${table.rakeBps / 100}% · ${getLocalizedString(
                        'game_shell_rake-cap'
                      )} ${fmt(table.rakeCap ?? 0)}`
                    : getLocalizedString('game_shell_rake-none')}
                  {').'}
                </>
              ) : (
                <>
                  {getLocalizedString('game_shell_waiting-lede')}{' '}
                  <b>{fmt(heroInvested)}</b>
                  {toCall > 0 && (
                    <>
                      {' · '}
                      {getLocalizedString('game_shell_now-to-call')}{' '}
                      <b>{fmt(toCall)}</b>
                    </>
                  )}
                  {' · '}
                  {getLocalizedString('game_shell_timeout-fold')}
                </>
              )
            ) : (
              <>
                {getLocalizedString('game_shell_sit-lede')}{' '}
                <b>
                  {fmt(table.minBuyIn)} – {fmt(table.maxBuyIn)}
                </b>{' '}
                {getLocalizedString('game_shell_sit-tail')}
              </>
            )}
          </FootNote>
        )}
      </Footer>
    </Root>
  );
};

export default PlayLedger;
