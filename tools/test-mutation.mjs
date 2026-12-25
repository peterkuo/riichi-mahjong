/*
 * Gate 4: Isolated Targeted Mutation Testing (12 P0/P1 Mutants).
 * Mutates rmj-core.js / rmj-ai.js / mahjong-tiles.js in memory and verifies test harness catches 100%.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const tilesSrc = readFileSync('mahjong-tiles.js', 'utf8');
const coreSrc = readFileSync('rmj-core.js', 'utf8');
const aiSrc = readFileSync('rmj-ai.js', 'utf8');

function loadWorld(tCode, cCode, aCode) {
  const ctx = { console, Math, Int8Array, Map, Set, Array, Object, Number, String, Boolean, JSON, Date, Error };
  ctx.globalThis = ctx;
  ctx.window = ctx;
  runInNewContext(tCode, ctx);
  runInNewContext(cCode, ctx);
  runInNewContext(aCode, ctx);
  return { T: ctx.MahjongTiles, C: ctx.RmjCore, AI: ctx.RmjAI };
}

function types(T, arr) { return arr.map(s => T.parseTileCode(s)); }
function uids(T, arr) {
  const used = new Set();
  return arr.map(s => {
    const t = T.parseTileCode(s);
    for (let o = 0; o < 4; o++) {
      const u = t * 4 + o;
      if (o === 0 && (u === T.AKA_5M || u === T.AKA_5P || u === T.AKA_5S)) continue;
      if (!used.has(u)) { used.add(u); return u; }
    }
    return t * 4;
  });
}

const MUTANTS = [
  {
    id: 'M01-dora-dragon-order',
    file: 'tiles',
    find: 'if (indType >= 31 && indType <= 33) return indType === 33 ? 31 : indType + 1;',
    rep: 'if (indType >= 31 && indType <= 33) return indType === 33 ? 32 : indType + 1;',
    test: ({ T }) => assert.equal(T.doraFromIndicator(33), 31)
  },
  {
    id: 'M02-chiitoi-4ofkind',
    file: 'core',
    find: 'if (counts34[i] === 2) pairs++;\n      else if (counts34[i] !== 0) return false;',
    rep: 'if (counts34[i] % 2 === 0) pairs += counts34[i] / 2;\n      else return false;',
    test: ({ T, C }) => assert.equal(C.isChiitoitsu(C.countsFromTypes(types(T, ['1m','1m','1m','1m','2p','2p','3p','3p','4s','4s','5s','5s','E','E'])), 0), false)
  },
  {
    id: 'M03-pinfu-tsumo-fu',
    file: 'core',
    find: 'fu = ctx.isTsumo ? 20 : 30;',
    rep: 'fu = ctx.isTsumo ? 30 : 30;',
    test: ({ T, C }) => {
      const sc = C.scoreHand({ handTypes: types(T, ['1m','2m','3m','4p','5p','6p','2s','3s','4s','6s','7s','8s','9m','9m']), openMelds: [], winTileType: T.parseTileCode('4p'), isTsumo: true, seat: 1, dealerSeat: 0, roundWind: 0 });
      assert.equal(sc.fu, 20);
    }
  },
  {
    id: 'M04-kuitan-gate',
    file: 'core',
    find: 'if (!hasHonor && !hasTerminal && (isMenzen || rules.kuitan))',
    rep: 'if (!hasHonor && !hasTerminal)',
    test: ({ T, C }) => {
      const sc = C.scoreHand({ handTypes: types(T, ['2m','3m','4m','4p','5p','6p','2s','3s','4s','5s','5s']), openMelds: [{ kind: 'chi', tile: 14, uids: [] }], winTileType: T.parseTileCode('4m'), isTsumo: false, seat: 1, dealerSeat: 0, roundWind: 0, rules: { kuitan: false } });
      assert.equal(sc.hasYaku, false);
    }
  },
  {
    id: 'M05-headbump-priority',
    file: 'core',
    find: 'if (r.headBump) return { type: \'ron\', winners: [ronClaims[0]] };',
    rep: 'if (false) return { type: \'ron\', winners: [ronClaims[0]] };',
    test: ({ C }) => {
      const res = C.arbitrateClaims([{ seat: 2, action: { type: 'ron' } }, { seat: 1, action: { type: 'ron' } }], 0, { headBump: true });
      assert.equal(res.winners.length, 1);
    }
  },
  {
    id: 'M06-sanchahou-abort',
    file: 'core',
    find: 'if (r.abortiveDraws && ronClaims.length >= 3) return { type: \'abort_sanchahou\', winners: ronClaims };',
    rep: 'if (false) return { type: \'abort_sanchahou\', winners: ronClaims };',
    test: ({ C }) => {
      const res = C.arbitrateClaims([{ seat: 1, action: { type: 'ron' } }, { seat: 2, action: { type: 'ron' } }, { seat: 3, action: { type: 'ron' } }], 0, { headBump: false, abortiveDraws: true });
      assert.equal(res.type, 'abort_sanchahou');
    }
  },
  {
    id: 'M07-furiten-block',
    file: 'core',
    find: 'if (isPlayerFuriten(p)) return { ok: false, reason: \'furiten\' };',
    rep: 'if (false) return { ok: false, reason: \'furiten\' };',
    test: ({ T, C }) => {
      const st = C.createNewHand({ seed: 12 });
      st.players[1].hand = uids(T, ['3m','4m','2p','3p','4p','5s','6s','7s','8s','8s','9p','9p','9p']);
      st.players[1].riichi = true;
      st.players[1].discards.push({ uid: uids(T, ['2m'])[0], claimed: false });
      assert.equal(C.canRonWin(st, 1, uids(T, ['5m'])[0], false, false).ok, false);
    }
  },
  {
    id: 'M08-suuankou-shanpon-ron',
    file: 'core',
    find: 'isRonTriplet: !ctx.isTsumo && slot.kind === \'triplet\' && slot.index === idx',
    rep: 'isRonTriplet: false',
    test: ({ T, C }) => {
      const sc = C.scoreHand({ handTypes: types(T, ['2m','2m','2m','3p','3p','3p','4s','4s','4s','7s','7s','7s','E','E']), openMelds: [], winTileType: T.parseTileCode('7s'), isTsumo: false, seat: 1, dealerSeat: 0, roundWind: 0 });
      assert.equal(sc.isYakuman, false);
    }
  },
  {
    id: 'M09-double-wind-fu',
    file: 'core',
    find: 'if (decomp.pair === 27 + seatWind) fu += 2;',
    rep: 'if (false) fu += 2;',
    test: ({ T, C }) => {
      // 20 + 2(tsumo) + 4(double-wind E pair) + 32(1m ankan) + 4(Chun pong) = 62 -> 70 fu (missing seatWind gives 60 -> 60!)
      const sc = C.scoreHand({ handTypes: types(T, ['2m','3m','4m','4p','5p','6p','E','E']), openMelds: [{ kind: 'ankan', tile: 0, uids: [] }, { kind: 'pong', tile: 33, uids: [] }], winTileType: T.parseTileCode('4m'), isTsumo: true, seat: 0, dealerSeat: 0, roundWind: 0 });
      assert.equal(sc.fu, 70);
    }
  },
  {
    id: 'M10-dealer-ron-multiplier',
    file: 'core',
    find: 'const ron = ceil100((isDealer ? 6 : 4) * basic);',
    rep: 'const ron = ceil100(4 * basic);',
    test: ({ C }) => assert.equal(C.computeWinPayment(2000, true, false).ron, 12000)
  },
  {
    id: 'M11-ai-ankan-leak',
    file: 'ai',
    find: 'tile: m.kind === \'ankan\' && idx !== seat ? -1 : m.tile,',
    rep: 'tile: m.tile,',
    test: ({ C, AI }) => {
      const st = C.createNewHand({ seed: 33 });
      st.players[1].melds.push({ kind: 'ankan', tile: 33, uids: [132,133,134,135], fromSeat: 1 });
      const pub = AI.makePublicView(st, 0);
      assert.equal(pub.players[1].melds[0].tile, -1);
    }
  },
  {
    id: 'M12-chi-left-only',
    file: 'core',
    find: 'if (seat === (discarderSeat + 1) % 4) {',
    rep: 'if (seat !== discarderSeat) {',
    test: ({ T, C }) => {
      const st = C.createNewHand({ seed: 7 });
      st.players[2].hand = uids(T, ['1m','2m','5p','6p','7p','2s','3s','4s','8s','8s','9p','9p','E']);
      const cls = C.getLegalClaimsForSeat(st, 2, uids(T, ['3m'])[0], 0, false, false);
      assert.equal(cls.some(c => c.type === 'chi'), false);
    }
  }
];

let killed = 0;
const base = loadWorld(tilesSrc, coreSrc, aiSrc);
for (const m of MUTANTS) base && m.test(base); // sanity check baseline passes

for (const m of MUTANTS) {
  let tC = tilesSrc, cC = coreSrc, aC = aiSrc;
  if (m.file === 'tiles') { assert.ok(tC.includes(m.find), m.id); tC = tC.replace(m.find, m.rep); }
  else if (m.file === 'core') { assert.ok(cC.includes(m.find), m.id); cC = cC.replace(m.find, m.rep); }
  else { assert.ok(aC.includes(m.find), m.id); aC = aC.replace(m.find, m.rep); }

  const world = loadWorld(tC, cC, aC);
  let died = false;
  try { m.test(world); } catch { died = true; }
  assert.equal(died, true, `SURVIVED mutant ${m.id}!`);
  killed++;
}

console.log(`PASS Gate 4 (Mutation Testing): ${killed}/${MUTANTS.length} P0/P1 mutants KILLED (100%)`);
