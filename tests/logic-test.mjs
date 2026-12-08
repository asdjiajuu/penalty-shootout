// Logic tests for Penalty Shootout.
// Loads the ACTUAL <script> from the built out/index.html into a vm with
// stubbed DOM globals, then exercises the pure match engine.
// Run: node tests/logic-test.mjs   (from the repo root; builds first if needed)
import { readFileSync, existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import vm from 'node:vm';
import assert from 'node:assert/strict';

if (!existsSync('out/index.html')) execSync('node main.ts', { stdio: 'inherit' });
const html = readFileSync('out/index.html', 'utf8');
const m = html.match(/<script>([\s\S]*)<\/script>/);
assert.ok(m, 'index.html must contain an inline <script>');
const scriptSrc = m[1];

// ---- DOM stubs ----
const ctxProxy = new Proxy({}, {
  get(_t, p) {
    if (p === 'createLinearGradient' || p === 'createRadialGradient') {
      return () => ({ addColorStop() {} });
    }
    if (typeof p === 'string') return () => {};
    return undefined;
  },
  set() { return true; }
});
const canvasStub = {
  getContext: () => ctxProxy,
  addEventListener() {},
  getBoundingClientRect: () => ({ left: 0, top: 0, width: 960, height: 600 })
};
const buttonStub = { addEventListener() {}, textContent: 'SOUND: ON' };
const sandbox = {
  console,
  setTimeout: (fn) => 0,
  clearTimeout: () => {},
  requestAnimationFrame: () => 0,
  performance: { now: () => 1000 },
  location: { search: '' },
  Math, JSON, Array, Object, Number, String, Boolean, Error, parseInt, parseFloat, isNaN,
  document: {
    getElementById: (id) => (id === 'game' ? canvasStub : buttonStub)
  }
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
sandbox.addEventListener = () => {};
vm.createContext(sandbox);
vm.runInContext(scriptSrc, sandbox, { filename: 'game-script' });

const E = sandbox.__penaltyEngine;
assert.ok(E, '__penaltyEngine must be exposed');
const { mulberry32, clamp, DIFFS, resolveShot, keeperDiveChoice, aiAim, resolveSave, createMatch } = E;

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('ok ' + passed + ' - ' + name);
}
const constRng = (v) => () => v;

// 1. RNG determinism
test('rng: same seed gives identical sequence', () => {
  const a = mulberry32(42), b = mulberry32(42);
  for (let i = 0; i < 10; i++) assert.equal(a(), b());
});
test('rng: values stay in [0,1)', () => {
  const r = mulberry32(7);
  for (let i = 0; i < 1000; i++) { const v = r(); assert.ok(v >= 0 && v < 1); }
});

// 2. resolveShot basics
test('shot: centre, weak keeper far away -> goal', () => {
  const res = resolveShot({ x: 0, y: 0.5 }, 0.3, { x: 1, y: 1 }, DIFFS.pro, constRng(0.5));
  assert.equal(res.result, 'goal');
});
test('shot: keeper standing exactly on the landing point -> saved', () => {
  const res = resolveShot({ x: 0, y: 0.5 }, 0, { x: 0, y: 0.5 }, DIFFS.pro, constRng(0.5));
  assert.equal(res.result, 'saved');
});
test('shot: aimed well wide -> miss', () => {
  const res = resolveShot({ x: 1.3, y: 0.5 }, 0.5, { x: 0, y: 0.5 }, DIFFS.pro, constRng(0.5));
  assert.equal(res.result, 'miss');
});
test('shot: clipped the post -> post', () => {
  const res = resolveShot({ x: 1.05, y: 0.5 }, 0.5, { x: 0, y: 0.5 }, DIFFS.pro, constRng(0.5));
  assert.equal(res.result, 'post');
});
test('shot: just over the bar -> post', () => {
  const res = resolveShot({ x: 0, y: 1.05 }, 0.5, { x: 0, y: 0.5 }, DIFFS.pro, constRng(0.5));
  assert.equal(res.result, 'post');
});
test('shot: full power is wilder than a soft pass (miss rate from the corner)', () => {
  const countMiss = (power) => {
    let miss = 0;
    const rng = mulberry32(1234);
    for (let i = 0; i < 400; i++) {
      const r = resolveShot({ x: 0.85, y: 0.85 }, power, { x: 1, y: 1 }, DIFFS.pro, rng);
      if (r.result === 'miss' || r.result === 'post') miss++;
    }
    return miss;
  };
  assert.ok(countMiss(1.0) > countMiss(0.1), 'high power must miss more often');
});
test('shot: legend keeper saves more than amateur keeper', () => {
  const saveRate = (diff) => {
    let saved = 0;
    const rng = mulberry32(777);
    for (let i = 0; i < 400; i++) {
      const aim = { x: (rng() * 2 - 1) * 0.9, y: 0.1 + rng() * 0.8 };
      const kd = keeperDiveChoice(aim, 0.5, diff, rng);
      const r = resolveShot(aim, 0.5, kd, diff, rng);
      if (r.result === 'saved') saved++;
    }
    return saved / 400;
  };
  assert.ok(saveRate(DIFFS.legend) > saveRate(DIFFS.amateur), 'legend must save more');
});

// 3. keeper dive choice
test('keeper dive: reading keeper dives near the aim point', () => {
  // constRng(0.5): read check 0.5 < 0.65 (pro) -> reads; angle pi, radius 0.18
  const kd = keeperDiveChoice({ x: 0.6, y: 0.7 }, 0.5, DIFFS.pro, constRng(0.5));
  assert.ok(Math.abs(kd.x - 0.42) < 0.001, 'dive x should be aim.x - 0.18, got ' + kd.x);
  assert.ok(Math.abs(kd.y - 0.7) < 0.001, 'dive y should equal aim.y, got ' + kd.y);
});

// 4. AI aim
test('aiAim: fixed rng gives a corner pick', () => {
  const a = aiAim(DIFFS.pro, constRng(0.5));
  assert.ok(Math.abs(a.x - 0.75) < 0.001, 'x should be 0.75, got ' + a.x);
  assert.ok(Math.abs(a.y - 0.35) < 0.001, 'y should be 0.35, got ' + a.y);
});
test('aiAim: low rng triggers a miss', () => {
  const a = aiAim(DIFFS.pro, constRng(0.05));
  assert.ok(Math.abs(a.x) > 1, 'miss must be wide, got ' + a.x);
});

// 5. resolveSave
test('save: glove on the ball -> saved; glove far away -> goal', () => {
  assert.equal(resolveSave({ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 }, 0.48), true);
  assert.equal(resolveSave({ x: -1, y: 0.1 }, { x: 0.9, y: 0.9 }, 0.48), false);
});

// 6. coordinate mapping used by the renderer
test('mapping: goal coords map onto the drawn goal mouth', () => {
  assert.equal(sandbox.gx(0), 480);
  assert.equal(sandbox.gx(1), 630);
  assert.equal(sandbox.gx(-1), 330);
  assert.equal(sandbox.gy(0), 178);
  assert.equal(sandbox.gy(1), 78);
});

// 7. match state machine
test('match: starts in shoot phase, round 1', () => {
  const mt = createMatch('pro', mulberry32(1));
  assert.equal(mt.phase, 'shoot');
  assert.equal(mt.round, 1);
  assert.equal(mt.you, 0);
  assert.equal(mt.cpu, 0);
});
test('match: phase guards reject out-of-turn kicks', () => {
  const mt = createMatch('pro', mulberry32(1));
  assert.equal(mt.keepKick({ x: 0, y: 0.5 }), null);
  mt.shootKick({ x: 0, y: 0.5 }, 0.5);
  assert.equal(mt.phase, 'keep');
  assert.equal(mt.shootKick({ x: 0, y: 0.5 }, 0.5), null);
});
test('match: a full 5-round shootout ends with a winner', () => {
  const mt = createMatch('pro', mulberry32(2026));
  let guard = 0;
  while (mt.phase !== 'over' && guard++ < 30) {
    if (mt.phase === 'shoot') mt.shootKick({ x: 0.8, y: 0.7 }, 0.6);
    else mt.keepKick({ x: 0, y: 0.5 });
  }
  assert.equal(mt.phase, 'over');
  assert.ok(mt.winner() === 'you' || mt.winner() === 'cpu');
  assert.notEqual(mt.you, mt.cpu, 'a finished shootout cannot be tied');
  assert.equal(mt.youKicks.length + mt.cpuKicks.length, mt.round * 2);
});
test('match: tied after 5 rounds -> sudden death starts, not a forced loss', () => {
  const mt = createMatch('pro', mulberry32(5));
  mt.round = 5; mt.you = 3; mt.cpu = 3; mt.phase = 'keep';
  const res = mt.keepKick({ x: 0, y: 0.5 }, { x: 1.5, y: 0.5 }); // CPU blazes it wide
  assert.equal(res.result, 'miss');
  assert.equal(mt.suddenDeath, true);
  assert.equal(mt.round, 6);
  assert.equal(mt.phase, 'shoot');
  assert.equal(mt.winner(), null);
});
test('match: sudden death split on the next round ends it', () => {
  const mt = createMatch('pro', mulberry32(5));
  mt.round = 6; mt.you = 4; mt.cpu = 3; mt.phase = 'keep'; mt.suddenDeath = true;
  mt.keepKick({ x: 0, y: 0.5 }, { x: 1.5, y: 0.5 });
  assert.equal(mt.phase, 'over');
  assert.equal(mt.winner(), 'you');
});
test('match: sudden death stays tied -> another sudden-death round', () => {
  const mt = createMatch('pro', mulberry32(5));
  mt.round = 6; mt.you = 4; mt.cpu = 4; mt.phase = 'keep'; mt.suddenDeath = true;
  mt.keepKick({ x: 0, y: 0.5 }, { x: 1.5, y: 0.5 });
  assert.equal(mt.phase, 'shoot');
  assert.equal(mt.round, 7);
  assert.equal(mt.suddenDeath, true);
});
test('match: 100 seeded full matches all finish cleanly', () => {
  for (let s = 0; s < 100; s++) {
    const mt = createMatch(['amateur', 'pro', 'legend'][s % 3], mulberry32(1000 + s));
    let guard = 0;
    while (mt.phase !== 'over' && guard++ < 40) {
      if (mt.phase === 'shoot') mt.shootKick({ x: (mulberry32(s)() * 2 - 1) * 0.9, y: 0.2 + mulberry32(s + 1)() * 0.7 }, 0.4 + (s % 5) * 0.1);
      else mt.keepKick({ x: 0, y: 0.5 });
    }
    assert.equal(mt.phase, 'over', 'match ' + s + ' must finish');
    assert.ok(mt.you >= 0 && mt.you <= mt.round && mt.cpu >= 0 && mt.cpu <= mt.round);
  }
});

// 8. shipped file hygiene
test('html: self-contained, no external URLs', () => {
  assert.ok(!/https?:\/\//.test(html), 'index.html must not reference external URLs');
  assert.ok(html.includes('<canvas'), 'must contain the canvas');
  assert.ok(html.includes('requestAnimationFrame'), 'must run an animation loop');
});
test('dossier: parses and names the entry', () => {
  const d = JSON.parse(readFileSync('out/dossier.json', 'utf8'));
  assert.equal(d.name, 'Penalty Shootout');
  assert.equal(d.slug, 'best-soccer-game-20261207-1600');
  assert.equal(d.entrypoint, 'index.html');
});

console.log('\nAll ' + passed + ' logic tests passed.');
