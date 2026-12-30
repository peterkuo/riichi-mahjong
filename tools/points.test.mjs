// Virtual point settings must survive sharing, starting a hand and importing a record.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const C = createRequire(import.meta.url)('../rmj-core.js');

function roundTrip(input) {
  const rules = C.normalizeRules(input);
  for (const [key, value] of Object.entries(input)) assert.equal(rules[key], value);
  assert.deepEqual(C.decodeRules(C.encodeRules(rules)), rules);
  const hand = C.createNewHand({ rules, seed: 123 });
  const replay = C.importRecordText(C.exportRecordText(hand)).state;
  assert.deepEqual(replay.rules, rules);
  return replay.rules;
}

function reject(key, values) {
  for (const value of values) {
    assert.equal(C.validTablePoint(key, value), false);
    assert.equal(C.normalizeRules({ [key]: value })[key], C.DEFAULT_RULES[key]);
  }
}

for (const startPts of [1000, 25000, 30000, 32500, 99900]) {
  const rules = roundTrip({ startPts });
  const hand = C.createNewHand({ rules, seed: 123 });
  assert.deepEqual(hand.scores, Array(4).fill(startPts));
  assert.equal(C.computeWinPayment(2000, false, false).ron, 8000);
  assert.equal(C.computeWinPayment(2000, true, false).ron, 12000);
}
reject('startPts', [0, 100, 30001, 32500.1, 100000, NaN, Infinity, null]);

// Total 6 selects South. Count clockwise from the right, then take two stacks.
const dice = [2,4];
const size = 136;
const opening = C.wallOpening(dice, size, 2);
assert.equal(opening.side, 3);
assert.equal(opening.offset, 114);
assert.throws(() => C.wallOpening([0, 7], size, 0), RangeError);
const wall = Array.from({ length: size }, (_, i) => i);
const table = C.createNewHand({ wall, dice, seed: 456, dealerSeat: 2, initialDealerSeat: 2 });
assert.deepEqual(table.opening, opening);
assert.equal(table.wall.length, 122);
assert.equal(table.wall[0], wall[opening.offset]);
assert.equal(table.players[2].hand.length, 13 + 1);
assert.equal(table.players[3].hand.length, 13);
const savedTable = C.importRecordText(C.exportRecordText(table));
assert.deepEqual((savedTable.state ?? savedTable).opening, opening);
assert.deepEqual((savedTable.state ?? savedTable).wall, table.wall);

const pending = C.createNewHand({ wall, deferDeal: true, dealerSeat: 2, initialDealerSeat: 2 });
assert.equal(pending.phase, 'opening');
assert.ok(pending.throwId);
assert.ok(pending.players.every(player => player.hand.length === 0));
assert.equal(pending.deadWall.revealedDora, 0);
assert.deepEqual([...pending.wall, ...pending.deadWall.rinshan, ...pending.deadWall.doraInd, ...pending.deadWall.uraInd], wall);
assert.equal(table.deadWall.revealedDora, 1);

for (const roundIndex of [0, 3, 4, 6, 8]) {
  const hand = C.createNewHand({ seed: 17, roundIndex, initialDealerSeat: 2, honba: 2 });
  const replay = C.importRecordText(C.exportRecordText(hand)).state;
  assert.equal(replay.roundWind, Math.floor(roundIndex / 4));
  assert.equal(replay.dealerSeat, hand.dealerSeat);
  assert.equal(replay.honba, 2);
}
