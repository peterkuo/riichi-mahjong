/*
 * Gate 2: Property-Based Invariants & Strict AI Information Isolation Tests (136 tiles).
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const T = require('../mahjong-tiles.js');
const C = require('../rmj-core.js');
const AI = require('../rmj-ai.js');

function assertConservation136(st, label) {
  const seen = [];
  for (const p of st.players) {
    for (const u of p.hand) seen.push(u);
    for (const m of p.melds) for (const u of m.uids) seen.push(u);
    for (const d of p.discards) if (!d.claimed) seen.push(d.uid);
  }
  // Include claimed Ron winning tile held in state.lastDiscard.uid (non-kan-rob)
  if (st.phase === 'ended' && st.result && st.result.type === 'win' && !st.result.isTsumo &&
      st.lastDiscard && !st.lastDiscard.isChankan && !st.lastDiscard.isAnkanRob) {
    seen.push(st.lastDiscard.uid);
  }
  for (let i = st.wallStart; i < st.wallEnd; i++) seen.push(st.wall[i]);
  for (const u of st.deadWall.rinshan) seen.push(u);
  for (const u of st.deadWall.doraInd) seen.push(u);
  for (const u of st.deadWall.uraInd) seen.push(u);
  for (const u of st.deadWall.supplement) seen.push(u);

  const uniq = new Set(seen);
  assert.equal(seen.length, 136, `${label}: total tile count ${seen.length} !== 136`);
  assert.equal(uniq.size, 136, `${label}: duplicate tile detected (${seen.length} vs ${uniq.size})`);
  for (const u of seen) assert.ok(u >= 0 && u < 136, `${label}: uid out of range ${u}`);

  // Score + Riichi pot zero-sum conservation!
  const sumPts = st.scores.reduce((a, b) => a + b, 0) + st.riichiSticks * 1000;
  assert.equal(sumPts, 4 * st.rules.startPts, `${label}: points + riichi sticks ${sumPts} !== ${4 * st.rules.startPts}`);

  // Dead wall always 14 tiles
  const dwCount = st.deadWall.rinshan.length + st.deadWall.doraInd.length + st.deadWall.uraInd.length + st.deadWall.supplement.length;
  assert.equal(dwCount, 14, `${label}: deadWall size ${dwCount} !== 14`);
}

function assertIsolation(st, seat) {
  const pub = AI.makePublicView(st, seat);
  assert.equal(pub.wall, undefined);
  assert.equal(pub.deadWall, undefined);
  assert.equal(pub.uraInd, undefined);
  assert.equal(pub.rinshan, undefined);
  assert.equal(pub.revealedDora.length, st.deadWall.revealedDora);
  for (const pl of pub.players) {
    assert.equal(pl.hand, undefined);
    for (const m of pl.melds) {
      if (m.kind === 'ankan' && pl.seat !== seat) {
        assert.equal(m.uids.length, 0);
        assert.equal(m.tile, -1);
      }
    }
  }
}

let totalGames = 60;
let totalSteps = 0;
let undoVerified = 0;
const rng = C.createRng(998877);

for (let g = 0; g < totalGames; g++) {
  const rules = C.normalizeRules({
    length: g % 2 === 0 ? 'hanchan' : 'east',
    akaDora: g % 3 !== 0,
    kuitan: g % 4 !== 0,
    headBump: g % 2 === 0,
    abortiveDraws: g % 3 === 0
  });
  let st = C.createNewHand({ seed: 5000 + g, rules });
  assertConservation136(st, `g${g}-init`);

  let guard = 0;
  while (st.phase === 'playing' && guard++ < 400) {
    totalSteps++;
    if (st.turnPhase === 'claim' && st.pendingClaims) {
      const decls = [];
      for (const sStr of Object.keys(st.pendingClaims.eligible)) {
        const s = Number(sStr);
        assertIsolation(st, s);
        const lv = 1 + ((g + s) % 6);
        decls.push({ seat: s, action: AI.chooseClaim(AI.makePublicView(st, s), st.pendingClaims.eligible[s], lv, rng) });
      }
      const res = C.resolveClaims(st, decls);
      assert.equal(res.ok, true);
    } else {
      const s = st.currentTurn;
      assertIsolation(st, s);
      const lv = 1 + ((g + s) % 6);
      const pub = AI.makePublicView(st, s);
      const sActs = C.getSelfActions(st, s);
      const act = AI.chooseSelfAction(pub, sActs, lv, rng);
      if (act) {
        let r;
        if (act.type === 'tsumo') r = C.declareTsumo(st, s);
        else if (act.type === 'kyuushu') r = C.declareKyuushu(st, s);
        else if (act.type === 'ankan') r = C.declareAnkan(st, s, act.tileType);
        else if (act.type === 'kakan') r = C.declareKakan(st, s, act.tileType);
        assert.equal(r.ok, true);
      } else {
        // Test Undo/Redo symmetry occasionally
        if (g < 15 && st.undoStack.length >= 2 && undoVerified < 45 && rng() < 0.25) {
          const snapBefore = C.exportRecordText(st);
          const u1 = C.undo(st, 1);
          assert.ok(u1);
          const r1 = C.redo(u1, 1);
          assert.ok(r1);
          assert.equal(C.exportRecordText(r1), snapBefore);
          st = r1;
          undoVerified++;
        }
        const pick = AI.pickDiscard(pub, lv, rng);
        const res = C.discardTile(st, s, pick.uid, pick.riichi);
        assert.equal(res.ok, true, `g${g} step${guard} discard failed: ${res.error}`);
      }
    }
    assertConservation136(st, `g${g}-s${guard}`);
  }

  assert.equal(st.phase, 'ended', `g${g} failed to terminate`);
  // Terminal lock check: cannot discard after end
  assert.equal(C.discardTile(st, st.currentTurn, st.players[st.currentTurn].hand[0], false).ok, false);
  // Record export/import round-trip
  const rec = C.exportRecordText(st);
  const imp = C.importRecordText(rec);
  assert.equal(imp.ok, true);
  assert.deepEqual(imp.state.scores, st.scores);
  assert.equal(imp.state.phase, 'ended');
}

// Verify all 8 WWYD puzzles load cleanly with 14 unique tiles and bestDiscard inside hand
for (const pz of C.PUZZLES) {
  const pst = C.createPuzzleState(pz.id);
  assert.equal(pst.players[0].hand.length, 14, `${pz.id}: hand len != 14`);
  assertConservation136(pst, pz.id);
  const codes = pst.players[0].hand.map(u => T.tileCode(T.tileType(u), false));
  for (const bc of pz.bestDiscards) {
    assert.ok(codes.includes(bc), `${pz.id}: bestDiscard ${bc} not in hand ${codes.join(',')}`);
  }
}

console.log(`PASS Gate 2 (Properties & Isolation): ${totalGames} games, ${totalSteps} steps, ${undoVerified} undo/redo symmetries, 8/8 WWYD valid`);
