/* ProofPlay · shared playing-card renderer (standard 5-column pip layouts) */
(function () {
  /* grid: rows 1-5 × cols 1-5 (x = 10%,30%,50%,70%,90%) — standard arrangements */
  const RANKS = {
    'A': [[3, 3, 'ace']],
    '2': [[1, 3], [5, 3]],
    '3': [[1, 3], [3, 3], [5, 3]],
    '4': [[1, 1], [1, 5], [5, 1], [5, 5]],
    '5': [[1, 1], [1, 5], [3, 3], [5, 1], [5, 5]],
    '6': [[1, 1], [1, 5], [3, 1], [3, 5], [5, 1], [5, 5]],
    '7': [[1, 1], [1, 5], [2, 3], [3, 1], [3, 5], [5, 1], [5, 5]],
    '8': [[1, 1], [1, 5], [2, 3], [3, 1], [3, 5], [4, 3], [5, 1], [5, 5]],
    '9': [[1, 1], [1, 5], [2, 1], [2, 5], [3, 3], [4, 1], [4, 5], [5, 1], [5, 5]],
    '10': [[1, 1], [1, 5], [2, 1], [2, 5], [3, 2], [3, 4], [4, 1], [4, 5], [5, 1], [5, 5]],
  };
  function cardHTML(spec) {
    const m = spec.match(/^([AQKJ2-9]|10)([♠♥♦♣])$/);
    if (!m) return '';
    const [, rank, suit] = m;
    const red = suit === '♥' || suit === '♦';
    let inner = `<span class="idx"><b>${rank}</b><span class="s">${suit}</span></span>
                 <span class="idx br"><b>${rank}</b><span class="s">${suit}</span></span>`;
    if (RANKS[rank]) {
      inner += `<span class="pipgrid">` + RANKS[rank].map(([r, c, k]) =>
        `<span class="pip ${k || ''} ${r >= 4 ? 'rot' : ''}" style="grid-area:${r}/${c}">${suit}</span>`
      ).join('') + `</span>`;
    } else {
      inner += `<span class="court"><b>${rank}</b><span class="cs">${suit}</span></span>`;
    }
    return `<span class="pcard ${red ? 'red' : 'blk'}">${inner}</span>`;
  }
  function renderCards(el, spec) {
    el.innerHTML = spec.split(',').map((s) => cardHTML(s.trim())).join('');
  }
  document.querySelectorAll('[data-cards]').forEach((el) => renderCards(el, el.dataset.cards));
  /* 动态页面（/play）使用：window.pips.renderCards(el, 'A♠,K♥') */
  if (typeof window !== 'undefined') window.pips = { cardHTML, renderCards };
})();
