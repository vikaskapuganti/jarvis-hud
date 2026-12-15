/* Jarvis HUD - main app.
   Camera -> MediaPipe hand landmarks -> gestures.js -> panels, core, powers and effects.
   Everything runs in the browser. Nothing is uploaded. */
(function () {
  'use strict';

  var G = window.JarvisGestures;
  var TEST = !!window.__JARVIS_TEST__;

  var MP_VERSION = '1.4.0';
  var MP_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@' + MP_VERSION + '/vision_bundle.mjs';
  var WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@' + MP_VERSION + '/wasm';
  var MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
  var DOOMSDAY = new Date('2026-12-17T00:00:00+05:30').getTime();

  var THEMES = [
    { name: 'ARC BLUE', c: '#38e1ff', rgb: '56, 225, 255' },
    { name: 'PLASMA GREEN', c: '#3dff9a', rgb: '61, 255, 154' },
    { name: 'SOLAR GOLD', c: '#ffc23d', rgb: '255, 194, 61' }
  ];

  var BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
    [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]];
  var TIPS = [4, 8, 12, 16, 20];

  var $ = function (id) { return document.getElementById(id); };
  var el = {
    stage: $('stage'), cam: $('cam'), hud: $('hud'), panels: $('panels'), flash: $('flash'),
    topbar: $('topbar'), clock: $('tb-clock'), hands: $('tb-hands'), fps: $('tb-fps'), mode: $('tb-mode'),
    power: $('tb-power'), mic: $('tb-mic'), voiceOpt: $('opt-voice'),
    bootlog: $('bootlog'), toast: $('toast'), hints: $('hints'), watermark: $('watermark'),
    start: $('start'), name: $('name'), btnStart: $('btn-start'), btnDemo: $('btn-demo'), startlog: $('startlog')
  };
  var ctx = el.hud.getContext('2d');

  // ---------------------------------------------------------------- state
  var S = {
    W: 0, H: 0, dpr: 1, ui: 1,
    mode: 'idle',            // idle | camera | demo | test
    running: false,
    theme: 0,
    blasts: 0,
    muted: false,
    name: 'Sir',
    trackers: [],
    nextId: 1,
    panels: [],
    zTop: 10,
    holo: { x: 0, y: 0, r: 120, rx: 0.4, ry: 0, vx: 0, vy: 0.4, shape: 0, grabBy: null, two: null, pulse: 0 },
    particles: [], waves: [], ripples: [],
    speedHist: [[], []],
    fps: 0, frames: 0, fpsAt: 0,
    lastT: 0, bootAt: 0,
    injected: null,
    demo: { x: 0, y: 0, down: false, fist: false, two: false, point: false, active: false, touches: [] },
    landmarker: null, lastVideoTime: -1, lastResult: null,
    ringSpin: {},
    // powers
    powers: true,
    counts: { smash: 0, energy: 0, snap: 0, field: 0, portal: 0, lift: 0, laser: 0 },
    lastPower: '', lastPowerAt: -1e9,
    quakes: [], orbs: [], portals: [], debris: [], sparks: [],
    field: null, fieldA: 0,
    lift: 0, lifting: false,
    lasers: {},
    voice: { on: false, rec: null, supported: !!(window.SpeechRecognition || window.webkitSpeechRecognition) }
  };

  // ---------------------------------------------------------------- sound
  var Snd = (function () {
    var ac = null;
    function ok() { return ac && !S.muted; }
    function init() {
      if (ac) return;
      try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { ac = null; }
    }
    function tone(f1, f2, dur, type, vol) {
      if (!ok()) return;
      var t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(f1, t);
      if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
      g.gain.setValueAtTime(vol || 0.08, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + dur + 0.02);
    }
    function noise(dur, vol) {
      if (!ok()) return;
      var n = Math.floor(ac.sampleRate * dur), buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
      for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2);
      var s = ac.createBufferSource(), g = ac.createGain(), f = ac.createBiquadFilter();
      f.type = 'lowpass'; f.frequency.value = 1800;
      s.buffer = buf; g.gain.value = vol || 0.25;
      s.connect(f); f.connect(g); g.connect(ac.destination); s.start();
    }
    return {
      init: init,
      grab: function () { tone(520, 980, 0.09, 'triangle', 0.07); },
      drop: function () { tone(760, 380, 0.1, 'triangle', 0.06); },
      tap: function () { tone(1200, 1500, 0.05, 'square', 0.03); },
      open: function () { tone(400, 1300, 0.18, 'sine', 0.07); },
      close: function () { tone(1100, 350, 0.16, 'sine', 0.06); },
      charge: function () { tone(180, 900, 0.65, 'sawtooth', 0.035); },
      armed: function () { tone(1600, 1600, 0.08, 'sine', 0.05); },
      blast: function () { noise(0.6, 0.35); tone(140, 40, 0.5, 'sine', 0.3); },
      swipe: function () { tone(300, 1200, 0.14, 'triangle', 0.05); tone(600, 2400, 0.14, 'sine', 0.03); },
      smash: function () { noise(0.9, 0.5); tone(90, 28, 0.8, 'sine', 0.45); tone(220, 60, 0.3, 'square', 0.05); },
      energy: function () { tone(200, 1800, 0.25, 'sawtooth', 0.06); noise(0.4, 0.2); tone(1800, 300, 0.5, 'sine', 0.08); },
      snap: function () { noise(0.06, 0.35); tone(2400, 3200, 0.05, 'square', 0.04); tone(900, 2600, 0.3, 'sine', 0.04); },
      field: function () { tone(110, 220, 0.6, 'triangle', 0.08); tone(330, 440, 0.6, 'sine', 0.04); },
      portal: function () { tone(120, 900, 1.1, 'sine', 0.08); tone(240, 1800, 1.1, 'triangle', 0.03); },
      lift: function () { tone(200, 600, 0.9, 'sine', 0.06); },
      laser: function () { tone(1400, 2200, 0.08, 'square', 0.03); tone(2200, 900, 0.18, 'sawtooth', 0.03); },
      powerUp: function () {
        [0, 110, 220, 330, 440].forEach(function (d, i) { setTimeout(function () { tone(300 + i * 180, 600 + i * 300, 0.18, 'sawtooth', 0.04); }, d); });
        setTimeout(function () { noise(0.5, 0.2); }, 520);
      },
      powerDown: function () { tone(900, 120, 0.6, 'sawtooth', 0.04); },
      boot: function () {
        [0, 120, 240, 420].forEach(function (d, i) {
          setTimeout(function () { tone(500 + i * 220, 0, 0.12, 'sine', 0.06); }, d);
        });
      }
    };
  })();

  function speak(text) {
    if (S.muted || TEST || !('speechSynthesis' in window)) return;
    try {
      var u = new SpeechSynthesisUtterance(text);
      u.rate = 1.02; u.pitch = 0.9;
      var vs = window.speechSynthesis.getVoices() || [];
      var pick = vs.find(function (v) { return /en-GB/i.test(v.lang) && /male|daniel|arthur/i.test(v.name); }) ||
        vs.find(function (v) { return /en-GB/i.test(v.lang); }) || vs.find(function (v) { return /^en/i.test(v.lang); });
      if (pick) u.voice = pick;
      window.speechSynthesis.speak(u);
    } catch (e) { /* no voice, no problem */ }
  }

  // ---------------------------------------------------------------- helpers
  function rgba(a) { return 'rgba(' + THEMES[S.theme].rgb + ',' + a + ')'; }
  function col() { return THEMES[S.theme].c; }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  var toastTimer = null;
  function toast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.toast.classList.remove('on'); }, 1400);
  }
  function setTheme(i) {
    S.theme = (i + THEMES.length) % THEMES.length;
    var t = THEMES[S.theme];
    document.documentElement.style.setProperty('--c', t.c);
    document.documentElement.style.setProperty('--rgb', t.rgb);
  }
  function flash() {
    el.flash.classList.add('on');
    setTimeout(function () { el.flash.classList.remove('on'); }, 40);
    el.stage.classList.remove('shake');
    void el.stage.offsetWidth;
    el.stage.classList.add('shake');
  }

  // ---------------------------------------------------------------- panels
  var PANEL_DEFS = [
    { id: 'systems', title: 'SYSTEMS', side: 'l', y: 0.11, w: 270, h: 228, open: true },
    { id: 'motion', title: 'MOTION TRACE', side: 'r', y: 0.11, w: 290, h: 178, open: true },
    { id: 'powers', title: 'POWERS', side: 'r', y: 0.36, w: 290, h: 176, open: false },
    { id: 'radar', title: 'RADAR', side: 'l', y: 0.6, w: 230, h: 238, open: false },
    { id: 'doom', title: 'DOOMSDAY COUNTDOWN', side: 'r', y: 0.6, w: 300, h: 158, open: false }
  ];
  var HEADER_H = 40;
  var POWER_LIST = [
    ['smash', 'GROUND SMASH', 'slam a fist down'],
    ['energy', 'ENERGY BLAST', 'push an open palm at the camera'],
    ['snap', 'SCATTER', 'snap your fingers'],
    ['field', 'FORCE FIELD', 'pull two open hands apart'],
    ['portal', 'PORTAL', 'point and draw a circle'],
    ['lift', 'LEVITATE', 'raise an open palm slowly'],
    ['laser', 'LASER', 'point one finger']
  ];

  function bars(rows) {
    return rows.map(function (r) {
      return '<div class="bar-row"><span class="lbl">' + r + '</span><span class="bar"><span class="fill" data-bar="' + r +
        '"></span></span><span class="val" data-val="' + r + '">0</span></div>';
    }).join('');
  }

  function buildPanels() {
    el.panels.innerHTML = '';
    S.panels = PANEL_DEFS.map(function (d) {
      var p = document.createElement('div');
      p.className = 'panel';
      p.dataset.id = d.id;
      var body = '';
      if (d.id === 'systems') {
        body = bars(['TRACKING', 'GRIP', 'OPENNESS', 'SPEED', 'POWER']) +
          '<div class="kv"><span>BLASTS <b data-k="blasts">0</b></span><span>MODE <b data-k="mode">-</b></span><span><b data-k="theme"></b></span></div>';
      } else if (d.id === 'motion') {
        body = '<canvas data-c="motion" height="110"></canvas><div class="kv"><span>HAND A <b data-k="spdA">0</b> px/s</span><span>HAND B <b data-k="spdB">0</b> px/s</span></div>';
      } else if (d.id === 'radar') {
        body = '<canvas data-c="radar" height="170"></canvas>';
      } else if (d.id === 'powers') {
        body = POWER_LIST.map(function (q) {
          return '<div class="pw-row" data-pw="' + q[0] + '"><b>' + q[1] + '</b><span>' + q[2] + '</span><i data-k="n-' + q[0] + '">0</i></div>';
        }).join('') + '<div class="kv"><span>POWERS <b data-k="pwon">ON</b></span><span>VOICE <b data-k="voice">OFF</b></span></div>';
      } else if (d.id === 'doom') {
        body = '<div class="count" data-k="count">--:--:--:--</div><div class="count-sub" data-k="countsub">DAYS HRS MIN SEC TO RELEASE (INDIA)</div>';
      }
      p.innerHTML = '<div class="ph"><span>' + d.title + '</span><span class="chip"></span></div><div class="pb">' + body + '</div>';
      el.panels.appendChild(p);
      return {
        id: d.id, def: d, el: p, chip: p.querySelector('.chip'),
        x: 0, y: 0, w: d.w, h: d.h, open: d.open, vx: 0, vy: 0, z: 1,
        grabBy: null, offX: 0, offY: 0, tx: 0, ty: 0, hover: false,
        canvas: p.querySelector('canvas'),
        refs: collectRefs(p)
      };
    });
    resetPanels();
  }

  function collectRefs(p) {
    var r = {};
    p.querySelectorAll('[data-bar]').forEach(function (n) { r['bar:' + n.dataset.bar] = n; });
    p.querySelectorAll('[data-val]').forEach(function (n) { r['val:' + n.dataset.val] = n; });
    p.querySelectorAll('[data-k]').forEach(function (n) { r[n.dataset.k] = n; });
    p.querySelectorAll('[data-pw]').forEach(function (n) { r['pw:' + n.dataset.pw] = n; });
    return r;
  }

  function resetPanels() {
    S.panels.forEach(function (p) {
      var w = p.w * S.ui;
      p.x = p.def.side === 'l' ? S.W * 0.025 : S.W * 0.975 - w;
      p.y = Math.max(52, S.H * p.def.y);
      if (p.def.side === 'r' && p.def.id === 'doom') p.y = Math.min(p.y, S.H - 160 * S.ui - 90);
      p.vx = p.vy = 0; p.grabBy = null; p.open = p.def.open;
    });
  }

  function panelH(p) { return (p.open ? p.h : HEADER_H) * S.ui; }
  function panelAt(x, y) {
    var best = null;
    S.panels.forEach(function (p) {
      if (x >= p.x && x <= p.x + p.w * S.ui && y >= p.y && y <= p.y + panelH(p)) {
        if (!best || p.z > best.z) best = p;
      }
    });
    return best;
  }
  function toggle(p) {
    p.open = !p.open;
    p.el.classList.remove('pop'); void p.el.offsetWidth; p.el.classList.add('pop');
    if (p.open) Snd.open(); else Snd.close();
    toast(p.def.title + (p.open ? ' OPEN' : ' CLOSED'));
  }

  // ---------------------------------------------------------------- hologram core
  var SHAPES = ['GLOBE', 'REACTOR', 'LATTICE'];
  function shapeMesh(k) {
    var pts = [], lines = [], i, j;
    if (k === 0) { // globe: latitude and longitude rings
      var LAT = 7, LON = 14;
      for (i = 1; i < LAT; i++) {
        var phi = Math.PI * i / LAT;
        for (j = 0; j < LON; j++) {
          var th = 2 * Math.PI * j / LON;
          pts.push([Math.sin(phi) * Math.cos(th), Math.cos(phi), Math.sin(phi) * Math.sin(th)]);
        }
      }
      for (i = 0; i < LAT - 1; i++) for (j = 0; j < LON; j++) {
        var a = i * LON + j;
        lines.push([a, i * LON + (j + 1) % LON]);
        if (i < LAT - 2) lines.push([a, a + LON]);
      }
    } else if (k === 1) { // torus
      var U = 16, V = 8;
      for (i = 0; i < U; i++) for (j = 0; j < V; j++) {
        var u = 2 * Math.PI * i / U, v = 2 * Math.PI * j / V, R = 0.72, r = 0.3;
        pts.push([(R + r * Math.cos(v)) * Math.cos(u), r * Math.sin(v), (R + r * Math.cos(v)) * Math.sin(u)]);
        lines.push([i * V + j, i * V + (j + 1) % V]);
        lines.push([i * V + j, ((i + 1) % U) * V + j]);
      }
    } else { // cube lattice
      var N = 3;
      for (i = 0; i < N; i++) for (j = 0; j < N; j++) for (var l = 0; l < N; l++) {
        pts.push([i - 1, j - 1, l - 1].map(function (q) { return q * 0.62; }));
      }
      var id = function (a, b, c) { return a * N * N + b * N + c; };
      for (i = 0; i < N; i++) for (j = 0; j < N; j++) for (l = 0; l < N; l++) {
        if (i < N - 1) lines.push([id(i, j, l), id(i + 1, j, l)]);
        if (j < N - 1) lines.push([id(i, j, l), id(i, j + 1, l)]);
        if (l < N - 1) lines.push([id(i, j, l), id(i, j, l + 1)]);
      }
    }
    return { pts: pts, lines: lines };
  }
  var MESHES = [shapeMesh(0), shapeMesh(1), shapeMesh(2)];

  function resetHolo() {
    var h = S.holo;
    h.x = S.W / 2; h.y = S.H * 0.5; h.r = Math.min(S.W, S.H) * 0.17; h.rx = 0.4; h.ry = 0; h.vx = 0; h.vy = 0.4;
    h.grabBy = null; h.two = null;
  }
  function nearHolo(x, y, k) { return Math.hypot(x - S.holo.x, y - S.holo.y) < S.holo.r * (k || 1.1); }

  // ---------------------------------------------------------------- effects
  function blastAt(x, y) {
    S.blasts++;
    S.waves.push({ x: x, y: y, r: 10, a: 1 }, { x: x, y: y, r: 2, a: 0.8, slow: true });
    for (var i = 0; i < 70; i++) {
      var ang = Math.random() * Math.PI * 2, sp = 300 + Math.random() * 900;
      S.particles.push({ x: x, y: y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 0.5 + Math.random() * 0.6, t: 0 });
    }
    // push panels away from the blast
    S.panels.forEach(function (p) {
      if (p.grabBy) return;
      var cx = p.x + p.w * S.ui / 2, cy = p.y + panelH(p) / 2, dx = cx - x, dy = cy - y, d = Math.hypot(dx, dy) || 1;
      var reach = Math.max(S.W, S.H) * 0.55;
      if (d < reach) { var f = 1700 * (1 - d / reach); p.vx += dx / d * f; p.vy += dy / d * f; }
    });
    var hd = Math.hypot(S.holo.x - x, S.holo.y - y);
    S.holo.vy += 6 * Math.max(0.2, 1 - hd / S.W); S.holo.pulse = 1;
    flash();
    Snd.blast();
    toast('PULSE FIRED  ' + S.blasts);
  }
  function ripple(x, y) { S.ripples.push({ x: x, y: y, r: 6, a: 1 }); }

  // ---------------------------------------------------------------- powers
  function usedPower(id, label) {
    S.counts[id]++; S.lastPower = id; S.lastPowerAt = performance.now();
    if (label) toast(label);
  }
  function burst(x, y, n, speed, life, white) {
    for (var i = 0; i < n; i++) {
      var ang = Math.random() * Math.PI * 2, sp = speed * (0.3 + Math.random() * 0.9);
      S.particles.push({ x: x, y: y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: life * (0.6 + Math.random() * 0.7), t: 0, w: white && Math.random() < 0.4 });
    }
  }
  function pushPanels(x, y, force, reach) {
    S.panels.forEach(function (p) {
      if (p.grabBy) return;
      var cx = p.x + p.w * S.ui / 2, cy = p.y + panelH(p) / 2, dx = cx - x, dy = cy - y, d = Math.hypot(dx, dy) || 1;
      if (d < reach) { var f = force * (1 - d / reach); p.vx += dx / d * f; p.vy += dy / d * f; }
    });
  }
  function pushDebris(x, y, force, reach) {
    S.debris.forEach(function (b) {
      var dx = b.x - x, dy = b.y - y, d = Math.hypot(dx, dy) || 1;
      if (d < reach) { var f = force * (1 - d / reach); b.vx += dx / d * f; b.vy += dy / d * f; b.vr += (Math.random() - 0.5) * 8; }
    });
  }

  // Fist slammed down: the floor cracks and a shockwave runs along it.
  function groundSmash(x, y) {
    var gy = S.H - 18;
    var cracks = [];
    for (var i = 0; i < 9; i++) {
      var ang = -Math.PI + (i + 0.5) / 9 * Math.PI, pts = [[x, gy]], cx = x, cy = gy, len = 60 + Math.random() * 160;
      for (var k = 0; k < 6; k++) {
        cx += Math.cos(ang + (Math.random() - 0.5) * 0.9) * len / 6; cy += Math.sin(ang + (Math.random() - 0.5) * 0.9) * len / 6 * 0.5;
        pts.push([cx, cy]);
      }
      cracks.push(pts);
    }
    S.quakes.push({ x: x, gy: gy, fy: y, t: 0, cracks: cracks });
    for (var j = 0; j < 80; j++) {
      var sx = x + (Math.random() - 0.5) * 260;
      S.particles.push({ x: sx, y: gy, vx: (sx - x) * 2.5, vy: -200 - Math.random() * 700, life: 0.6 + Math.random() * 0.6, t: 0, g: 1400 });
    }
    pushPanels(x, S.H + 200, 2200, Math.max(S.W, S.H) * 0.9);
    S.debris.forEach(function (b) { var d = Math.abs(b.x - x); b.vy -= 400 + 900 * Math.max(0, 1 - d / S.W); b.vr += (Math.random() - 0.5) * 10; });
    S.holo.vy += 3; S.holo.pulse = 1;
    flash(); el.stage.classList.remove('quake'); void el.stage.offsetWidth; el.stage.classList.add('quake');
    Snd.smash();
    usedPower('smash', 'GROUND SMASH');
  }

  // Open palm pushed at the camera: a ball of energy bursts out of it.
  function energyBlast(x, y) {
    S.orbs.push({ x: x, y: y, t: 0 });
    S.waves.push({ x: x, y: y, r: 20, a: 1 }, { x: x, y: y, r: 8, a: 1, slow: true }, { x: x, y: y, r: 2, a: 0.7, slow: true });
    burst(x, y, 110, 1300, 0.9, true);
    pushPanels(x, y, 2600, Math.max(S.W, S.H) * 0.7);
    pushDebris(x, y, 1600, Math.max(S.W, S.H) * 0.7);
    S.holo.vy += 5; S.holo.pulse = 1;
    flash();
    Snd.energy();
    usedPower('energy', 'ENERGY BLAST');
  }

  // Finger snap: sparks fly everywhere, debris scatters and portals close.
  function snapScatter(x, y) {
    for (var i = 0; i < 160; i++) {
      var ang = Math.random() * Math.PI * 2, sp = 200 + Math.random() * 1400;
      S.sparks.push({ x: x, y: y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, t: 0, life: 0.6 + Math.random() * 0.9, hue: Math.random() < 0.35 ? 'w' : 'c' });
    }
    S.ripples.push({ x: x, y: y, r: 4, a: 1 }, { x: x, y: y, r: 14, a: 0.8 });
    pushDebris(x, y, 1400, Math.max(S.W, S.H));
    S.portals.forEach(function (q) { q.closing = true; });
    Snd.snap();
    usedPower('snap', 'SCATTER');
  }

  function openPortal(x, y, r) {
    if (S.portals.length >= 3) S.portals.shift();
    S.portals.push({ x: x, y: y, r: Math.max(60, Math.min(r * 1.4, Math.min(S.W, S.H) * 0.3)), t: 0, life: 8, closing: false, k: 0, spin: 0 });
    Snd.portal();
    usedPower('portal', 'PORTAL OPEN');
  }

  function spawnDebris() {
    var n = 16;
    for (var i = 0; i < n; i++) {
      var sz = 8 + Math.random() * 18, pts = [], m = 5 + Math.floor(Math.random() * 3);
      for (var k = 0; k < m; k++) { var a = k / m * Math.PI * 2; pts.push([Math.cos(a) * sz * (0.6 + Math.random() * 0.5), Math.sin(a) * sz * (0.6 + Math.random() * 0.5)]); }
      S.debris.push({ x: S.W * (0.06 + 0.88 * (i + Math.random()) / n), y: S.H - 14, vx: 0, vy: 0, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 1.5,
        size: sz, pts: pts, h: 0.35 + Math.random() * 0.65, phase: Math.random() * 6, rest: 0 });
    }
  }

  function setPowers(on, quiet) {
    if (S.powers === on) { if (!quiet) toast(on ? 'POWERS ALREADY ONLINE' : 'POWERS ALREADY OFFLINE'); return; }
    S.powers = on;
    if (on) {
      (S.visible || []).forEach(function (t) { S.waves.push({ x: t.palm.x, y: t.palm.y, r: 10, a: 1 }); burst(t.palm.x, t.palm.y, 50, 900, 0.7, true); });
      S.waves.push({ x: S.W / 2, y: S.H / 2, r: 10, a: 1 }, { x: S.W / 2, y: S.H / 2, r: 4, a: 0.8, slow: true });
      flash(); Snd.powerUp();
      toast('POWERS ONLINE');
      if (!quiet) speak('Power systems online.');
    } else {
      S.field = null; S.portals.forEach(function (q) { q.closing = true; }); S.lift = 0;
      Snd.powerDown(); toast('POWERS OFFLINE');
    }
  }

  // Optional voice switch: say "power up" or "power down". Uses the browser's own
  // speech recognition, so it only works where the browser offers it.
  function startVoice() {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { S.voice.on = false; toast('VOICE NOT AVAILABLE IN THIS BROWSER'); return; }
    if (S.voice.rec) return;
    var rec;
    try { rec = new SR(); } catch (e) { toast('VOICE NOT AVAILABLE'); return; }
    rec.continuous = true; rec.interimResults = false; rec.lang = 'en-IN';
    rec.onresult = function (ev) {
      for (var i = ev.resultIndex; i < ev.results.length; i++) {
        handleSpeech(ev.results[i][0].transcript);
      }
    };
    rec.onerror = function (ev) {
      if (ev && (ev.error === 'not-allowed' || ev.error === 'service-not-allowed' || ev.error === 'audio-capture')) {
        S.voice.on = false; S.voice.rec = null; toast('VOICE BLOCKED: CHECK THE MICROPHONE PERMISSION');
      }
    };
    rec.onend = function () {
      if (S.voice.on && S.voice.rec === rec) setTimeout(function () { try { rec.start(); } catch (e) { /* already running */ } }, 300);
      else if (S.voice.rec === rec) S.voice.rec = null;
    };
    S.voice.rec = rec; S.voice.on = true;
    try { rec.start(); toast('VOICE ON: SAY POWER UP'); } catch (e) { S.voice.on = false; S.voice.rec = null; toast('VOICE NOT AVAILABLE'); }
  }
  function stopVoice() {
    S.voice.on = false;
    var rec = S.voice.rec; S.voice.rec = null;
    if (rec) { try { rec.stop(); } catch (e) { /* ignore */ } }
    toast('VOICE OFF');
  }
  function handleSpeech(text) {
    var w = (text || '').toLowerCase();
    if (/power(ed)?\s*-?\s*up|powerup/.test(w)) setPowers(true);
    else if (/power(ed)?\s*-?\s*down|powerdown/.test(w)) setPowers(false);
  }

  // ---------------------------------------------------------------- input sources
  function demoHands() {
    var d = S.demo, out = [];
    var size = Math.min(S.W, S.H) * 0.13;
    if (d.touches.length) {
      d.touches.slice(0, 2).forEach(function (t, i) {
        out.push(G.makeHand(t.x, t.y, size, 'pinch', S.W, S.H, i === 1));
      });
      return out;
    }
    if (!d.active) return out;
    var pose = d.fist ? 'fist' : d.down ? 'pinch' : d.point ? 'point' : 'open';
    out.push(G.makeHand(d.x, d.y, size, pose, S.W, S.H, false));
    if (d.two) out.push(G.makeHand(S.W - d.x, d.y, size, pose, S.W, S.H, true));
    return out;
  }

  function currentAnalyses(now) {
    if (S.injected) return S.injected.map(function (lm) { return G.analyzeHand(lm, S.W, S.H, false); });
    if (S.mode === 'demo') return demoHands().map(function (lm) { return G.analyzeHand(lm, S.W, S.H, false); });
    if (S.mode === 'camera' && S.landmarker) {
      var v = el.cam;
      if (v.readyState >= 2 && v.currentTime !== S.lastVideoTime) {
        S.lastVideoTime = v.currentTime;
        try { S.lastResult = S.landmarker.detectForVideo(v, now); } catch (e) { S.lastResult = null; }
      }
      var res = S.lastResult;
      if (!res || !res.landmarks) return [];
      var vw = v.videoWidth || 1280, vh = v.videoHeight || 720;
      var sc = Math.max(S.W / vw, S.H / vh), dw = vw * sc, dh = vh * sc;
      var ox = (S.W - dw) / 2, oy = (S.H - dh) / 2;
      return res.landmarks.map(function (lm, i) {
        var a = G.analyzeHand(lm, dw, dh, true, ox, oy);
        var hs = res.handedness && res.handedness[i] && res.handedness[i][0];
        a.score = hs ? hs.score : 0.9;
        return a;
      });
    }
    return [];
  }

  // ---------------------------------------------------------------- per-frame logic
  function updateHands(now, dtMs) {
    var analyses = currentAnalyses(now);
    var pairs = G.matchHands(S.trackers, analyses, Math.max(S.W, S.H) * 0.35);
    var seen = {};
    var events = [];
    pairs.forEach(function (pr) {
      var t = pr.tracker;
      if (!t) { t = G.createTracker(S.nextId++); S.trackers.push(t); }
      seen[t.id] = true;
      t.update(pr.analysis, now, dtMs).forEach(function (e) { e.t = t; events.push(e); });
    });
    S.trackers = S.trackers.filter(function (t) {
      if (seen[t.id]) return true;
      if (now - t.lastSeen > 250) {
        t.lost().forEach(function (e) { e.t = t; events.push(e); });
        return false;
      }
      return true;
    });
    // label hands A and B by screen side, left first
    var vis = S.trackers.filter(function (t) { return seen[t.id]; }).sort(function (a, b) { return a.palm.x - b.palm.x; });
    vis.forEach(function (t, i) { t.label = i === 0 ? 'A' : 'B'; });
    S.visible = vis;
    events.forEach(handleEvent);
  }

  function handleEvent(e) {
    var t = e.t, p;
    switch (e.type) {
      case 'pinchStart':
        p = panelAt(e.x, e.y);
        if (p && !p.grabBy) {
          p.grabBy = t.id; p.offX = e.x - p.x; p.offY = e.y - p.y; p.z = ++S.zTop; p.vx = p.vy = 0;
          Snd.grab();
        } else if (!p && nearHolo(e.x, e.y, 1.15) && !S.holo.grabBy) {
          S.holo.grabBy = t.id; S.holo.offX = e.x - S.holo.x; S.holo.offY = e.y - S.holo.y;
          Snd.grab();
        } else if (!p) {
          ripple(e.x, e.y); Snd.tap();
        }
        break;
      case 'pinchEnd':
        S.panels.forEach(function (q) {
          if (q.grabBy === t.id) {
            q.grabBy = null;
            q.vx = Math.max(-2600, Math.min(2600, q.vx));
            q.vy = Math.max(-2600, Math.min(2600, q.vy));
            Snd.drop();
          }
        });
        if (S.holo.grabBy === t.id) S.holo.grabBy = null;
        break;
      case 'tap':
        p = panelAt(e.x, e.y);
        if (p) toggle(p);
        else if (nearHolo(e.x, e.y, 1.15)) {
          S.holo.shape = (S.holo.shape + 1) % SHAPES.length; S.holo.pulse = 1;
          Snd.open(); toast('CORE: ' + SHAPES[S.holo.shape]);
        }
        break;
      case 'fistStart': Snd.charge(); break;
      case 'armed': Snd.armed(); break;
      case 'blast': blastAt(e.x, e.y); break;
      case 'smash': if (S.powers) groundSmash(e.x, e.y); break;
      case 'push': if (S.powers) energyBlast(e.x, e.y); break;
      case 'snap': if (S.powers) snapScatter(e.x, e.y); break;
      case 'circle': if (S.powers) openPortal(e.x, e.y, e.r); break;
      case 'pointStart': if (S.powers) { Snd.laser(); usedPower('laser'); } break;
      case 'swipe':
        // no colour change in demo mode, while the palm is spinning the core,
        // or while both hands are open (that is the force field)
        var openHands = (S.visible || []).filter(function (q) { return q.a && q.a.open && !q.pinching; }).length;
        if (S.mode === 'demo' || nearHolo(t.palm.x, t.palm.y, 1.3) || openHands >= 2 || S.field) break;
        setTheme(S.theme + e.dir); Snd.swipe(); toast(THEMES[S.theme].name);
        break;
    }
    if (S.onEvent) S.onEvent(e);
  }

  function updateWorld(now, dt) {
    var vis = S.visible || [];
    var byId = {};
    vis.forEach(function (t) { byId[t.id] = t; });

    // panels
    S.panels.forEach(function (p) {
      var t = p.grabBy ? byId[p.grabBy] : null;
      if (p.grabBy && !t) p.grabBy = null;
      if (t) {
        var nx = t.pos.x - p.offX, ny = t.pos.y - p.offY;
        var px = p.x, py = p.y;
        p.x = lerp(p.x, nx, 0.65); p.y = lerp(p.y, ny, 0.65);
        p.vx = (p.x - px) / dt; p.vy = (p.y - py) / dt;
      } else {
        p.x += p.vx * dt; p.y += p.vy * dt;
        var damp = Math.exp(-dt * 3.2); p.vx *= damp; p.vy *= damp;
        var w = p.w * S.ui, h = panelH(p);
        if (p.x < 0) { p.x = 0; p.vx = Math.abs(p.vx) * 0.55; }
        if (p.x + w > S.W) { p.x = S.W - w; p.vx = -Math.abs(p.vx) * 0.55; }
        if (p.y < 44) { p.y = 44; p.vy = Math.abs(p.vy) * 0.55; }
        if (p.y + h > S.H) { p.y = S.H - h; p.vy = -Math.abs(p.vy) * 0.55; }
      }
      p.hover = vis.some(function (t2) {
        return t2.pos.x >= p.x && t2.pos.x <= p.x + p.w * S.ui && t2.pos.y >= p.y && t2.pos.y <= p.y + panelH(p);
      });
    });

    // hologram core
    var h = S.holo;
    var pinchers = vis.filter(function (t) {
      return t.pinching && !S.panels.some(function (p) { return p.grabBy === t.id; });
    });
    if (pinchers.length >= 2) {
      var a = pinchers[0], b = pinchers[1];
      var d = Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y);
      var ang = Math.atan2(b.pos.y - a.pos.y, b.pos.x - a.pos.x);
      if (!h.two) { h.two = { d0: d, r0: h.r, ang0: ang, ry0: h.ry }; h.grabBy = null; toast('CORE: TWO-HAND CONTROL'); Snd.grab(); }
      var minR = Math.min(S.W, S.H) * 0.06, maxR = Math.min(S.W, S.H) * 0.48;
      h.r = Math.max(minR, Math.min(maxR, h.two.r0 * d / Math.max(h.two.d0, 1)));
      h.ry = h.two.ry0 + (ang - h.two.ang0) * 2;
      h.x = lerp(h.x, (a.pos.x + b.pos.x) / 2, 0.3); h.y = lerp(h.y, (a.pos.y + b.pos.y) / 2, 0.3);
      h.vy = 0;
    } else {
      if (h.two) { h.two = null; Snd.drop(); }
      var g = h.grabBy ? byId[h.grabBy] : null;
      if (h.grabBy && !g) h.grabBy = null;
      if (g) {
        var ox = h.x, oy = h.y;
        h.x = lerp(h.x, g.pos.x - h.offX, 0.6); h.y = lerp(h.y, g.pos.y - h.offY, 0.6);
        h.vy = (h.x - ox) / dt * 0.004; h.vx = -(h.y - oy) / dt * 0.004;
      }
      // open palm over the core spins it
      vis.forEach(function (t) {
        if (t.a && t.a.open && !t.pinching && nearHolo(t.palm.x, t.palm.y, 1.35)) {
          h.vy = lerp(h.vy, t.vel.x * 0.006, 0.25);
          h.vx = lerp(h.vx, -t.vel.y * 0.006, 0.25);
        }
      });
      h.vy = lerp(h.vy, 0.35, dt * 0.6);
      h.vx = lerp(h.vx, 0, dt * 0.8);
    }
    h.ry += h.vy * dt; h.rx += h.vx * dt;
    h.pulse = Math.max(0, h.pulse - dt * 1.8);

    updatePowers(now, dt, vis);

    // effects
    S.particles = S.particles.filter(function (q) {
      q.t += dt; q.x += q.vx * dt; q.y += q.vy * dt; q.vx *= 0.96; q.vy *= 0.96; if (q.g) q.vy += q.g * dt;
      return q.t < q.life;
    });
    S.sparks = S.sparks.filter(function (q) {
      q.t += dt; q.x += q.vx * dt; q.y += q.vy * dt; q.vx *= 0.93; q.vy = q.vy * 0.93 + 260 * dt; return q.t < q.life;
    });
    S.quakes = S.quakes.filter(function (q) { q.t += dt; return q.t < 1.4; });
    S.orbs = S.orbs.filter(function (o) { o.t += dt; return o.t < 0.8; });
    S.waves = S.waves.filter(function (w) { w.r += (w.slow ? 500 : 1400) * dt; w.a -= dt * (w.slow ? 1.1 : 1.6); return w.a > 0; });
    S.ripples = S.ripples.filter(function (r) { r.r += 160 * dt; r.a -= dt * 2.2; return r.a > 0; });

    // speed history for the motion trace
    ['A', 'B'].forEach(function (L, i) {
      var t = vis.find(function (q) { return q.label === L; });
      var arr = S.speedHist[i];
      arr.push(t ? Math.min(t.speed, 4000) : 0);
      if (arr.length > 140) arr.shift();
    });
  }

  function distToSeg(px, py, ax, ay, bx, by) {
    var dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy || 1;
    var u = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L));
    var qx = ax + u * dx, qy = ay + u * dy;
    return { d: Math.hypot(px - qx, py - qy), qx: qx, qy: qy, u: u };
  }

  function updatePowers(now, dt, vis) {
    var on = S.powers;
    var openHands = vis.filter(function (t) { return t.a && t.a.open && !t.pinching && !t.fist; });

    // Force field: two open hands, pulled wide apart
    var want = null;
    if (on && openHands.length >= 2) {
      var A = openHands[0], B = openHands[1];
      var d = Math.hypot(A.palm.x - B.palm.x, A.palm.y - B.palm.y);
      if (d > Math.max(S.W, S.H) * 0.28) want = { ax: A.palm.x, ay: A.palm.y, bx: B.palm.x, by: B.palm.y, d: d };
    }
    if (want && !S.field) { Snd.field(); usedPower('field', 'FORCE FIELD'); }
    if (want) S.field = want;
    S.fieldA = Math.max(0, Math.min(1, S.fieldA + (want ? dt * 4 : -dt * 3)));
    if (!want && S.fieldA === 0) S.field = null;
    if (S.field && S.fieldA > 0.3) {
      var f = S.field, nx = -(f.by - f.ay), ny = f.bx - f.ax, nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
      var bounce = function (q, keep) {
        var r = distToSeg(q.x, q.y, f.ax, f.ay, f.bx, f.by);
        if (r.d < 16 && r.u > 0.02 && r.u < 0.98) {
          var side = (q.x - r.qx) * nx + (q.y - r.qy) * ny >= 0 ? 1 : -1;
          var vn = q.vx * nx + q.vy * ny;
          if (vn * side < 0) { q.vx -= 2 * vn * nx * keep; q.vy -= 2 * vn * ny * keep; }
          q.x = r.qx + nx * side * 17; q.y = r.qy + ny * side * 17;
          return true;
        }
        return false;
      };
      S.particles.forEach(function (q) { bounce(q, 1); });
      S.sparks.forEach(function (q) { bounce(q, 1); });
      S.debris.forEach(function (q) { if (bounce(q, 0.8)) q.vr += 2; });
      S.panels.forEach(function (p) {
        if (p.grabBy) return;
        var cx = p.x + p.w * S.ui / 2, cy = p.y + panelH(p) / 2, r = distToSeg(cx, cy, f.ax, f.ay, f.bx, f.by);
        if (r.d < 70 && r.u > 0.05 && r.u < 0.95) {
          var side = (cx - r.qx) * nx + (cy - r.qy) * ny >= 0 ? 1 : -1;
          p.vx += nx * side * 900 * dt * 10; p.vy += ny * side * 900 * dt * 10;
        }
      });
    }

    // Levitate: an open palm rising slowly (not over the core, not in a force field)
    var rising = false, dropping = false;
    if (on && openHands.length === 1) {
      var t = openHands[0];
      if (!nearHolo(t.palm.x, t.palm.y, 1.35)) {
        if (t.vel.y < -60 && t.vel.y > -650 && Math.abs(t.vel.x) < 450) rising = true;
        if (t.vel.y > 250) dropping = t.vel.y > 900 ? 3 : 1.2;
      }
    }
    // rising lifts, lowering the palm drops, a still hand keeps things floating a while
    if (rising) S.lift = Math.min(1, S.lift + dt * 0.8);
    else if (dropping) S.lift = Math.max(0, S.lift - dt * dropping);
    else S.lift = Math.max(0, S.lift - dt * (vis.length ? 0.1 : 0.4));
    if (!on) S.lift = 0;
    if (S.lift > 0.02 && !S.debris.length) spawnDebris();
    if (S.lift > 0.15 && !S.lifting) { S.lifting = true; Snd.lift(); usedPower('lift', 'LEVITATE'); }
    if (S.lift < 0.02) S.lifting = false;
    var floor = S.H - 12;
    S.debris.forEach(function (b) {
      if (S.lift > 0.02) {
        var ty = floor - 10 - S.lift * S.H * 0.62 * b.h + Math.sin(now / 650 + b.phase) * 10;
        b.vy += (ty - b.y) * 6 * dt; b.vy *= Math.exp(-dt * 2.2);
        b.vx += Math.sin(now / 900 + b.phase * 3) * 20 * dt; b.vx *= Math.exp(-dt * 1.5);
        b.rest = 0;
      } else {
        b.vy += 1700 * dt; b.vx *= Math.exp(-dt * 1.2);
      }
      b.x += b.vx * dt; b.y += b.vy * dt; b.rot += b.vr * dt; b.vr *= Math.exp(-dt * 0.8);
      if (b.y > floor) { b.y = floor; b.vy = -Math.abs(b.vy) * 0.35; if (Math.abs(b.vy) < 40) b.vy = 0; b.rest += dt; }
      if (b.x < 10) { b.x = 10; b.vx = Math.abs(b.vx) * 0.6; }
      if (b.x > S.W - 10) { b.x = S.W - 10; b.vx = -Math.abs(b.vx) * 0.6; }
      if (b.y < 50) { b.y = 50; b.vy = Math.abs(b.vy) * 0.5; }
    });
    // debris that has lain on the floor a while fades away
    S.debris = S.debris.filter(function (b) { return b.rest < 3; });

    // Laser: a pointing finger fires a beam, and its path leaves a trail
    var live = {};
    vis.forEach(function (t) {
      if (!on || !t.pointing) return;
      live[t.id] = true;
      var P = t.a.points, dx = P[8].x - P[5].x, dy = P[8].y - P[5].y, dl = Math.hypot(dx, dy) || 1;
      dx /= dl; dy /= dl;
      var L = S.lasers[t.id] || (S.lasers[t.id] = { trail: [] });
      var x0 = P[8].x, y0 = P[8].y, step = 14, hit = null, x = x0, y = y0, maxL = Math.hypot(S.W, S.H);
      for (var s2 = 0; s2 < maxL; s2 += step) {
        x = x0 + dx * s2; y = y0 + dy * s2;
        if (x < 0 || y < 0 || x > S.W || y > S.H) break;
        if (s2 > 30) {
          var p = panelAt(x, y);
          if (p) { hit = { kind: 'panel', p: p }; break; }
          if (nearHolo(x, y, 0.9)) { hit = { kind: 'core' }; break; }
        }
      }
      L.x0 = x0; L.y0 = y0; L.x1 = x; L.y1 = y; L.hit = hit; L.seen = now;
      L.trail.push({ x: x0, y: y0, t: now });
      while (L.trail.length && now - L.trail[0].t > 600) L.trail.shift();
      if (hit) {
        if (Math.random() < 0.7) S.particles.push({ x: x, y: y, vx: (Math.random() - 0.5) * 500 - dx * 200, vy: (Math.random() - 0.5) * 500 - dy * 200, life: 0.25 + Math.random() * 0.3, t: 0, w: true });
        if (hit.kind === 'panel' && !hit.p.grabBy) { hit.p.vx += dx * 1400 * dt; hit.p.vy += dy * 1400 * dt; }
        if (hit.kind === 'core') { S.holo.pulse = Math.max(S.holo.pulse, 0.6); S.holo.vy += 2 * dt; }
      }
      // debris in the beam gets knocked along it
      S.debris.forEach(function (b) {
        var r = distToSeg(b.x, b.y, x0, y0, x, y);
        if (r.d < b.size + 6) { b.vx += dx * 900 * dt; b.vy += dy * 900 * dt; b.vr += 3 * dt; }
      });
    });
    Object.keys(S.lasers).forEach(function (id) {
      var L = S.lasers[id];
      if (!live[id]) { L.x0 = null; while (L.trail.length && now - L.trail[0].t > 600) L.trail.shift(); if (!L.trail.length) delete S.lasers[id]; }
    });

    // Portals: grow open, spin, pull sparks in, then close
    S.portals = S.portals.filter(function (q) {
      q.t += dt; q.spin += dt * 2.4;
      if (q.t > q.life) q.closing = true;
      q.k = q.closing ? Math.max(0, q.k - dt * 2.5) : Math.min(1, q.k + dt * 2.2);
      var R = q.r * q.k;
      var pull = function (o) {
        var dx = q.x - o.x, dy = q.y - o.y, d = Math.hypot(dx, dy) || 1;
        if (d < R * 2.2 && d > 4) { o.vx += dx / d * 1600 * dt + dy / d * 900 * dt; o.vy += dy / d * 1600 * dt - dx / d * 900 * dt; }
      };
      S.particles.forEach(pull); S.sparks.forEach(pull);
      S.debris.forEach(function (b) { var dd = Math.hypot(q.x - b.x, q.y - b.y); if (dd < R * 1.6) pull(b); });
      if (!q.closing && Math.random() < 0.9) {
        var a = Math.random() * Math.PI * 2;
        S.particles.push({ x: q.x + Math.cos(a) * R, y: q.y + Math.sin(a) * R, vx: -Math.sin(a) * 260, vy: Math.cos(a) * 260, life: 0.4 + Math.random() * 0.4, t: 0, w: Math.random() < 0.3 });
      }
      return !(q.closing && q.k === 0);
    });
  }

  // ---------------------------------------------------------------- drawing
  function drawGridAndFrame(now) {
    var W = S.W, H = S.H, c = 26;
    ctx.strokeStyle = rgba(0.55); ctx.lineWidth = 2;
    [[14, 52, 1, 1], [W - 14, 52, -1, 1], [14, H - 14, 1, -1], [W - 14, H - 14, -1, -1]].forEach(function (k) {
      ctx.beginPath(); ctx.moveTo(k[0], k[1] + c * k[3]); ctx.lineTo(k[0], k[1]); ctx.lineTo(k[0] + c * k[2], k[1]); ctx.stroke();
    });
    // slow sweeping line
    var sy = 52 + ((now / 18) % (H - 60));
    var gr = ctx.createLinearGradient(0, sy - 30, 0, sy);
    gr.addColorStop(0, rgba(0)); gr.addColorStop(1, rgba(0.08));
    ctx.fillStyle = gr; ctx.fillRect(0, sy - 30, W, 30);
  }

  function drawHolo(now) {
    var h = S.holo, mesh = MESHES[h.shape];
    var cx = Math.cos(h.rx), sx = Math.sin(h.rx), cy = Math.cos(h.ry), sy = Math.sin(h.ry);
    var r = h.r * (1 + h.pulse * 0.12);
    var proj = mesh.pts.map(function (p) {
      var x = p[0] * cy + p[2] * sy, z = -p[0] * sy + p[2] * cy;
      var y = p[1] * cx - z * sx; z = p[1] * sx + z * cx;
      var k = 2.6 / (2.6 + z);
      return [h.x + x * r * k, h.y + y * r * k, z];
    });
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // outer rings
    ctx.strokeStyle = rgba(0.25); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(h.x, h.y, r * 1.32, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([4, 10]);
    ctx.beginPath(); ctx.arc(h.x, h.y, r * 1.5, now / 2200, now / 2200 + Math.PI * 1.6); ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 3; ctx.strokeStyle = rgba(0.5);
    ctx.beginPath(); ctx.arc(h.x, h.y, r * 1.32, -now / 900, -now / 900 + 0.8); ctx.stroke();
    // mesh
    ctx.lineWidth = 1.2;
    mesh.lines.forEach(function (l) {
      var a = proj[l[0]], b = proj[l[1]];
      var depth = (2 - (a[2] + b[2]) / 2) / 3;
      ctx.strokeStyle = rgba(0.15 + depth * 0.55 + h.pulse * 0.3);
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
    });
    ctx.fillStyle = rgba(0.9);
    proj.forEach(function (p) { if (p[2] < 0.2) ctx.fillRect(p[0] - 1.5, p[1] - 1.5, 3, 3); });
    // glow centre
    var g = ctx.createRadialGradient(h.x, h.y, 0, h.x, h.y, r * 0.6);
    g.addColorStop(0, rgba(0.35 + h.pulse * 0.4)); g.addColorStop(1, rgba(0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(h.x, h.y, r * 0.6, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    // label
    ctx.fillStyle = rgba(0.85); ctx.font = '11px "Share Tech Mono", monospace'; ctx.textAlign = 'center';
    var lab = 'CORE // ' + SHAPES[h.shape] + '  ' + Math.round(h.r * 2) + ' PX';
    if (h.two) lab = 'TWO-HAND CONTROL  ' + Math.round(h.r * 2) + ' PX';
    ctx.fillText(lab, h.x, h.y + r * 1.32 + 18);
    ctx.textAlign = 'left';
  }

  function drawHand(t, now) {
    var a = t.a, P = a.points;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // bones
    ctx.strokeStyle = rgba(0.55); ctx.lineWidth = 2;
    BONES.forEach(function (b) {
      ctx.beginPath(); ctx.moveTo(P[b[0]].x, P[b[0]].y); ctx.lineTo(P[b[1]].x, P[b[1]].y); ctx.stroke();
    });
    ctx.fillStyle = rgba(0.9);
    P.forEach(function (q, i) {
      var r = TIPS.indexOf(i) >= 0 ? 4.5 : 2.5;
      ctx.beginPath(); ctx.arc(q.x, q.y, r, 0, Math.PI * 2); ctx.fill();
    });
    TIPS.forEach(function (i) {
      ctx.strokeStyle = rgba(0.45); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(P[i].x, P[i].y, 10, 0, Math.PI * 2); ctx.stroke();
    });

    // palm reactor rings, spinning faster with hand speed
    var spin = S.ringSpin[t.id] || 0;
    spin += (0.02 + Math.min(t.speed, 3000) / 3000 * 0.35);
    S.ringSpin[t.id] = spin;
    var R = a.size * 0.75, cxp = t.palm.x, cyp = t.palm.y;
    ctx.lineWidth = 2; ctx.strokeStyle = rgba(0.35 + a.openness * 0.5);
    for (var k = 0; k < 3; k++) {
      ctx.beginPath(); ctx.arc(cxp, cyp, R, spin + k * 2.09, spin + k * 2.09 + 1.4); ctx.stroke();
    }
    ctx.lineWidth = 1; ctx.strokeStyle = rgba(0.3);
    ctx.setLineDash([3, 6]);
    ctx.beginPath(); ctx.arc(cxp, cyp, R * 1.3, -spin * 0.6, -spin * 0.6 + Math.PI * 1.5); ctx.stroke();
    ctx.setLineDash([]);
    // tick marks
    for (var m = 0; m < 24; m++) {
      var an = m / 24 * Math.PI * 2 + spin * 0.3, r1 = R * 1.08, r2 = R * (m % 6 === 0 ? 1.22 : 1.14);
      ctx.beginPath(); ctx.moveTo(cxp + Math.cos(an) * r1, cyp + Math.sin(an) * r1);
      ctx.lineTo(cxp + Math.cos(an) * r2, cyp + Math.sin(an) * r2); ctx.stroke();
    }

    // pulse charge
    if (t.fist || t.charge > 0) {
      var ch = t.charge, rr = R * (0.25 + ch * 0.75);
      var g = ctx.createRadialGradient(cxp, cyp, 0, cxp, cyp, rr * 1.6);
      g.addColorStop(0, 'rgba(255,255,255,' + (0.4 + ch * 0.6) + ')');
      g.addColorStop(0.35, rgba(0.6 * ch + 0.2));
      g.addColorStop(1, rgba(0));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cxp, cyp, rr * 1.6, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = t.armed ? 'rgba(255,255,255,0.95)' : rgba(0.8); ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(cxp, cyp, R * 1.45, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ch); ctx.stroke();
      if (Math.random() < 0.6) {
        var sa = Math.random() * Math.PI * 2;
        S.particles.push({ x: cxp + Math.cos(sa) * R * 1.4, y: cyp + Math.sin(sa) * R * 1.4, vx: -Math.cos(sa) * 220, vy: -Math.sin(sa) * 220, life: 0.3, t: 0 });
      }
    }
    ctx.restore();

    // cursor: closes as the fingers come together
    var cp = t.pos;
    ctx.strokeStyle = t.pinching ? '#ffffff' : rgba(0.95);
    ctx.lineWidth = 2;
    var cr = 26 - t.grip * 14;
    ctx.beginPath(); ctx.arc(cp.x, cp.y, cr, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(cp.x, cp.y, cr + 8, now / 300, now / 300 + Math.PI * 2 * t.grip); ctx.stroke();
    if (t.pinching) { ctx.fillStyle = rgba(0.6); ctx.beginPath(); ctx.arc(cp.x, cp.y, 6, 0, Math.PI * 2); ctx.fill(); }

    // live readout beside the hand
    var lx = cxp + R * 1.6, ly = cyp - R * 0.9;
    if (lx > S.W - 180) lx = cxp - R * 1.6 - 165;
    var state = t.armed ? 'ARMED' : t.fist ? 'CHARGING' : t.pinching ? 'GRIP' : (t.pointing && S.powers) ? 'LASER' :
      (S.field && a.open && S.powers) ? 'FIELD' : (S.lifting && a.open) ? 'LIFT' : a.open ? 'OPEN' : 'TRACKING';
    var lines = [
      'HAND ' + (t.label || '?') + '  ' + state,
      'X ' + pad(Math.round(cxp / S.W * 100)) + '  Y ' + pad(Math.round(cyp / S.H * 100)),
      'SPEED ' + Math.round(t.speed) + ' px/s',
      'GRIP ' + Math.round(t.grip * 100) + '%  OPEN ' + Math.round(a.openness * 100) + '%'
    ];
    ctx.strokeStyle = rgba(0.5); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(cxp + R * 0.7 * (lx > cxp ? 1 : -1), cyp - R * 0.7); ctx.lineTo(lx + (lx > cxp ? -6 : 171), ly + 4); ctx.stroke();
    ctx.fillStyle = 'rgba(2,10,18,0.55)'; ctx.fillRect(lx, ly - 12, 165, 66);
    ctx.font = '11px "Share Tech Mono", monospace';
    lines.forEach(function (s, i) { ctx.fillStyle = i === 0 ? '#ffffff' : rgba(0.95); ctx.fillText(s, lx + 6, ly + 2 + i * 15); });
  }

  function drawEffects() {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    S.waves.forEach(function (w) {
      ctx.strokeStyle = rgba(Math.max(0, w.a)); ctx.lineWidth = w.slow ? 8 : 4;
      ctx.beginPath(); ctx.arc(w.x, w.y, w.r, 0, Math.PI * 2); ctx.stroke();
    });
    S.particles.forEach(function (q) {
      var al = 1 - q.t / q.life;
      ctx.fillStyle = (q.t < 0.08 || q.w) ? 'rgba(255,255,255,' + al + ')' : rgba(al);
      ctx.fillRect(q.x - 2, q.y - 2, 4, 4);
    });
    S.sparks.forEach(function (q) {
      var al = 1 - q.t / q.life;
      ctx.strokeStyle = q.hue === 'w' ? 'rgba(255,255,255,' + al + ')' : rgba(al);
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(q.x - q.vx * 0.025, q.y - q.vy * 0.025); ctx.stroke();
    });
    S.orbs.forEach(function (o) {
      var k = o.t / 0.8, R = 40 + k * Math.max(S.W, S.H) * 0.45;
      var g = ctx.createRadialGradient(o.x, o.y, 0, o.x, o.y, R);
      g.addColorStop(0, 'rgba(255,255,255,' + (0.9 * (1 - k)) + ')');
      g.addColorStop(0.25, rgba(0.55 * (1 - k)));
      g.addColorStop(0.7, rgba(0.18 * (1 - k)));
      g.addColorStop(1, rgba(0));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(o.x, o.y, R, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,' + (1 - k) + ')'; ctx.lineWidth = 3;
      for (var i = 0; i < 3; i++) { ctx.beginPath(); ctx.arc(o.x, o.y, R * (0.35 + i * 0.22), o.t * 6 + i, o.t * 6 + i + 2.2); ctx.stroke(); }
    });
    S.quakes.forEach(function (q) {
      var k = q.t / 1.4, a = 1 - k;
      ctx.strokeStyle = 'rgba(255,255,255,' + a + ')'; ctx.lineWidth = 2;
      q.cracks.forEach(function (c) {
        ctx.beginPath(); ctx.moveTo(c[0][0], c[0][1]);
        var upto = Math.min(c.length, 1 + Math.ceil(k * 30));
        for (var i = 1; i < upto; i++) ctx.lineTo(c[i][0], c[i][1]);
        ctx.stroke();
      });
      // shockwave running along the floor, both ways
      var run = k * S.W * 0.9;
      ctx.strokeStyle = rgba(a); ctx.lineWidth = 6;
      [-1, 1].forEach(function (dir) {
        var x = q.x + dir * run;
        ctx.beginPath(); ctx.ellipse(x, q.gy, 30 + k * 60, 10 + k * 18, 0, Math.PI, Math.PI * 2); ctx.stroke();
      });
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(q.x, q.gy, run * 0.6 + 20, 16 + k * 50, 0, Math.PI, Math.PI * 2); ctx.stroke();
      // impact flash where the fist came down
      var g = ctx.createRadialGradient(q.x, q.gy, 0, q.x, q.gy, 200);
      g.addColorStop(0, 'rgba(255,255,255,' + (0.6 * a * a) + ')'); g.addColorStop(1, rgba(0));
      ctx.fillStyle = g; ctx.fillRect(q.x - 200, q.gy - 200, 400, 220);
    });
    S.ripples.forEach(function (r) {
      ctx.strokeStyle = rgba(r.a); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2); ctx.stroke();
    });
    ctx.restore();
  }

  function drawPortals(now) {
    if (!S.portals.length) return;
    ctx.save();
    S.portals.forEach(function (q) {
      var R = q.r * q.k;
      if (R < 2) return;
      // dark centre that glows at the edge
      var g = ctx.createRadialGradient(q.x, q.y, R * 0.1, q.x, q.y, R);
      g.addColorStop(0, 'rgba(0,0,0,0.75)'); g.addColorStop(0.75, 'rgba(2,10,18,0.55)'); g.addColorStop(1, rgba(0.35));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(q.x, q.y, R, 0, Math.PI * 2); ctx.fill();
      ctx.globalCompositeOperation = 'lighter';
      // swirl arms
      ctx.lineWidth = 2;
      for (var arm = 0; arm < 5; arm++) {
        ctx.strokeStyle = rgba(0.45);
        ctx.beginPath();
        for (var s2 = 0; s2 <= 24; s2++) {
          var u = s2 / 24, ang = q.spin * (arm % 2 ? -1 : 1) * 0.6 + arm * 1.256 + u * 3.4, rr = R * (0.15 + u * 0.82);
          var x = q.x + Math.cos(ang) * rr, y = q.y + Math.sin(ang) * rr;
          if (s2) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        }
        ctx.stroke();
      }
      // spinning rim
      ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      for (var k = 0; k < 4; k++) { ctx.beginPath(); ctx.arc(q.x, q.y, R, q.spin * 1.7 + k * 1.57, q.spin * 1.7 + k * 1.57 + 0.9); ctx.stroke(); }
      ctx.lineWidth = 2; ctx.strokeStyle = rgba(0.8);
      ctx.beginPath(); ctx.arc(q.x, q.y, R * 1.08, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([3, 9]);
      ctx.beginPath(); ctx.arc(q.x, q.y, R * 1.2, -q.spin, -q.spin + Math.PI * 1.7); ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalCompositeOperation = 'source-over';
    });
    ctx.restore();
  }

  function drawDebris(now) {
    if (!S.debris.length) return;
    ctx.save();
    S.debris.forEach(function (b) {
      var a = b.rest > 2 ? Math.max(0, 1 - (b.rest - 2)) : 1;
      ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.rot);
      ctx.fillStyle = 'rgba(8,22,32,' + (0.85 * a) + ')';
      ctx.strokeStyle = rgba(0.9 * a); ctx.lineWidth = 1.5;
      ctx.beginPath();
      b.pts.forEach(function (p, i) { if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); });
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
      if (S.lift > 0.05 && b.rest === 0) {
        // glow underneath while floating
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = rgba(0.12 * S.lift); ctx.beginPath(); ctx.ellipse(b.x, b.y + b.size + 6, b.size * 1.1, 4, 0, 0, Math.PI * 2); ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
      }
    });
    ctx.restore();
  }

  function drawField(now) {
    var f = S.field;
    if (!f || S.fieldA <= 0) return;
    var a = S.fieldA, dx = f.bx - f.ax, dy = f.by - f.ay, L = Math.hypot(dx, dy) || 1, ang = Math.atan2(dy, dx);
    var thick = 46 + Math.sin(now / 120) * 4;
    ctx.save();
    ctx.translate(f.ax, f.ay); ctx.rotate(ang);
    ctx.globalCompositeOperation = 'lighter';
    var g = ctx.createLinearGradient(0, -thick, 0, thick);
    g.addColorStop(0, rgba(0)); g.addColorStop(0.5, rgba(0.28 * a)); g.addColorStop(1, rgba(0));
    ctx.fillStyle = g; ctx.fillRect(0, -thick, L, thick * 2);
    // hexagon cells
    ctx.strokeStyle = rgba(0.55 * a); ctx.lineWidth = 1.2;
    var hs = 13, row = 0;
    for (var y = -thick + 8; y < thick - 4; y += hs * 1.5, row++) {
      for (var x = (row % 2) * hs * 0.87 + hs; x < L - hs; x += hs * 1.74) {
        var wob = Math.sin(now / 200 + x * 0.05 + y * 0.1) * 0.4 + 0.6;
        ctx.globalAlpha = wob;
        ctx.beginPath();
        for (var k = 0; k < 6; k++) { var an = Math.PI / 6 + k * Math.PI / 3; var px = x + Math.cos(an) * hs * 0.8, py = y + Math.sin(an) * hs * 0.8; if (k) ctx.lineTo(px, py); else ctx.moveTo(px, py); }
        ctx.closePath(); ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    // bright edges and the energy line between the palms
    ctx.strokeStyle = 'rgba(255,255,255,' + (0.9 * a) + ')'; ctx.lineWidth = 2;
    ctx.beginPath();
    for (var s2 = 0; s2 <= 40; s2++) { var u = s2 / 40, yy = Math.sin(u * 18 + now / 60) * 5 * Math.sin(u * Math.PI); if (s2) ctx.lineTo(u * L, yy); else ctx.moveTo(0, yy); }
    ctx.stroke();
    ctx.strokeStyle = rgba(0.8 * a); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, -thick); ctx.lineTo(L, -thick); ctx.moveTo(0, thick); ctx.lineTo(L, thick); ctx.stroke();
    ctx.restore();
    ctx.fillStyle = 'rgba(255,255,255,' + (0.85 * a) + ')'; ctx.font = '11px "Share Tech Mono", monospace'; ctx.textAlign = 'center';
    ctx.fillText('FORCE FIELD  ' + Math.round(L) + ' PX', (f.ax + f.bx) / 2, (f.ay + f.by) / 2 - thick - 10);
    ctx.textAlign = 'left';
  }

  function drawLasers(now) {
    var ids = Object.keys(S.lasers);
    if (!ids.length) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ids.forEach(function (id) {
      var L = S.lasers[id];
      // trail left by the fingertip
      for (var i = 1; i < L.trail.length; i++) {
        var a = 1 - (now - L.trail[i].t) / 600;
        if (a <= 0) continue;
        ctx.strokeStyle = rgba(0.7 * a); ctx.lineWidth = 2 + 10 * a;
        ctx.beginPath(); ctx.moveTo(L.trail[i - 1].x, L.trail[i - 1].y); ctx.lineTo(L.trail[i].x, L.trail[i].y); ctx.stroke();
      }
      if (L.x0 == null) return;
      var flick = 0.8 + Math.random() * 0.2;
      ctx.lineCap = 'round';
      ctx.strokeStyle = rgba(0.35 * flick); ctx.lineWidth = 16;
      ctx.beginPath(); ctx.moveTo(L.x0, L.y0); ctx.lineTo(L.x1, L.y1); ctx.stroke();
      ctx.strokeStyle = rgba(0.8 * flick); ctx.lineWidth = 6;
      ctx.beginPath(); ctx.moveTo(L.x0, L.y0); ctx.lineTo(L.x1, L.y1); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.95)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(L.x0, L.y0); ctx.lineTo(L.x1, L.y1); ctx.stroke();
      var g = ctx.createRadialGradient(L.x1, L.y1, 0, L.x1, L.y1, L.hit ? 34 : 16);
      g.addColorStop(0, 'rgba(255,255,255,0.9)'); g.addColorStop(1, rgba(0));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(L.x1, L.y1, L.hit ? 34 : 16, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.beginPath(); ctx.arc(L.x0, L.y0, 7, 0, Math.PI * 2); ctx.fill();
      ctx.lineCap = 'butt';
    });
    ctx.restore();
  }

  function drawBoot(now) {
    var k = (now - S.bootAt) / 1800;
    if (k > 1) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (var i = 0; i < 4; i++) {
      var kk = Math.max(0, k - i * 0.12);
      ctx.strokeStyle = rgba((1 - kk) * 0.8); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(S.W / 2, S.H / 2, kk * Math.max(S.W, S.H) * 0.7, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.restore();
  }

  function drawPanelCanvases(now) {
    S.panels.forEach(function (p) {
      if (!p.open || !p.canvas) return;
      var c = p.canvas, w = c.clientWidth || (p.w - 28), hh = c.height / (c._dpr || 1);
      var dpr = S.dpr;
      if (c._w !== w || c._dpr !== dpr) {
        hh = Number(c.getAttribute('height')) || hh;
        c._baseH = c._baseH || hh;
        c.width = Math.round(w * dpr); c.height = Math.round(c._baseH * dpr);
        c.style.height = c._baseH + 'px'; c._w = w; c._dpr = dpr;
      }
      var H2 = c._baseH, g = c.getContext('2d');
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, H2);
      if (p.id === 'motion') {
        g.strokeStyle = rgba(0.15); g.lineWidth = 1;
        for (var gy = 0; gy <= 4; gy++) { g.beginPath(); g.moveTo(0, gy * H2 / 4); g.lineTo(w, gy * H2 / 4); g.stroke(); }
        [[0, 1], [1, 0.45]].forEach(function (cfg) {
          var arr = S.speedHist[cfg[0]];
          g.strokeStyle = rgba(cfg[1]); g.lineWidth = 2; g.beginPath();
          arr.forEach(function (v, i) {
            var x = i / 139 * w, y = H2 - 4 - Math.min(v / 3000, 1) * (H2 - 8);
            if (i) g.lineTo(x, y); else g.moveTo(x, y);
          });
          g.stroke();
        });
      } else if (p.id === 'radar') {
        var cx = w / 2, cy = H2 / 2, R = Math.min(w, H2) / 2 - 6;
        g.strokeStyle = rgba(0.3); g.lineWidth = 1;
        [1, 0.66, 0.33].forEach(function (k) { g.beginPath(); g.arc(cx, cy, R * k, 0, Math.PI * 2); g.stroke(); });
        g.beginPath(); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.moveTo(cx, cy - R); g.lineTo(cx, cy + R); g.stroke();
        var sw = (now / 900) % (Math.PI * 2);
        for (var s = 0; s < 18; s++) {
          g.strokeStyle = rgba(0.5 * (1 - s / 18)); g.beginPath();
          g.moveTo(cx, cy); g.lineTo(cx + Math.cos(sw - s * 0.04) * R, cy + Math.sin(sw - s * 0.04) * R); g.stroke();
        }
        (S.visible || []).forEach(function (t) {
          t.a.points.forEach(function (q, i) {
            if (TIPS.indexOf(i) < 0 && i !== 0) return;
            var bx = cx + (q.x / S.W - 0.5) * 2 * R * 0.9, by = cy + (q.y / S.H - 0.5) * 2 * R * 0.9;
            g.fillStyle = i === 8 ? '#ffffff' : rgba(0.95);
            g.beginPath(); g.arc(bx, by, i === 0 ? 4 : 2.5, 0, Math.PI * 2); g.fill();
          });
        });
      }
    });
  }

  function updatePanelDom(now) {
    var vis = S.visible || [];
    var A = vis[0], B = vis[1];
    var lead = A || null;
    S.panels.forEach(function (p) {
      var h = panelH(p);
      p.el.style.transform = 'translate(' + p.x.toFixed(1) + 'px,' + p.y.toFixed(1) + 'px) scale(' + S.ui + ')';
      p.el.style.width = p.w + 'px';
      p.el.style.height = (p.open ? p.h : HEADER_H) + 'px';
      p.el.style.zIndex = p.z;
      p.el.classList.toggle('hover', p.hover && !p.grabBy);
      p.el.classList.toggle('grabbed', !!p.grabBy);
      p.chip.textContent = p.grabBy ? 'LOCKED' : p.open ? 'ONLINE' : 'QUICK PINCH TO OPEN';
      if (!p.open) return;
      var r = p.refs;
      if (p.id === 'systems') {
        var vals = {
          TRACKING: vis.length / 2,
          GRIP: lead ? lead.grip : 0,
          OPENNESS: lead ? lead.a.openness : 0,
          SPEED: lead ? Math.min(lead.speed / 2500, 1) : 0,
          POWER: Math.max.apply(null, [0].concat(vis.map(function (t) { return t.charge; })))
        };
        Object.keys(vals).forEach(function (k) {
          var v = Math.max(0, Math.min(1, vals[k]));
          r['bar:' + k].style.width = (v * 100).toFixed(0) + '%';
          r['val:' + k].textContent = Math.round(v * 100);
        });
        r.blasts.textContent = S.blasts;
        r.mode.textContent = S.mode.toUpperCase();
        r.theme.textContent = THEMES[S.theme].name;
      } else if (p.id === 'motion') {
        var ta = vis.find(function (t) { return t.label === 'A'; }), tb = vis.find(function (t) { return t.label === 'B'; });
        r.spdA.textContent = ta ? Math.round(ta.speed) : 0;
        r.spdB.textContent = tb ? Math.round(tb.speed) : 0;
      } else if (p.id === 'powers') {
        var fresh = now - S.lastPowerAt < 900;
        POWER_LIST.forEach(function (q) {
          r['n-' + q[0]].textContent = S.counts[q[0]];
          r['pw:' + q[0]].classList.toggle('hot', fresh && S.lastPower === q[0]);
        });
        r.pwon.textContent = S.powers ? 'ON' : 'OFF';
        r.voice.textContent = !S.voice.supported ? 'NOT SUPPORTED' : S.voice.on ? 'LISTENING' : 'OFF';
      } else if (p.id === 'doom') {
        var left = DOOMSDAY - Date.now();
        if (left > 0) {
          var s = Math.floor(left / 1000), d = Math.floor(s / 86400), hh = Math.floor(s % 86400 / 3600), mm = Math.floor(s % 3600 / 60), ss = s % 60;
          r.count.textContent = pad(d) + ':' + pad(hh) + ':' + pad(mm) + ':' + pad(ss);
          r.countsub.textContent = 'DAYS  HRS  MIN  SEC   TO 17 DEC, INDIA';
        } else {
          r.count.textContent = 'NOW SHOWING';
          r.countsub.textContent = 'IN THEATRES ACROSS INDIA FROM 17 DEC';
        }
      }
    });
    var d0 = new Date();
    el.clock.textContent = pad(d0.getHours()) + ':' + pad(d0.getMinutes()) + ':' + pad(d0.getSeconds());
    el.hands.textContent = 'HANDS ' + vis.length;
    el.fps.textContent = S.fps + ' FPS';
    el.mode.textContent = S.mode === 'camera' ? 'CAMERA' : S.mode === 'demo' ? 'DEMO' : S.mode.toUpperCase();
    if (el.power) { el.power.textContent = S.powers ? 'POWERS ON' : 'POWERS OFF'; el.power.classList.toggle('off', !S.powers); }
    if (el.mic) el.mic.classList.toggle('hidden', !S.voice.on);
  }

  function render(now) {
    ctx.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
    ctx.clearRect(0, 0, S.W, S.H);
    drawGridAndFrame(now);
    drawPortals(now);
    drawHolo(now);
    drawDebris(now);
    drawField(now);
    (S.visible || []).forEach(function (t) { drawHand(t, now); });
    drawLasers(now);
    drawEffects();
    drawBoot(now);
    drawPanelCanvases(now);
    updatePanelDom(now);
  }

  // One frame of the whole app. Exposed so the tests can drive it.
  function step(now, dtMs) {
    var dt = Math.min(Math.max(dtMs, 1), 100) / 1000;
    updateHands(now, dtMs);
    updateWorld(now, dt);
    render(now);
    S.frames++;
    if (now - S.fpsAt >= 1000) { S.fps = S.frames; S.frames = 0; S.fpsAt = now; }
  }

  function loop() {
    if (!S.running) return;
    var now = performance.now();
    var dtMs = S.lastT ? now - S.lastT : 16;
    S.lastT = now;
    step(now, dtMs);
    requestAnimationFrame(loop);
  }

  // ---------------------------------------------------------------- layout
  function resize() {
    S.dpr = Math.min(window.devicePixelRatio || 1, 2);
    S.W = window.innerWidth || 1280; S.H = window.innerHeight || 720;
    el.hud.width = Math.round(S.W * S.dpr); el.hud.height = Math.round(S.H * S.dpr);
    S.ui = Math.max(0.55, Math.min(1, Math.min(S.W / 1150, S.H / 700)));
    if (S.panels.length) {
      S.panels.forEach(function (p) {
        p.x = Math.max(0, Math.min(p.x, S.W - p.w * S.ui));
        p.y = Math.max(44, Math.min(p.y, S.H - panelH(p)));
      });
    }
    S.holo.x = Math.min(S.holo.x || S.W / 2, S.W); S.holo.y = Math.min(S.holo.y || S.H / 2, S.H);
  }

  // ---------------------------------------------------------------- start up
  function log(msg, err) {
    var li = document.createElement('li');
    li.textContent = msg; if (err) li.className = 'err';
    el.startlog.appendChild(li);
  }

  function greeting() {
    var h = new Date().getHours();
    var part = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
    return part + ', ' + S.name + '. All systems online.';
  }

  function enterHud(mode) {
    S.mode = mode;
    el.start.classList.add('hidden');
    ['topbar', 'hints', 'watermark', 'bootlog'].forEach(function (k) { el[k].classList.remove('hidden'); });
    resetPanels(); resetHolo();
    S.bootAt = performance.now();
    el.bootlog.innerHTML = '';
    var msgs = ['INITIALIZING JARVIS', mode === 'camera' ? 'HAND TRACKING ACTIVE' : 'DEMO MODE: MOUSE OR TOUCH', 'POWERS ONLINE', greeting().toUpperCase()];
    msgs.forEach(function (m, i) {
      setTimeout(function () { var dv = document.createElement('div'); dv.textContent = m; el.bootlog.appendChild(dv); }, 250 + i * 450);
    });
    setTimeout(function () { el.bootlog.classList.add('hidden'); }, 4000);
    if (el.voiceOpt && el.voiceOpt.checked && !S.voice.on) startVoice();
    Snd.boot();
    setTimeout(function () { speak(greeting()); }, 500);
    if (!S.running) { S.running = true; S.lastT = 0; requestAnimationFrame(loop); }
  }

  function readName() {
    var n = (el.name.value || '').trim().replace(/[^\w .'-]/g, '').slice(0, 20);
    S.name = n || 'Sir';
    try { localStorage.setItem('jarvis_name', S.name); } catch (e) { /* private mode */ }
  }

  function startCamera() {
    readName(); Snd.init();
    el.btnStart.disabled = el.btnDemo.disabled = true;
    el.startlog.innerHTML = '';
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      log('This browser cannot use the camera here. Starting demo mode.', true);
      setTimeout(function () { enterHud('demo'); }, 900);
      return;
    }
    log('Requesting camera...');
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
      .then(function (stream) {
        el.cam.srcObject = stream;
        return el.cam.play();
      })
      .then(function () {
        log('Camera online. Loading hand tracking (first time takes a few seconds)...');
        return import(MP_URL);
      })
      .then(function (vision) {
        return vision.FilesetResolver.forVisionTasks(WASM_URL).then(function (files) {
          var opts = function (delegate) {
            return {
              baseOptions: { modelAssetPath: MODEL_URL, delegate: delegate },
              runningMode: 'VIDEO', numHands: 2,
              minHandDetectionConfidence: 0.6, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5
            };
          };
          return vision.HandLandmarker.createFromOptions(files, opts('GPU'))
            .catch(function () { return vision.HandLandmarker.createFromOptions(files, opts('CPU')); });
        });
      })
      .then(function (lm) {
        S.landmarker = lm;
        log('Hand tracking ready.');
        enterHud('camera');
      })
      .catch(function (err) {
        var msg = err && err.name === 'NotAllowedError' ? 'Camera permission was blocked.' :
          err && err.name === 'NotFoundError' ? 'No camera found.' : 'Could not start hand tracking.';
        log(msg + ' Starting demo mode instead.', true);
        setTimeout(function () { enterHud('demo'); }, 1400);
      });
  }

  // ---------------------------------------------------------------- demo input (mouse and touch)
  function bindDemoInput() {
    var d = S.demo;
    window.addEventListener('mousemove', function (e) { d.x = e.clientX; d.y = e.clientY; d.active = true; });
    window.addEventListener('mousedown', function (e) {
      if (S.mode !== 'demo') return;
      if (e.button === 2) d.fist = true; else d.down = true;
    });
    window.addEventListener('mouseup', function (e) {
      if (e.button === 2) d.fist = false; else d.down = false;
    });
    window.addEventListener('contextmenu', function (e) { if (S.mode === 'demo') e.preventDefault(); });
    window.addEventListener('mouseleave', function () { d.active = false; });
    var touches = function (e) {
      if (S.mode !== 'demo') return;
      d.touches = Array.prototype.map.call(e.touches, function (t) { return { x: t.clientX, y: t.clientY }; });
      e.preventDefault();
    };
    ['touchstart', 'touchmove', 'touchend', 'touchcancel'].forEach(function (n) { window.addEventListener(n, touches, { passive: false }); });
  }

  // Demo mode has no real hand to slam, push or snap, so these keys stand in for them.
  function demoPower(k) {
    if (!S.powers) { toast('POWERS OFFLINE: PRESS P'); return; }
    var x = S.demo.active ? S.demo.x : S.W / 2, y = S.demo.active ? S.demo.y : S.H / 2;
    if (k === 'g') groundSmash(x, y);
    else if (k === 'e') energyBlast(x, y);
    else if (k === 's') snapScatter(x, y);
  }

  function bindKeys() {
    window.addEventListener('keydown', function (e) {
      if (document.activeElement === el.name) { if (e.key === 'Enter') startCamera(); return; }
      var k = e.key.toLowerCase();
      if (k === 'h') { el.hints.classList.toggle('hidden'); document.body.classList.toggle('clean-hints'); }
      else if (k === 'm') { S.muted = !S.muted; toast(S.muted ? 'SOUND OFF' : 'SOUND ON'); if (S.muted && window.speechSynthesis) window.speechSynthesis.cancel(); }
      else if (k === 'f') {
        if (!document.fullscreenElement) { if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen(); }
        else if (document.exitFullscreen) document.exitFullscreen();
      }
      else if (k === 't') { setTheme(S.theme + 1); Snd.swipe(); toast(THEMES[S.theme].name); }
      else if (k === 'r') { resetPanels(); resetHolo(); S.portals = []; S.debris = []; S.lift = 0; toast('PANELS RESET'); }
      else if (k === 'p') setPowers(!S.powers, true);
      else if (k === 'v') { if (S.voice.on) stopVoice(); else startVoice(); }
      else if (S.mode === 'demo' && (k === 'g' || k === 'e' || k === 's')) demoPower(k);
      else if (k === 'l' && S.mode === 'demo') { S.demo.point = true; }
      else if (k === ' ' && S.mode === 'demo') { S.demo.fist = true; e.preventDefault(); }
      else if (k === 'shift' && S.mode === 'demo') { S.demo.two = true; }
    });
    window.addEventListener('keyup', function (e) {
      var k = e.key.toLowerCase();
      if (k === ' ') S.demo.fist = false;
      if (k === 'shift') S.demo.two = false;
      if (k === 'l') S.demo.point = false;
    });
  }

  // ---------------------------------------------------------------- boot
  try { var saved = localStorage.getItem('jarvis_name'); if (saved) el.name.value = saved; } catch (e) { /* ignore */ }
  resize();
  buildPanels();
  resetHolo();
  window.addEventListener('resize', resize);
  el.btnStart.addEventListener('click', startCamera);
  el.btnDemo.addEventListener('click', function () { readName(); Snd.init(); enterHud('demo'); });
  bindDemoInput();
  bindKeys();

  // Hooks for the automated tests (only used when __JARVIS_TEST__ is set)
  if (TEST) {
    window.JARVIS = {
      S: S,
      step: step,
      inject: function (hands) { S.injected = hands; },
      start: function () { S.mode = 'test'; resetPanels(); resetHolo(); },
      panel: function (id) { return S.panels.find(function (p) { return p.id === id; }); },
      THEMES: THEMES,
      setPowers: setPowers, handleSpeech: handleSpeech, startVoice: startVoice, stopVoice: stopVoice, demoPower: demoPower
    };
  }
})();
