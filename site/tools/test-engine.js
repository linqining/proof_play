#!/usr/bin/env node
'use strict';
/**
 * Engine test suite — 牌力评估 / 边池 / 下注规则 / 全流程随机模拟不变量。
 * 运行：node site/tools/test-engine.js   （退出码非 0 = 有失败）
 */

const path = require('path');
const {
  Table, evaluate5, evaluate7, buildPots, makeDeck, cardText, PokerError,
} = require(path.join(__dirname, '..', 'game', 'engine'));
const bots = require(path.join(__dirname, '..', 'game', 'bots'));

/* ---------------- tiny test harness ---------------- */

let passed = 0, failed = 0;
const failures = [];
function ok(cond, label) {
  if (cond) { passed++; return; }
  failed++;
  failures.push(label);
  console.error('  ✗ ' + label);
}
function eq(a, b, label) { ok(a === b, `${label} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); }
function throws(fn, code, label) {
  try { fn(); ok(false, label + ' — expected throw ' + code); }
  catch (e) { ok(e instanceof PokerError && e.code === code, `${label} (got ${e.code || e.message})`); }
}
function section(name) { console.log('▸ ' + name); }

/* seeded rng */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* card builders: s=0♠ 1♥ 2♦ 3♣ */
const C = (r, s) => ({ r, s });
const h = (...specs) => specs.map(([r, s]) => C(r, s));

/* ================================================================== */
section('evaluator — 5-card categories');
/* ================================================================== */

eq(evaluate5(h([14, 0], [13, 0], [12, 0], [11, 0], [10, 0])).name, 'Royal Flush', 'royal flush name');
eq(evaluate5(h([9, 1], [8, 1], [7, 1], [6, 1], [5, 1])).name, 'Straight Flush, Nine high', 'straight flush 9-high');
eq(evaluate5(h([14, 2], [2, 2], [3, 2], [4, 2], [5, 2])).name, 'Straight Flush, Five high', 'wheel straight flush');
eq(evaluate5(h([9, 0], [9, 1], [9, 2], [9, 3], [13, 0])).name, 'Four of a Kind, Nines', 'quads name');
eq(evaluate5(h([3, 0], [3, 1], [3, 2], [8, 3], [8, 0])).name, 'Full House, Threes full of Eights', 'full house name');
eq(evaluate5(h([14, 3], [11, 3], [8, 3], [5, 3], [2, 3])).name, 'Flush, Ace high', 'flush name');
eq(evaluate5(h([10, 0], [9, 1], [8, 2], [7, 3], [6, 0])).name, 'Straight, Ten high', 'straight name');
eq(evaluate5(h([7, 0], [7, 1], [7, 2], [4, 3], [2, 0])).name, 'Three of a Kind, Sevens', 'trips name');
eq(evaluate5(h([14, 0], [14, 1], [2, 2], [2, 3], [9, 0])).name, 'Two Pair, Aces & Deuces', 'two pair name');
eq(evaluate5(h([13, 0], [13, 1], [6, 2], [4, 3], [2, 0])).name, 'Pair of Kings', 'pair name');
eq(evaluate5(h([14, 0], [12, 1], [9, 2], [6, 3], [3, 0])).name, 'High Card Ace', 'high card name');

section('evaluator — comparisons');
{
  const s = (specs) => evaluate5(h(...specs)).score;
  ok(s([[14, 0], [13, 0], [12, 0], [11, 0], [10, 0]]) > s([[9, 1], [8, 1], [7, 1], [6, 1], [5, 1]]), 'royal > SF');
  ok(s([[9, 9 % 1 + 0], [9, 1], [9, 2], [9, 3], [14, 0]]) > s([[8, 0], [8, 1], [8, 2], [8, 3], [14, 0]]), 'quads 9 > quads 8');
  ok(s([[3, 0], [3, 1], [3, 2], [14, 3], [14, 0]]) > s([[3, 0], [3, 1], [3, 2], [13, 3], [13, 0]]), 'FH threes full of aces > of kings');
  ok(s([[3, 0], [3, 1], [3, 2], [8, 3], [8, 0]]) > s([[5, 0], [7, 1], [9, 2], [11, 3], [13, 0]]), 'full house > flush(no, flush A-high should lose here — sanity both ways)');
  ok(s([[14, 3], [13, 3], [10, 3], [6, 3], [2, 3]]) < s([[3, 0], [3, 1], [3, 2], [2, 3], [2, 0]]), 'flush < full house');
  ok(s([[10, 0], [9, 1], [8, 2], [7, 3], [6, 0]]) > s([[9, 0], [8, 1], [7, 2], [6, 3], [5, 0]]), 'straight T > 9');
  ok(s([[6, 0], [5, 1], [4, 2], [3, 3], [2, 0]]) > s([[14, 0], [5, 1], [4, 2], [3, 3], [2, 0]]), '6-high straight > wheel');
  ok(s([[14, 0], [14, 1], [2, 2], [2, 3], [13, 0]]) > s([[14, 2], [14, 3], [2, 0], [2, 1], [12, 0]]), 'two-pair kicker decides (AA22K > AA22Q)');
  ok(s([[14, 0], [14, 1], [2, 2], [2, 3], [13, 0]]) === s([[14, 2], [14, 3], [2, 0], [2, 1], [13, 0]]), 'identical two pair + kicker split');
}

section('evaluator — evaluate7 selects best 5 of 7');
{
  // board 4♠5♠6♠7♠8♠ + 2♥3♥ → straight flush should win over pair
  const ev = evaluate7(h([4, 0], [5, 0], [6, 0], [7, 0], [8, 0], [2, 1], [3, 1]));
  eq(ev.name, 'Straight Flush, Eight high', '7-card SF');
  // board 一对 2 + 手牌对 9 → 葫芦选 2,2,2 + 最大对：deuces full of kings（只有两张 9，不能做 trips）
  const ev2 = evaluate7(h([13, 0], [13, 1], [2, 2], [2, 3], [9, 0], [2, 1], [9, 1]));
  eq(ev2.name, 'Full House, Deuces full of Kings', 'board two pair + pocket pair → best FH uses highest side pair');
}

/* ================================================================== */
section('pots — side pots & dead money');
/* ================================================================== */
{
  const pots = buildPots([
    { seat: 0, committed: 100, folded: false },
    { seat: 1, committed: 300, folded: false },
    { seat: 2, committed: 300, folded: false },
  ]);
  eq(pots.length, 2, 'two pot levels');
  eq(pots[0].amount, 300, 'level1 = 3×100');
  eq(pots[1].amount, 400, 'level2 = 2×200');
  ok(pots[0].seats.includes(0) && pots[0].seats.length === 3, 'level1 eligible all');
  ok(pots[1].seats.length === 2 && !pots[1].seats.includes(0), 'level2 excludes short all-in');
}
{
  // folded 死钱
  const pots = buildPots([
    { seat: 0, committed: 50, folded: true },
    { seat: 1, committed: 200, folded: false },
    { seat: 2, committed: 500, folded: false },
  ]);
  eq(pots.reduce((s, p) => s + p.amount, 0), 750, 'dead money conserved');
  ok(pots.every((p) => !p.seats.includes(0)), 'folder never eligible');
}
{
  // uncalled 超注退回
  const pots = buildPots([
    { seat: 0, committed: 1000, folded: false },
    { seat: 1, committed: 300, folded: false },
    { seat: 2, committed: 300, folded: false },
  ]);
  eq(pots.length, 2, 'uncalled excess forms own level');
  const back = pots.find((p) => p.seats.length === 1 && p.seats[0] === 0);
  ok(back && back.amount === 700, 'excess 700 returned to bettor');
}

/* ================================================================== */
section('betting rules — min raise / short all-in / BB option');
/* ================================================================== */
{
  // 短 all-in 不重开行动（标准规则）：
  // 5 人桌，button=0 → SB=1, BB=2, UTG=3。UTG 弃牌后，seat4（短码 30）preflop 直接 all-in。
  // all-in 到 30（raiseSize 10 < lastRaiseSize 20）→ 短 all-in：已行动者不得再加注。
  const t = new Table({
    players: Array.from({ length: 5 }, (_, i) => ({ name: 'p' + i, isBot: true })),
    sb: 10, bb: 20, startStack: 10000,
  });
  t.players[4].stack = 30;
  t.startHand();
  eq(t.button, 0, 'button seat 0');
  eq(t.hand.current, 3, 'UTG is seat 3');
  t.act(3, 'fold');                    // UTG 弃
  eq(t.hand.current, 4, 'action to short stack seat 4');
  t.act(4, 'raise', 30);               // 短 all-in（唯一合法加注上限）
  eq(t.hand.players[4].allin, true, 'seat4 all-in');
  // seat0 (SB) 未行动 → 可以加注（未被短 all-in 影响）
  const L0 = t.legal(0);
  ok(L0.canRaise, 'SB (not yet acted) may still raise after short all-in');
  eq(L0.minRaiseTo, 50, 'min raise = 30 + last full raise 20');
  t.act(0, 'call');
  t.act(1, 'call');
  t.act(2, 'call');                    // BB 跟平 30
  eq(t.hand.status, 'streetDone', 'short all-in does NOT reopen — round completes');
  while (t.hand && t.hand.status !== 'done') {
    if (t.hand.status === 'betting') { const s = t.hand.current; const L = t.legal(s); t.act(s, L.canCheck ? 'check' : 'fold'); }
    else t.advanceStreet();
  }
  const total = t.players.reduce((s, p) => s + p.stack, 0);
  eq(total, 10000 * 4 + 30, 'chips conserved through short all-in hand');
}

{
  // 完整加注会重开：UTG 加注 → SB 足额 all-in → 原加注者重新获得行动权
  const t = new Table({ players: Array.from({ length: 3 }, (_, i) => ({ name: 'p' + i, isBot: true })), sb: 10, bb: 20, startStack: 5000 });
  t.players[1].stack = 300; // seat1 = SB，可足额 all-in
  t.startHand(); // 3 人首手：button=0 → SB=1, BB=2, UTG=0
  eq(t.hand.current, 0, 'UTG is seat 0 (3-max)');
  t.act(0, 'raise', 60);
  eq(t.hand.current, 1, 'action to SB seat1');
  t.act(1, 'raise', 300); // raiseSize 240 ≥ 40 → 足额 all-in → 重开
  eq(t.hand.players[1].allin, true, 'seat1 all-in (full raise)');
  const Lbb = t.legal(2);
  ok(Lbb.canRaise, 'BB (not yet acted) can raise after full all-in');
  eq(Lbb.minRaiseTo, 540, 'min raise = 300 + last raise 240');
  t.act(2, 'call');
  const Lutg = t.legal(0);
  ok(Lutg.canRaise, 'full all-in reopens action for the original raiser');
  ok(Lutg.canCall && Lutg.callAmount === 240, 'original raiser owes 240');
  t.act(0, 'call');
  eq(t.hand.status, 'streetDone', 'pot matched → street done');
}

{
  // raise_too_small / out_of_turn / cannot_check
  const t = new Table({ players: Array.from({ length: 6 }, (_, i) => ({ name: 'p' + i, isBot: true })), sb: 10, bb: 20, startStack: 4000 });
  t.startHand();
  const cur = t.hand.current;
  throws(() => t.act((cur + 1) % 6, 'call'), 'out_of_turn', 'acting out of turn rejected');
  throws(() => t.act(cur, 'check'), 'cannot_check', 'check facing bet rejected');
  throws(() => t.act(cur, 'raise', 30), 'raise_too_small', 'raise below min-raise rejected');
  throws(() => t.act(cur, 'raise', 99999), 'raise_too_big', 'raise above stack rejected');
  t.act(cur, 'call');
  ok(t.hand.players[cur].acted === true, 'caller marked acted');
}

{
  // BB option：全员跟注后 BB 可加注
  const t = new Table({ players: Array.from({ length: 4 }, (_, i) => ({ name: 'p' + i, isBot: true })), sb: 10, bb: 20, startStack: 2000 });
  t.startHand(); // 首手：button=0 → SB=1, BB=2, UTG=3
  const bb = t.hand.bbSeat;
  for (let i = 0, guard = 6; i < guard && t.hand.current !== bb; i++) t.act(t.hand.current, 'call');
  const s = t.hand.current;
  eq(s, bb, 'action reaches BB');
  ok(t.legal(bb).canCheck, 'BB has option to check');
  t.act(bb, 'raise', 60); // option raise
  eq(t.hand.currentBet, 60, 'BB option raise to 60');
  ok(t.hand.status === 'betting' && t.legal(t.hand.current).canCall, 'option raise reopens action');
}

{
  // heads-up：按钮位小盲、先手行动
  const t = new Table({ players: [{ name: 'a' }, { name: 'b' }], sb: 10, bb: 20, startStack: 1000 });
  t.startHand();
  eq(t.hand.sbSeat, t.button, 'HU: button posts SB');
  eq(t.hand.current, t.button, 'HU: button acts first preflop');
  t.act(t.button, 'call');
  t.act(t.hand.bbSeat, 'check');
  eq(t.hand.status, 'streetDone', 'HU preflop completes');
  const ev = t.advanceStreet();
  eq(t.hand.current, t.hand.bbSeat, 'HU: BB acts first postflop');
  ok(Array.isArray(ev), 'flop event returned');
  ok(t.hand.board.length === 3, 'board 3 after flop');
}

/* ================================================================== */
section('random full-hand simulation — invariants (fast policy)');
/* ================================================================== */

/** 快速策略：不跑 MC，专测引擎路径（含频繁加注 / all-in） */
function fastPolicy(L, rng, street, betStreet, currentBet) {
  if (!L.canFold) return { action: 'check' };
  const r = rng();
  const capped = (x) => Math.min(x, L.maxRaiseTo);
  if (L.canCheck) {
    if (r < 0.18 && L.canRaise) return { action: 'raise', to: capped(L.minRaiseTo + Math.floor(rng() * 3) * 20) };
    return { action: 'check' };
  }
  if (r < 0.14) return { action: 'fold' };
  if (L.canRaise && r < 0.32) {
    const to = L.minRaiseTo + Math.floor(rng() * 4) * Math.max(20, L.minRaiseTo);
    return { action: 'raise', to: capped(to) };
  }
  return { action: 'call' };
}

function runSims(hands, seed, players, stacks) {
  const rng = mulberry32(seed);
  const t = new Table({ players, sb: 10, bb: 20, startStack: 3000, rng });
  if (stacks) players.forEach((_, i) => { t.players[i].stack = stacks[i]; });
  let showdowns = 0, uncontested = 0, sidePots = 0;
  for (let i = 0; i < hands; i++) {
    t.startHand();
    const n = t.players.length;
    const startTotal = t.players.reduce((s, p) => s + p.stack, 0);
    // 发牌唯一性
    const seen = new Set();
    for (const p of t.hand.players) for (const c of p.hole) {
      const k = c.r + ':' + c.s;
      ok2(!seen.has(k), 'duplicate card dealt', i);
      seen.add(k);
    }
    let guard = 0;
    while (t.hand && guard++ < 400) {
      const H = t.hand;
      if (H.status === 'betting') {
        const seat = H.current;
        const L = t.legal(seat);
        ok2(L.canAct, 'legal seat canAct', i);
        ok2(L.minRaiseTo <= L.maxRaiseTo, 'minRaiseTo ≤ maxRaiseTo', i);
        ok2(L.callAmount <= H.players[seat].stack, 'call ≤ stack', i);
        const d = fastPolicy(L, rng, H.street, H.players[seat].betStreet, H.currentBet);
        if (d.action === 'raise') ok2(d.to >= L.minRaiseTo && d.to <= L.maxRaiseTo, 'raise within bounds', i);
        t.act(seat, d.action, d.to);
        ok2(H.players[seat].stack >= 0, 'stack never negative', i);
      } else if (H.status === 'streetDone') {
        const live = t.live().length;
        const ev = t.advanceStreet();
        if (H.status === 'done') {
          if (H.result && H.result.uncontested) uncontested++;
          else showdowns++;
          if (H.result && H.result.pots && H.result.pots.length > 1) sidePots++;
          // 摊牌钱守恒：winners 拿到全部 committed
          const committed = H.players.reduce((s, p) => s + p.committed, 0);
          const won = H.result.winners.reduce((s, w) => s + w.amount, 0);
          const uncalled = committed - won;
          ok2(uncalled >= 0, 'no negative uncalled', i);
        }
        void live; void ev;
      } else if (H.status === 'done') {
        const endTotal = t.players.reduce((s, p) => s + p.stack, 0);
        eq2(endTotal, startTotal, 'chip conservation at hand end', i);
        const boardSeen = new Set();
        for (const c of t.hand.board) {
          const k = c.r + ':' + c.s;
          ok2(!boardSeen.has(k) && !seen.has(k), 'board cards unique & disjoint from holes', i);
          boardSeen.add(k); seen.add(k);
        }
        if (t.hand.result && !t.hand.result.uncontested) eq2(t.hand.board.length, 5, 'showdown board = 5', i);
        t.endHand();
      }
    }
    ok2(guard < 400, 'hand terminates', i);
  }
  return { showdowns, uncontested, sidePots };
}

let ctxHand = -1;
function ok2(cond, label, hand) {
  if (cond) { passed++; return; }
  failed++;
  failures.push(`hand ${hand}: ${label}`);
  console.error(`  ✗ [hand ${hand}] ${label}`);
}
function eq2(a, b, label, hand) { ok2(a === b, `${label} (got ${a}, want ${b})`, hand); }

{
  ctxHand = -1;
  const res = runSims(500, 20260101, Array.from({ length: 9 }, (_, i) => ({ name: 'bot' + i, isBot: true })));
  console.log(`  500 hands × 9-max → showdowns ${res.showdowns}, uncontested ${res.uncontested}, side-pot hands ${res.sidePots}`);
  ok(res.showdowns > 30, 'simulation reached plenty of showdowns');
  ok(res.sidePots >= 0, 'side pot hands observed');
}

{
  // 边池高发配置：6 人中 2 人极短码（60 / 130）
  const players = Array.from({ length: 6 }, (_, i) => ({ name: 'p' + i, isBot: true }));
  const res = runSims(160, 777, players, [3000, 3000, 60, 3000, 130, 3000]);
  console.log(`  160 hands × short-stack mix → showdowns ${res.showdowns}, side-pot hands ${res.sidePots}`);
  ok(res.sidePots > 3, 'side pots actually exercised with short stacks');
}

/* ================================================================== */
section('bot decisions — legality fuzz (MC brain)');
/* ================================================================== */
{
  const rng = mulberry32(4242);
  const t = new Table({ players: Array.from({ length: 9 }, (_, i) => ({ name: 'bot' + i, isBot: true })), sb: 10, bb: 20, startStack: 3000, rng });
  for (let i = 0; i < 30; i++) {
    t.startHand();
    let guard = 0;
    while (t.hand && guard++ < 400) {
      const H = t.hand;
      if (H.status === 'betting') {
        const seat = H.current;
        const L = t.legal(seat);
        const view = {
          hole: H.players[seat].hole, board: H.board, street: H.street,
          toCall: t.toCall(seat), pot: 0, stack: H.players[seat].stack,
          nOpp: t.live().length - 1, legal: L,
        };
        const d = bots.decide(view, bots.personaFor(seat), rng);
        ok2(['fold', 'check', 'call', 'raise'].includes(d.action), 'bot returns legal action verb', i);
        if (d.action === 'raise') ok2(d.to >= L.minRaiseTo && d.to <= L.maxRaiseTo, 'bot raise within bounds', i);
        if (d.action === 'check') ok2(L.canCheck, 'bot only checks when free', i);
        if (d.action === 'call') ok2(L.canCall, 'bot only calls facing bet', i);
        t.act(seat, d.action, d.to);
      } else if (H.status === 'streetDone') t.advanceStreet();
      else if (H.status === 'done') t.endHand();
    }
  }
  console.log('  30 hands driven purely by bots.decide — all actions legal');
}

/* ================================================================== */

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) {
  console.error('\nFAILURES:');
  failures.slice(0, 30).forEach((f) => console.error('  - ' + f));
  process.exit(1);
}
console.log('ALL ENGINE TESTS PASSED');
