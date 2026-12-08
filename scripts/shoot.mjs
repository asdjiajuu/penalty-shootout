// Headless-browser playthrough for Penalty Shootout.
// Drives the real game in headless Chrome over CDP (Node built-in WebSocket),
// plays real shots with synthetic mouse events, and takes 4 screenshots.
// Run: node scripts/shoot.mjs
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';

const CHROME = '/opt/meta-chromium/chrome';
const GAME_URL = 'file:///home/hatch/workspace/makefun/penalty-shootout-entry/out/index.html?debug';
const OUT = '/home/hatch/workspace/makefun/penalty-shootout-entry/screenshots';
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];

async function getJson(path) {
  for (let i = 0; i < 50; i++) {
    try {
      const res = await fetch('http://127.0.0.1:9223' + path);
      if (res.ok) return await res.json();
    } catch (e) { /* not up yet */ }
    await sleep(200);
  }
  throw new Error('CDP did not come up: ' + path);
}

const chrome = spawn(CHROME, [
  '--headless=new', '--remote-debugging-port=9223', '--no-sandbox',
  '--disable-gpu', '--no-first-run', '--disable-extensions',
  '--window-size=1280,800', '--user-data-dir=/tmp/chrome-penalty-shootout',
  '--hatch-webgl-allowed-domains-file=/tmp/webgl-policy.txt',
  '--hatch-webgl-allowed-domains-sha256=8097045f0459c96c4cdc76e3a1af4e0f43f640b4b59c43d6db35e3641c0264c6',
  '--autoplay-policy=no-user-gesture-required', 'about:blank'
], { stdio: 'ignore' });

let ws;
let nextId = 1;
const pending = new Map();
let state = null;

async function main() {
  try {
    await getJson('/json/version');
    const targets = await getJson('/json/list');
    const page = targets.find((t) => t.type === 'page');
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
      if (msg.method === 'Runtime.exceptionThrown') {
        errors.push('EXCEPTION: ' + JSON.stringify(msg.params.exceptionDetails).slice(0, 500));
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        errors.push('CONSOLE ERROR: ' + JSON.stringify(msg.params.args).slice(0, 500));
      }
    };
    const send = (method, params) => new Promise((res) => {
      const id = nextId++;
      pending.set(id, res);
      ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
    const evaljs = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
      if (r.result && r.result.exceptionDetails) throw new Error('page JS error: ' + JSON.stringify(r.result.exceptionDetails).slice(0, 400));
      return r.result && r.result.result ? r.result.result.value : undefined;
    };
    const shot = async (name) => {
      const r = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(OUT + '/' + name, Buffer.from(r.result.data, 'base64'));
      console.log('saved ' + name);
    };
    const waitFor = async (expr, timeoutMs, label) => {
      const t0 = Date.now();
      while (Date.now() - t0 < timeoutMs) {
        if (await evaljs(expr)) return true;
        await sleep(100);
      }
      throw new Error('timeout waiting for: ' + label);
    };

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Page.navigate', { url: GAME_URL });
    await sleep(1200);

    // Install an in-page helper that fires real mouse events on the canvas.
    await evaljs(`window.__fire = function (type, cx, cy) {
      var c = document.getElementById('game');
      var r = c.getBoundingClientRect();
      var x = r.left + cx * r.width / 960, y = r.top + cy * r.height / 600;
      var target = (type === 'mouseup') ? window : c;
      target.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true }));
      return true;
    };`);
    const st = async () => evaljs(`window.__penaltyDebug ? window.__penaltyDebug.state() : null`);
    state = await st();
    console.log('initial state:', JSON.stringify(state));
    if (!state || state.screen !== 'menu') throw new Error('expected menu screen, got ' + JSON.stringify(state));
    await shot('shot-1-menu.png');

    // 1. Real CDP mouse click on KICK OFF (tests the real input path).
    const rect = await evaljs(`(() => { var r = document.getElementById('game').getBoundingClientRect(); return { left: r.left, top: r.top, w: r.width, h: r.height }; })()`);
    const px = rect.left + 480 * rect.w / 960;
    const py = rect.top + 423 * rect.h / 600;
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: px, y: py, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: px, y: py, button: 'left', clickCount: 1 });
    await waitFor(`window.__penaltyDebug.state().screen === 'shoot'`, 3000, 'shoot screen after KICK OFF');
    console.log('KICK OFF clicked (real CDP event) -> shoot screen OK');

    // 2. Play rounds until we see a GOAL! banner; screenshot it.
    let goalShot = false;
    for (let round = 1; round <= 8 && !goalShot; round++) {
      await waitFor(`window.__penaltyDebug.state().screen === 'shoot'`, 8000, 'shoot screen round ' + round);
      // Aim top corner, charge ~500ms, release.
      await evaljs(`window.__fire('mousemove', 600, 98)`);
      await evaljs(`window.__fire('mousedown', 600, 98)`);
      await sleep(500);
      if (round === 1) await shot('shot-2-play.png'); // charging: crosshair + power meter
      await evaljs(`window.__fire('mouseup', 600, 98)`);
      await waitFor(`window.__penaltyDebug.state().screen === 'banner'`, 4000, 'banner after shot ' + round);
      const banner = await evaljs(`window.__penaltyDebug.G.banner`);
      console.log('round ' + round + ' shot banner: ' + banner);
      if (banner === 'GOAL!') { await shot('shot-3-goal.png'); goalShot = true; }
      // Complete the keep phase to get back to shooting.
      await waitFor(`window.__penaltyDebug.state().screen === 'keepTele'`, 8000, 'keepTele round ' + round);
      const tele = await evaljs(`window.__penaltyDebug.G.tele ? window.__penaltyDebug.G.tele.aim : null`);
      if (tele) {
        const kx = 480 + tele.x * 150, ky = 178 - tele.y * 100;
        await evaljs(`window.__fire('mousemove', ${kx}, ${ky})`);
      }
      await waitFor(`window.__penaltyDebug.state().screen === 'banner'`, 5000, 'banner after keep ' + round);
      const kbanner = await evaljs(`window.__penaltyDebug.G.banner`);
      console.log('round ' + round + ' keep banner: ' + kbanner);
      const s2 = await st();
      if (s2.screen === 'over') break;
    }
    if (!goalShot) throw new Error('no GOAL! banner in 8 rounds');

    // 3. Full-time screen via the debug hook.
    await evaljs(`window.__penaltyDebug.skipToFullTime(true)`);
    await sleep(900);
    state = await st();
    console.log('full-time state:', JSON.stringify(state));
    if (state.screen !== 'over') throw new Error('expected over screen, got ' + state.screen);
    await shot('shot-4-fulltime.png');

    console.log('page errors: ' + (errors.length ? errors.join(' | ') : 'none'));
    if (errors.length) throw new Error('page errors seen during playthrough');
    console.log('PLAYTHROUGH OK: menu -> shoot -> GOAL banner -> keep -> full-time');
  } finally {
    if (ws) ws.close();
    chrome.kill();
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error('PLAYTHROUGH FAILED:', e.message); if (errors.length) console.error(errors.join('\n')); chrome.kill(); process.exit(1); });
