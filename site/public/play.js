/* ProofPlay · /play — playable table client（轮询 + 差量渲染 + ANIM-1/2/3 动效） */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fmt = (n) => n.toLocaleString('en-US');

  /* ---------- 布局常量（与设计稿一致：9 席百分比锚点） ---------- */
  const POS = [
    { x: 50, y: 90 },  // 0 · you
    { x: 26, y: 88 },
    { x: 4, y: 48 },
    { x: 24, y: 10 },
    { x: 50, y: 4.5 },
    { x: 76, y: 10 },
    { x: 96, y: 34 },
    { x: 96, y: 66 },
    { x: 74, y: 88 },
  ];
  const toward = (p, fx, fy, k) => ({ x: p.x + (fx - p.x) * k, y: p.y + (fy - p.y) * k });
  const betPos = (p) => toward(p, 50, 42, 0.34);
  const dealerPos = (p) => toward(p, 50, 42, 0.17);

  /* ---------- state ---------- */
  let state = null;
  let lastV = -1;
  let lastBoardKey = '';
  let lastHandNo = null;
  let raiseValue = 0;
  const seatEls = new Map(); // seat → { root, refs }

  /* ---------- helpers ---------- */
  function chipVar(amount) {
    if (amount >= 1000) return ['var(--chip-1000)', 'var(--chip-1000-light)', 'var(--chip-1000-dark)'];
    if (amount >= 500) return ['var(--chip-500)', 'var(--chip-500-light)', 'var(--chip-500-dark)'];
    return ['var(--chip-ink)', 'var(--chip-ink-light)', 'var(--chip-ink-dark)'];
  }
  function chipLabel(amount) {
    return amount >= 1000 ? (Math.round(amount / 100) / 10).toFixed(1).replace(/\.0$/, '') + 'k' : String(amount);
  }
  function stackHTML(amount) {
    const [c, cl, cd] = chipVar(amount);
    return `<span class="stack3" style="--c:${c};--c-light:${cl};--c-dark:${cd}">` +
      `<span class="layer" style="bottom:0"></span><span class="layer" style="bottom:5px"></span>` +
      `<span class="top" style="bottom:10px">${chipLabel(amount)}</span></span>`;
  }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }
  function renderCardsInto(el, spec, animateFrom) {
    if (!window.pips) return;
    window.pips.renderCards(el, spec);
    if (!reducedMotion && animateFrom != null) {
      [...el.children].slice(animateFrom).forEach((card, i) => {
        card.style.animationDelay = (i * 70) + 'ms';
        card.classList.add('anim-deal');
      });
    }
  }

  /* ---------- seats ---------- */
  function buildSeat(seat) {
    const root = document.createElement('div');
    root.className = 'plate';
    root.style.left = POS[seat].x + '%';
    root.style.top = POS[seat].y + '%';
    root.dataset.seat = seat;
    $('seats').appendChild(root);
    const entry = { root };
    seatEls.set(seat, entry);
    return entry;
  }

  function updateSeat(s) {
    const el = seatEls.get(s.seat) || buildSeat(s.seat);
    const r = el.root;
    if (s.name === 'empty') { r.style.display = 'none'; return; }
    r.style.display = '';

    const showCards = s.cards && !s.folded;
    const revealed = showCards && s.cards[0] !== 'back';
    const posTag = state.button === s.seat ? ' · <span class="pos">BTN</span>' : '';

    let lead = '';
    if (showCards && revealed) {
      lead = `<span class="mini-cards">${window.pips ? window.pips.cardHTML(s.cards[0]) + window.pips.cardHTML(s.cards[1]) : ''}</span>`;
    } else if (showCards) {
      lead = `<span class="cbacks"><span class="cback"></span><span class="cback"></span></span>`;
    } else {
      lead = `<span class="ava"><img src="/avatars/${esc(s.avatar || 'ENTJ')}.svg" alt=""></span>`;
    }

    let sub = '';
    if (revealed && !s.isWinner) sub = `<span class="st">${esc(s.handName || '')}</span>`;
    else sub = `<span class="st">stack <b>${fmt(s.stack)}</b></span>`;

    let badge = '';
    if (s.isWinner && s.won > 0) {
      badge = `<span class="won">+${fmt(s.won)}</span><span class="act act--win anim-seal">WINNER</span>`;
    } else if (s.lastAction && !s.acting) {
      const a = s.lastAction;
      const cls = a.startsWith('RAISE') || a.startsWith('BET') || a.startsWith('ALL-IN') ? 'act--raise'
        : a.startsWith('FOLD') ? 'act--fold'
        : a.startsWith('SB') || a.startsWith('BB') ? 'act--blind'
        : 'act--call';
      badge = `<span class="act ${cls}">${esc(a)}</span>`;
    } else if (s.acting && !s.isYou) {
      badge = `<span class="act act--think">THINKING…</span>`;
    }

    const timer = (s.acting && s.isYou && state && state.you && state.you.deadline > 0)
      ? `<span class="secs" id="secs">${Math.max(0, Math.ceil(youTimer.remain / 1000))}</span><span class="timer" id="ring"></span>`
      : '';

    r.innerHTML = timer + lead +
      `<span class="who"><span class="nm">${esc(s.name)}${posTag}</span>${sub}</span>` + badge;

    r.classList.toggle('plate--you', s.isYou);
    r.classList.toggle('plate--folded', s.folded);
    r.classList.toggle('plate--acting', s.acting && !s.isWinner);
    r.classList.toggle('plate--win', s.isWinner);
  }

  /* ---------- bets / pot / board / dealer ---------- */
  function renderBets(seats) {
    const wrap = $('bets');
    wrap.textContent = '';
    for (const s of seats) {
      if (!s.bet || s.folded) continue;
      const b = document.createElement('div');
      b.className = 'bet' + (reducedMotion ? '' : ' anim-chip');
      const p = betPos(POS[s.seat]);
      b.style.left = p.x + '%';
      b.style.top = p.y + '%';
      b.innerHTML = stackHTML(s.bet) + `<span class="amt">${fmt(s.bet)}</span>`;
      wrap.appendChild(b);
    }
  }

  function renderBoard(board) {
    const key = board.join(',');
    if (key === lastBoardKey) return;
    const prev = lastBoardKey ? lastBoardKey.split(',') : [];
    const el = $('board');
    renderCardsInto(el, key || ' ', key ? prev.length : null);
    lastBoardKey = key;
    if (key) el.style.display = 'flex';
    else el.style.display = 'none';
  }

  function renderDealer(button) {
    const el = $('dealer-btn');
    if (button == null) { el.style.display = 'none'; return; }
    const p = dealerPos(POS[button]);
    el.style.left = p.x + '%';
    el.style.top = p.y + '%';
    el.style.display = 'grid';
  }

  function renderPot() {
    const pot = state.pot;
    const amtEl = $('pot-amt');
    const labelEl = $('pot-label');
    const plaque = $('pot-plaque');
    const result = state.result;
    const winMode = state.status === 'done' && result && result.winners.length;
    if (winMode) {
      const names = [...new Set(result.winners.map((w) => w.seat))]
        .map((s) => (s === 0 ? 'you' : state.seats[s].name));
      labelEl.textContent = 'POT → ' + names.join(' & ').toUpperCase();
    } else {
      labelEl.textContent = 'POT';
    }
    amtEl.textContent = fmt(pot);
    plaque.classList.toggle('pot-win', !!winMode);
    const wrap = $('pot-wrap');
    const existing = wrap.querySelector('.stack3');
    if (pot > 0 && !winMode && !existing) wrap.insertAdjacentHTML('afterbegin', stackHTML(Math.min(pot, 2000)));
    else if ((pot <= 0 || winMode) && existing) existing.remove();
  }

  /* ---------- action bar ---------- */
  const btnFold = $('btn-fold'), btnCall = $('btn-call'), btnRaise = $('btn-raise');
  const slider = $('raise-slider'), raiseAmt = $('raise-amt'), raiseGrp = $('raise-grp'), quick = $('quick-chips');
  let legalNow = null;

  function setNote(html) { $('wait-note').innerHTML = html; $('wait-note').style.display = 'block'; }
  function hideNote() { $('wait-note').style.display = 'none'; }

  function syncSlider() {
    const v = Number(slider.value);
    raiseValue = v;
    raiseAmt.textContent = fmt(v);
    const pct = legalNow && legalNow.maxRaiseTo > legalNow.minRaiseTo
      ? ((v - legalNow.minRaiseTo) / (legalNow.maxRaiseTo - legalNow.minRaiseTo)) * 100 : 0;
    slider.style.setProperty('--fill', pct + '%');
    btnRaise.textContent = v >= legalNow.maxRaiseTo ? 'All-in ' + fmt(v) : 'Raise to ' + fmt(v);
  }

  function renderAbar() {
    const you = state.you;
    const canAct = !!(you && you.legal && you.legal.canAct);
    legalNow = canAct ? you.legal : null;

    // 手牌标签
    const label = $('hand-label');
    label.textContent = you && you.handName ? you.handName.toUpperCase() : 'SITTING…';

    // 你的底牌
    const holeEl = $('hole-cards');
    const key = you && you.cards ? you.cards.join(',') : '';
    if (holeEl.dataset.key !== key) {
      holeEl.dataset.key = key;
      if (key) renderCardsInto(holeEl, key, 0);
      else holeEl.textContent = '';
    }

    if (canAct) {
      hideNote();
      const L = you.legal;
      const youStack = minStack();
      btnFold.disabled = false;
      btnCall.disabled = false;
      btnCall.textContent = L.canCheck ? 'Check'
        : (L.callAmount >= youStack ? `Call ${fmt(L.callAmount)} · all-in` : `Call ${fmt(L.callAmount)}`);
      if (L.canRaise) {
        raiseGrp.style.display = 'flex';
        btnRaise.disabled = false;
        const min = L.minRaiseTo, max = L.maxRaiseTo;
        slider.min = min; slider.max = max; slider.step = 10;
        if (Number(slider.value) < min || Number(slider.value) > max || slider.dataset.mid !== state.v + '') {
          slider.value = Math.min(max, Math.round(Math.max(min, (state.pot * 0.66)) / 10) * 10);
          slider.dataset.mid = state.v;
        }
        syncSlider();
        // quick chips: min / ½ pot / pot / all-in
        const potNow = state.pot;
        const opts = [
          ['min', min],
          ['½ pot', Math.round(Math.max(min, potNow * 0.5) / 10) * 10],
          ['pot', Math.round(Math.max(min, potNow) / 10) * 10],
          ['all-in', max],
        ];
        const seen = new Set();
        quick.textContent = '';
        for (const [t, v] of opts) {
          const vv = Math.min(max, Math.max(min, v));
          if (seen.has(vv)) continue;
          seen.add(vv);
          const b = document.createElement('button');
          b.type = 'button';
          b.textContent = t;
          b.addEventListener('click', () => { slider.value = vv; syncSlider(); });
          quick.appendChild(b);
        }
      } else {
        raiseGrp.style.display = 'none';
        btnRaise.disabled = true;
      }
    } else {
      btnFold.disabled = true; btnCall.disabled = true; btnRaise.disabled = true;
      raiseGrp.style.display = 'none';
      if (mode === 'real' && state && !state.seated && state.available) {
        // 真桌未入座：给「Take a seat」CTA
        sitBtn.textContent = `Take a seat · ${fmt(state.minBuyIn || 1000)} chips`;
        const grp = document.querySelector('.abar .act-grp');
        if (grp && !sitBtn.isConnected) grp.prepend(sitBtn);
        setNote(`Live table ${state.tableName ? '“' + esc(state.tableName) + '”' : ''} — mental-poker protocol · blinds ${state.smallBlind ?? '?'}/${state.bigBlind ?? '?'}`);
      } else {
        sitBtn.remove();
        setNote(waitNoteText());
      }
    }
  }

  function minStack() {
    if (!state) return Infinity;
    if (state.you && state.you.seat != null) {
      const me = state.seats[state.you.seat];
      return me ? me.stack : Infinity;
    }
    const you = state.seats && state.seats[0];
    return you ? you.stack : Infinity;
  }

  function waitNoteText() {
    if (!state) return 'Connecting…';
    if (mode === 'real') {
      if (state.status === 'done') {
        const w = state.result && state.result.winners;
        if (w && w.some((x) => x.seat === (state.you && state.you.seat))) return '<b>You won the pot</b> — next hand soon…';
        return 'Showdown — next hand soon…';
      }
      if (state.status === 'idle') return state.seated ? 'Waiting for the next hand…' : 'Waiting for a seat…';
      if (state.you && state.you.folded) return 'You folded this hand — waiting for the table…';
      if (state.status === 'streetDone') return 'Collecting bets — dealing next street…';
      if (state.current != null) {
        const n = state.current === (state.you && state.you.seat) ? 'you' : (state.seats[state.current] && state.seats[state.current].name) || '…';
        return n === 'you' ? '' : `Waiting for <b>${esc(n)}</b>…`;
      }
      return 'Waiting…';
    }
    if (state.status === 'idle' || !state.handNo) return `Next hand in ${Math.ceil(state.nextHandIn / 1000)}s…`;
    if (state.status === 'done') {
      if (state.result && state.result.winners.some((w) => w.seat === 0)) return '<b>You won the pot</b> — next hand soon…';
      return 'Showdown — next hand soon…';
    }
    if (state.you && state.you.folded) return 'You folded this hand — waiting for the table…';
    if (state.status === 'streetDone') return 'Collecting bets — dealing next street…';
    if (state.current != null) {
      const n = state.current === 0 ? 'you' : state.seats[state.current].name;
      return n === 'you' ? '' : `Waiting for <b>${esc(n)}</b>…`;
    }
    return 'Waiting…';
  }

  /* ---------- log ticker ---------- */
  function renderLog() {
    const el = $('log');
    const items = (state.log || []).slice(-4);
    el.innerHTML = items.map((l, i) => {
      const txt = esc(l.text).replace(/^(you|showdown)/, '<b>$1</b>');
      const hl = /wins|takes the pot|showdown|You won/.test(l.text) ? ' hl' : '';
      return `<span class="ll${hl}"${i === items.length - 1 ? ' style="color:var(--ink)"' : ''}>${txt}</span>`;
    }).join('');
  }

  /* ---------- timer（ANIM-1：12 点锚点 · 剩余弧顺时针消耗 · violet→tangerine→red） ---------- */
  const youTimer = { total: 0, remain: 0 };
  setInterval(() => {
    if (!state || !state.you) return;
    const shouldRing = state.you.deadline > 0 && state.you.legal && state.you.legal.canAct;
    const hasRing = !!$('ring');
    if (shouldRing !== hasRing) updateSeat(state.seats[0]); // 挂载/卸载计时环
    if (!shouldRing) { youTimer.total = 0; return; }
    const total = 16000; // ANIM-1：15s 环 + 1s 宽限
    const remain = Math.max(0, state.you.deadline - Date.now());
    youTimer.total = total;
    youTimer.remain = remain;
    const ring = $('ring'), secs = $('secs');
    if (!ring) return;
    const p = (remain / total) * 100;
    const c = remain <= 3000 ? '#E5484D' : remain <= 8000 ? 'var(--tangerine)' : 'var(--violet)';
    ring.style.setProperty('--p', p.toFixed(1));
    ring.style.setProperty('--tc', c);
    if (secs) { secs.textContent = Math.max(0, Math.ceil(remain / 1000)); secs.style.background = c; }
    if (remain <= 0) youTimer.total = 0;
  }, 150);

  /* ---------- render all ---------- */
  function renderAll() {
    if (!state) return;
    setModeBadge(mode === 'real');
    $('chip-hand').textContent = state.handNo ? '#' + state.handNo : '—';
    const newHand = state.handNo !== lastHandNo;
    renderBoard(state.board);
    renderPot();
    renderBets(state.seats);
    renderDealer(state.handNo ? state.button : null);
    state.seats.forEach(updateSeat);
    renderAbar();
    renderLog();

    // 摊牌横幅
    const banner = $('hand-banner');
    if (state.status === 'done' && state.result && state.result.winners.length) {
      const ws = state.result.winners;
      const seat0 = ws.find((w) => w.seat === 0);
      const totalWon = ws.reduce((s, w) => s + w.amount, 0);
      const name = ws.some((w) => w.seat === 0) ? 'YOU WIN' : ws[0].seat != null && ws.length === 1
        ? state.seats[ws[0].seat].name.toUpperCase() + ' WINS' : 'SPLIT POT';
      const handTxt = ws[0].name ? ' · ' + ws[0].name.toUpperCase() : '';
      banner.textContent = `${name} +${fmt(seat0 ? seat0.amount : totalWon)}${handTxt}`;
      banner.style.display = 'inline-block';
      banner.classList.toggle('anim-seal', !reducedMotion);
    } else {
      banner.style.display = 'none';
    }

    if (newHand) lastHandNo = state.handNo;
    lastV = state.v;
  }

  /* ---------- polling ---------- */
  /* ---------- polling（真桌优先，texas 不可达时回退演示桌） ---------- */
  let mode = 'real'; // 'real' | 'demo'

  async function fetchState() {
    if (mode === 'real') {
      try {
        const res = await fetch('/api/realtable/state', { cache: 'no-store' });
        const s = await res.json();
        if (s.available) return s;
        mode = 'demo';
        setModeBadge(false);
      } catch (_) { /* fall through to demo */ }
    }
    const res = await fetch('/api/game/state', { cache: 'no-store' });
    return res.json();
  }

  function setModeBadge(real) {
    const b = $('mode-badge');
    if (!b) return;
    b.textContent = real ? 'REAL · texas' : 'DEMO';
    b.classList.toggle('is-demo', !real);
    if (real) {
      $('tbl-name').textContent = state.tableName || 'Table 1';
      $('tbl-meta').textContent = `NO-LIMIT HOLD’EM · MENTAL-POKER · ${state.seats.filter((s) => s.name !== 'empty').length}-HANDED · PLAY CHIPS · DEV`;
      $('chip-blinds').textContent = `${state.smallBlind ?? 10} / ${state.bigBlind ?? 20}`;
    } else {
      $('tbl-name').textContent = 'Emerald Table 7';
      $('tbl-meta').textContent = 'NO-LIMIT HOLD’EM · BLINDS 10/20 · 9-MAX · PLAY CHIPS · NO CHAIN';
      $('chip-blinds').textContent = '10 / 20';
    }
  }

  async function poll() {
    try {
      const next = await fetchState();
      const first = mode === 'real' && state === null;
      state = next;
      if (first || state.mode !== 'real') setModeBadge(mode === 'real');
      if (next.v !== lastV) renderAll();
    } catch (err) {
      console.error('[play] poll/render failed:', err);
      setNote('Connection lost — retrying…');
    }
  }

  /* ---------- actions ---------- */
  async function send(action, to) {
    [btnFold, btnCall, btnRaise].forEach((b) => { b.disabled = true; });
    try {
      const url = mode === 'real' ? '/api/realtable/action' : '/api/game/action';
      const body = mode === 'real' ? { action, amount: to } : { action, to };
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setNote(`Action rejected — ${esc(err.message || err.error || 'try again')}`);
      }
    } catch (_) {
      setNote('Connection hiccup — retry…');
    }
    await poll();
  }

  /* ---------- 入座（真桌未坐时） ---------- */
  async function sitDown() {
    setNote('Taking a seat…');
    try {
      await fetch('/api/realtable/sit', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount: state && state.minBuyIn }),
      });
    } catch (_) { /* 下一次轮询会反映座位状态 */ }
    await poll();
  }
  const sitBtn = document.createElement('button');
  sitBtn.className = 'sit-cta';
  sitBtn.type = 'button';
  sitBtn.addEventListener('click', sitDown);

  btnFold.addEventListener('click', () => send('fold'));
  btnCall.addEventListener('click', () => send(legalNow && legalNow.canCheck ? 'check' : 'call'));
  btnRaise.addEventListener('click', () => send('raise', raiseValue));
  slider.addEventListener('input', syncSlider);

  /* ---------- stage scale（宽高双向适配，保证一屏放下 桌 + 行动条） ---------- */
  function fit() {
    const root = document.querySelector('.play-root');
    const availW = root.clientWidth - 8;
    const availH = window.innerHeight - 330; // tbar 68 + abar ~150 + log/padding
    const s = Math.max(0.35, Math.min(1, availW / 1240, availH / 700));
    const scaler = $('stage-scaler');
    scaler.style.transform = `translateX(-50%) scale(${s})`;
    scaler.style.height = (700 * s) + 'px';
  }
  window.addEventListener('resize', fit);

  /* ---------- boot ---------- */
  fit();
  poll();
  (function loop() { setTimeout(() => { poll().then(loop); }, 450); })(); // 链式轮询，避免后台节流堆积
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
})();
