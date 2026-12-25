/*
 * Standard 136-tile Japanese Riichi Mahjong encoding (uid 0..135) + Pure Embedded SVG Renderer.
 * Zero external images / CDN. Muji high-contrast tactile ivory tiles with optional corner index & Aka Dora (red 5).
 *   0..35   : 萬 Characters 1..9 (tileType 0..8)     [AKA_5M = 16]
 *   36..71  : 筒 Dots 1..9       (tileType 9..17)    [AKA_5P = 52]
 *   72..107 : 條 Bamboos 1..9    (tileType 18..26)   [AKA_5S = 88]
 *   108..135: 東南西北白發中     (tileType 27..33)
 *             27=東(E) 28=南(S) 29=西(W) 30=北(N) 31=白(P) 32=發(F) 33=中(C)
 * MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const WAN_CN = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
  const HONOR_CN = ['東', '南', '西', '北', '白', '發', '中'];
  const HONOR_IDX = ['E', 'S', 'W', 'N', 'P', 'F', 'C'];

  const AKA_5M = 16; // first copy of 5m (tileType 4)
  const AKA_5P = 52; // first copy of 5p (tileType 13)
  const AKA_5S = 88; // first copy of 5s (tileType 22)

  const PAL = {
    ink: '#262421',
    red: '#b62a24',
    akaRed: '#cc1f1a',
    green: '#1f6f46',
    blue: '#214d78',
    gold: '#a66b12',
    ivory: '#fdfbf6',
    ivoryAka: '#fff6f4',
    side: '#d7cfbe',
    back: '#c87e22',
    backDeep: '#9e5f14',
    backRim: '#e6b15c',
    border: '#bfb6a2'
  };

  function tileType(uid) {
    return Math.floor(uid / 4);
  }

  function isAkaDora(uid, akaEnabled) {
    if (akaEnabled === false) return false;
    return uid === AKA_5M || uid === AKA_5P || uid === AKA_5S;
  }

  function isHonorType(t) {
    return t >= 27 && t <= 33;
  }

  function isSuitedType(t) {
    return t >= 0 && t <= 26;
  }

  function isTerminalType(t) {
    return t >= 0 && t <= 26 && (t % 9 === 0 || t % 9 === 8);
  }

  function isYaochuType(t) {
    return isHonorType(t) || isTerminalType(t);
  }

  function isGreenType(t) {
    // 2s(19), 3s(20), 4s(21), 6s(23), 8s(25), 發(32)
    return t === 19 || t === 20 || t === 21 || t === 23 || t === 25 || t === 32;
  }

  function suitOfType(t) {
    if (t >= 0 && t <= 8) return 0;   // 萬 m
    if (t >= 9 && t <= 17) return 1;  // 筒 p
    if (t >= 18 && t <= 26) return 2; // 條 s
    return 3;                         // 字 z
  }

  function rankOfType(t) {
    if (t <= 26) return (t % 9) + 1;
    return t - 26; // 1..7
  }

  // Standard Riichi Dora wrap: 1->2..->9->1, E->S->W->N->E, 白(31)->發(32)->中(33)->白(31)
  function doraFromIndicator(indType) {
    if (indType >= 0 && indType <= 8) return indType === 8 ? 0 : indType + 1;
    if (indType >= 9 && indType <= 17) return indType === 17 ? 9 : indType + 1;
    if (indType >= 18 && indType <= 26) return indType === 26 ? 18 : indType + 1;
    if (indType >= 27 && indType <= 30) return indType === 30 ? 27 : indType + 1;
    if (indType >= 31 && indType <= 33) return indType === 33 ? 31 : indType + 1;
    return indType;
  }

  function tileCode(t, isAka) {
    if (t <= 8) return (isAka && t === 4 ? '0m' : (t + 1) + 'm');
    if (t <= 17) return (isAka && t === 13 ? '0p' : (t - 8) + 'p');
    if (t <= 26) return (isAka && t === 22 ? '0s' : (t - 17) + 's');
    if (t <= 33) return HONOR_IDX[t - 27];
    return '?';
  }

  function parseTileCode(code) {
    const s = String(code || '').trim();
    const m = /^([0-9])([mps])$/i.exec(s);
    if (m) {
      const n = Number(m[1]);
      const r = n === 0 ? 4 : n - 1;
      const su = m[2].toLowerCase();
      return su === 'm' ? r : su === 'p' ? 9 + r : 18 + r;
    }
    const u = s.toUpperCase();
    if (u === 'B' || u === 'WH') return 31;
    if (u === 'G' || u === 'GR') return 32;
    if (u === 'R' || u === 'RD') return 33;
    const hi = HONOR_IDX.indexOf(u);
    if (hi >= 0) return 27 + hi;
    const hcn = HONOR_CN.indexOf(s);
    if (hcn >= 0) return 27 + hcn;
    return -1;
  }

  function tileLabel(t, compact, isAka) {
    const prefix = isAka ? '赤' : '';
    if (t >= 0 && t <= 8) return prefix + (compact ? (t + 1) + '萬' : WAN_CN[t] + '萬');
    if (t >= 9 && t <= 17) return prefix + (t - 8) + '筒';
    if (t >= 18 && t <= 26) return prefix + (t - 17) + '條';
    if (t >= 27 && t <= 33) return HONOR_CN[t - 27];
    return '?';
  }

  function tileLabelFromUid(uid, compact, akaEnabled) {
    return tileLabel(tileType(uid), compact, isAkaDora(uid, akaEnabled));
  }

  function sortTiles(uids) {
    return uids.slice().sort((a, b) => {
      const ta = tileType(a), tb = tileType(b);
      if (ta !== tb) return ta - tb;
      return a - b;
    });
  }

  function buildDeckUids() {
    const out = [];
    for (let i = 0; i < 136; i++) out.push(i);
    return out;
  }

  // ---- Pure SVG Art Primitives (viewBox 0 0 60 80) ----
  function drawDot(cx, cy, r, color) {
    return '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="' + color + '"/>' +
      '<circle cx="' + cx + '" cy="' + cy + '" r="' + (r * 0.62).toFixed(1) + '" fill="none" stroke="' + PAL.ivory + '" stroke-width="1.2"/>' +
      '<circle cx="' + cx + '" cy="' + cy + '" r="' + (r * 0.25).toFixed(1) + '" fill="' + PAL.ivory + '"/>';
  }

  function drawDotsGlyph(rank, isAka) {
    const B = isAka ? PAL.akaRed : PAL.blue;
    const R = isAka ? PAL.akaRed : PAL.red;
    const G = isAka ? PAL.akaRed : PAL.green;
    const coords = {
      1: [[30, 42, 16, R]],
      2: [[30, 26, 9, G], [30, 56, 9, B]],
      3: [[18, 22, 7.6, B], [30, 41, 7.6, R], [42, 60, 7.6, G]],
      4: [[20, 26, 8, B], [40, 26, 8, G], [20, 56, 8, G], [40, 56, 8, B]],
      5: [[18, 24, 7.4, B], [42, 24, 7.4, G], [30, 41, 7.4, R], [18, 58, 7.4, G], [42, 58, 7.4, B]],
      6: [[20, 22, 7.2, G], [40, 22, 7.2, G], [20, 41, 7.2, R], [40, 41, 7.2, R], [20, 60, 7.2, R], [40, 60, 7.2, R]],
      7: [[16, 20, 6.2, G], [30, 24, 6.2, G], [44, 28, 6.2, G], [20, 44, 6.8, R], [40, 44, 6.8, R], [20, 61, 6.8, R], [40, 61, 6.8, R]],
      8: [[20, 19, 6.1, B], [40, 19, 6.1, B], [20, 34, 6.1, B], [40, 34, 6.1, B], [20, 49, 6.1, B], [40, 49, 6.1, B], [20, 64, 6.1, B], [40, 64, 6.1, B]],
      9: [[16, 22, 6.2, G], [30, 22, 6.2, G], [44, 22, 6.2, G], [16, 41, 6.2, R], [30, 41, 6.2, R], [44, 41, 6.2, R], [16, 60, 6.2, B], [30, 60, 6.2, B], [44, 60, 6.2, B]]
    };
    const list = coords[rank] || [];
    if (rank === 1) {
      return '<circle cx="30" cy="42" r="18.5" fill="none" stroke="' + B + '" stroke-width="2.6"/>' +
        '<circle cx="30" cy="42" r="14.2" fill="' + R + '"/>' +
        '<circle cx="30" cy="42" r="9" fill="none" stroke="' + PAL.ivory + '" stroke-width="1.5" stroke-dasharray="3.2 2.4"/>' +
        '<circle cx="30" cy="42" r="4.2" fill="' + PAL.ivory + '"/>';
    }
    let s = '';
    for (const [cx, cy, r, col] of list) s += drawDot(cx, cy, r, col);
    return s;
  }

  function drawStick(x, y, h, color) {
    const w = 5.4;
    const rx = 2.6;
    return '<rect x="' + (x - w / 2).toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + w + '" height="' + h.toFixed(1) +
      '" rx="' + rx + '" fill="' + color + '"/>' +
      '<line x1="' + (x - w / 2 + 0.6).toFixed(1) + '" y1="' + (y + h / 2).toFixed(1) + '" x2="' + (x + w / 2 - 0.6).toFixed(1) +
      '" y2="' + (y + h / 2).toFixed(1) + '" stroke="' + PAL.ivory + '" stroke-width="1.3"/>';
  }

  function drawBambooGlyph(rank, isAka) {
    const G = isAka ? PAL.akaRed : PAL.green;
    const R = isAka ? PAL.akaRed : PAL.red;
    const B = isAka ? PAL.akaRed : PAL.blue;
    if (rank === 1) {
      return '<ellipse cx="30" cy="47" rx="11" ry="9" fill="' + G + '"/>' +
        '<circle cx="24" cy="31" r="6.8" fill="' + G + '"/>' +
        '<polygon points="18,30 12,33 18,35" fill="' + R + '"/>' +
        '<circle cx="22.8" cy="30" r="1.4" fill="' + PAL.ivory + '"/>' +
        '<path d="M27,44 Q38,38 44,44 Q38,52 28,49Z" fill="' + B + '"/>' +
        '<path d="M36,52 L47,63 L39,62 L32,54Z" fill="' + R + '"/>' +
        '<line x1="28" y1="56" x2="26" y2="66" stroke="' + R + '" stroke-width="2" stroke-linecap="round"/>' +
        '<line x1="33" y1="56" x2="34" y2="66" stroke="' + R + '" stroke-width="2" stroke-linecap="round"/>';
    }
    if (rank === 2) return drawStick(30, 16, 22, G) + drawStick(30, 44, 22, G);
    if (rank === 3) return drawStick(30, 16, 21, B) + drawStick(19, 44, 21, G) + drawStick(41, 44, 21, G);
    if (rank === 4) return drawStick(20, 16, 21, B) + drawStick(40, 16, 21, G) + drawStick(20, 44, 21, G) + drawStick(40, 44, 21, B);
    if (rank === 5) return drawStick(17, 16, 21, G) + drawStick(43, 16, 21, B) + drawStick(30, 30, 21, R) + drawStick(17, 44, 21, B) + drawStick(43, 44, 21, G);
    if (rank === 6) return [18, 30, 42].map(x => drawStick(x, 16, 21, G) + drawStick(x, 44, 21, G)).join('');
    if (rank === 7) {
      return drawStick(30, 13, 16, R) +
        [18, 30, 42].map(x => drawStick(x, 32, 16, x === 30 ? R : G)).join('') +
        [18, 30, 42].map(x => drawStick(x, 51, 16, G)).join('');
    }
    if (rank === 8) {
      return '<g>' +
        '<path d="M18,17 L29,34 M42,17 L31,34 M18,63 L29,46 M42,63 L31,46" stroke="' + G + '" stroke-width="5.2" stroke-linecap="round"/>' +
        drawStick(16, 17, 16, B) + drawStick(44, 17, 16, B) +
        drawStick(16, 47, 16, G) + drawStick(44, 47, 16, G) +
        '</g>';
    }
    return [17, 30, 43].map(x => {
      const c = x === 30 ? R : x === 17 ? B : G;
      return drawStick(x, 14, 15, c) + drawStick(x, 33, 15, c) + drawStick(x, 52, 15, c);
    }).join('');
  }

  function drawWanGlyph(rank, isAka) {
    const topCol = isAka ? PAL.akaRed : PAL.ink;
    const botCol = isAka ? PAL.akaRed : PAL.red;
    return '<text x="30" y="37" text-anchor="middle" font-size="25" font-weight="800" fill="' + topCol +
      '" font-family="ui-serif, Georgia, \'Noto Serif TC\', \'PMingLiU\', serif">' + WAN_CN[rank - 1] + '</text>' +
      '<text x="30" y="64" text-anchor="middle" font-size="24" font-weight="800" fill="' + botCol +
      '" font-family="ui-serif, Georgia, \'Noto Serif TC\', \'PMingLiU\', serif">萬</text>';
  }

  function drawHonorGlyph(idx) {
    // Riichi order: 0=東, 1=南, 2=西, 3=北, 4=白(blank framed tile!), 5=發, 6=中
    if (idx === 4) {
      return '<rect x="13" y="16" width="34" height="48" rx="4" fill="none" stroke="' + PAL.blue + '" stroke-width="2.6" opacity="0.5"/>';
    }
    const ch = HONOR_CN[idx];
    const col = idx === 6 ? PAL.red : idx === 5 ? PAL.green : PAL.ink;
    return '<text x="30" y="53" text-anchor="middle" font-size="37" font-weight="800" fill="' + col +
      '" font-family="ui-serif, Georgia, \'Noto Serif TC\', \'PMingLiU\', serif">' + ch + '</text>';
  }

  function renderCornerIndex(t, isAka) {
    const code = tileCode(t, isAka);
    const suit = suitOfType(t);
    const col = isAka ? PAL.akaRed
      : suit === 0 ? PAL.red
      : suit === 1 ? PAL.blue
      : suit === 2 ? PAL.green
      : (t === 33 ? PAL.red : t === 32 ? PAL.green : PAL.blue);
    return '<text x="6.5" y="12.5" font-size="10.2" font-weight="800" fill="' + col +
      '" font-family="ui-sans-serif, system-ui, sans-serif">' + code + '</text>';
  }

  function renderTileSvg(uidOrType, opts) {
    const o = opts || {};
    const t = o.isType ? uidOrType : tileType(uidOrType);
    const isAka = !o.isType && o.akaEnabled !== false && (o.isAka !== undefined ? o.isAka : isAkaDora(uidOrType, o.akaEnabled));
    const showIndex = o.showIndex !== false;
    const cls = o.className ? ' ' + o.className : '';
    const aria = o.ariaLabel || tileLabel(t, false, isAka);

    if (o.faceDown) {
      // Classic Japanese Riichi amber-gold tile back
      return '<svg class="mj-svg mj-back' + cls + '" viewBox="0 0 60 80" aria-hidden="true">' +
        '<rect x="1" y="3" width="58" height="75" rx="8" fill="' + PAL.backDeep + '"/>' +
        '<rect x="1" y="1" width="58" height="72" rx="8" fill="' + PAL.back + '" stroke="#f4ebd4" stroke-width="1.4"/>' +
        '<rect x="7" y="7" width="46" height="60" rx="5" fill="none" stroke="' + PAL.backRim + '" stroke-width="1.5"/>' +
        '<rect x="13" y="13" width="34" height="48" rx="3" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="1"/>' +
        '</svg>';
    }

    let glyph = '';
    if (t >= 0 && t <= 8) glyph = drawWanGlyph(t + 1, isAka);
    else if (t >= 9 && t <= 17) glyph = drawDotsGlyph(t - 8, isAka);
    else if (t >= 18 && t <= 26) glyph = drawBambooGlyph(t - 17, isAka);
    else if (t >= 27 && t <= 33) glyph = drawHonorGlyph(t - 27);

    const idxMarkup = showIndex ? renderCornerIndex(t, isAka) : '';
    const akaDot = isAka ? '<circle cx="51" cy="11" r="4.2" fill="' + PAL.akaRed + '"/>' : '';
    const faceFill = isAka ? PAL.ivoryAka : PAL.ivory;
    const faceBorder = isAka ? '#dc6c66' : PAL.border;

    return '<svg class="mj-svg' + (isAka ? ' mj-aka' : '') + cls + '" viewBox="0 0 60 80" role="img" aria-label="' + aria + '">' +
      '<rect x="1.5" y="5" width="57" height="74" rx="7.5" fill="' + PAL.back + '"/>' +
      '<rect x="1.5" y="2.5" width="57" height="73" rx="7.5" fill="' + PAL.side + '"/>' +
      '<rect x="1.5" y="1" width="57" height="71" rx="7" fill="' + faceFill + '" stroke="' + faceBorder + '" stroke-width="' + (isAka ? '1.8' : '1.3') + '"/>' +
      '<rect x="4" y="3.5" width="52" height="66" rx="5" fill="none" stroke="rgba(255,255,255,0.75)" stroke-width="1"/>' +
      '<g transform="translate(0,1)">' + glyph + '</g>' +
      idxMarkup +
      akaDot +
      '</svg>';
  }

  function renderMiniBackSvg() {
    return '<svg class="mj-svg mj-mini-back" viewBox="0 0 24 32" aria-hidden="true">' +
      '<rect x="1" y="2" width="22" height="29" rx="3" fill="' + PAL.backDeep + '"/>' +
      '<rect x="1" y="1" width="22" height="27" rx="3" fill="' + PAL.back + '" stroke="#f4ebd4" stroke-width="1"/>' +
      '</svg>';
  }

  const api = {
    WAN_CN,
    HONOR_CN,
    HONOR_IDX,
    AKA_5M,
    AKA_5P,
    AKA_5S,
    tileType,
    isAkaDora,
    isHonorType,
    isSuitedType,
    isTerminalType,
    isYaochuType,
    isGreenType,
    suitOfType,
    rankOfType,
    doraFromIndicator,
    tileCode,
    parseTileCode,
    tileLabel,
    tileLabelFromUid,
    sortTiles,
    buildDeckUids,
    renderTileSvg,
    renderMiniBackSvg
  };

  root.MahjongTiles = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
