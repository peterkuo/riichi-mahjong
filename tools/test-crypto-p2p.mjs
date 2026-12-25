/*
 * Gate 5: Mental Poker 136-tile SRA Crypto Wall & P2P Simultaneous Claim Arbitration Adversarial Suite.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const MP = require('../mental-poker.js');
const P2P = require('../p2p-net.js');
const C = require('../rmj-core.js');

const start = Date.now();

// 1. Complete 4-player 136-tile Riichi SRA shuffle, deal (4x13), front draw, dead-wall rinshan draw & dora flip
{
  const mp = MP.runFullProtocol(['P0', 'P1', 'P2', 'P3'], { deckSize: 136, handSize: 13, dealerSeat: 0, dealerExtra: true });
  const hands = mp.dealHands();
  assert.equal(hands.P0.length, 14);
  assert.equal(hands.P1.length, 13);
  assert.equal(hands.P2.length, 13);
  assert.equal(hands.P3.length, 13);
  assert.equal(mp.remainingWallCount(), 136 - 53);

  const frontDraw = mp.drawNextPrivateTile('P1');
  const rinshanDraw = mp.drawFromDeadWall('P0');
  const doraFlip = mp.flipPublicTile();
  assert.ok(frontDraw && rinshanDraw && doraFlip);
  assert.equal(mp.remainingWallCount(), 136 - 53 - 3);

  const all = [...hands.P0, ...hands.P1, ...hands.P2, ...hands.P3, frontDraw.tile, rinshanDraw.tile, doraFlip.tile];
  assert.equal(new Set(all).size, all.length, 'Duplicate tiles detected across SRA wall slots');

  const proof = mp.buildProofBundle();
  const ver = MP.verifyProofBundle(proof);
  assert.equal(ver.ok, true, '136-tile SRA verification failed: ' + ver.errors.join(', '));
  assert.equal(ver.deckOrder.length, 136);
  assert.equal(new Set(ver.deckOrder).size, 136);

  // Tampered ciphertext rejected
  const tampered = JSON.parse(JSON.stringify(proof));
  tampered.relockTranscript[1][0] = tampered.relockTranscript[1][1];
  assert.equal(MP.verifyProofBundle(tampered).ok, false);

  // Forged participant key rejected
  const badKey = JSON.parse(JSON.stringify(proof));
  badKey.participants[0].outerKey.d = '12345';
  assert.equal(MP.verifyProofBundle(badKey).ok, false);

  // Prime mismatch rejected
  const badPrime = JSON.parse(JSON.stringify(proof));
  badPrime.primeHex = 'ff';
  assert.equal(MP.verifyProofBundle(badPrime).ok, false);
}

// 2. Simultaneous claim commitment privacy & binding
{
  const c1 = MP.createClaimCommitment({ type: 'ron', tileType: 5 });
  const c2 = MP.createClaimCommitment({ type: 'pass' });
  assert.notEqual(c1.commit, c2.commit);
  assert.equal(MP.verifyClaimCommitment(c1.commit, { type: 'ron', tileType: 5 }, c1.nonce), true);
  assert.equal(MP.verifyClaimCommitment(c1.commit, { type: 'pass' }, c1.nonce), false);
  assert.equal(MP.verifyClaimCommitment(c1.commit, { type: 'ron', tileType: 5 }, 'deadbeef'), false);
}

// 3. Spectator zero-leakage filter
{
  assert.equal(MP.sanitizeForSpectator({ type: 'mp_card_key', scope: 'private', d: 'abc' }), null);
  assert.equal(MP.sanitizeForSpectator({ type: 'mp_hand_private', hand: [1, 2, 3] }), null);
  assert.equal(MP.sanitizeForSpectator({ type: 'mp_key_handover', keys: {} }), null);
  assert.equal(MP.sanitizeForSpectator({ type: 'claim_reveal', phase: 'pending', action: { type: 'ron' } }), null);
  assert.ok(MP.sanitizeForSpectator({ type: 'action_discard', seat: 0, uid: 12 }));
  assert.ok(MP.sanitizeForSpectator({ type: 'mp_card_key', scope: 'public', slot: 70 }));
}

// 4. P2P envelope replay, wrong-room & out-of-order rejection
{
  const tr = new P2P.PeerTransport({ mode: 'local', roomCode: 'RMJ1', isHost: true });
  const ok1 = { roomCode: 'RMJ1', msgId: 'p1:1:x', fromPeer: 'p1', seq: 1, type: 'action_discard' };
  const wrongRoom = { roomCode: 'XXXX', msgId: 'p1:2:x', fromPeer: 'p1', seq: 2, type: 'action_discard' };
  const ooo = { roomCode: 'RMJ1', msgId: 'p1:3:x', fromPeer: 'p1', seq: 1, type: 'action_discard' };
  const ok2 = { roomCode: 'RMJ1', msgId: 'p1:4:x', fromPeer: 'p1', seq: 2, type: 'action_discard' };
  assert.equal(tr._validateEnvelope(ok1), true);
  assert.equal(tr._validateEnvelope(ok1), false);
  assert.equal(tr._validateEnvelope(wrongRoom), false);
  assert.equal(tr._validateEnvelope(ooo), false);
  assert.equal(tr._validateEnvelope(ok2), true);
}

// 5. Simultaneous claim arbitration (Ron > Kan/Pon > Chi)
{
  const d = [
    { seat: 1, action: { type: 'chi' } },
    { seat: 2, action: { type: 'pong' } },
    { seat: 3, action: { type: 'ron' } }
  ];
  assert.equal(C.arbitrateClaims(d, 0, { headBump: true }).type, 'ron');
  assert.equal(C.arbitrateClaims(d, 0, { headBump: true }).winners[0].seat, 3);
  assert.equal(C.arbitrateClaims(d.slice(0, 2), 0, {}).type, 'pong');
  assert.equal(C.arbitrateClaims(d.slice(0, 1), 0, {}).type, 'chi');
}

const ms = Date.now() - start;
console.log(`PASS Gate 5 (crypto-p2p, ${ms}ms): SRA-136=OK, tamper-reject=OK, claim-commit=OK, spectator-filter=OK, replay/order-guard=OK, arb=OK`);
