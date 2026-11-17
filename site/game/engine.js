'use strict';
/**
 * Texas Hold'em engine — no-limit, synchronous, zero dependencies.
 *
 * ⚠️ DEMO PROTOTYPE — 不是生产规则真源。
 * 生产后端是 `texas/`（Rust：socket.io 协议 + pokergame + VM 裁决 + 证明/结算），
 * 下注/边池/牌力语义以 Rust 侧为唯一真源；本模块只为营销站 /play 提供可玩的
 * 自包含演示桌（不上链、明牌）。两处实现需要人工保持语义一致，
 * 长期方向：/play 对接 texas dev 模式后删除本模块。
 *
 * 纯逻辑模块：不发牌定时、不做 AI、不发 HTTP —— 由 driver（游戏循环）与测试驱动。
 * 一副 52 张牌；支持 2-9 人；边池、最小加注、短 all-in 不重开行动（标准规则）。
 */

/* ------------------------------------------------------------------ */
/* cards                                                              */
/* ------------------------------------------------------------------ */

const SUIT_CH = ['♠', '♥', '♦', '♣'];
const RANK_CH = { 2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9', 10: '10', 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
const RANK_NAME = { 2: 'Deuce', 3: 'Three', 4: 'Four', 5: 'Five', 6: 'Six', 7: 'Seven', 8: 'Eight', 9: 'Nine', 10: 'Ten', 11: 'Jack', 12: 'Queen', 13: 'King', 14: 'Ace' };
const RANK_PLURAL = { 2: 'Deuces', 3: 'Threes', 4: 'Fours', 5: 'Fives', 6: 'Sixes', 7: 'Sevens', 8: 'Eights', 9: 'Nines', 10: 'Tens', 11: 'Jacks', 12: 'Queens', 13: 'Kings', 14: 'Aces' };

function cardText(c) { return RANK_CH[c.r] + SUIT_CH[c.s]; }

function makeDeck() {
  const deck = [];
  for (const s of [0, 1, 2, 3]) for (let r = 2; r <= 14; r++) deck.push({ r, s });
  return deck;
}

function shuffle(arr, rng = Math.random) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/* ------------------------------------------------------------------ */
/* hand evaluator — 5-card score, 7-card best-of-21                    */
/* score = cat * 15^5 + tiebreak ranks（base-15，跨类别单调可比）         */
/* ------------------------------------------------------------------ */

const C75 = (() => {
  const out = [];
  for (let a = 0; a < 3; a++) for (let b = a + 1; b < 4; b++) for (let c = b + 1; c < 5; c++)
    for (let d = c + 1; d < 6; d++) for (let e = d + 1; e < 7; e++) out.push([a, b, c, d, e]);
  return out;
})();

function evaluate5(cs) {
  const rs = cs.map((c) => c.r).sort((a, b) => b - a);
  const flush = cs[0].s === cs[1].s && cs[0].s === cs[2].s && cs[0].s === cs[3].s && cs[0].s === cs[4].s;

  let straightHigh = 0;
  const uniq = [...new Set(rs)];
  if (uniq.length === 5) {
    if (uniq[0] - uniq[4] === 4) straightHigh = uniq[0];
    else if (uniq[0] === 14 && uniq[1] === 5 && uniq[2] === 4 && uniq[3] === 3 && uniq[4] === 2) straightHigh = 5; // wheel
  }

  const cnt = new Map();
  for (const r of rs) cnt.set(r, (cnt.get(r) || 0) + 1);
  const groups = [...cnt.entries()]
    .map(([r, c]) => ({ r, c }))
    .sort((a, b) => b.c - a.c || b.r - a.r);

  let cat, tie;
  if (flush && straightHigh) { cat = 8; tie = [straightHigh]; }
  else if (groups[0].c === 4) { cat = 7; tie = [groups[0].r, groups[1].r]; }
  else if (groups[0].c === 3 && groups[1].c === 2) { cat = 6; tie = [groups[0].r, groups[1].r]; }
  else if (flush) { cat = 5; tie = rs; }
  else if (straightHigh) { cat = 4; tie = [straightHigh]; }
  else if (groups[0].c === 3) { cat = 3; tie = [groups[0].r, groups[1].r, groups[2].r]; }
  else if (groups[0].c === 2 && groups[1].c === 2) { cat = 2; tie = [groups[0].r, groups[1].r, groups[2].r]; }
  else if (groups[0].c === 2) { cat = 1; tie = [groups[0].r, groups[1].r, groups[2].r, groups[3].r]; }
  else { cat = 0; tie = rs; }

  const t = [...tie];
  while (t.length < 5) t.push(0);
  let score = cat;
  for (let i = 0; i < 5; i++) score = score * 15 + t[i];
  return { score, cat, tie, name: handName(cat, tie) };
}

function handName(cat, tie) {
  switch (cat) {
    case 8: return tie[0] === 14 ? 'Royal Flush' : `Straight Flush, ${RANK_NAME[tie[0]]} high`;
    case 7: return `Four of a Kind, ${RANK_PLURAL[tie[0]]}`;
    case 6: return `Full House, ${RANK_PLURAL[tie[0]]} full of ${RANK_PLURAL[tie[1]]}`;
    case 5: return `Flush, ${RANK_NAME[tie[0]]} high`;
    case 4: return `Straight, ${RANK_NAME[tie[0]]} high`;
    case 3: return `Three of a Kind, ${RANK_PLURAL[tie[0]]}`;
    case 2: return `Two Pair, ${RANK_PLURAL[tie[0]]} & ${RANK_PLURAL[tie[1]]}`;
    case 1: return `Pair of ${RANK_PLURAL[tie[0]]}`;
    default: return `High Card ${RANK_NAME[tie[0]]}`;
  }
}

/** 7 张里选最优 5 张（21 组合），返回 { score, cat, tie, name, cards } */
function evaluate7(cards7) {
  let best = null;
  for (const idx of C75) {
    const five = idx.map((i) => cards7[i]);
    const ev = evaluate5(five);
    if (!best || ev.score > best.score) best = { ...ev, cards: five };
  }
  best.name = handName(best.cat, best.tie);
  return best;
}

/** 5/6/7 张通用：n<5 抛错；n=5 直接评；6/7 选最优 5 张 */
function bestHand(cards) {
  if (cards.length < 5) throw new PokerError('too_few_cards', `need ≥5 cards, got ${cards.length}`);
  if (cards.length === 5) {
    const ev = evaluate5(cards);
    return { ...ev, cards, name: handName(ev.cat, ev.tie) };
  }
  const combos = cards.length === 6
    ? [[0, 1, 2, 3, 4], [0, 1, 2, 3, 5], [0, 1, 2, 4, 5], [0, 1, 3, 4, 5], [0, 2, 3, 4, 5], [1, 2, 3, 4, 5]]
    : C75;
  let best = null;
  for (const c of combos) {
    const five = c.map((i) => cards[i]);
    const ev = evaluate5(five);
    if (!best || ev.score > best.score) best = { ...ev, cards: five };
  }
  best.name = handName(best.cat, best.tie);
  return best;
}

/* ------------------------------------------------------------------ */
/* pots — 边池构造（死钱计入但 folded 不参与分配；多余 uncalled 退回）      */
/* ------------------------------------------------------------------ */

/** players: [{seat, committed, folded}] → [{amount, seats:[...]}]（按优先级排序） */
function buildPots(players) {
  const caps = [...new Set(players.filter((p) => p.committed > 0).map((p) => p.committed))].sort((a, b) => a - b);
  const pots = [];
  let prev = 0;
  for (const cap of caps) {
    let amount = 0;
    for (const p of players) amount += Math.max(0, Math.min(p.committed, cap) - Math.min(p.committed, prev));
    const eligible = players.filter((p) => !p.folded && p.committed >= cap).map((p) => p.seat);
    if (amount > 0) pots.push({ amount, seats: eligible });
    prev = cap;
  }
  return pots;
}

/* ------------------------------------------------------------------ */
/* Table — 状态机                                                      */
/* ------------------------------------------------------------------ */

class PokerError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

class Table {
  /**
   * cfg: { players: [{name, avatar, isBot}], sb, bb, startStack, rng }
   * players 顺序即座位顺序；seat 0..n-1。
   */
  constructor(cfg) {
    this.sb = cfg.sb ?? 10;
    this.bb = cfg.bb ?? 20;
    this.startStack = cfg.startStack ?? 3000;
    this.rng = cfg.rng ?? Math.random;
    this.players = cfg.players.map((p, seat) => ({
      seat,
      name: p.name,
      avatar: p.avatar || null,
      isBot: !!p.isBot,
      stack: this.startStack,
    }));
    this.button = this.players.length - 1; // 首手前移一位 → startHand 后指向 seat 0
    this.hand = null;
    this.handNo = 0;
  }

  /* ---------- helpers ---------- */

  nextSeat(seat, filter) {
    const n = this.players.length;
    for (let i = 1; i <= n; i++) {
      const s = (seat + i) % n;
      if (!filter || filter(this.players[s])) return s;
    }
    return seat;
  }

  live() { return this.hand.players.filter((p) => !p.folded); }
  canBetCount() { return this.live().filter((p) => !p.allin && p.stack > 0).length; }

  /** 手内筹码簿以 H.players 为准；结束时同步回 table 层 */
  syncStacks() {
    for (const hp of this.hand.players) this.players[hp.seat].stack = hp.stack;
  }

  /* ---------- hand lifecycle ---------- */

  startHand() {
    if (this.hand) throw new PokerError('hand_in_progress', 'a hand is already running');
    // 破产补买（play chips）：保持全桌满员、流程不间断
    for (const p of this.players) {
      if (p.stack < this.bb) p.stack = this.startStack;
    }
    const n = this.players.length;
    this.button = this.nextSeat(this.button);
    this.handNo += 1;

    const deck = shuffle(makeDeck(), this.rng);
    const H = (this.hand = {
      no: this.handNo,
      deck,
      board: [],
      street: 'preflop',
      status: 'betting', // betting | streetDone | showdown | done
      collected: 0,      // 已收入池（上一轮街道结算后的钱）
      players: this.players.map((p) => ({
        seat: p.seat, stack: p.stack, hole: [], folded: false, allin: false,
        betStreet: 0, committed: 0, acted: false, lastAction: '',
      })),
    });

    // 发底牌（每人 2 张，逐张交替）
    for (let round = 0; round < 2; round++) {
      for (const p of H.players) p.hole.push(deck.pop());
    }

    // 盲注：按钮下一家 = SB，再下一家 = BB；单挑时按钮位小盲
    const sbSeat = n === 2 ? this.button : this.nextSeat(this.button);
    const bbSeat = this.nextSeat(sbSeat);
    H.sbSeat = sbSeat;
    H.bbSeat = bbSeat;
    this._post(sbSeat, this.sb, 'SB');
    this._post(bbSeat, this.bb, 'BB');
    H.currentBet = this.bb;
    H.lastRaiseSize = this.bb;
    H.current = this.nextSeat(bbSeat); // UTG

    // 只剩一人能行动（极端短码）也照常开跑；preflop 至少 BB 有 option
    return { type: 'hand-start', handNo: H.no, button: this.button };
  }

  _post(seat, amount, label) {
    const H = this.hand;
    const p = H.players[seat];
    const real = Math.min(amount, p.stack);
    p.stack -= real;
    p.betStreet += real;
    p.committed += real;
    if (p.stack === 0) p.allin = true;
    p.lastAction = label + ' ' + real;
    return real;
  }

  /* ---------- legal actions ---------- */

  toCall(seat) {
    const p = this.hand.players[seat];
    return Math.min(this.hand.currentBet - p.betStreet, p.stack);
  }

  legal(seat) {
    const H = this.hand;
    if (!H || H.status !== 'betting' || H.current !== seat) return { canAct: false };
    const p = H.players[seat];
    if (p.folded || p.allin) return { canAct: false };
    const toCall = this.toCall(seat);
    const canCheck = toCall === 0;
    const canCall = toCall > 0;
    const maxRaiseTo = p.betStreet + p.stack; // 全部推入
    // 完整最小加注；筹码不足时 minRaiseTo 收缩为 all-in 金额（允许短 all-in）
    const minRaiseTo = Math.min(H.currentBet + H.lastRaiseSize, maxRaiseTo);
    const canRaise = p.stack > toCall && !p.acted;
    return {
      canAct: true,
      canFold: true,
      canCheck, canCall,
      callAmount: Math.min(toCall, p.stack),
      canRaise,
      minRaiseTo,
      maxRaiseTo,
    };
  }

  /* ---------- actions ---------- */

  act(seat, action, toAmount) {
    const H = this.hand;
    if (!H) throw new PokerError('no_hand', 'no hand in progress');
    if (H.status !== 'betting') throw new PokerError('not_awaiting_action', `hand status is ${H.status}`);
    if (H.current !== seat) throw new PokerError('out_of_turn', `seat ${seat} cannot act now (current=${H.current})`);

    const p = H.players[seat];
    if (p.folded) throw new PokerError('already_folded', `seat ${seat} has folded`);
    if (p.allin) throw new PokerError('allin', `seat ${seat} is all-in`);
    if (p.stack === 0) throw new PokerError('empty_stack', `seat ${seat} has no chips`);

    const toCall = this.toCall(seat);

    switch (action) {
      case 'fold': {
        p.folded = true;
        p.lastAction = 'FOLD';
        p.acted = true;
        break;
      }
      case 'check': {
        if (toCall !== 0) throw new PokerError('cannot_check', `seat ${seat} faces a bet of ${toCall}`);
        p.lastAction = 'CHECK';
        p.acted = true;
        break;
      }
      case 'call': {
        if (toCall <= 0) throw new PokerError('cannot_call', 'nothing to call — check instead');
        const real = Math.min(toCall, p.stack);
        p.stack -= real;
        p.betStreet += real;
        p.committed += real;
        if (p.stack === 0) p.allin = true;
        p.lastAction = p.allin ? `ALL-IN ${p.betStreet}` : `CALL ${real}`;
        p.acted = true;
        break;
      }
      case 'raise': {
        const L = this.legal(seat);
        if (!L.canRaise) throw new PokerError('cannot_raise', 'raising is not legal for this seat now');
        if (typeof toAmount !== 'number' || !Number.isFinite(toAmount)) {
          throw new PokerError('bad_amount', 'raise requires a numeric toAmount');
        }
        const target = Math.round(toAmount);
        if (target < L.minRaiseTo) throw new PokerError('raise_too_small', `min raise to is ${L.minRaiseTo}`);
        if (target > L.maxRaiseTo) throw new PokerError('raise_too_big', `max raise to is ${L.maxRaiseTo}`);
        const real = target - p.betStreet;
        p.stack -= real;
        p.betStreet = target;
        p.committed += real;
        const isOpening = H.currentBet === 0;
        const raiseSize = target - H.currentBet;
        const wasFull = isOpening || raiseSize >= H.lastRaiseSize;
        H.currentBet = target;
        if (p.stack === 0) p.allin = true;
        if (wasFull) {
          // 完整加注（含足额 all-in）：重开行动；短 all-in 不重开（已行动者只能跟/弃）
          H.lastRaiseSize = raiseSize;
          for (const o of H.players) if (o !== p && !o.folded && !o.allin) o.acted = false;
        }
        p.lastAction = p.allin ? `ALL-IN ${target}` : (isOpening ? `BET ${target}` : `RAISE ${target}`);
        p.acted = true;
        break;
      }
      default:
        throw new PokerError('bad_action', `unknown action ${action}`);
    }

    this._afterAction();
    return { type: 'action', seat, action, lastAction: p.lastAction };
  }

  _afterAction() {
    const H = this.hand;
    const live = this.live();

    if (live.length <= 1) { // 其余全弃 → 免摊牌收池
      H.status = 'streetDone';
      return;
    }
    // 轮次结束：所有未弃牌者要么 all-in，要么 已行动 & 已跟平
    const done = live.every((p) => p.allin || (p.acted && p.betStreet === H.currentBet));
    if (done) {
      H.status = 'streetDone';
      return;
    }
    // 轮到下一个仍需行动者（未弃、未 all-in、有筹码）
    H.current = this.nextSeat(H.current, (p) => {
      const hp = H.players[p.seat];
      return !hp.folded && !hp.allin && hp.stack > 0;
    });
  }

  /* ---------- street progression ---------- */

  /** 街道结算：收注入池、开下一街或进入摊牌/收池。返回事件（driver 记日志）。 */
  advanceStreet() {
    const H = this.hand;
    if (!H || H.status !== 'streetDone') throw new PokerError('not_ready', `cannot advance from status ${H && H.status}`);
    const events = [];

    // 收注
    for (const p of H.players) {
      H.collected += p.betStreet;
      p.betStreet = 0;
      p.acted = false;
      if (H.street !== 'river') p.lastAction = '';
    }
    H.currentBet = 0;
    H.lastRaiseSize = this.bb;

    const live = this.live();
    if (live.length <= 1) { // 只剩一人 → 收池结束
      return this._awardUncontested();
    }

    if (H.street === 'river') {
      return this._showdown();
    }

    // 开下一街
    H.street = H.street === 'preflop' ? 'flop' : H.street === 'flop' ? 'turn' : 'river';
    const burn = H.deck.pop();
    void burn;
    const n = H.street === 'flop' ? 3 : 1;
    for (let i = 0; i < n; i++) H.board.push(H.deck.pop());
    events.push({ type: 'street', street: H.street, board: H.board.map(cardText) });

    // 还有 ≥2 人可下注才继续行动；否则直接快进（发完所有街 → 摊牌）
    if (this.canBetCount() >= 2) {
      H.current = this.nextSeat(this.button, (p) => {
        const hp = H.players[p.seat];
        return !hp.folded && !hp.allin && hp.stack > 0;
      });
      H.status = 'betting';
    } else {
      H.status = 'streetDone';
    }
    return events;
  }

  _awardUncontested() {
    const H = this.hand;
    const winner = this.live()[0];
    for (const p of H.players) { H.collected += p.betStreet; p.betStreet = 0; }
    // 未被跟注的部分退回赢家
    const maxOther = Math.max(0, ...H.players.filter((p) => p.seat !== winner.seat).map((p) => p.committed));
    const uncalled = Math.max(0, winner.committed - maxOther);
    const winAmount = H.collected - uncalled;
    winner.stack += winAmount + uncalled;
    this.syncStacks();
    H.status = 'done';
    H.result = {
      uncontested: true,
      winners: [{ seat: winner.seat, amount: winAmount, name: null }],
    };
    return [{ type: 'win', seat: winner.seat, amount: winAmount, uncontested: true }];
  }

  _showdown() {
    const H = this.hand;
    const potPlayers = H.players.map((p) => ({ seat: p.seat, committed: p.committed, folded: p.folded }));
    const pots = buildPots(potPlayers);
    const winners = [];
    const reveals = [];

    for (const pot of pots) {
      const contenders = pot.seats.map((s) => {
        const p = H.players[s];
        const ev = evaluate7([...p.hole, ...H.board]);
        return { seat: s, score: ev.score, name: ev.name };
      });
      contenders.sort((a, b) => b.score - a.score);
      const best = contenders[0].score;
      const share = contenders.filter((c) => c.score === best);
      const each = Math.floor(pot.amount / share.length);
      let remainder = pot.amount - each * share.length;
      // 余数筹码：按钮左侧起依次发放（惯例）
      const order = share.map((c) => c.seat).sort((a, b) => {
        const da = (a - this.button + this.players.length) % this.players.length;
        const db = (b - this.button + this.players.length) % this.players.length;
        return da - db;
      });
      for (const s of order) {
        const amt = each + (remainder > 0 ? 1 : 0);
        if (remainder > 0) remainder -= 1;
        H.players[s].stack += amt;
        winners.push({ seat: s, amount: amt, name: contenders.find((c) => c.seat === s).name });
      }
    }
    this.syncStacks();

    // 合并同一玩家的多池赢额
    const merged = [];
    for (const w of winners) {
      const hit = merged.find((m) => m.seat === w.seat && m.name === w.name);
      if (hit) hit.amount += w.amount;
      else merged.push({ ...w });
    }

    for (const p of H.players) {
      if (!p.folded) reveals.push({ seat: p.seat, cards: p.hole.map(cardText), name: evaluate7([...p.hole, ...H.board]).name });
    }

    H.status = 'done';
    H.result = { uncontested: false, pots, winners: merged };
    return [
      { type: 'showdown', reveals },
      ...merged.map((w) => ({ type: 'win', seat: w.seat, amount: w.amount, name: w.name })),
    ];
  }

  /** hand 结束后的清理（driver 在延时后调用，准备下一手） */
  endHand() {
    this.hand = null;
  }

  /** 供 UI：当前玩家手牌名（hole+board ≥5 张才有意义） */
  youHandName(hole, board) {
    if (!hole || hole.length !== 2 || board.length < 3) return null;
    return bestHand([...hole, ...board]).name;
  }
}

module.exports = { Table, evaluate5, evaluate7, bestHand, buildPots, makeDeck, shuffle, cardText, PokerError, handName };
