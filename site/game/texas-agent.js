'use strict';
/**
 * TexasAgent — /play 真桌接入。
 *
 * 在 Node 侧扮演一名真实玩家：加载 client-wasm（与 React client/ 同一协议实现），
 * 走完整 mental-poker 流程（登录 → 入桌 → SIT_DOWN_V2 → 轮洗牌 join/shuffle →
 * reveal token → 解密自己的底牌 → 签名下注），对手是 texas dev 模式的进程内 bot。
 * 规则与发牌全部由 texas 服务端裁决 —— 本模块只做协议参与与状态转述。
 *
 * 事件：向 /play 转述为 {emit('update')}，snapshot() 输出与演示版 stateView
 * 同形的视图，play.js 渲染层几乎零改动。
 */

const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

const WASM_BG = path.join(__dirname, '..', '..', 'client-wasm', 'pkg', 'client_wasm_bg.wasm');
const WASM_JS = path.join(__dirname, '..', '..', 'client-wasm', 'pkg', 'client_wasm.js');
const SOCKET_IO = path.join(__dirname, '..', '..', 'client', 'node_modules', 'socket.io-client');

/** serde_wasm_bindgen 会把结构体序列化成 Map；字符串 JSON / Map / 对象三态归一 */
function parse(obj) {
  if (typeof obj === 'string') return JSON.parse(obj);
  if (obj instanceof Map) return Object.fromEntries([...obj].map(([k, v]) => [k, parse(v)]));
  if (Array.isArray(obj)) return obj.map(parse);
  if (obj && typeof obj === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(obj)) out[k] = parse(v);
    return out;
  }
  return obj;
}

const pick = (o, ...keys) => { for (const k of keys) if (o && o[k] !== undefined && o[k] !== null) return o[k]; return undefined; };

/** dev 钱包：EVM 会话地址（dev faucet 仅对 0x+40hex 会话铸筹码；auth 免链上验签） */
const DEV_WALLET = '0x706c617900000000000000000000000000000001';

class TexasAgent extends EventEmitter {
  constructor({ url = 'http://127.0.0.1:9001', wallet = DEV_WALLET, tableId = 1 } = {}) {
    super();
    this.url = url;
    this.wallet = wallet;
    this.tableId = tableId;
    this.keys = null;      // WasmClientPlayer
    this.pkHex = null;
    this.token = null;
    this.socket = null;
    this.table = null;     // 最新 ClientTable（camelCase）
    this.holeCards = [];   // 解密后的自己的底牌 ['A♠', …]
    this.handName = null;
    this.seatId = null;
    this.log = [];
    this.connected = false;
    this.seated = false;
    this.myTurn = false;
    this.v = 0;
    this.actionSeq = 0;
    this.revealDedup = null;
    this.busy = { shuffle: false, reveal: false };
    this.roundWinnerSeen = null;
    this.stopped = false;
    this.loadErr = null;
  }

  pushLog(text) {
    this.log.push({ t: Date.now(), text });
    if (this.log.length > 42) this.log.splice(0, this.log.length - 42);
    this.touch();
  }

  touch() { this.v += 1; this.emit('update'); }

  /** 加载 client-wasm 并按钱包派生玩家密钥（与 client/ 同一代码路径） */
  async init() {
    try {
      const mod = await import('file://' + WASM_JS);
      await mod.default(fs.readFileSync(WASM_BG));
      this.keys = mod.WasmClientPlayer.new_with_wallet_address(this.wallet);
      this.pkHex = this.keys.get_pk_hex();
      this.pushLog(`player keys ready · ${this.pkHex.slice(0, 14)}…`);
      return true;
    } catch (err) {
      this.loadErr = err.message;
      console.error('[agent] wasm load failed:', err.message);
      return false;
    }
  }

  async http(method, apiPath, body, withToken) {
    const headers = { 'content-type': 'application/json' };
    if (withToken && this.token) headers['x-auth-token'] = this.token;
    const res = await fetch(this.url + apiPath, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) { /* non-JSON */ }
    return { ok: res.ok, status: res.status, json };
  }

  /** dev 登录：STARKNET_AUTH_STRICT=false 免链上验签，任意签名即可换 JWT */
  async login() {
    const r = await this.http('POST', '/api/auth/wallet', {
      address: this.wallet,
      messageHash: '0x1',
      signature: ['0x1', '0x1'],
    });
    if (!r.ok || !r.json || !r.json.token) {
      this.pushLog(`login failed (${r.status})`);
      return false;
    }
    this.token = r.json.token;
    this.pushLog('login ok · dev session');
    return true;
  }

  connect() {
    const { io } = require(SOCKET_IO);
    this.socket = io(this.url, { transports: ['websocket', 'polling'], reconnection: true, reconnectionAttempts: Infinity });
    this.socket.on('connect', () => {
      this.connected = true;
      this.pushLog('socket connected → ' + this.url);
      this.socket.emit('FETCH_LOBBY_INFO', this.token);
      this.socket.emit('JOIN_TABLE', { tableId: this.tableId, pkHex: this.pkHex });
      this.scheduleResit();
    });
    this.socket.on('disconnect', () => { this.connected = false; this.pushLog('socket disconnected'); });
    this.socket.on('connect_error', (e) => { this.pushLog('socket error: ' + e.message); });

    this.socket.on('TABLE_UPDATED', (d) => { try { this.onTableUpdated(d); } catch (e) { console.error('[agent] table-updated:', e); } });
    this.socket.on('PLAYERS_UPDATED', () => { this.touch(); });
    this.socket.on('SHUFFLE_NOTICE', (d) => { this.onShuffleNotice(d).catch((e) => console.error('[agent] shuffle', e)); });
    this.socket.on('REVEAL_NOTICE', (d) => { this.onRevealNotice(d).catch((e) => console.error('[agent] reveal', e)); });
    this.socket.on('HAND_REVEAL_RESULT', (d) => { try { this.onHandRevealResult(d); } catch (e) { console.error('[agent] hand-reveal:', e); } });
    this.socket.on('COMMUNITY_REVEAL_RESULT', (d) => { try { this.onCommunityReveal(d); } catch (e) { console.error('[agent] community:', e); } });
    this.socket.on('RECONSTRUCT_NOTICE', (d) => { this.onReconstructNotice(d).catch((e) => console.error('[agent] reconstruct', e)); });
    this.socket.on('WINNER', (d) => { try { this.onWinner(d); } catch (e) { console.error('[agent] winner:', e); } });
    this.socket.on('TABLE_MESSAGE', (d) => this.pushLog(`table: ${pick(d, 'message', 'message_') || ''}`));
    this.socket.on('ACTION_RECEIPT', () => { this.touch(); });
    this.socket.on('error', (d) => this.pushLog(`⚠ ${pick(d, 'msg', 'message') || 'rejected'} (${pick(d, 'action') || ''})`));
  }

  /** 断线重连 / 服务重启后：若没坐上，每 5s 重试补坐（上限 12 次） */
  scheduleResit() {
    if (this.resitTimer) clearTimeout(this.resitTimer);
    this.resitAttempts = (this.resitAttempts || 0) + 1;
    if (this.resitAttempts > 12) return;
    this.resitTimer = setTimeout(() => {
      (async () => {
        if (this.stopped || this.seated || !this.connected) return;
        if (!this.table) { this.scheduleResit(); return; }
        const taken = new Set(Object.values(this.table.seats || {}).filter((s) => s.player).map((s) => s.id));
        let seat = 1;
        while (taken.has(seat) && seat < 9) seat++;
        const minBuy = this.table.minBuyIn || this.table.bigBlind * 10 || 1000;
        const r = await this.sit(seat, minBuy);
        this.pushLog(`re-sit: ${r.msg}`);
        if (!this.seated) this.scheduleResit();
      })().catch((e) => console.error('[agent] re-sit failed:', e.message));
    }, 5000);
  }

  /* ---------------- 加入 / 入座 / faucet / bots ---------------- */

  async faucet() {
    const r = await this.http('POST', '/api/funding/dev-faucet', undefined, true);
    this.pushLog(r.ok ? 'faucet minted 10,000 chips' : `faucet failed (${r.status})`);
    return r.ok;
  }

  async addBots(count = 2) {
    const seats = [4, 5, 6, 7, 0, 8, 9].filter((s) => s !== this.seatId);
    const t = this.table || {};
    const occupied = new Set(Object.keys(t.seats || {}).filter((k) => t.seats[k] && t.seats[k].player).map(Number));
    const free = seats.filter((s) => !occupied.has(s));
    let added = 0;
    for (let i = 0; i < count && i < free.length; i++) {
      const wallet = '0xb0705000000000000000000000000000000000' + String(10 + i);
      const r = await this.http('POST', '/api/dev/bot', { wallet, seatId: free[i] });
      if (r.ok) added++;
    }
    this.pushLog(`dev bots injected: ${added}/${count}`);
    return added;
  }

  async sit(seatId, amount) {
    if (!this.socket || !this.connected) return { ok: false, msg: 'not connected' };
    let pkProof;
    try {
      pkProof = parse(this.keys.generate_pk_proof());
    } catch (e) {
      return { ok: false, msg: 'pk proof failed: ' + e.message };
    }
    return new Promise((resolve) => {
      const onErr = (d) => {
        if (pick(d, 'action') !== 'sit_down') return;
        this.socket.off('error', onErr);
        resolve({ ok: false, msg: pick(d, 'msg', 'message') || 'sit down rejected' });
      };
      this.socket.on('error', onErr);
      this.socket.emit('SIT_DOWN_V2', {
        token: this.token,
        tableId: this.tableId,
        seatId,
        amount,
        pkHex: this.pkHex,
        pkProof,
      });
      setTimeout(() => {
        this.socket.off('error', onErr);
        resolve({ ok: true, msg: 'join accepted (no error within 6s)' });
      }, 6000);
    });
  }

  /* ---------------- 协议参与：洗牌 / reveal / reconstruct ---------------- */

  async onShuffleNotice(d) {
    const ss = pick(d, 'shuffleState', 'shuffle_state');
    const tableId = pick(d, 'tableId', 'table_id');
    if (!ss || !this.keys) return;
    const cur = pick(ss, 'currentPlayerPk', 'current_player_pk');
    if (cur !== this.pkHex) return;                    // 还没轮到我洗牌
    if (this.busy.shuffle) return;
    this.busy.shuffle = true;
    try {
      const deck = pick(ss, 'deckEncrypted', 'deck_encrypted');
      const deckJson = JSON.stringify(deck);
      // Fisher-Yates 置换本地生成（与 client/ 一致：洗牌决定权在玩家）
      const n = deck.length;
      const perm = Array.from({ length: n }, (_, i) => i);
      for (let i = n - 1; i > 0; i--) {
        const j = require('crypto').randomInt(0, i + 1);
        [perm[i], perm[j]] = [perm[j], perm[i]];
      }
      const permJson = JSON.stringify(perm);
      const needsJoin = !!pick(ss, 'needs_join_layer');
      const sharePk = pick(ss, 'share_pk');
      let payload;
      if (needsJoin && sharePk) {
        const raw = parse(this.keys.join_game_and_shuffle(deckJson, sharePk, permJson));
        const round = raw.mask_and_shuffle_round;
        payload = {
          table_id: this.tableId,
          pk_hex: this.pkHex,
          mask_and_shuffle_round: {
            mask_cards: round.mask_cards,
            output_cards: round.output_cards,
            remask_proof: round.remask_proof,
            shuffle_proof: round.shuffle_proof,
          },
        };
        this.pushLog('shuffle layer submitted (join+remask+shuffle)');
      } else {
        const aggPk = pick(ss, 'aggregate_pk', 'aggregatePk');
        const raw = parse(this.keys.shuffle(deckJson, aggPk, permJson));
        if (!raw.output_cards || !raw.shuffle_proof) throw new Error('bad shuffle result');
        payload = {
          table_id: this.tableId,
          pk_hex: this.pkHex,
          output_cards: raw.output_cards,
          shuffle_proof: raw.shuffle_proof,
        };
        this.pushLog('shuffle layer submitted (re-encrypt+proof)');
      }
      this.socket.emit('SHUFFLE_SUBMIT', payload);
    } finally {
      this.busy.shuffle = false;
    }
  }

  async onRevealNotice(d) {
    if (!this.keys) return;
    const pending = pick(d, 'pending_players', 'pendingPlayers');
    const tableId = pick(d, 'table_id', 'tableId');
    if (!pending || !pending.includes(this.pkHex)) return;
    if (this.busy.reveal) return;
    const assignments = pick(d, 'player_assignments', 'playerAssignments') || {};
    const mine = assignments[this.pkHex];
    if (!mine) return;
    const handCards = pick(mine, 'hand_cards', 'hand_card') || [];
    const commCards = pick(mine, 'community_cards', 'community_card') || [];
    // 归一为密文对象 {c1_hex, c2_hex}（batch_generate_reveal_token 走 json_to_ct_vec）
    const ctOf = (c) => {
      if (typeof c === 'string') { try { return JSON.parse(c); } catch (_) { return c; } }
      if (c && typeof c === 'object') {
        if (c.c1_hex !== undefined) return c;
        const e = pick(c, 'encrypted_card', 'encryptedCard');
        if (e !== undefined) return ctOf(e);
      }
      return c;
    };
    const cards = [...handCards, ...commCards].map(ctOf);
    if (!cards.length) return;
    const dedupKey = `${pick(d, 'phase')}#${cards.length}#${require('crypto').createHash('md5').update(JSON.stringify(cards)).digest('hex').slice(0, 8)}`;
    if (this.revealDedup === dedupKey) return;
    this.revealDedup = dedupKey;
    this.busy.reveal = true;
    try {
      const tokens = parse(this.keys.batch_generate_reveal_token(JSON.stringify(cards)));
      if (!Array.isArray(tokens) || !tokens.length) throw new Error('empty tokens');
      this.socket.emit('REVEAL_SUBMIT', { tableId, pkHex: this.pkHex, revealTokens: tokens });
      this.pushLog(`reveal tokens submitted · ${tokens.length}`);
    } finally {
      this.busy.reveal = false;
    }
  }

  onHandRevealResult(d) {
    const who = pick(d, 'playerPk', 'player_pk');
    if (who !== this.pkHex) return;
    const readable = pick(d, 'readableCards', 'readable_cards') || [];
    const deckPlain = pick(d, 'deckPlaintext', 'deck_plaintext') || [];
    const cards = [];
    for (const card of readable.slice(0, 2)) {
      try {
        const text = this.keys.decrypt_readable_card(JSON.stringify(card), JSON.stringify(deckPlain));
        cards.push(this.formatCard(text));
      } catch (e) {
        console.error('[agent] decrypt failed:', e.message);
        this.pushLog('⚠ hole card decrypt failed');
      }
    }
    if (cards.length) {
      this.holeCards = cards;
      this.handName = null;
      this.pushLog(`hole cards ${cards.join(' ')}`);
    }
  }

  onCommunityReveal(d) {
    // community_cards 是 {suit, rank} 对象（与 TABLE_UPDATED 的 board 同形）
    this.communityRaw = pick(d, 'communityCards', 'community_cards') || [];
    this.pushLog(`board ${this.communityRaw.length} cards revealed`);
  }

  async onReconstructNotice(d) {
    if (!this.keys) return;
    const pending = pick(d, 'pending_players', 'pendingPlayers');
    if (!pending || !pending.includes(this.pkHex)) return;
    const carriers = (pick(d, 'player_residual_carriers', 'playerResidualCarriers') || {})[this.pkHex];
    const rc = carriers && (carriers.residual_carriers || carriers.residualCarriers);
    if (!rc || !rc.length) return;
    const digests = pick(d, 'prior_state_digests', 'priorStateDigests') || {};
    const prior = digests[this.pkHex];
    if (!prior) return;
    const result = parse(this.keys.reconstruct(
      JSON.stringify(pick(d, 'cards') || []),
      JSON.stringify(rc),
      pick(d, 'context_digest', 'contextDigest'),
      BigInt(pick(d, 'reconstruction_epoch', 'reconstructionEpoch') || 0),
      prior,
      pick(d, 'aggregate_pk', 'aggregatePk'),
    ));
    this.socket.emit('RECONSTRUCT_SUBMIT', { table_id: pick(d, 'table_id', 'tableId'), pk_hex: this.pkHex, statement: result.statement, proof: result.proof });
    this.pushLog('reconstruct submitted');
  }

  onWinner(d) {
    const winners = pick(d, 'winEvents', 'win_events') || [];
    const key = winners.map((w) => `${w.seat}:${w.amount}`).join('|');
    if (key && key !== this.roundWinnerSeen) {
      this.roundWinnerSeen = key;
      for (const w of winners) {
        this.pushLog(`${w.playerName} wins +${w.amount}${w.handRank ? ' · ' + w.handRank : ''}`);
      }
      this.holeCards = [];
      this.communityRaw = [];
      this.handName = null;
      this.roundJustEnded = true;
    }
    this.touch();
  }

  /** 明文牌 → 'A♠' 形式（texas 明文是 'h9'/'SA'/'♥10' 等写法，统一归一） */
  formatCard(text) {
    if (!text) return text;
    const s = String(text).trim();
    const up = s.toUpperCase();
    const suitMap = { S: '♠', H: '♥', D: '♦', C: '♣' };
    if (up.length >= 2 && suitMap[up[0]]) return suitMap[up[0]] + up.slice(1);
    if (up.length >= 2 && suitMap[up[up.length - 1]]) return suitMap[up[up.length - 1]] + up.slice(0, -1);
    return s;
  }

  /** '♥9' → {r, s}（供牌力评估） */
  parseCardText(t) {
    if (!t || t.length < 2) return null;
    const suitMap = { '♠': 0, '♥': 1, '♦': 2, '♣': 3, S: 0, H: 1, D: 2, C: 3 };
    const rankMap = { J: 11, Q: 12, K: 13, A: 14 };
    let suit, rankStr;
    if (suitMap[t[0]] !== undefined) { suit = suitMap[t[0]]; rankStr = t.slice(1); }
    else if (suitMap[t[t.length - 1]] !== undefined) { suit = suitMap[t[t.length - 1]]; rankStr = t.slice(0, -1); }
    else return null;
    const r = rankMap[rankStr.toUpperCase()] || parseInt(rankStr, 10);
    return Number.isFinite(r) ? { r, s: suit } : null;
  }

  /** 翻前标签：'POCKET ACES' / 'ACE-KING · SUITED'（仅展示） */
  preflopLabel(hole) {
    const parse = (x) => this.parseCardText(x);
    const a = parse(hole[0]);
    const b = parse(hole[1]);
    if (!a || !b) return null;
    if (a.r === b.r) return `Pocket ${require('./engine').handName(1, [a.r, 0, 0, 0, 0]).replace('Pair of ', '')}`;
    const name = (c) => ({ 14: 'Ace', 13: 'King', 12: 'Queen', 11: 'Jack', 10: 'Ten' }[c.r] || String(c.r));
    return `${name(a)}-${name(b)} · ${a.s === b.s ? 'suited' : 'offsuit'}`;
  }

  /* ---------------- TABLE_UPDATED → UI 快照 ---------------- */

  onTableUpdated(d) {
    const t = pick(d, 'table');
    if (!t) return;
    const prevRound = this.table && this.table.roundState;
    const prevBoardLen = this.table ? (this.table.board || []).length : 0;
    this.table = t;
    if ((t.board || []).length !== prevBoardLen) this.handName = null; // 街道推进 → 重算牌力
    const round = t.roundState;
    if (round === 'preFlop' && (t.board || []).length === 0 && prevRound && prevRound !== 'preFlop') this.handName = null; // 新一手开始
    const seats = Object.values(t.seats || {});
    const mine = seats.find((s) => s.player && s.player.pkHex === this.pkHex);
    this.seatId = mine ? mine.id : null;
    this.seated = !!mine;
    if (prevRound && prevRound !== round && (round === 'preFlop')) {
      this.holeCards = this.holeCards.length ? this.holeCards : this.holeCards; // 保留直到 WINNER 清空
    }
    // 牌型名：摊牌时取 showdownHandRanks 里我的条目
    if (Array.isArray(t.showdownHandRanks) && mine) {
      const mine2 = t.showdownHandRanks.find((r) => r.seat === mine.id);
      this.handName = mine2 ? mine2.rank : null;
    }
    const isMyTurn = mine && t.turn === mine.id && !t.handOver &&
      ['preFlop', 'flop', 'turn', 'river'].includes(round);
    if (isMyTurn && !this.myTurn) this.pushLog('— your turn —');
    this.myTurn = !!isMyTurn;
    this.touch();
  }

  /** 下注动作（含 #16 抗审查签名；wasm 缺 sign_action 时以未签名发出） */
  act(action, amount = 0) {
    if (!this.socket || !this.connected) return { ok: false, msg: 'not connected' };
    const t = this.table;
    if (!t || !this.myTurn) return { ok: false, msg: 'not your turn' };
    const handId = pick(t, 'handId', 'hand_id') || 0;
    let sigFields = {};
    try {
      if (typeof this.keys.sign_action === 'function') {
        this.actionSeq += 1;
        const out = parse(this.keys.sign_action(this.keys.get_sk_hex(), this.tableId, handId, BigInt(this.actionSeq), action, BigInt(amount)));
        if (out && out.r_hex && out.s_hex) sigFields = { seq: this.actionSeq, sig: { rHex: out.r_hex, sHex: out.s_hex } };
      }
    } catch (e) {
      console.error('[agent] sign failed:', e.message);
    }
    if (action === 'raise') {
      this.socket.emit('RAISE', { tableId: this.tableId, amount, ...sigFields });
    } else {
      this.socket.emit(action.toUpperCase(), { tableId: this.tableId, ...sigFields });
    }
    this.pushLog(`you ${action}${action === 'raise' ? ' to ' + amount : ''}${sigFields.seq ? '' : ' (unsigned)'}`);
    this.touch();
    return { ok: true };
  }

  /* ---------------- /play 视图（与演示版 stateView 同形） ---------------- */

  snapshot() {
    const t = this.table;
    const seats = [];
    if (t) {
      const maxSeats = Math.max(...Object.keys(t.seats || {}).map(Number), 4);
      for (let i = 0; i < maxSeats; i++) {
        const s = (t.seats || {})[i];
        const p = s && s.player;
        seats.push({
          seat: i,
          name: p ? (p.name || p.pkHex.slice(0, 10)) : 'empty',
          avatar: null,
          isYou: !!(p && s.player.pkHex === this.pkHex),
          stack: p ? (s.stack ?? s.chips ?? 0) : 0,
          bet: s ? (s.bet || 0) : 0,
          folded: !!(s && s.folded),
          allin: !!(s && s.allIn),
          acting: !!s && t.turn === s.id,
          lastAction: (s && s.lastAction) || '',
          cards: p
            ? (s.player.pkHex === this.pkHex
              ? this.holeCards.length ? this.holeCards : (this.holeCards = this.holeCards, [])
              : ['back', 'back'])
            : null,
          handName: p && s.player.pkHex === this.pkHex ? this.handName : null,
          won: (t.winEvents || []).filter((w) => w.seat === i).reduce((a, w) => a + w.amount, 0),
          isWinner: (t.winEvents || []).some((w) => w.seat === i),
        });
      }
    }
    const board = ((this.communityRaw && this.communityRaw.length) || (t && t.board && t.board.length))
      ? ((this.communityRaw && this.communityRaw.length) ? this.communityRaw : (t.board || []))
        .map((c) => this.formatCard(typeof c === 'string' ? c : `${c.suit || ''}${c.rank || ''}`))
      : [];

    // 中局牌力：hole+board ≥5 张时用本地评估器算名字（仅展示用；规则真源在 texas）
    if (!this.handName && this.holeCards.length === 2 && board.length >= 3) {
      const cards = [...this.holeCards, ...board].map((x) => this.parseCardText(x)).filter(Boolean);
      if (cards.length >= 5) {
        try { this.handName = require('./engine').bestHand(cards).name; } catch (_) { /* ignore */ }
      }
    }
    const you = this.seated ? {
      seat: this.seatId,
      cards: this.holeCards.length ? this.holeCards : null,
      handName: this.handName || (this.holeCards.length === 2 && board.length === 0 ? this.preflopLabel(this.holeCards) : null),
      folded: false,
      toCall: this.myTurn ? (t.callAmount || 0) : 0,
      legal: this.myTurn ? {
        canAct: true,
        canFold: true,
        canCheck: !(t.callAmount > 0),
        canCall: t.callAmount > 0,
        callAmount: Math.min(t.callAmount || 0, this.myStack(t)),
        canRaise: true,
        minRaiseTo: (t.callAmount || 0) + (t.minRaise || t.bigBlind || 20),
        maxRaiseTo: this.myStack(t),
      } : { canAct: false },
      deadline: this.myTurn && t && t.bettingStartedAt ? t.bettingStartedAt + (t.bettingTimeoutMs || 30000) : 0,
    } : null;

    const round = t ? t.roundState : 'idle';
    const status = !t ? 'idle'
      : round === 'showdown' ? 'done'
      : round === 'handComplete' ? 'done'
      : round === 'waiting' ? 'idle'
      : 'betting';
    const winEvents = t ? (t.winEvents || []) : [];
    return {
      mode: 'real',
      available: true,
      v: this.v,
      now: Date.now(),
      handNo: t ? (t.handId || null) : null,
      street: round,
      status,
      pot: t ? (t.mainPot ?? t.pot ?? 0) : 0,
      board,
      button: t ? t.button : null,
      current: this.myTurn ? this.seatId : (t && t.turn != null ? t.turn : null),
      seats,
      you,
      result: winEvents.length ? { uncontested: !t.wentToShowdown, winners: winEvents.map((w) => ({ seat: w.seat, amount: w.amount, name: w.handRank || null })) } : null,
      nextHandIn: 0,
      seated: this.seated,
      connected: this.connected,
      tableName: t ? t.name : null,
      bigBlind: t ? t.bigBlind : null,
      smallBlind: t ? t.smallBlind : null,
      minBuyIn: t ? t.minBuyIn : null,
      myStack: this.seated ? this.myStack(t) : null,
      winMessages: t ? (t.winEvents || []).map((w) => `${w.playerName} +${w.amount}${w.handRank ? ' · ' + w.handRank : ''}`) : [],
      showdownHandRanks: t ? (t.showdownHandRanks || []) : [],
      log: this.log.slice(-24),
    };
  }

  myStack(t) {
    if (!t) return 0;
    const mine = Object.values(t.seats || {}).find((s) => s.player && s.player.pkHex === this.pkHex);
    return mine ? (mine.stack ?? mine.chips ?? 0) : 0;
  }
}

module.exports = { TexasAgent, DEV_WALLET };
