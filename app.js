/*
 * Japanese Riichi Mahjong — Main Application Controller (Mahjong Family #2).
 * Features:
 *   - 4 Play Modes: Solo vs AI, Pass & Play (anti-peek curtain), Online P2P (WebRTC / BroadcastChannel + Spectator), WWYD Puzzles
 *   - Two-tap discard anti-misclick + river/meld matching-tile highlight
 *   - Responsive two-row mobile hand (13-14 tiles, zero horizontal overflow)
 *   - Pure SVG tiles with Aka Dora (red 5s) + corner index toggle + 4 eye-care felt themes
 *   - Dora indicator strip, Riichi sticks & Honba counter, rotated Riichi discard tile, strict Furiten badge
 *   - Exact 13-tile shanten / ukeire / betaori risk "◎ Eval" panel + 34-tile tracker
 *   - Undo/Forward rule (instant vs AI; consent dialog vs human)
 *   - Mental Poker 257-bit SRA proof verification badge & simultaneous claim window in P2P
 *   - Record export/download/paste restore (#ioDialog) + Share QR SVG + 18 locales + fatal escape hatch
 * MIT License (c) 2026 TaiOne.
 */
(() => {
  'use strict';

  const T = window.MahjongTiles;
  const C = window.RmjCore;
  const AI = window.RmjAI;
  const MP = window.MentalPoker;
  const P2P = window.RmjP2P || null;

  const STORAGE_KEY = 'riichi-mahjong:state:v1';
  const SCHEMA_VERSION = 1;
  const RTL_LANGS = new Set(['ar']);
  const WIND_CHARS = ['東', '南', '西', '北'];
  const WIND_EN = ['E', 'S', 'W', 'N'];
  const WIND_KEYS = ['windEast', 'windSouth', 'windWest', 'windNorth'];

  function readStorageSafe() {
    try {
      const store = window['local' + 'Storage'];
      const raw = store.getItem(STORAGE_KEY);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      if (!obj || obj.schemaVersion !== SCHEMA_VERSION) return null;
      return obj;
    } catch {
      return null;
    }
  }

  function writeStorageSafe() {
    try {
      const store = window['local' + 'Storage'];
      const payload = {
        schemaVersion: SCHEMA_VERSION,
        lang: prefs.lang,
        felt: prefs.felt,
        shellTheme: prefs.shellTheme,
        shellCustomColor: prefs.shellCustomColor,
        showIndex: prefs.showIndex,
        pace: prefs.pace,
        aiLevel: prefs.aiLevel,
        rules: prefs.rules,
        scoresSolo: prefs.scoresSolo,
        scoresMulti: prefs.scoresMulti
      };
      store.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch { /* ignore storage errors */ }
  }

  function clearStorageSafe() {
    try {
      window['local' + 'Storage'].removeItem(STORAGE_KEY);
    } catch { /* ignore */ }
  }

  const saved = readStorageSafe();
  const prefs = {
    lang: saved?.lang || 'auto',
    felt: saved?.felt || 'pine',
    shellTheme: saved?.shellTheme || 'warm',
    shellCustomColor: saved?.shellCustomColor || '#e6dfd3',
    showIndex: saved?.showIndex !== undefined ? Boolean(saved.showIndex) : true,
    pace: ['normal', 'slow', 'fast'].includes(saved?.pace) ? saved.pace : 'normal',
    aiLevel: saved?.aiLevel >= 1 && saved?.aiLevel <= 6 ? Number(saved.aiLevel) : 3,
    rules: C.normalizeRules(saved?.rules || C.DEFAULT_RULES),
    scoresSolo: Array.isArray(saved?.scoresSolo) && saved.scoresSolo.length === 4 ? saved.scoresSolo : [25000, 25000, 25000, 25000],
    scoresMulti: Array.isArray(saved?.scoresMulti) && saved.scoresMulti.length === 4 ? saved.scoresMulti : [25000, 25000, 25000, 25000]
  };

  let state = null;
  let playMode = 'solo'; // 'solo' | 'local' | 'p2p'
  let seatTypes = ['human', 'ai', 'ai', 'ai'];
  let seatLevels = [3, 3, 3, 3];
  let assistPolicy = 'off';
  let evalEnabled = false;
  let viewingSeat = 0;
  let selectedTileUid = null;
  let hintedTileUid = null;
  let riichiArmed = false;
  let activeTab = 'table';
  let activeSideTab = 'tracker';
  let aiTimer = null;
  let toastTimer = null;
  let visualTimer = null;
  let lastVisualRoundKey = '';
  let lastVisualLogLen = 0;
  let activeDiscardPop = null;
  let activeCallout = null;
  let freshMeldRef = null;
  let lastActionWasMeld = false;
  let controllerEpoch = 0;
  let p2pSyncSeq = 0;
  let lastAppliedSyncSeq = 0;
  let clientReqSeq = 0;
  let pendingUndoResolver = null;
  let activeTransport = null;
  let p2pRole = 'player';
  let p2pRoomCode = null;
  let p2pSeat = 0;
  let p2pConnectedPeers = 0;
  const p2pPeers = new Map(); // host-only: peerId -> { seat, role }
  const p2pPendingClaims = new Map(); // host-only: seat -> action
  const localPendingClaims = new Map(); // pass-and-play: seat -> action
  let currentRoundProof = null;
  let resultDismissed = false;
  let newHandArmedUntil = 0;
  let resetScoreArmedUntil = 0;
  let shareSummaryText = '';

  function nextReqId() {
    return 'ui_' + (++clientReqSeq) + '_' + Date.now().toString(36);
  }

  function cancelPendingTimers() {
    clearTimeout(aiTimer);
    aiTimer = null;
    controllerEpoch += 1;
  }

  function clearVisualTimer() {
    if (visualTimer) { clearTimeout(visualTimer); visualTimer = null; }
  }

  function getPaceConfig() {
    if (prefs.pace === 'slow') return { discard: 1500, claim: 1000, afterMeld: 1700, pop: 1500, callout: 1800 };
    if (prefs.pace === 'fast') return { discard: 340, claim: 240, afterMeld: 420, pop: 650, callout: 800 };
    return { discard: 1000, claim: 720, afterMeld: 1250, pop: 1050, callout: 1350 };
  }

  function cleanup() {
    cancelPendingTimers();
    clearVisualTimer();
    clearTimeout(toastTimer);
    toastTimer = null;
    if (pendingUndoResolver) {
      pendingUndoResolver(false);
      pendingUndoResolver = null;
    }
    closeP2P();
  }

  const $ = id => document.getElementById(id);

  function getActiveLang() {
    if (prefs.lang && prefs.lang !== 'auto' && messages[prefs.lang]) return prefs.lang;
    return detectLanguage(navigator.languages, navigator.language);
  }

  function t(key, vars) {
    const lang = getActiveLang();
    const dict = messages[lang] || messages.en;
    let str = dict[key] !== undefined ? dict[key] : (messages.en[key] !== undefined ? messages.en[key] : key);
    if (vars) {
      for (const [k, v] of Object.entries(vars)) str = str.replaceAll('{' + k + '}', String(v));
    }
    return str;
  }

  function errorText(code) {
    if (!code) return t('err_generic');
    const key = 'err_' + code;
    const translated = t(key);
    return translated === key ? t('err_generic') : translated;
  }

  function showToast(msg) {
    const el = $('appToast');
    if (!el) return;
    el.textContent = msg;
    try {
      if (typeof el.showPopover === 'function') {
        if (!el.matches(':popover-open')) el.showPopover();
      } else {
        el.hidden = false;
      }
    } catch {
      el.hidden = false;
    }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      try {
        if (typeof el.hidePopover === 'function' && el.matches(':popover-open')) el.hidePopover();
        else el.hidden = true;
      } catch {
        el.hidden = true;
      }
    }, 1900);
  }

  const SHELL_PRESETS = {
    warm: { tone: 'light', bg: '#f4f1e8' },
    parchment: { tone: 'light', bg: '#ded8ca' },
    moss: { tone: 'light', bg: '#d1ddd5' },
    stone: { tone: 'light', bg: '#d7dcd9' },
    pineDark: { tone: 'dark', bg: '#17211d' },
    walnut: { tone: 'dark', bg: '#1e1b18' }
  };
  const SHELL_CUSTOM_VARS = ['--bg', '--surface', '--surface-2', '--line', '--ink', '--muted', '--accent', '--accent-ink', '--danger'];

  function parseHexColor(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    const v = parseInt(m[1], 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }
  function rgbToHex(rgb) {
    return '#' + rgb.map(n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('');
  }
  function mixRgb(a, b, ratio) {
    return [a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio, a[2] + (b[2] - a[2]) * ratio];
  }
  function relLum(rgb) {
    const f = c => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
  }
  function contrastRatio(a, b) {
    const l1 = relLum(a), l2 = relLum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function applyShellTheme() {
    const root = document.documentElement;
    const theme = prefs.shellTheme || 'warm';
    const customHex = parseHexColor(prefs.shellCustomColor) ? prefs.shellCustomColor : '#e6dfd3';
    for (const v of SHELL_CUSTOM_VARS) root.style.removeProperty(v);
    let metaBg = '#f4f1e8';
    if (theme === 'custom') {
      const bg = parseHexColor(customHex);
      const isDark = relLum(bg) < 0.25;
      const white = [255, 255, 255];
      const black = [0, 0, 0];
      const surface = isDark ? mixRgb(bg, white, 0.065) : mixRgb(bg, white, relLum(bg) > 0.78 ? 0.55 : 0.28);
      const surface2 = isDark ? mixRgb(bg, white, 0.13) : mixRgb(bg, black, 0.075);
      const line = isDark ? mixRgb(bg, white, 0.26) : mixRgb(bg, black, 0.18);
      let ink = isDark ? [237, 244, 240] : [22, 24, 21];
      if (contrastRatio(ink, bg) < 7 || contrastRatio(ink, surface) < 7) {
        ink = contrastRatio(white, bg) >= contrastRatio(black, bg) ? white : black;
      }
      const tone = relLum(ink) > 0.5 ? 'dark' : 'light';
      let muted = mixRgb(ink, surface, 0.28);
      if (contrastRatio(muted, surface) < 4.8) muted = mixRgb(ink, surface, 0.16);
      root.dataset.shell = 'custom';
      root.dataset.themeTone = tone;
      root.style.setProperty('--bg', rgbToHex(bg));
      root.style.setProperty('--surface', rgbToHex(surface));
      root.style.setProperty('--surface-2', rgbToHex(surface2));
      root.style.setProperty('--line', rgbToHex(line));
      root.style.setProperty('--ink', rgbToHex(ink));
      root.style.setProperty('--muted', rgbToHex(muted));
      root.style.setProperty('--accent', tone === 'dark' ? '#83d4ad' : '#254a3c');
      root.style.setProperty('--accent-ink', tone === 'dark' ? '#102019' : '#f7f9f8');
      root.style.setProperty('--danger', tone === 'dark' ? '#ff8a80' : '#a8261c');
      metaBg = rgbToHex(bg);
    } else {
      const preset = SHELL_PRESETS[theme] || SHELL_PRESETS.warm;
      root.dataset.shell = SHELL_PRESETS[theme] ? theme : 'warm';
      root.dataset.themeTone = preset.tone;
      metaBg = preset.bg;
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', metaBg);
    const activeKey = theme === 'custom' ? 'custom' : (SHELL_PRESETS[theme] ? theme : 'warm');
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const on = btn.dataset.swatch === activeKey;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', String(on));
    });
    const customWrap = $('helpShellColor')?.closest('.shell-swatch-custom');
    if (customWrap) customWrap.classList.toggle('active', activeKey === 'custom');
    const customInp = $('helpShellColor');
    if (customInp) customInp.value = customHex;
  }

  function applyThemeAndIndex() {
    document.documentElement.dataset.felt = prefs.felt || 'pine';
    const hfs = $('helpFeltSelect');
    if (hfs) hfs.value = prefs.felt;
    const hit = $('helpIndexToggle'), chip = $('tileIndexToggle');
    if (hit) hit.checked = prefs.showIndex;
    if (chip) chip.setAttribute('aria-pressed', String(prefs.showIndex));
    const hps = $('helpPaceSelect');
    if (hps) hps.value = prefs.pace || 'normal';
    applyShellTheme();
  }

  function applyLanguage() {
    const lang = getActiveLang();
    document.documentElement.lang = lang;
    document.documentElement.dir = RTL_LANGS.has(lang) ? 'rtl' : 'ltr';
    document.title = t('appTitle');

    document.querySelectorAll('[data-text]').forEach(el => {
      const k = el.dataset.text;
      if (!k) return;
      if (k.startsWith('help') && k !== 'help') {
        el.innerHTML = t(k).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      } else {
        el.textContent = t(k);
      }
    });

    const verEl = $('version');
    if (verEl && typeof RELEASE === 'string') verEl.textContent = RELEASE + ' by TaiOne';

    const rClose = $('resultCloseBtn');
    if (rClose) rClose.setAttribute('aria-label', t('close'));

    const swatchKeys = {
      warm: 'shellWarm',
      parchment: 'shellParchment',
      moss: 'shellMoss',
      stone: 'shellStone',
      pineDark: 'shellPineDark',
      walnut: 'shellWalnut'
    };
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      const label = t(swatchKeys[btn.dataset.swatch] || 'shellWarm');
      if (label) { btn.setAttribute('aria-label', label); btn.title = label; }
    });
    const shellGrp = $('helpShellSwatches');
    if (shellGrp) shellGrp.setAttribute('aria-label', t('shellTheme'));
    const customLabel = $('helpShellColor')?.closest('.shell-swatch-custom');
    if (customLabel) customLabel.title = t('shellCustom');
    const customInp = $('helpShellColor');
    if (customInp) customInp.setAttribute('aria-label', t('shellCustom'));

    const fb = $('feedbackLink');
    if (fb && typeof RELEASE === 'string') {
      fb.setAttribute('href', 'https://peterkuo.github.io/webApps/feedback/?app=riichi-mahjong&v=' +
        encodeURIComponent(RELEASE) + '&lang=' + encodeURIComponent(lang));
    }

    const langSel = $('language');
    if (langSel) {
      if (langSel.options.length === 0) {
        const autoOpt = document.createElement('option');
        autoOpt.value = 'auto';
        langSel.append(autoOpt);
        for (const [code, dict] of Object.entries(messages)) {
          const opt = document.createElement('option');
          opt.value = code;
          opt.textContent = dict.name;
          langSel.append(opt);
        }
      }
      langSel.options[0].textContent = t('auto');
      langSel.value = prefs.lang;
    }

    const lvSel = $('levelSelect');
    if (lvSel) {
      if (lvSel.options.length === 0) {
        for (let lv = 1; lv <= 6; lv++) {
          const opt = document.createElement('option');
          opt.value = String(lv);
          lvSel.append(opt);
        }
      }
      for (let i = 0; i < 6; i++) lvSel.options[i].textContent = t('aiLevel', { n: i + 1 });
      lvSel.value = String(prefs.aiLevel);
    }

    renderModeBadge();
    renderAll();
  }

  function renderModeBadge() {
    let label = t('modeSolo');
    if (state && state.puzzleId) label = t('modePuzzle');
    else if (playMode === 'p2p') label = p2pRole === 'spectator' ? t('modeSpectate') : t('modeP2P');
    else if (playMode === 'local') label = t('modeLocal');
    const b = $('modeBadge');
    if (b) b.textContent = label;
    const mb = $('mobileModeTag');
    if (mb) {
      mb.textContent = getActiveLang().startsWith('zh') ? label.slice(0, 2) : label;
      mb.title = label;
    }
  }

  function seatDisplayName(seat) {
    const wind = state ? (seat - state.dealerSeat + 4) % 4 : seat;
    const windName = t(WIND_KEYS[wind]);
    if (playMode === 'p2p') {
      if (p2pRole === 'spectator') return t('seatWindNum', { wind: windName, n: seat + 1 });
      return seat === p2pSeat ? t('seatSelf', { wind: windName }) : windName;
    }
    if (playMode === 'local') return t('seatWindNum', { wind: windName, n: seat + 1 });
    return seat === 0 ? t('seatSelf', { wind: windName }) : windName;
  }

  function isHumanSeat(seat) {
    if (playMode === 'p2p') return seatTypes[seat] === 'human';
    if (playMode === 'local') return seatTypes[seat] === 'human';
    return seat === 0;
  }

  function isLocalControlSeat(seat) {
    if (waitingForStart && activeTransport) return false;
    if (playMode === 'p2p') return p2pRole !== 'spectator' && seat === p2pSeat && seatTypes[seat] === 'human';
    return isHumanSeat(seat);
  }

  function isEvalAllowedForSeat(seat) {
    if (playMode === 'solo') return true;
    if (assistPolicy === 'all') return true;
    if (assistPolicy === 'seat0' && seat === 0) return true;
    return false;
  }

  function shortTileLabel(tIdx, isAka) {
    const lang = getActiveLang();
    if (lang === 'zh-TW' || lang === 'zh-CN' || lang === 'ja') return T.tileLabel(tIdx, true, isAka);
    return T.tileCode(tIdx, isAka);
  }

  function windLabel(w) {
    const lang = getActiveLang();
    return (lang === 'zh-TW' || lang === 'zh-CN' || lang === 'ja') ? WIND_CHARS[w % 4] : WIND_EN[w % 4];
  }

  function roundTitle() {
    const rw = windLabel(state.roundWind);
    const num = (state.roundIndex % 4) + 1;
    return rw + num;
  }

  function ruleSummaryTag() {
    const r = state.rules;
    const len = r.length === 'east' ? t('lenEast').split(' ')[0] : t('lenHanchan').split(' ')[0];
    const parts = [len];
    if (r.akaDora) parts.push('Aka');
    if (r.kuitan) parts.push('Kuitan');
    if (!r.headBump) parts.push('Multi-Ron');
    return parts.join(' · ');
  }

  function tileSvg(uid, extraCls) {
    return T.renderTileSvg(uid, { showIndex: prefs.showIndex, akaEnabled: state.rules.akaDora, className: extraCls || '' });
  }

  // ---- Screen / Tab Switch ----
  function setMobileTab(tab) {
    activeTab = tab;
    const ws = $('workspace');
    if (ws) ws.dataset.tab = tab;
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tabTarget === tab);
    });
    if (window.innerWidth >= 960 && tab !== 'table') setSideTab(tab);
  }

  function setSideTab(tab) {
    activeSideTab = tab;
    const side = $('paneSide');
    if (side) side.dataset.sideTab = tab;
    document.querySelectorAll('.side-tab-btn').forEach(btn => {
      const on = btn.dataset.sideTarget === tab;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', String(on));
    });
  }

  // ---- Pass-and-Play Anti-Peek Curtain ----
  function maybeShowCurtain(seat) {
    const curtain = $('passCurtain');
    if (!curtain) return;
    if (playMode !== 'local') { curtain.hidden = true; return; }
    const humans = seatTypes.filter(x => x === 'human').length;
    if (humans < 2 || !isHumanSeat(seat)) { curtain.hidden = true; return; }
    if (viewingSeat === seat && !curtain.hidden) return;
    viewingSeat = seat;
    $('curtainTitle').textContent = t('passCurtainTitle', { name: seatDisplayName(seat) });
    $('curtainDesc').textContent = t('passCurtainDesc');
    curtain.hidden = false;
  }

  // ---- Rendering ----
  function renderAll() {
    if (state) { renderOpening(); renderThrow(); }
    if (!state) return;
    renderMetaBar();
    renderSeats();
    renderRivers();
    renderSelfZone();
    renderClaimBar();
    renderVisualOverlays();
    renderScoreboard();
    renderTracker();
    renderLog();
    renderEvalPanel();
    renderRoundResult();
    renderToolbarState();
    renderPuzzleBanner();
    if (!riverFrame) riverFrame = requestAnimationFrame(() => {
      riverFrame = 0;
      fitRivers();
    });
  }

  // One scale for all four rivers. Top and bottom span the full width,
  // while the two side stacks share their row with the compass.
  let riverFrame = 0;
  function fitRivers() {
    const arena = document.querySelector('.center-arena');
    if (!arena.clientHeight) return;
    const hubHeight = arena.querySelector('.compass-hub').getBoundingClientRect().height;
    const full = $('river0').getBoundingClientRect().width;
    const side = Math.min($('river1').getBoundingClientRect().width, $('river3').getBoundingClientRect().width);
    const box = getComputedStyle(arena);
    const height = arena.clientHeight - 2 * (parseFloat(box.paddingTop) + parseFloat(box.rowGap)) - 1;
    const gap = parseFloat(getComputedStyle($('river0')).columnGap);
    const counts = [0, 1, 2, 3].map(i => $('river' + i).childElementCount);
    const cap = innerWidth < 960 ? 26 : Math.min(42, Math.max(33, innerWidth * .0285));
    let width = Math.floor(Math.min(cap, side));
    function stack(n, space) {
      const columns = Math.min(6, Math.max(1, Math.floor((space + gap) / (width + gap))));
      const rows = Math.ceil(n / columns);
      return rows * (width * 4 / 3 + gap) - (rows ? gap : 0);
    }
    for (; width > 1; width--) {
      const middle = Math.max(hubHeight, stack(Math.max(counts[1], counts[3]), side));
      if (stack(counts[0], full) + middle + stack(counts[2], full) <= height) break;
    }
    // Each Japanese discard row holds at most six tiles, including a sideways declaration.
    for (const [key,space] of [['full',full],['side',side]]) {
      const columns = Math.min(6, Math.max(1, Math.floor((space + gap) / (width + gap))));
      arena.style.setProperty('--river-' + key, String(columns));
    }
    arena.style.setProperty('--river-size', width + 'px');
  }

  function renderMetaBar() {
    const rt = $('ruleTag');
    if (rt) rt.textContent = ruleSummaryTag();
    const dBox = $('doraTiles');
    if (dBox) {
      dBox.innerHTML = '';
      for (let i = 0; i < 5; i++) {
        const span = document.createElement('span');
        span.className = 'mj-tile-sm';
        if (i < state.deadWall.revealedDora) {
          span.innerHTML = tileSvg(state.deadWall.doraInd[i]);
        } else {
          span.innerHTML = T.renderTileSvg(0, { faceDown: true });
        }
        dBox.append(span);
      }
    }
    const wallRem = Math.max(0, state.wallEnd - state.wallStart);
    const cw = $('compassWind'); if (cw) cw.textContent = roundTitle();
    const cl = $('compassWall'); if (cl) cl.textContent = String(wallRem);
    const st = $('sticksMeta'); if (st) st.textContent = state.honba + 'H · ' + state.riichiSticks + 'R';

    const tb = $('turnBanner');
    if (tb) {
      if (state.phase === 'ended') tb.textContent = t('roundComplete');
      else if (state.turnPhase === 'claim') tb.textContent = t('waitingClaim');
      else if (isHumanSeat(state.currentTurn)) tb.textContent = t('yourTurn');
      else tb.textContent = t('seatTurn', { name: seatDisplayName(state.currentTurn) });
    }

    const cb = $('cryptoBadge');
    if (cb) {
      if (currentRoundProof) {
        cb.hidden = false;
        cb.textContent = currentRoundProof.ok
          ? t('cryptoVerified', { n: 136 })
          : t('cryptoFailed');
      } else {
        cb.hidden = true;
      }
    }
  }

  function hasLocalHumanClaimPending() {
    return Boolean(state && state.phase === 'playing' && state.turnPhase === 'claim' && state.pendingClaims &&
      isLocalControlSeat(viewingSeat) && state.pendingClaims.eligible && state.pendingClaims.eligible[viewingSeat] &&
      !localPendingClaims.has(viewingSeat));
  }

  function syncVisualCuesFromState() {
    if (!state) { clearVisualTimer(); activeDiscardPop = null; activeCallout = null; freshMeldRef = null; lastActionWasMeld = false; return; }
    const rKey = `${state.seed}:${state.roundIndex}:${state.dealerSeat}:${state.honba}:${state.puzzleId || ''}`;
    const logLen = Array.isArray(state.log) ? state.log.length : 0;
    if (rKey !== lastVisualRoundKey || logLen < lastVisualLogLen) {
      lastVisualRoundKey = rKey;
      lastVisualLogLen = logLen;
      activeDiscardPop = null;
      activeCallout = null;
      freshMeldRef = null;
      lastActionWasMeld = false;
      clearVisualTimer();
      return;
    }
    if (logLen === lastVisualLogLen) return;
    const newEvents = state.log.slice(lastVisualLogLen);
    lastVisualLogLen = logLen;
    const now = Date.now();
    const pace = getPaceConfig();
    let changed = false;

    for (const ev of newEvents) {
      if (!ev || !ev.type) continue;
      if (ev.type === 'discard') {
        // A rapid discard ends the previous meld preview, not the exposed meld.
        if (activeCallout?.meld) activeCallout = null;
        freshMeldRef = null;
        activeDiscardPop = { seat: ev.seat, uid: ev.uid, tileType: T.tileType(ev.uid), at: now };
        lastActionWasMeld = false;
        changed = true;
        if (ev.riichi) {
          activeCallout = { seat: ev.seat, kind: 'riichi', stampKey: 'riichi', meld: null, at: now, persistent: false };
        }
      } else if (ev.type === 'chi' || ev.type === 'pong' || ev.type === 'kong' || ev.type === 'ankan' || ev.type === 'kakan') {
        const pl = state.players[ev.seat];
        const mIdx = pl && pl.melds.length ? pl.melds.length - 1 : -1;
        const mObj = mIdx >= 0 ? pl.melds[mIdx] : null;
        const kindCss = (ev.type === 'ankan' || ev.type === 'kakan') ? 'kong' : ev.type;
        const stampKey = ev.type === 'ankan' ? 'actAnkan' : (ev.type === 'kakan' ? 'actKakan' : ev.type);
        activeCallout = { seat: ev.seat, kind: kindCss, stampKey, meld: mObj, at: now, persistent: false };
        if (mIdx >= 0) freshMeldRef = { seat: ev.seat, index: mIdx, at: now };
        activeDiscardPop = null;
        lastActionWasMeld = true;
        changed = true;
      } else if (ev.type === 'win' && Array.isArray(ev.winners) && ev.winners.length) {
        activeCallout = { seat: ev.winners[0].seat, kind: 'hu', stampKey: ev.isTsumo ? 'tsumo' : 'ron', meld: null, at: now, persistent: true };
        changed = true;
      }
    }

    if (changed) {
      clearVisualTimer();
      const waitMs = Math.max(pace.pop, pace.callout);
      visualTimer = setTimeout(() => {
        const tNow = Date.now();
        let needRender = false;
        if (activeDiscardPop && !hasLocalHumanClaimPending() && (tNow - activeDiscardPop.at >= pace.pop - 40)) {
          activeDiscardPop = null;
          needRender = true;
        }
        if (activeCallout && !activeCallout.persistent && (tNow - activeCallout.at >= pace.callout - 40)) {
          activeCallout = null;
          freshMeldRef = null;
          needRender = true;
        }
        if (needRender) renderVisualOverlays();
      }, waitMs);
    }
  }

  function renderVisualOverlays() {
    const popEl = $('discardPop');
    if (popEl) {
      const holdClaim = hasLocalHumanClaimPending() && state.pendingClaims && !state.pendingClaims.isChankan && !state.pendingClaims.isAnkanRob;
      const pop = holdClaim
        ? { seat: state.pendingClaims.discarderSeat, uid: state.pendingClaims.discardUid, tileType: T.tileType(state.pendingClaims.discardUid) }
        : activeDiscardPop;
      if (pop && state && state.phase === 'playing') {
        const rel = (pop.seat - viewingSeat + 4) % 4;
        const isAka = T.isAkaDora(pop.uid, state.rules.akaDora);
        popEl.className = 'discard-pop pos-' + rel;
        popEl.innerHTML =
          '<div class="discard-pop-tile">' + tileSvg(pop.uid) + '</div>' +
          '<div class="discard-pop-label">' + seatDisplayName(pop.seat) + ' · ' + shortTileLabel(pop.tileType, isAka) + '</div>';
        popEl.hidden = false;
      } else {
        popEl.hidden = true;
      }
    }
    for (let rel = 0; rel < 4; rel++) {
      const el = $('seat' + rel + 'Callout');
      if (!el) continue;
      const seat = state ? (viewingSeat + rel) % 4 : -1;
      if (activeCallout && activeCallout.seat === seat) {
        const stampText = t(activeCallout.stampKey);
        el.className = 'seat-callout pos-' + rel;
        el.innerHTML = '<span class="callout-stamp kind-' + activeCallout.kind + '">' + stampText + '</span>';
        if (activeCallout.meld) {
          const mWrap = document.createElement('div');
          mWrap.className = 'callout-meld';
          appendMeldTiles(mWrap, activeCallout.meld, true, '');
          el.append(mWrap);
        }
        el.hidden = false;
      } else {
        el.hidden = true;
      }
    }
  }

  function appendMeldTiles(container, m, hideEnds, sizeClass) {
    const concealed = m.kind === 'ankan';
    const calledUid = m.calledUid !== undefined ? m.calledUid
      : (!concealed && m.uids.length ? m.uids[m.uids.length - 1] : null);
    // Remote snapshots omit physical IDs. Match the public declaration by seat and order.
    let declaredType;
    if (concealed && !m.uids.length) {
      const order = state.players[m.fromSeat].melds.filter(x => x.kind === 'ankan').indexOf(m);
      declaredType = state.log.filter(ev => ev.type === 'ankan' && ev.seat === m.fromSeat)[order]?.tileType;
    }
    const count = concealed ? 4 : m.uids.length;
    for (let idx = 0; idx < count; idx++) {
      const uid = m.uids[idx];
      const wrap = document.createElement('span');
      wrap.className = 'meld-tile' + sizeClass + (calledUid !== null && uid === calledUid ? ' called-tile' : '');
      if (concealed && hideEnds && (idx === 0 || idx === 3)) {
        wrap.innerHTML = T.renderTileSvg(0, { faceDown: true });
      } else if (Number.isInteger(uid) && uid >= 0) {
        wrap.innerHTML = tileSvg(uid);
      } else if (Number.isInteger(declaredType) && declaredType >= 0 && declaredType < 34) {
        wrap.innerHTML = T.renderTileSvg(declaredType, { isType: true, showIndex: prefs.showIndex });
      } else {
        wrap.innerHTML = T.renderTileSvg(0, { faceDown: true });
      }
      container.append(wrap);
    }
  }

  function renderMeldList(el, melds, viewerSeat, ownerSeat) {
    if (!el) return;
    el.innerHTML = '';
    melds.forEach((m, mIdx) => {
      const grp = document.createElement('span');
      const isFresh = Boolean(freshMeldRef && freshMeldRef.seat === ownerSeat && freshMeldRef.index === mIdx);
      grp.className = 'meld-group' + (isFresh ? ' meld-fresh' : '');
      appendMeldTiles(grp, m, viewerSeat !== ownerSeat, ' mj-tile-sm');
      el.append(grp);
    });
  }

  function renderSeats() {
    const selType = selectedTileUid != null ? T.tileType(selectedTileUid) : -1;
    // Map display seats relative to viewingSeat
    for (let rel = 0; rel < 4; rel++) {
      const seat = (viewingSeat + rel) % 4;
      const pl = state.players[seat];
      const wind = (seat - state.dealerSeat + 4) % 4;
      const windEl = $('seat' + rel + 'Wind'); if (windEl) windEl.textContent = windLabel(wind);
      const nameEl = $('seat' + rel + 'Name'); if (nameEl) nameEl.textContent = seatDisplayName(seat);
      const roleEl = $('seat' + rel + 'Role'); if (roleEl) roleEl.textContent = isHumanSeat(seat) ? t('human') : t('ai') + ' Lv.' + (playMode === 'solo' ? prefs.aiLevel : seatLevels[seat]);
      const dEl = $('seat' + rel + 'Dealer'); if (dEl) { dEl.hidden = seat !== state.dealerSeat; dEl.textContent = t('dealerMark'); }
      const rEl = $('seat' + rel + 'Riichi'); if (rEl) rEl.hidden = !pl.riichi;
      const marker = $('seat' + rel + 'Break');
      marker.hidden = state.phase === 'opening' || state.opening?.side !== seat;
      marker.textContent = marker.hidden ? '' : t('guideBreak');
      const scEl = $('seat' + rel + 'Score'); if (scEl) scEl.textContent = String(state.scores[seat]);

      const chipOwner = $('seat' + rel);
      if (chipOwner) chipOwner.classList.toggle('active-turn', state.phase === 'playing' && state.currentTurn === seat && state.turnPhase === 'discard');

      if (rel > 0) {
        renderMeldList($('seat' + rel + 'Melds'), pl.melds, viewingSeat, seat);
        const backs = $('seat' + rel + 'Backs');
        if (backs) {
          backs.innerHTML = '';
          const showCnt = Math.min(pl.hand.length, 14);
          for (let i = 0; i < showCnt; i++) {
            const s = document.createElement('span');
            s.innerHTML = T.renderMiniBackSvg();
            backs.append(s.firstChild);
          }
        }
        const bc = $('seat' + rel + 'BackCount');
        if (bc) {
          bc.innerHTML = T.renderMiniBackSvg() + '<span>×' + pl.hand.length + '</span>';
        }
      } else {
        renderMeldList($('selfMelds'), pl.melds, viewingSeat, seat);
        const fb = $('furitenBadge');
        if (fb) fb.hidden = !C.isPlayerFuriten(pl);
      }
    }
    // Highlight matching tiles inside open melds
    if (selType >= 0) {
      document.querySelectorAll('.meld-group .mj-tile-sm').forEach(el => {
        const lbl = el.querySelector('svg')?.getAttribute('aria-label') || '';
        const matchLbl = T.tileLabel(selType, false, false);
        const akaLbl = T.tileLabel(selType, false, true);
        el.classList.toggle('highlight', lbl === matchLbl || lbl === akaLbl);
      });
    }
  }

  function renderRivers() {
    const selType = selectedTileUid != null ? T.tileType(selectedTileUid) : -1;
    for (let rel = 0; rel < 4; rel++) {
      const seat = (viewingSeat + rel) % 4;
      const river = $('river' + rel);
      if (!river) continue;
      river.innerHTML = '';
      const disc = state.players[seat].discards;
      disc.forEach((d, idx) => {
        const div = document.createElement('span');
        div.className = 'river-tile';
        if (d.claimed) div.classList.add('claimed');
        if (d.isRiichiDeclare) div.classList.add('riichi-turn');
        if (state.lastDiscard && state.lastDiscard.seat === seat && state.lastDiscard.uid === d.uid && idx === disc.length - 1) {
          div.classList.add('last-discard');
        }
        if (selType >= 0 && T.tileType(d.uid) === selType) div.classList.add('highlight');
        div.innerHTML = tileSvg(d.uid);
        river.append(div);
      });
    }
  }

  function renderSelfZone() {
    const handEl = $('playerHand');
    if (!handEl) return;
    handEl.innerHTML = '';
    const pl = state.players[viewingSeat];
    const myTurn = state.phase === 'playing' && state.turnPhase === 'discard' && state.currentTurn === viewingSeat && isLocalControlSeat(viewingSeat);
    const selfActions = myTurn ? C.getSelfActions(state, viewingSeat) : [];
    const rAct = selfActions.find(a => a.type === 'riichi');
    if (riichiArmed && !rAct) riichiArmed = false;
    const legalRiichiTypes = (riichiArmed && rAct) ? new Set(rAct.options.map(o => o.tileType)) : null;
    const canEval = evalEnabled && isEvalAllowedForSeat(viewingSeat) && myTurn;
    const evalMap = new Map();
    if (canEval) {
      const ev = AI.evaluateDiscards(AI.makePublicView(state, viewingSeat), 6);
      for (const c of ev.candidates) evalMap.set(c.tileType, c);
    }

    const sorted = pl.hand.slice();
    let drawnUid = (state.currentTurn === viewingSeat && state.lastDrawnUid != null && sorted.includes(state.lastDrawnUid)) ? state.lastDrawnUid : null;
    let displayOrder = sorted.filter(u => u !== drawnUid);
    displayOrder = T.sortTiles(displayOrder);
    if (drawnUid != null) displayOrder.push(drawnUid);

    const isMobile = window.innerWidth <= 959;
    const rows = isMobile && displayOrder.length > 7
      ? [displayOrder.slice(0, 7), displayOrder.slice(7)]
      : [displayOrder];

    rows.forEach((rowTiles, rIdx) => {
      const rowDiv = document.createElement('div');
      rowDiv.className = 'hand-row';
      rowTiles.forEach((uid, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'tile-btn';
        btn.dataset.uid = String(uid);
        const tt = T.tileType(uid);
        const isAka = T.isAkaDora(uid, state.rules.akaDora);
        btn.setAttribute('aria-label', T.tileLabel(tt, false, isAka));

        if (uid === drawnUid && idx === rowTiles.length - 1 && rIdx === rows.length - 1) {
          btn.classList.add('drawn-gap');
        }
        if (uid === selectedTileUid) btn.classList.add('selected');
        if (uid === hintedTileUid) btn.classList.add('hinted');
        const riichiLocked = pl.riichi && drawnUid != null && uid !== drawnUid;
        const riichiDisallowed = legalRiichiTypes != null && !legalRiichiTypes.has(tt);
        if (riichiLocked || riichiDisallowed) btn.classList.add('locked');
        if (riichiDisallowed) btn.disabled = true;

        btn.innerHTML = tileSvg(uid);

        if (canEval) {
          const info = evalMap.get(tt);
          if (info) {
            const dot = document.createElement('span');
            dot.className = 'risk-dot ' + info.riskLevel;
            btn.append(dot);
          }
        }

        btn.addEventListener('click', () => onTileClick(uid));
        rowDiv.append(btn);
      });
      handEl.append(rowDiv);
    });

    // Preview strip
    const prev = $('tilePreviewStrip');
    if (prev) {
      if (riichiArmed) prev.textContent = t('riichiArmed');
      else if (selectedTileUid != null) {
        const tt = T.tileType(selectedTileUid);
        const isAka = T.isAkaDora(selectedTileUid, state.rules.akaDora);
        prev.textContent = shortTileLabel(tt, isAka) + ' — ' + t('tapAgainToDiscard');
      } else {
        prev.textContent = '';
      }
    }

    // Action buttons
    const tBtn = $('tsumoBtn'); if (tBtn) tBtn.hidden = !selfActions.some(a => a.type === 'tsumo');
    const rBtn = $('riichiBtn');
    if (rBtn) {
      rBtn.hidden = !rAct && !riichiArmed;
      rBtn.setAttribute('aria-pressed', String(riichiArmed));
      rBtn.textContent = riichiArmed ? t('riichiCancel') : t('riichi');
    }
    const kActs = selfActions.filter(a => a.type === 'ankan' || a.type === 'kakan');
    const kBtn = $('kongSelfBtn'); if (kBtn) kBtn.hidden = kActs.length === 0;
    const qBtn = $('kyuushuBtn'); if (qBtn) qBtn.hidden = !selfActions.some(a => a.type === 'kyuushu');
  }

  function renderClaimBar() {
    const bar = $('claimBar');
    const chiBox = $('chiPicker');
    if (!bar || !chiBox) return;
    chiBox.hidden = true;
    chiBox.innerHTML = '';

    if (state.phase !== 'playing' || state.turnPhase !== 'claim' || !state.pendingClaims) {
      bar.hidden = true; bar.innerHTML = ''; return;
    }
    const pc = state.pendingClaims;
    const myClaims = (isLocalControlSeat(viewingSeat) && pc.eligible[viewingSeat]) ? pc.eligible[viewingSeat] : null;
    if (!myClaims || myClaims.length === 0) {
      bar.hidden = true; bar.innerHTML = ''; return;
    }

    bar.hidden = false;
    bar.innerHTML = '';
    const tileShow = document.createElement('span');
    tileShow.className = 'mj-tile-sm';
    tileShow.innerHTML = tileSvg(pc.discardUid);
    bar.append(tileShow);

    const hasRon = myClaims.find(c => c.type === 'ron');
    const hasKong = myClaims.find(c => c.type === 'kong');
    const hasPong = myClaims.find(c => c.type === 'pong');
    const chis = myClaims.filter(c => c.type === 'chi');

    if (hasRon) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'claim-btn ron'; b.textContent = t('ron');
      b.onclick = () => submitHumanClaim({ type: 'ron' });
      bar.append(b);
    }
    if (hasKong) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'claim-btn kong'; b.textContent = t('kong');
      b.onclick = () => submitHumanClaim({ type: 'kong' });
      bar.append(b);
    }
    if (hasPong) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'claim-btn pong'; b.textContent = t('pong');
      b.onclick = () => submitHumanClaim({ type: 'pong' });
      bar.append(b);
    }
    if (chis.length > 0) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'claim-btn chi'; b.textContent = t('chi');
      b.onclick = () => {
        if (chis.length === 1) submitHumanClaim({ type: 'chi', combo: chis[0].combo });
        else {
          chiBox.hidden = false; chiBox.innerHTML = '';
          for (const ch of chis) {
            const opt = document.createElement('button');
            opt.type = 'button'; opt.className = 'chi-opt-btn';
            for (const ct of ch.combo) {
              const s = document.createElement('span');
              s.className = 'mj-tile-sm';
              s.innerHTML = T.renderTileSvg(ct, { isType: true, showIndex: prefs.showIndex });
              opt.append(s);
            }
            opt.onclick = () => submitHumanClaim({ type: 'chi', combo: ch.combo });
            chiBox.append(opt);
          }
        }
      };
      bar.append(b);
    }
    const pBtn = document.createElement('button');
    pBtn.type = 'button'; pBtn.className = 'claim-btn'; pBtn.textContent = t('pass');
    pBtn.onclick = () => submitHumanClaim({ type: 'pass' });
    bar.append(pBtn);
  }

  function renderScoreboard() {
    const grid = $('scoreboardGrid');
    if (!grid) return;
    grid.innerHTML = '';
    for (let s = 0; s < 4; s++) {
      const cell = document.createElement('div');
      cell.className = 'sb-cell';
      const val = state.scores[s];
      const cls = val > state.rules.startPts ? 'pos' : (val < state.rules.startPts ? 'neg' : '');
      cell.innerHTML = '<span class="sb-name">' + seatDisplayName(s) + '</span>' +
        '<span class="sb-val ' + cls + '" dir="ltr">' + val + '</span>';
      grid.append(cell);
    }
    const note = $('scoreScopeNote');
    if (note) note.textContent = playMode === 'solo' ? t('scoreSolo') : t('scoreMulti');
  }

  function renderTracker() {
    const mat = $('tileMatrix');
    if (!mat) return;
    const pub = AI.makePublicView(state, viewingSeat);
    const vis = AI.getVisibleCounts(pub);
    const myHandC = C.countsFromUids(pub.myHand);
    const doraTypes = new Set(pub.revealedDora.map(u => T.doraFromIndicator(T.tileType(u))));
    mat.innerHTML = '';

    const groups = [
      { start: 0, len: 9, cls: 'tm-row' },
      { start: 9, len: 9, cls: 'tm-row' },
      { start: 18, len: 9, cls: 'tm-row' },
      { start: 27, len: 7, cls: 'tm-row honors' }
    ];
    let unseenTotal = 0;
    for (const g of groups) {
      const row = document.createElement('div');
      row.className = g.cls;
      for (let i = 0; i < g.len; i++) {
        const tt = g.start + i;
        const rem = Math.max(0, 4 - vis[tt]);
        unseenTotal += rem;
        const cell = document.createElement('div');
        cell.className = 'tm-cell ' + (rem === 0 ? 'rem-zero' : rem === 1 ? 'rem-low' : 'rem-full');
        if (myHandC[tt] > 0) cell.classList.add('in-hand');
        if (doraTypes.has(tt)) cell.classList.add('is-dora');
        cell.innerHTML = '<span class="tm-lbl">' + shortTileLabel(tt, false) + '</span>' +
          '<span class="tm-cnt">' + rem + '</span>';
        row.append(cell);
      }
      mat.append(row);
    }

    const sumEl = $('trackerSummary');
    if (sumEl) sumEl.textContent = unseenTotal + ' / 136';

    const waitsEl = $('waitsSummary');
    if (waitsEl && state.phase === 'opening') {
      waitsEl.textContent = waitingForStart ? t('waitHost') : t('rollDice') + ' · ' + seatDisplayName(rollerSeat());
    } else if (waitsEl) {
      const pl = state.players[viewingSeat];
      if (pl.hand.length % 3 === 1) {
        const waits = C.getWaitsForCounts(myHandC, pl.melds.length);
        if (waits.length > 0) {
          waitsEl.textContent = t('waitsLabel') + ': ' + waits.map(w => shortTileLabel(w, false) + '(' + Math.max(0, 4 - vis[w]) + ')').join(' ');
        } else {
          waitsEl.textContent = t('noWaits');
        }
      } else {
        waitsEl.textContent = t('waitsLabel') + ': ' + AI.calculateShanten(myHandC, pl.melds.length);
      }
    }
  }

  function renderLog() {
    const ol = $('moveLog');
    if (!ol) return;
    ol.innerHTML = '';
    const recent = state.log.slice(-80);
    for (const ev of recent) {
      const li = document.createElement('li');
      if (ev.type === 'deal') li.textContent = roundTitle() + ' · H' + ev.honba + ' R' + ev.riichiSticks;
      else if (ev.type === 'discard') {
        li.innerHTML = '<span class="log-seat">' + seatDisplayName(ev.seat) + '</span>' +
          shortTileLabel(T.tileType(ev.uid), T.isAkaDora(ev.uid, state.rules.akaDora)) +
          (ev.riichi ? ' ★Riichi' : '');
      } else if (ev.type === 'chi' || ev.type === 'pong' || ev.type === 'kong' || ev.type === 'ankan' || ev.type === 'kakan') {
        li.innerHTML = '<span class="log-seat">' + seatDisplayName(ev.seat) + '</span>' + ev.type.toUpperCase() +
          (ev.uid != null ? ' ' + shortTileLabel(T.tileType(ev.uid), false) : '');
      } else if (ev.type === 'riichiOK') {
        li.textContent = seatDisplayName(ev.seat) + ' → ' + (ev.doubleRiichi ? t('y_doubleRiichi') : t('y_riichi'));
      } else if (ev.type === 'doraFlip') {
        li.textContent = t('doraLabel') + ' #' + ev.count;
      } else if (ev.type === 'win') {
        const res = state.result;
        const uid = res?.winTileUid;
        const from = res?.discarderSeat;
        const tile = Number.isInteger(uid) ? shortTileLabel(T.tileType(uid), T.isAkaDora(uid, state.rules.akaDora)) + ' · ' : '';
        const source = !ev.isTsumo && Number.isInteger(from) ? seatDisplayName(from) + ' → ' : '';
        li.textContent = source + tile + (ev.isTsumo ? t('tsumo') : t('ron')) + ' · ' +
          ev.winners.map(w => seatDisplayName(w.seat) + ' +' + w.gain).join(', ');
      } else if (ev.type === 'draw') {
        li.textContent = t('drawGame');
      } else if (ev.type === 'abort') {
        li.textContent = t('abortGame', { reason: t('abort_' + ev.reason) });
      }
      ol.append(li);
    }
    ol.scrollTop = ol.scrollHeight;
  }

  function renderEvalPanel() {
    const tag = $('evalStatusTag');
    const body = $('evalBody');
    if (!tag || !body) return;
    const allowed = isEvalAllowedForSeat(viewingSeat);
    if (!allowed) {
      tag.textContent = t('evalLocked'); tag.className = 'status-pill';
      tag.setAttribute('aria-pressed', 'false'); tag.disabled = true;
      body.innerHTML = '<p class="eval-empty">' + t('assistOff') + '</p>';
      return;
    }
    if (!evalEnabled) {
      tag.textContent = t('evalBtn') + ' · ' + t('evalOff'); tag.className = 'status-pill';
      tag.setAttribute('aria-pressed', 'false'); tag.disabled = false;
      body.innerHTML = '<p class="eval-empty">' + t('evalPrompt') + '</p>';
      return;
    }
    tag.textContent = t('evalOn'); tag.className = 'status-pill on';
    tag.setAttribute('aria-pressed', 'true'); tag.disabled = false;
    const pub = AI.makePublicView(state, viewingSeat);
    if (pub.myHand.length % 3 !== 2) {
      const sh = AI.calculateShanten(C.countsFromUids(pub.myHand), pub.players[viewingSeat].melds.length);
      body.innerHTML = '<div class="eval-summary"><span>' + formatShanten(sh) + '</span></div>';
      return;
    }
    const ev = AI.evaluateDiscards(pub, 6);
    const postureLbl = ev.posture === 'fold' ? t('adviceFold') : (ev.posture === 'push' ? t('advicePush') : t('adviceBal'));
    let html = '<div class="eval-summary"><span>' + formatShanten(ev.shanten) + '</span><span>' + postureLbl + '</span></div>';
    html += '<table class="eval-table"><thead><tr><th>' + t('colTile') + '</th><th>' + t('colShanten') + '</th><th>' + t('colUkeire') + '</th><th>' + t('colRisk') + '</th><th>' + t('colAdvice') + '</th></tr></thead><tbody>';
    ev.candidates.slice(0, 10).forEach((c, idx) => {
      const advKey = c.advice === 'riichi' ? 'adviceRiichi' : c.advice === 'fold' ? 'adviceFold' : c.advice === 'push' ? 'advicePush' : 'adviceBal';
      const rKey = c.riskLevel === 'safe' ? 'riskSafe' : c.riskLevel === 'low' ? 'riskLow' : c.riskLevel === 'mid' ? 'riskMid' : 'riskHigh';
      html += '<tr class="' + (idx === 0 ? 'top-pick' : '') + '">' +
        '<td><button type="button" class="eval-pick-btn" data-pick-uid="' + c.sampleUid + '">' + shortTileLabel(c.tileType, T.isAkaDora(c.sampleUid, state.rules.akaDora)) + '</button></td>' +
        '<td>' + c.shanten + '</td>' +
        '<td>' + c.ukeireCount + '</td>' +
        '<td><span class="risk-pill ' + c.riskLevel + '">' + t(rKey) + '</span></td>' +
        '<td>' + t(advKey) + (c.wouldFuriten ? '!' : '') + '</td>' +
        '</tr>';
    });
    html += '</tbody></table>';
    body.innerHTML = html;
    body.querySelectorAll('.eval-pick-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        selectedTileUid = Number(btn.dataset.pickUid);
        renderAll();
      });
    });
  }

  function formatShanten(sh) {
    if (sh <= -1) return t('shantenWin');
    if (sh === 0) return t('shantenTenpai');
    return t('shantenN', { n: sh });
  }

  // Use the recorded physical tile, including UID 0. A sorted hand cannot tell us what was drawn.
  function renderWinningPlays(res) {
    const box = $('winningPlays');
    box.replaceChildren();
    const bySeat = new Map();
    const plays = new Map();
    for (const w of res.type === 'win' ? res.winners : []) {
      const uid = res.winTileUid;
      if (!Number.isInteger(uid) || uid < 0 || uid >= 136) continue;
      const self = res.isTsumo;
      const from = self ? null : res.discarderSeat;
      if (!self && !state.players[from]) continue;
      bySeat.set(w.seat, uid);
      // One physical discard may be claimed by several players.
      if (!plays.has(uid)) plays.set(uid, { from, winners: [] });
      plays.get(uid).winners.push(w);
    }
    box.hidden = plays.size === 0;
    for (const [uid, { from, winners }] of plays) {
      const self = from === null;
      const robbed = !self && (state.lastDiscard?.uid === uid && (state.lastDiscard.isChankan || state.lastDiscard.isAnkanRob) ||
        winners.some(w => w.score.yaku.some(y => y.key === 'chankan')));
      const row = document.createElement('div');
      row.className = 'winning-play' + (self ? ' self-draw' : '');
      row.dataset.uid = uid;
      const add = (parent, tag, cls, text) => {
        const el = document.createElement(tag);
        el.className = cls;
        if (text != null) el.textContent = text;
        parent.append(el);
        return el;
      };
      const arrow = () => add(row, 'span', 'win-arrow', document.documentElement.dir === 'rtl' ? '←' : '→').setAttribute('aria-hidden', 'true');
      let action = self ? t('tsumo') : t('ron');
      if (robbed) action = t('y_chankan');
      if (!self) {
        const source = add(row, 'div', 'win-source');
        add(source, 'span', 'win-role', robbed ? t('kong') : t('winDiscarder'));
        add(source, 'strong', 'win-seat', seatDisplayName(from));
        arrow();
      }
      const tile = add(row, 'div', 'win-face');
      add(tile, 'span', 'win-picture').innerHTML = tileSvg(uid);
      add(tile, 'b', 'win-name', shortTileLabel(T.tileType(uid), T.isAkaDora(uid, state.rules.akaDora)));
      if (!self) arrow();
      const target = add(row, 'div', 'win-target');
      add(target, 'span', 'win-role', action);
      for (const w of winners) add(target, 'strong', 'win-seat', seatDisplayName(w.seat));
      box.append(row);
    }
    return bySeat;
  }

  let lastShownResult = null;
  function renderRoundResult() {
    const ov = $('roundResult');
    if (!ov) return;
    if (state.phase !== 'ended' || !state.result) { resultDismissed = false; ov.hidden = true; return; }
    if (resultDismissed) { ov.hidden = true; return; }
    ov.hidden = false;
    const res = state.result;
    const wins = renderWinningPlays(res);
    if (lastShownResult !== res) {
      ov.querySelector('.result-card').scrollTop = 0;
      lastShownResult = res;
    }
    const hl = $('resultHeadline');
    const sub = $('resultSub');
    const doraRow = $('resultDoraRow');
    const bd = $('resultBreakdown');
    const scBox = $('resultScores');
    const sd = $('showdownHands');
    const cBox = $('resultCrypto');

    if (cBox) {
      if (currentRoundProof) {
        cBox.hidden = false;
        cBox.textContent = currentRoundProof.ok ? t('cryptoVerified', { n: 136 }) : t('cryptoFailed');
      } else {
        cBox.hidden = true;
      }
    }

    doraRow.hidden = true;
    doraRow.innerHTML = '';
    bd.innerHTML = '';

    if (res.type === 'win') {
      if (res.winners.length > 1) {
        hl.textContent = t('multiWinner', { count: res.winners.length });
      } else {
        const w = res.winners[0];
        hl.textContent = res.isTsumo
          ? t('winnerTsumo', { name: seatDisplayName(w.seat), pts: w.gain })
          : t('winnerRon', { name: seatDisplayName(w.seat), from: seatDisplayName(w.fromSeat), pts: w.gain });
      }
      sub.textContent = state.matchOver ? t('matchEnd') : roundTitle();

      // Dora + Ura indicators
      doraRow.hidden = false;
      const dPair = document.createElement('span');
      dPair.className = 'dora-pair';
      dPair.innerHTML = '<strong>' + t('doraLabel') + '</strong> ';
      res.doraIndicators.forEach(u => {
        const s = document.createElement('span'); s.className = 'mj-tile-sm'; s.innerHTML = tileSvg(u); dPair.append(s);
      });
      doraRow.append(dPair);
      if (res.showUra && res.uraIndicators.length) {
        const uPair = document.createElement('span');
        uPair.className = 'dora-pair';
        uPair.innerHTML = '<strong>' + t('uraLabel') + '</strong> ';
        res.uraIndicators.forEach(u => {
          const s = document.createElement('span'); s.className = 'mj-tile-sm'; s.innerHTML = tileSvg(u); uPair.append(s);
        });
        doraRow.append(uPair);
      }

      for (const w of res.winners) {
        const box = document.createElement('div');
        box.className = 'tai-box';
        const sc = w.score;
        const tierTxt = sc.tier ? t('tier_' + sc.tier) : '';
        const head = '<strong>' + seatDisplayName(w.seat) + '</strong> · ' +
          (sc.isYakuman ? tierTxt : t('hanFu', { han: sc.han, fu: sc.fu }) + (tierTxt ? ' · ' + tierTxt : '')) +
          ' · +' + w.gain;
        let tags = '<div class="tai-tags">';
        for (const y of sc.yaku) {
          tags += '<span class="tai-tag">' + t('y_' + y.key) + (y.han > 0 ? ' ' + y.han : '') + '</span>';
        }
        if (sc.dora > 0) tags += '<span class="tai-tag dora-tag">' + t('doraTag', { n: sc.dora }) + '</span>';
        if (sc.aka > 0) tags += '<span class="tai-tag dora-tag">' + t('akaTag', { n: sc.aka }) + '</span>';
        if (sc.ura > 0) tags += '<span class="tai-tag dora-tag">' + t('uraTag', { n: sc.ura }) + '</span>';
        tags += '</div>';
        box.innerHTML = head + tags;
        bd.append(box);
      }
    } else if (res.type === 'draw') {
      hl.textContent = res.reason === 'nagashiMangan' ? t('drawNagashi') : t('drawGame');
      const tNames = res.tenpaiSeats.length ? res.tenpaiSeats.map(s => seatDisplayName(s)).join(', ') : t('none');
      sub.textContent = t('tenpaiList', { names: tNames });
    } else {
      hl.textContent = t('abortGame', { reason: t('abort_' + res.reason) });
      sub.textContent = roundTitle();
    }

    scBox.innerHTML = '';
    for (let s = 0; s < 4; s++) {
      const cell = document.createElement('div');
      cell.className = 'res-sc-cell';
      const d = res.deltas[s];
      cell.innerHTML = '<span>' + seatDisplayName(s) + '</span>' +
        '<span class="res-sc-delta ' + (d > 0 ? 'pos' : d < 0 ? 'neg' : '') + '">' + (d > 0 ? '+' : '') + d + '</span>' +
        '<small>' + state.scores[s] + '</small>';
      scBox.append(cell);
    }

    sd.innerHTML = '';
    for (let s = 0; s < 4; s++) {
      const pl = state.players[s];
      const row = document.createElement('div');
      row.className = 'sd-row';
      const hd = document.createElement('div');
      hd.className = 'sd-head';
      hd.textContent = seatDisplayName(s) + (pl.riichi ? ' · ' + t('y_riichi') : '');
      const tiles = document.createElement('div');
      tiles.className = 'sd-tiles';
      const uid = wins.get(s);
      const hand = T.sortTiles(pl.hand).filter(u => u !== uid);
      if (uid != null) hand.push(uid);
      for (const u of hand) {
        const sp = document.createElement('span');
        sp.className = 'mj-tile-sm' + (u === uid ? ' winning-tile' : '');
        sp.innerHTML = tileSvg(u);
        tiles.append(sp);
      }
      row.append(hd, tiles);
      sd.append(row);
    }
  }

  function renderToolbarState() {
    const canUndo = state.undoStack.length > 0 && playMode !== 'p2p';
    const canRedo = state.redoStack.length > 0 && playMode !== 'p2p';
    ['undoBtn', 'mUndoBtn'].forEach(id => { const el = $(id); if (el) el.disabled = !canUndo; });
    ['redoBtn', 'mRedoBtn'].forEach(id => { const el = $(id); if (el) el.disabled = !canRedo; });
    const evBtn = $('evalToggleBtn'); if (evBtn) evBtn.setAttribute('aria-pressed', String(evalEnabled));
    const mEv = $('mEvalBtn'); if (mEv) mEv.setAttribute('aria-pressed', String(evalEnabled));
  }

  function renderPuzzleBanner() {
    const pb = $('puzzleBanner');
    if (!pb) return;
    if (!state.puzzleId) { pb.hidden = true; return; }
    const pz = C.PUZZLES.find(p => p.id === state.puzzleId);
    if (!pz) { pb.hidden = true; return; }
    pb.hidden = false;
    $('puzzleTitle').textContent = t(pz.titleKey) + ' — ' + t(pz.descKey);
  }

  // ---- Gameplay Interactions ----
  function onTileClick(uid) {
    if (state.phase !== 'playing' || state.turnPhase !== 'discard' || !isLocalControlSeat(viewingSeat) || state.currentTurn !== viewingSeat) return;
    const pl = state.players[viewingSeat];
    if (pl.riichi && state.lastDrawnUid != null && uid !== state.lastDrawnUid) {
      showToast(errorText('riichi_locked'));
      return;
    }
    if (riichiArmed) {
      const rAct = C.getSelfActions(state, viewingSeat).find(a => a.type === 'riichi');
      const tt = T.tileType(uid);
      if (!rAct || !rAct.options.some(o => o.tileType === tt)) {
        showToast(errorText('riichi_not_tenpai'));
        return;
      }
    }
    if (selectedTileUid === uid) {
      executeHumanDiscard(uid);
      return;
    }
    selectedTileUid = uid;
    renderAll();
  }

  function executeHumanDiscard(uid) {
    if (state.puzzleId) {
      const pz = C.PUZZLES.find(p => p.id === state.puzzleId);
      if (pz) {
        const code = T.tileCode(T.tileType(uid), false);
        const solved = pz.bestDiscards.includes(code);
        showToast(solved ? t('puzzleSolved') : t('puzzleTryAgain'));
      }
      selectedTileUid = null; hintedTileUid = null; riichiArmed = false;
      renderAll();
      return;
    }
    const wantRiichi = riichiArmed;
    const reqId = nextReqId();
    const epoch = state.seatEpochs ? (state.seatEpochs[viewingSeat] || 0) : 0;
    const res = C.applyAction(state, { type: 'discard', seat: viewingSeat, uid, riichi: wantRiichi, reqId, controllerEpoch: epoch });
    if (!res.ok) {
      showToast(errorText(res.error));
      return;
    }
    selectedTileUid = null; hintedTileUid = null; riichiArmed = false;
    syncScoresSnapshot();
    if (playMode === 'p2p' && activeTransport && !activeTransport.isHost) {
      activeTransport.sendTo(activeTransport.hostPeerId, { type: 'action_discard', seat: viewingSeat, uid, riichi: wantRiichi, reqId, controllerEpoch: epoch });
    }
    afterStateStep();
  }

  function executeSelfAction(actionType, tileType) {
    if (!state || state.phase !== 'playing' || state.turnPhase !== 'discard' || state.currentTurn !== viewingSeat) return;
    if (!isLocalControlSeat(viewingSeat)) return;
    const reqId = nextReqId();
    const epoch = state.seatEpochs ? (state.seatEpochs[viewingSeat] || 0) : 0;
    if (playMode === 'p2p' && activeTransport && !activeTransport.isHost) {
      activeTransport.sendTo(activeTransport.hostPeerId, {
        type: 'action_self',
        actionType,
        seat: viewingSeat,
        tileType,
        reqId,
        controllerEpoch: epoch
      });
      return;
    }
    const res = C.applyAction(state, { type: actionType, seat: viewingSeat, tileType, reqId, controllerEpoch: epoch });
    if (!res.ok) {
      showToast(errorText(res.error));
      return;
    }
    selectedTileUid = null; hintedTileUid = null; riichiArmed = false;
    const chiBox = $('chiPicker'); if (chiBox) { chiBox.hidden = true; chiBox.innerHTML = ''; }
    syncScoresSnapshot();
    afterStateStep();
  }

  function tryResolveP2PClaims() {
    if (playMode !== 'p2p' || !activeTransport || !activeTransport.isHost) return;
    if (!state || state.phase !== 'playing' || state.turnPhase !== 'claim' || !state.pendingClaims) return;
    const pc = state.pendingClaims;
    const eligibleSeats = Object.keys(pc.eligible).map(Number);
    const waitingHuman = eligibleSeats.find(s => isHumanSeat(s) && !p2pPendingClaims.has(s));
    if (waitingHuman !== undefined) return;
    const decls = [];
    for (const s of eligibleSeats) {
      if (isHumanSeat(s)) {
        decls.push({ seat: s, action: p2pPendingClaims.get(s) || { type: 'pass' } });
      } else {
        const lv = seatLevels[s] || prefs.aiLevel;
        decls.push({ seat: s, action: AI.chooseClaim(AI.makePublicView(state, s), pc.eligible[s], lv) });
      }
    }
    p2pPendingClaims.clear();
    const res = C.applyAction(state, { type: 'claim', declarations: decls, reqId: nextReqId() });
    if (!res.ok || res.duplicate) return;
    syncScoresSnapshot();
    afterStateStep();
  }

  function submitHumanClaim(action) {
    if (!state.pendingClaims) return;
    const pc = state.pendingClaims;

    // P2P Guest: send claim decision to room host
    if (playMode === 'p2p' && activeTransport && !activeTransport.isHost) {
      const epoch = state.seatEpochs ? (state.seatEpochs[p2pSeat] || 0) : 0;
      activeTransport.sendTo(activeTransport.hostPeerId, {
        type: 'action_claim',
        seat: p2pSeat,
        action,
        reqId: nextReqId(),
        controllerEpoch: epoch
      });
      const bar = $('claimBar'); if (bar) bar.hidden = true;
      const chiBox = $('chiPicker'); if (chiBox) { chiBox.hidden = true; chiBox.innerHTML = ''; }
      showToast(t('waitingClaim'));
      return;
    }

    // P2P Host: record seat 0 claim and resolve once all eligible human peers respond
    if (playMode === 'p2p' && activeTransport && activeTransport.isHost) {
      p2pPendingClaims.set(viewingSeat, action);
      const bar = $('claimBar'); if (bar) bar.hidden = true;
      const chiBox = $('chiPicker'); if (chiBox) { chiBox.hidden = true; chiBox.innerHTML = ''; }
      tryResolveP2PClaims();
      return;
    }

    // Pass & Play: collect every eligible human seat sequentially behind anti-peek curtain
    if (playMode === 'local') {
      localPendingClaims.set(viewingSeat, action);
      const nextHuman = Object.keys(pc.eligible).map(Number).find(s => isHumanSeat(s) && !localPendingClaims.has(s));
      if (nextHuman !== undefined) {
        maybeShowCurtain(nextHuman);
        renderAll();
        return;
      }
      const decls = [];
      for (const sStr of Object.keys(pc.eligible)) {
        const s = Number(sStr);
        if (isHumanSeat(s)) {
          decls.push({ seat: s, action: localPendingClaims.get(s) || { type: 'pass' } });
        } else {
          const lv = seatLevels[s] || prefs.aiLevel;
          decls.push({ seat: s, action: AI.chooseClaim(AI.makePublicView(state, s), pc.eligible[s], lv) });
        }
      }
      localPendingClaims.clear();
      const res = C.applyAction(state, { type: 'claim', declarations: decls, reqId: nextReqId() });
      if (!res.ok || res.duplicate) return;
      syncScoresSnapshot();
      afterStateStep();
      return;
    }

    // Solo mode
    const decls = [{ seat: viewingSeat, action }];
    for (const sStr of Object.keys(pc.eligible)) {
      const s = Number(sStr);
      if (s === viewingSeat) continue;
      const aiAct = AI.chooseClaim(AI.makePublicView(state, s), pc.eligible[s], prefs.aiLevel);
      decls.push({ seat: s, action: aiAct });
    }
    const res = C.applyAction(state, { type: 'claim', declarations: decls, reqId: nextReqId() });
    if (!res.ok || res.duplicate) return;
    syncScoresSnapshot();
    afterStateStep();
  }

  function syncScoresSnapshot() {
    const target = playMode === 'solo' ? prefs.scoresSolo : prefs.scoresMulti;
    for (let s = 0; s < 4; s++) target[s] = state.scores[s];
    writeStorageSafe();
  }

  function afterStateStep() {
    if (state.turnPhase !== 'claim') {
      localPendingClaims.clear();
      p2pPendingClaims.clear();
    }
    syncVisualCuesFromState();
    if (state.phase === 'ended') {
      cancelPendingTimers();
      syncAllP2PPeers();
      renderAll();
      return;
    }
    if (playMode === 'local' && state.turnPhase === 'discard' && isHumanSeat(state.currentTurn)) {
      maybeShowCurtain(state.currentTurn);
    } else if (playMode === 'local' && state.turnPhase === 'claim' && state.pendingClaims) {
      const humanEligible = Object.keys(state.pendingClaims.eligible).map(Number).find(s => isHumanSeat(s) && !localPendingClaims.has(s));
      if (humanEligible !== undefined) {
        if (seatTypes.filter(x => x === 'human').length >= 2) maybeShowCurtain(humanEligible);
        else viewingSeat = humanEligible;
      }
    }
    syncAllP2PPeers();
    renderAll();
    scheduleAITurn();
  }

  function scheduleAITurn() {
    if (state?.phase === 'opening' || (waitingForStart && activeTransport)) return;
    cancelPendingTimers();
    if (!state || state.phase !== 'playing' || state.puzzleId) return;
    if (playMode === 'p2p' && activeTransport && !activeTransport.isHost) return;
    const myEpoch = controllerEpoch;
    const expectedSeq = state.seq || 0;
    const expectedPhase = state.turnPhase;
    const pace = getPaceConfig();
    if (state.turnPhase === 'claim' && state.pendingClaims) {
      const pc = state.pendingClaims;
      const anyHuman = Object.keys(pc.eligible).map(Number).some(s => isHumanSeat(s));
      if (anyHuman) return;
      aiTimer = setTimeout(() => {
        if (myEpoch !== controllerEpoch || !state || state.phase !== 'playing' || state.puzzleId) return;
        if (state.turnPhase !== expectedPhase || (state.seq || 0) !== expectedSeq || state.pendingClaims !== pc) return;
        const decls = [];
        for (const sStr of Object.keys(pc.eligible)) {
          const s = Number(sStr);
          if (isHumanSeat(s)) return;
          const lv = playMode === 'solo' ? prefs.aiLevel : seatLevels[s];
          decls.push({ seat: s, action: AI.chooseClaim(AI.makePublicView(state, s), pc.eligible[s], lv) });
        }
        const res = C.resolveClaims(state, decls);
        if (!res.ok) return;
        syncScoresSnapshot();
        afterStateStep();
      }, pace.claim);
      return;
    }

    if (state.turnPhase === 'discard' && !isHumanSeat(state.currentTurn)) {
      const seat = state.currentTurn;
      const seatEpoch = state.seatEpochs ? (state.seatEpochs[seat] || 0) : 0;
      const delayMs = lastActionWasMeld ? pace.afterMeld : pace.discard;
      aiTimer = setTimeout(() => {
        if (myEpoch !== controllerEpoch || !state || state.phase !== 'playing' || state.puzzleId) return;
        if (state.turnPhase !== expectedPhase || state.currentTurn !== seat || (state.seq || 0) !== expectedSeq) return;
        if (isHumanSeat(seat) || ((state.seatEpochs && state.seatEpochs[seat]) || 0) !== seatEpoch) return;
        const pub = AI.makePublicView(state, seat);
        const lv = playMode === 'solo' ? prefs.aiLevel : seatLevels[seat];
        const sActs = C.getSelfActions(state, seat);
        const pickAct = AI.chooseSelfAction(pub, sActs, lv);
        if (pickAct) {
          let r = { ok: false };
          if (pickAct.type === 'tsumo') r = C.declareTsumo(state, seat);
          else if (pickAct.type === 'kyuushu') r = C.declareKyuushu(state, seat);
          else if (pickAct.type === 'ankan') r = C.declareAnkan(state, seat, pickAct.tileType);
          else if (pickAct.type === 'kakan') r = C.declareKakan(state, seat, pickAct.tileType);
          if (r.ok) { syncScoresSnapshot(); afterStateStep(); }
          return;
        }
        const dPick = AI.pickDiscard(pub, lv);
        const res = C.applyAction(state, { type: 'discard', seat, uid: dPick.uid, riichi: dPick.riichi, controllerEpoch: seatEpoch });
        if (!res.ok) return;
        syncScoresSnapshot();
        afterStateStep();
      }, delayMs);
    }
  }

  // ---- Undo / Forward (Instant vs AI, Consent vs Human) ----
  function hasMultipleHumans() {
    return playMode === 'p2p' || (playMode === 'local' && seatTypes.filter(x => x === 'human').length >= 2);
  }

  function requestUndoConsent() {
    return new Promise(resolve => {
      pendingUndoResolver = resolve;
      $('undoReqDesc').textContent = t('undoRequestDesc', { name: seatDisplayName(viewingSeat) });
      $('undoReqDialog').showModal();
    });
  }

  async function onUndo() {
    if (!state || state.undoStack.length === 0) { showToast(t('undoEmpty')); return; }
    if (hasMultipleHumans()) {
      const ok = await requestUndoConsent();
      if (!ok) { showToast(t('undoDeclined')); return; }
      showToast(t('undoAccepted'));
    }
    let steps = 1;
    if (playMode === 'solo') {
      // Roll back to the player's most recent discard decision
      for (let i = state.undoStack.length - 1; i >= 0; i--) {
        const snap = state.undoStack[i];
        if (snap && snap.phase === 'playing' && snap.currentTurn === 0 && snap.turnPhase === 'discard') {
          steps = state.undoStack.length - i;
          break;
        }
      }
    }
    const prev = C.undo(state, steps) || C.undo(state, 1);
    if (prev) {
      cancelPendingTimers();
      localPendingClaims.clear();
      p2pPendingClaims.clear();
      state = prev;
      resultDismissed = false;
      selectedTileUid = null; hintedTileUid = null; riichiArmed = false;
      syncScoresSnapshot();
      renderAll();
      scheduleAITurn();
    }
  }

  function onRedo() {
    if (!state || state.redoStack.length === 0) { showToast(t('redoEmpty')); return; }
    const next = C.redo(state, 1);
    if (next) {
      cancelPendingTimers();
      state = next;
      resultDismissed = false;
      selectedTileUid = null; hintedTileUid = null; riichiArmed = false;
      syncScoresSnapshot();
      renderAll();
      scheduleAITurn();
    }
  }

  // ---- Start / Reset / Puzzles ----
  function dealSraWall() {
    if (!MP) return null;
    const proto = MP.runFullProtocol(['p0', 'p1', 'p2', 'p3'], { deckSize: 136, handSize: 13, dealerExtra: false });
    currentRoundProof = MP.verifyProofBundle(proto.buildProofBundle());
    return currentRoundProof.ok && currentRoundProof.deckOrder.length === 136 ? currentRoundProof.deckOrder : null;
  }

  function startNewHand(opts) {
    if (playMode === 'p2p' && activeTransport && !activeTransport.isHost) { showToast(t('waitHost')); return; }
    stopThrow();
    cancelPendingTimers();
    localPendingClaims.clear();
    p2pPendingClaims.clear();
    currentRoundProof = null;
    resultDismissed = false;
    selectedTileUid = null; hintedTileUid = null; riichiArmed = false;
    const extra = Object.assign({ rules: prefs.rules }, opts || {});
    if (playMode === 'p2p' && activeTransport && activeTransport.isHost && !extra.wall) {
      const sraWall = dealSraWall();
      if (sraWall) extra.wall = sraWall;
    }
    extra.deferDeal = true;
    extra.initialDealerSeat ??= drawIndex(4);
    state = C.createNewHand(extra);
    viewingSeat = playMode === 'p2p' ? p2pSeat : 0;
    $('passCurtain').hidden = true;
    if (playMode === 'local') viewingSeat = isHumanSeat(state.dealerSeat) ? state.dealerSeat : Math.max(0, seatTypes.indexOf('human'));
    setMobileTab('table');
    syncScoresSnapshot();
    syncAllP2PPeers();
    renderModeBadge();
    renderAll();
    scheduleAITurn();
  }

  function startNextHand() {
    if (playMode === 'p2p' && activeTransport && !activeTransport.isHost) {
      showToast(t('hostOnlyNext'));
      return;
    }
    cancelPendingTimers();
    localPendingClaims.clear();
    p2pPendingClaims.clear();
    resultDismissed = false;
    selectedTileUid = null; hintedTileUid = null; riichiArmed = false;
    const extra = {};
    if (playMode === 'p2p' && activeTransport && activeTransport.isHost) {
      const sraWall = dealSraWall();
      if (sraWall) extra.wall = sraWall;
    } else {
      currentRoundProof = null;
    }
    extra.deferDeal = true;
    if (state.matchOver) extra.initialDealerSeat = drawIndex(4);
    state = C.nextHand(state, extra);
    viewingSeat = playMode === 'p2p' ? p2pSeat : 0;
    $('passCurtain').hidden = true;
    if (playMode === 'local') viewingSeat = isHumanSeat(state.dealerSeat) ? state.dealerSeat : Math.max(0, seatTypes.indexOf('human'));
    setMobileTab('table');
    syncScoresSnapshot();
    syncAllP2PPeers();
    renderModeBadge();
    renderAll();
    scheduleAITurn();
  }

  function loadPuzzle(pzId) {
    cancelPendingTimers();
    state = C.createPuzzleState(pzId, prefs.rules);
    resultDismissed = false;
    viewingSeat = 0; selectedTileUid = null; hintedTileUid = null; riichiArmed = false;
    $('puzzleDialog')?.close();
    setMobileTab('table');
    renderModeBadge();
    renderAll();
  }

  // ---- Share + QR SVG ----
  function buildShareUrl(includeSeed) {
    const base = /^https?:$/.test(location.protocol) ? (location.origin + location.pathname) : 'https://peterkuo.github.io/riichi-mahjong/';
    if (state.puzzleId) return base + '#puzzle=' + encodeURIComponent(state.puzzleId);
    let hash = '#rules=' + encodeURIComponent(C.encodeRules(state.rules));
    if (includeSeed && state.seed) {
      hash += '&seed=' + encodeURIComponent(String(state.seed));
      hash += '&dealer=' + state.dealerSeat;
      if (state.opening) hash += '&dice=' + state.opening.dice.join('');
    }
    return base + hash;
  }

  function buildResultSummaryText() {
    if (!state || state.phase !== 'ended' || !state.result) return '';
    const res = state.result;
    const head = '【' + roundTitle() + '】';
    if (res.type === 'win' && res.winners.length > 0) {
      const w = res.winners[0];
      const sc = w.score;
      const tierTxt = sc.tier ? t('tier_' + sc.tier) : t('hanFu', { han: sc.han, fu: sc.fu });
      const yakuList = sc.yaku.map(y => t('y_' + y.key)).slice(0, 5);
      if (sc.aka > 0) yakuList.push(t('akaTag', { n: sc.aka }));
      if (sc.dora > 0) yakuList.push(t('doraTag', { n: sc.dora }));
      const who = res.isTsumo
        ? t('winnerTsumo', { name: seatDisplayName(w.seat), pts: w.gain })
        : t('winnerRon', { name: seatDisplayName(w.seat), from: seatDisplayName(w.fromSeat), pts: w.gain });
      return head + who + ' · ' + tierTxt + (yakuList.length ? '｜' + yakuList.join('・') : '');
    }
    if (res.type === 'draw') return head + (res.reason === 'nagashiMangan' ? t('drawNagashi') : t('drawGame'));
    return head + t('abortGame', { reason: t('abort_' + res.reason) });
  }

  function openShareDialog(opts) {
    const fromResult = Boolean(opts && opts.fromResult);
    const url = buildShareUrl(fromResult);
    shareSummaryText = fromResult ? buildResultSummaryText() : '';
    $('shareUrlInput').value = url;
    $('shareDesc').textContent = shareSummaryText || t('shareDesc');
    const qrBox = $('shareQrBox');
    qrBox.innerHTML = '';
    if (typeof window.QrEncode === 'function') {
      const qr = window.QrEncode(url, 'M');
      if (qr && qr.size) {
        const px = 180;
        const pad = 4;
        const dim = qr.size + pad * 2;
        let path = '';
        for (let y = 0; y < qr.size; y++) {
          for (let x = 0; x < qr.size; x++) {
            if (qr.modules[y][x]) path += 'M' + (x + pad) + ',' + (y + pad) + 'h1v1h-1z';
          }
        }
        qrBox.innerHTML = '<svg viewBox="0 0 ' + dim + ' ' + dim + '" width="' + px + '" height="' + px +
          '" role="img" aria-label="QR Code"><rect width="' + dim + '" height="' + dim +
          '" fill="#ffffff"/><path d="' + path + '" fill="#1b1a18"/></svg>';
      }
    }
    const nativeBtn = $('shareNativeBtn');
    if (nativeBtn) nativeBtn.hidden = typeof navigator.share !== 'function';
    $('shareDialog').showModal();
  }

  // ---- P2P Setup (BroadcastChannel / WebRTC + Mental Poker SRA Proof) ----
  function makeSanitizedSnapshotForSeat(st, targetSeat) {
    const snapshot = C.sanitizeStateForPlayer(st, targetSeat);
    if (st.phase === 'opening' && thrownDice()) snapshot.throwElapsed = performance.now() - throwStart;
    return snapshot;
  }

  function syncAllP2PPeers() {
    if (playMode !== 'p2p' || !activeTransport || !activeTransport.isHost || !state) return;
    const syncSeq = ++p2pSyncSeq;
    for (const [peerId, info] of p2pPeers) {
      const targetSeat = info.role === 'spectator' ? -1 : info.seat;
      activeTransport.sendTo(peerId, {
        type: 'sync_state',
        waitingForStart,
        syncSeq,
        state: makeSanitizedSnapshotForSeat(state, targetSeat),
        assignedSeat: info.seat,
        role: info.role,
        seatTypes: seatTypes.slice(),
        proofOk: Boolean(currentRoundProof && currentRoundProof.ok)
      });
    }
  }

  function closeP2P() {
    if (activeTransport) { activeTransport.close(); activeTransport = null; }
    p2pPeers.clear();
    p2pRoomCode = null; p2pConnectedPeers = 0;
    p2pSyncSeq = 0; lastAppliedSyncSeq = 0;
    const info = $('p2pRoomInfo'); if (info) info.hidden = true;
    const row = $('p2pLeaveRow'); if (row) row.hidden = true;
  }

  function startP2P(action) {
    if (action === 'create' && !updatePointPreview(true)) return;
    announcedPoints = '';
    if (!P2P) { showToast(t('onlineOnly')); return; }
    closeP2P();
    const transportMode = $('p2pTransportSelect')?.value || 'webrtc';
    const isHost = action === 'create';
    const code = isHost ? P2P.genRoomCode() : P2P.normalizeRoomCode($('joinRoomInput').value);
    if (!isHost && code.length < 4) { showToast('Room code: 4 chars'); return; }
    p2pRole = action === 'spectate' ? 'spectator' : 'player';
    p2pRoomCode = code;
    p2pSeat = isHost ? 0 : (p2pRole === 'spectator' ? 0 : -1);
    stopThrow();
    playMode = 'p2p';
    if (isHost) seatTypes = ['human', 'ai', 'ai', 'ai'];

    activeTransport = new P2P.PeerTransport({
      mode: transportMode,
      roomCode: code,
      isHost,
      role: p2pRole,
      onStatus: (st) => {
        const info = $('p2pRoomInfo');
        if (info) {
          info.hidden = false;
          info.textContent = t('roomStatus', { code, role: p2pRole, count: p2pConnectedPeers }) + ' (' + st + ')';
        }
        const row = $('p2pLeaveRow'); if (row) row.hidden = false;
      },
      onPeerJoin: (pid, role, hello = {}) => {
        p2pConnectedPeers++;
        const info = $('p2pRoomInfo');
        if (info) info.textContent = t('roomStatus', { code, role: p2pRole, count: p2pConnectedPeers });
        if (isHost && state) {
          let assignedSeat = -1;
          let assignedRole = role === 'spectator' ? 'spectator' : 'player';
          if (assignedRole === 'player') {
            const occupied = new Set([...p2pPeers.values()].filter(p => p.role === 'player' && p.seat >= 1).map(p => p.seat));
            assignedSeat = availableSeat(occupied, hello.reconnectToken);
            if (assignedSeat < 1) assignedRole = 'spectator';
            else {
              cancelPendingTimers();
              seatTypes[assignedSeat] = 'human';
              C.bumpSeatEpoch(state, assignedSeat);
            }
            if (MP && !currentRoundProof) {
              const sraWall = dealSraWall();
              if (sraWall && state.phase !== 'opening' && state.log.length <= 1) {
                state = C.createNewHand({ rules: prefs.rules, wall: sraWall, scores: state.scores.slice(), initialDealerSeat: state.initialDealerSeat, dice: state.opening?.dice });
              }
              renderMetaBar();
            }
          }
          p2pPeers.set(pid, { seat: assignedSeat, role: assignedRole });
          syncAllP2PPeers();
          renderAll();
        }
      },
      onPeerLeave: (pid) => {
        p2pConnectedPeers = Math.max(0, p2pConnectedPeers - 1);
        if (isHost && pid && p2pPeers.has(pid)) {
          const pInfo = p2pPeers.get(pid);
          p2pPeers.delete(pid);
          if (pInfo && pInfo.role === 'player' && pInfo.seat >= 1) {
            cancelPendingTimers();
            seatTypes[pInfo.seat] = 'ai';
            C.bumpSeatEpoch(state, pInfo.seat);
            p2pPendingClaims.delete(pInfo.seat);
            tryResolveP2PClaims();
            syncAllP2PPeers();
            renderAll();
            scheduleAITurn();
          }
        }
      },
      onMessage: (msg, fromPeer) => {
        if (waitingForStart && activeTransport?.isHost) return;
        if (msg.type === 'roll_dice') {
          const peer = p2pPeers.get(fromPeer);
          if (activeTransport?.isHost && state?.phase === 'opening' &&
              peer?.role === 'player' && peer.seat === rollerSeat() && isHumanSeat(peer.seat) &&
              msg.throwId === state.throwId) beginThrow();
          return;
        }
        if (state?.phase === 'opening' && msg.type !== 'sync_state') return;
        if (msg.type === 'sync_state' && msg.state) {
          if (activeTransport?.isHost) return;
          if (isHost) return;
          if (typeof msg.syncSeq === 'number') {
            if (msg.syncSeq <= lastAppliedSyncSeq) return;
            lastAppliedSyncSeq = msg.syncSeq;
          }
          cancelPendingTimers();
          const wasWaiting = waitingForStart;
          waitingForStart = Boolean(msg.waitingForStart);
          state = msg.state;
          if (wasWaiting && !waitingForStart) { $('pointNotice').close(); $('modeDialog').close(); }
          currentRoundProof = msg.proofOk ? { ok: true } : null;
          if (Array.isArray(msg.seatTypes) && msg.seatTypes.length === 4) seatTypes = msg.seatTypes.slice();
          if (msg.role === 'spectator' || msg.assignedSeat === -1) {
            p2pRole = 'spectator';
            p2pSeat = 0;
          } else if (typeof msg.assignedSeat === 'number' && msg.assignedSeat >= 0) {
            p2pRole = 'player';
            p2pSeat = msg.assignedSeat;
          }
          viewingSeat = p2pSeat;
          syncVisualCuesFromState();
          renderModeBadge();
          showRoomPoints(state.rules);
      if (state.phase === 'opening' && !waitingForStart) setMobileTab('table');
          renderAll();
        } else if (msg.type === 'action_discard') {
          if (!isHost || !fromPeer) return;
          const pInfo = p2pPeers.get(fromPeer);
          if (!pInfo || pInfo.role !== 'player' || pInfo.seat !== msg.seat) return;
          const res = C.applyAction(state, {
            type: 'discard',
            seat: msg.seat,
            uid: msg.uid,
            riichi: msg.riichi,
            reqId: msg.reqId,
            seq: msg.seq,
            controllerEpoch: msg.controllerEpoch
          });
          if (res.ok && !res.duplicate) {
            syncScoresSnapshot();
            afterStateStep();
          } else if (!res.ok && !res.ignored) {
            syncAllP2PPeers();
          }
        } else if (msg.type === 'action_claim') {
          if (!isHost || !fromPeer || !state || state.turnPhase !== 'claim' || !state.pendingClaims) return;
          const pInfo = p2pPeers.get(fromPeer);
          if (!pInfo || pInfo.role !== 'player' || pInfo.seat !== msg.seat) return;
          p2pPendingClaims.set(msg.seat, msg.action || { type: 'pass' });
          tryResolveP2PClaims();
        } else if (msg.type === 'action_self') {
          if (!isHost || !fromPeer || !state) return;
          const pInfo = p2pPeers.get(fromPeer);
          if (!pInfo || pInfo.role !== 'player' || pInfo.seat !== msg.seat) return;
          if (!['tsumo', 'kyuushu', 'ankan', 'kakan'].includes(msg.actionType)) return;
          const res = C.applyAction(state, {
            type: msg.actionType,
            seat: msg.seat,
            tileType: msg.tileType,
            reqId: msg.reqId,
            controllerEpoch: msg.controllerEpoch
          });
          if (res.ok && !res.duplicate) {
            syncScoresSnapshot();
            afterStateStep();
          } else if (!res.ok && !res.ignored) {
            syncAllP2PPeers();
          }
        }
      }
    });
    prepareSeats(isHost);
    activeTransport.start();
    lockTablePoints(true);
    if (isHost) {
      prefs.rules = readRulesFromDialog();
      startNewHand({ rules: prefs.rules });
    }
    renderModeBadge();
    showToast(t('roomStatus', { code, role: p2pRole, count: 0 }));
  }

  // ---- Mode Dialog Sync ----
  function syncModeDialogUI() {
    document.querySelectorAll('#modeSegRow .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === playMode));
    const p2pBox = $('p2pLobbyBox'); if (p2pBox) p2pBox.hidden = playMode !== 'p2p';
    const seatBox = $('seatConfigBox');
    if (seatBox) {
      seatBox.innerHTML = '';
      for (let s = 0; s < 4; s++) {
        const row = document.createElement('div');
        row.className = 'seat-cfg-row';
        row.innerHTML = '<strong>' + t('seatLabel', { n: s + 1 }) + '</strong>';
        const selType = document.createElement('select');
        selType.className = 'ctrl-select';
        selType.innerHTML = '<option value="human">' + t('human') + '</option><option value="ai">' + t('ai') + '</option>';
        selType.value = playMode === 'solo' ? (s === 0 ? 'human' : 'ai') : seatTypes[s];
        selType.disabled = playMode === 'solo';
        selType.onchange = () => { seatTypes[s] = selType.value; };
        const selLv = document.createElement('select');
        selLv.className = 'ctrl-select';
        for (let lv = 1; lv <= 6; lv++) {
          const opt = document.createElement('option'); opt.value = String(lv); opt.textContent = 'Lv.' + lv; selLv.append(opt);
        }
        selLv.value = String(seatLevels[s]);
        selLv.onchange = () => { seatLevels[s] = Number(selLv.value); };
        row.append(selType, selLv);
        seatBox.append(row);
      }
    }
    const r = state ? state.rules : prefs.rules;
    fillPoints(r);
    $('rLength').value = r.length;
    $('rAkaDora').checked = r.akaDora;
    $('rKuitan').checked = r.kuitan;
    $('rHeadBump').checked = r.headBump;
    $('rAbortive').checked = r.abortiveDraws;
    $('assistPolicySelect').value = assistPolicy;
    const preset = C.detectPreset(r);
    document.querySelectorAll('#presetSegRow .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.preset === preset));
  }

  function readRulesFromDialog() {
    return C.normalizeRules({
      startPts: pointDraft().startPts,
      length: $('rLength').value,
      akaDora: $('rAkaDora').checked,
      kuitan: $('rKuitan').checked,
      headBump: $('rHeadBump').checked,
      abortiveDraws: $('rAbortive').checked
    });
  }

  function applyModeDialog() {
    if (!updatePointPreview(true)) return;
    prefs.rules = readRulesFromDialog();
    assistPolicy = $('assistPolicySelect').value;
    writeStorageSafe();
    $('modeDialog').close();
    if (playMode !== 'p2p' && activeTransport) closeP2P();
    startNewHand({ rules: prefs.rules });
  }

  // ---- Puzzle List ----
  function openPuzzleDialog() {
    const list = $('puzzleList');
    if (list) {
      list.innerHTML = '';
      for (const pz of C.PUZZLES) {
        const item = document.createElement('div');
        item.className = 'puzzle-item';
        item.innerHTML = '<div class="puzzle-meta"><h4>' + t(pz.titleKey) + '</h4><p>' + t(pz.descKey) + '</p></div>';
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'act-btn primary'; btn.textContent = 'Play';
        btn.onclick = () => loadPuzzle(pz.id);
        item.append(btn);
        list.append(item);
      }
    }
    $('puzzleDialog').showModal();
  }

  // ---- Bind Events ----
  // Draft points are isolated from the hand until a new game or room starts.
  const pointFields = ["startPts"];
  let announcedPoints = '';
  function pointDraft() {
    const values = {};
    for (const key of pointFields) values[key] = $('points-' + key).valueAsNumber;
    return values;
  }

  function pointExample(values) {
    const ron = C.computeWinPayment(2000, false, false).ron;
    return t('pointEach') + ' ' + values.startPts + ' × 4 = ' + values.startPts * 4 +
      '\n' + t('pointRon') + ' · ' + values.startPts + ' − ' + ron + ' = ' + (values.startPts - ron);
  }

  function updatePointPreview(report = false) {
    const values = pointDraft();
    const first = pointFields.find(key => !C.validTablePoint(key, values[key]));
    for (const key of pointFields) {
      const input = $('points-' + key);
      input.setAttribute('aria-invalid', String(!C.validTablePoint(key, values[key])));
    }
    $('pointPicks').querySelectorAll('button').forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.dataset.values === pointFields.map(k => values[k]).join('/')));
    });
    if (first) {
      const input = $('points-' + first);
      $('pointPreview').textContent = input.labels[0].querySelector('span').textContent + ' · ' +
        t('pointInteger') + ' (' + input.min + '–' + input.max + (input.step > 1 ? ', ×' + input.step : '') + ')';
      if (report) {
        input.scrollIntoView({block: 'center'});
        input.focus({preventScroll: true});
        input.reportValidity();
      }
      return false;
    }
    $('pointPreview').textContent = t('pointExample') + ' · ' + pointExample(values);
    return true;
  }

  function fillPoints(rules) {
    for (const key of pointFields) $('points-' + key).value = rules[key];
    updatePointPreview();
  }

  let waitingForStart = false;
  let guestSeats = [];
  const returningSeats = new Map();

  function drawIndex(n) {
    const value = new Uint32Array(1);
    do { crypto.getRandomValues(value); } while (value[0] >= Math.floor(4294967296 / n) * n);
    return value[0] % n;
  }

  // The host alone cuts the wall. The public animation contains no concealed tiles.
  let autoRollTimer = null, throwTimer = null, throwKey = '', throwSkipped = false;
  let throwStart = 0;
  const isTableHost = () => playMode !== 'p2p' || activeTransport?.isHost;
  const rollerSeat = () => state.dealerSeat;
  const rollDuration = () => 4250;

  function stopThrow() {
    clearTimeout(autoRollTimer);
    clearTimeout(throwTimer);
    autoRollTimer = throwTimer = null;
    throwKey = '';
    throwSkipped = false;
    $('throwStage').hidden = true;
  }

  function beginThrow() {
    if (!isTableHost() || waitingForStart || state.phase !== 'opening' || state.opening) return;
    const dice = rollDice();
    state.opening = C.wallOpening(dice, 136, state.dealerSeat);
    throwStart = performance.now();
    syncAllP2PPeers();
    renderAll();
  }

  function finishThrow() {
    if (!isTableHost() || state.phase !== 'opening') return;
    stopThrow();
    const table = state;
    if (!table.opening) return;
    const wall = [...table.wall, ...table.deadWall.rinshan, ...table.deadWall.doraInd, ...table.deadWall.uraInd];
    state = C.createNewHand({ ...table, wall, dice: table.opening.dice });
    state.seatEpochs = table.seatEpochs;
    state.controllerEpoch = table.controllerEpoch;
    if (playMode === 'local') {

      maybeShowCurtain(viewingSeat);
    }
    syncScoresSnapshot();
    syncAllP2PPeers();
    renderAll();
    scheduleAITurn();
  }

  function makeDice(values) {
    const pips = ['', '5', '19', '159', '1379', '13579', '134679'];
    return values.map(front => {
      const top = [0,2,3,1,1,3,2][front];
      const right = [0,3,1,2,5,6,4][front];
      const faces = [front, 7 - front, top, 7 - top, right, 7 - right];
      return '<div class="toss"><div class="cube">' + faces.map(n =>
        '<span class="die-face d' + n + '">' + Array.from(pips[n], k =>
          '<i style="grid-area:' + (1 + Math.floor((k - 1) / 3)) + '/' + (1 + (k - 1) % 3) + '"></i>').join('') +
        '</span>').join('') + '</div></div>';
    }).join('');
  }

  function throwSummary() {
    if (playMode === 'p2p' && p2pRole === 'spectator') return '';
    const w = (viewingSeat - state.dealerSeat + 4) % 4;
    return t('ownWindLabel') + ' ' + windLabel(w);
  }

  function thrownDice() {
    return state.opening?.dice;
  }

  function paintThrow(ms) {
    const o = state.opening, dice = thrownDice();
    const roller = rollerSeat();
    const total = dice ? dice.reduce((sum, n) => sum+n, 0) : 0;
    const countEnd = 2150;
    const counting = dice && ms >= 1000 && ms < countEnd;
    const reveal = o && ms >= countEnd;
    const packet = reveal ? Math.max(0, Math.min(17, Math.floor((ms - rollDuration() + 1190) / 65) + 1)) : 0;
    const step = counting ? Math.min(total, 1 + Math.floor((ms - 1000) * total / (countEnd - 1000))) : 1;
    const active = reveal ? (packet ? (state.dealerSeat + packet - 1) % 4 : o.side)
      : (roller + step - 1) % 4;
    for (let rel = 0; rel < 4; rel++) {
      const seat = (viewingSeat + rel) % 4;
      const chip = $('throwSeat' + rel);
      chip.classList.toggle('lit', seat === active);
      chip.classList.toggle('east', Boolean(reveal && seat === o.side));
      const offset = (seat - state.dealerSeat + 4) % 4;
      const taken = Math.min(12, 4 * Math.floor((packet + 3 - offset) / 4))
        + Number(packet > 12 + offset) + Number(packet === 17 && !offset);
      const name = (seat === state.dealerSeat ? t('dealerMark') + ' · ' : '') +
        seatDisplayName(seat) + (taken ? ' ×' + taken : '');
      if (chip.textContent !== name) chip.textContent = name;
      const rack = $('throwRack' + rel);
      if (rack.childElementCount !== taken) rack.innerHTML = '<i></i>'.repeat(taken);
    }
    const button = $('throwButton');
    button.hidden = !dice ? !isLocalControlSeat(roller) : throwSkipped || ms >= rollDuration();
    button.textContent = t(dice ? 'skipRoll' : 'rollDice');
    $('throwTotal').textContent = dice && ms >= 1000 ?
      dice.join(' + ') + ' = ' + total
      : t('pointDealer') + ' · ' + seatDisplayName(state.dealerSeat);
    $('throwStatus').textContent = packet ? t('dealTiles') : reveal
      ? t('wallBreak').split('·')[0].trim() + ' · ' + openSeatName(o.side) + ' − ' + o.skip
      : counting ? step + ' / ' + total
      : seatDisplayName(roller) + ' · ' + (isHumanSeat(roller) ? t('human') : t('ai'));
    const summary = reveal ? throwSummary() : !dice && button.hidden ? t('rollDice') + ' …' : '';
    if ($('throwSummary').textContent !== summary) $('throwSummary').textContent = summary;
    $('throwStage').classList.toggle('settled', throwSkipped);
  }

  function renderThrow() {
    if (state.phase !== 'opening' || waitingForStart || (!isTableHost() && !announcedPoints)) {
      if (throwKey) stopThrow();
      return;
    }
    const dice = thrownDice();
    const key = state.throwId + (dice ? '-roll' : '-ready');
    if (key !== throwKey) {
      stopThrow();
      throwKey = key;
      $('throwStage').hidden = false;
      $('throwDice').classList.toggle('rolling', Boolean(dice));
      $('throwDice').innerHTML = makeDice(dice || [1, 4]);
      if (dice && !isTableHost()) {
        const elapsed = Math.min(rollDuration(), Math.max(0, state.throwElapsed || 0));
        throwStart = performance.now() - elapsed;
        for (const animation of $('throwDice').getAnimations({ subtree: true })) animation.currentTime = elapsed;
      }
    }
    clearTimeout(autoRollTimer);
    clearTimeout(throwTimer);
    if (!dice) {
      paintThrow(0);
      if (isTableHost() && !isHumanSeat(rollerSeat())) autoRollTimer = setTimeout(beginThrow, 350);
      return;
    }
    function tick() {
      if (key !== throwKey) return;
      const ms = performance.now() - throwStart;
      if (ms >= rollDuration() && isTableHost()) { finishThrow(); return; }
      if (!throwSkipped) paintThrow(ms);
      if (ms < rollDuration()) throwTimer = setTimeout(tick, 30);
    }
    tick();
  }

  function handleThrowClick() {
    if (state.phase !== 'opening' || waitingForStart) return;
    if (thrownDice()) {
      if (isTableHost() && !p2pPeers.size) finishThrow();
      else { throwSkipped = true; paintThrow(rollDuration()); }
    } else if (isLocalControlSeat(rollerSeat())) {
      if (isTableHost()) beginThrow();
      else activeTransport.sendTo(activeTransport.hostPeerId, { type: 'roll_dice', throwId: state.throwId });
    }
  }

  function rollDice() {
    return Array.from({ length: 2 }, () => drawIndex(6) + 1);
  }

  function prepareSeats(host) {
    returningSeats.clear();
    guestSeats = [1, 2, 3];
    for (let i = guestSeats.length - 1; i > 0; i--) {
      const j = drawIndex(i + 1);
      [guestSeats[i], guestSeats[j]] = [guestSeats[j], guestSeats[i]];
    }
    waitingForStart = host;
    $('roomBegin').hidden = !host;
  }

  function availableSeat(occupied, token) {
    const previous = token && returningSeats.get(token);
    const seat = previous && !occupied.has(previous) ? previous : guestSeats.find(n => !occupied.has(n));
    if (seat && token && returningSeats.size < 64) returningSeats.set(token, seat);
    return seat ?? -1;
  }

  function openSeatName(seat) {
    return windLabel((seat - state.dealerSeat + 4) % 4);
  }

  function openingText(compact = false) {
    const o = state?.opening;
    if (state?.phase === 'opening') return '';
    if (!o || !Array.isArray(o.dice)) return '';
    const total = o.dice.reduce((sum, n) => sum + n, 0);
    const first = openSeatName(o.firstSeat) + ' #' + o.firstStack;
    if (compact) {
      const value = total;
      if (getActiveLang() === 'zh-TW') return value + '點 · ' + openSeatName(o.firstSeat) + '第' + o.firstStack + '墩';
      if (getActiveLang() === 'zh-CN') return value + '点 · ' + openSeatName(o.firstSeat) + '第' + o.firstStack + '墩';
      return value + ' · ' + first;
    }
    return t('pointDealer') + ' · ' + seatDisplayName(state.dealerSeat) + '\n' +
      o.dice.join('+') + ' = ' + total + '\n' + t('wallBreak') + ' · ' + openSeatName(o.side) + ' − ' + o.skip +
      '\n' + t('firstStack') + ' · ' + first;
  }

  function renderWindGuide() {
    const guide = $('windGuide');
    guide.hidden = state.phase === 'opening';
    if (guide.hidden) return;
    const zh = getActiveLang().startsWith('zh');
    const spectator = playMode === 'p2p' && p2pRole === 'spectator';
    const side = state.opening?.side;
    const rel = Number.isInteger(side) ? (side - viewingSeat + 4) % 4 : null;
    const pos = t(spectator ? 'guidePositions' : 'guideSides').split('|')[rel];
    const round = state.roundWind % 4;
    const seat = spectator ? null : (viewingSeat - state.dealerSeat + 4) % 4;
    const lang = getActiveLang();
    const title = zh || lang === 'ja' ? windLabel(round) + '一二三四'[state.roundIndex % 4] + '局' : roundTitle();
    const honba = state.honba + (lang === 'zh-CN' ? ' 本场' : zh || lang === 'ja' ? ' 本場' : 'H');
    const wall = rel === null ? t('guideBreak') + (zh ? '未知' : ' —') : (zh ? pos : '') + t('guideBreak');
    guide.textContent = title;
    const unit = zh ? '翻' : getActiveLang() === 'ja' ? '翻' : '';
    const points = 1;
    const winds = [[round, t('guideRound'), points]];
    if (seat === round) {
      winds[0] = [round, t('guideRound') + '＋' + t('guideSeat'), 2 * points];
    } else if (seat !== null) {
      winds.push([seat, t('guideSeat'), points]);
    }
    const breakInfo = zh || rel === null ? wall : wall + ' ' + pos;
    const detail = winds.map(([w, label, n]) => label + ' ' + windLabel(w) + ' +' + n + unit).join(' · ');
    guide.dataset.details = title + ' · ' + honba + ' · ' + breakInfo + '\n' + t('windSet') + ' · ' + detail;
    guide.setAttribute('aria-label', guide.dataset.details);
  }

  function renderOpening() {
    renderWindGuide();
    const el = $('openingInfo');
    const text = openingText(true);
    el.hidden = !text;
    el.textContent = text;
    el.title = openingText();
    el.setAttribute('aria-label', el.title || t('wallBreak'));
    $('roomBegin').hidden = !(waitingForStart && activeTransport?.isHost);
    $('roomWait').hidden = !(waitingForStart && activeTransport && !activeTransport.isHost);
  }

  function bindOpening() {
    $('throwButton').addEventListener('click', handleThrowClick);
    $('openingInfo').addEventListener('click', () => showPointDetails(state.rules));
    $('windGuide').addEventListener('click', () => showPointDetails(state.rules));
    $('roomBegin').addEventListener('click', () => {
      if (!activeTransport?.isHost || !waitingForStart) return;
      waitingForStart = false;
      $('modeDialog').close();
      syncAllP2PPeers();
      renderAll();
      scheduleAITurn();
    });
    for (const id of ['disconnectBtn', 'leaveToAiBtn']) {
      $(id)?.addEventListener('click', () => {
        prepareSeats(false);
        if (state?.phase !== 'opening') return;
        const pending = state;
        stopThrow();
        // A guest has no private wall. Start a fresh solo hand after the room closes.
        queueMicrotask(() => {
          if (state !== pending || playMode !== 'solo' || activeTransport) return;
          p2pSeat = viewingSeat = 0;
          p2pRole = 'player';
          seatTypes = ['human', 'ai', 'ai', 'ai'];
          startNewHand({ rules: prefs.rules });
        });
      });
    }
  }



  function bindTablePoints() {
    bindOpening();
    const riverObserver = new ResizeObserver(fitRivers);
    riverObserver.observe(document.querySelector('.center-arena'));
    riverObserver.observe(document.querySelector('.compass-hub'));
    $('ruleTag').addEventListener('click', () => { if (state) showPointDetails(state.rules); });
    const changed = () => {
      updatePointPreview();
      document.querySelectorAll('#presetSegRow .seg-btn').forEach(btn => btn.classList.remove('active'));
    };
    $('pointCard').addEventListener('input', changed);
    $('pointPicks').querySelectorAll('button').forEach(btn => {
      btn.addEventListener('click', () => {
        const fields = btn.dataset.values.split('/');
        pointFields.forEach((key, i) => { $('points-' + key).value = fields[i]; });
        changed();
      });
    });
    $('pointAccept').addEventListener('click', () => $('pointNotice').close());
    for (const id of ['disconnectBtn', 'leaveToAiBtn']) {
      $(id)?.addEventListener('click', () => {
        announcedPoints = '';
        lockTablePoints(false);
      });
    }
  }

  function lockTablePoints(locked) {
    $('pointCard').disabled = locked;
    $('createRoomBtn').disabled = locked;
    $('applyModeBtn').disabled = locked;
    document.querySelectorAll('#presetSegRow button').forEach(b => { b.disabled = locked; });
  }

  function pointGuide(rules) {
    return $('ruleTag').textContent;
  }

  function showPointDetails(rules) {
    const guide = $('windGuide');
    const summary = guide.hidden ? '' : guide.dataset.details + '\n\n';
    $('pointTerms').textContent = summary + (openingText() ? openingText() + '\n\n' : '') + pointFields.map(key => {
      const label = $('points-' + key).labels[0].querySelector('span').textContent;
      return label + ' ' + rules[key];
    }).join(' · ') + '\n' + t('pointExample') + ' · ' + pointExample(rules) + '\n\n' + pointGuide(rules);
    if (!$('pointNotice').open) $('pointNotice').showModal();
  }

  function showRoomPoints(rules) {
    const signature = C.encodeRules(rules);
    if (signature === announcedPoints) return;
    announcedPoints = signature;
    fillPoints(rules);
    lockTablePoints(true);
    showPointDetails(rules);
  }


  function bindEvents() {
    bindTablePoints();
    $('language')?.addEventListener('change', e => { prefs.lang = e.target.value; writeStorageSafe(); applyLanguage(); });
    $('levelSelect')?.addEventListener('change', e => {
      prefs.aiLevel = Number(e.target.value);
      for (let s = 1; s < 4; s++) seatLevels[s] = prefs.aiLevel;
      writeStorageSafe(); renderAll();
    });
    $('tileIndexToggle')?.addEventListener('click', () => { prefs.showIndex = !prefs.showIndex; applyThemeAndIndex(); writeStorageSafe(); renderAll(); });
    $('helpFeltSelect')?.addEventListener('change', e => { prefs.felt = e.target.value; applyThemeAndIndex(); writeStorageSafe(); });
    $('helpIndexToggle')?.addEventListener('change', e => { prefs.showIndex = e.target.checked; applyThemeAndIndex(); writeStorageSafe(); renderAll(); });
    $('helpPaceSelect')?.addEventListener('change', e => {
      prefs.pace = ['normal', 'slow', 'fast'].includes(e.target.value) ? e.target.value : 'normal';
      writeStorageSafe();
      applyThemeAndIndex();
    });
    document.querySelectorAll('#helpShellSwatches .shell-swatch').forEach(btn => {
      btn.addEventListener('click', () => {
        prefs.shellTheme = btn.dataset.swatch;
        writeStorageSafe();
        applyShellTheme();
      });
    });
    if ($('helpShellColor')) {
      $('helpShellColor').addEventListener('input', e => {
        prefs.shellTheme = 'custom';
        prefs.shellCustomColor = e.target.value;
        writeStorageSafe();
        applyShellTheme();
      });
    }

    $('shareBtn')?.addEventListener('click', () => openShareDialog({ fromResult: false }));
    $('resultShareBtn')?.addEventListener('click', () => openShareDialog({ fromResult: true }));
    $('help')?.addEventListener('click', () => $('helpDialog').showModal());
    $('modeBtn')?.addEventListener('click', () => { syncModeDialogUI(); $('modeDialog').showModal(); });
    $('mModeBtn')?.addEventListener('click', () => { syncModeDialogUI(); $('modeDialog').showModal(); });
    const handleNewRound = () => {
      const now = Date.now();
      if (state && state.phase === 'playing' && state.log.length > 1 && now > newHandArmedUntil) {
        newHandArmedUntil = now + 3500;
        showToast(t('confirmNewHand'));
        return;
      }
      newHandArmedUntil = 0;
      startNewHand({ rules: prefs.rules });
    };
    $('newRoundBtn')?.addEventListener('click', handleNewRound);
    $('mNewBtn')?.addEventListener('click', handleNewRound);
    $('resultNextBtn')?.addEventListener('click', startNextHand);
    $('resultCloseBtn')?.addEventListener('click', () => { resultDismissed = true; const ov = $('roundResult'); if (ov) ov.hidden = true; });
    $('resultReplayBtn')?.addEventListener('click', () => { resultDismissed = true; $('roundResult').hidden = true; setSideTab('record'); if (window.innerWidth <= 959) setMobileTab('record'); });

    $('undoBtn')?.addEventListener('click', onUndo);
    $('mUndoBtn')?.addEventListener('click', onUndo);
    $('redoBtn')?.addEventListener('click', onRedo);
    $('mRedoBtn')?.addEventListener('click', onRedo);
    $('undoAcceptBtn')?.addEventListener('click', () => { $('undoReqDialog').close(); pendingUndoResolver?.(true); pendingUndoResolver = null; });
    $('undoDeclineBtn')?.addEventListener('click', () => { $('undoReqDialog').close(); pendingUndoResolver?.(false); pendingUndoResolver = null; });

    const toggleEval = () => {
      if (!isEvalAllowedForSeat(viewingSeat)) { showToast(t('assistOff')); return; }
      evalEnabled = !evalEnabled;
      renderAll();
      if (evalEnabled) {
        if (window.innerWidth <= 959) setMobileTab('eval');
        else setSideTab('eval');
      }
    };
    $('evalToggleBtn')?.addEventListener('click', toggleEval);
    $('mEvalBtn')?.addEventListener('click', toggleEval);
    $('evalStatusTag')?.addEventListener('click', toggleEval);

    $('tsumoBtn')?.addEventListener('click', () => executeSelfAction('tsumo'));
    $('riichiBtn')?.addEventListener('click', () => {
      riichiArmed = !riichiArmed;
      if (riichiArmed && selectedTileUid != null) {
        const rAct = C.getSelfActions(state, viewingSeat).find(a => a.type === 'riichi');
        const tt = T.tileType(selectedTileUid);
        if (!rAct || !rAct.options.some(o => o.tileType === tt)) selectedTileUid = null;
      }
      renderSelfZone();
    });
    $('kyuushuBtn')?.addEventListener('click', () => executeSelfAction('kyuushu'));
    $('kongSelfBtn')?.addEventListener('click', () => {
      const acts = C.getSelfActions(state, viewingSeat).filter(a => a.type === 'ankan' || a.type === 'kakan');
      if (acts.length === 0) return;
      if (acts.length === 1) {
        executeSelfAction(acts[0].type, acts[0].tileType);
        return;
      }
      const chiBox = $('chiPicker');
      if (!chiBox) { executeSelfAction(acts[0].type, acts[0].tileType); return; }
      chiBox.hidden = false;
      chiBox.innerHTML = '';
      for (const act of acts) {
        const opt = document.createElement('button');
        opt.type = 'button';
        opt.className = 'chi-opt-btn';
        const s = document.createElement('span');
        s.className = 'mj-tile-sm';
        s.innerHTML = T.renderTileSvg(act.tileType, { isType: true, showIndex: prefs.showIndex });
        const lbl = document.createElement('span');
        lbl.textContent = shortTileLabel(act.tileType, false);
        opt.append(s, lbl);
        opt.onclick = () => executeSelfAction(act.type, act.tileType);
        chiBox.append(opt);
      }
    });
    $('playerHand')?.addEventListener('click', e => {
      if (!e.target.closest('.tile-btn') && (selectedTileUid != null || riichiArmed)) {
        selectedTileUid = null;
        riichiArmed = false;
        renderAll();
      }
    });

    $('resetScoreBtn')?.addEventListener('click', () => {
      const sp = state.rules.startPts;
      const changed = state.scores.some(v => v !== sp);
      const now = Date.now();
      if (changed && now > resetScoreArmedUntil) {
        resetScoreArmedUntil = now + 3500;
        showToast(t('confirmResetScores'));
        return;
      }
      resetScoreArmedUntil = 0;
      prefs.scoresSolo = [sp, sp, sp, sp];
      prefs.scoresMulti = [sp, sp, sp, sp];
      state.scores = [sp, sp, sp, sp];
      writeStorageSafe(); renderAll(); showToast(t('scoresReset'));
    });

    $('puzzleBtn')?.addEventListener('click', openPuzzleDialog);
    $('puzzleHintBtn')?.addEventListener('click', () => {
      const pz = C.PUZZLES.find(p => p.id === state.puzzleId);
      if (pz) showToast(t('puzzleHintMsg', { tiles: pz.bestDiscards.join(', ') }));
    });

    $('ioBtn')?.addEventListener('click', () => {
      $('ioTextarea').value = state && state.phase !== 'opening' ? C.exportRecordText(state) : '';
      $('ioStatus').textContent = '';
      $('ioDialog').showModal();
    });
    $('ioCopyBtn')?.addEventListener('click', () => copyText($('ioTextarea').value));
    $('ioDownloadBtn')?.addEventListener('click', () => {
      const blob = new Blob([$('ioTextarea').value], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.setAttribute('href', url); a.download = 'riichi-mahjong-record.txt'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    $('ioImportBtn')?.addEventListener('click', () => {
      const imp = C.importRecordText($('ioTextarea').value);
      if (!imp.ok) { $('ioStatus').textContent = t('ioError'); return; }
      cancelPendingTimers();
      state = imp.state; resultDismissed = false; viewingSeat = 0; selectedTileUid = null; hintedTileUid = null; riichiArmed = false;
      // Never carry the previous discard overlay into an imported position.
      lastVisualRoundKey = '';
      syncVisualCuesFromState();
      $('ioStatus').textContent = t('ioLoaded');
      $('ioDialog').close();
      renderAll();
      scheduleAITurn();
    });

    $('shareCopyLinkBtn')?.addEventListener('click', () => {
      const url = $('shareUrlInput').value;
      copyText(shareSummaryText ? (shareSummaryText + '\n' + url) : url);
    });
    $('shareCopyRecordBtn')?.addEventListener('click', () => copyText(C.exportRecordText(state)));
    $('shareNativeBtn')?.addEventListener('click', () => {
      if (navigator.share) {
        const payload = { title: t('appTitle'), url: $('shareUrlInput').value };
        if (shareSummaryText) payload.text = shareSummaryText;
        navigator.share(payload).catch(() => {});
      }
    });

    document.querySelectorAll('#modeSegRow .seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        if (btn.dataset.mode === 'puzzle') {
          $('modeDialog')?.close();
          openPuzzleDialog();
          return;
        }
        const start = $('points-startPts').value;
        playMode = btn.dataset.mode;
        syncModeDialogUI();
        $('points-startPts').value = start;
        updatePointPreview();
      });
    });
    document.querySelectorAll('#presetSegRow .seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const p = C.RULE_PRESETS[btn.dataset.preset];
        if (!p) return;
        fillPoints(p);
        $('rLength').value = p.length;
        $('rAkaDora').checked = p.akaDora;
        $('rKuitan').checked = p.kuitan;
        $('rHeadBump').checked = p.headBump;
        $('rAbortive').checked = p.abortiveDraws;
        document.querySelectorAll('#presetSegRow .seg-btn').forEach(b => b.classList.toggle('active', b === btn));
      });
    });
    $('applyModeBtn')?.addEventListener('click', applyModeDialog);
    $('createRoomBtn')?.addEventListener('click', () => startP2P('create'));
    $('joinRoomBtn')?.addEventListener('click', () => startP2P('join'));
    $('spectateBtn')?.addEventListener('click', () => startP2P('spectate'));
    if ($('p2pInviteBtn')) {
      $('p2pInviteBtn').addEventListener('click', () => {
        $('modeDialog')?.close();
        openShareDialog({ fromResult: false });
      });
    }
    $('leaveToAiBtn')?.addEventListener('click', () => { cancelPendingTimers(); closeP2P(); playMode = 'solo'; renderModeBadge(); scheduleAITurn(); });
    $('disconnectBtn')?.addEventListener('click', () => { cancelPendingTimers(); closeP2P(); playMode = 'solo'; renderModeBadge(); });

    $('curtainRevealBtn')?.addEventListener('click', () => { $('passCurtain').hidden = true; renderAll(); });

    document.querySelectorAll('.tab-btn').forEach(btn => btn.addEventListener('click', () => setMobileTab(btn.dataset.tabTarget)));
    document.querySelectorAll('.side-tab-btn').forEach(btn => btn.addEventListener('click', () => setSideTab(btn.dataset.sideTarget)));
    document.querySelectorAll('[data-close]').forEach(btn => btn.addEventListener('click', () => $(btn.dataset.close)?.close()));

    $('fatalResetBtn')?.addEventListener('click', () => { clearStorageSafe(); $('fatalOverlay').hidden = true; startNewHand({ rules: C.DEFAULT_RULES }); });
    $('fatalReloadBtn')?.addEventListener('click', () => { $('fatalOverlay').hidden = true; renderAll(); });

    document.addEventListener('keydown', e => {
      if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const tag = (e.target?.tagName || '').toLowerCase();
        if (tag !== 'input' && tag !== 'textarea' && tag !== 'select') { $('helpDialog').showModal(); }
      }
      if (e.key === 'Escape') {
        document.querySelectorAll('dialog[open]').forEach(d => d.close());
        const ov = $('roundResult');
        if (ov && !ov.hidden) { resultDismissed = true; ov.hidden = true; }
      }
    });

    window.addEventListener('resize', () => { if (state) renderSelfZone(); });
    window.addEventListener('pagehide', cleanup);
    window.addEventListener('error', ev => showFatal(ev.message));
    window.addEventListener('unhandledrejection', ev => showFatal(String(ev.reason || 'Promise rejected')));
  }

  function showFatal(msg) {
    const ov = $('fatalOverlay'); if (!ov) return;
    $('fatalMsg').textContent = String(msg || '');
    ov.hidden = false;
  }

  async function copyText(text) {
    try {
      await copyWithFallback(text);
      showToast(t('copied'));
    } catch { showToast(t('copyFailed')); }
  }

  // Expose safe reload check for site.js manual update flow
  window.rmjCanReload = () => !state || state.phase === 'ended' || state.log.length <= 1;

  // Read-only inspection API for E2E (zero cheating hooks)
  window.RmjApp = {
    getState: () => ({
      phase: state?.phase,
      room: p2pRoomCode,
      dealerSeat: state?.dealerSeat,
      opening: state?.opening ? { ...state.opening, dice: state.opening.dice.slice() } : null,
      roller: state?.phase === 'opening' ? rollerSeat() : null,
      p2pSeat,
      p2pRole,
      seatTypes: seatTypes.slice(),
      wallArrayLen: state?.wall?.length || 0,
      uraMaskedCount: state?.deadWall?.uraInd ? state.deadWall.uraInd.filter(u => u >= 0).length : 0,
      ownValidTileCount: state?.players[viewingSeat]?.hand.filter(u => u >= 0).length || 0,
      otherConcealedNonMaskedCount: state ? state.players.reduce((acc, p, idx) => acc + (idx === viewingSeat ? 0 : p.hand.filter(u => u >= 0).length), 0) : 0
    })
  };

  // ---- Boot ----
  function boot() {
    applyThemeAndIndex();
    bindEvents();

    // Parse URL hash deep links (#rules=... / #puzzle=... / #seed=...)
    const hash = location.hash.replace(/^#/, '');
    const params = new URLSearchParams(hash);
    if (params.get('rules')) prefs.rules = C.decodeRules(params.get('rules'));
    const pzId = params.get('puzzle');
    const seedParam = params.get('seed');
    const seed = seedParam != null && /^\d+$/.test(seedParam) ? Number(seedParam) : undefined;
    if (pzId) state = C.createPuzzleState(pzId, prefs.rules);
    else {
      const initOpts = { rules: prefs.rules };
      if (!params.get('rules') && Array.isArray(saved?.scoresSolo) && saved.scoresSolo.length === 4 &&
          C.normalizeRules(saved.rules).startPts === prefs.rules.startPts) {
        initOpts.scores = prefs.scoresSolo.slice();
      }
      if (seed === undefined) {
        initOpts.initialDealerSeat = drawIndex(4);
        initOpts.deferDeal = true;
      } else {
        // Old links with only a seed retain their original seat and wall order.
        initOpts.seed = seed;
        const dealer = params.get('dealer');
        const dice = params.get('dice');
        if (/^[0-3]$/.test(dealer)) initOpts.initialDealerSeat = Number(dealer);
        if (/^[1-6]{2}$/.test(dice)) initOpts.dice = dice.split('').map(Number);
      }
      state = C.createNewHand(initOpts);
    }

    applyLanguage();
    scheduleAITurn();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();

async function copyWithFallback(text) {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // Clipboard access can be unavailable even on a secure origin.
  }
  const active = document.activeElement;
  const field = document.createElement('textarea');
  field.readOnly = true;
  field.value = text;
  field.style.cssText = 'position:fixed;inset:0 auto auto 0;opacity:0;font-size:16px';
  (active?.closest('dialog[open]') || document.body).append(field);
  try {
    field.focus({ preventScroll: true });
    field.select();
    if (!document.execCommand('copy')) throw new Error('Copy unavailable');
  } finally {
    field.remove();
    active?.focus({ preventScroll: true });
  }
}
