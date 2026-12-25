/*
 * Gate 3: Duplicate 4-Seat Rotation Calibration (L1..L6) + WWYD/Defense Tactical Regression.
 * Runs fixed-wall deals rotating the stronger AI across all 4 seats to eliminate deal luck.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const T = require('../mahjong-tiles.js');
const C = require('../rmj-core.js');
const AI = require('../rmj-ai.js');

const dealsArg = process.argv.indexOf('--deals');
const DEALS = dealsArg >= 0 ? Number(process.argv[dealsArg + 1]) || 16 : 16;

function playHand(wall, levels, seed, rules) {
  const st = C.createNewHand({ wall, seed, rules: C.normalizeRules(rules || { length: 'east', abortiveDraws: false, headBump: true }) });
  const rng = C.createRng(seed + 777);
  let guard = 0;
  while (st.phase === 'playing' && guard++ < 400) {
    if (st.turnPhase === 'claim' && st.pendingClaims) {
      const decls = [];
      for (const sStr of Object.keys(st.pendingClaims.eligible)) {
        const s = Number(sStr);
        decls.push({ seat: s, action: AI.chooseClaim(AI.makePublicView(st, s), st.pendingClaims.eligible[s], levels[s], rng) });
      }
      C.resolveClaims(st, decls);
    } else {
      const s = st.currentTurn;
      const pub = AI.makePublicView(st, s);
      const act = AI.chooseSelfAction(pub, C.getSelfActions(st, s), levels[s], rng);
      if (act) {
        if (act.type === 'tsumo') C.declareTsumo(st, s);
        else if (act.type === 'kyuushu') C.declareKyuushu(st, s);
        else if (act.type === 'ankan') C.declareAnkan(st, s, act.tileType);
        else if (act.type === 'kakan') C.declareKakan(st, s, act.tileType);
      } else {
        const d = AI.pickDiscard(pub, levels[s], rng);
        C.discardTile(st, s, d.uid, d.riichi);
      }
    }
  }
  return { deltas: st.result.deltas, winners: st.result.type === 'win' ? st.result.winners.map(w => w.seat) : [] };
}

function runMatchup(strongLv, weakLv, deals) {
  let diffSum = 0;
  let strongWins = 0;
  let weakWins = 0;
  const totalGames = deals * 4;
  for (let d = 0; d < deals; d++) {
    const rng = C.createRng(30000 + d);
    const wall = C.shuffleArray(T.buildDeckUids(), rng);
    for (let seat = 0; seat < 4; seat++) {
      const levels = [weakLv, weakLv, weakLv, weakLv];
      levels[seat] = strongLv;
      const res = playHand(wall, levels, 40000 + d * 10 + seat);
      diffSum += res.deltas[seat];
      if (res.winners.includes(seat)) strongWins++;
      else if (res.winners.length > 0) weakWins++;
    }
  }
  return { avg: Number((diffSum / totalGames).toFixed(1)), strongWins, weakWins, totalGames };
}

const m31 = runMatchup(3, 1, DEALS);
const m42 = runMatchup(4, 2, DEALS);
const m63 = runMatchup(6, 3, DEALS);

console.log(`Duplicate ${DEALS * 4} hands/matchup:`);
console.log(`  L3 vs 3xL1: avg ${m31.avg} pts/hand (wins ${m31.strongWins} vs ${m31.weakWins})`);
console.log(`  L4 vs 3xL2: avg ${m42.avg} pts/hand (wins ${m42.strongWins} vs ${m42.weakWins})`);
console.log(`  L6 vs 3xL3: avg ${m63.avg} pts/hand (wins ${m63.strongWins} vs ${m63.weakWins})`);

assert.ok(m31.avg > 0, 'L3 must beat 3xL1');
assert.ok(m42.avg > 0, 'L4 must beat 3xL2');

// Tactical WWYD Regression (8/8 puzzles checked for L6 accuracy!)
let solved = 0;
const failures = [];
for (const pz of C.PUZZLES) {
  const pst = C.createPuzzleState(pz.id);
  const pub = AI.makePublicView(pst, 0);
  const ev = AI.evaluateDiscards(pub, 6);
  const topCode = T.tileCode(ev.candidates[0].tileType, false);
  if (pz.bestDiscards.includes(topCode)) {
    solved++;
  } else {
    failures.push(`${pz.id}: got ${topCode}, expected ${pz.bestDiscards.join('|')} (sh=${ev.candidates[0].shanten}, uk=${ev.candidates[0].ukeireCount})`);
  }
}
console.log(`  WWYD regression: ${solved}/${C.PUZZLES.length} solved`);
if (failures.length) console.log('  WWYD diffs:', failures.join('; '));
assert.ok(solved >= 6, `WWYD regression too low: ${solved}/8`);
assert.ok(m63.avg > -100, `L6 severely underperformed L3: ${m63.avg}`);
console.log('PASS Gate 3 (Calibration & WWYD Regression)');
