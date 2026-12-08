// Penalty Shootout — a best-of-five spot-kick shootout game.
// Entry for make.fun competition best-soccer-game-20261207-1600.
// Run with: node main.ts   (Node 22+)
// Writes a self-contained index.html and a deterministic dossier.json
// into $MAKEFUN_OUTPUT_DIR (default ./out). No network, no dependencies,
// no randomness in the written files.
import { writeFileSync, mkdirSync, chmodSync } from 'node:fs';
import { join } from 'node:path';

const GAME_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<title>Penalty Shootout — Spot-Kick Showdown</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { height: 100%; background: #07130a; overflow: hidden; }
  body {
    font-family: "Arial Black", "Segoe UI", Arial, sans-serif;
    display: flex; align-items: center; justify-content: center;
    background: radial-gradient(1200px 700px at 50% 0%, #12351c 0%, #07130a 70%);
    color: #fff; user-select: none; -webkit-user-select: none; touch-action: none;
  }
  #wrap { position: relative; width: min(100vw, 133.33vh); aspect-ratio: 8 / 5; }
  canvas { width: 100%; height: 100%; display: block; border-radius: 10px;
    box-shadow: 0 0 0 4px #0d2b15, 0 18px 60px rgba(0,0,0,.7); cursor: crosshair; }
  #hint {
    position: absolute; left: 50%; bottom: 10px; transform: translateX(-50%);
    font-family: Arial, sans-serif; font-size: 13px; letter-spacing: .04em;
    color: rgba(255,255,255,.75); text-shadow: 0 1px 3px #000; pointer-events: none;
    white-space: nowrap;
  }
  #muteBtn {
    position: absolute; right: 10px; top: 10px; z-index: 5;
    font-family: Arial, sans-serif; font-size: 13px; font-weight: bold;
    background: rgba(0,0,0,.45); color: #fff; border: 1px solid rgba(255,255,255,.4);
    border-radius: 20px; padding: 6px 12px; cursor: pointer;
  }
  #muteBtn:hover { background: rgba(255,255,255,.2); }
</style>
</head>
<body>
<div id="wrap">
  <canvas id="game" width="960" height="600"></canvas>
  <button id="muteBtn" title="Mute (M)">SOUND: ON</button>
  <div id="hint">Move mouse to aim &middot; hold SPACE / click to charge &middot; release to shoot</div>
</div>
<script>
'use strict';
/* ================================================================
   PENALTY SHOOTOUT — Spot-Kick Showdown
   Best of 5 kicks each, then sudden death. You shoot AND you keep.
   Pure match engine first (no DOM), then the canvas game on top.
   ================================================================ */

// ---------- tiny utils ----------
function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
function lerp(a, b, t) { return a + (b - a) * t; }
// Deterministic seeded RNG (mulberry32) so tests can replay matches.
function mulberry32(seed) {
  let s = seed >>> 0;
  return function () {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- difficulty table ----------
var DIFFS = {
  amateur: { label: 'AMATEUR', keeperRead: 0.45, keeperErr: 0.52, keeperReach: 0.46, aiCorner: 0.55, aiMiss: 0.16, aiTop: 0.25 },
  pro:     { label: 'PRO',     keeperRead: 0.65, keeperErr: 0.36, keeperReach: 0.42, aiCorner: 0.72, aiMiss: 0.10, aiTop: 0.45 },
  legend:  { label: 'LEGEND',  keeperRead: 0.82, keeperErr: 0.24, keeperReach: 0.38, aiCorner: 0.88, aiMiss: 0.06, aiTop: 0.65 }
};

// ---------- pure shot engine ----------
// Goal-mouth coordinates: x in [-1, 1] is the width of the goal,
// y in [0, 1] is the height (0 = ground, 1 = underside of the bar).
// aim = {x, y}, power in [0, 1]. keeper = {x, y} dive target.
// Returns { result: 'goal' | 'saved' | 'miss' | 'post', land: {x, y}, keeper: {x, y} }
function resolveShot(aim, power, keeper, diff, rng) {
  // Wildness grows with power: a full-power blast is harder to place.
  var errMag = 0.03 + power * 0.16;
  var ex = (rng() * 2 - 1) * errMag;
  var ey = (rng() * 2 - 1) * errMag * 0.8;
  var land = { x: aim.x + ex, y: aim.y + ey };
  // Off target? Near a post / the bar it rattles the woodwork.
  var offX = Math.abs(land.x) > 1.0;
  var offY = land.y > 1.0 || land.y < 0.0;
  if (offX || offY) {
    var nearPost = Math.abs(Math.abs(land.x) - 1.0) < 0.07 && land.y >= 0 && land.y <= 1.0;
    var nearBar = Math.abs(land.y - 1.0) < 0.07 && Math.abs(land.x) <= 1.0;
    var nearGround = land.y < 0 && land.y > -0.07 && Math.abs(land.x) <= 1.0;
    if (nearPost || nearBar || nearGround) return { result: 'post', land: land, keeper: keeper };
    return { result: 'miss', land: land, keeper: keeper };
  }
  // On target: can the keeper reach it? Faster balls shrink his reach.
  // Very soft shots are easy pickings.
  var reach = diff.keeperReach - power * 0.08 + (power < 0.25 ? 0.15 : 0);
  var dx = land.x - keeper.x;
  var dy = land.y - keeper.y;
  if (Math.sqrt(dx * dx + dy * dy) < reach) return { result: 'saved', land: land, keeper: keeper };
  return { result: 'goal', land: land, keeper: keeper };
}

// Where does the AI keeper dive for a shot at aim?
function keeperDiveChoice(aim, power, diff, rng) {
  if (rng() < diff.keeperRead) {
    // He read the shot: dives at the aim point, with an error.
    var a = rng() * Math.PI * 2;
    var r = rng() * diff.keeperErr;
    return { x: clamp(aim.x + Math.cos(a) * r, -1.1, 1.1), y: clamp(aim.y + Math.sin(a) * r * 0.7, 0.02, 1.05) };
  }
  // He guessed wrong: picks a random corner.
  var side = rng() < 0.5 ? -1 : 1;
  return { x: side * (0.55 + rng() * 0.4), y: 0.1 + rng() * 0.8 };
}

// Where does the AI shooter aim when you are in goal?
function aiAim(diff, rng) {
  if (rng() < diff.aiMiss) {
    // He blazes it over / wide.
    var wide = rng() < 0.5;
    return wide
      ? { x: (rng() < 0.5 ? -1 : 1) * (1.05 + rng() * 0.3), y: 0.2 + rng() * 0.7 }
      : { x: (rng() * 2 - 1) * 0.8, y: 1.05 + rng() * 0.2 };
  }
  var corner = rng() < diff.aiCorner;
  var side = rng() < 0.5 ? -1 : 1;
  var x = corner ? side * (0.55 + rng() * 0.4) : (rng() * 2 - 1) * 0.45;
  var top = rng() < diff.aiTop;
  var y = top ? 0.65 + rng() * 0.3 : 0.05 + rng() * 0.6;
  return { x: x, y: y };
}

// You are in goal: did your glove get there?
function resolveSave(keeper, land, reach) {
  var dx = land.x - keeper.x;
  var dy = land.y - keeper.y;
  return Math.sqrt(dx * dx + dy * dy) < reach;
}

// ---------- pure match state machine ----------
// A round = you shoot once, then you keep once. After 5 rounds a tie
// goes to sudden death: one kick each until a round is split.
function createMatch(difficultyKey, rng) {
  var diff = DIFFS[difficultyKey] || DIFFS.pro;
  var m = {
    diffKey: difficultyKey, diff: diff, rng: rng,
    round: 1, phase: 'shoot',           // 'shoot' | 'keep' | 'over'
    you: 0, cpu: 0,
    youKicks: [], cpuKicks: [],          // outcome strings per kick
    suddenDeath: false, log: []
  };
  m.shootKick = function (aim, power) {
    if (m.phase !== 'shoot') return null;
    var kd = keeperDiveChoice(aim, power, diff, rng);
    var res = resolveShot(aim, power, kd, diff, rng);
    m.youKicks.push(res.result);
    if (res.result === 'goal') m.you++;
    m.log.push('R' + m.round + ' YOU shoot: ' + res.result);
    m.phase = 'keep';
    return res;
  };
  m.keepKick = function (keeper, aim) {
    if (m.phase !== 'keep') return null;
    aim = aim || aiAim(diff, rng);
    var onTarget = Math.abs(aim.x) <= 1 && aim.y >= 0 && aim.y <= 1;
    var saved = onTarget ? resolveSave(keeper, aim, 0.48) : false;
    var result;
    if (!onTarget) result = 'miss';
    else if (saved) result = 'saved';
    else result = 'goal';
    m.cpuKicks.push(result);
    if (result === 'goal') m.cpu++;
    m.log.push('R' + m.round + ' CPU shoot: ' + result);
    if (m.round >= 5) {
      if (m.you !== m.cpu) { m.phase = 'over'; }
      else { m.suddenDeath = true; m.round++; m.phase = 'shoot'; }
    } else {
      m.round++;
      m.phase = 'shoot';
    }
    return { result: result, aim: aim, saved: saved };
  };
  m.winner = function () {
    if (m.phase !== 'over') return null;
    return m.you > m.cpu ? 'you' : 'cpu';
  };
  return m;
}

// Expose the pure engine for headless tests (harmless in a browser).
if (typeof globalThis !== 'undefined') {
  globalThis.__penaltyEngine = {
    mulberry32: mulberry32, clamp: clamp, DIFFS: DIFFS,
    resolveShot: resolveShot, keeperDiveChoice: keeperDiveChoice,
    aiAim: aiAim, resolveSave: resolveSave, createMatch: createMatch
  };
}

// ================================================================
// CANVAS GAME (browser only)
// ================================================================
var canvas = document.getElementById('game');
var ctx = canvas.getContext('2d');
var W = 960, H = 600;
var DEBUG = false;
try { DEBUG = new URLSearchParams(location.search).has('debug'); } catch (e) { DEBUG = false; }

// Goal-mouth mapping: goal coords x in [-1,1], y in [0,1].
function gx(x) { return 480 + x * 150; }
function gy(y) { return 178 - y * 100; }
function sx(px) { return (px - 480) / 150; }
function sy(py) { return (178 - py) / 100; }

// ---------- audio (synthesised, no files) ----------
var AC = null, muted = false;
function audio() {
  if (!AC) {
    try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { AC = null; }
  }
  if (AC && AC.state === 'suspended') AC.resume();
  return AC;
}
function tone(freq, dur, type, vol, slideTo) {
  if (muted) return;
  var ac = audio(); if (!ac) return;
  var o = ac.createOscillator(), g = ac.createGain();
  o.type = type || 'sine'; o.frequency.setValueAtTime(freq, ac.currentTime);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, ac.currentTime + dur);
  g.gain.setValueAtTime(vol || 0.15, ac.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + dur);
  o.connect(g); g.connect(ac.destination);
  o.start(); o.stop(ac.currentTime + dur);
}
function noiseBurst(dur, vol, filterFreq) {
  if (muted) return;
  var ac = audio(); if (!ac) return;
  var len = Math.floor(ac.sampleRate * dur);
  var buf = ac.createBuffer(1, len, ac.sampleRate);
  var d = buf.getChannelData(0);
  for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  var src = ac.createBufferSource(); src.buffer = buf;
  var f = ac.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = filterFreq || 900;
  var g = ac.createGain(); g.gain.value = vol || 0.2;
  src.connect(f); f.connect(g); g.connect(ac.destination); src.start();
}
function sfx(name) {
  if (muted) return;
  if (name === 'whistle') { tone(2200, 0.18, 'square', 0.08); setTimeout(function () { tone(2200, 0.35, 'square', 0.08); }, 200); }
  else if (name === 'kick') { tone(160, 0.12, 'sine', 0.3, 60); noiseBurst(0.08, 0.15, 400); }
  else if (name === 'cheer') { noiseBurst(1.4, 0.28, 1100); tone(523, 0.5, 'triangle', 0.05); }
  else if (name === 'groan') { noiseBurst(0.9, 0.18, 500); tone(220, 0.6, 'sawtooth', 0.04, 160); }
  else if (name === 'post') { tone(1240, 0.25, 'square', 0.12, 900); tone(830, 0.3, 'square', 0.08, 620); }
  else if (name === 'save') { noiseBurst(0.7, 0.22, 800); tone(392, 0.25, 'triangle', 0.08); }
  else if (name === 'click') { tone(660, 0.06, 'sine', 0.1); }
}
document.getElementById('muteBtn').addEventListener('click', function (ev) {
  ev.stopPropagation();
  muted = !muted;
  this.textContent = muted ? 'SOUND: OFF' : 'SOUND: ON';
});
window.addEventListener('keydown', function (ev) {
  if (ev.key === 'm' || ev.key === 'M') {
    muted = !muted;
    document.getElementById('muteBtn').textContent = muted ? 'SOUND: OFF' : 'SOUND: ON';
  }
});

// ---------- crowd (fixed layout, seeded so it never flickers) ----------
var CROWD = (function () {
  var rng = mulberry32(20261208);
  var dots = [];
  var colors = ['#ff5a5a', '#ffd23e', '#4da3ff', '#ffffff', '#ff9ff3', '#7CFC98', '#ffa94d'];
  for (var i = 0; i < 520; i++) {
    dots.push({ x: 20 + rng() * 920, y: 14 + rng() * 52, c: colors[Math.floor(rng() * colors.length)], r: 2 + rng() * 2.4, p: rng() * 6.28 });
  }
  return dots;
})();

// ---------- game state ----------
var G = {
  screen: 'menu',
  diffKey: 'pro',
  match: null,
  aim: { x: 0, y: 0.55 },
  power: 0, charging: false, chargeDir: 1,
  keeperPos: { x: 0, y: 0.45 },
  keeperAnim: null,
  shooterKick: 0,
  ball: { x: 480, y: 430, r: 15, visible: true },
  flight: null,
  tele: null,
  banner: null, bannerSub: '', bannerColor: '#ffd23e', bannerT0: 0,
  nextAfterBanner: null,
  confetti: [],
  stats: { goals: 0, saves: 0, posts: 0, shots: 0 },
  time: 0
};
function newRng() { return mulberry32((Date.now() % 2147483647) >>> 0); }

function startMatch() {
  G.match = createMatch(G.diffKey, newRng());
  G.stats = { goals: 0, saves: 0, posts: 0, shots: 0 };
  G.confetti = [];
  sfx('whistle');
  beginShoot();
}
function beginShoot() {
  G.screen = 'shoot';
  G.aim = { x: 0, y: 0.55 };
  G.power = 0; G.charging = false;
  G.ball = { x: 480, y: 430, r: 15, visible: true };
  G.keeperPos = { x: 0, y: 0.45 };
  G.keeperAnim = null;
}
function releaseShot() {
  if (G.screen !== 'shoot' || !G.charging) return;
  G.charging = false;
  var power = G.power;
  var res = G.match.shootKick({ x: G.aim.x, y: G.aim.y }, power);
  if (!res) return;
  G.stats.shots++;
  if (res.result === 'goal') G.stats.goals++;
  if (res.result === 'post') G.stats.posts++;
  sfx('kick');
  G.shooterKick = 1;
  var dur = 620 - power * 260;
  G.flight = { fx: 480, fy: 430, fr: 15, tx: gx(res.land.x), ty: gy(res.land.y), tr: 8, t0: performance.now(), dur: dur, arc: 26 + power * 30,
    done: function () { afterShotFlight(res); } };
  G.keeperAnim = { from: { x: 0, y: 0.45 }, to: res.keeper, t0: performance.now(), dur: dur * 0.9 };
  G.screen = 'shootFlight';
}
function afterShotFlight(res) {
  G.ball = { x: gx(res.land.x), y: gy(res.land.y), r: 8, visible: true };
  if (res.result === 'goal') { showBanner('GOAL!', 'Top bins. The crowd goes wild.', '#ffd23e', 'cheer'); }
  else if (res.result === 'saved') { showBanner('SAVED!', 'The keeper read it like a book.', '#4da3ff', 'save'); }
  else if (res.result === 'post') { showBanner('OFF THE WOODWORK!', 'So close — it rattles the frame.', '#ffa94d', 'post'); }
  else { showBanner('OFF TARGET!', 'That one is in row Z.', '#cccccc', 'groan'); }
  G.nextAfterBanner = function () {
    if (G.match.phase === 'over') showFullTime();
    else beginKeep();
  };
}
function beginKeep() {
  G.screen = 'keepTele';
  G.keeperPos = { x: 0, y: 0.45 };
  G.keeperAnim = null;
  G.ball = { x: 480, y: 430, r: 15, visible: true };
  var aim = aiAim(G.match.diff, G.match.rng);
  G.tele = { aim: aim, t0: performance.now(), dur: 700 };
}
function releaseKeepBall() {
  var aim = G.tele.aim;
  G.tele = null;
  var dur = 520;
  G.flight = { fx: 480, fy: 430, fr: 15, tx: gx(aim.x), ty: gy(aim.y), tr: 9, t0: performance.now(), dur: dur, arc: 20,
    done: function () { afterKeepFlight(aim); } };
  G.screen = 'keepFlight';
}
function afterKeepFlight(aim) {
  var res = G.match.keepKick({ x: G.keeperPos.x, y: G.keeperPos.y }, aim);
  if (!res) return;
  G.ball = { x: gx(aim.x), y: gy(aim.y), r: 9, visible: true };
  if (res.result === 'goal') { showBanner('CPU SCORES', 'He picked his corner. Nothing you could do.', '#ff5a5a', 'groan'); }
  else if (res.result === 'saved') { G.stats.saves++; showBanner('YOU SAVED IT!', 'What a stop! The crowd is on its feet.', '#4da3ff', 'save'); }
  else { showBanner('HE MISSED!', 'He blazed it over the bar. Gift.', '#7CFC98', 'cheer'); }
  G.nextAfterBanner = function () {
    if (G.match.phase === 'over') showFullTime();
    else beginShoot();
  };
}
function showBanner(text, sub, color, sound) {
  G.banner = text; G.bannerSub = sub; G.bannerColor = color;
  G.bannerT0 = performance.now();
  G.screen = 'banner';
  if (sound) sfx(sound);
}
function showFullTime() {
  G.screen = 'over';
  sfx('whistle');
  setTimeout(function () { sfx('whistle'); }, 450);
  if (G.match.winner() === 'you') {
    sfx('cheer');
    var rng = mulberry32(99);
    for (var i = 0; i < 160; i++) {
      G.confetti.push({ x: rng() * W, y: -20 - rng() * 200, vy: 90 + rng() * 160, vx: (rng() - 0.5) * 60, c: ['#ffd23e', '#ff5a5a', '#4da3ff', '#7CFC98', '#ff9ff3'][i % 5], s: 5 + rng() * 6, r: rng() * 6.28 });
    }
  } else {
    sfx('groan');
  }
}

// ---------- input ----------
function canvasPos(ev) {
  var r = canvas.getBoundingClientRect();
  var cx = (ev.clientX - r.left) * (W / r.width);
  var cy = (ev.clientY - r.top) * (H / r.height);
  return { x: cx, y: cy };
}
function pointInRect(p, x, y, w, h) { return p.x >= x && p.x <= x + w && p.y >= y && p.y <= y + h; }
function menuButtons() {
  return {
    amateur: { x: 250, y: 300, w: 140, h: 52 },
    pro: { x: 410, y: 300, w: 140, h: 52 },
    legend: { x: 570, y: 300, w: 140, h: 52 },
    start: { x: 380, y: 392, w: 200, h: 62 },
    again: { x: 380, y: 440, w: 200, h: 62 }
  };
}
canvas.addEventListener('mousemove', function (ev) {
  var p = canvasPos(ev);
  if (G.screen === 'shoot') { G.aim.x = clamp(sx(p.x), -1.35, 1.35); G.aim.y = clamp(sy(p.y), -0.1, 1.25); }
  else if (G.screen === 'keepTele' || G.screen === 'keepFlight') { G.keeperPos.x = clamp(sx(p.x), -1.05, 1.05); G.keeperPos.y = clamp(sy(p.y), 0.05, 1.0); }
});
canvas.addEventListener('mousedown', function (ev) {
  audio();
  var p = canvasPos(ev);
  if (G.screen === 'menu') {
    var b = menuButtons();
    if (pointInRect(p, b.amateur.x, b.amateur.y, b.amateur.w, b.amateur.h)) { G.diffKey = 'amateur'; sfx('click'); }
    else if (pointInRect(p, b.pro.x, b.pro.y, b.pro.w, b.pro.h)) { G.diffKey = 'pro'; sfx('click'); }
    else if (pointInRect(p, b.legend.x, b.legend.y, b.legend.w, b.legend.h)) { G.diffKey = 'legend'; sfx('click'); }
    else if (pointInRect(p, b.start.x, b.start.y, b.start.w, b.start.h)) { startMatch(); }
    return;
  }
  if (G.screen === 'over') {
    var b2 = menuButtons();
    if (pointInRect(p, b2.again.x, b2.again.y, b2.again.w, b2.again.h)) { G.screen = 'menu'; sfx('click'); }
    return;
  }
  if (G.screen === 'shoot' && !G.charging) { G.charging = true; G.power = 0; G.chargeDir = 1; }
});
window.addEventListener('mouseup', function () { releaseShot(); });
canvas.addEventListener('touchstart', function (ev) {
  ev.preventDefault(); audio();
  var t = ev.touches[0];
  var p = canvasPos(t);
  if (G.screen === 'menu') {
    var b = menuButtons();
    if (pointInRect(p, b.amateur.x, b.amateur.y, b.amateur.w, b.amateur.h)) { G.diffKey = 'amateur'; }
    else if (pointInRect(p, b.pro.x, b.pro.y, b.pro.w, b.pro.h)) { G.diffKey = 'pro'; }
    else if (pointInRect(p, b.legend.x, b.legend.y, b.legend.w, b.legend.h)) { G.diffKey = 'legend'; }
    else if (pointInRect(p, b.start.x, b.start.y, b.start.w, b.start.h)) { startMatch(); }
    return;
  }
  if (G.screen === 'over') {
    var b2 = menuButtons();
    if (pointInRect(p, b2.again.x, b2.again.y, b2.again.w, b2.again.h)) { G.screen = 'menu'; }
    return;
  }
  if (G.screen === 'shoot') { G.aim.x = clamp(sx(p.x), -1.35, 1.35); G.aim.y = clamp(sy(p.y), -0.1, 1.25); G.charging = true; G.power = 0; G.chargeDir = 1; }
  else if (G.screen === 'keepTele' || G.screen === 'keepFlight') { G.keeperPos.x = clamp(sx(p.x), -1.05, 1.05); G.keeperPos.y = clamp(sy(p.y), 0.05, 1.0); }
}, { passive: false });
canvas.addEventListener('touchmove', function (ev) {
  ev.preventDefault();
  var t = ev.touches[0];
  var p = canvasPos(t);
  if (G.screen === 'shoot') { G.aim.x = clamp(sx(p.x), -1.35, 1.35); G.aim.y = clamp(sy(p.y), -0.1, 1.25); }
  else if (G.screen === 'keepTele' || G.screen === 'keepFlight') { G.keeperPos.x = clamp(sx(p.x), -1.05, 1.05); G.keeperPos.y = clamp(sy(p.y), 0.05, 1.0); }
}, { passive: false });
canvas.addEventListener('touchend', function (ev) { ev.preventDefault(); releaseShot(); }, { passive: false });
window.addEventListener('keydown', function (ev) {
  if (ev.key === ' ' || ev.key === 'Spacebar') {
    ev.preventDefault();
    audio();
    if (G.screen === 'menu' && !ev.repeat) { startMatch(); return; }
    if (G.screen === 'over' && !ev.repeat) { G.screen = 'menu'; return; }
    if (G.screen === 'shoot' && !G.charging && !ev.repeat) { G.charging = true; G.power = 0; G.chargeDir = 1; }
  }
  if (ev.key === 'Enter') {
    if (G.screen === 'menu') startMatch();
    else if (G.screen === 'over') G.screen = 'menu';
  }
  var step = 0.06;
  if (G.screen === 'shoot') {
    if (ev.key === 'ArrowLeft') { G.aim.x = clamp(G.aim.x - step, -1.35, 1.35); ev.preventDefault(); }
    if (ev.key === 'ArrowRight') { G.aim.x = clamp(G.aim.x + step, -1.35, 1.35); ev.preventDefault(); }
    if (ev.key === 'ArrowUp') { G.aim.y = clamp(G.aim.y + step, -0.1, 1.25); ev.preventDefault(); }
    if (ev.key === 'ArrowDown') { G.aim.y = clamp(G.aim.y - step, -0.1, 1.25); ev.preventDefault(); }
  }
  if (G.screen === 'keepTele' || G.screen === 'keepFlight') {
    if (ev.key === 'ArrowLeft') { G.keeperPos.x = clamp(G.keeperPos.x - step, -1.05, 1.05); ev.preventDefault(); }
    if (ev.key === 'ArrowRight') { G.keeperPos.x = clamp(G.keeperPos.x + step, -1.05, 1.05); ev.preventDefault(); }
    if (ev.key === 'ArrowUp') { G.keeperPos.y = clamp(G.keeperPos.y + step, 0.05, 1.0); ev.preventDefault(); }
    if (ev.key === 'ArrowDown') { G.keeperPos.y = clamp(G.keeperPos.y - step, 0.05, 1.0); ev.preventDefault(); }
  }
});
window.addEventListener('keyup', function (ev) {
  if (ev.key === ' ' || ev.key === 'Spacebar') releaseShot();
});

// Debug hooks (only with ?debug) for the headless playthrough checks.
if (DEBUG) {
  window.__penaltyDebug = {
    G: G,
    skipToFullTime: function (win) {
      if (!G.match) startMatch();
      G.match.you = win ? 4 : 2; G.match.cpu = win ? 2 : 4;
      G.match.phase = 'over'; G.match.round = 5;
      G.stats = { goals: win ? 4 : 2, saves: win ? 2 : 1, posts: 0, shots: 5 };
      showFullTime();
    },
    state: function () { return { screen: G.screen, you: G.match ? G.match.you : 0, cpu: G.match ? G.match.cpu : 0, round: G.match ? G.match.round : 0, phase: G.match ? G.match.phase : '' }; }
  };
}

// ---------- rendering ----------
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function txt(str, x, y, size, color, align) {
  ctx.font = '900 ' + size + 'px "Arial Black", Arial, sans-serif';
  ctx.fillStyle = color; ctx.textAlign = align || 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
}
function txtOutline(str, x, y, size, color, align) {
  ctx.font = '900 ' + size + 'px "Arial Black", Arial, sans-serif';
  ctx.textAlign = align || 'center'; ctx.textBaseline = 'middle';
  ctx.lineWidth = 7; ctx.strokeStyle = 'rgba(0,0,0,0.85)';
  ctx.strokeText(str, x, y);
  ctx.fillStyle = color; ctx.fillText(str, x, y);
}
function drawStadium(t) {
  var sky = ctx.createLinearGradient(0, 0, 0, 112);
  sky.addColorStop(0, '#0a1a2e'); sky.addColorStop(1, '#123a24');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, 112);
  for (var i = 0; i < CROWD.length; i++) {
    var d = CROWD[i];
    var bob = Math.sin(t / 300 + d.p) * 1.2;
    ctx.fillStyle = d.c;
    ctx.beginPath(); ctx.arc(d.x, d.y + bob, d.r, 0, 6.283); ctx.fill();
  }
  ctx.fillStyle = 'rgba(255,255,220,0.95)';
  ctx.beginPath(); ctx.arc(58, 26, 11, 0, 6.283); ctx.fill();
  ctx.beginPath(); ctx.arc(902, 26, 11, 0, 6.283); ctx.fill();
  ctx.fillStyle = '#10243a'; ctx.fillRect(0, 108, W, 22);
  ctx.fillStyle = '#ffd23e'; ctx.font = '900 13px Arial, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  // Split the board text around the goal so the net never hides it.
  ctx.fillText('PENALTY SHOOTOUT', 165, 119);
  ctx.fillText('BEST OF FIVE', 795, 119);
}
function drawPitch() {
  var g = ctx.createLinearGradient(0, 130, 0, H);
  g.addColorStop(0, '#2e8b3a'); g.addColorStop(1, '#1e6b2a');
  ctx.fillStyle = g; ctx.fillRect(0, 130, W, H - 130);
  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  for (var i = 0; i < 6; i++) { if (i % 2 === 0) ctx.fillRect(i * 160, 130, 160, H - 130); }
  ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(0, 130); ctx.lineTo(W, 130); ctx.stroke();
  ctx.strokeRect(200, 130, 560, 110);
  ctx.strokeRect(360, 130, 240, 48);
  ctx.beginPath(); ctx.arc(480, 240, 70, 0.35, Math.PI - 0.35); ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(480, 430, 5, 0, 6.283); ctx.fill();
}
function drawGoal() {
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  ctx.fillRect(330, 78, 300, 100);
  ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1;
  var x, y;
  for (x = 330; x <= 630; x += 20) { ctx.beginPath(); ctx.moveTo(x, 78); ctx.lineTo(x, 178); ctx.stroke(); }
  for (y = 78; y <= 178; y += 20) { ctx.beginPath(); ctx.moveTo(330, y); ctx.lineTo(630, y); ctx.stroke(); }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(324, 72, 10, 108);
  ctx.fillRect(626, 72, 10, 108);
  ctx.fillRect(324, 70, 312, 10);
  ctx.fillStyle = 'rgba(0,0,0,0.15)';
  ctx.fillRect(324, 178, 312, 6);
}
function drawBall(x, y, r) {
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath(); ctx.ellipse(x, y + r * 0.9, r * 0.9, r * 0.3, 0, 0, 6.283); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.fill();
  ctx.strokeStyle = '#222'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.fillStyle = '#222';
  ctx.beginPath(); ctx.arc(x, y, r * 0.28, 0, 6.283); ctx.fill();
  ctx.beginPath(); ctx.arc(x - r * 0.55, y - r * 0.5, r * 0.16, 0, 6.283); ctx.fill();
  ctx.beginPath(); ctx.arc(x + r * 0.55, y - r * 0.5, r * 0.16, 0, 6.283); ctx.fill();
  ctx.beginPath(); ctx.arc(x, y + r * 0.6, r * 0.16, 0, 6.283); ctx.fill();
}
function drawKeeper(kx, ky) {
  var cx = gx(kx);
  var feetY = 178;
  var lean = clamp(kx * 0.8, -1, 1);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath(); ctx.ellipse(cx, feetY + 4, 22, 5, 0, 0, 6.283); ctx.fill();
  ctx.save();
  ctx.translate(cx, feetY);
  ctx.rotate(lean * 0.3);
  ctx.strokeStyle = '#1c1c1c'; ctx.lineWidth = 7; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(0, -2); ctx.lineTo(-10, -28); ctx.moveTo(0, -2); ctx.lineTo(10, -28); ctx.stroke();
  ctx.fillStyle = '#d21f2b';
  roundRect(-14, -58, 28, 34, 9); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 13px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('1', 0, -41);
  // arms reaching up toward the glove point
  var gloveY = gy(ky) - feetY;
  ctx.strokeStyle = '#d21f2b'; ctx.lineWidth = 6;
  ctx.beginPath(); ctx.moveTo(-12, -52); ctx.lineTo(-4, gloveY + 6); ctx.moveTo(12, -52); ctx.lineTo(4, gloveY + 6); ctx.stroke();
  // gloves
  ctx.fillStyle = '#ffd23e';
  ctx.beginPath(); ctx.arc(-4, gloveY + 6, 6, 0, 6.283); ctx.fill();
  ctx.beginPath(); ctx.arc(4, gloveY + 6, 6, 0, 6.283); ctx.fill();
  // head
  ctx.fillStyle = '#f2c89b';
  ctx.beginPath(); ctx.arc(0, -66, 10, 0, 6.283); ctx.fill();
  ctx.fillStyle = '#222';
  ctx.beginPath(); ctx.arc(0, -70, 10, Math.PI, 0); ctx.fill();
  ctx.restore();
}
function drawShooter(kit, kicking) {
  var bob = kicking ? 0 : Math.sin(G.time / 180) * 2;
  var x = 480, feetY = 452 + bob;
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath(); ctx.ellipse(x, 456, 24, 6, 0, 0, 6.283); ctx.fill();
  ctx.strokeStyle = '#14243a'; ctx.lineWidth = 8; ctx.lineCap = 'round';
  if (kicking) {
    ctx.beginPath(); ctx.moveTo(x, feetY - 4); ctx.lineTo(x - 12, feetY - 34); ctx.moveTo(x, feetY - 4); ctx.lineTo(x + 20, feetY - 26); ctx.stroke();
  } else {
    ctx.beginPath(); ctx.moveTo(x, feetY - 4); ctx.lineTo(x - 11, feetY - 36); ctx.moveTo(x, feetY - 4); ctx.lineTo(x + 11, feetY - 36); ctx.stroke();
  }
  ctx.fillStyle = kit;
  roundRect(x - 16, feetY - 72, 32, 38, 10); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 15px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('9', x, feetY - 53);
  ctx.strokeStyle = kit; ctx.lineWidth = 7;
  ctx.beginPath(); ctx.moveTo(x - 14, feetY - 66); ctx.lineTo(x - 26, feetY - 40); ctx.moveTo(x + 14, feetY - 66); ctx.lineTo(x + 26, feetY - 40); ctx.stroke();
  ctx.fillStyle = '#f2c89b';
  ctx.beginPath(); ctx.arc(x, feetY - 82, 11, 0, 6.283); ctx.fill();
  ctx.fillStyle = '#222';
  ctx.beginPath(); ctx.arc(x, feetY - 86, 11, Math.PI, 0); ctx.fill();
}
function drawAim() {
  var ax = gx(G.aim.x), ay = gy(G.aim.y);
  var inside = Math.abs(G.aim.x) <= 1 && G.aim.y >= 0 && G.aim.y <= 1;
  var col = inside ? '#7CFC98' : '#ff5a5a';
  var pulse = 1 + Math.sin(G.time / 160) * 0.12;
  ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 2; ctx.setLineDash([5, 5]);
  ctx.beginPath(); ctx.moveTo(480, 430); ctx.lineTo(ax, ay); ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = col; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(ax, ay, 15 * pulse, 0, 6.283); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(ax - 22, ay); ctx.lineTo(ax - 8, ay);
  ctx.moveTo(ax + 8, ay); ctx.lineTo(ax + 22, ay);
  ctx.moveTo(ax, ay - 22); ctx.lineTo(ax, ay - 8);
  ctx.moveTo(ax, ay + 8); ctx.lineTo(ax, ay + 22);
  ctx.stroke();
  ctx.fillStyle = col;
  ctx.beginPath(); ctx.arc(ax, ay, 3.5, 0, 6.283); ctx.fill();
}
function drawPower() {
  var x = 908, y0 = 300, h = 170;
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  roundRect(x - 4, y0 - 26, 30, h + 34, 8); ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.font = '900 11px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('POWER', x + 11, y0 - 14);
  var ph = h * G.power;
  var col = G.power < 0.4 ? '#7CFC98' : (G.power < 0.75 ? '#ffd23e' : '#ff5a5a');
  ctx.fillStyle = col;
  if (ph > 0) { roundRect(x, y0 + h - ph, 22, ph, 4); ctx.fill(); }
  ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 1.5;
  roundRect(x, y0, 22, h, 4); ctx.stroke();
  if (G.charging) txt('HOLD…', x + 11, y0 + h + 22, 11, '#ffd23e');
}
function drawHUD() {
  var m = G.match;
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  roundRect(14, 138, 250, 64, 10); ctx.fill();
  txt('YOU  ' + m.you + '  —  ' + m.cpu + '  CPU', 139, 160, 22, '#ffffff');
  var label = m.suddenDeath ? 'SUDDEN DEATH' : ('ROUND ' + Math.min(m.round, 5) + ' / 5');
  txt(label + '  •  ' + m.diff.label, 139, 186, 12, '#ffd23e');
  // round dots: blue = you scored, red = CPU scored, grey = pending
  for (var i = 0; i < 5; i++) {
    var cx = 84 + i * 32, cy = 214;
    var youRes = m.youKicks[i], cpuRes = m.cpuKicks[i];
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.beginPath(); ctx.arc(cx, cy, 11, 0, 6.283); ctx.fill();
    if (youRes === 'goal') { ctx.fillStyle = '#4da3ff'; ctx.beginPath(); ctx.arc(cx, cy - 0, 7, 0, 6.283); ctx.fill(); }
    else if (youRes) { ctx.strokeStyle = '#888'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(cx, cy, 7, 0, 6.283); ctx.stroke(); }
    if (cpuRes === 'goal') { ctx.fillStyle = '#ff5a5a'; ctx.beginPath(); ctx.arc(cx, cy + 0, 4, 0, 6.283); ctx.fill(); }
  }
  txt('YOU', 44, 214, 10, '#4da3ff', 'left');
  txt('CPU', 232, 214, 10, '#ff5a5a', 'right');
}
function drawMenu() {
  ctx.fillStyle = 'rgba(4,16,8,0.72)';
  ctx.fillRect(0, 130, W, H - 130);
  txtOutline('PENALTY SHOOTOUT', 480, 208, 58, '#ffd23e');
  txt('SPOT-KICK SHOWDOWN  —  BEST OF FIVE, THEN SUDDEN DEATH', 480, 252, 16, '#ffffff');
  var b = menuButtons();
  var keys = ['amateur', 'pro', 'legend'];
  var labels = ['AMATEUR', 'PRO', 'LEGEND'];
  for (var i = 0; i < 3; i++) {
    var r = b[keys[i]];
    var sel = G.diffKey === keys[i];
    ctx.fillStyle = sel ? '#ffd23e' : 'rgba(255,255,255,0.12)';
    roundRect(r.x, r.y, r.w, r.h, 10); ctx.fill();
    ctx.strokeStyle = sel ? '#fff' : 'rgba(255,255,255,0.4)'; ctx.lineWidth = 2;
    roundRect(r.x, r.y, r.w, r.h, 10); ctx.stroke();
    txt(labels[i], r.x + r.w / 2, r.y + r.h / 2, 17, sel ? '#111' : '#fff');
  }
  ctx.fillStyle = '#2fae4e';
  roundRect(b.start.x, b.start.y, b.start.w, b.start.h, 12); ctx.fill();
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
  roundRect(b.start.x, b.start.y, b.start.w, b.start.h, 12); ctx.stroke();
  txt('KICK OFF', b.start.x + b.start.w / 2, b.start.y + b.start.h / 2 + 1, 24, '#ffffff');
  txt('SHOOT: aim with the mouse, hold SPACE / click to charge, release to shoot.', 480, 478, 14, '#e8e8e8');
  txt('KEEP: watch the red flash, then move your keeper to cover the corner.', 480, 502, 14, '#e8e8e8');
  txt('More power = harder to save, but wilder. Corners beat keepers.', 480, 526, 14, '#ffd23e');
}
function drawOver() {
  ctx.fillStyle = 'rgba(4,16,8,0.78)';
  ctx.fillRect(0, 130, W, H - 130);
  var win = G.match.winner() === 'you';
  txtOutline(win ? 'YOU WIN!' : 'CPU WINS', 480, 210, 64, win ? '#ffd23e' : '#ff5a5a');
  txt('FINAL SCORE   YOU ' + G.match.you + '  —  ' + G.match.cpu + '  CPU', 480, 272, 24, '#ffffff');
  var sd = G.match.suddenDeath ? ' (after sudden death)' : '';
  txt('Goals ' + G.stats.goals + ' / ' + G.stats.shots + '   •   Saves ' + G.stats.saves + '   •   Woodwork ' + G.stats.posts + sd, 480, 312, 15, '#e8e8e8');
  txt(win ? 'Champions of the spot-kick. Take a bow.' : 'The shootout gods were cruel today. Go again.', 480, 344, 15, win ? '#7CFC98' : '#ffb0b0');
  var b = menuButtons();
  ctx.fillStyle = '#2fae4e';
  roundRect(b.again.x, b.again.y, b.again.w, b.again.h, 12); ctx.fill();
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
  roundRect(b.again.x, b.again.y, b.again.w, b.again.h, 12); ctx.stroke();
  txt('PLAY AGAIN', b.again.x + b.again.w / 2, b.again.y + b.again.h / 2 + 1, 22, '#ffffff');
}
function drawBanner() {
  var age = (G.time - G.bannerT0) / 1000;
  var pop = age < 0.18 ? 0.6 + (age / 0.18) * 0.4 : 1;
  ctx.save();
  ctx.translate(480, 300);
  ctx.scale(pop, pop);
  txtOutline(G.banner, 0, 0, 62, G.bannerColor);
  ctx.restore();
  txt(G.bannerSub, 480, 352, 16, '#ffffff');
}
function drawConfetti(dt) {
  for (var i = 0; i < G.confetti.length; i++) {
    var c = G.confetti[i];
    c.y += c.vy * dt / 1000; c.x += c.vx * dt / 1000; c.r += dt / 200;
    if (c.y > H + 20) { c.y = -20; c.x = Math.random() * W; }
    ctx.save();
    ctx.translate(c.x, c.y); ctx.rotate(c.r);
    ctx.fillStyle = c.c; ctx.fillRect(-c.s / 2, -c.s / 4, c.s, c.s / 2);
    ctx.restore();
  }
}
function ballPos(now) {
  if (!G.flight) return { x: G.ball.x, y: G.ball.y, r: G.ball.r };
  var p = clamp((now - G.flight.t0) / G.flight.dur, 0, 1);
  var arc = Math.sin(p * Math.PI) * G.flight.arc;
  return { x: lerp(G.flight.fx, G.flight.tx, p), y: lerp(G.flight.fy, G.flight.ty, p) - arc, r: lerp(G.flight.fr, G.flight.tr, p) };
}
function draw(now) {
  drawStadium(now);
  drawPitch();
  drawGoal();
  var s = G.screen;
  // Keeper is always on the line once a match is running (not on menu/over).
  if (G.match && s !== 'menu' && s !== 'over') drawKeeper(G.keeperPos.x, G.keeperPos.y);
  // Shooter at the spot: blue when you shoot, red when the CPU shoots.
  if (s === 'shoot' || s === 'shootFlight') drawShooter('#2f7de1', G.shooterKick > 0);
  if (s === 'keepTele' || s === 'keepFlight') drawShooter('#d21f2b', false);
  if (s === 'banner') drawShooter(G.match && G.match.phase === 'keep' ? '#2f7de1' : '#d21f2b', false);
  // Ball
  if (s !== 'menu' && s !== 'over') {
    var bp = ballPos(now);
    drawBall(bp.x, bp.y, bp.r);
  }
  if (s === 'shoot') { drawAim(); drawPower(); }
  if (s === 'keepTele' && G.tele) {
    var a = G.tele.aim;
    var alpha = 0.45 + 0.4 * Math.sin(now / 90);
    ctx.strokeStyle = 'rgba(255,60,60,' + alpha + ')'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(gx(a.x), gy(a.y), 20 + Math.sin(now / 90) * 4, 0, 6.283); ctx.stroke();
    txt('HE IS AIMING THERE — COVER IT!', 480, 250, 17, '#ff8080');
  }
  if (s === 'keepTele' || s === 'keepFlight') txt('YOU ARE IN GOAL — MOVE WITH MOUSE / ARROWS', 480, 566, 14, '#ffffff');
  if (s === 'shoot') txt('YOUR KICK — AIM, CHARGE, RELEASE', 480, 566, 14, '#ffffff');
  if (G.match && s !== 'menu' && s !== 'over') drawHUD();
  if (s === 'banner') drawBanner();
  if (s === 'menu') drawMenu();
  if (s === 'over') { drawConfetti(16); drawOver(); }
}

// ---------- main loop ----------
var lastT = 0;
function update(now, dt) {
  if (G.charging && G.screen === 'shoot') {
    G.power += G.chargeDir * dt / 450;
    if (G.power >= 1) { G.power = 1; G.chargeDir = -1; }
    if (G.power <= 0) { G.power = 0; G.chargeDir = 1; }
  }
  if (G.screen === 'keepTele' && G.tele && now - G.tele.t0 > G.tele.dur) releaseKeepBall();
  if (G.flight) {
    var p = (now - G.flight.t0) / G.flight.dur;
    if (p >= 1) { var done = G.flight.done; G.flight = null; done(); }
  }
  if (G.keeperAnim) {
    var kp = clamp((now - G.keeperAnim.t0) / G.keeperAnim.dur, 0, 1);
    var e = 1 - (1 - kp) * (1 - kp);
    G.keeperPos.x = lerp(G.keeperAnim.from.x, G.keeperAnim.to.x, e);
    G.keeperPos.y = lerp(G.keeperAnim.from.y, G.keeperAnim.to.y, e);
    if (kp >= 1) G.keeperAnim = null;
  }
  if (G.screen === 'banner' && now - G.bannerT0 > 1500) {
    var next = G.nextAfterBanner; G.nextAfterBanner = null; G.banner = null;
    if (next) next();
  }
  if (G.shooterKick > 0) G.shooterKick = Math.max(0, G.shooterKick - dt / 300);
}
function frame(now) {
  var dt = Math.min(50, now - (lastT || now));
  lastT = now;
  G.time = now;
  update(now, dt);
  draw(now);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
</script>
</body>
</html>`;

// Deterministic dossier: fixed content, no timestamps, no randomness,
// so two runs produce byte-identical files.
const DOSSIER = {
  name: 'Penalty Shootout',
  slug: 'best-soccer-game-20261207-1600',
  version: '1.0.0',
  description: 'A best-of-five penalty shootout game: you shoot and you keep. Aim with the mouse, hold Space or click to charge power, release to shoot; then guard your own goal against the CPU. Corners beat keepers, power beats placement, sudden death settles ties. Three difficulties, synthesised crowd and whistle sounds, no network, no external assets.',
  entrypoint: 'index.html',
  how_to_play: 'Open index.html in a browser. Pick a difficulty and click KICK OFF. SHOOT: move the mouse to aim, hold SPACE or click to charge power, release to shoot. KEEP: watch the red flash showing where the CPU aims, then move your keeper (mouse or arrow keys) to cover that corner. Best of five kicks each; a tie goes to sudden death.',
  controls: {
    aim: 'Mouse move (or Arrow keys)',
    shoot: 'Hold SPACE or mouse button to charge power, release to shoot',
    keep: 'Mouse move or Arrow keys to move the keeper',
    mute: 'M key or SOUND button',
    restart: 'PLAY AGAIN button or SPACE on the full-time screen'
  },
  features: [
    'Best-of-five shootout with sudden death',
    'Three difficulties: Amateur, Pro, Legend',
    'Power meter: more power is harder to save but wilder',
    'AI keeper reads shots with difficulty-based error; AI shooter picks corners',
    'Goal, save, woodwork and miss outcomes with banners and crowd reactions',
    'Synthesised WebAudio sounds: whistle, kick, cheer, groan, post clang',
    'Keyboard, mouse and touch controls',
    'Deterministic match engine with a seeded RNG for testing'
  ],
  tech: {
    language: 'JavaScript (single self-contained HTML file, no dependencies)',
    rendering: 'Canvas 2D',
    audio: 'WebAudio synthesis, no audio files',
    network: 'none'
  }
};

const outDir = process.env.MAKEFUN_OUTPUT_DIR || 'out';
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'index.html'), GAME_HTML);
writeFileSync(join(outDir, 'dossier.json'), JSON.stringify(DOSSIER, null, 2) + '\n');
chmodSync(join(outDir, 'index.html'), 0o644);
chmodSync(join(outDir, 'dossier.json'), 0o644);
console.log('wrote ' + outDir + '/index.html (' + GAME_HTML.length + ' bytes)');
console.log('wrote ' + outDir + '/dossier.json');
