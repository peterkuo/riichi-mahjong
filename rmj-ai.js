/*
 * Japanese Riichi Mahjong AI, Exact 13-Tile Shanten (Standard + Chiitoitsu + Kokushi),
 * Ukeire, Defense Risk (Genbutsu / Suji / Kabe / Betaori) & "◎ Eval" Engine.
 * Strict information isolation: AI ONLY sees makePublicView(state, seat).
 * Zero peeking at live wall, rinshan, unrevealed dora, ura dora, or opponents' concealed hands!
 * Levels L1..L6 calibrated via Duplicate 4-seat rotation (tools/calibrate-levels.mjs).
 * Pure JS, zero external dependencies. MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const T = (typeof module !== 'undefined' && module.exports && typeof require === 'function')
    ? require('./mahjong-tiles.js')
    : root.MahjongTiles;
  const C = (typeof module !== 'undefined' && module.exports && typeof require === 'function')
    ? require('./rmj-core.js')
    : root.RmjCore;

  // Strict Information Isolation Filter: NEVER exposes unrevealed wall, ura dora, rinshan, or opponents' hands!
  function makePublicView(state, seat) {
    const p = state.players[seat];
    return {
      seat,
      rules: Object.assign({}, state.rules),
      roundIndex: state.roundIndex,
      roundWind: state.roundWind,
      dealerSeat: state.dealerSeat,
      honba: state.honba,
      riichiSticks: state.riichiSticks,
      wallRemaining: Math.max(0, state.wallEnd - state.wallStart),
      turnCount: state.turnCount,
      turnPhase: state.turnPhase,
      currentTurn: state.currentTurn,
      anyCallMade: state.anyCallMade,
      revealedDora: state.deadWall.doraInd.slice(0, state.deadWall.revealedDora),
      lastDrawnUid: state.currentTurn === seat ? state.lastDrawnUid : null,
      lastDiscard: state.lastDiscard ? Object.assign({}, state.lastDiscard) : null,
      justDrewFromKong: state.currentTurn === seat ? state.justDrewFromKong : false,
      myHand: p.hand.slice(),
      myScore: state.scores[seat],
      myRiichi: p.riichi,
      myFuriten: C.isPlayerFuriten(p),
      players: state.players.map((pl, idx) => ({
        seat: idx,
        score: state.scores[idx],
        handCount: pl.hand.length,
        melds: pl.melds.map(m => ({
          kind: m.kind,
          tile: m.kind === 'ankan' && idx !== seat ? -1 : m.tile,
          uids: m.kind === 'ankan' && idx !== seat ? [] : m.uids.slice(),
          fromSeat: m.fromSeat
        })),
        discards: pl.discards.map(d => ({ uid: d.uid, claimed: d.claimed, isRiichiDeclare: d.isRiichiDeclare })),
        riichi: pl.riichi
      }))
    };
  }

  // Visible counts for tileTypes 0..33 strictly from public view
  function getVisibleCounts(pubView) {
    const vis = new Int8Array(34);
    for (const u of pubView.myHand) vis[T.tileType(u)]++;
    for (const u of pubView.revealedDora || []) vis[T.tileType(u)]++;
    for (const pl of pubView.players) {
      for (const d of pl.discards) vis[T.tileType(d.uid)]++;
      for (const m of pl.melds) {
        if (m.kind === 'ankan') {
          if (pl.seat === pubView.seat && m.tile >= 0) vis[m.tile] += 4;
        } else {
          for (const u of m.uids) vis[T.tileType(u)]++;
        }
      }
    }
    return vis;
  }

  // ---- Fast Exact 13-Tile Standard Shanten (4 melds + 1 pair) ----
  const suitCache = new Map();

  function suitKey(arr) {
    let k = 0;
    for (let i = 0; i < 9; i++) k = k * 5 + arr[i];
    return k;
  }

  function solveSuitRaw(arr, idx, melds, taatsu, best) {
    while (idx < 9 && arr[idx] === 0) idx++;
    if (idx >= 9) {
      const prev = best[melds];
      if (prev === undefined || taatsu > prev) best[melds] = taatsu;
      return;
    }
    const c = arr[idx];
    if (c < 3) {
      const saved = arr[idx];
      arr[idx] = 0;
      solveSuitRaw(arr, idx + 1, melds, taatsu, best);
      arr[idx] = saved;
    }
    if (c >= 3) {
      arr[idx] -= 3;
      solveSuitRaw(arr, idx, melds + 1, taatsu, best);
      arr[idx] += 3;
    }
    if (idx <= 6 && arr[idx] >= 1 && arr[idx + 1] >= 1 && arr[idx + 2] >= 1) {
      arr[idx]--; arr[idx + 1]--; arr[idx + 2]--;
      solveSuitRaw(arr, idx, melds + 1, taatsu, best);
      arr[idx]++; arr[idx + 1]++; arr[idx + 2]++;
    }
    if (c >= 2) {
      arr[idx] -= 2;
      solveSuitRaw(arr, idx, melds, taatsu + 1, best);
      arr[idx] += 2;
    }
    if (idx <= 7 && arr[idx] >= 1 && arr[idx + 1] >= 1) {
      arr[idx]--; arr[idx + 1]--;
      solveSuitRaw(arr, idx, melds, taatsu + 1, best);
      arr[idx]++; arr[idx + 1]++;
    }
    if (idx <= 6 && arr[idx] >= 1 && arr[idx + 2] >= 1) {
      arr[idx]--; arr[idx + 2]--;
      solveSuitRaw(arr, idx, melds, taatsu + 1, best);
      arr[idx]++; arr[idx + 2]++;
    }
  }

  function getSuitFrontiers(arr) {
    const k = suitKey(arr);
    const cached = suitCache.get(k);
    if (cached) return cached;
    const best = {};
    solveSuitRaw(arr.slice(), 0, 0, 0, best);
    const pairs = Object.keys(best).map(m => [Number(m), best[m]]);
    if (suitCache.size < 25000) suitCache.set(k, pairs);
    return pairs;
  }

  function computeStandardShantenNoPair(counts34, targetMelds) {
    const s0 = getSuitFrontiers([counts34[0], counts34[1], counts34[2], counts34[3], counts34[4], counts34[5], counts34[6], counts34[7], counts34[8]]);
    const s1 = getSuitFrontiers([counts34[9], counts34[10], counts34[11], counts34[12], counts34[13], counts34[14], counts34[15], counts34[16], counts34[17]]);
    const s2 = getSuitFrontiers([counts34[18], counts34[19], counts34[20], counts34[21], counts34[22], counts34[23], counts34[24], counts34[25], counts34[26]]);
    let hM = 0, hT = 0;
    for (let i = 27; i < 34; i++) {
      if (counts34[i] >= 3) hM++;
      else if (counts34[i] === 2) hT++;
    }
    let bestSh = 2 * targetMelds;
    for (let i = 0; i < s0.length; i++) {
      const m0 = s0[i][0], t0 = s0[i][1];
      for (let j = 0; j < s1.length; j++) {
        const m1 = s1[j][0], t1 = s1[j][1];
        for (let k = 0; k < s2.length; k++) {
          const m = m0 + m1 + s2[k][0] + hM;
          const t = Math.min(targetMelds - m, t0 + t1 + s2[k][1] + hT);
          const sh = 2 * (targetMelds - m) - t;
          if (sh < bestSh) bestSh = sh;
        }
      }
    }
    return bestSh;
  }

  function calculateStandardShanten(counts34, openMeldsCount) {
    const targetMelds = 4 - openMeldsCount;
    if (targetMelds < 0) return 10;
    const c = Int8Array.from(counts34);
    let minSh = computeStandardShantenNoPair(c, targetMelds);
    for (let i = 0; i < 34; i++) {
      if (c[i] >= 2) {
        c[i] -= 2;
        const sh = computeStandardShantenNoPair(c, targetMelds) - 1;
        c[i] += 2;
        if (sh < minSh) minSh = sh;
      }
    }
    return minSh;
  }

  // Exact Chiitoitsu (7 distinct pairs) shanten
  function calculateChiitoiShanten(counts34, openMeldsCount) {
    if (openMeldsCount !== 0) return 99;
    let pairs = 0, unique = 0;
    for (let i = 0; i < 34; i++) {
      if (counts34[i] >= 1) unique++;
      if (counts34[i] >= 2) pairs++;
    }
    return 6 - pairs + Math.max(0, 7 - unique);
  }

  // Exact Kokushi Musou (13 Orphans) shanten
  function calculateKokushiShanten(counts34, openMeldsCount) {
    if (openMeldsCount !== 0) return 99;
    let uniq = 0, hasPair = 0;
    for (const yt of C.YAOCHU_TYPES) {
      if (counts34[yt] >= 1) uniq++;
      if (counts34[yt] >= 2) hasPair = 1;
    }
    return 13 - uniq - hasPair;
  }

  function calculateShanten(counts34, openMeldsCount) {
    return Math.min(
      calculateStandardShanten(counts34, openMeldsCount),
      calculateChiitoiShanten(counts34, openMeldsCount),
      calculateKokushiShanten(counts34, openMeldsCount)
    );
  }

  // Exact Ukeire (effective draws strictly lowering shanten) using ONLY visible counts
  function calculateUkeire(counts34, openMeldsCount, visibleCounts) {
    const curSh = calculateShanten(counts34, openMeldsCount);
    if (curSh <= -1) return { shanten: -1, kinds: [], count: 0 };
    const kinds = [];
    let count = 0;
    const c = Int8Array.from(counts34);
    for (let t = 0; t < 34; t++) {
      const rem = Math.max(0, 4 - visibleCounts[t]);
      if (rem <= 0 || c[t] >= 4) continue;
      c[t]++;
      const nextSh = calculateShanten(c, openMeldsCount);
      c[t]--;
      if (nextSh < curSh) {
        kinds.push({ tileType: t, remaining: rem });
        count += rem;
      }
    }
    return { shanten: curSh, kinds, count };
  }

  // ---- Defense Risk Estimator (Riichi Genbutsu / Suji / Kabe / Betaori) ----
  function estimateDanger(tileType, pubView) {
    const vis = getVisibleCounts(pubView);
    const visCount = vis[tileType];
    const seat = pubView.seat;
    const tags = [];
    let maxOppDanger = 0;

    for (const pl of pubView.players) {
      if (pl.seat === seat) continue;
      const riverTypes = pl.discards.map(d => T.tileType(d.uid));
      const isGenbutsu = riverTypes.includes(tileType);
      const isDealer = pl.seat === pubView.dealerSeat;
      const melds = pl.melds.length;
      const riverLen = pl.discards.length;

      // Threat weight (0..1) — Riichi triggers full Betaori evaluation
      let threat = 0.08;
      if (pl.riichi) threat = 1.0;
      else if (melds >= 3) threat = 0.78;
      else if (melds === 2) threat = 0.45;
      else if (riverLen >= 11) threat = 0.56;
      else if (riverLen >= 8) threat = 0.34;
      else if (riverLen >= 5) threat = 0.16;
      if (isDealer && threat >= 0.3) threat = Math.min(1.0, threat + 0.15);

      if (isGenbutsu) {
        if (!tags.includes('genbutsu')) tags.push('genbutsu');
        continue;
      }

      if (pl.riichi && !tags.includes('riichiThreat')) tags.push('riichiThreat');
      if (isDealer && threat >= 0.45 && !tags.includes('dealerThreat')) tags.push('dealerThreat');

      let base = 44;
      if (tileType >= 27) {
        if (visCount >= 4) { base = 1; if (!tags.includes('deadHonor')) tags.push('deadHonor'); }
        else if (visCount === 3) { base = 5; if (!tags.includes('deadHonor')) tags.push('deadHonor'); }
        else if (visCount === 2) { base = 17; }
        else if (visCount === 1) { base = 36; if (riverLen >= 7 && !tags.includes('liveHonor')) tags.push('liveHonor'); }
        else { base = 58; if (riverLen >= 5 && !tags.includes('liveHonor')) tags.push('liveHonor'); }
      } else {
        const r = tileType % 9;
        const baseSuit = tileType - r;
        if (r === 0 || r === 8) base = 24;
        else if (r === 1 || r === 7) base = 36;
        else if (r === 2 || r === 6) base = 46;
        else base = 54;

        // Suji (筋牌) against this opponent
        const sujiLeft = r >= 3 && riverTypes.includes(baseSuit + r - 3);
        const sujiRight = r <= 5 && riverTypes.includes(baseSuit + r + 3);
        if ((r <= 2 && sujiRight) || (r >= 6 && sujiLeft) || (sujiLeft && sujiRight)) {
          base *= 0.40;
          if (!tags.includes('suji')) tags.push('suji');
        } else if (sujiLeft || sujiRight) {
          base *= 0.72;
          if (!tags.includes('suji')) tags.push('suji');
        }

        // Kabe / No-Chance (壁牌)
        let blocks = 0;
        if (r >= 1 && vis[baseSuit + r - 1] >= 4) blocks++;
        if (r <= 7 && vis[baseSuit + r + 1] >= 4) blocks++;
        if (blocks >= 2) { base *= 0.25; if (!tags.includes('kabe')) tags.push('kabe'); }
        else if (blocks === 1) { base *= 0.62; if (!tags.includes('kabe')) tags.push('kabe'); }
      }

      const d = Math.round(Math.min(100, base * (0.4 + threat * 1.2)));
      if (d > maxOppDanger) maxOppDanger = d;
    }

    const level = maxOppDanger <= 5 ? 'safe'
      : maxOppDanger <= 24 ? 'low'
      : maxOppDanger <= 50 ? 'mid' : 'high';
    return { score: maxOppDanger, level, tags };
  }

  // ---- Riichi Value / Yaku Potential Heuristic (L4-L6) ----
  function estimateValuePotential(handUids, counts34, pubView) {
    const me = pubView.players[pubView.seat];
    const isMenzen = me.melds.every(m => m.kind === 'ankan');
    const roundWindT = 27 + (pubView.roundWind % 4);
    const seatWindT = 27 + ((pubView.seat - pubView.dealerSeat + 4) % 4);
    let score = isMenzen ? 1.1 : 0;

    // Dora + Aka count
    const doraTypes = (pubView.revealedDora || []).map(u => T.doraFromIndicator(T.tileType(u)));
    for (const u of handUids) {
      const tt = T.tileType(u);
      for (const dt of doraTypes) if (tt === dt) score += 0.9;
      if (pubView.rules.akaDora && T.isAkaDora(u, true)) score += 0.95;
    }

    // Tanyao potential
    let yaochuCnt = 0;
    for (let i = 0; i < 34; i++) if (T.isYaochuType(i)) yaochuCnt += counts34[i];
    if ((isMenzen || pubView.rules.kuitan) && yaochuCnt <= 2) score += 0.65;

    // Yakuhai pairs / triplets
    for (let t = 27; t < 34; t++) {
      const isVal = t >= 31 || t === roundWindT || t === seatWindT;
      if (!isVal) continue;
      if (counts34[t] >= 3) score += 1.4;
      else if (counts34[t] === 2) score += 0.55;
    }

    // Flush potential (Honitsu / Chinitsu)
    const suitCounts = [0, 0, 0, 0];
    for (let i = 0; i < 34; i++) suitCounts[T.suitOfType(i)] += counts34[i];
    for (const m of me.melds) if (m.tile >= 0) suitCounts[T.suitOfType(m.tile)] += 3;
    const maxSuit = Math.max(suitCounts[0], suitCounts[1], suitCounts[2]);
    if (maxSuit >= 9) score += 1.8;
    else if (maxSuit >= 7 && maxSuit + suitCounts[3] >= 11) score += 0.85;

    // Center tile shape preference (keeps good Ryanmen / Pinfu shapes)
    for (let i = 0; i < 27; i++) {
      if (counts34[i] <= 0) continue;
      const r = i % 9;
      if (r >= 2 && r <= 6) score += counts34[i] * 0.05;
    }
    return score;
  }

  // ---- Evaluate All Discard Candidates ("◎ 評估" + AI decision core) ----
  function evaluateDiscards(pubView, level) {
    const lv = Math.max(1, Math.min(6, Number(level) || 6));
    const me = pubView.players[pubView.seat];
    const vis = getVisibleCounts(pubView);
    const myHand = pubView.myHand || [];
    const counts = C.countsFromUids(myHand);
    const openMelds = me.melds.length;
    const isMenzen = me.melds.every(m => m.kind === 'ankan');
    const shBefore = calculateShanten(counts, openMelds);

    // Check max opponent threat (strongest Riichi/high-meld danger)
    let maxThreat = 0;
    let oppRiichiCount = 0;
    for (const pl of pubView.players) {
      if (pl.seat === pubView.seat) continue;
      if (pl.riichi) { maxThreat = 1.0; oppRiichiCount++; }
      else if (pl.melds.length >= 3) maxThreat = Math.max(maxThreat, 0.78);
      else if (pl.melds.length === 2) maxThreat = Math.max(maxThreat, 0.45);
      else if (pl.discards.length >= 11) maxThreat = Math.max(maxThreat, 0.56);
    }

    const candidates = [];
    const seen = new Set();
    for (const uid of myHand) {
      const t = T.tileType(uid);
      if (seen.has(t)) continue;
      seen.add(t);

      // Prefer lastDrawnUid when locked in Riichi (or exact same tile type duplicate!)
      const sampleUid = (pubView.lastDrawnUid != null && T.tileType(pubView.lastDrawnUid) === t && myHand.includes(pubView.lastDrawnUid))
        ? pubView.lastDrawnUid
        : uid;

      // Prefer discarding non-aka 5 over aka 5 if player has both
      let bestUid = sampleUid;
      if (!pubView.myRiichi && pubView.rules.akaDora && T.isAkaDora(sampleUid, true)) {
        const nonAka = myHand.find(u => T.tileType(u) === t && !T.isAkaDora(u, true));
        if (nonAka !== undefined) bestUid = nonAka;
      }

      counts[t]--;
      const uk = calculateUkeire(counts, openMelds, vis);
      const valUids = myHand.filter(u => u !== bestUid);
      const valPot = estimateValuePotential(valUids, counts, pubView);
      const danger = estimateDanger(t, pubView);
      counts[t]++;

      const legal = !pubView.myRiichi || pubView.lastDrawnUid === null || bestUid === pubView.lastDrawnUid;

      // Check furiten warning if tenpai after discard
      let wouldFuriten = false;
      if (uk.shanten === 0 && uk.kinds.length > 0) {
        const discTypes = new Set(me.discards.map(d => T.tileType(d.uid)));
        discTypes.add(t);
        wouldFuriten = uk.kinds.some(w => discTypes.has(w.tileType));
      }

      // Riichi suggestion
      const riichiSuggested = !pubView.myRiichi && isMenzen && pubView.myScore >= 1000 &&
        pubView.wallRemaining >= 4 && uk.shanten === 0 && uk.count >= 3 && !wouldFuriten &&
        (oppRiichiCount === 0 || uk.count >= 4 || valPot >= 2.5);

      const shPenalty = uk.shanten * 1000;
      const ukeireGain = uk.count * (lv >= 3 ? 16 : 8);
      const valGain = lv >= 4 ? valPot * 8 : 0;
      const furitenPenalty = (lv >= 4 && wouldFuriten) ? 140 : 0;

      // Dynamic threat-scaled folding (Betaori)
      const activeThreat = Math.max(0, maxThreat - 0.36);
      const dangerWeight = lv >= 6
        ? (uk.shanten === 0 ? 0.35 : uk.shanten === 1 ? 1.2 : 3.6) * (activeThreat * 2.0 + (oppRiichiCount > 0 ? 0.9 : 0))
        : lv >= 5
          ? (uk.shanten === 0 ? 0.25 : uk.shanten === 1 ? 0.85 : 2.8) * (activeThreat * 1.6 + (oppRiichiCount > 0 ? 0.6 : 0))
          : lv >= 4
            ? 0.2 * activeThreat
            : 0;
      const dangerPenalty = danger.score * dangerWeight;

      // Endgame tenpai bonus (aim for +3000 Noten Bappu swing)
      const endgameBonus = (lv >= 6 && pubView.wallRemaining <= 14 && uk.shanten === 0 && !wouldFuriten) ? 210 : 0;

      // L6 tie-breaker: shed isolated non-value honors & terminals first to keep flexible Ryanmen
      const isValHonor = t >= 31 || t === 27 + (pubView.roundWind % 4) || t === 27 + ((pubView.seat - pubView.dealerSeat + 4) % 4);
      const flexBonus = (lv >= 6)
        ? (t >= 27 ? (isValHonor ? 0.5 : 5.0) : (t % 9 === 0 || t % 9 === 8 ? 2.6 : (t % 9 === 1 || t % 9 === 7 ? 0.9 : 0)))
        : (lv >= 5 && t >= 27 && !isValHonor ? 2.2 : 0);

      let ev = -shPenalty + ukeireGain + valGain + endgameBonus + flexBonus - dangerPenalty - furitenPenalty;
      let advice = 'balance';
      if (oppRiichiCount > 0 && uk.shanten >= 2) {
        advice = 'fold';
        if (lv >= 5 && danger.level === 'safe') ev += 950;
        else if (lv >= 5 && danger.score <= 22) ev += 360;
      } else if (maxThreat >= 0.78 && uk.shanten >= 2 && danger.level === 'safe') {
        advice = 'fold';
        if (lv >= 5) ev += 680;
      } else if (riichiSuggested) {
        advice = 'riichi';
      } else if (uk.shanten === 0 && uk.count >= 3 && !wouldFuriten) {
        advice = 'push';
      } else if (uk.shanten <= 1 && danger.level !== 'high') {
        advice = 'push';
      }

      candidates.push({
        tileType: t,
        sampleUid: bestUid,
        legal,
        shanten: uk.shanten,
        ukeireKinds: uk.kinds.length,
        ukeireCount: uk.count,
        waits: uk.kinds,
        valuePotential: Number(valPot.toFixed(2)),
        riskScore: danger.score,
        riskLevel: danger.level,
        riskTags: danger.tags,
        wouldFuriten,
        riichiSuggested,
        advice,
        ev: Number(ev.toFixed(1))
      });
    }

    candidates.sort((a, b) => {
      if (a.legal !== b.legal) return a.legal ? -1 : 1;
      return b.ev - a.ev;
    });

    return {
      shanten: shBefore,
      maxThreat: Number(maxThreat.toFixed(2)),
      posture: (oppRiichiCount > 0 && shBefore >= 2) || (maxThreat >= 0.78 && shBefore >= 2) ? 'fold'
        : (shBefore <= 0 ? 'push' : 'balance'),
      candidates
    };
  }

  // ---- AI Decision Selectors (L1..L6) ----
  function pickDiscard(pubView, level, rng) {
    if (pubView.myRiichi && pubView.lastDrawnUid != null && pubView.myHand.includes(pubView.lastDrawnUid)) {
      return { uid: pubView.lastDrawnUid, riichi: false };
    }
    const lv = Math.max(1, Math.min(6, Number(level) || 3));
    const r = rng || Math.random;
    const evalRes = evaluateDiscards(pubView, lv);
    const legal = evalRes.candidates.filter(c => c.legal);
    if (legal.length === 0) return { uid: pubView.myHand[0], riichi: false };

    let chosen;
    if (lv === 1) {
      if (r() < 0.56) chosen = legal[Math.floor(r() * legal.length)];
      else chosen = legal[Math.floor(r() * Math.min(4, legal.length))];
    } else if (lv === 2) {
      if (r() < 0.28) chosen = legal[Math.floor(r() * Math.min(3, legal.length))];
      else chosen = legal[0];
    } else if (lv === 3) {
      const pure = legal.slice().sort((a, b) => (a.shanten - b.shanten) || (b.ukeireCount - a.ukeireCount));
      chosen = pure[0];
    } else {
      chosen = legal[0];
    }

    const canRiichi = !pubView.myRiichi &&
      pubView.players[pubView.seat].melds.every(m => m.kind === 'ankan') &&
      pubView.myScore >= 1000 &&
      pubView.wallRemaining >= 4 &&
      chosen.shanten === 0 &&
      !chosen.wouldFuriten;

    const wantRiichi = canRiichi && (
      lv === 1 ? r() < 0.25 :
      lv === 2 ? r() < 0.65 :
      lv === 3 ? chosen.ukeireCount >= 2 :
      chosen.riichiSuggested
    );

    return { uid: chosen.sampleUid, riichi: Boolean(wantRiichi) };
  }

  function chooseSelfAction(pubView, selfActions, level, rng) {
    const lv = Math.max(1, Math.min(6, Number(level) || 3));
    const r = rng || Math.random;

    const tsumo = selfActions.find(a => a.type === 'tsumo');
    if (tsumo) return tsumo;

    const kyuushu = selfActions.find(a => a.type === 'kyuushu');
    if (kyuushu && lv >= 4) {
      const counts = C.countsFromUids(pubView.myHand);
      if (calculateKokushiShanten(counts, 0) >= 3) return kyuushu;
    }

    const kongAct = selfActions.find(a => a.type === 'ankan' || a.type === 'kakan');
    if (kongAct) {
      const oppRiichi = pubView.players.some(pl => pl.seat !== pubView.seat && pl.riichi);
      if (lv <= 2) {
        if (r() < 0.55) return kongAct;
      } else if (lv >= 4) {
        if (oppRiichi) return null; // avoid giving extra Dora / Chankan
        const counts = C.countsFromUids(pubView.myHand);
        const mySh = calculateShanten(counts, pubView.players[pubView.seat].melds.length);
        const nextC = Int8Array.from(counts);
        if (kongAct.type === 'ankan') nextC[kongAct.tileType] = 0;
        else nextC[kongAct.tileType] -= 1;
        const nextSh = calculateShanten(nextC, pubView.players[pubView.seat].melds.length + 1);
        if (nextSh <= mySh && mySh <= 1) return kongAct;
      } else {
        return kongAct;
      }
    }

    return null;
  }

  function chooseClaim(pubView, legalClaims, level, rng) {
    const lv = Math.max(1, Math.min(6, Number(level) || 3));
    const r = rng || Math.random;
    const ron = legalClaims.find(c => c.type === 'ron');
    if (ron) return ron;

    if (lv === 1) {
      if (r() < 0.42 && legalClaims.length) return legalClaims[Math.floor(r() * legalClaims.length)];
      return { type: 'pass' };
    }

    const me = pubView.players[pubView.seat];
    const counts = C.countsFromUids(pubView.myHand);
    const vis = getVisibleCounts(pubView);
    const openBefore = me.melds.length;
    const isMenzen = me.melds.every(m => m.kind === 'ankan');
    const shBefore = calculateShanten(counts, openBefore);
    const roundWindT = 27 + (pubView.roundWind % 4);
    const seatWindT = 27 + ((pubView.seat - pubView.dealerSeat + 4) % 4);
    const oppRiichi = pubView.players.some(pl => pl.seat !== pubView.seat && pl.riichi);

    let hasYakuhai = me.melds.some(m => m.tile >= 31 || m.tile === roundWindT || m.tile === seatWindT);
    for (let t = 27; t < 34; t++) {
      if (counts[t] >= 3 && (t >= 31 || t === roundWindT || t === seatWindT)) hasYakuhai = true;
    }

    // Check kuitan viability (count yaochu tiles)
    let yaochuCount = 0;
    for (let i = 0; i < 34; i++) if (T.isYaochuType(i)) yaochuCount += counts[i];
    const canKuitan = pubView.rules.kuitan && yaochuCount === 0;

    let bestClaim = { type: 'pass' };
    let bestScore = 0;

    for (const cl of legalClaims) {
      if (cl.type === 'pass') continue;
      if (cl.type === 'kong' && oppRiichi && lv >= 4) continue;

      const isValHonor = cl.tileType >= 31 || cl.tileType === roundWindT || cl.tileType === seatWindT;
      // Avoid opening hand without a clear yaku path! (Unless yakuhai/kuitan/flush)
      if (lv >= 3 && isMenzen && !isValHonor && !hasYakuhai && !canKuitan) continue;

      const nextC = Int8Array.from(counts);
      if (cl.type === 'kong') nextC[cl.tileType] -= 3;
      else if (cl.type === 'pong') nextC[cl.tileType] -= 2;
      else if (cl.type === 'chi') { for (const u of cl.useUids) nextC[T.tileType(u)]--; }
      else continue;

      let shAfter = calculateShanten(nextC, openBefore + 1);
      if (cl.type === 'pong' || cl.type === 'chi') {
        let minD = 99;
        for (let t = 0; t < 34; t++) {
          if (nextC[t] <= 0) continue;
          nextC[t]--;
          const dSh = calculateShanten(nextC, openBefore + 1);
          nextC[t]++;
          if (dSh < minD) minD = dSh;
        }
        shAfter = minD;
      }

      const gain = shBefore - shAfter;
      if (lv === 2) {
        if (gain >= 0 && r() < 0.52) return cl;
      } else if (lv === 3) {
        if (gain > 0 || (isValHonor && cl.type === 'pong')) return cl;
      } else {
        // L4-L6: Respect Riichi value — avoid opening strong concealed hands unless fast high-value yaku!
        let sc = gain * 100;
        if (isValHonor && cl.type === 'pong') sc += 120;
        if (isMenzen && !isValHonor) sc -= 38;
        if (oppRiichi && shAfter >= 2) sc -= 120;
        if (shAfter === 0) sc += 95;
        if (lv >= 5 && cl.type === 'kong' && shAfter >= shBefore) sc -= 80;
        if (lv >= 5 && gain > 0) {
          let bestUk = 0;
          for (let t = 0; t < 34; t++) {
            if (nextC[t] <= 0) continue;
            nextC[t]--;
            const uk = calculateUkeire(nextC, openBefore + 1, vis);
            nextC[t]++;
            if (uk.shanten === shAfter && uk.count > bestUk) bestUk = uk.count;
          }
          sc += bestUk * 1.4;
        }
        if (sc >= 75 && sc > bestScore) { bestScore = sc; bestClaim = cl; }
      }
    }
    return bestClaim;
  }

  function evaluateHand(pubView, level) {
    return evaluateDiscards(pubView, level || 6);
  }

  const api = {
    makePublicView,
    getVisibleCounts,
    calculateStandardShanten,
    calculateChiitoiShanten,
    calculateKokushiShanten,
    calculateShanten,
    calculateUkeire,
    estimateDanger,
    estimateValuePotential,
    evaluateDiscards,
    evaluateHand,
    pickDiscard,
    chooseSelfAction,
    chooseClaim
  };

  root.RmjAI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
