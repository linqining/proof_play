#!/usr/bin/env node
'use strict';
/**
 * Server E2E — 通过 HTTP API 扮演真人：
 * 轮询 /api/game/state，轮到自己时行动（check/call 为主，偶尔 raise），
 * 验证 ≥N 手完整跑通：街道推进、摊牌结算、下一手自动开始、非法动作被拒。
 *
 * 运行：node site/tools/test-server-game.js [baseUrl]
 */

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const HANDS_TARGET = 3;
const TIMEOUT_MS = 180000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getState() {
  const res = await fetch(BASE + '/api/game/state', { cache: 'no-store' });
  if (!res.ok) throw new Error('state HTTP ' + res.status);
  return res.json();
}

async function act(action, to) {
  const res = await fetch(BASE + '/api/game/action', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, to }),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

(async () => {
  const t0 = Date.now();
  const seenHands = new Set();
  const doneHands = new Set();
  const boardMax = new Map(); // handNo → 最大 board 长度
  let showdowns = 0, myActs = 0, rejections = 0, raises = 0;
  let lastHandNo = null, sawPot = false, stackDeltaObserved = false;
  let stack0Start = null, stack0End = null;
  const errors = [];
  let illegalCheckDone = false;

  // 重开一局，保证可复现
  const r = await fetch(BASE + '/api/game/reset', { method: 'POST' });
  if (!r.ok) throw new Error('reset failed');

  while (Date.now() - t0 < TIMEOUT_MS) {
    const s = await getState();

    if (s.handNo && !seenHands.has(s.handNo)) {
      seenHands.add(s.handNo);
      if (seenHands.size === 1) stack0Start = s.seats[0].stack;
      console.log(`— hand #${s.handNo} starts (pot ${s.pot})`);
    }
    if (s.handNo) {
      boardMax.set(s.handNo, Math.max(boardMax.get(s.handNo) || 0, s.board.length));
      if (s.pot > 40) sawPot = true;
    }
    if (s.status === 'done' && s.result && !s.result.uncontested && !doneHands.has(s.handNo)) {
      doneHands.add(s.handNo);
      showdowns++;
    }
    if (s.status === 'done' && s.handNo !== lastHandNo) {
      lastHandNo = s.handNo;
      stack0End = s.seats[0].stack;
      if (stack0Start != null && stack0End !== stack0Start) stackDeltaObserved = true;
      console.log(`  hand #${s.handNo} settled · winners: ${s.result.winners.map((w) => `seat${w.seat}+${w.amount}`).join(', ') || '—'} · my stack ${s.seats[0].stack}`);
      if (seenHands.size >= HANDS_TARGET + 1) break; // 第 4 手开出来即证明自动续手
    }

    // 非法动作必须被拒（每局测一次：轮不到你时抢行动）
    if (!illegalCheckDone && s.status === 'betting' && s.current !== 0 && s.handNo) {
      const rej = await act('raise', 1000);
      if (rej.status === 400) { rejections++; illegalCheckDone = true; }
      else errors.push('illegal action accepted: ' + JSON.stringify(rej.body));
      await sleep(200);
      continue;
    }

    if (s.you && s.you.legal && s.you.legal.canAct) {
      const L = s.you.legal;
      let resp;
      if (L.canRaise && Math.random() < 0.12) {
        const to = Math.min(L.maxRaiseTo, L.minRaiseTo + Math.round(Math.random() * 8 + 2) * 20);
        resp = await act('raise', to);
        raises++;
        console.log(`  you RAISE to ${to}`);
      } else if (L.canCheck) {
        resp = await act('check');
        console.log('  you check');
      } else {
        resp = await act('call');
        console.log(`  you call ${L.callAmount}`);
      }
      if (resp.status !== 200) errors.push('my action rejected: ' + JSON.stringify(resp.body));
      else myActs++;
      continue;
    }
    await sleep(300);
  }

  const maxBoard = Math.max(...boardMax.values());
  console.log('\n========== server E2E summary ==========');
  console.log(`hands seen: ${seenHands.size}, my actions: ${myActs} (raises ${raises}), showdowns: ${showdowns}`);
  console.log(`max board cards: ${maxBoard}, pot seen: ${sawPot}, illegal rejected: ${rejections}`);
  console.log(`log tail: ${(await getState()).log.slice(-5).map((l) => l.text).join(' | ')}`);

  const fail = [];
  if (seenHands.size < HANDS_TARGET + 1) fail.push(`ran only ${seenHands.size} hands`);
  if (maxBoard < 5) fail.push('never reached river (5 board cards)');
  if (!sawPot) fail.push('pot never grew');
  if (showdowns < 1) fail.push('no showdown observed');
  if (myActs < 4) fail.push('too few human actions');
  if (rejections < 1) fail.push('illegal action was not rejected');
  if (errors.length) fail.push('errors: ' + errors.join(' ; '));

  if (fail.length) {
    console.error('FAIL:\n  - ' + fail.join('\n  - '));
    process.exit(1);
  }
  console.log('SERVER GAME E2E PASSED');
  process.exit(0);
})().catch((e) => { console.error('E2E crashed:', e); process.exit(1); });
