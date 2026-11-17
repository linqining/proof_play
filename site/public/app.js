/* ProofPlay site — page behaviors (live tables / proof rail / in-browser verify) */
(function () {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  async function getJSON(url, options) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const res = await fetch(url, { ...options, signal: controller.signal });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  function chip(evt) {
    const el = document.createElement('span');
    el.className = 'pchip pchip--on-dark';
    el.innerHTML =
      '<span class="ok"><svg viewBox="0 0 12 12" fill="none"><path d="M2 6.2 4.8 9 10 3.4" stroke="#fff" stroke-width="2" stroke-linecap="round"/></svg></span>' +
      '<span class="evt"></span><span class="hash"></span>';
    $('.evt', el).textContent = evt.kind;
    $('.hash', el).textContent = evt.hash;
    return el;
  }

  /* ---------- landing: proof rail（近实时证明事件） ---------- */
  async function hydrateRail() {
    const track = $('[data-rail]');
    if (!track) return;
    try {
      const { events } = await getJSON('/api/proofs/recent');
      if (!Array.isArray(events) || !events.length) return;
      track.textContent = '';
      const frag = document.createDocumentFragment();
      events.forEach((e) => frag.appendChild(chip(e)));
      events.forEach((e) => frag.appendChild(chip(e))); // 循环铺满
      track.appendChild(frag);
      track.classList.add('is-live');
    } catch (_) {
      /* 保留静态回退内容 */
    }
  }

  /* ---------- games: live tables ---------- */
  function tableRow(t) {
    const row = document.createElement('div');
    row.className = 'trow';
    row.innerHTML =
      '<span class="tn"><b></b><span class="meta"></span></span>' +
      '<span class="tm">' +
      '<span class="seatnum"></span><span class="potnum"></span>' +
      '<span class="pchip"><span class="ok"><svg viewBox="0 0 12 12" fill="none"><path d="M2 6.2 4.8 9 10 3.4" stroke="#fff" stroke-width="2" stroke-linecap="round"/></svg></span><span class="evt"></span></span>' +
      '</span>';
    $('.tn b', row).textContent = t.name;
    $('.tn .meta', row).textContent = 'NO-LIMIT · ' + t.stakes + ' · ' + t.format.replace('NO-LIMIT · ', '');
    $('.seatnum', row).textContent = `${t.seats} / ${t.capacity} seats`;
    $('.potnum', row).textContent = 'pot ' + t.pot.toLocaleString('en-US');
    $('.pchip .evt', row).textContent = `${t.proofs[0]}/${t.proofs[1]}`;
    return row;
  }

  async function hydrateTables() {
    const grid = $('[data-tables]');
    if (!grid) return;
    const note = $('[data-tables-note]');
    try {
      const { tables } = await getJSON('/api/tables');
      if (!Array.isArray(tables) || !tables.length) throw new Error('empty feed');
      grid.textContent = '';
      tables.forEach((t) => grid.appendChild(tableRow(t)));
      $$('.trow', grid).forEach((r, i) => {
        if (!reducedMotion) {
          r.style.animationDelay = i * 40 + 'ms';
          r.classList.add('is-new');
        }
      });
      if (note) note.hidden = true;
    } catch (_) {
      if (note) {
        note.hidden = false;
        note.textContent = 'Live feed unavailable — showing the last known tables. The data below may be a few minutes old.';
      }
    }
  }

  /* ---------- fairness: in-browser verify flow ---------- */
  function logLine(text, cls) {
    const line = document.createElement('div');
    line.className = 'line' + (cls ? ' ' + cls : '');
    line.textContent = text;
    return line;
  }

  function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function runVerify(btn) {
    const consoleEl = $('[data-verify-console]');
    const log = consoleEl && $('.log', consoleEl);
    if (!consoleEl || !log) return;

    const seal = $('[data-seal]', consoleEl);
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Verifying…';
    if (seal) seal.classList.remove('is-fresh');
    log.textContent = '';
    log.appendChild(logLine('$ proofplay verify --hand 4821', 'cmd'));

    try {
      const result = await getJSON('/api/verify/4821', { method: 'POST' });
      log.appendChild(logLine(`fetch receipt #4821 · ${result.checks.length} events`, 'muted'));
      for (const check of result.checks) {
        log.appendChild(logLine(`${check.label}  ${check.status} ✓`, 'okc'));
        if (!reducedMotion) await wait(220);
      }
      log.appendChild(logLine(`verified in ${result.ms} ms · no server trust`, 'muted'));
      const caption = $('.console-foot .t-caption', consoleEl);
      if (caption) caption.textContent = `${result.ms} ms · no plugins · no server trust`;
      if (seal) {
        seal.classList.add('is-fresh');
        seal.setAttribute('aria-live', 'polite');
      }
    } catch (err) {
      log.appendChild(logLine('verifier unavailable — retry, or open the receipt to verify locally.', 'err'));
      const caption = $('.console-foot .t-caption', consoleEl);
      if (caption) caption.textContent = 'verification failed · nothing was written to the chain';
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    hydrateRail();
    hydrateTables();
    $$('[data-verify]').forEach((btn) => {
      btn.addEventListener('click', () => runVerify(btn));
    });
    /* tables 15s 轻量轮询 */
    if ($('[data-tables]')) {
      setInterval(() => {
        if (!document.hidden) hydrateTables();
      }, 15000);
    }
  });
})();
