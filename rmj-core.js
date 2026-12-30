/*
 * Complete Japanese Riichi Mahjong Core Engine (136 tiles, Mahjong Family #2).
 * Covers:
 *   - East-only (Tonpuusen) / Hanchan (Soutansen), 25,000 start pts, riichi sticks (1,000), honba (+300)
 *   - 14-tile dead wall (4 rinshan, 5 dora indicators, 5 ura indicators) + kong supplement & dora flip rules
 *   - Aka Dora (red 5m/5p/5s), Kuitan toggle, Head-Bump vs Double/Triple Ron, Abortive draws
 *   - Full call set: Chi (left seat only), Pong, Ming-Kong, An-Kong, Ka-Kong (Chankan / robbing the kong)
 *   - Pending Riichi declaration (cancelled if Ronned!), Double Riichi, Ippatsu, locked tsumogiri
 *   - Strict 3-layer Furiten: discard furiten, same-turn temporary furiten, permanent riichi furiten
 *   - Exact Yaku, Fu (20/25/30..110), Dora/Aka/Ura, High-Point Method, Yakuman & Kazoe Yakuman
 *   - Nagashi Mangan & Noten Bappu (3,000 pts split) on exhaustive draw
 *   - Undo/Forward snapshots, record export/import (RIICHI-MAHJONG-RECORD v1), URL rules, 8 WWYD puzzles
 * Zero external dependencies. MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const T = (typeof module !== 'undefined' && module.exports && typeof require === 'function')
    ? require('./mahjong-tiles.js')
    : root.MahjongTiles;

  const DEFAULT_RULES = {
    length: 'hanchan',    // 'east' (4 rounds) | 'hanchan' (8 rounds)
    startPts: 25000,      // starting virtual points per player
    akaDora: true,        // red 5m, 5p, 5s (1 each)
    kuitan: true,         // open Tanyao allowed
    headBump: true,       // true = Head Bump (截胡), false = Double/Triple Ron (三響若開途中流局則流局)
    abortiveDraws: true   // 九種九牌, 四風連打, 四家立直, 四槓散了, 三家和了
  };

  const RULE_PRESETS = {
    mleague: Object.assign({}, DEFAULT_RULES, { length: 'hanchan', akaDora: true, kuitan: true, headBump: true, abortiveDraws: false }),
    tenhou: Object.assign({}, DEFAULT_RULES, { length: 'hanchan', akaDora: true, kuitan: true, headBump: false, abortiveDraws: true }),
    eastFast: Object.assign({}, DEFAULT_RULES, { length: 'east', akaDora: true, kuitan: true, headBump: false, abortiveDraws: true }),
    classicNoAka: Object.assign({}, DEFAULT_RULES, { length: 'hanchan', akaDora: false, kuitan: false, headBump: true, abortiveDraws: false })
  };

  function validTablePoint(key, value) {
    if (!Number.isSafeInteger(value)) return false;
    if (key === 'startPts') return value >= 1000 && value <= 99900 && value % 100 === 0;
    return false;
  }

  function normalizeRules(r) {
    const o = Object.assign({}, DEFAULT_RULES, r || {});
    o.length = o.length === 'east' ? 'east' : 'hanchan';
    if (typeof o.startPts === 'string' && /^[0-9]+$/.test(o.startPts)) o.startPts = Number(o.startPts);
    o.startPts = validTablePoint('startPts', o.startPts) ? o.startPts : DEFAULT_RULES.startPts;
    o.akaDora = Boolean(o.akaDora);
    o.kuitan = Boolean(o.kuitan);
    o.headBump = Boolean(o.headBump);
    o.abortiveDraws = Boolean(o.abortiveDraws);
    return o;
  }

  function detectPreset(rules) {
    const r = normalizeRules(rules);
    for (const [k, p] of Object.entries(RULE_PRESETS)) {
      if (Object.keys(DEFAULT_RULES).every(key => r[key] === p[key])) return k;
    }
    return 'custom';
  }

  function encodeRules(rules) {
    const r = normalizeRules(rules);
    return [
      r.length === 'east' ? 'e' : 'h',
      r.startPts,
      r.akaDora ? 1 : 0,
      r.kuitan ? 1 : 0,
      r.headBump ? 1 : 0,
      r.abortiveDraws ? 1 : 0
    ].join('.');
  }

  function decodeRules(str) {
    if (!str || typeof str !== 'string') return normalizeRules();
    const parts = str.split('.');
    if (parts.length < 6) return normalizeRules();
    return normalizeRules({
      length: parts[0] === 'e' ? 'east' : 'hanchan',
      startPts: Number(parts[1]),
      akaDora: parts[2] === '1',
      kuitan: parts[3] === '1',
      headBump: parts[4] === '1',
      abortiveDraws: parts[5] === '1'
    });
  }

  function createRng(seed) {
    let s = (Number(seed) || 1) >>> 0;
    return function () {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffleArray(arr, rng) {
    const out = arr.slice();
    const r = rng || Math.random;
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      const tmp = out[i]; out[i] = out[j]; out[j] = tmp;
    }
    return out;
  }

  function countsFromUids(uids) {
    const c = new Int8Array(34);
    for (let i = 0; i < uids.length; i++) {
      const t = T.tileType(uids[i]);
      if (t >= 0 && t < 34) c[t]++;
    }
    return c;
  }

  function countsFromTypes(types) {
    const c = new Int8Array(34);
    for (let i = 0; i < types.length; i++) {
      const t = types[i];
      if (t >= 0 && t < 34) c[t]++;
    }
    return c;
  }

  function cloneState(st) {
    if (typeof structuredClone === 'function') return structuredClone(st);
    try {
      return JSON.parse(JSON.stringify(st));
    } catch {
      return Object.assign({}, st);
    }
  }

  function ceil10(n) { return Math.ceil(n / 10) * 10; }
  function ceil100(n) { return Math.ceil(n / 100) * 100; }

  const YAOCHU_TYPES = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];

  // ---- Shape Decomposition (4 melds + 1 pair, plus Chiitoitsu & Kokushi) ----
  function decomposeMeldsRecursive(counts, needMelds, acc, results, limit) {
    if (results.length >= limit) return;
    if (needMelds === 0) {
      results.push(acc.slice());
      return;
    }
    let idx = -1;
    for (let i = 0; i < 34; i++) {
      if (counts[i] > 0) { idx = i; break; }
    }
    if (idx < 0) return;

    if (counts[idx] >= 3) {
      counts[idx] -= 3;
      acc.push({ kind: 'triplet', tile: idx, open: false, isAnkan: false });
      decomposeMeldsRecursive(counts, needMelds - 1, acc, results, limit);
      acc.pop();
      counts[idx] += 3;
    }
    if (idx < 27 && (idx % 9) <= 6 && counts[idx + 1] > 0 && counts[idx + 2] > 0) {
      counts[idx]--; counts[idx + 1]--; counts[idx + 2]--;
      acc.push({ kind: 'seq', tile: idx, open: false, isAnkan: false });
      decomposeMeldsRecursive(counts, needMelds - 1, acc, results, limit);
      acc.pop();
      counts[idx]++; counts[idx + 1]++; counts[idx + 2]++;
    }
  }

  function findStandardDecompositions(counts34, neededMelds, limit) {
    const maxRes = limit || 32;
    const results = [];
    const c = Int8Array.from(counts34);
    for (let p = 0; p < 34; p++) {
      if (c[p] < 2) continue;
      c[p] -= 2;
      const meldSets = [];
      decomposeMeldsRecursive(c, neededMelds, [], meldSets, maxRes);
      for (const ms of meldSets) {
        results.push({ type: 'standard', pair: p, melds: ms });
        if (results.length >= maxRes) { c[p] += 2; return results; }
      }
      c[p] += 2;
    }
    return results;
  }

  // Seven Pairs (strictly 7 DISTINCT pairs — 4 of a kind does NOT count as 2 pairs!)
  function isChiitoitsu(counts34, openMeldsCount) {
    if (openMeldsCount !== 0) return false;
    let pairs = 0;
    for (let i = 0; i < 34; i++) {
      if (counts34[i] === 2) pairs++;
      else if (counts34[i] !== 0) return false;
    }
    return pairs === 7;
  }

  // Thirteen Orphans (Kokushi Musou)
  function isKokushi(counts34, openMeldsCount) {
    if (openMeldsCount !== 0) return false;
    let total = 0;
    let pairCount = 0;
    for (let i = 0; i < 34; i++) {
      const c = counts34[i];
      if (c === 0) continue;
      if (!T.isYaochuType(i)) return false;
      total += c;
      if (c === 2) pairCount++;
      else if (c > 2) return false;
    }
    if (total !== 14 || pairCount !== 1) return false;
    for (const yt of YAOCHU_TYPES) {
      if (counts34[yt] < 1) return false;
    }
    return true;
  }

  // Pure shape tenpai/win check (used for Furiten & Noten Bappu — ignores yaku!)
  function canWinShapeCounts(counts34, openMeldsCount) {
    const neededMelds = 4 - openMeldsCount;
    if (neededMelds < 0) return false;
    let total = 0;
    for (let i = 0; i < 34; i++) {
      if (counts34[i] < 0 || counts34[i] > 4) return false;
      total += counts34[i];
    }
    if (total !== neededMelds * 3 + 2) return false;
    if (isChiitoitsu(counts34, openMeldsCount)) return true;
    if (isKokushi(counts34, openMeldsCount)) return true;
    return findStandardDecompositions(counts34, neededMelds, 1).length > 0;
  }

  // Returns sorted array of waiting tile types (0..33) for a 3k+1 concealed hand (shape waits)
  function getWaitsForCounts(counts34, openMeldsCount) {
    const c = Int8Array.from(counts34);
    const waits = [];
    for (let t = 0; t < 34; t++) {
      if (c[t] >= 4) continue;
      c[t]++;
      if (canWinShapeCounts(c, openMeldsCount)) waits.push(t);
      c[t]--;
    }
    return waits;
  }

  // Count Dora from indicator tile types + optional Aka Dora
  function countDoraInUids(uids, indicatorUids, akaEnabled) {
    let dora = 0;
    let aka = 0;
    const doraTypes = (indicatorUids || []).map(u => T.doraFromIndicator(T.tileType(u)));
    for (const u of uids) {
      const tt = T.tileType(u);
      for (const dt of doraTypes) {
        if (tt === dt) dora++;
      }
      if (akaEnabled && T.isAkaDora(u, true)) aka++;
    }
    return { dora, aka };
  }

  // Collect all tile uids in hand + open melds
  function collectAllPlayerUids(handUids, openMelds) {
    const out = handUids.slice();
    for (const m of openMelds || []) {
      for (const u of m.uids || []) out.push(u);
    }
    return out;
  }

  // Check Chuuren Poutou (Nine Gates)
  function isChuuren(counts34, openMeldsCount) {
    if (openMeldsCount !== 0) return false;
    let suit = -1;
    for (let i = 0; i < 34; i++) {
      if (counts34[i] === 0) continue;
      if (i >= 27) return false;
      const s = Math.floor(i / 9);
      if (suit === -1) suit = s;
      else if (suit !== s) return false;
    }
    if (suit === -1) return false;
    const base = suit * 9;
    for (let r = 0; r < 9; r++) {
      const req = (r === 0 || r === 8) ? 3 : 1;
      if (counts34[base + r] < req) return false;
    }
    return true;
  }

  function isYakuhaiPair(tile, roundWind, seatWind) {
    return tile >= 31 || tile === 27 + (roundWind % 4) || tile === 27 + (seatWind % 4);
  }

  // Calculate basic points and limit tier label
  function computeBasicPoints(han, fu, yakumanCount) {
    if (yakumanCount > 0) {
      return { basic: 8000 * yakumanCount, tier: yakumanCount > 1 ? 'doubleYakuman' : 'yakuman' };
    }
    if (han >= 13) return { basic: 8000, tier: 'kazoe' };
    if (han >= 11) return { basic: 6000, tier: 'sanbaiman' };
    if (han >= 8) return { basic: 4000, tier: 'baiman' };
    if (han >= 6) return { basic: 3000, tier: 'haneman' };
    if (han >= 5) return { basic: 2000, tier: 'mangan' };
    const raw = fu * Math.pow(2, 2 + han);
    if (raw >= 2000) return { basic: 2000, tier: 'mangan' };
    return { basic: raw, tier: '' };
  }

  // Score breakdown payments (excluding honba/riichi sticks)
  function computeWinPayment(basic, isDealer, isTsumo) {
    if (isTsumo) {
      if (isDealer) {
        const each = ceil100(2 * basic);
        return { total: each * 3, each, dealerPay: 0, childPay: 0 };
      }
      const dealerPay = ceil100(2 * basic);
      const childPay = ceil100(basic);
      return { total: dealerPay + childPay * 2, each: 0, dealerPay, childPay };
    }
    const ron = ceil100((isDealer ? 6 : 4) * basic);
    return { total: ron, ron };
  }

  // ---- Complete Riichi Mahjong Hand Scorer (High-Point Method) ----
  // ctx: { handUids / handTypes / handCounts, openMelds, winTileType, isTsumo,
  //        seat, dealerSeat, roundWind, isRiichi, isDoubleRiichi, isIppatsu,
  //        isTenhou, isChihou, isRinshan, isChankan, isHaitei, isHoutei,
  //        doraIndicators (uids), uraIndicators (uids), rules }
  function scoreHand(ctx) {
    const rules = normalizeRules(ctx.rules);
    const openMelds = ctx.openMelds || [];
    const handUids = ctx.handUids || [];
    const counts = ctx.handCounts
      ? Int8Array.from(ctx.handCounts)
      : (ctx.handUids ? countsFromUids(ctx.handUids) : countsFromTypes(ctx.handTypes || []));
    const allCounts = Int8Array.from(counts);
    for (const m of openMelds) {
      if (m.kind === 'chi') {
        allCounts[m.tile]++; allCounts[m.tile + 1]++; allCounts[m.tile + 2]++;
      } else if (m.kind === 'pong') {
        allCounts[m.tile] += 3;
      } else {
        allCounts[m.tile] += 4;
      }
    }

    const neededMelds = 4 - openMelds.length;
    const isMenzen = openMelds.every(m => m.kind === 'ankan');
    const isDealer = ctx.seat === ctx.dealerSeat;
    const seatWind = (ctx.seat - ctx.dealerSeat + 4) % 4; // 0=E,1=S,2=W,3=N
    const roundWind = ctx.roundWind % 4;
    const winType = ctx.winTileType;

    // Shape checks
    let totalHand = 0;
    for (let i = 0; i < 34; i++) totalHand += counts[i];
    if (totalHand !== neededMelds * 3 + 2) return { valid: false, hasYaku: false, totalPts: 0, yaku: [], han: 0, fu: 0 };

    // All-tile properties (across concealed + open melds)
    let hasMan = false, hasPin = false, hasSou = false, hasHonor = false;
    let hasTerminal = false, allYaochu = true, allGreen = true;
    for (let i = 0; i < 34; i++) {
      if (allCounts[i] <= 0) continue;
      if (i < 9) hasMan = true;
      else if (i < 18) hasPin = true;
      else if (i < 27) hasSou = true;
      else hasHonor = true;
      if (T.isTerminalType(i)) hasTerminal = true;
      if (!T.isYaochuType(i)) allYaochu = false;
      if (!T.isGreenType(i)) allGreen = false;
    }
    const suitCount = (hasMan ? 1 : 0) + (hasPin ? 1 : 0) + (hasSou ? 1 : 0);

    // Count Dora / Aka / Ura from actual UIDs (if supplied)
    let doraCount = 0, akaCount = 0, uraCount = 0;
    if (handUids.length > 0 || openMelds.some(m => (m.uids || []).length > 0)) {
      const allUids = collectAllPlayerUids(handUids, openMelds);
      const dRes = countDoraInUids(allUids, ctx.doraIndicators || [], rules.akaDora);
      doraCount = dRes.dora;
      akaCount = dRes.aka;
      if (ctx.isRiichi && (ctx.uraIndicators || []).length > 0) {
        uraCount = countDoraInUids(allUids, ctx.uraIndicators, false).dora;
      }
    }

    // ---- 1. Check Yakuman across standard / chiitoi / kokushi ----
    const openKanCount = openMelds.filter(m => m.kind === 'kong' || m.kind === 'ankan').length;
    const isKok = isKokushi(counts, openMelds.length);
    const isChii = isChiitoitsu(counts, openMelds.length);
    const stdDecomps = findStandardDecompositions(counts, neededMelds, 32);
    if (!isKok && !isChii && stdDecomps.length === 0) {
      return { valid: false, hasYaku: false, totalPts: 0, yaku: [], han: 0, fu: 0 };
    }

    // Helper for evaluating Yakuman list on a given shape
    const baseYakuman = [];
    if (ctx.isTenhou) baseYakuman.push({ key: 'tenhou', val: 1 });
    if (ctx.isChihou) baseYakuman.push({ key: 'chihou', val: 1 });
    if (isKok) baseYakuman.push({ key: 'kokushi', val: 1 });
    if (!hasHonor && suitCount === 1 && isChuuren(counts, openMelds.length)) baseYakuman.push({ key: 'chuuren', val: 1 });
    if (suitCount === 0 && hasHonor) baseYakuman.push({ key: 'tsuuiisou', val: 1 });
    if (allGreen && suitCount <= 1 && (!hasHonor || allCounts[32] > 0)) baseYakuman.push({ key: 'ryuuiisou', val: 1 });
    if (!hasHonor && allYaochu) baseYakuman.push({ key: 'chinroutou', val: 1 });
    if (openKanCount === 4) baseYakuman.push({ key: 'suukantsu', val: 1 });

    let best = null;

    function considerCandidate(res) {
      if (!best) { best = res; return; }
      if (res.hasYaku !== best.hasYaku) {
        if (res.hasYaku) best = res;
        return;
      }
      if (res.totalPts !== best.totalPts) {
        if (res.totalPts > best.totalPts) best = res;
        return;
      }
      if (res.han !== best.han) {
        if (res.han > best.han) best = res;
        return;
      }
      if (res.fu > best.fu) best = res;
    }

    // Evaluate Kokushi
    if (isKok) {
      const yk = baseYakuman.slice();
      const ykCount = yk.reduce((s, x) => s + x.val, 0);
      const bp = computeBasicPoints(0, 0, ykCount);
      const pay = computeWinPayment(bp.basic, isDealer, ctx.isTsumo);
      considerCandidate({
        valid: true, hasYaku: true, isYakuman: true, yakumanCount: ykCount,
        yaku: yk.map(x => ({ key: x.key, han: 0, yakuman: x.val })),
        dora: 0, aka: 0, ura: 0, han: 0, yakuHan: 0, fu: 0,
        tier: bp.tier, basic: bp.basic, payment: pay, totalPts: pay.total,
        decomp: { type: 'kokushi' }
      });
    }

    // Situational Yaku (apply to any non-yakuman win)
    const situYaku = [];
    if (ctx.isRiichi) {
      if (ctx.isDoubleRiichi) situYaku.push({ key: 'doubleRiichi', han: 2 });
      else situYaku.push({ key: 'riichi', han: 1 });
    }
    if (ctx.isIppatsu && ctx.isRiichi) situYaku.push({ key: 'ippatsu', han: 1 });
    if (isMenzen && ctx.isTsumo) situYaku.push({ key: 'tsumo', han: 1 });
    if (ctx.isRinshan) situYaku.push({ key: 'rinshan', han: 1 });
    if (ctx.isChankan) situYaku.push({ key: 'chankan', han: 1 });
    if (ctx.isHaitei) situYaku.push({ key: 'haitei', han: 1 });
    if (ctx.isHoutei) situYaku.push({ key: 'houtei', han: 1 });

    // Hand-global regular yaku (independent of meld decomposition)
    const globalYaku = [];
    if (!hasHonor && !hasTerminal && (isMenzen || rules.kuitan)) globalYaku.push({ key: 'tanyao', han: 1 });
    if (suitCount === 0 && hasHonor) { /* Tsuuiisou handled by yakuman */ }
    else if (suitCount === 1 && !hasHonor) globalYaku.push({ key: 'chinitsu', han: isMenzen ? 6 : 5 });
    else if (suitCount === 1 && hasHonor) globalYaku.push({ key: 'honitsu', han: isMenzen ? 3 : 2 });

    // Evaluate Chiitoitsu
    if (isChii) {
      const yk = baseYakuman.slice();
      if (yk.length > 0) {
        const ykCount = yk.reduce((s, x) => s + x.val, 0);
        const bp = computeBasicPoints(0, 0, ykCount);
        const pay = computeWinPayment(bp.basic, isDealer, ctx.isTsumo);
        considerCandidate({
          valid: true, hasYaku: true, isYakuman: true, yakumanCount: ykCount,
          yaku: yk.map(x => ({ key: x.key, han: 0, yakuman: x.val })),
          dora: 0, aka: 0, ura: 0, han: 0, yakuHan: 0, fu: 25,
          tier: bp.tier, basic: bp.basic, payment: pay, totalPts: pay.total,
          decomp: { type: 'chiitoi' }
        });
      } else {
        const yaku = [...situYaku, ...globalYaku, { key: 'chiitoitsu', han: 2 }];
        if (allYaochu && hasHonor && (hasTerminal || suitCount > 0)) yaku.push({ key: 'honroutou', han: 2 });
        const yakuHan = yaku.reduce((s, x) => s + x.han, 0);
        const totalHan = yakuHan + doraCount + akaCount + uraCount;
        const fu = 25;
        const bp = computeBasicPoints(totalHan, fu, 0);
        const pay = computeWinPayment(bp.basic, isDealer, ctx.isTsumo);
        considerCandidate({
          valid: true, hasYaku: yakuHan > 0, isYakuman: false, yakumanCount: 0,
          yaku, dora: doraCount, aka: akaCount, ura: uraCount,
          han: totalHan, yakuHan, fu, tier: bp.tier, basic: bp.basic,
          payment: pay, totalPts: pay.total, decomp: { type: 'chiitoi' }
        });
      }
    }

    // Evaluate Standard Decompositions x Wait Slots
    for (const decomp of stdDecomps) {
      // Enumerate possible winning slots: pair OR any concealed meld containing winType
      const winSlots = [];
      if (decomp.pair === winType) winSlots.push({ kind: 'pair', index: -1 });
      for (let i = 0; i < decomp.melds.length; i++) {
        const m = decomp.melds[i];
        if (m.kind === 'triplet' && m.tile === winType) winSlots.push({ kind: 'triplet', index: i });
        else if (m.kind === 'seq' && (m.tile === winType || m.tile + 1 === winType || m.tile + 2 === winType)) {
          winSlots.push({ kind: 'seq', index: i });
        }
      }
      if (winSlots.length === 0) winSlots.push({ kind: 'other', index: -1 });

      for (const slot of winSlots) {
        const allMelds = [
          ...openMelds.map(m => ({
            kind: m.kind === 'chi' ? 'seq' : 'triplet',
            tile: m.tile,
            open: m.kind !== 'ankan',
            isKan: m.kind === 'kong' || m.kind === 'ankan',
            isAnkan: m.kind === 'ankan',
            isRonTriplet: false
          })),
          ...decomp.melds.map((m, idx) => ({
            kind: m.kind,
            tile: m.tile,
            open: false,
            isKan: false,
            isAnkan: false,
            isRonTriplet: !ctx.isTsumo && slot.kind === 'triplet' && slot.index === idx
          }))
        ];

        const triplets = allMelds.filter(m => m.kind === 'triplet');
        const seqs = allMelds.filter(m => m.kind === 'seq');
        const concealedTriplets = triplets.filter(m => !m.open && !m.isRonTriplet).length;
        const dragonTriplets = triplets.filter(m => m.tile >= 31 && m.tile <= 33).length;
        const windTriplets = triplets.filter(m => m.tile >= 27 && m.tile <= 30).length;
        const dragonPair = decomp.pair >= 31 && decomp.pair <= 33;
        const windPair = decomp.pair >= 27 && decomp.pair <= 30;

        // Check shape-dependent Yakuman
        const yk = baseYakuman.slice();
        if (concealedTriplets === 4) yk.push({ key: 'suuankou', val: 1 });
        if (dragonTriplets === 3) yk.push({ key: 'daisangen', val: 1 });
        if (windTriplets === 4) yk.push({ key: 'daisuushii', val: 1 });
        else if (windTriplets === 3 && windPair) yk.push({ key: 'shousuushii', val: 1 });

        if (yk.length > 0) {
          const ykCount = yk.reduce((s, x) => s + x.val, 0);
          const bp = computeBasicPoints(0, 0, ykCount);
          const pay = computeWinPayment(bp.basic, isDealer, ctx.isTsumo);
          considerCandidate({
            valid: true, hasYaku: true, isYakuman: true, yakumanCount: ykCount,
            yaku: yk.map(x => ({ key: x.key, han: 0, yakuman: x.val })),
            dora: 0, aka: 0, ura: 0, han: 0, yakuHan: 0, fu: 0,
            tier: bp.tier, basic: bp.basic, payment: pay, totalPts: pay.total,
            decomp: { type: 'standard', pair: decomp.pair, melds: allMelds, slot }
          });
          continue;
        }

        // Wait shape for Pinfu & Fu
        let waitShape = 'ryanmen';
        if (slot.kind === 'pair') waitShape = 'tanki';
        else if (slot.kind === 'triplet') waitShape = 'shanpon';
        else if (slot.kind === 'seq') {
          const m = decomp.melds[slot.index];
          const r = m.tile % 9;
          if (winType === m.tile + 1) waitShape = 'kanchan';
          else if ((winType === m.tile + 2 && r === 0) || (winType === m.tile && r === 6)) waitShape = 'penchan';
          else waitShape = 'ryanmen';
        }

        const yaku = [...situYaku, ...globalYaku];

        // Pinfu
        const isPinfu = isMenzen && seqs.length === 4 && !isYakuhaiPair(decomp.pair, roundWind, seatWind) && waitShape === 'ryanmen';
        if (isPinfu) yaku.push({ key: 'pinfu', han: 1 });

        // Iipeikou / Ryanpeikou (menzen only)
        if (isMenzen && seqs.length >= 2) {
          const seqCount = new Map();
          for (const s of seqs) seqCount.set(s.tile, (seqCount.get(s.tile) || 0) + 1);
          let dupPairs = 0;
          for (const v of seqCount.values()) dupPairs += Math.floor(v / 2);
          if (dupPairs === 2) yaku.push({ key: 'ryanpeikou', han: 3 });
          else if (dupPairs === 1) yaku.push({ key: 'iipeikou', han: 1 });
        }

        // Yakuhai (白31/發32/中33, roundWind, seatWind — double wind counts twice!)
        for (const m of triplets) {
          if (m.tile === 31) yaku.push({ key: 'yakuhaiHaku', han: 1 });
          else if (m.tile === 32) yaku.push({ key: 'yakuhaiHatsu', han: 1 });
          else if (m.tile === 33) yaku.push({ key: 'yakuhaiChun', han: 1 });
          else if (m.tile >= 27 && m.tile <= 30) {
            if (m.tile === 27 + roundWind) yaku.push({ key: 'roundWind', han: 1 });
            if (m.tile === 27 + seatWind) yaku.push({ key: 'seatWind', han: 1 });
          }
        }

        // Shousangen (2 dragon triplets + dragon pair)
        if (dragonTriplets === 2 && dragonPair) yaku.push({ key: 'shousangen', han: 2 });

        // Toitoi / Sanankou / Sankantsu
        if (triplets.length === 4) yaku.push({ key: 'toitoi', han: 2 });
        if (concealedTriplets === 3) yaku.push({ key: 'sanankou', han: 2 });
        if (openKanCount === 3) yaku.push({ key: 'sankantsu', han: 2 });

        // Honroutou / Chanta / Junchan
        if (allYaochu && hasHonor && hasTerminal) {
          yaku.push({ key: 'honroutou', han: 2 });
        } else {
          const allContainYaochu = T.isYaochuType(decomp.pair) && allMelds.every(m => {
            if (m.kind === 'triplet') return T.isYaochuType(m.tile);
            const r = m.tile % 9;
            return r === 0 || r === 6;
          });
          if (allContainYaochu && seqs.length >= 1) {
            if (!hasHonor) yaku.push({ key: 'junchan', han: isMenzen ? 3 : 2 });
            else yaku.push({ key: 'chanta', han: isMenzen ? 2 : 1 });
          }
        }

        // Ittsuu (same suit 123 + 456 + 789)
        for (let su = 0; su < 3; su++) {
          const b = su * 9;
          if (seqs.some(m => m.tile === b) && seqs.some(m => m.tile === b + 3) && seqs.some(m => m.tile === b + 6)) {
            yaku.push({ key: 'ittsuu', han: isMenzen ? 2 : 1 });
            break;
          }
        }

        // Sanshoku Doujun (3 suits same rank sequence)
        for (let r = 0; r <= 6; r++) {
          if (seqs.some(m => m.tile === r) && seqs.some(m => m.tile === 9 + r) && seqs.some(m => m.tile === 18 + r)) {
            yaku.push({ key: 'sanshoku', han: isMenzen ? 2 : 1 });
            break;
          }
        }

        // Sanshoku Doukou (3 suits same rank triplet — open does not drop han)
        for (let r = 0; r <= 8; r++) {
          if (triplets.some(m => m.tile === r) && triplets.some(m => m.tile === 9 + r) && triplets.some(m => m.tile === 18 + r)) {
            yaku.push({ key: 'sanshokuDoukou', han: 2 });
            break;
          }
        }

        // Exact Fu Calculation
        let fu = 20;
        if (isPinfu) {
          fu = ctx.isTsumo ? 20 : 30;
        } else {
          if (isMenzen && !ctx.isTsumo) fu += 10; // Menzen Kafu
          if (ctx.isTsumo) fu += 2;
          // Pair fu (double wind = +4!)
          if (decomp.pair >= 31) fu += 2;
          else if (decomp.pair >= 27) {
            if (decomp.pair === 27 + roundWind) fu += 2;
            if (decomp.pair === 27 + seatWind) fu += 2;
          }
          // Meld fu
          for (const m of allMelds) {
            if (m.kind !== 'triplet') continue;
            const yao = T.isYaochuType(m.tile);
            let mFu = yao ? 4 : 2; // open triplet base
            if (m.isKan) {
              mFu = m.isAnkan ? (yao ? 32 : 16) : (yao ? 16 : 8);
            } else if (!m.open && !m.isRonTriplet) {
              mFu = yao ? 8 : 4;
            }
            fu += mFu;
          }
          // Wait fu
          if (waitShape === 'kanchan' || waitShape === 'penchan' || waitShape === 'tanki') fu += 2;
          // Open pinfu-like 20 fu Ron rule -> forced 30 fu
          if (!isMenzen && !ctx.isTsumo && fu === 20) fu = 30;
          else fu = ceil10(fu);
        }

        const yakuHan = yaku.reduce((s, x) => s + x.han, 0);
        const totalHan = yakuHan + doraCount + akaCount + uraCount;
        const bp = computeBasicPoints(totalHan, fu, 0);
        const pay = computeWinPayment(bp.basic, isDealer, ctx.isTsumo);

        considerCandidate({
          valid: true, hasYaku: yakuHan > 0, isYakuman: false, yakumanCount: 0,
          yaku, dora: doraCount, aka: akaCount, ura: uraCount,
          han: totalHan, yakuHan, fu, tier: bp.tier, basic: bp.basic,
          payment: pay, totalPts: pay.total,
          decomp: { type: 'standard', pair: decomp.pair, melds: allMelds, slot, waitShape }
        });
      }
    }

    return best || { valid: false, hasYaku: false, totalPts: 0, yaku: [], han: 0, fu: 0 };
  }

  // ---- Furiten Helpers ----
  function isDiscardFuriten(player) {
    const waits = getWaitsForCounts(countsFromUids(player.hand), player.melds.length);
    if (waits.length === 0) return false;
    const waitSet = new Set(waits);
    for (const d of player.discards) {
      if (waitSet.has(T.tileType(d.uid))) return true;
    }
    return false;
  }

  function isPlayerFuriten(player) {
    return Boolean(player.riichiFuriten || player.tempFuriten || isDiscardFuriten(player));
  }

  function canCheckShapeRon(player, tileType) {
    const c = countsFromUids(player.hand);
    if (c[tileType] >= 4) return false;
    c[tileType]++;
    return canWinShapeCounts(c, player.melds.length);
  }

  function canRonWin(state, seat, discardUid, isChankan, isHoutei) {
    const p = state.players[seat];
    if (isPlayerFuriten(p)) return { ok: false, reason: 'furiten' };
    const dt = T.tileType(discardUid);
    if (!canCheckShapeRon(p, dt)) return { ok: false, reason: 'shape' };
    const res = scoreHand({
      handUids: p.hand.concat([discardUid]),
      openMelds: p.melds,
      winTileType: dt,
      isTsumo: false,
      seat,
      dealerSeat: state.dealerSeat,
      roundWind: state.roundWind,
      isRiichi: p.riichi,
      isDoubleRiichi: p.doubleRiichi,
      isIppatsu: p.ippatsu,
      isChankan: Boolean(isChankan),
      isHoutei: Boolean(isHoutei),
      doraIndicators: state.deadWall.doraInd.slice(0, state.deadWall.revealedDora),
      uraIndicators: state.deadWall.uraInd.slice(0, state.deadWall.revealedDora),
      rules: state.rules
    });
    return { ok: Boolean(res.valid && res.hasYaku), score: res, reason: res.hasYaku ? '' : 'noYaku' };
  }

  // ---- Legal Claims & Self Actions ----
  function getLegalChiCombos(handUids, discardUid) {
    const dt = T.tileType(discardUid);
    if (dt < 0 || dt > 26) return [];
    const r = dt % 9;
    const suitBase = dt - r;
    const byType = new Map();
    for (const u of handUids) {
      const t = T.tileType(u);
      if (!byType.has(t)) byType.set(t, []);
      byType.get(t).push(u);
    }
    const combos = [];
    for (const [r1, r2] of [[r - 2, r - 1], [r - 1, r + 1], [r + 1, r + 2]]) {
      if (r1 < 0 || r1 > 8 || r2 < 0 || r2 > 8) continue;
      const t1 = suitBase + r1, t2 = suitBase + r2;
      const u1 = byType.get(t1), u2 = byType.get(t2);
      if (u1 && u1.length && u2 && u2.length) {
        combos.push({ tileTypes: [t1, t2].sort((a, b) => a - b), useUids: [u1[0], u2[0]] });
      }
    }
    return combos;
  }

  function getLegalClaimsForSeat(state, seat, discardUid, discarderSeat, isChankan, isAnkanRob) {
    const p = state.players[seat];
    const claims = [];
    if (seat === discarderSeat) return claims;
    const dt = T.tileType(discardUid);
    const wallRem = Math.max(0, state.wallEnd - state.wallStart);
    const isHoutei = !isChankan && wallRem === 0;

    // 1. Ron (if not furiten and has yaku; for Ankan rob, only Kokushi Musou allowed!)
    const ronCheck = canRonWin(state, seat, discardUid, isChankan, isHoutei);
    if (ronCheck.ok) {
      if (!isAnkanRob || (ronCheck.score.isYakuman && ronCheck.score.yaku.some(y => y.key === 'kokushi'))) {
        claims.push({ type: 'ron', tileType: dt, priority: 3, score: ronCheck.score });
      }
    }

    if (isChankan || isAnkanRob) return claims;
    if (p.riichi) return claims; // Riichi players cannot chi/pong/daiminkan
    if (wallRem === 0) return claims; // Cannot call on Haitei discard

    const canKan = state.deadWall.kanUsed < 4 && wallRem > 0;
    const matching = p.hand.filter(u => T.tileType(u) === dt);
    if (matching.length >= 3 && canKan) {
      claims.push({ type: 'kong', tileType: dt, useUids: matching.slice(0, 3), priority: 2 });
    }
    if (matching.length >= 2) {
      claims.push({ type: 'pong', tileType: dt, useUids: matching.slice(0, 2), priority: 2 });
    }
    if (seat === (discarderSeat + 1) % 4) {
      for (const ch of getLegalChiCombos(p.hand, discardUid)) {
        claims.push({ type: 'chi', tileType: dt, combo: ch.tileTypes, useUids: ch.useUids, priority: 1 });
      }
    }
    return claims;
  }

  function arbitrateClaims(declarations, discarderSeat, rules) {
    const r = normalizeRules(rules);
    const active = declarations.filter(d => d && d.action && d.action.type !== 'pass');
    if (active.length === 0) return { type: 'pass', winners: [] };

    const ronClaims = active.filter(d => d.action.type === 'ron');
    if (ronClaims.length > 0) {
      ronClaims.sort((a, b) => ((a.seat - discarderSeat + 4) % 4) - ((b.seat - discarderSeat + 4) % 4));
      if (r.headBump) return { type: 'ron', winners: [ronClaims[0]] };
      if (r.abortiveDraws && ronClaims.length >= 3) return { type: 'abort_sanchahou', winners: ronClaims };
      return { type: 'ron', winners: ronClaims };
    }

    const kp = active.filter(d => d.action.type === 'kong' || d.action.type === 'pong');
    if (kp.length > 0) return { type: kp[0].action.type, winners: [kp[0]] };

    const chi = active.filter(d => d.action.type === 'chi');
    if (chi.length > 0) {
      chi.sort((a, b) => ((a.seat - discarderSeat + 4) % 4) - ((b.seat - discarderSeat + 4) % 4));
      return { type: 'chi', winners: [chi[0]] };
    }
    return { type: 'pass', winners: [] };
  }

  // Check if ankan under Riichi keeps the exact same wait set & doesn't break decompositions
  function isRiichiAnkanLegal(player, t, lastDrawnUid) {
    if (lastDrawnUid == null || T.tileType(lastDrawnUid) !== t) return false;
    const before = countsFromUids(player.hand);
    before[t]--;
    const wBefore = getWaitsForCounts(before, player.melds.length);
    if (wBefore.length === 0) return false;
    const after = Int8Array.from(before);
    after[t] = 0;
    const wAfter = getWaitsForCounts(after, player.melds.length + 1);
    if (wBefore.join(',') !== wAfter.join(',')) return false;
    // Also ensure the triplet wasn't usable inside a sequence in any winning hand
    for (const wt of wBefore) {
      const test = Int8Array.from(before);
      test[wt]++;
      const decomps = findStandardDecompositions(test, 4 - player.melds.length, 16);
      if (decomps.length === 0) return false;
      const allHaveTriplet = decomps.every(d => d.melds.some(m => m.kind === 'triplet' && m.tile === t));
      if (!allHaveTriplet) return false;
    }
    return true;
  }

  function getSelfActions(state, seat) {
    const p = state.players[seat];
    const rules = state.rules;
    const actions = [];
    if (state.phase !== 'playing' || state.turnPhase !== 'discard' || state.currentTurn !== seat) return actions;

    const wallRem = Math.max(0, state.wallEnd - state.wallStart);
    const c = countsFromUids(p.hand);

    // 1. Tsumo
    if (canWinShapeCounts(c, p.melds.length)) {
      const dt = T.tileType(state.lastDrawnUid != null ? state.lastDrawnUid : p.hand[p.hand.length - 1]);
      const isTenhou = seat === state.dealerSeat && state.turnCount === 0 && !state.anyCallMade;
      const isChihou = seat !== state.dealerSeat && !p.firstDiscardDone && !state.anyCallMade;
      const res = scoreHand({
        handUids: p.hand,
        openMelds: p.melds,
        winTileType: dt,
        isTsumo: true,
        seat,
        dealerSeat: state.dealerSeat,
        roundWind: state.roundWind,
        isRiichi: p.riichi,
        isDoubleRiichi: p.doubleRiichi,
        isIppatsu: p.ippatsu,
        isTenhou,
        isChihou,
        isRinshan: state.justDrewFromKong,
        isHaitei: !state.justDrewFromKong && wallRem === 0,
        doraIndicators: state.deadWall.doraInd.slice(0, state.deadWall.revealedDora),
        uraIndicators: state.deadWall.uraInd.slice(0, state.deadWall.revealedDora),
        rules
      });
      if (res.valid && res.hasYaku) actions.push({ type: 'tsumo', score: res });
    }

    // 2. Kyuushu Kyuuhai (Nine Different Terminals/Honors)
    if (rules.abortiveDraws && !p.firstDiscardDone && !state.anyCallMade) {
      let distinct = 0;
      for (const yt of YAOCHU_TYPES) if (c[yt] > 0) distinct++;
      if (distinct >= 9) actions.push({ type: 'kyuushu', count: distinct });
    }

    // 3. Ankan & Kakan
    const canKan = state.deadWall.kanUsed < 4 && wallRem > 0;
    if (canKan) {
      const byType = new Map();
      for (const u of p.hand) {
        const t = T.tileType(u);
        if (!byType.has(t)) byType.set(t, []);
        byType.get(t).push(u);
      }
      for (const [t, uids] of byType) {
        if (uids.length === 4) {
          if (!p.riichi || isRiichiAnkanLegal(p, t, state.lastDrawnUid)) {
            actions.push({ type: 'ankan', tileType: t, useUids: uids.slice(0, 4) });
          }
        }
      }
      if (!p.riichi) {
        for (const m of p.melds) {
          if (m.kind === 'pong') {
            const extra = p.hand.find(u => T.tileType(u) === m.tile);
            if (extra !== undefined) actions.push({ type: 'kakan', tileType: m.tile, useUid: extra });
          }
        }
      }
    }

    // 4. Riichi (menzen, pts >= 1000, wallRem >= 4, discard reaches shape tenpai)
    const isMenzen = p.melds.every(m => m.kind === 'ankan');
    if (!p.riichi && isMenzen && state.scores[seat] >= 1000 && wallRem >= 4) {
      const opts = [];
      const seen = new Set();
      for (const u of p.hand) {
        const t = T.tileType(u);
        if (seen.has(t)) continue;
        seen.add(t);
        c[t]--;
        const waits = getWaitsForCounts(c, p.melds.length);
        c[t]++;
        if (waits.length > 0) opts.push({ uid: u, tileType: t, waits });
      }
      if (opts.length > 0) actions.push({ type: 'riichi', options: opts });
    }

    return actions;
  }

  function makeInitialPlayer(seat) {
    return {
      seat,
      hand: [],
      melds: [],          // { kind: 'chi'|'pong'|'kong'|'ankan', tile, uids: [...], fromSeat }
      discards: [],       // { uid, claimed: false, isRiichiDeclare: false }
      riichi: false,
      doubleRiichi: false,
      ippatsu: false,
      riichiFuriten: false,
      tempFuriten: false,
      firstDiscardDone: false
    };
  }

  // Relative to East, seat order is counter-clockwise. The wall runs clockwise.
  function wallOpening(dice, size, dealerSeat) {
    if (!Array.isArray(dice) || dice.length !== 2 ||
        !dice.every(n => Number.isInteger(n) && n >= 1 && n <= 6)) throw new RangeError('Invalid dice');
    const total = dice.reduce((a, b) => a + b, 0);
    const side = (total - 1) % 4;
    const skip = total;
    const stacks = size === 108 ? [14, 13, 14, 13] : Array(4).fill(size / 8);
    let offset = 0;
    for (let w = 0; w !== side; w = (w + 3) % 4) offset += stacks[w];
    let first = side;
    let index = skip;
    while (index >= stacks[first]) {
      index -= stacks[first];
      first = (first + 3) % 4;
    }
    return {
      dice: dice.slice(), side: (dealerSeat + side) % 4, skip,
      firstSeat: (dealerSeat + first) % 4, firstStack: index + 1,
      offset: ((offset + skip) * 2) % size
    };
  }

  function cutWall(wall, opening) {
    if (!opening) return wall;
    return wall.slice(opening.offset).concat(wall.slice(0, opening.offset));
  }



  function createNewHand(opts) {
    const o = opts || {};
    const rules = normalizeRules(o.rules);
    const roundIndex = o.roundIndex != null ? o.roundIndex : 0;
    const initialDealerSeat = o.initialDealerSeat != null ? o.initialDealerSeat : 0;
    const dealerSeat = o.dealerSeat != null ? o.dealerSeat : (initialDealerSeat + roundIndex) % 4;
    const roundWind = Math.floor(roundIndex / 4);
    const honba = o.honba != null ? o.honba : 0;
    const riichiSticks = o.riichiSticks != null ? o.riichiSticks : 0;
    const seed = o.seed != null ? o.seed : Math.floor(Math.random() * 0xffffffff);
    const rng = createRng(seed);

    const uncut = o.wall ? o.wall.slice() : shuffleArray(T.buildDeckUids(), rng);
    const opening = o.dice ? wallOpening(o.dice, uncut.length, dealerSeat) : null;
    const fullWall = cutWall(uncut, opening);
    const players = [0, 1, 2, 3].map(makeInitialPlayer);
    const startPts = rules.startPts;

    const deadWall = {
      rinshan: fullWall.slice(122, 126),
      doraInd: fullWall.slice(126, 131),
      uraInd: fullWall.slice(131, 136),
      supplement: [],
      revealedDora: 1,
      pendingDoraFlip: 0,
      kanUsed: 0
    };

    const state = {
      rules,
      seed,
      opening,
      roundIndex,
      roundWind,
      dealerSeat,
      initialDealerSeat,
      honba,
      riichiSticks,
      scores: o.scores ? o.scores.slice() : [startPts, startPts, startPts, startPts],
      wall: fullWall.slice(0, 122),
      wallStart: 0,
      wallEnd: 122,
      deadWall,
      players,
      phase: 'playing',       // 'playing' | 'ended'
      turnPhase: 'discard',   // 'discard' | 'claim'
      currentTurn: dealerSeat,
      turnCount: 0,
      anyCallMade: false,
      lastDrawnUid: null,
      lastDiscard: null,      // { uid, seat, isChankan, isAnkanRob, isRiichiDeclare }
      pendingClaims: null,    // { discarderSeat, discardUid, isChankan, isAnkanRob, eligible: { seat: [...] } }
      pendingRiichiSeat: null,
      _pendingRiichiDouble: false,
      justDrewFromKong: false,
      seq: 0,
      controllerEpoch: 0,
      seatEpochs: [0, 0, 0, 0],
      processedReqIds: [],
      log: [],
      result: null,
      undoStack: [],
      redoStack: [],
      matchOver: false,
      puzzleId: o.puzzleId || null
    };

    // Wait for the actual throw before exposing or dealing any tiles.
    if (o.deferDeal) {
      state.phase = state.turnPhase = 'opening';
      state.throwId = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
      state.deadWall.revealedDora = 0;
      return state;
    }

    // Deal 13 tiles per player (52 total)
    // Older fixtures use the original one-at-a-time order. Live tables take two stacks at a time.
    for (let taken = 0; taken < 13;) {
      const packet = opening ? Math.min(4, 13 - taken) : 1;
      for (let off = 0; off < 4; off++) {
        const seat = (dealerSeat + off) % 4;
        for (let j = 0; j < packet; j++) players[seat].hand.push(state.wall[state.wallStart++]);
      }
      taken += packet;
    }
    for (let s = 0; s < 4; s++) players[s].hand = T.sortTiles(players[s].hand);

    // Dealer draws 14th tile
    if (o.customHands) {
      for (let s = 0; s < 4; s++) players[s].hand = o.customHands[s].slice();
      state.wallStart = 53;
      state.lastDrawnUid = o.lastDrawnUid != null ? o.lastDrawnUid : players[dealerSeat].hand[players[dealerSeat].hand.length - 1];
      if (o.doraInd) state.deadWall.doraInd = o.doraInd.slice();
    } else {
      const drawn = state.wall[state.wallStart++];
      players[dealerSeat].hand.push(drawn);
      state.lastDrawnUid = drawn;
    }

    state.log.push({ type: 'deal', roundIndex, dealerSeat, honba, riichiSticks });
    return state;
  }

  function snapshotForUndo(state) {
    const snap = cloneState(state);
    snap.undoStack = [];
    snap.redoStack = [];
    return snap;
  }

  function pushUndo(state) {
    state.undoStack.push(snapshotForUndo(state));
    if (state.undoStack.length > 260) state.undoStack.shift();
    state.redoStack = [];
  }

  function undo(state, steps) {
    const n = Math.max(1, Number(steps) || 1);
    if (state.undoStack.length === 0) return null;
    let cur = state;
    for (let i = 0; i < n && cur.undoStack.length > 0; i++) {
      const prev = cur.undoStack.pop();
      prev.redoStack = cur.redoStack.slice();
      prev.redoStack.push(snapshotForUndo(cur));
      prev.undoStack = cur.undoStack.slice();
      cur = prev;
    }
    return cur;
  }

  function redo(state, steps) {
    const n = Math.max(1, Number(steps) || 1);
    if (state.redoStack.length === 0) return null;
    let cur = state;
    for (let i = 0; i < n && cur.redoStack.length > 0; i++) {
      const next = cur.redoStack.pop();
      next.undoStack = cur.undoStack.slice();
      next.undoStack.push(snapshotForUndo(cur));
      next.redoStack = cur.redoStack.slice();
      cur = next;
    }
    return cur;
  }

  // Draw next tile for seat from live wall
  function drawForSeat(state, seat) {
    if (state.wallStart >= state.wallEnd) {
      finishExhaustiveDraw(state);
      return null;
    }
    const uid = state.wall[state.wallStart++];
    const p = state.players[seat];
    p.hand.push(uid);
    state.lastDrawnUid = uid;
    state.currentTurn = seat;
    state.turnPhase = 'discard';
    state.justDrewFromKong = false;
    return uid;
  }

  function revealPendingDora(state) {
    while (state.deadWall.pendingDoraFlip > 0 && state.deadWall.revealedDora < 5) {
      state.deadWall.pendingDoraFlip--;
      state.deadWall.revealedDora++;
      state.log.push({ type: 'doraFlip', count: state.deadWall.revealedDora });
    }
  }

  function finalizePendingRiichi(state) {
    const rs = state.pendingRiichiSeat;
    if (rs == null) return false;
    state.pendingRiichiSeat = null;
    const p = state.players[rs];
    if (!p.riichi && state.scores[rs] >= 1000) {
      state.scores[rs] -= 1000;
      state.riichiSticks += 1;
      p.riichi = true;
      p.doubleRiichi = Boolean(state._pendingRiichiDouble);
      state._pendingRiichiDouble = false;
      p.ippatsu = true;
      state.log.push({ type: 'riichiOK', seat: rs, doubleRiichi: p.doubleRiichi });
    }
    if (state.rules.abortiveDraws && state.players.every(pl => pl.riichi)) {
      finishAbortiveDraw(state, 'suuchaRiichi');
      return true;
    }
    return false;
  }

  function checkFourKansAbort(state) {
    if (!state.rules.abortiveDraws) return false;
    if (state.deadWall.kanUsed !== 4) return false;
    const kanOwners = new Set();
    for (const pl of state.players) {
      for (const m of pl.melds) {
        if (m.kind === 'kong' || m.kind === 'ankan') kanOwners.add(pl.seat);
      }
    }
    if (kanOwners.size >= 2) {
      finishAbortiveDraw(state, 'suukanSanra');
      return true;
    }
    return false;
  }

  function finishAbortiveDraw(state, reason) {
    state.phase = 'ended';
    state.turnPhase = 'ended';
    state.pendingClaims = null;
    state.pendingRiichiSeat = null;
    state._pendingRiichiDouble = false;
    state.honba += 1; // dealer repeats on abortive draw
    state.result = {
      type: 'abort',
      reason,
      deltas: [0, 0, 0, 0],
      dealerRepeat: true,
      nextRoundIndex: state.roundIndex,
      nextHonba: state.honba,
      nextRiichiSticks: state.riichiSticks
    };
    state.log.push({ type: 'abort', reason });
  }

  function finishExhaustiveDraw(state) {
    state.phase = 'ended';
    state.turnPhase = 'ended';
    state.pendingClaims = null;
    state.pendingRiichiSeat = null;
    state._pendingRiichiDouble = false;

    // Check Nagashi Mangan (all own discards yaochu & none claimed)
    const nagashiSeats = [];
    for (let s = 0; s < 4; s++) {
      const pl = state.players[s];
      if (pl.discards.length > 0 && pl.discards.every(d => !d.claimed && T.isYaochuType(T.tileType(d.uid)))) {
        nagashiSeats.push(s);
      }
    }

    const deltas = [0, 0, 0, 0];
    const tenpaiSeats = [];
    for (let s = 0; s < 4; s++) {
      const waits = getWaitsForCounts(countsFromUids(state.players[s].hand), state.players[s].melds.length);
      if (waits.length > 0) tenpaiSeats.push(s);
    }

    if (nagashiSeats.length > 0) {
      for (const ns of nagashiSeats) {
        const pay = computeWinPayment(2000, ns === state.dealerSeat, true);
        for (let s = 0; s < 4; s++) {
          if (s === ns) continue;
          const amt = (ns === state.dealerSeat) ? pay.each : (s === state.dealerSeat ? pay.dealerPay : pay.childPay);
          deltas[s] -= amt;
          deltas[ns] += amt;
        }
      }
    } else if (tenpaiSeats.length === 1) {
      for (let s = 0; s < 4; s++) deltas[s] = tenpaiSeats.includes(s) ? 3000 : -1000;
    } else if (tenpaiSeats.length === 2) {
      for (let s = 0; s < 4; s++) deltas[s] = tenpaiSeats.includes(s) ? 1500 : -1500;
    } else if (tenpaiSeats.length === 3) {
      for (let s = 0; s < 4; s++) deltas[s] = tenpaiSeats.includes(s) ? 1000 : -3000;
    }

    for (let s = 0; s < 4; s++) state.scores[s] += deltas[s];
    const dealerTenpai = tenpaiSeats.includes(state.dealerSeat);
    const totalRounds = state.rules.length === 'hanchan' ? 8 : 4;
    const nextRoundIndex = dealerTenpai ? state.roundIndex : state.roundIndex + 1;
    const matchOver = !dealerTenpai && nextRoundIndex >= totalRounds;
    state.matchOver = matchOver;
    state.result = {
      type: 'draw',
      reason: nagashiSeats.length > 0 ? 'nagashiMangan' : 'exhaustive',
      tenpaiSeats,
      nagashiSeats,
      deltas,
      dealerRepeat: dealerTenpai,
      nextRoundIndex,
      nextHonba: state.honba + 1,
      nextRiichiSticks: state.riichiSticks
    };
    state.log.push({ type: 'draw', tenpaiSeats, nagashiSeats, deltas });
  }

  function finishWin(state, winners, discarderSeat, isTsumo, winTileUid) {
    state.phase = 'ended';
    state.turnPhase = 'ended';
    state.pendingClaims = null;
    state.pendingRiichiSeat = null;
    state._pendingRiichiDouble = false;

    const deltas = [0, 0, 0, 0];
    const paidRiichiSticks = state.riichiSticks;
    const riichiPot = paidRiichiSticks * 1000;
    const honbaCount = state.honba;
    state.riichiSticks = 0;

    // Sort Ron winners counterclockwise from discarderSeat (head winner takes sticks & honba)
    const sorted = isTsumo ? winners : winners.slice().sort((a, b) => ((a.seat - discarderSeat + 4) % 4) - ((b.seat - discarderSeat + 4) % 4));
    const details = [];

    sorted.forEach((w, idx) => {
      const ws = w.seat;
      const sc = w.score;
      const pay = sc.payment;
      let gain = 0;
      if (isTsumo) {
        for (let s = 0; s < 4; s++) {
          if (s === ws) continue;
          const basePay = (ws === state.dealerSeat) ? pay.each : (s === state.dealerSeat ? pay.dealerPay : pay.childPay);
          const totalPay = basePay + honbaCount * 100;
          deltas[s] -= totalPay;
          gain += totalPay;
        }
        gain += riichiPot;
      } else {
        const extra = idx === 0 ? (riichiPot + honbaCount * 300) : 0;
        const fromDisc = pay.ron + (idx === 0 ? honbaCount * 300 : 0);
        deltas[discarderSeat] -= fromDisc;
        gain = pay.ron + extra;
      }
      deltas[ws] += gain;
      details.push({
        seat: ws,
        isTsumo,
        fromSeat: isTsumo ? ws : discarderSeat,
        score: sc,
        gain,
        tookSticks: idx === 0 ? paidRiichiSticks : 0,
        tookHonba: idx === 0 ? honbaCount : 0
      });
    });

    for (let s = 0; s < 4; s++) state.scores[s] += deltas[s];

    const dealerWon = sorted.some(w => w.seat === state.dealerSeat);
    const totalRounds = state.rules.length === 'hanchan' ? 8 : 4;
    const nextRoundIndex = dealerWon ? state.roundIndex : state.roundIndex + 1;
    const matchOver = !dealerWon && nextRoundIndex >= totalRounds;
    state.matchOver = matchOver;
    const anyRiichiWin = sorted.some(w => state.players[w.seat].riichi);

    state.result = {
      type: 'win',
      isTsumo,
      discarderSeat: isTsumo ? null : discarderSeat,
      winTileUid,
      winners: details,
      deltas,
      showUra: anyRiichiWin,
      uraIndicators: anyRiichiWin ? state.deadWall.uraInd.slice(0, state.deadWall.revealedDora) : [],
      doraIndicators: state.deadWall.doraInd.slice(0, state.deadWall.revealedDora),
      dealerRepeat: dealerWon,
      nextRoundIndex,
      nextHonba: dealerWon ? state.honba + 1 : 0,
      nextRiichiSticks: 0
    };
    state.log.push({ type: 'win', isTsumo, winners: details.map(d => ({ seat: d.seat, han: d.score.han, fu: d.score.fu, gain: d.gain })) });
  }

  // ---- Core Gameplay Actions ----
  function discardTile(state, seat, uid, declareRiichi) {
    if (state.phase !== 'playing' || state.turnPhase !== 'discard' || state.currentTurn !== seat) {
      return { ok: false, error: 'not_your_turn' };
    }
    const p = state.players[seat];
    const idx = p.hand.indexOf(uid);
    if (idx < 0) return { ok: false, error: 'tile_not_in_hand' };

    if (p.riichi && state.lastDrawnUid !== null && uid !== state.lastDrawnUid) {
      return { ok: false, error: 'riichi_locked' };
    }

    if (declareRiichi) {
      const isMenzen = p.melds.every(m => m.kind === 'ankan');
      const wallRem = Math.max(0, state.wallEnd - state.wallStart);
      if (p.riichi || !isMenzen || state.scores[seat] < 1000 || wallRem < 4) {
        return { ok: false, error: 'cannot_riichi' };
      }
      const remC = countsFromUids(p.hand);
      remC[T.tileType(uid)]--;
      if (getWaitsForCounts(remC, p.melds.length).length === 0) {
        return { ok: false, error: 'riichi_not_tenpai' };
      }
    }

    pushUndo(state);
    state.seq = (state.seq || 0) + 1;
    // Clear own same-turn temporary furiten & ippatsu (if we discard after our riichi turn without winning)
    p.tempFuriten = false;
    if (p.riichi) p.ippatsu = false;

    const wasFirstDiscard = !p.firstDiscardDone;
    p.hand.splice(idx, 1);
    p.hand = T.sortTiles(p.hand);
    p.firstDiscardDone = true;

    if (declareRiichi) {
      state.pendingRiichiSeat = seat;
      state._pendingRiichiDouble = wasFirstDiscard && !state.anyCallMade;
    }

    p.discards.push({ uid, claimed: false, isRiichiDeclare: Boolean(declareRiichi) });
    state.lastDiscard = { uid, seat, isChankan: false, isAnkanRob: false, isRiichiDeclare: Boolean(declareRiichi) };
    state.justDrewFromKong = false;
    state.turnCount += 1;
    state.log.push({ type: 'discard', seat, uid, riichi: Boolean(declareRiichi) });

    // Collect legal claims from the other 3 seats
    const eligible = {};
    let anyClaim = false;
    for (let off = 1; off < 4; off++) {
      const s = (seat + off) % 4;
      const cls = getLegalClaimsForSeat(state, s, uid, seat, false, false);
      if (cls.length > 0) {
        eligible[s] = cls;
        anyClaim = true;
      }
    }

    if (anyClaim) {
      state.turnPhase = 'claim';
      state.pendingClaims = { discarderSeat: seat, discardUid: uid, isChankan: false, isAnkanRob: false, eligible };
      return { ok: true, pendingClaims: state.pendingClaims };
    }

    // No claims — apply temporary/riichi furiten check for shape-only missed waits, reveal pending dora, finalize riichi
    applyMissedShapeFuriten(state, seat, uid, new Set());
    revealPendingDora(state);
    if (finalizePendingRiichi(state)) return { ok: true, ended: true };

    // Suufon Renda check after no Ron claims
    if (state.rules.abortiveDraws && !state.anyCallMade && state.players.every(pl => pl.discards.length === 1)) {
      const ft = state.players.map(pl => T.tileType(pl.discards[0].uid));
      if (ft[0] >= 27 && ft[0] <= 30 && ft.every(t => t === ft[0])) {
        finishAbortiveDraw(state, 'suufonRenda');
        return { ok: true, ended: true };
      }
    }

    // Check Suukan Sanra (4 kans by >=2 players) after discard is safe
    if (checkFourKansAbort(state)) return { ok: true, ended: true };

    drawForSeat(state, (seat + 1) % 4);
    return { ok: true };
  }

  function applyMissedShapeFuriten(state, discarderSeat, discardUid, winnersSet) {
    const dt = T.tileType(discardUid);
    for (let s = 0; s < 4; s++) {
      if (s === discarderSeat || winnersSet.has(s)) continue;
      const pl = state.players[s];
      if (canCheckShapeRon(pl, dt)) {
        pl.tempFuriten = true;
        if (pl.riichi) pl.riichiFuriten = true;
      }
    }
  }

  function resolveClaims(state, declarations) {
    if (state.phase !== 'playing' || state.turnPhase !== 'claim' || !state.pendingClaims) {
      return { ok: false, error: 'no_pending_claims' };
    }
    const pc = state.pendingClaims;
    const discarderSeat = pc.discarderSeat;
    const discardUid = pc.discardUid;

    // Validate submitted declarations
    const clean = [];
    for (const d of declarations || []) {
      if (!d || d.action == null || d.action.type === 'pass') continue;
      const allowed = pc.eligible[d.seat] || [];
      if (d.action.type === 'ron' && allowed.some(a => a.type === 'ron')) {
        clean.push({ seat: d.seat, action: allowed.find(a => a.type === 'ron') });
      } else if (d.action.type === 'kong' && allowed.some(a => a.type === 'kong')) {
        clean.push({ seat: d.seat, action: allowed.find(a => a.type === 'kong') });
      } else if (d.action.type === 'pong' && allowed.some(a => a.type === 'pong')) {
        clean.push({ seat: d.seat, action: allowed.find(a => a.type === 'pong') });
      } else if (d.action.type === 'chi') {
        const match = allowed.find(a => a.type === 'chi' && a.combo.join(',') === (d.action.combo || []).join(','));
        if (match) clean.push({ seat: d.seat, action: match });
      }
    }

    pushUndo(state);
    state.seq = (state.seq || 0) + 1;
    const result = arbitrateClaims(clean, discarderSeat, state.rules);
    state.pendingClaims = null;

    if (result.type === 'abort_sanchahou') {
      finishAbortiveDraw(state, 'sanchahou');
      return { ok: true, ended: true };
    }

    if (result.type === 'ron') {
      const winnerObjs = result.winners.map(w => ({ seat: w.seat, score: w.action.score }));
      if (!pc.isChankan && !pc.isAnkanRob) {
        const disc = state.players[discarderSeat].discards;
        if (disc.length > 0 && disc[disc.length - 1].uid === discardUid) disc[disc.length - 1].claimed = true;
      }
      // Pending Riichi declaration tile was Ronned => Riichi NOT charged!
      state.pendingRiichiSeat = null;
      state._pendingRiichiDouble = false;
      finishWin(state, winnerObjs, discarderSeat, false, discardUid);
      return { ok: true, ended: true, winners: winnerObjs };
    }

    // Nobody won by Ron — apply furiten to seats that passed/missed shape win
    applyMissedShapeFuriten(state, discarderSeat, discardUid, new Set());

    // Finalize pending riichi declaration if no Ron happened!
    if (!pc.isChankan && !pc.isAnkanRob) {
      if (finalizePendingRiichi(state)) return { ok: true, ended: true };
    }

    if (result.type === 'pass') {
      if (pc.isChankan || pc.isAnkanRob) {
        // Kakan/Ankan succeeds — draw rinshan tile!
        completeKanDraw(state, discarderSeat, pc.isAnkanRob);
        return { ok: true };
      }
      revealPendingDora(state);
      if (checkFourKansAbort(state)) return { ok: true, ended: true };
      drawForSeat(state, (discarderSeat + 1) % 4);
      return { ok: true };
    }

    // Clear ALL players' ippatsu on any chi/pong/daiminkan call
    state.anyCallMade = true;
    for (const pl of state.players) pl.ippatsu = false;
    revealPendingDora(state);

    const winner = result.winners[0];
    const ws = winner.seat;
    const wp = state.players[ws];
    const discArr = state.players[discarderSeat].discards;
    if (discArr.length > 0 && discArr[discArr.length - 1].uid === discardUid) discArr[discArr.length - 1].claimed = true;

    if (result.type === 'chi' || result.type === 'pong') {
      const use = winner.action.useUids;
      wp.hand = wp.hand.filter(u => !use.includes(u));
      wp.melds.push({ kind: result.type, tile: result.type === 'chi' ? Math.min(winner.action.tileType, ...winner.action.combo) : winner.action.tileType, uids: use.concat([discardUid]), fromSeat: discarderSeat, calledUid: discardUid });
      wp.tempFuriten = false;
      state.currentTurn = ws;
      state.turnPhase = 'discard';
      state.lastDrawnUid = null;
      state.log.push({ type: result.type, seat: ws, from: discarderSeat, uid: discardUid });
      return { ok: true };
    }

    if (result.type === 'kong') {
      const use = winner.action.useUids;
      wp.hand = wp.hand.filter(u => !use.includes(u));
      wp.melds.push({ kind: 'kong', tile: winner.action.tileType, uids: use.concat([discardUid]), fromSeat: discarderSeat, calledUid: discardUid });
      wp.tempFuriten = false;
      state.deadWall.pendingDoraFlip += 1;
      state.log.push({ type: 'kong', seat: ws, from: discarderSeat, uid: discardUid });
      completeKanDraw(state, ws, false);
      return { ok: true };
    }

    return { ok: true };
  }

  function completeKanDraw(state, seat, isAnkan) {
    if (state.deadWall.rinshan.length === 0 || state.wallEnd <= state.wallStart) {
      finishExhaustiveDraw(state);
      return null;
    }
    const uid = state.deadWall.rinshan.shift();
    state.deadWall.kanUsed += 1;
    // Replenish dead wall from end of live wall so dead wall always has 14 tiles
    state.deadWall.supplement.push(state.wall[--state.wallEnd]);

    if (isAnkan && state.deadWall.revealedDora < 5) {
      state.deadWall.revealedDora += 1;
      state.log.push({ type: 'doraFlip', count: state.deadWall.revealedDora });
    }

    const p = state.players[seat];
    p.hand.push(uid);
    state.lastDrawnUid = uid;
    state.currentTurn = seat;
    state.turnPhase = 'discard';
    state.justDrewFromKong = true;
    return uid;
  }

  function declareTsumo(state, seat) {
    const acts = getSelfActions(state, seat);
    const tsumo = acts.find(a => a.type === 'tsumo');
    if (!tsumo) return { ok: false, error: 'cannot_tsumo' };
    pushUndo(state);
    state.seq = (state.seq || 0) + 1;
    finishWin(state, [{ seat, score: tsumo.score }], null, true, state.lastDrawnUid);
    return { ok: true, ended: true };
  }

  function declareKyuushu(state, seat) {
    const acts = getSelfActions(state, seat);
    if (!acts.some(a => a.type === 'kyuushu')) return { ok: false, error: 'cannot_kyuushu' };
    pushUndo(state);
    state.seq = (state.seq || 0) + 1;
    finishAbortiveDraw(state, 'kyuushuKyuuhai');
    return { ok: true, ended: true };
  }

  function declareAnkan(state, seat, tileType) {
    const acts = getSelfActions(state, seat);
    const act = acts.find(a => a.type === 'ankan' && a.tileType === tileType);
    if (!act) return { ok: false, error: 'cannot_ankan' };
    pushUndo(state);
    state.seq = (state.seq || 0) + 1;
    // Clear all players' ippatsu on Ankan
    for (const pl of state.players) pl.ippatsu = false;
    state.anyCallMade = true;

    const p = state.players[seat];
    const use = act.useUids;
    p.hand = p.hand.filter(u => !use.includes(u));
    p.melds.push({ kind: 'ankan', tile: tileType, uids: use.slice(), fromSeat: seat });
    state.log.push({ type: 'ankan', seat, tileType });

    // Check Kokushi rob on Ankan!
    const eligible = {};
    let anyClaim = false;
    for (let off = 1; off < 4; off++) {
      const s = (seat + off) % 4;
      const cls = getLegalClaimsForSeat(state, s, use[0], seat, false, true);
      if (cls.length > 0) { eligible[s] = cls; anyClaim = true; }
    }
    if (anyClaim) {
      state.turnPhase = 'claim';
      state.lastDiscard = { uid: use[0], seat, isChankan: false, isAnkanRob: true };
      state.pendingClaims = { discarderSeat: seat, discardUid: use[0], isChankan: false, isAnkanRob: true, eligible };
      return { ok: true, pendingClaims: state.pendingClaims };
    }

    completeKanDraw(state, seat, true);
    return { ok: true };
  }

  function declareKakan(state, seat, tileType) {
    const acts = getSelfActions(state, seat);
    const act = acts.find(a => a.type === 'kakan' && a.tileType === tileType);
    if (!act) return { ok: false, error: 'cannot_kakan' };
    pushUndo(state);
    state.seq = (state.seq || 0) + 1;
    for (const pl of state.players) pl.ippatsu = false;
    state.anyCallMade = true;

    const p = state.players[seat];
    const meld = p.melds.find(m => m.kind === 'pong' && m.tile === tileType);
    p.hand = p.hand.filter(u => u !== act.useUid);
    meld.kind = 'kong';
    meld.uids.push(act.useUid);
    meld.addedUid = act.useUid;
    state.deadWall.pendingDoraFlip += 1;
    state.log.push({ type: 'kakan', seat, tileType, uid: act.useUid });

    // Robbing the Kong (Chankan) check
    const eligible = {};
    let anyClaim = false;
    for (let off = 1; off < 4; off++) {
      const s = (seat + off) % 4;
      const cls = getLegalClaimsForSeat(state, s, act.useUid, seat, true, false);
      if (cls.length > 0) { eligible[s] = cls; anyClaim = true; }
    }
    if (anyClaim) {
      state.turnPhase = 'claim';
      state.lastDiscard = { uid: act.useUid, seat, isChankan: true, isAnkanRob: false };
      state.pendingClaims = { discarderSeat: seat, discardUid: act.useUid, isChankan: true, isAnkanRob: false, eligible };
      return { ok: true, pendingClaims: state.pendingClaims };
    }

    completeKanDraw(state, seat, false);
    return { ok: true };
  }

  // ---- Record Export / Import (RIICHI-MAHJONG-RECORD v1) ----
  function exportRecordText(state) {
    const payload = {
      format: 'RIICHI-MAHJONG-RECORD',
      version: 1,
      rules: state.rules,
      seed: state.seed,
      opening: state.opening || null,
      roundIndex: state.roundIndex,
      dealerSeat: state.dealerSeat,
      initialDealerSeat: state.initialDealerSeat,
      honba: state.honba,
      riichiSticks: state.riichiSticks,
      scores: state.scores,
      wall: state.wall,
      wallStart: state.wallStart,
      wallEnd: state.wallEnd,
      deadWall: state.deadWall,
      players: state.players,
      phase: state.phase,
      turnPhase: state.turnPhase,
      currentTurn: state.currentTurn,
      turnCount: state.turnCount,
      anyCallMade: state.anyCallMade,
      lastDrawnUid: state.lastDrawnUid,
      lastDiscard: state.lastDiscard,
      pendingClaims: state.pendingClaims,
      pendingRiichiSeat: state.pendingRiichiSeat,
      _pendingRiichiDouble: Boolean(state._pendingRiichiDouble),
      justDrewFromKong: state.justDrewFromKong,
      seq: state.seq || 0,
      controllerEpoch: state.controllerEpoch || 0,
      seatEpochs: Array.isArray(state.seatEpochs) ? state.seatEpochs.slice(0, 4) : [0, 0, 0, 0],
      processedReqIds: Array.isArray(state.processedReqIds) ? state.processedReqIds.slice(-64) : [],
      log: state.log,
      result: state.result,
      matchOver: Boolean(state.matchOver),
      puzzleId: state.puzzleId
    };
    return 'RIICHI-MAHJONG-RECORD v1\n' + JSON.stringify(payload);
  }

  function importRecordText(text) {
    const s = String(text || '').trim();
    const lines = s.split(/\r?\n/);
    if (!lines[0] || !lines[0].startsWith('RIICHI-MAHJONG-RECORD')) {
      return { ok: false, error: 'bad_header' };
    }
    try {
      const data = JSON.parse(lines.slice(1).join('\n'));
      if (!data || !Array.isArray(data.players) || data.players.length !== 4 || !Array.isArray(data.scores) || data.scores.length !== 4) {
        return { ok: false, error: 'bad_payload' };
      }
      data.rules = normalizeRules(data.rules);
      // v1 records store the round index. Rebuild the prevailing wind for UI, AI and scoring.
      if (!Number.isInteger(data.roundIndex) || data.roundIndex < 0) return { ok: false, error: 'bad_payload' };
      data.roundWind = Math.floor(data.roundIndex / 4);
      data._pendingRiichiDouble = Boolean(data._pendingRiichiDouble);
      data.seq = Number.isInteger(data.seq) ? data.seq : 0;
      data.controllerEpoch = Number.isInteger(data.controllerEpoch) ? data.controllerEpoch : 0;
      data.seatEpochs = Array.isArray(data.seatEpochs) && data.seatEpochs.length === 4 ? data.seatEpochs.slice() : [0, 0, 0, 0];
      data.processedReqIds = Array.isArray(data.processedReqIds) ? data.processedReqIds.slice(-64) : [];
      data.undoStack = [];
      data.redoStack = [];
      data.matchOver = Boolean(data.matchOver);
      return { ok: true, state: data };
    } catch {
      return { ok: false, error: 'bad_json' };
    }
  }

  // ---- Control Epoch, Idempotent Action Entry & Strict Info Isolation ----
  function bumpSeatEpoch(state, seat) {
    if (!state) return state;
    state.controllerEpoch = (state.controllerEpoch || 0) + 1;
    if (!Array.isArray(state.seatEpochs) || state.seatEpochs.length !== 4) state.seatEpochs = [0, 0, 0, 0];
    if (seat >= 0 && seat < 4) state.seatEpochs[seat] = (state.seatEpochs[seat] || 0) + 1;
    return state;
  }

  function applyAction(state, action) {
    if (!state || !action || typeof action !== 'object') return { ok: false, error: 'bad_action', state };
    if (!Array.isArray(state.processedReqIds)) state.processedReqIds = [];
    if (!Array.isArray(state.seatEpochs) || state.seatEpochs.length !== 4) state.seatEpochs = [0, 0, 0, 0];
    if (action.reqId && state.processedReqIds.includes(action.reqId)) {
      return { ok: true, duplicate: true, state };
    }
    if (typeof action.seq === 'number' && action.seq <= (state.seq || 0)) {
      return { ok: false, error: 'stale_seq', ignored: true, state };
    }
    if (typeof action.controllerEpoch === 'number' && action.seat >= 0 && action.seat < 4 &&
        action.controllerEpoch < (state.seatEpochs[action.seat] || 0)) {
      return { ok: false, error: 'stale_epoch', ignored: true, state };
    }
    let res;
    if (action.type === 'discard') res = discardTile(state, action.seat, action.uid, action.riichi);
    else if (action.type === 'claim') res = resolveClaims(state, action.declarations);
    else if (action.type === 'tsumo') res = declareTsumo(state, action.seat);
    else if (action.type === 'kyuushu') res = declareKyuushu(state, action.seat);
    else if (action.type === 'ankan') res = declareAnkan(state, action.seat, action.tileType);
    else if (action.type === 'kakan') res = declareKakan(state, action.seat, action.tileType);
    else return { ok: false, error: 'unknown_action', state };
    if (res.ok && action.reqId) {
      state.processedReqIds.push(action.reqId);
      if (state.processedReqIds.length > 64) state.processedReqIds.shift();
    }
    return Object.assign({ state }, res);
  }

  function sanitizeStateForPlayer(state, targetSeat) {
    const copy = cloneState(state);
    copy.seed = 0;
    copy.wall = [];
    copy.undoStack = [];
    copy.redoStack = [];
    copy.processedReqIds = [];
    const showUra = copy.phase === 'ended' && Boolean(copy.result && copy.result.showUra);
    if (copy.deadWall) {
      if (!showUra && Array.isArray(copy.deadWall.uraInd)) {
        copy.deadWall.uraInd = copy.deadWall.uraInd.map(() => -1);
      }
      if (Array.isArray(copy.deadWall.rinshan)) copy.deadWall.rinshan = copy.deadWall.rinshan.map(() => -1);
      if (Array.isArray(copy.deadWall.supplement)) copy.deadWall.supplement = copy.deadWall.supplement.map(() => -1);
      if (copy.phase !== 'ended') {
        const rev = copy.deadWall.revealedDora ?? 1;
        if (Array.isArray(copy.deadWall.doraInd)) copy.deadWall.doraInd = copy.deadWall.doraInd.map((u, i) => (i < rev ? u : -1));
      }
    }
    if (copy.phase !== 'ended') {
      if (copy.currentTurn !== targetSeat) copy.lastDrawnUid = null;
      copy.players.forEach((p, idx) => {
        if (idx !== targetSeat) {
          p.hand = p.hand.map(() => -1);
          if (Array.isArray(p.melds)) {
            p.melds = p.melds.map(m => m.kind === 'ankan'
              ? { kind: m.kind, tile: -1, uids: [], fromSeat: m.fromSeat }
              : m);
          }
        }
      });
      if (copy.pendingClaims && copy.pendingClaims.eligible) {
        const filtered = {};
        if (targetSeat >= 0 && targetSeat < 4 && copy.pendingClaims.eligible[targetSeat]) {
          filtered[targetSeat] = copy.pendingClaims.eligible[targetSeat];
        }
        copy.pendingClaims.eligible = filtered;
      }
    }
    return copy;
  }

  // ---- 8 Curated Japanese Riichi WWYD / Tenpai / Defense Puzzles ----
  function makeUidsFromCodes(codes, sharedUsed) {
    const used = sharedUsed || new Set();
    return codes.map(code => {
      const raw = String(code).trim();
      const isAka = raw[0] === '0';
      const t = T.parseTileCode(raw);
      if (isAka) {
        const akaUid = t === 4 ? T.AKA_5M : t === 13 ? T.AKA_5P : T.AKA_5S;
        used.add(akaUid);
        return akaUid;
      }
      for (let off = 0; off < 4; off++) {
        const uid = t * 4 + off;
        // avoid accidentally grabbing aka copy when normal '5m' specified
        if (off === 0 && (uid === T.AKA_5M || uid === T.AKA_5P || uid === T.AKA_5S)) continue;
        if (!used.has(uid)) { used.add(uid); return uid; }
      }
      return t * 4;
    });
  }

  const PUZZLES = [
    {
      id: 'wwyd-1', titleKey: 'pz1Title', descKey: 'pz1Desc',
      hand: ['2m','3m','4m','5p','6p','7p','3s','4s','6s','7s','8s','9p','9p','E'],
      dora: ['1m'], bestDiscards: ['E'], oppRiichi: false
    },
    {
      id: 'wwyd-2', titleKey: 'pz2Title', descKey: 'pz2Desc',
      hand: ['2m','3m','4m','5m','5m','4p','5p','6p','2s','3s','7s','8s','9s','9s'],
      dora: ['3p'], bestDiscards: ['9s'], oppRiichi: false
    },
    {
      id: 'wwyd-3', titleKey: 'pz3Title', descKey: 'pz3Desc',
      hand: ['1m','2m','3m','4m','5m','2p','3p','4p','4p','5p','6p','5s','6s','7s'],
      dora: ['8p'], bestDiscards: ['1m'], oppRiichi: false
    },
    {
      id: 'wwyd-4', titleKey: 'pz4Title', descKey: 'pz4Desc',
      hand: ['2m','3m','4m','5m','6m','7m','8m','9m','3p','4p','5p','C','C','6m'],
      dora: ['1p'], bestDiscards: ['9m'], oppRiichi: false
    },
    {
      id: 'wwyd-5', titleKey: 'pz5Title', descKey: 'pz5Desc',
      hand: ['1m','2m','3m','4m','5m','6m','7m','8m','9m','2p','3p','5s','5s','N'],
      dora: ['4s'], bestDiscards: ['N'], oppRiichi: false
    },
    {
      id: 'wwyd-6', titleKey: 'pz6Title', descKey: 'pz6Desc',
      hand: ['2m','2m','5m','5m','3p','3p','7p','7p','4s','4s','8s','8s','1m','F'],
      dora: ['2s'], bestDiscards: ['1m','F'], oppRiichi: false
    },
    {
      id: 'wwyd-7', titleKey: 'pz7Title', descKey: 'pz7Desc',
      hand: ['1m','4m','7m','2p','5p','8p','3s','6s','9s','E','S','W','P','4m'],
      oppDiscards: ['E'], dora: ['2m'], bestDiscards: ['E'], oppRiichi: true
    },
    {
      id: 'wwyd-8', titleKey: 'pz8Title', descKey: 'pz8Desc',
      hand: ['2m','2m','3m','3m','4m','4m','5p','6p','7p','3s','4s','8s','8s','9s'],
      dora: ['1s'], bestDiscards: ['9s'], oppRiichi: false
    }
  ];

  function createPuzzleState(puzzleId, rules) {
    const pz = PUZZLES.find(p => p.id === puzzleId) || PUZZLES[0];
    const used = new Set();
    const handUids = makeUidsFromCodes(pz.hand, used);
    const doraUids = makeUidsFromCodes(pz.dora, used);
    const oppDiscUids = pz.oppDiscards ? makeUidsFromCodes(pz.oppDiscards, used) : [];
    const pool = T.buildDeckUids().filter(u => !used.has(u));
    // Construct a strictly bijective 136-tile arrangement:
    //   0..13   = player 0 hand (14 tiles)
    //   14..52  = players 1..3 hands (39 tiles)
    //   53..121 = live wall (69 tiles minus oppDiscUids length)
    //   122..125 = rinshan (4), 126..130 = doraInd (5), 131..135 = uraInd (5)
    let pCur = 0;
    const h1 = pool.slice(pCur, pCur + 13); pCur += 13;
    const h2 = pool.slice(pCur, pCur + 13); pCur += 13;
    const h3 = pool.slice(pCur, pCur + 13); pCur += 13;
    const extraDoraCount = 5 - doraUids.length;
    const dora5 = doraUids.concat(pool.slice(pCur, pCur + extraDoraCount)); pCur += extraDoraCount;
    const ura5 = pool.slice(pCur, pCur + 5); pCur += 5;
    const rinshan4 = pool.slice(pCur, pCur + 4); pCur += 4;
    const liveRest = pool.slice(pCur); // exactly 69 - oppDiscUids.length tiles

    const fullWall = handUids.concat(h1, h2, h3, liveRest, oppDiscUids, rinshan4, dora5, ura5);
    const st = createNewHand({
      rules: normalizeRules(rules),
      dealerSeat: 0,
      roundIndex: 0,
      seed: 1001,
      wall: fullWall,
      customHands: [handUids, h1, h2, h3],
      lastDrawnUid: handUids[handUids.length - 1],
      doraInd: dora5,
      puzzleId: pz.id
    });
    if (oppDiscUids.length > 0) {
      st.wallEnd -= oppDiscUids.length;
      if (pz.oppRiichi) st.players[2].riichi = true;
      for (const du of oppDiscUids) {
        st.players[2].discards.push({ uid: du, claimed: false, isRiichiDeclare: Boolean(pz.oppRiichi) });
      }
    }
    return st;
  }

  function nextHand(state, extraOpts) {
    const res = state.result;
    const extra = extraOpts || {};
    if (!res) return createNewHand(Object.assign({ rules: state.rules, scores: state.scores }, extra));
    const nextIdx = res.nextRoundIndex;
    if (state.matchOver) {
      return createNewHand(Object.assign({
        rules: state.rules,
        roundIndex: 0,
        initialDealerSeat: state.initialDealerSeat,
        honba: 0,
        riichiSticks: 0
      }, extra));
    }
    return createNewHand(Object.assign({
      rules: state.rules,
      roundIndex: nextIdx,
      initialDealerSeat: state.initialDealerSeat,
      honba: res.nextHonba,
      riichiSticks: res.nextRiichiSticks,
      scores: state.scores.slice()
    }, extra));
  }

  const api = {
    DEFAULT_RULES,
    RULE_PRESETS,
    YAOCHU_TYPES,
    PUZZLES,
    wallOpening,
    validTablePoint,
    normalizeRules,
    detectPreset,
    encodeRules,
    decodeRules,
    createRng,
    shuffleArray,
    countsFromUids,
    countsFromTypes,
    cloneState,
    ceil10,
    ceil100,
    findStandardDecompositions,
    isChiitoitsu,
    isKokushi,
    isChuuren,
    canWinShapeCounts,
    getWaitsForCounts,
    countDoraInUids,
    computeBasicPoints,
    computeWinPayment,
    scoreHand,
    isDiscardFuriten,
    isPlayerFuriten,
    canCheckShapeRon,
    canRonWin,
    getLegalChiCombos,
    getLegalClaimsForSeat,
    arbitrateClaims,
    isRiichiAnkanLegal,
    getSelfActions,
    createNewHand,
    nextHand,
    undo,
    redo,
    discardTile,
    resolveClaims,
    declareTsumo,
    declareKyuushu,
    declareAnkan,
    declareKakan,
    bumpSeatEpoch,
    applyAction,
    sanitizeStateForPlayer,
    exportRecordText,
    importRecordText,
    createPuzzleState
  };

  root.RmjCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
