/*
 * Gate 6: Real Headless Chrome CDP Dual-Viewport, Dual-Tab P2P, Offline, Chaos & Button Liveness Audit.
 * Uses built-in Node WebSocket + local Edge binary (zero Playwright/CDN install needed).
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { isAllowedPreviewFile } from './preview.mjs';

const CHROME_PATHS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
];
const BROWSER = CHROME_PATHS.find(p => existsSync(p));
if (!BROWSER) throw new Error('No Chromium/Chrome binary found for E2E.');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml'
};

function startStaticServer(rootDir) {
  const server = createServer(async (req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const file = p === '/' ? 'index.html' : p.slice(1);
    if (isAllowedPreviewFile(file)) {
      try {
        const data = await readFile(join(rootDir, file));
        res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(data);
        return;
      } catch { /* fallthrough */ }
    }
    res.writeHead(404).end();
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, url: `http://127.0.0.1:${server.address().port}/` })));
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

const wait = ms => new Promise(r => setTimeout(r, ms));
const rootDir = resolve('.');
const { server, url } = await startStaticServer(rootDir);
const userData = mkdtempSync(join(tmpdir(), 'rmj-edge-'));
const debugPort = 9400 + Math.floor(Math.random() * 400);
const proc = spawn(BROWSER, [
  '--headless=new', '--disable-gpu', '--no-sandbox',
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${userData}`,
  'about:blank'
], { stdio: 'ignore' });

async function getJSON(u) {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(u); if (r.ok) return r.json(); } catch { /* retry */ }
    await wait(150);
  }
  throw new Error('CDP endpoint timeout: ' + u);
}

// Check the actual random start before loading a player-dealer record for discard and layout tests.
async function checkOpening(client) {
  if (process.env.MJ_SHOTS) {
    const { writeFile } = await import('node:fs/promises');
    const shot = await client.send('Page.captureScreenshot', {format:'png'});
    const width = await client.eval('innerWidth');
    await writeFile(join(process.env.MJ_SHOTS,'riichi-'+width+'.png'), Buffer.from(shot.data,'base64'));
  }
  for (let i = 0; i < 80; i++) {
    await client.eval(`(() => {
      const btn = document.getElementById('throwButton');
      if (btn?.getClientRects().length) btn.click();
      if (!document.getElementById('fatalOverlay').hidden) throw Error(document.getElementById('fatalMsg')?.textContent || 'Startup error');
    })()`);
    if (await client.eval(`Boolean(window.RmjApp?.getState().phase && document.querySelector('#playerHand .tile-btn'))`)) break;
    await wait(100);
  }
  const start = await client.eval(`(() => {
    const state = window.RmjApp.getState();
    return { seat: state.dealerSeat, actual: state.handCount, count: document.querySelectorAll('#playerHand .tile-btn').length };
  })()`);
  assert.ok(Number.isInteger(start.seat) && start.seat >= 0 && start.seat < 4);
  if (start.actual != null) assert.equal(start.count, start.actual);
  assert.ok([13, 14].includes(start.count), "Invalid solo hand size");
  if (start.seat === 0) assert.equal(start.count, 14);
}

async function loadDealerRecord(client) {
  await checkOpening(client);
  // Deliberately use a nonzero first dealer and a wall break away from East.
  const prevLang = await client.eval("document.getElementById('language').value");
  const setLang = lang => client.eval(`(() => { const sel=document.getElementById('language'); sel.value='${lang}'; sel.dispatchEvent(new Event('change')); })()`);
  await setLang('zh-TW');
  for (let i = 0; i < 2; i++) {
    const options = { roundIndex: i ? 2 : 6, honba: 2 };
    const g = await client.eval(`(() => {
      const core = window.RmjCore;
      const hand = core.createNewHand({seed:251, dealerSeat:0, initialDealerSeat:2, dice:[2,4], ...${JSON.stringify(options)}});
      const el = id => document.getElementById(id);
      el('ioTextarea').value = core.exportRecordText(hand);
      el('ioImportBtn').click();
      const guide = el('windGuide');
      guide.click();
      const terms = el('pointTerms').textContent;
      el('pointAccept').click();
      return { width:innerWidth, visible:!!guide.offsetWidth, overflow:guide.scrollWidth-guide.clientWidth,
        round:guide.textContent, markers:[...document.querySelectorAll('.seat-break:not([hidden])')].map(b=>[b.id,b.innerText]),
        dice:el('openingInfo').textContent, terms, discard:!!el('discardBtn') };
    })()`);
    assert.ok(g.visible && g.overflow <= 0, JSON.stringify(g));
    assert.deepEqual(g.markers,[['seat1Break','開門']]);
    assert.equal(g.discard,false);
    assert.equal(g.round, i ? '東三局' : '南三局');
    assert.ok(g.terms.includes(i ? '場風＋自風 東 +2翻' : '場風 南 +1翻 · 自風 東 +1翻'),g.terms);
    assert.match(g.terms,/2 本場/);
    if (process.env.MJ_SHOTS) {
      const { writeFile } = await import('node:fs/promises');
      const { data } = await client.send('Page.captureScreenshot', { format: 'png' });
      await writeFile(join(process.env.MJ_SHOTS, 'riichi-guide-' + g.width + '-' + i + '.png'), Buffer.from(data,'base64'));
    }
  }
  await setLang(prevLang);
  // The declared tile remains public even when a remote seat receives no physical IDs.
  const declared = await client.eval(`(() => {
    const core = window.RmjCore;
    const el = id => document.getElementById(id);
    const hand = core.createNewHand({seed:251, dealerSeat:0, initialDealerSeat:0});
    hand.players[1].melds.push({kind:'ankan',tile:8,uids:[32,33,34,35],fromSeat:1});
    hand.log.push({type:'ankan',seat:1,tileType:8});
    const check = st => {
      el('ioTextarea').value = core.exportRecordText(st);
      el('ioImportBtn').click();
      return [...el('seat1Melds').querySelectorAll('svg')].map(node => node.getAttribute('aria-label'));
    };
    const remote = core.sanitizeStateForPlayer(hand,0);
    return [check(hand),check(remote),remote.players[1].melds[0].uids.length];
  })()`);
  const exposedKong = [null,'九萬','九萬',null];
  assert.deepEqual(declared,[exposedKong,exposedKong,0]);
  const dealer = await client.eval(`(() => {
    const core = window.RmjCore;
    const hand = core.createNewHand({ seed: 251, dealerSeat: 0, initialDealerSeat: 0 });
    document.getElementById('ioTextarea').value = core.exportRecordText(hand);
    document.getElementById('ioImportBtn').click();
    return window.RmjApp.getState().dealerSeat;
  })()`);
  assert.equal(dealer, 0, 'Imported dealer must not be redrawn');
  assert.equal(await client.eval("document.querySelectorAll('.seat-break:not([hidden])').length"), 0);
}

async function openTab(targetUrl) {
  const res = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(targetUrl)}`, { method: 'PUT' });
  const info = await res.json();
  const c = new CDPClient(info.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable');
  await c.send('Page.enable');
  await c.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
  await c.send('Page.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
  return { client: c, id: info.id };
}

try {
  await getJSON(`http://127.0.0.1:${debugPort}/json/version`);
  const errors = [];
  function watchErrors(client, label) {
    client.ws.addEventListener('message', ev => {
      const m = JSON.parse(ev.data);
      if (m.method === 'Runtime.exceptionThrown') errors.push(`[${label}] exception: ${m.params?.exceptionDetails?.text}`);
      if (m.method === 'Runtime.consoleAPICalled' && m.params?.type === 'error') errors.push(`[${label}] console.error: ${JSON.stringify(m.params.args)}`);
    });
  }

  if (process.argv.includes('--wins')) {
    const { checkWins } = await import('./test-wins.mjs');
    await checkWins({ url, openTab, watchErrors });
    assert.deepEqual(errors, []);
    console.log('PASS winning tiles, sources, multiple winners and offline results');
  } else if (process.argv.includes('--rivers')) {
    const { checkTable } = await import('./test-rivers.mjs');
    await checkTable({ url, openTab, watchErrors });
    assert.deepEqual(errors, []);
    console.log('PASS live and offline dense rivers, seat marker, claim targets and two-tap discard');
  } else {
    await runStandard(watchErrors, errors);
  }
} finally {
  try { proc.kill(); } catch { /* ignore */ }
  server.closeAllConnections?.();
  server.close();
  try { rmSync(userData, { recursive: true, force: true }); } catch { /* ignore */ }
}

async function runStandard(watchErrors, errors) {
  // 1. Desktop 1280x800 single-page dual-pane + interactions + QR + #ioDialog
  const desk = await openTab(url);
  watchErrors(desk.client, 'desktop');
  await desk.client.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await wait(500);
  await loadDealerRecord(desk.client);

  const dOv = await desk.client.eval(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  assert.ok(dOv <= 0, `Desktop 1280x800 horizontal overflow: ${dOv}px`);

  // Verify desktop >=960px full-height left table with topbar tucked inside right sidebar
  const deskLayout = await desk.client.eval(`(() => {
    const t = document.querySelector('.pane-table').getBoundingClientRect();
    const h = document.querySelector('.topbar').getBoundingClientRect();
    const s = document.querySelector('.pane-side').getBoundingClientRect();
    return { tTop: t.top, tLeft: t.left, tRight: t.right, tBottom: t.bottom, tH: t.height, tW: t.width, hTop: h.top, hLeft: h.left, hW: h.width, hH: h.height, sTop: s.top, sBottom: s.bottom, sH: s.height, vw: window.innerWidth, vh: window.innerHeight };
  })()`);
  assert.ok(Math.abs(deskLayout.tTop - deskLayout.hTop) <= 2, `Left table top (${deskLayout.tTop}) must align with right topbar top (${deskLayout.hTop})`);
  assert.ok(deskLayout.hLeft >= deskLayout.tRight - 1, `Topbar (${deskLayout.hLeft}) must sit in right column beside table (${deskLayout.tRight})`);
  assert.ok(deskLayout.hW >= 304 && deskLayout.hW <= 348, `Right sidebar width unexpected: ${deskLayout.hW}`);
  assert.ok(deskLayout.tBottom >= deskLayout.sBottom - 2, `Left table bottom (${deskLayout.tBottom}) must match sidebar bottom (${deskLayout.sBottom})`);
  assert.ok(deskLayout.tH >= deskLayout.vh - 30, `Left table must fill full viewport height: ${deskLayout.tH} vs ${deskLayout.vh}`);

  // Verify compass seat label includes player's wind in English
  await desk.client.eval(`(() => { const s = document.getElementById('language'); s.value = 'en'; s.dispatchEvent(new Event('change')); })()`);
  await wait(120);
  assert.equal(await desk.client.eval(`document.getElementById('seat0Name').textContent`), 'East (You)');
  assert.equal(await desk.client.eval(`document.querySelector('#scoreboardGrid .sb-name').textContent`), 'East (You)');

  // Hit-test check on visible tile button
  const deskHit = await desk.client.eval(`(() => {
    const btn = document.querySelector('#playerHand .tile-btn');
    const r = btn.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height * 0.75;
    const hit = document.elementFromPoint(x, y);
    return { ok: hit === btn || btn.contains(hit), x, y, r: { l: r.left, t: r.top, w: r.width, h: r.height, b: r.bottom }, vh: window.innerHeight, vw: window.innerWidth, hitTag: hit?.tagName, hitCls: hit?.className, feltB: document.querySelector('.table-felt').getBoundingClientRect().bottom };
  })()`);
  assert.ok(deskHit.ok, `Desktop tile hit-test blocked: ${JSON.stringify(deskHit)}`);

  // Verify 14 tiles rendered + 5 dora indicator slots + pure SVG
  const handCount = await desk.client.eval(`document.querySelectorAll('#playerHand .tile-btn').length`);
  assert.equal(handCount, 14, `Expected 14 initial tiles, got ${handCount}`);
  const doraCount = await desk.client.eval(`document.querySelectorAll('#doraTiles svg').length`);
  assert.equal(doraCount, 5, 'Expected 5 dora slots');

  // Switch language to zh-TW and verify title + compass seat label + no overflow
  await desk.client.eval(`(() => { const s = document.getElementById('language'); s.value = 'zh-TW'; s.dispatchEvent(new Event('change')); })()`);
  await wait(150);
  assert.equal(await desk.client.eval(`document.getElementById('appTitle').textContent`), '日本立直麻將');
  assert.equal(await desk.client.eval(`document.getElementById('seat0Name').textContent`), '東家（你）');
  assert.equal(await desk.client.eval(`document.querySelector('#scoreboardGrid .sb-name').textContent`), '東家（你）');

  // Two-tap discard flow + river tile highlight check
  await desk.client.eval(`document.querySelectorAll('#playerHand .tile-btn')[0].click();`);
  await wait(80);
  assert.equal(await desk.client.eval(`document.querySelectorAll('#playerHand .tile-btn.selected').length`), 1);
  await desk.client.eval(`document.querySelector('#playerHand .tile-btn.selected').click();`);
  await wait(200);
  assert.ok(await desk.client.eval(`document.querySelectorAll('#river0 .river-tile').length`) >= 1, 'Discard must appear in river0');

  // Undo & Forward
  await desk.client.eval(`document.getElementById('undoBtn').click();`);
  await wait(120);
  assert.equal(await desk.client.eval(`document.querySelectorAll('#playerHand .tile-btn').length`), 14, 'Undo restores 14 tiles');
  await desk.client.eval(`document.getElementById('redoBtn').click();`);
  await wait(120);

  // ◎ Eval toggle & clickable status pill button (no false affordance)
  assert.equal(await desk.client.eval(`document.getElementById('evalStatusTag').tagName`), 'BUTTON', '#evalStatusTag must be a <button>');
  await desk.client.eval(`document.getElementById('evalToggleBtn').click();`);
  await wait(120);
  assert.equal(await desk.client.eval(`document.getElementById('evalStatusTag').classList.contains('on')`), true);
  assert.equal(await desk.client.eval(`document.getElementById('evalStatusTag').getAttribute('aria-pressed')`), 'true');
  await desk.client.eval(`document.getElementById('evalStatusTag').click();`);
  await wait(120);
  assert.equal(await desk.client.eval(`document.getElementById('evalStatusTag').classList.contains('on')`), false, 'Clicking #evalStatusTag must turn Eval OFF');
  assert.equal(await desk.client.eval(`document.getElementById('evalStatusTag').getAttribute('aria-pressed')`), 'false');
  await desk.client.eval(`document.getElementById('evalStatusTag').click();`);
  await wait(120);
  assert.equal(await desk.client.eval(`document.getElementById('evalStatusTag').classList.contains('on')`), true, 'Clicking #evalStatusTag must turn Eval ON');

  // Share QR SVG rendering check
  await desk.client.eval(`document.getElementById('shareBtn').click();`);
  await wait(150);
  const qrBox = await desk.client.eval(`(() => { const svg = document.querySelector('#shareQrBox svg'); if (!svg) return null; const r = svg.getBoundingClientRect(); return { w: r.width, h: r.height }; })()`);
  assert.ok(qrBox && qrBox.w >= 100 && qrBox.h >= 100, `QR SVG missing or hidden: ${JSON.stringify(qrBox)}`);
  await desk.client.eval(`document.getElementById('shareDialog').close();`);

  // #ioDialog export & paste restore
  await desk.client.eval(`document.getElementById('ioBtn').click();`);
  await wait(120);
  const recTxt = await desk.client.eval(`document.getElementById('ioTextarea').value`);
  assert.match(recTxt, /^RIICHI-MAHJONG-RECORD v1\n/);
  await desk.client.eval(`document.getElementById('ioImportBtn').click();`);
  await wait(120);
  assert.equal(await desk.client.eval(`document.getElementById('ioDialog').open`), false);

  // Result modal × close button check (using real #ioDialog import of ended draw record)
  const endedRec = (() => {
    const [hdr, body] = recTxt.split('\n');
    const obj = JSON.parse(body);
    obj.phase = 'ended';
    obj.result = { type: 'draw', reason: 'exhaustive', tenpaiSeats: [0], deltas: [3000, -1000, -1000, -1000] };
    return hdr + '\n' + JSON.stringify(obj);
  })();
  await desk.client.eval(`document.getElementById('ioBtn').click();`);
  await wait(80);
  await desk.client.eval(`document.getElementById('ioTextarea').value = ${JSON.stringify(endedRec)}; document.getElementById('ioImportBtn').click();`);
  await wait(150);
  assert.equal(await desk.client.eval(`document.getElementById('roundResult').hidden`), false, '#roundResult must show on ended hand');
  assert.ok(await desk.client.eval(`document.getElementById('resultScores').textContent.includes('東家（你）')`), 'Result scores must show East wind + You');
  await desk.client.eval(`document.getElementById('resultCloseBtn').click();`);
  await wait(100);
  assert.equal(await desk.client.eval(`document.getElementById('roundResult').hidden`), true, '#resultCloseBtn must close #roundResult');
  // Trigger a re-render via #evalStatusTag and ensure dismissed modal stays closed
  await desk.client.eval(`document.getElementById('evalStatusTag').click();`);
  await wait(100);
  assert.equal(await desk.client.eval(`document.getElementById('roundResult').hidden`), true, 'Dismissed #roundResult must stay hidden across re-render');

  // Mode, Puzzle, Help dialog liveness checks
  for (const [openId, dlgId] of [['modeBtn', 'modeDialog'], ['puzzleBtn', 'puzzleDialog'], ['help', 'helpDialog']]) {
    await desk.client.eval(`document.getElementById('${openId}').click();`);
    await wait(100);
    assert.equal(await desk.client.eval(`document.getElementById('${dlgId}').open`), true, `${dlgId} did not open`);
    await desk.client.eval(`document.getElementById('${dlgId}').close();`);
  }

  // Verify Online Lobby lives inside Mode menu and not on solo home screen
  const lobbyCheck = await desk.client.eval(`(() => {
    const homeP2P = [...document.querySelectorAll('.topbar button, .side-toolbar button')].some(b => /p2p|連線/i.test(b.textContent || ''));
    document.getElementById('modeBtn').click();
    const title = document.querySelector('#p2pLobbyBox .p2p-lobby-title')?.textContent || '';
    document.querySelector('#modeSegRow [data-mode="p2p"]').click();
    const vis = !document.getElementById('p2pLobbyBox').hidden;
    document.getElementById('modeDialog').close();
    return { homeP2P, title, vis };
  })()`);
  assert.equal(lobbyCheck.homeP2P, false, 'Solo screen must not expose P2P button outside Mode menu');
  assert.ok(lobbyCheck.title.includes('連線大廳'), 'Mode dialog P2P box must have Online Lobby heading');
  assert.equal(lobbyCheck.vis, true, 'Online Lobby must open when P2P mode is selected');

  // Verify R163 eye-care shell theme swatches + dark-mode tracker separation + custom color contrast
  await desk.client.eval(`document.getElementById('sideTabTracker').click(); document.getElementById('help').click();`);
  await wait(120);
  const darkCheck = await desk.client.eval(`(() => {
    document.querySelector('#helpShellSwatches [data-swatch="pineDark"]').click();
    const cs = getComputedStyle(document.documentElement);
    const cellBg = getComputedStyle(document.querySelector('#tileMatrix .tm-cell')).backgroundColor;
    const tileRectFill = document.querySelector('#playerHand svg.mj-svg rect')?.getAttribute('fill');
    return { shell: document.documentElement.dataset.shell, tone: document.documentElement.dataset.themeTone, bg: cs.getPropertyValue('--bg').trim(), cellBg, tileRectFill };
  })()`);
  assert.equal(darkCheck.shell, 'pineDark');
  assert.equal(darkCheck.tone, 'dark');
  assert.equal(darkCheck.bg, '#17211d');
  assert.notEqual(darkCheck.cellBg, 'rgb(255, 255, 255)', 'Dark mode 34-tile tracker cell must not stay pure white');
  assert.ok(darkCheck.tileRectFill && darkCheck.tileRectFill !== '#17211d', 'Mahjong tile face must remain light high-contrast');
  await desk.client.eval(`(() => {
    const inp = document.getElementById('helpShellColor');
    inp.value = '#334433';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const customTone = await desk.client.eval(`({ shell: document.documentElement.dataset.shell, tone: document.documentElement.dataset.themeTone })`);
  assert.equal(customTone.shell, 'custom');
  assert.equal(customTone.tone, 'dark');
  await desk.client.eval(`document.querySelector('#helpShellSwatches [data-swatch="warm"]').click(); document.getElementById('helpDialog').close();`);

  // Corrupted storage fault tolerance check
  await desk.client.eval(`window.localStorage.setItem('riichi-mahjong:state:v1', '{BAD-JSON');`);
  await desk.client.send('Page.reload', {});
  await wait(400);
  await checkOpening(desk.client);

  // Extreme locales: de & ar (RTL) zero overflow
  for (const lang of ['de', 'ar']) {
    await desk.client.eval(`(() => { const s = document.getElementById('language'); s.value = '${lang}'; s.dispatchEvent(new Event('change')); })()`);
    await wait(150);
    const ov = await desk.client.eval(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
    assert.ok(ov <= 0, `Desktop ${lang} overflow: ${ov}px`);
    if (lang === 'ar') assert.equal(await desk.client.eval(`document.documentElement.dir`), 'rtl');
  }

  // 2. Mobile 390x844 full-viewport + 2-row hand + 4 tabs zero overflow
  const mob = await openTab(url);
  watchErrors(mob.client, 'mobile');
  await mob.client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await wait(400);
  await loadDealerRecord(mob.client);
  assert.equal(await mob.client.eval(`document.querySelectorAll('#playerHand .hand-row').length`), 2, 'Mobile must render 2-row hand');
  const mobHit = await mob.client.eval(`(() => {
    const btn = document.querySelector('#playerHand .tile-btn');
    const r = btn.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height * 0.75);
    return { ok: hit === btn || btn.contains(hit), hitTag: hit?.tagName, hitCls: hit?.className };
  })()`);
  assert.ok(mobHit.ok, `Mobile tile hit-test blocked: ${JSON.stringify(mobHit)}`);
  for (const tabBtn of ['tabTable', 'tabTracker', 'tabRecord', 'tabEval', 'tabTable']) {
    await mob.client.eval(`document.getElementById('${tabBtn}').click();`);
    await wait(100);
    const mOv = await mob.client.eval(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
    assert.ok(mOv <= 0, `Mobile 390x844 ${tabBtn} overflow: ${mOv}px`);
  }

  // 3. Offline single-file HTML opened via file://
  const offlineUrl = pathToFileURL(join(rootDir, 'offline.html')).href;
  const off = await openTab(offlineUrl);
  watchErrors(off.client, 'offline');
  await off.client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await wait(400);
  await loadDealerRecord(off.client);
  assert.equal(await off.client.eval(`document.querySelectorAll('#playerHand .tile-btn').length`), 14, 'offline.html must deal 14 tiles via file://');
  assert.ok(await off.client.eval(`document.getElementById('moreApps')?.href.includes('webApps')`), 'R042 link retained in offline.html');

  // 4. Multi-tab BroadcastChannel P2P sync, dynamic seats & zero-leak privacy test
  const t1 = await openTab(url);
  const t2 = await openTab(url);
  const t3 = await openTab(url);
  const t4 = await openTab(url);
  watchErrors(t1.client, 'p2p-host');
  watchErrors(t2.client, 'p2p-guest1');
  watchErrors(t3.client, 'p2p-guest2');
  watchErrors(t4.client, 'p2p-spec');
  await wait(400);
  await t1.client.eval(`document.getElementById('modeBtn').click(); document.querySelector('#modeSegRow [data-mode="p2p"]').click(); document.getElementById('p2pTransportSelect').value = 'local'; document.getElementById('createRoomBtn').click();`);
  await wait(250);
  const roomTxt = await t1.client.eval(`document.getElementById('p2pRoomInfo').textContent`);
  const codeMatch = roomTxt.match(/\b([A-HJ-NP-Z2-9]{4})\b/);
  assert.ok(codeMatch, 'Host room code missing: ' + roomTxt);
  await t2.client.eval(`document.getElementById('modeBtn').click(); document.querySelector('#modeSegRow [data-mode="p2p"]').click(); document.getElementById('p2pTransportSelect').value = 'local'; document.getElementById('joinRoomInput').value = '${codeMatch[1]}'; document.getElementById('joinRoomBtn').click();`);
  let verifiedBadge = false;
  for (let i = 0; i < 20; i++) {
    await wait(250);
    const txt = await t1.client.eval(`document.getElementById('cryptoBadge').textContent || ''`);
    if (txt.includes('136')) { verifiedBadge = true; break; }
  }
  assert.ok(verifiedBadge, 'Host SRA-136 proof badge must verify on join');
  await t3.client.eval(`document.getElementById('modeBtn').click(); document.querySelector('#modeSegRow [data-mode="p2p"]').click(); document.getElementById('p2pTransportSelect').value = 'local'; document.getElementById('joinRoomInput').value = '${codeMatch[1]}'; document.getElementById('joinRoomBtn').click();`);
  await wait(450);
  await t4.client.eval(`document.getElementById('modeBtn').click(); document.querySelector('#modeSegRow [data-mode="p2p"]').click(); document.getElementById('p2pTransportSelect').value = 'local'; document.getElementById('joinRoomInput').value = '${codeMatch[1]}'; document.getElementById('spectateBtn').click();`);
  await wait(500);
  const extra = await openTab(url + '?lang=en');
  watchErrors(extra.client, 'fourth-seat');
  await wait(500);
  await extra.client.eval(`document.getElementById('modeBtn').click(); document.querySelector('#modeSegRow [data-mode="p2p"]').click(); document.getElementById('p2pTransportSelect').value = 'local'; document.getElementById('joinRoomInput').value = '${codeMatch[1]}'; document.getElementById('joinRoomBtn').click();`);
  await wait(550);
  const tables = [t1,t2,t3,extra,t4].map(tab=>tab.client);
  const observe = () => Promise.all(tables.map(c => c.eval('window.RmjApp.getState()')));
  const lobby = await observe();
  assert.ok(lobby.every(s=>s.phase==='opening' && !s.ownValidTileCount && !s.opening), JSON.stringify(lobby));
  // A spectator leaving before the first throw must not deal from a masked wall.
  const leaver = await openTab(url + '?lang=en');
  watchErrors(leaver.client, 'leave-before-roll');
  await wait(500);
  await leaver.client.eval(`document.getElementById('modeBtn').click(); document.querySelector('#modeSegRow [data-mode="p2p"]').click(); document.getElementById('p2pTransportSelect').value = 'local'; document.getElementById('joinRoomInput').value = '${codeMatch[1]}'; document.getElementById('spectateBtn').click();`);
  const readLeaver = () => leaver.client.eval('window.RmjApp.getState()');
  for (let i = 0; i < 30 && (await readLeaver()).wallArrayLen; i++) await wait(100);
  assert.equal((await readLeaver()).wallArrayLen, 0);
  await leaver.client.eval("document.getElementById('disconnectBtn').click()");
  await wait(100);
  assert.equal((await readLeaver()).wallArrayLen, 122);
  leaver.client.close();
  await tables[0].eval("document.getElementById('roomBegin').click()");
  for (let turn=0; turn<1; turn++) {
    await wait(350);
    const before = await observe();
    const actor = before.findIndex(s=>s.p2pRole !== 'spectator' && s.p2pSeat === before[0].roller);
    assert.ok(actor >= 0);
    for (const [i,c] of tables.entries()) {
      const canRoll = await c.eval(`(() => {
        const el=document.getElementById('throwButton'), r=el.getBoundingClientRect();
        return !el.hidden && document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===el;
      })()`);
      assert.equal(canRoll, i===actor, 'Only the designated player can throw, seat '+i+' turn '+turn);
    }
    await tables[actor].eval("document.getElementById('throwButton').click()");
    await wait(420);
    const roll = await observe();
    for (const st of roll) {
      assert.deepEqual(st.opening,roll[0].opening);
      assert.equal(st.ownValidTileCount,0);
    }

  }
  for (let i=0; i<60 && (await observe()).some(s=>s.phase==='opening'); ++i) await wait(100);
  const all = await observe();
  for (const [i, c] of tables.entries()) {
    const g = await c.eval(`(() => {
      const el = document.getElementById('windGuide');
      return { markers: [...document.querySelectorAll('.seat-break:not([hidden])')].map(m=>m.id),
        visible: !!el.offsetWidth, details: el.dataset.details };
    })()`);
    assert.ok(g.visible);
    const seat = i === 0 || i === 4 ? 0 : all[i].p2pSeat;
    assert.deepEqual(g.markers, ['seat' + ((all[0].opening.side - seat + 4) % 4) + 'Break']);
    if (i < 4) {
      const rank = (seat - all[0].dealerSeat + 4) % 4;
      assert.ok(['ESWN'[rank], '東南西北'[rank]].some(w => g.details.includes(' ' + w + ' +')),g.details);
    } else assert.doesNotMatch(g.details,/Seat|門風|自風/);
  }
  for (const st of all) {
    assert.notEqual(st.phase,'opening');
    assert.deepEqual(st.opening,all[0].opening);
    assert.equal(st.opening.dice.length,2);
  }
  assert.equal(all[3].ownValidTileCount,13+Number(all[3].dealerSeat===all[3].p2pSeat));
  assert.equal(all[3].otherConcealedNonMaskedCount,0);
  assert.equal(all[3].wallArrayLen,0);
  extra.client.close();
  const hSt = await t1.client.eval(`window.RmjApp.getState()`);
  const g1St = await t2.client.eval(`window.RmjApp.getState()`);
  const g2St = await t3.client.eval(`window.RmjApp.getState()`);
  const spSt = await t4.client.eval(`window.RmjApp.getState()`);
  const drawnSeats = [0, g1St.p2pSeat, g2St.p2pSeat, all[3].p2pSeat];
  assert.equal(new Set(drawnSeats).size, 4, 'Four distinct human seats');
  assert.ok(drawnSeats.every(n => Number.isInteger(n) && n >= 0 && n < 4));
  assert.deepEqual(hSt.seatTypes, [0, 1, 2, 3].map(n => drawnSeats.includes(n) ? 'human' : 'ai'));
  assert.ok(g1St.ownValidTileCount >= 13, 'Guest 1 must see own hand');
  assert.ok(g2St.ownValidTileCount >= 13, 'Guest 2 must see own hand');
  assert.equal(g1St.otherConcealedNonMaskedCount, 0, 'Guest 1 must NEVER receive other players concealed tiles');
  assert.equal(g2St.otherConcealedNonMaskedCount, 0, 'Guest 2 must NEVER receive other players concealed tiles');
  assert.equal(g1St.wallArrayLen, 0, 'Guest 1 must NEVER receive wall tiles');
  assert.equal(g2St.wallArrayLen, 0, 'Guest 2 must NEVER receive wall tiles');
  assert.equal(g1St.uraMaskedCount, 0, 'Guest 1 must NEVER receive ura dora');
  assert.equal(g2St.uraMaskedCount, 0, 'Guest 2 must NEVER receive ura dora');
  assert.equal(spSt.p2pRole, 'spectator');
  assert.equal(spSt.ownValidTileCount, 0, 'Spectator must NEVER receive any concealed hand tiles');
  assert.equal(spSt.otherConcealedNonMaskedCount, 0, 'Spectator must NEVER receive other concealed tiles');
  assert.equal(spSt.wallArrayLen, 0, 'Spectator must NEVER receive wall tiles');

  assert.equal(errors.length, 0, 'Runtime errors detected:\n' + errors.join('\n'));
  console.log('PASS Gate 6 (Headless Chrome E2E): 1280x800 OK, 390x844 2-row/4-tabs 0px OK, QR SVG OK, #ioDialog OK, corrupt-storage OK, de/ar RTL OK, BroadcastChannel P2P 5-tab SRA-136 privacy OK, offline file:// OK, 0 errors');
  desk.client.close(); mob.client.close(); off.client.close(); t1.client.close(); t2.client.close(); t3.client.close(); t4.client.close();
}
