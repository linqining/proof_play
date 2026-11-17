#!/usr/bin/env node
'use strict';
/** 真桌 agent 冒烟：登录 → faucet → 入座 → 加 bot → 参与完整手牌（洗牌/reveal/下注）。 */

const { TexasAgent } = require('../game/texas-agent');

(async () => {
  const agent = new TexasAgent();
  const ok = await agent.init();
  if (!ok) process.exit(1);
  const login = await agent.login();
  if (!login) process.exit(1);
  await agent.faucet();
  agent.connect();
  await new Promise((r) => setTimeout(r, 1500));

  // 入座：seat 1（避开已占的 2/3）
  const sit = await agent.sit(1, 1000);
  console.log('sit:', sit.msg);
  await new Promise((r) => setTimeout(r, 2500));

  // 桌上不足 3 人 → 注入 2 个 bot
  const snap0 = agent.snapshot();
  const seatedCount = snap0.seats.filter((s) => s.name !== 'empty').length;
  if (seatedCount < 3) await agent.addBots(2);

  const t0 = Date.now();
  let acted = 0, raiseDone = false, showdowns = 0, lastHand = null, lastRound = '';
  while (Date.now() - t0 < 120000) {
    await new Promise((r) => setTimeout(r, 500));
    const s = agent.snapshot();
    if (s.handNo && s.handNo !== lastHand) { lastHand = s.handNo; console.log(`— hand ${s.handNo} · hole ${s.you && s.you.cards ? s.you.cards.join('') : '…'}`); }
    if (s.street !== lastRound) { lastRound = s.street; console.log(`  round=${s.street} pot=${s.pot} board=${s.board.join('') || '—'}`); }
    if (s.street === 'showdown') showdowns++;
    if (s.you && s.you.legal && s.you.legal.canAct) {
      const L = s.you.legal;
      let a, amt = 0;
      if (!raiseDone && L.canRaise) { a = 'raise'; amt = Math.min(L.maxRaiseTo, L.minRaiseTo); raiseDone = true; }
      else if (L.canCheck) a = 'check';
      else if (L.callAmount <= 200) a = 'call';
      else a = 'fold';
      const r = agent.act(a, amt);
      acted++;
      console.log(`  you ${a}${a === 'raise' ? ' to ' + amt : ''} → ${r.ok ? 'sent' : r.msg}`);
    }
    if (showdowns >= 2) break;
  }
  const fin = agent.snapshot();
  console.log('\n===== realtable agent summary =====');
  console.log(`connected=${fin.connected} seated=${fin.seated} acted=${acted} showdowns>=${showdowns}`);
  console.log(`stack=${fin.myStack} log tail: ${fin.log.slice(-4).map((l) => l.text).join(' | ')}`);
  const pass = fin.connected && acted >= 2 && showdowns >= 1 && raiseDone;
  console.log(pass ? 'REALTABLE AGENT PASSED' : 'REALTABLE AGENT FAILED');
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error('crash:', e); process.exit(1); });
