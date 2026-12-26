/*
 * 1,000-Game Headless Stability Stress Test for Japanese Riichi Mahjong (tools/state-test.mjs).
 * Validates KNOWN_BUGS #1~#11 via shared-invariants.mjs against real rmj-core.js & rmj-ai.js.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Invariants, runStressTest } from '../../webapp-kit/tools/shared-invariants.mjs';

const require = createRequire(import.meta.url);
const C = require('../rmj-core.js');
const AI = require('../rmj-ai.js');

const RULE_VARIANTS = [
  C.RULE_PRESETS.mleague,
  C.RULE_PRESETS.tenhou,
  C.RULE_PRESETS.eastFast,
  C.RULE_PRESETS.classicNoAka,
  C.normalizeRules({ length: 'hanchan', startPts: 30000, akaDora: true, kuitan: false, headBump: false, abortiveDraws: true })
];

function checkTileAndScoreInvariants(state) {
  const seen = [];
  for (const p of state.players) {
    for (const u of p.hand) seen.push(u);
    for (const m of p.melds) for (const u of m.uids) seen.push(u);
    for (const d of p.discards) if (!d.claimed) seen.push(d.uid);
  }
  if (state.phase === 'ended' && state.result && state.result.type === 'win' && !state.result.isTsumo &&
      state.lastDiscard && !state.lastDiscard.isChankan && !state.lastDiscard.isAnkanRob) {
    seen.push(state.lastDiscard.uid);
  }
  for (let i = state.wallStart; i < state.wallEnd; i++) seen.push(state.wall[i]);
  for (const u of state.deadWall.rinshan) seen.push(u);
  for (const u of state.deadWall.doraInd) seen.push(u);
  for (const u of state.deadWall.uraInd) seen.push(u);
  for (const u of state.deadWall.supplement) seen.push(u);

  assert.equal(seen.length, 136, `[#4 牌張不守恆] total ${seen.length} !== 136`);
  const uniq = new Set(seen);
  assert.equal(uniq.size, 136, `[#4 牌張不守恆] duplicate tile (${seen.length} vs ${uniq.size})`);
  for (const u of seen) assert.ok(u >= 0 && u < 136, `[#4 牌張越界] uid=${u}`);

  const dw = state.deadWall;
  const dwLen = dw.rinshan.length + dw.doraInd.length + dw.uraInd.length + dw.supplement.length;
  assert.equal(dwLen, 14, `[#4 王牌區不守恆] deadWall ${dwLen} !== 14`);

  if (state.phase === 'playing') {
    if (state.turnPhase === 'claim') {
      assert.ok(state.pendingClaims && Object.keys(state.pendingClaims.eligible).length >= 1, '[#1 狀態異常] claim 階段無合法宣告者');
      for (const p of state.players) {
        assert.equal(p.hand.length % 3, 1, `[#2 手牌異常] claim 階段座位 ${p.seat} 手牌張數=${p.hand.length}`);
      }
    } else {
      assert.equal(state.turnPhase, 'discard', `[#1 非法 turnPhase] ${state.turnPhase}`);
      for (const p of state.players) {
        const expMod = p.seat === state.currentTurn ? 2 : 1;
        assert.equal(p.hand.length % 3, expMod, `[#2 手牌異常] discard 階段座位 ${p.seat} 手牌張數=${p.hand.length}`);
      }
    }
  } else {
    assert.equal(state.pendingClaims, null, '[#5 終局殘留] pendingClaims 未清空');
    assert.equal(state.pendingRiichiSeat, null, '[#5 終局殘留] pendingRiichiSeat 未清空');
    assert.equal(Boolean(state._pendingRiichiDouble), false, '[#5 終局殘留] _pendingRiichiDouble 未清空');
    const lockRes = C.discardTile(state, state.currentTurn, state.players[state.currentTurn].hand[0], false);
    assert.equal(lockRes.ok, false, '[#5 終局鎖定失效] 終局後仍允許出牌');
  }
}

const adapter = {
  createGame(seed) {
    const rules = RULE_VARIANTS[seed % RULE_VARIANTS.length];
    return C.createNewHand({ seed, rules, roundIndex: seed % 4 });
  },

  getTotalResources(state) {
    return state.scores.reduce((sum, s) => sum + s, 0) + state.riichiSticks * 1000;
  },

  isGameOver(state) {
    return state.phase === 'ended';
  },

  getCurrentActor(state) {
    if (state.turnPhase === 'claim' && state.pendingClaims) {
      const keys = Object.keys(state.pendingClaims.eligible);
      return Number(keys[0]);
    }
    return state.currentTurn;
  },

  generateRandomAction(state, actorId, stepSeed) {
    const rng = C.createRng(stepSeed);
    if (state.turnPhase === 'claim' && state.pendingClaims) {
      const decls = [];
      for (const sStr of Object.keys(state.pendingClaims.eligible)) {
        const s = Number(sStr);
        const lv = 1 + ((stepSeed + s) % 6);
        const act = AI.chooseClaim(AI.makePublicView(state, s), state.pendingClaims.eligible[s], lv, rng);
        decls.push({ seat: s, action: act });
      }
      return { type: 'claim', seat: actorId, declarations: decls };
    }

    const lv = 1 + ((stepSeed + actorId) % 6);
    const pub = AI.makePublicView(state, actorId);
    const selfActs = C.getSelfActions(state, actorId);
    const chosenSelf = AI.chooseSelfAction(pub, selfActs, lv, rng);
    if (chosenSelf) {
      if (chosenSelf.type === 'ankan' || chosenSelf.type === 'kakan') {
        return { type: chosenSelf.type, seat: actorId, tileType: chosenSelf.tileType };
      }
      return { type: chosenSelf.type, seat: actorId };
    }
    const pick = AI.pickDiscard(pub, lv, rng);
    return { type: 'discard', seat: actorId, uid: pick.uid, riichi: pick.riichi };
  },

  applyAction(state, action) {
    const res = C.applyAction(state, action);
    return res.state;
  },

  simulateReconnectTakeover(state, actorId) {
    const staleEpoch = (state.seatEpochs && state.seatEpochs[actorId]) || 0;
    C.bumpSeatEpoch(state, actorId);
    const before = C.exportRecordText(state);
    // A late AI action built under staleEpoch must be rejected without mutating state
    const staleRes = C.applyAction(state, {
      type: 'discard',
      seat: actorId,
      uid: state.players[actorId].hand[0],
      controllerEpoch: staleEpoch
    });
    assert.equal(staleRes.ok, false, '[#3 真人/AI 切換] 過期 controllerEpoch 未被攔截');
    assert.equal(staleRes.error, 'stale_epoch', `[#3 真人/AI 切換] 預期 stale_epoch，實得 ${staleRes.error}`);
    assert.equal(C.exportRecordText(state), before, '[#3 真人/AI 切換] 過期動作意外改動狀態');
    return state;
  },

  serialize(state) {
    return C.exportRecordText(state);
  },

  deserialize(raw) {
    const imp = C.importRecordText(raw);
    assert.equal(imp.ok, true, `[#6 序列化失敗] ${imp.error}`);
    return imp.state;
  },

  sanitizeStateForPlayer(state, actorId) {
    const sanitized = C.sanitizeStateForPlayer(state, actorId);
    if (state.phase !== 'ended') {
      if (state.currentTurn !== actorId) {
        assert.equal(sanitized.lastDrawnUid, null, '[#8 資訊隔離] 洩漏他家摸牌 lastDrawnUid');
      }
      for (const p of sanitized.players) {
        if (p.seat === actorId) continue;
        for (const m of p.melds) {
          if (m.kind === 'ankan') {
            assert.equal(m.tile, -1, '[#8 資訊隔離] 洩漏他家暗槓 tile');
            assert.equal(m.uids.length, 0, '[#8 資訊隔離] 洩漏他家暗槓 uids');
          }
        }
      }
      if (sanitized.pendingClaims && sanitized.pendingClaims.eligible) {
        for (const sStr of Object.keys(sanitized.pendingClaims.eligible)) {
          assert.equal(Number(sStr), actorId, '[#8 資訊隔離] 洩漏他家 pendingClaims.eligible');
        }
      }
      if (sanitized.deadWall) {
        for (const u of sanitized.deadWall.supplement) {
          assert.equal(u, -1, '[#8 資訊隔離] 洩漏 deadWall.supplement');
        }
      }
      return sanitized;
    }
    // Showdown intentionally reveals winning/all hands & uraInd (when Riichi won); verify secret deadWall stays masked
    assert.equal(sanitized.seed, 0, '[#8 資訊隔離] 終局仍洩漏 seed');
    assert.equal(sanitized.wall.length, 0, '[#8 資訊隔離] 終局仍洩漏 wall');
    if (sanitized.deadWall) {
      assert.ok(sanitized.deadWall.rinshan.every(x => x === -1), '[#8 資訊隔離] 終局仍洩漏 rinshan');
      assert.ok(sanitized.deadWall.supplement.every(x => x === -1), '[#8 資訊隔離] 終局仍洩漏 supplement');
      if (!state.result?.showUra) {
        assert.ok(sanitized.deadWall.uraInd.every(x => x === -1), '[#8 資訊隔離] 無立直終局仍洩漏 uraInd');
      }
      sanitized.deadWall.uraInd = sanitized.deadWall.uraInd.map(() => -1);
    }
    sanitized.players.forEach(p => { if (p.seat !== actorId) p.hand = p.hand.map(() => -1); });
    return sanitized;
  },

  deriveUIState(state, actorId) {
    const pub = AI.makePublicView(state, actorId);
    const selfActs = C.getSelfActions(state, actorId);
    const furiten = C.isPlayerFuriten(state.players[actorId]);
    if (pub.myHand.length % 3 === 2) AI.evaluateDiscards(pub, 6);
    return { pub, selfActs, furiten };
  },

  checkCustomInvariants(state) {
    checkTileAndScoreInvariants(state);
  },

  cleanup() {
    // Headless pure-JSON state; no timers or listeners retained.
  }
};

// Focused regression checks for newly patched bugs (Double Riichi serialization & Sanchahou clearing)
{
  const st = C.createNewHand({ seed: 777, rules: C.RULE_PRESETS.tenhou });
  st._pendingRiichiDouble = true;
  st.pendingRiichiSeat = 0;
  const restored = adapter.deserialize(adapter.serialize(st));
  assert.equal(restored._pendingRiichiDouble, true, '[#6 序列化回歸] _pendingRiichiDouble 遺失');
  assert.equal(restored.pendingRiichiSeat, 0, '[#6 序列化回歸] pendingRiichiSeat 遺失');

  const st2 = C.createNewHand({ seed: 778, rules: C.RULE_PRESETS.tenhou });
  st2.pendingRiichiSeat = 0;
  st2._pendingRiichiDouble = true;
  st2.turnPhase = 'claim';
  st2.pendingClaims = { discarderSeat: 0, discardUid: 0, isChankan: false, isAnkanRob: false, eligible: { 1: [{ type: 'ron', score: {} }], 2: [{ type: 'ron', score: {} }], 3: [{ type: 'ron', score: {} }] } };
  const sRes = C.resolveClaims(st2, [
    { seat: 1, action: { type: 'ron' } },
    { seat: 2, action: { type: 'ron' } },
    { seat: 3, action: { type: 'ron' } }
  ]);
  assert.equal(sRes.ok, true);
  assert.equal(st2.result.reason, 'sanchahou');
  assert.equal(st2.pendingRiichiSeat, null, '[#5 終局回歸] 三響後 pendingRiichiSeat 未清空');
  assert.equal(st2._pendingRiichiDouble, false, '[#5 終局回歸] 三響後 _pendingRiichiDouble 未清空');
}

runStressTest(adapter, {
  games: 1000,
  maxActionsPerGame: 350,
  baseSeed: 42,
  allowedStates: ['playing', 'ended'],
  allowNegativeChips: true,
  maxHeapGrowthMB: 50,
  label: 'riichi-mahjong'
});
