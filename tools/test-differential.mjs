/*
 * Gate 1: Independent Reference Model Differential Tests for Japanese Riichi Mahjong (136 tiles).
 * Does NOT reuse rmj-core.js decomposition or scoring formulas!
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const T = require('../mahjong-tiles.js');
const C = require('../rmj-core.js');

// Independent reference shape validator (4 melds + 1 pair, chiitoi, kokushi)
function refMelds(c, rem) {
  if (rem === 0) return c.every(x => x === 0);
  const i = c.findIndex(x => x > 0);
  if (i < 0) return false;
  if (c[i] >= 3) {
    c[i] -= 3;
    if (refMelds(c, rem - 1)) { c[i] += 3; return true; }
    c[i] += 3;
  }
  if (i < 27 && i % 9 <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
    c[i]--; c[i + 1]--; c[i + 2]--;
    if (refMelds(c, rem - 1)) { c[i]++; c[i + 1]++; c[i + 2]++; return true; }
    c[i]++; c[i + 1]++; c[i + 2]++;
  }
  return false;
}
function refCanWin14(counts) {
  if (counts.reduce((a, b) => a + b, 0) !== 14) return false;
  if (counts.some(x => x < 0 || x > 4)) return false;
  // Chiitoitsu
  if (counts.filter(x => x === 2).length === 7) return true;
  // Kokushi
  const y = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];
  if (y.every(t => counts[t] >= 1) && y.filter(t => counts[t] === 2).length === 1) return true;
  // Standard
  for (let p = 0; p < 34; p++) {
    if (counts[p] >= 2) {
      counts[p] -= 2;
      const ok = refMelds(counts, 4);
      counts[p] += 2;
      if (ok) return true;
    }
  }
  return false;
}
function typesFrom(codes) { return codes.map(s => T.parseTileCode(s)); }
function uidsFrom(codes) {
  const used = new Set();
  return codes.map(s => {
    const isAka = s[0] === '0';
    const t = T.parseTileCode(s);
    if (isAka) {
      const a = t === 4 ? T.AKA_5M : t === 13 ? T.AKA_5P : T.AKA_5S;
      used.add(a); return a;
    }
    for (let o = 0; o < 4; o++) {
      const u = t * 4 + o;
      if (o === 0 && (u === T.AKA_5M || u === T.AKA_5P || u === T.AKA_5S)) continue;
      if (!used.has(u)) { used.add(u); return u; }
    }
    return t * 4;
  });
}

let checks = 0;
const rng = C.createRng(20261225);

// 1. 1,000 random winning & mutated non-winning hands vs independent reference model
for (let i = 0; i < 600; i++) {
  const c = new Array(34).fill(0);
  // Build valid 4-meld + 1-pair hand
  const pair = Math.floor(rng() * 34);
  c[pair] += 2;
  let built = 0;
  let guard = 0;
  while (built < 4 && guard++ < 80) {
    if (rng() < 0.45) {
      const t = Math.floor(rng() * 34);
      if (c[t] <= 1) { c[t] += 3; built++; }
    } else {
      const su = Math.floor(rng() * 3);
      const r = Math.floor(rng() * 7);
      const t = su * 9 + r;
      if (c[t] < 4 && c[t + 1] < 4 && c[t + 2] < 4) { c[t]++; c[t + 1]++; c[t + 2]++; built++; }
    }
  }
  if (built !== 4) continue;
  assert.equal(C.canWinShapeCounts(Int8Array.from(c), 0), refCanWin14(c.slice()));
  checks++;
  // Mutate 1 tile to test non-winning mismatch parity
  const from = c.findIndex(x => x > 0);
  const to = (from + 1 + Math.floor(rng() * 32)) % 34;
  if (c[to] < 4) {
    c[from]--; c[to]++;
    assert.equal(C.canWinShapeCounts(Int8Array.from(c), 0), refCanWin14(c.slice()));
    checks++;
  }
}

// 2. Chiitoitsu strictly rejects 4-of-a-kind as two pairs
{
  const fourKind = typesFrom(['1m','1m','1m','1m','2p','2p','3p','3p','4s','4s','5s','5s','E','E']);
  assert.equal(C.isChiitoitsu(C.countsFromTypes(fourKind), 0), false);
  const valid7 = typesFrom(['1m','1m','2m','2m','3p','3p','4p','4p','5s','5s','E','E','P','P']);
  assert.equal(C.isChiitoitsu(C.countsFromTypes(valid7), 0), true);
  const sc = C.scoreHand({ handTypes: valid7, openMelds: [], winTileType: T.parseTileCode('P'), isTsumo: false, seat: 1, dealerSeat: 0, roundWind: 0 });
  assert.equal(sc.han, 2);
  assert.equal(sc.fu, 25);
  assert.equal(sc.totalPts, 1600); // 25 * 2^(2+2) = 400 -> 4*400=1600
  checks += 3;
}

// 3. Pinfu Tsumo (20 fu) vs Pinfu Ron (30 fu) & Open Pinfu-shape Ron (30 fu forced)
{
  const hand = typesFrom(['1m','2m','3m','4p','5p','6p','2s','3s','4s','6s','7s','8s','9m','9m']);
  const tsumo = C.scoreHand({ handTypes: hand, openMelds: [], winTileType: T.parseTileCode('4p'), isTsumo: true, seat: 1, dealerSeat: 0, roundWind: 0 });
  assert.equal(tsumo.hasYaku, true);
  assert.ok(tsumo.yaku.some(y => y.key === 'pinfu'));
  assert.ok(tsumo.yaku.some(y => y.key === 'tsumo'));
  assert.equal(tsumo.han, 2);
  assert.equal(tsumo.fu, 20); // Pinfu Tsumo = 20 fu!
  assert.equal(tsumo.payment.dealerPay, 700);
  assert.equal(tsumo.payment.childPay, 400);

  const ron = C.scoreHand({ handTypes: hand, openMelds: [], winTileType: T.parseTileCode('4p'), isTsumo: false, seat: 1, dealerSeat: 0, roundWind: 0 });
  assert.equal(ron.han, 1);
  assert.equal(ron.fu, 30); // Pinfu Ron = 30 fu!
  assert.equal(ron.totalPts, 1000);

  // Open Tanyao all-sequence Ron => forced 30 fu!
  const openHand = typesFrom(['2m','3m','4m','4p','5p','6p','2s','3s','4s','5s','5s']);
  const openRes = C.scoreHand({
    handTypes: openHand, openMelds: [{ kind: 'chi', tile: 14, uids: [], fromSeat: 0 }],
    winTileType: T.parseTileCode('4m'), isTsumo: false, seat: 1, dealerSeat: 0, roundWind: 0,
    rules: Object.assign({}, C.DEFAULT_RULES, { kuitan: true })
  });
  assert.equal(openRes.hasYaku, true);
  assert.equal(openRes.fu, 30);
  checks += 3;
}

// 4. Kuitan toggle: open Tanyao allowed vs forbidden
{
  const hand = typesFrom(['2m','3m','4m','4p','5p','6p','2s','3s','4s','5s','5s']);
  const openOn = C.scoreHand({ handTypes: hand, openMelds: [{ kind: 'chi', tile: 14, uids: [] }], winTileType: T.parseTileCode('4m'), isTsumo: false, seat: 1, dealerSeat: 0, roundWind: 0, rules: { kuitan: true } });
  const openOff = C.scoreHand({ handTypes: hand, openMelds: [{ kind: 'chi', tile: 14, uids: [] }], winTileType: T.parseTileCode('4m'), isTsumo: false, seat: 1, dealerSeat: 0, roundWind: 0, rules: { kuitan: false } });
  assert.equal(openOn.hasYaku, true);
  assert.equal(openOff.hasYaku, false);
  checks += 2;
}

// 5. All major Yakuman checks (Kokushi, Suuankou, Daisangen, Shousuushii, Daisuushii, Tsuuiisou, Chinroutou, Ryuuiisou, Chuuren)
{
  const yakumanCases = [
    ['kokushi', ['1m','9m','1p','9p','1s','9s','E','S','W','N','P','F','C','1m'], '1m', false],
    ['suuankou', ['2m','2m','2m','3p','3p','3p','4s','4s','4s','7s','7s','7s','E','E'], 'E', false], // Tanki Ron counts!
    ['daisangen', ['P','P','P','F','F','F','C','C','C','2m','3m','4m','5s','5s'], '5s', false],
    ['shousuushii', ['E','E','E','S','S','S','W','W','W','N','N','2m','3m','4m'], '4m', false],
    ['daisuushii', ['E','E','E','S','S','S','W','W','W','N','N','N','2m','2m'], '2m', false],
    ['tsuuiisou', ['E','E','E','S','S','S','W','W','W','P','P','P','C','C'], 'C', false],
    ['chinroutou', ['1m','1m','1m','9m','9m','9m','1p','1p','1p','9s','9s','9s','1s','1s'], '1s', false],
    ['ryuuiisou', ['2s','2s','3s','3s','4s','4s','6s','6s','6s','8s','8s','8s','F','F'], 'F', false],
    ['chuuren', ['1m','1m','1m','2m','3m','4m','5m','6m','7m','8m','9m','9m','9m','5m'], '5m', false]
  ];
  for (const [key, codes, wt, tsumo] of yakumanCases) {
    const sc = C.scoreHand({ handTypes: typesFrom(codes), openMelds: [], winTileType: T.parseTileCode(wt), isTsumo: tsumo, seat: 1, dealerSeat: 0, roundWind: 0 });
    assert.equal(sc.isYakuman, true, 'expected yakuman ' + key);
    assert.ok(sc.yaku.some(y => y.key === key), 'missing yaku key ' + key);
    checks++;
  }
  // Suuankou Shanpon Ron => NOT Suuankou (Ron completes 4th triplet as open => Sanankou + Toitoi!)
  const shanpon = C.scoreHand({
    handTypes: typesFrom(['2m','2m','2m','3p','3p','3p','4s','4s','4s','7s','7s','7s','E','E']),
    openMelds: [], winTileType: T.parseTileCode('7s'), isTsumo: false, seat: 1, dealerSeat: 0, roundWind: 0
  });
  assert.equal(shanpon.isYakuman, false);
  assert.ok(shanpon.yaku.some(y => y.key === 'sanankou'));
  assert.ok(shanpon.yaku.some(y => y.key === 'toitoi'));
  checks++;
}

// 6. High-Point Method + Dora/Aka/Ura + Double Wind Fu + Ankan Fu
{
  // Dealer tile order: 白(31) -> 發(32) -> 中(33) -> 白(31)
  assert.equal(T.doraFromIndicator(31), 32);
  assert.equal(T.doraFromIndicator(32), 33);
  assert.equal(T.doraFromIndicator(33), 31);
  // Hand with Aka 5m + Dora 2m (indicator 1m) + Ura 3m (indicator 2m)
  const uids = uidsFrom(['2m','3m','4m','0m','5m','5m','4p','5p','6p','6s','7s','8s','9s','9s']);
  const doraInd = uidsFrom(['1m']);
  const uraInd = uidsFrom(['2m']);
  const sc = C.scoreHand({
    handUids: uids, openMelds: [], winTileType: T.parseTileCode('4p'), isTsumo: true,
    seat: 0, dealerSeat: 0, roundWind: 0, isRiichi: true,
    doraIndicators: doraInd, uraIndicators: uraInd, rules: { akaDora: true }
  });
  assert.equal(sc.dora, 1);
  assert.equal(sc.aka, 1);
  assert.equal(sc.ura, 1);
  // Double-wind East pair + open terminal triplet + closed 1m ankan
  const fuTest = C.scoreHand({
    handTypes: typesFrom(['2m','3m','4m','4p','5p','6p','E','E']),
    openMelds: [
      { kind: 'ankan', tile: 0, uids: [], fromSeat: 0 }, // 1m ankan = +32 fu
      { kind: 'pong', tile: 33, uids: [], fromSeat: 1 }  // 中 open triplet = +4 fu
    ],
    winTileType: T.parseTileCode('4m'), isTsumo: false, seat: 0, dealerSeat: 0, roundWind: 0
  });
  // Base 20 + E/E double-wind pair 4 + 1m ankan 32 + Chun pong 4 = 60 fu!
  assert.equal(fuTest.fu, 60);
  checks += 5;
}

// 7. Strict 3-layer Furiten (discard, same-turn temp, permanent riichi)
{
  const st = C.createNewHand({ seed: 42, rules: { abortiveDraws: false, headBump: false } });
  // Setup Seat 1 holding 2-5m wait with 2m in discard river -> discard furiten (with Riichi yaku so ONLY furiten blocks Ron!)
  st.players[1].hand = uidsFrom(['3m','4m','2p','3p','4p','5s','6s','7s','8s','8s','9p','9p','9p']);
  st.players[1].riichi = true;
  st.players[1].discards.push({ uid: uidsFrom(['2m'])[0], claimed: false });
  assert.equal(C.isDiscardFuriten(st.players[1]), true);
  assert.equal(C.canRonWin(st, 1, uidsFrom(['5m'])[0], false, false).ok, false);
  assert.equal(C.canRonWin(st, 1, uidsFrom(['5m'])[0], false, false).reason, 'furiten');

  // Same-turn temp furiten
  st.players[2].hand = uidsFrom(['3m','4m','2p','3p','4p','5s','6s','7s','8s','8s','9p','9p','9p']);
  st.players[2].riichi = true;
  st.players[2].tempFuriten = true;
  assert.equal(C.canRonWin(st, 2, uidsFrom(['5m'])[0], false, false).ok, false);
  // Permanent riichi furiten
  st.players[2].tempFuriten = false;
  st.players[2].riichiFuriten = true;
  assert.equal(C.canRonWin(st, 2, uidsFrom(['5m'])[0], false, false).ok, false);
  checks += 4;
}

// 8. Head Bump vs Multi-Ron vs Sanchahou Abortive Draw
{
  const rHB = C.arbitrateClaims([
    { seat: 2, action: { type: 'ron' } },
    { seat: 1, action: { type: 'ron' } }
  ], 0, { headBump: true, abortiveDraws: false });
  assert.equal(rHB.type, 'ron');
  assert.equal(rHB.winners.length, 1);
  assert.equal(rHB.winners[0].seat, 1);

  const rDouble = C.arbitrateClaims([
    { seat: 3, action: { type: 'ron' } },
    { seat: 1, action: { type: 'ron' } }
  ], 0, { headBump: false, abortiveDraws: true });
  assert.equal(rDouble.type, 'ron');
  assert.equal(rDouble.winners.length, 2);

  const rTripleAbort = C.arbitrateClaims([
    { seat: 1, action: { type: 'ron' } },
    { seat: 2, action: { type: 'ron' } },
    { seat: 3, action: { type: 'ron' } }
  ], 0, { headBump: false, abortiveDraws: true });
  assert.equal(rTripleAbort.type, 'abort_sanchahou');

  const rTriplePay = C.arbitrateClaims([
    { seat: 1, action: { type: 'ron' } },
    { seat: 2, action: { type: 'ron' } },
    { seat: 3, action: { type: 'ron' } }
  ], 0, { headBump: false, abortiveDraws: false });
  assert.equal(rTriplePay.type, 'ron');
  assert.equal(rTriplePay.winners.length, 3);
  checks += 4;
}

// 9. Exact 2-Han/3-Han/Mangan/Haneman/Baiman/Sanbaiman/Kazoe payouts
{
  const bp = C.computeBasicPoints;
  assert.equal(bp(4, 40, 0).tier, 'mangan');
  assert.equal(bp(3, 70, 0).tier, 'mangan');
  assert.equal(bp(6, 30, 0).tier, 'haneman');
  assert.equal(bp(8, 30, 0).tier, 'baiman');
  assert.equal(bp(11, 30, 0).tier, 'sanbaiman');
  assert.equal(bp(13, 30, 0).tier, 'kazoe');
  assert.equal(C.computeWinPayment(2000, true, false).ron, 12000);
  assert.equal(C.computeWinPayment(2000, false, false).ron, 8000);
  assert.equal(C.computeWinPayment(2000, true, true).each, 4000);
  assert.equal(C.computeWinPayment(2000, false, true).dealerPay, 4000);
  assert.equal(C.computeWinPayment(2000, false, true).childPay, 2000);
  checks += 11;
}

console.log(`PASS Gate 1 (Differential Reference Model): ${checks} checks, 0 mismatches`);
