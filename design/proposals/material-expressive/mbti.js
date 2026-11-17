/* ProofPlay · MBTI default avatars — parametric SVG (16 types, 4 families) */
(function () {
  const G = {
    NT: { bg: '#EAE7FF', bg2: '#DCD7FF', dark: '#3A2CA8', mid: '#5B48F5', lite: '#8A7BFF' },
    NF: { bg: '#EDF9CF', bg2: '#E2F4B8', dark: '#5C7A16', mid: '#7FA31E', lite: '#A9C94E' },
    SJ: { bg: '#FFE4D6', bg2: '#FFD5BF', dark: '#A83412', mid: '#E4501F', lite: '#FF8557' },
    SP: { bg: '#FCE0EC', bg2: '#F9CFE0', dark: '#B42B62', mid: '#F0609D', lite: '#FF8FBF' },
  };
  const SKIN = '#F8E7D2', SKIN_SH = '#EDD5B8', INK = '#14122B';

  const TYPES = {
    INTJ: { g: 'NT', hair: 'slick',   eyes: 'gRect',  brows: 'flat',   mouth: 'flat',   x: [] },
    INTP: { g: 'NT', hair: 'messy',   eyes: 'gRound', brows: 'raisedL', mouth: 'o',     x: [] },
    ENTJ: { g: 'NT', hair: 'pomp',    eyes: 'dot',    brows: 'stern',  mouth: 'grin',   x: ['tie'] },
    ENTP: { g: 'NT', hair: 'wild',    eyes: 'dot',    brows: 'raisedL', mouth: 'smirk', x: ['earring'] },
    INFJ: { g: 'NF', hair: 'bob',     eyes: 'closed', brows: 'gentle', mouth: 'smile',  x: ['starpin'] },
    INFP: { g: 'NF', hair: 'fluff',   eyes: 'dream',  brows: 'gentle', mouth: 'smile',  x: ['flowerpin'] },
    ENFJ: { g: 'NF', hair: 'wave',    eyes: 'sparkle',brows: 'gentle', mouth: 'grin',   x: ['earring'] },
    ENFP: { g: 'NF', hair: 'bun',     eyes: 'sparkle',brows: 'raisedL', mouth: 'grin',  x: ['sparkles'] },
    ISTJ: { g: 'SJ', hair: 'neat',    eyes: 'gRect',  brows: 'flat',   mouth: 'firm',   x: [] },
    ISFJ: { g: 'SJ', hair: 'bobBang', eyes: 'closed', brows: 'gentle', mouth: 'smile',  x: ['blush'] },
    ESTJ: { g: 'SJ', hair: 'slickback',eyes: 'dot',   brows: 'stern',  mouth: 'firm',   x: ['tie'] },
    ESFJ: { g: 'SJ', hair: 'roundBob',eyes: 'sparkle',brows: 'gentle', mouth: 'grin',   x: ['blush'] },
    ISTP: { g: 'SP', hair: 'spiky',   eyes: 'half',   brows: 'flat',   mouth: 'flat',   x: ['phones'] },
    ISFP: { g: 'SP', hair: 'beret',   eyes: 'closed', brows: 'gentle', mouth: 'smirk',  x: ['paint'] },
    ESTP: { g: 'SP', hair: 'athletic',eyes: 'dot',    brows: 'angled', mouth: 'smirk',  x: ['shades'] },
    ESFP: { g: 'SP', hair: 'volume',  eyes: 'wink',   brows: 'raisedL', mouth: 'grin',  x: ['earring', 'blush'] },
  };

  const HAIR = {
    slick: `<path d="M27 48 Q27 28 48 27 Q70 28 69 46 L66 44 Q64 33 48 32 Q34 33 31 46 Z"/>
            <path d="M27 48 Q26 36 36 31 L38 36 Q30 40 31 49 Z"/>`,
    messy: `<path d="M27 47 L24 38 L31 40 L29 31 L36 35 L38 27 L44 33 L48 25 L53 33 L58 27 L61 35 L67 31 L65 40 L72 38 L69 47 Q60 34 48 33 Q36 34 27 47 Z"/>`,
    pomp:  `<path d="M27 46 Q26 30 40 26 Q58 22 69 36 L69 46 Q66 34 52 32 Q34 32 31 46 Z"/>
            <path d="M40 26 Q52 22 62 28 Q54 26 44 29 Z"/>`,
    wild:  `<path d="M26 46 L20 36 L28 38 L24 28 L33 33 L31 24 L40 31 L44 22 L48 30 L53 22 L57 31 L65 24 L63 33 L72 28 L68 38 L76 36 L70 46 Q62 33 48 32 Q34 33 26 46 Z"/>`,
    bob:   `<path d="M25 46 Q25 26 48 26 Q71 26 71 46 L73 62 Q73 68 66 66 L68 50 Q68 34 48 33 Q28 34 28 50 L30 66 Q23 68 23 62 Z"/>`,
    fluff: `<path d="M26 48 Q22 30 36 27 Q40 22 48 24 Q56 22 60 27 Q74 30 70 48 Q64 36 48 35 Q32 36 26 48 Z"/>
            <circle cx="30" cy="38" r="6"/><circle cx="66" cy="38" r="6"/>`,
    wave:  `<path d="M26 46 Q26 27 48 26 Q70 27 70 46 Q72 52 68 54 Q66 46 62 44 Q64 50 60 52 Q58 44 52 42 Q54 48 48 50 Q42 48 44 42 Q38 44 36 52 Q32 50 34 44 Q30 46 28 54 Q24 52 26 46 Z"/>`,
    bun:   `<circle cx="48" cy="22" r="8"/><path d="M27 46 Q27 30 48 28 Q69 30 69 46 Q64 36 48 35 Q32 36 27 46 Z"/>`,
    neat:  `<path d="M28 46 Q28 29 48 28 Q68 29 68 46 L64 44 Q63 34 48 33 Q33 34 32 44 Z"/>`,
    bobBang: `<path d="M25 46 Q25 26 48 26 Q71 26 71 46 L72 60 Q72 66 66 64 L68 48 Q68 34 48 33 Q28 34 28 48 L30 64 Q24 66 24 60 Z"/>
            <path d="M30 44 Q30 32 48 32 Q66 32 66 44 L60 42 Q48 38 36 42 Z"/>`,
    slickback: `<path d="M28 44 Q30 28 48 27 Q66 28 68 44 L64 42 Q62 32 48 31 Q34 32 32 42 Z"/>
            <path d="M62 30 Q68 34 68 44 L64 43 Q64 35 58 31 Z"/>`,
    roundBob: `<path d="M25 46 Q25 25 48 25 Q71 25 71 46 Q72 58 66 62 L67 48 Q68 34 48 33 Q28 34 29 48 L30 62 Q24 58 25 46 Z"/>`,
    spiky: `<path d="M28 46 L26 38 L33 39 L31 30 L38 34 L41 27 L45 32 L48 26 L52 32 L55 27 L58 34 L65 30 L63 39 L70 38 L68 46 Q60 34 48 33 Q36 34 28 46 Z"/>`,
    beret: `<path d="M27 46 Q27 30 48 28 Q66 29 68 42 L64 42 Q60 33 48 32 Q34 33 31 45 Z"/>
            <path d="M22 34 Q24 20 44 19 Q64 18 72 30 L74 34 Q48 26 24 36 Z" transform="rotate(-6 48 28)"/>`,
    athletic: `<path d="M28 45 Q29 28 48 27 Q67 28 68 45 L63 43 Q62 33 48 32 Q34 33 33 43 Z"/>
            <path d="M28 45 L26 52 Q24 46 25 41 Z M68 45 L70 52 Q72 46 71 41 Z"/>`,
    volume: `<path d="M24 48 Q20 26 38 25 Q43 21 48 23 Q53 21 58 25 Q76 26 72 48 Q68 58 64 60 L66 46 Q66 34 48 33 Q30 34 30 46 L32 60 Q28 58 24 48 Z"/>`,
  };

  function eyesSVG(kind, c) {
    const e = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${INK}"/>`;
    const closed = `<path d="M36 52 Q40 56 44 52" stroke="${INK}" stroke-width="2.2" fill="none" stroke-linecap="round"/>
                    <path d="M52 52 Q56 56 60 52" stroke="${INK}" stroke-width="2.2" fill="none" stroke-linecap="round"/>`;
    switch (kind) {
      case 'dot': return e(40, 52, 2.8) + e(56, 52, 2.8);
      case 'sparkle': return e(40, 52, 3) + e(56, 52, 3) +
        `<circle cx="41.2" cy="50.6" r="1" fill="#fff"/><circle cx="57.2" cy="50.6" r="1" fill="#fff"/>`;
      case 'closed': return closed;
      case 'dream': return e(40, 52, 3) + e(56, 52, 3) +
        `<path d="M40 49 l1 1.6 1.8.3-1.4 1.2.4 1.8-1.8-.9-1.8.9.4-1.8-1.4-1.2 1.8-.3z" fill="#fff"/>`.replace(/M40/, 'M38.6') +
        `<path d="M54.6 49 l1 1.6 1.8.3-1.4 1.2.4 1.8-1.8-.9-1.8.9.4-1.8-1.4-1.2 1.8-.3z" fill="#fff"/>`;
      case 'wink': return e(40, 52, 2.8) + `<path d="M52 52 Q56 55.6 60 52" stroke="${INK}" stroke-width="2.2" fill="none" stroke-linecap="round"/>`;
      case 'half': return e(40, 53, 2.8) + e(56, 53, 2.8) +
        `<path d="M35 50 h10 M51 50 h10" stroke="${INK}" stroke-width="2.2" stroke-linecap="round"/>`;
      case 'gRect': return e(40, 52, 2.6) + e(56, 52, 2.6) +
        `<rect x="33.5" y="47" width="13" height="10" rx="3" fill="none" stroke="${INK}" stroke-width="1.8"/>
         <rect x="49.5" y="47" width="13" height="10" rx="3" fill="none" stroke="${INK}" stroke-width="1.8"/>
         <path d="M46.5 51 h3" stroke="${INK}" stroke-width="1.8"/>`;
      case 'gRound': return e(40, 52, 2.6) + e(56, 52, 2.6) +
        `<circle cx="39.5" cy="51.5" r="7" fill="none" stroke="${INK}" stroke-width="1.8"/>
         <circle cx="56.5" cy="51.5" r="7" fill="none" stroke="${INK}" stroke-width="1.8"/>
         <path d="M46.5 51 h3" stroke="${INK}" stroke-width="1.8"/>`;
    }
    return e(40, 52, 2.8) + e(56, 52, 2.8);
  }

  function browsSVG(kind) {
    const b = (x1, x2, y, dy) => `<path d="M${x1} ${y} Q${(x1 + x2) / 2} ${y - dy} ${x2} ${y}" stroke="${INK}" stroke-width="2.4" fill="none" stroke-linecap="round"/>`;
    switch (kind) {
      case 'flat': return b(34, 44, 45, 1) + b(52, 62, 45, 1);
      case 'gentle': return b(34, 44, 44, 2.5) + b(52, 62, 44, 2.5);
      case 'raisedL': return b(34, 44, 42, 3) + b(52, 62, 46, 1);
      case 'stern': return `<path d="M34 43 L44 46" stroke="${INK}" stroke-width="2.4" stroke-linecap="round"/><path d="M62 43 L52 46" stroke="${INK}" stroke-width="2.4" stroke-linecap="round"/>`;
      case 'angled': return `<path d="M34 45 L44 43.5" stroke="${INK}" stroke-width="2.4" stroke-linecap="round"/><path d="M52 43.5 L62 45" stroke="${INK}" stroke-width="2.4" stroke-linecap="round"/>`;
    }
    return b(34, 44, 45, 1) + b(52, 62, 45, 1);
  }

  function mouthSVG(kind) {
    switch (kind) {
      case 'flat': return `<path d="M43 64 h10" stroke="${INK}" stroke-width="2.2" stroke-linecap="round"/>`;
      case 'firm': return `<path d="M42.5 64.5 Q48 62.5 53.5 64.5" stroke="${INK}" stroke-width="2.2" fill="none" stroke-linecap="round"/>`;
      case 'smirk': return `<path d="M43 64 Q49 66.5 54 61.5" stroke="${INK}" stroke-width="2.2" fill="none" stroke-linecap="round"/>`;
      case 'smile': return `<path d="M42 62 Q48 67.5 54 62" stroke="${INK}" stroke-width="2.2" fill="none" stroke-linecap="round"/>`;
      case 'grin': return `<path d="M41 61.5 Q48 70 55 61.5 Z" fill="${INK}"/><path d="M43.5 63.2 Q48 66.6 52.5 63.2 Z" fill="#fff"/>`;
      case 'o': return `<ellipse cx="48" cy="64.5" rx="3.2" ry="4" fill="${INK}"/>`;
    }
    return `<path d="M43 64 h10" stroke="${INK}" stroke-width="2.2" stroke-linecap="round"/>`;
  }

  function extrasSVG(list, g) {
    let s = '';
    for (const x of list || []) {
      if (x === 'blush') s += `<circle cx="33" cy="59" r="3.4" fill="#F0A48C" opacity=".55"/><circle cx="63" cy="59" r="3.4" fill="#F0A48C" opacity=".55"/>`;
      if (x === 'earring') s += `<circle cx="27.5" cy="58" r="1.8" fill="${g.mid}"/><circle cx="68.5" cy="58" r="1.8" fill="${g.mid}"/>`;
      if (x === 'tie') s += `<path d="M44 88 L48 82 L52 88 L50 96 L46 96 Z" fill="${g.dark}"/><path d="M45.5 82 L48 79 L50.5 82 L48 85 Z" fill="${g.mid}"/>`;
      if (x === 'phones') s += `<path d="M26 46 Q26 24 48 24 Q70 24 70 46" stroke="${INK}" stroke-width="3" fill="none" opacity=".85"/>
        <rect x="21" y="42" width="9" height="13" rx="4" fill="${INK}"/><rect x="66" y="42" width="9" height="13" rx="4" fill="${INK}"/>`;
      if (x === 'starpin') s += `<path d="M63 30 l1.6 3.2 3.4.6-2.6 2.4.6 3.6-3-1.8-3 1.8.6-3.6-2.6-2.4 3.4-.6z" fill="${g.mid}"/>`;
      if (x === 'flowerpin') s += `<circle cx="64" cy="31" r="2.6" fill="${g.mid}"/><circle cx="60.6" cy="29.6" r="2.2" fill="${g.lite}"/><circle cx="67.2" cy="29.4" r="2.2" fill="${g.lite}"/><circle cx="64" cy="27" r="2.2" fill="${g.lite}"/>`;
      if (x === 'sparkles') s += `<path d="M22 34 l1.2 2.4 2.6.5-2 1.8.5 2.7-2.3-1.4-2.3 1.4.5-2.7-2-1.8 2.6-.5z" fill="#fff" opacity=".9"/>
        <path d="M74 44 l1 2 2.2.4-1.7 1.5.4 2.2-1.9-1.1-1.9 1.1.4-2.2-1.7-1.5 2.2-.4z" fill="#fff" opacity=".7"/>`;
      if (x === 'shades') s += `<rect x="29" y="38" width="15" height="8" rx="4" fill="${INK}" opacity=".92"/><rect x="52" y="38" width="15" height="8" rx="4" fill="${INK}" opacity=".92"/><path d="M44 41 h8" stroke="${INK}" stroke-width="2" opacity=".92"/>`;
      if (x === 'paint') s += `<path d="M62 60 q3 1 2.5 3.5" stroke="#F0609D" stroke-width="2" fill="none" stroke-linecap="round" opacity=".7"/>`;
    }
    return s;
  }

  function patternSVG(gkey, c) {
    if (gkey === 'NT') return `<g fill="${c.mid}" opacity=".28"><path d="M12 12 h4 v4 h-4z M24 12 h4 v4 h-4z M12 24 h4 v4 h-4z"/><circle cx="80" cy="16" r="3"/><circle cx="16" cy="80" r="3"/><path d="M74 78 h6 v6 h-6z" opacity=".7"/></g>`;
    if (gkey === 'NF') return `<g stroke="${c.mid}" opacity=".3" fill="none" stroke-width="2.4"><path d="M4 22 q8 -6 16 0 t16 0"/><path d="M60 84 q8 -6 16 0 t16 0"/></g><circle cx="80" cy="18" r="3.4" fill="${c.mid}" opacity=".3"/><circle cx="14" cy="76" r="3" fill="${c.mid}" opacity=".3"/>`;
    if (gkey === 'SJ') return `<g fill="${c.mid}" opacity=".28"><path d="M14 10 l4 4 -4 4 -4 -4z M80 12 l4 4 -4 4 -4 -4z M12 78 l4 4 -4 4 -4 -4z M78 76 l4 4 -4 4 -4 -4z"/></g>`;
    return `<g fill="${c.mid}" opacity=".28"><path d="M10 16 l6 2 -4 4z M82 20 l-6 2 4 4z M14 80 l6 -2 -4 -4z M80 82 l-6 -2 4 -4z"/><circle cx="48" cy="10" r="2.6"/></g>`;
  }

  function avatarSVG(type, size) {
    const t = TYPES[type]; if (!t) return '';
    const g = G[t.g];
    const hairFill = `<linearGradient id="h${type}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${g.mid}"/><stop offset="1" stop-color="${g.dark}"/></linearGradient>`;
    const bgFill = `<linearGradient id="b${type}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${g.bg}"/><stop offset="1" stop-color="${g.bg2}"/></linearGradient>`;
    const tid = type;
    let body = `
      <rect width="96" height="96" rx="26" fill="url(#b${tid})"/>
      ${patternSVG(t.g, g)}
      <ellipse cx="48" cy="92" rx="26" ry="10" fill="${g.dark}" opacity=".18"/>
      <g fill="url(#h${tid})">${HAIR[t.hair] || ''}</g>
      <ellipse cx="48" cy="55" rx="21" ry="23" fill="${SKIN}"/>
      <ellipse cx="48" cy="55" rx="21" ry="23" fill="url(#s${tid})" opacity=".55"/>
      <linearGradient id="s${tid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".28"/><stop offset=".55" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="${SKIN_SH}" stop-opacity=".8"/></linearGradient>
      <circle cx="27" cy="56" r="3.4" fill="${SKIN}"/><circle cx="69" cy="56" r="3.4" fill="${SKIN}"/>
      <path d="M46 57 q2 3 0 5" stroke="${SKIN_SH}" stroke-width="1.8" fill="none" stroke-linecap="round"/>`;
    // hair front must overlay head top
    body += `<g fill="url(#h${tid})">${HAIR[t.hair] || ''}</g>`;
    body += browsSVG(t.brows) + eyesSVG(t.eyes) + mouthSVG(t.mouth) + extrasSVG(t.x, g);
    // subtle tile edge
    body += `<rect width="96" height="96" rx="26" fill="none" stroke="rgba(20,18,43,.08)" stroke-width="1.5"/>`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" width="${size || 96}" height="${size || 96}">${hairFill}${bgFill}${body}</svg>`;
  }

  if (typeof window !== 'undefined') {
    window.MBTI_TYPES = TYPES;
    window.mbtiAvatar = avatarSVG;
  }
  if (typeof document !== 'undefined') {
    document.querySelectorAll('[data-mbti]').forEach(el => {
      el.innerHTML = avatarSVG(el.dataset.mbti, el.dataset.size || 96);
      const svg = el.querySelector('svg');
      if (svg) { svg.style.width = '100%'; svg.style.height = '100%'; svg.style.display = 'block'; }
    });
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { avatarSVG, TYPES };
  }
})();
