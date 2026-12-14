/* Jarvis HUD - main app.
   Camera -> MediaPipe hand landmarks -> gestures.js -> panels, core and effects.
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
    { name: 'GAMMA GREEN', c: '#3dff9a', rgb: '61, 255, 154' },
    { name: 'MARK GOLD', c: '#ffc23d', rgb: '255, 194, 61' }
  ];

  var BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
    [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]];
  var TIPS = [4, 8, 12, 16, 20];

  var $ = function (id) { return document.getElementById(id); };
  var el = {
    stage: $('stage'), cam: $('cam'), hud: $('hud'), panels: $('panels'), flash: $('flash'),
    topbar: $('topbar'), clock: $('tb-clock'), hands: $('tb-hands'), fps: $('tb-fps'), mode: $('tb-mode'),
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
    demo: { x: 0, y: 0, down: false, fist: false, two: false, active: false, touches: [] },
    landmarker: null, lastVideoTime: -1, lastResult: null,
    ringSpin: {}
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
    { id: 'radar', title: 'RADAR', side: 'l', y: 0.6, w: 230, h: 238, open: false },
    { id: 'doom', title: 'DOOMSDAY COUNTDOWN', side: 'r', y: 0.6, w: 300, h: 158, open: false }
  ];
  var HEADER_H = 40;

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
    toast('REPULSOR FIRED  ' + S.blasts);
  }
  function ripple(x, y) { S.ripples.push({ x: x, y: y, r: 6, a: 1 }); }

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
    var pose = d.fist ? 'fist' : d.down ? 'pinch' : 'open';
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
      case 'swipe':
        // no colour change in demo mode, or while the palm is spinning the core
        if (S.mode === 'demo' || nearHolo(t.palm.x, t.palm.y, 1.3)) break;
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

    // effects
    S.particles = S.particles.filter(function (q) {
      q.t += dt; q.x += q.vx * dt; q.y += q.vy * dt; q.vx *= 0.96; q.vy *= 0.96; return q.t < q.life;
    });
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

    // repulsor charge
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
    var state = t.armed ? 'ARMED' : t.fist ? 'CHARGING' : t.pinching ? 'GRIP' : a.open ? 'OPEN' : 'TRACKING';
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
      ctx.fillStyle = q.t < 0.08 ? 'rgba(255,255,255,' + al + ')' : rgba(al);
      ctx.fillRect(q.x - 2, q.y - 2, 4, 4);
    });
    S.ripples.forEach(function (r) {
      ctx.strokeStyle = rgba(r.a); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2); ctx.stroke();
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
  }

  function render(now) {
    ctx.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
    ctx.clearRect(0, 0, S.W, S.H);
    drawGridAndFrame(now);
    drawHolo(now);
    (S.visible || []).forEach(function (t) { drawHand(t, now); });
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
    var msgs = ['INITIALIZING J.A.R.V.I.S.', mode === 'camera' ? 'HAND TRACKING ACTIVE' : 'DEMO MODE: MOUSE OR TOUCH', greeting().toUpperCase()];
    msgs.forEach(function (m, i) {
      setTimeout(function () { var dv = document.createElement('div'); dv.textContent = m; el.bootlog.appendChild(dv); }, 250 + i * 450);
    });
    setTimeout(function () { el.bootlog.classList.add('hidden'); }, 3600);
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
      else if (k === 'r') { resetPanels(); resetHolo(); toast('PANELS RESET'); }
      else if (k === ' ' && S.mode === 'demo') { S.demo.fist = true; e.preventDefault(); }
      else if (k === 'shift' && S.mode === 'demo') { S.demo.two = true; }
    });
    window.addEventListener('keyup', function (e) {
      var k = e.key.toLowerCase();
      if (k === ' ') S.demo.fist = false;
      if (k === 'shift') S.demo.two = false;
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
      THEMES: THEMES
    };
  }
})();
