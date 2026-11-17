#!/usr/bin/env node
/**
 * ProofPlay site server — zero dependencies.
 *
 * 快速开发服务器：静态页面 + 演示 API。
 * 真实产品里 /api/* 应替换为 texas 服务的网关接口；这里的牌桌/证明数据为内存 mock，
 * 用于驱动页面（live tables、recent proofs、浏览器验证流程）。
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { GameManager, START_STACK } = require('./game/driver');
const { TexasAgent } = require('./game/texas-agent');

const PORT = Number(process.env.PORT || 8787);
const ROOT = path.join(__dirname, 'public');
const STARTED_AT = Date.now();
const game = new GameManager(); // 演示桌（texas 不可达时的回退）
const realtable = { agent: null, booted: false, error: null }; // 真桌（texas dev 模式）

// 真桌 agent 的后台任务（重连/补坐）不允许打崩站点进程：记日志继续
process.on('unhandledRejection', (reason) => {
  console.error('[realtable] unhandled rejection:', reason && reason.message ? reason.message : reason);
});

/** 真桌 agent 自举（可重试）：登录 → faucet → 连接 → 入座（min buy-in）→ 注 2 bot */
let realtableBooting = false;
async function bootRealTable() {
  if (realtableBooting || realtable.booted) return;
  realtableBooting = true;
  try {
    const agent = new TexasAgent({ url: process.env.TEXAS_URL || 'http://127.0.0.1:9001' });
    realtable.agent = agent;
    if (!(await agent.init())) { realtable.error = 'wasm unavailable'; return; }
    if (!(await agent.login())) { realtable.error = 'login failed'; return; }
    await agent.faucet();
    agent.connect();
    realtable.booted = true;
    realtable.error = null;
    // 等第一份桌快照 → 自动入座 + 补 bot（让 /play 打开即可玩）
    for (let i = 0; i < 20 && !agent.table; i++) await new Promise((r) => setTimeout(r, 500));
    if (!agent.table) { realtable.error = 'no table snapshot'; return; }
    if (!agent.seated) {
      const taken = new Set(Object.values(agent.table.seats || {}).filter((s) => s.player).map((s) => s.id));
      let seat = 1;
      while (taken.has(seat) && seat < 9) seat++;
      const minBuy = agent.table.minBuyIn || agent.table.bigBlind * 10 || 1000;
      const sit = await agent.sit(seat, minBuy);
      agent.pushLog(`sit down: ${sit.msg}`);
      await new Promise((r) => setTimeout(r, 1500));
      const snap = agent.snapshot();
      const seated = snap.seats.filter((s) => s.name !== 'empty').length;
      if (seated < 3) await agent.addBots(2);
    }
  } catch (err) {
    realtable.error = err.message;
    console.error('[realtable] boot failed:', err.message);
  } finally {
    realtableBooting = false;
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

/* ------------------------------------------------------------------ */
/* demo data                                                           */
/* ------------------------------------------------------------------ */

const TABLES = [
  { id: 'emerald-7', name: 'Emerald 7', stakes: '10/20', format: 'NO-LIMIT · 9-MAX', seats: 7, capacity: 9, pot: 1240, proofs: [24, 24] },
  { id: 'obsidian-2', name: 'Obsidian 2', stakes: '50/100', format: 'NO-LIMIT · 9-MAX', seats: 5, capacity: 9, pot: 6780, proofs: [17, 17] },
  { id: 'chalkline-4', name: 'Chalkline 4', stakes: '25/50', format: 'NO-LIMIT · 6-MAX', seats: 4, capacity: 6, pot: 990, proofs: [31, 31] },
  { id: 'beginners-luck', name: "Beginner's Luck", stakes: '10/20', format: 'NO-LIMIT · 9-MAX · play chips', seats: 8, capacity: 9, pot: 360, proofs: [12, 12] },
];

/** 轻微抖动营造「live」感：以 5s 桶为种子，保证同桶稳定、跨桶变化 */
function bucket() {
  return Math.floor(Date.now() / 5000);
}

function rng(seed, i) {
  const x = Math.sin(seed * 9301 + i * 49297) * 233280;
  return x - Math.floor(x);
}

function liveTables() {
  const b = bucket();
  return TABLES.map((t, i) => {
    const drift = Math.floor(rng(b, i) * 3) - 1; // -1..1
    const seats = Math.max(1, Math.min(t.capacity, t.seats + (drift === 1 ? 1 : drift === -1 ? -1 : 0)));
    const pot = Math.max(120, t.pot + Math.floor(rng(b, i + 7) * 400));
    const total = t.proofs[1] + Math.max(0, drift);
    return { ...t, seats, pot, proofs: [total, total] };
  });
}

const HAND_4821 = {
  id: '4821',
  board: ['7♦', '8♣', '9♣', '10♥', 'J♠'],
  winner: { seat: 4, description: 'straight, jack high' },
  pot: 1480,
  checks: [
    { event: 'shuffle', label: 'shuffle σ-proof', hash: '0x8f3a91…4c2e', status: 'valid' },
    { event: 'deal', label: 'deal commitments (10 cards)', hash: '0x92be44…981a', status: 'match' },
    { event: 'reveal', label: 'reveal DLEQ (10 cards)', hash: '0x41cc08…3d77', status: 'valid' },
    { event: 'settle', label: 'settle derivation', hash: '0xd07e2b…5f10', status: 'match' },
    { event: 'anchor', label: 'batch anchor → Monad · block 48,192,113', hash: '0x55a1c3…8e6b', status: 'confirmed' },
  ],
};

function hashSlice(seed) {
  let h = '';
  let x = seed >>> 0;
  for (let i = 0; i < 6; i++) {
    x = (x * 1664525 + 1013904223) >>> 0;
    h += x.toString(16).padStart(8, '0');
  }
  return '0x' + h.slice(0, 6) + '…' + h.slice(-4);
}

const EVENT_KINDS = ['Shuffle', 'Deal', 'Reveal', 'Settle', 'Batch → Monad'];
function recentProofs(n = 14) {
  const b = bucket();
  return Array.from({ length: n }, (_, i) => ({
    kind: EVENT_KINDS[i % EVENT_KINDS.length],
    hash: hashSlice(b * 31 + i),
    at: Date.now() - i * 2400,
  }));
}

/* ------------------------------------------------------------------ */
/* responses                                                           */
/* ------------------------------------------------------------------ */

function json(res, status, body) {
  const payload = JSON.stringify(body, null, 2) + '\n';
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
  });
  res.end(payload);
}

function api(req, res, pathname) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type',
    });
    return res.end();
  }

  if (req.method === 'GET' && pathname === '/api/health') {
    return json(res, 200, {
      ok: true,
      service: 'proofplay-site',
      uptimeSeconds: Math.round((Date.now() - STARTED_AT) / 1000),
    });
  }

  if (req.method === 'GET' && pathname === '/api/tables') {
    return json(res, 200, { updatedAt: new Date().toISOString(), tables: liveTables() });
  }

  if (req.method === 'GET' && pathname === '/api/proofs/recent') {
    return json(res, 200, { events: recentProofs() });
  }

  const handMatch = pathname.match(/^\/api\/hand\/([A-Za-z0-9_-]+)$/);
  if (req.method === 'GET' && handMatch) {
    if (handMatch[1] !== HAND_4821.id) {
      return json(res, 404, { error: 'hand_not_found', handId: handMatch[1] });
    }
    return json(res, 200, { hand: HAND_4821 });
  }

  const verifyMatch = pathname.match(/^\/api\/verify\/([A-Za-z0-9_-]+)$/);
  if (req.method === 'POST' && verifyMatch) {
    if (verifyMatch[1] !== HAND_4821.id) {
      return json(res, 404, { error: 'hand_not_found', handId: verifyMatch[1] });
    }
    /* 演示用：真实产品里由 client-wasm 在浏览器内验证，这里返回结构一致的模拟结果 */
    return json(res, 200, {
      ok: true,
      handId: HAND_4821.id,
      ms: 83,
      verifiedAt: new Date().toISOString(),
      checks: HAND_4821.checks,
    });
  }

  /* ---------------- playable table（不上链，真实德州流程） ---------------- */

  if (req.method === 'GET' && pathname === '/api/game/state') {
    return json(res, 200, game.stateView());
  }

  /* ---------------- 真桌（texas dev 模式，mental-poker 协议） ---------------- */

  if (req.method === 'GET' && pathname === '/api/realtable/state') {
    const a = realtable.agent;
    if (!a || !realtable.booted) {
      return json(res, 200, { mode: 'real', available: false, error: realtable.error || 'not booted' });
    }
    const snap = a.snapshot();
    snap.available = true;
    return json(res, 200, snap);
  }

  if (req.method === 'POST' && pathname === '/api/realtable/action') {
    const a = realtable.agent;
    if (!a || !realtable.booted) return json(res, 503, { error: 'realtable_offline' });
    return readBody(req, (body) => {
      if (body.__bad) return json(res, 400, { error: 'bad_json' });
      const { action, to, amount } = body;
      if (!['fold', 'check', 'call', 'raise'].includes(action)) {
        return json(res, 400, { error: 'bad_action', message: 'action must be fold|check|call|raise' });
      }
      const amt = typeof amount === 'number' ? amount : (typeof to === 'number' ? to : 0);
      const r = a.act(action, amt);
      return r.ok ? json(res, 200, r) : json(res, 400, r);
    });
  }

  if (req.method === 'POST' && pathname === '/api/realtable/sit') {
    const a = realtable.agent;
    if (!a || !realtable.booted) return json(res, 503, { error: 'realtable_offline' });
    return readBody(req, async (body) => {
      if (body.__bad) return json(res, 400, { error: 'bad_json' });
      const taken = new Set(Object.values((a.table && a.table.seats) || {}).filter((s) => s.player).map((s) => s.id));
      let seat = Number(body.seatId);
      if (!seat || taken.has(seat)) { seat = 1; while (taken.has(seat) && seat < 9) seat++; }
      const amount = Number(body.amount) || (a.table && a.table.minBuyIn) || 1000;
      const r = await a.sit(seat, amount);
      return r.ok ? json(res, 200, { ...r, seat, amount }) : json(res, 400, r);
    });
  }

  if (req.method === 'POST' && pathname === '/api/realtable/bots') {
    const a = realtable.agent;
    if (!a || !realtable.booted) return json(res, 503, { error: 'realtable_offline' });
    return readBody(req, async (body) => {
      const count = Number(body.count) || 2;
      const added = await a.addBots(count);
      return json(res, 200, { added });
    });
  }

  if (req.method === 'POST' && pathname === '/api/game/action') {
    return readBody(req, (body) => {
      if (body.__bad) return json(res, 400, { error: 'bad_json' });
      try {
        const { action, to } = body;
        if (!['fold', 'check', 'call', 'raise'].includes(action)) {
          return json(res, 400, { error: 'bad_action', message: 'action must be fold|check|call|raise' });
        }
        const result = game.humanAct(action, typeof to === 'number' ? to : undefined);
        return json(res, 200, result);
      } catch (err) {
        return json(res, err && err.code ? 400 : 500, { error: err.code || 'internal', message: err.message });
      }
    });
  }

  if (req.method === 'POST' && pathname === '/api/game/reset') {
    game.reset();
    return json(res, 200, { ok: true, startStack: START_STACK, state: game.stateView() });
  }

  return json(res, 404, { error: 'unknown_endpoint', path: pathname });
}

/** 读取并解析 JSON body（上限 16KB；解析失败给 {__bad:true}，只回调一次） */
function readBody(req, cb) {
  let data = '';
  let over = false;
  req.on('data', (chunk) => {
    data += chunk;
    if (data.length > 16384) { over = true; req.destroy(); }
  });
  req.on('end', () => {
    if (over) return;
    if (!data) return cb({});
    let parsed;
    try { parsed = JSON.parse(data); } catch (_) { parsed = { __bad: true }; }
    cb(parsed);
  });
}

/* ------------------------------------------------------------------ */
/* static                                                              */
/* ------------------------------------------------------------------ */

const PAGES = new Set(['/', '/index', '/games', '/fairness', '/protocol', '/play']);

function safePath(pathname) {
  const decoded = decodeURIComponent(pathname.split('?')[0]);
  const joined = path.normalize(path.join(ROOT, decoded));
  if (!joined.startsWith(ROOT)) return null;
  return joined;
}

function cacheControl(ext) {
  if (ext === '.woff2' || ext === '.svg' || ext === '.png') return 'public, max-age=31536000, immutable';
  if (ext === '.css' || ext === '.js') return 'public, max-age=3600';
  return 'no-cache';
}

function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' });
    return res.end();
  }

  let filePath = safePath(pathname);
  if (!filePath) {
    res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end('Bad request');
  }

  if (PAGES.has(pathname.replace(/\/$/, '') || '/')) {
    const base = pathname.replace(/\/$/, '');
    filePath = path.join(ROOT, base === '' || base === '/index' ? 'index.html' : base.slice(1) + '.html');
  }

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(
        '<!doctype html><meta charset="utf-8"><title>Not found — ProofPlay</title>' +
        '<body style="font-family:system-ui;padding:48px"><h1>404</h1>' +
        '<p>This page does not exist. <a href="/">Back to ProofPlay</a>.</p>'
      );
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': cacheControl(ext),
      'content-length': stat.size,
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

/* ------------------------------------------------------------------ */

const server = http.createServer((req, res) => {
  try {
    const { pathname } = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (pathname.startsWith('/api/')) return api(req, res, pathname);
    return serveStatic(req, res, pathname);
  } catch (err) {
    console.error('request failed:', err);
    if (!res.headersSent) {
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'internal', message: err.message }) + '\n');
    } else {
      res.end();
    }
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`ProofPlay site → http://127.0.0.1:${PORT}`);
  console.log('Pages: / · /games · /fairness · /protocol · /play');
  console.log('API: /api/health · /api/tables · /api/proofs/recent · /api/hand/4821 · POST /api/verify/4821');
  console.log('Game: GET /api/game/state · POST /api/game/action · POST /api/game/reset (demo fallback)');
  console.log('Real: GET /api/realtable/state · POST /api/realtable/action|sit|bots (texas dev)');
  bootRealTable().catch(() => {});
  // texas 暂时不可达时自愈：每 15s 重试一次自举（socket 重连由 agent 自理）
  setInterval(() => { if (!realtable.booted) bootRealTable().catch(() => {}); }, 15000);
});
