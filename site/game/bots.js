'use strict';
/**
 * Bot AI — 「真人模拟」对手：蒙特卡洛胜率 + 底池赔率 + 性格（松紧/凶度）+ 人类噪声。
 * 只做决策，不碰状态：输入视图，返回 { action, to }。
 */

const { makeDeck, shuffle, evaluate7, cardText } = require('./engine');

/** key(r,s) → 卡片索引；反向 keys[idx] → {r,s} */
function buildIndex() {
  const idx = new Map();
  const keys = [];
  for (const s of [0, 1, 2, 3]) for (let r = 2; r <= 14; r++) { idx.set(r * 4 + s, keys.length); keys.push({ r, s }); }
  return { idx, keys };
}
const { idx: CARD_IDX, keys: CARD_KEYS } = buildIndex();

/**
 * 蒙特卡洛胜率：hole 2 张 vs nOpp 个随机对手，跑 iters 手。
 * equity ∈ [0,1]（分池按 1/share 计）。
 */
function equity(hole, board, nOpp, iters, rng) {
  const known = new Set(hole.concat(board).map((c) => CARD_IDX.get(c.r * 4 + c.s)));
  const needBoard = 5 - board.length;
  let total = 0;
  for (let it = 0; it < iters; it++) {
    // 从剩余牌里发对手手牌 + 补全公共牌
    const pool = [];
    for (let i = 0; i < 52; i++) if (!known.has(i)) pool.push(i);
    shuffle(pool, rng);
    const myBoard = board.concat(pool.slice(nOpp * 2, nOpp * 2 + needBoard).map((i) => CARD_KEYS[i]));
    const mine = evaluate7(hole.concat(myBoard)).score;
    let best = 0, share = 0;
    for (let o = 0; o < nOpp; o++) {
      const s = evaluate7([CARD_KEYS[pool[o * 2]], CARD_KEYS[pool[o * 2 + 1]], ...myBoard]).score;
      if (s > best) { best = s; share = 1; }
      else if (s === best) share += 1;
    }
    if (mine > best) total += 1;
    else if (mine === best) total += 1 / (share + 1);
  }
  return total / iters;
}

/** 下注额规整：向上取整到 10，夹在 [min,max] */
function clampTo(x, min, max) {
  let v = Math.ceil(x / 10) * 10;
  if (v < min) v = min;
  if (v > max) v = max;
  return v;
}

/**
 * @param view { hole, board, street, toCall, pot, stack, nOpp, legal:{canCheck,canCall,callAmount,canRaise,minRaiseTo,maxRaiseTo} }
 * @param persona { tight 0..1, aggr 0..1, label }
 * @param rng  () => [0,1)
 * @returns { action: 'fold'|'check'|'call'|'raise', to?, think: ms }
 */
function decide(view, persona, rng = Math.random) {
  const { hole, board, toCall, pot, stack, nOpp, legal } = view;
  const iters = streetIters(board.length);
  const eq = equity(hole, board, Math.max(1, nOpp), iters, rng);
  const potOdds = toCall > 0 ? toCall / (pot + toCall) : 0;
  const noise = (rng() - 0.5) * 0.08; // 人类估值噪声
  const est = eq + noise;
  const think = 600 + Math.floor(rng() * 1400) + (toCall > stack * 0.3 ? 400 : 0);

  const betInto = (frac) => clampTo(pot * frac, legal.minRaiseTo, legal.maxRaiseTo);

  // 无需跟注：check 或 value/偶尔诈唬 bet
  if (toCall <= 0) {
    const strong = est > 0.62;
    const bluff = rng() < persona.aggr * 0.16 && nOpp <= 2;
    if (legal.canRaise && (strong || bluff)) {
      const to = betInto(strong ? 0.55 + persona.aggr * 0.35 : 0.6);
      return { action: 'raise', to, think };
    }
    return { action: 'check', think };
  }

  // 面对下注
  const mucked = est < potOdds - (0.04 + persona.tight * 0.05);
  const bigBet = toCall > stack * 0.55;

  if (legal.canRaise && est > 0.72 && rng() < 0.35 + persona.aggr * 0.5) {
    // 强牌加注；极强且被大注顶到 → 直接推
    const to = est > 0.86 && bigBet ? legal.maxRaiseTo
      : clampTo(pot * (0.7 + persona.aggr * 0.5), legal.minRaiseTo, legal.maxRaiseTo);
    return { action: 'raise', to, think };
  }
  if (!mucked && !(bigBet && est < 0.55)) {
    // 赔率够就跟；超大注需要更高胜率
    return { action: 'call', think };
  }
  // 偶尔人类式「手痒」小注跟一枪
  if (toCall <= Math.max(40, pot * 0.12) && rng() < 0.35 - persona.tight * 0.25 && est > 0.2) {
    return { action: 'call', think };
  }
  return { action: 'fold', think };
}

function streetIters(boardLen) {
  if (boardLen === 0) return 220;
  if (boardLen < 5) return 180;
  return 160;
}

/** 由座位号生成稳定人格（同一桌内风格各异：紧凶/松弱…） */
function personaFor(seat) {
  const t = [[0.62, 0.72], [0.42, 0.35], [0.7, 0.5], [0.3, 0.8], [0.55, 0.6], [0.38, 0.45], [0.5, 0.9], [0.66, 0.3], [0.35, 0.55]][seat % 9];
  return { tight: t[0], aggr: t[1], label: `seat${seat}` };
}

module.exports = { decide, equity, personaFor, cardText };
