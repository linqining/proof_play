'use strict';
/**
 * GameManager — 把 engine + bots 组成一场持续运行的 9 人桌。
 * seat 0 = 人类玩家；其余 8 席为「真人模拟」bot（有思考延时、性格、噪声）。
 * 不上链：纯牌局流程（盲注→行动轮→翻/转/河→摊牌→分池→下一手）。
 */

const { Table, PokerError, bestHand, cardText } = require('./engine');
const bots = require('./bots');

const SB = 10, BB = 20, START_STACK = 3000;
const YOU_SEAT = 0;
const THINK_MIN = 750, THINK_MAX = 2000;   // bot 思考延时（ms）
const STREET_PAUSE = 950;                  // 收注→发下一街的停顿
const RUNOUT_PAUSE = 1100;                 // all-in 快进节奏
const SHOWDOWN_PAUSE = 4600;               // 摊牌展示时长
const HAND_GAP = 1100;                     // 首手/开局延时
const YOU_TIMEOUT = 16000;                 // 人类行动倒计时（ANIM-1：15s 环 + 1s 宽限）

const BOTS = [
  { seat: 1, name: 'Pico', avatar: 'ISTP' },
  { seat: 2, name: 'moonboy3', avatar: 'ESFP' },
  { seat: 3, name: 'Karo_9', avatar: 'INTJ' },
  { seat: 4, name: 'tilefish', avatar: 'INTP' },
  { seat: 5, name: 'quads_r_us', avatar: 'ENTP' },
  { seat: 6, name: 'shanoya', avatar: 'ISFJ' },
  { seat: 7, name: 'Grundy', avatar: 'ESTJ' },
  { seat: 8, name: 'Naya', avatar: 'INFJ' },
];

const fmt = (n) => n.toLocaleString('en-US');

class GameManager {
  constructor() {
    this.reset();
    this.timer = setInterval(() => this.tick(), 180);
  }

  reset() {
    if (this.timer) clearInterval(this.timer);
    this.table = new Table({
      players: [
        { name: 'you', avatar: 'ENTJ', isBot: false },
        ...BOTS.map((b) => ({ name: b.name, avatar: b.avatar, isBot: true })),
      ],
      sb: SB, bb: BB, startStack: START_STACK,
    });
    this.v = 0;
    this.log = [];
    this.nextHandAt = Date.now() + HAND_GAP;
    this.botActAt = 0;
    this.streetAt = 0;
    this.youDeadline = 0;
    this.revealAll = false;
    this.showdownReveals = new Map(); // seat → {cards, name}
    this.wonBy = new Map();           // seat → 本手赢额
    this.timer = setInterval(() => this.tick(), 180);
    this.touch('table reset · play chips 3,000 · blinds 10/20');
  }

  touch(text) {
    if (text) this.logEvent(text);
    this.v += 1;
  }

  logEvent(text) {
    this.log.push({ t: Date.now(), text });
    if (this.log.length > 42) this.log.splice(0, this.log.length - 42);
  }

  /* ---------------- main loop ---------------- */

  tick() {
    const now = Date.now();
    const H = this.table.hand;

    if (!H) {
      if (this.nextHandAt && now >= this.nextHandAt) {
        this.nextHandAt = 0;
        this.revealAll = false;
        this.showdownReveals = new Map();
        this.wonBy = new Map();
        this.table.startHand();
        const ev = { no: this.table.hand.no, button: this.table.button };
        this.logEvent(`— Hand #${ev.no} · button seat ${this.table.button} (${this.name(ev.button)}) —`);
        this.afterTurnChange(now);
        this.touch();
      }
      return;
    }

    if (H.status === 'betting') {
      const seat = H.current;
      if (seat === YOU_SEAT) {
        if (this.youDeadline && now >= this.youDeadline) {
          const L = this.table.legal(seat);
          const action = L.canCheck ? 'check' : 'fold';
          this.table.act(seat, action);
          this.youDeadline = 0;
          this.logEvent(`you timed out — auto ${action}`);
          this.afterAction(now);
          this.touch();
        }
        return;
      }
      if (this.botActAt && now >= this.botActAt) {
        this.botActAt = 0;
        this.botAct(seat, now);
      }
      return;
    }

    if (H.status === 'done') {
      // 摊牌展示结束 → 收手，下一 tick 自动开新局
      if (this.nextHandAt && now >= this.nextHandAt) this.table.endHand();
      return;
    }

    if (H.status === 'streetDone') {
      if (!this.streetAt) this.streetAt = now + (this.pendingRunout() ? RUNOUT_PAUSE : STREET_PAUSE);
      else if (now >= this.streetAt) {
        this.streetAt = 0;
        const events = this.table.advanceStreet();
        this.consumeEvents(events, now);
        this.afterTurnChange(now);
        this.touch();
      }
    }
    // status 'done'：等 SHOWDOWN_PAUSE 后下一手（由 consumeEvents 设置 nextHandAt）
  }

  pendingRunout() {
    const H = this.table.hand;
    // 收注后无下注空间（all-in 快进）→ 更快翻街
    return this.table.live().length > 1 && this.table.canBetCount() < 2;
  }

  botAct(seat, now) {
    const H = this.table.hand;
    const view = {
      hole: H.players[seat].hole,
      board: H.board,
      street: H.street,
      toCall: this.table.toCall(seat),
      pot: this.potTotal(),
      stack: H.players[seat].stack,
      nOpp: this.table.live().length - 1,
      legal: this.table.legal(seat),
    };
    const persona = bots.personaFor(seat);
    let d;
    try {
      d = bots.decide(view, persona);
    } catch (_) {
      d = { action: view.legal.canCheck ? 'check' : 'fold', think: 300 };
    }
    try {
      this.table.act(seat, d.action, d.to);
    } catch (err) {
      // 决策与状态竞态兜底：降级为 check/fold
      const fallback = view.legal.canCheck ? 'check' : 'fold';
      try { this.table.act(seat, fallback); d = { action: fallback }; } catch (_) { this.afterAction(now); return; }
      this.logEvent(`${this.name(seat)} decision adjusted → ${fallback}`);
    }
    this.logEvent(`${this.name(seat)} ${this.actionText(seat)}`);
    this.afterAction(now);
  }

  actionText(seat) {
    const a = this.table.hand.players[seat].lastAction || '';
    return a.startsWith('CALL') || a.startsWith('RAISE') || a.startsWith('BET')
      ? a.toLowerCase() + 's' : a.toLowerCase();
  }

  afterAction(now) {
    const H = this.table.hand;
    if (!H) return;
    if (H.status === 'done') return; // advanceStreet 会在 streetDone 分支处理
    if (H.status === 'streetDone') { this.streetAt = 0; return; }
    this.afterTurnChange(now);
  }

  afterTurnChange(now) {
    const H = this.table.hand;
    if (!H || H.status !== 'betting') { this.youDeadline = 0; return; }
    if (H.current === YOU_SEAT) {
      this.youDeadline = now + YOU_TIMEOUT;
      this.botActAt = 0;
    } else {
      this.youDeadline = 0;
      this.botActAt = now + THINK_MIN + Math.floor(Math.random() * (THINK_MAX - THINK_MIN));
    }
  }

  consumeEvents(events, now) {
    const H = this.table.hand;
    for (const ev of events) {
      if (ev.type === 'street') {
        this.logEvent(`board ${ev.board.join(' ')} · ${H.street}`);
        if (this.pendingRunout()) this.revealAll = true;
      } else if (ev.type === 'showdown') {
        for (const r of ev.reveals) this.showdownReveals.set(r.seat, { cards: r.cards, name: r.name });
        this.logEvent(`showdown — ${ev.reveals.map((r) => `${this.name(r.seat)}: ${r.name}`).join(' · ')}`);
      } else if (ev.type === 'win') {
        const prev = this.wonBy.get(ev.seat) || 0;
        this.wonBy.set(ev.seat, prev + ev.amount);
        this.logEvent(ev.uncontested
          ? `${this.name(ev.seat)} takes the pot +${fmt(ev.amount)} (everyone folded)`
          : `${this.name(ev.seat)} wins +${fmt(ev.amount)}${ev.name ? ' · ' + ev.name : ''}`);
      }
    }
    if (H && H.status === 'done') {
      this.nextHandAt = now + SHOWDOWN_PAUSE;
      this.streetAt = 0;
      this.youDeadline = 0;
    }
  }

  /* ---------------- human input ---------------- */

  humanAct(action, to) {
    const H = this.table.hand;
    if (!H) throw new PokerError('no_hand', 'hand is between rounds');
    const L = this.table.legal(YOU_SEAT);
    if (!L.canAct) throw new PokerError('out_of_turn', 'it is not your turn');
    this.table.act(YOU_SEAT, action, to);
    this.youDeadline = 0;
    this.logEvent(`you ${this.actionText(YOU_SEAT)}`);
    this.afterAction(Date.now());
    this.touch();
    return { ok: true };
  }

  /* ---------------- state view ---------------- */

  potTotal() {
    const H = this.table.hand;
    if (!H) return 0;
    return H.collected + H.players.reduce((s, p) => s + p.betStreet, 0);
  }

  name(seat) {
    if (seat === YOU_SEAT) return 'you';
    return this.table.players[seat].name;
  }

  preflopLabel(hole) {
    const [a, b] = hole;
    const hi = Math.max(a.r, b.r), lo = Math.min(a.r, b.r);
    if (a.r === b.r) return `Pocket ${require('./engine').handName(1, [a.r, 0, 0, 0, 0]).replace('Pair of ', '')}`;
    const suited = a.s === b.s;
    const nm = (c) => ({ 14: 'Ace', 13: 'King', 12: 'Queen', 11: 'Jack', 10: 'Ten' }[c.r] || String(c.r));
    return `${nm(a)}-${nm(b)} · ${suited ? 'suited' : 'offsuit'}`;
  }

  stateView() {
    const T = this.table;
    const H = T.hand;
    const now = Date.now();
    const seats = T.players.map((p) => {
      const hp = H ? H.players[p.seat] : null;
      const reveal = this.showdownReveals.get(p.seat) || null;
      let cards = null;
      if (hp && hp.hole.length === 2) {
        if (p.seat === YOU_SEAT) cards = hp.hole.map(cardText);
        else if (reveal || this.revealAll) cards = reveal ? reveal.cards : hp.hole.map(cardText);
        else cards = ['back', 'back'];
      }
      return {
        seat: p.seat,
        name: p.seat === YOU_SEAT ? 'you' : p.name,
        avatar: p.avatar,
        isYou: p.seat === YOU_SEAT,
        stack: hp ? hp.stack : p.stack,
        bet: hp ? hp.betStreet : 0,
        folded: hp ? hp.folded : false,
        allin: hp ? hp.allin : false,
        acting: !!H && H.status === 'betting' && H.current === p.seat,
        lastAction: hp ? hp.lastAction : '',
        cards,
        handName: reveal ? reveal.name : null,
        won: this.wonBy.get(p.seat) || 0,
        isWinner: (this.wonBy.get(p.seat) || 0) > 0,
      };
    });

    let you = null;
    if (H) {
      const hp = H.players[YOU_SEAT];
      const L = H.status === 'betting' ? T.legal(YOU_SEAT) : null;
      you = {
        seat: YOU_SEAT,
        cards: hp.hole.length === 2 ? hp.hole.map(cardText) : null,
        handName: H.board.length >= 3
          ? bestHand([...hp.hole, ...H.board]).name
          : (hp.hole.length === 2 ? this.preflopLabel(hp.hole) : null),
        folded: hp.folded,
        toCall: H.status === 'betting' ? T.toCall(YOU_SEAT) : 0,
        legal: L,
        deadline: H.current === YOU_SEAT && H.status === 'betting' ? this.youDeadline : 0,
      };
    }

    return {
      v: this.v,
      now,
      handNo: H ? H.no : null,
      street: H ? H.street : 'idle',
      status: H ? H.status : 'idle',
      pot: this.potTotal(),
      board: H ? H.board.map(cardText) : [],
      button: H ? T.button : null,
      current: H && H.status === 'betting' ? H.current : null,
      sbSeat: H ? H.sbSeat : null,
      bbSeat: H ? H.bbSeat : null,
      seats,
      you,
      result: H && H.result ? H.result : null,
      nextHandIn: !H && this.nextHandAt ? Math.max(0, this.nextHandAt - now) : 0,
      log: this.log.slice(-24),
    };
  }
}

module.exports = { GameManager, START_STACK, BB };
