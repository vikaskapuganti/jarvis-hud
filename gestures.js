/* Jarvis HUD - hand gesture logic.
   Pure functions and a small per-hand tracker, kept separate from drawing
   so the gesture rules can be tested without a camera. */
(function (root) {
  'use strict';

  var TIPS = [8, 12, 16, 20];
  var PIPS = [6, 10, 14, 18];
  var PALM = [0, 5, 9, 13, 17];

  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  // Turn 21 MediaPipe landmarks (normalised 0..1) into screen-space facts.
  // width/height: screen size in pixels. mirror: true for a selfie view.
  // offX/offY: where the camera picture starts on screen (it is cropped to fill).
  function analyzeHand(lm, width, height, mirror, offX, offY) {
    offX = offX || 0; offY = offY || 0;
    var pts = new Array(lm.length);
    for (var i = 0; i < lm.length; i++) {
      var x = mirror ? (1 - lm[i].x) : lm[i].x;
      pts[i] = { x: offX + x * width, y: offY + lm[i].y * height };
    }
    var palm = { x: 0, y: 0 };
    PALM.forEach(function (k) { palm.x += pts[k].x; palm.y += pts[k].y; });
    palm.x /= PALM.length; palm.y /= PALM.length;

    var size = Math.max(dist(pts[0], pts[9]), 1);
    var pinchDist = dist(pts[4], pts[8]) / size;

    var extended = [];
    var reach = 0;
    var tipsNearWrist = 0;
    for (var f = 0; f < 4; f++) {
      var tipD = dist(pts[TIPS[f]], pts[0]);
      var pipD = dist(pts[PIPS[f]], pts[0]);
      extended.push(tipD > pipD * 1.12);
      reach += tipD / size;
      if (tipD / size < 1.2) tipsNearWrist++;
    }
    reach /= 4;
    var extendedCount = extended.filter(Boolean).length;
    // Open hand: tips about 1.8-2.0 hand sizes from the wrist. Fist: under 1.1.
    var openness = clamp((reach - 1.0) / 0.85, 0, 1);
    var fist = tipsNearWrist === 4 && extendedCount === 0;
    // Pointing: index straight out, the other three curled, thumb away from the index tip.
    var point = extended[0] && !extended[1] && !extended[2] && !extended[3] && pinchDist > 0.5 &&
      dist(pts[8], pts[0]) / size > 1.45;
    // Ready to snap: thumb tip pressed on the middle fingertip, index away from the thumb.
    var snapDist = dist(pts[4], pts[12]) / size;
    // The middle finger stays mostly straight, so a tucked thumb while pointing does not count.
    var snapReady = snapDist < 0.3 && pinchDist > 0.45 && !fist && !point && dist(pts[12], pts[0]) / size > 1.25;

    return {
      points: pts,
      palm: palm,
      size: size,
      indexTip: pts[8],
      thumbTip: pts[4],
      pinchPoint: { x: (pts[4].x + pts[8].x) / 2, y: (pts[4].y + pts[8].y) / 2 },
      pinchDist: pinchDist,
      extended: extended,
      extendedCount: extendedCount,
      openness: openness,
      fist: fist,
      point: point,
      snapDist: snapDist,
      snapReady: snapReady,
      open: extendedCount === 4 && openness > 0.7
    };
  }

  var CFG = {
    pinchOn: 0.32,      // pinch starts below this (thumb-index gap / hand size)
    pinchOff: 0.46,     // and ends above this, so it does not flicker
    tapMs: 380,         // a pinch shorter than this...
    tapMove: 45,        // ...that moved less than this many px is a tap
    fistFrames: 3,      // frames needed to count as a fist
    chargeMs: 650,      // fist held this long arms the pulse
    blastWindowMs: 450, // open the hand within this after the fist to fire
    swipeSpeed: 2000,   // px per second, open palm, sideways
    swipeCooldownMs: 900,
    smooth: 0.55,       // 0 = no smoothing, 1 = frozen
    // powers
    smashSpeed: 1300,   // px per second downward, with a fist, sets off a ground smash
    smashCooldownMs: 800,
    pushGrow: 1.25,     // open palm grows this much (moves toward the camera)...
    pushWindowMs: 260,  // ...within this time: energy blast
    pushCooldownMs: 900,
    snapReleaseMs: 150, // thumb and middle finger must spring apart this fast
    snapApart: 0.55,
    pointFrames: 3,     // frames of pointing before the laser turns on
    trailMs: 1600,      // fingertip path kept for spotting a drawn circle
    circleMinR: 35,
    circleTurn: 1.8,    // how many half turns make a circle (1.8 = 0.9 of a full turn)
    circleCooldownMs: 1000
  };

  // Did the fingertip just go round in a circle? Looks at the newest stretch of
  // the path that turns at least CFG.circleTurn half turns around its centre.
  function findCircle(path) {
    if (path.length < 12) return null;
    for (var start = path.length - 12; start >= 0; start -= 3) {
      var seg = path.slice(start);
      var cx = 0, cy = 0;
      seg.forEach(function (p) { cx += p.x; cy += p.y; });
      cx /= seg.length; cy /= seg.length;
      var rs = seg.map(function (p) { return Math.hypot(p.x - cx, p.y - cy); });
      var r = rs.reduce(function (a, b) { return a + b; }, 0) / rs.length;
      if (r < CFG.circleMinR) continue;
      var dev = Math.sqrt(rs.reduce(function (a, b) { return a + (b - r) * (b - r); }, 0) / rs.length) / r;
      var turn = 0;
      for (var i = 1; i < seg.length; i++) {
        var a1 = Math.atan2(seg[i - 1].y - cy, seg[i - 1].x - cx), a2 = Math.atan2(seg[i].y - cy, seg[i].x - cx);
        var d = a2 - a1;
        if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI;
        turn += d;
      }
      if (Math.abs(turn) >= CFG.circleTurn * Math.PI && dev < 0.32) return { x: cx, y: cy, r: r };
    }
    return null;
  }

  // One tracker per visible hand. update() returns the events of this frame.
  function createTracker(id) {
    var t = {
      id: id,
      a: null,             // latest analysis
      pos: null,           // smoothed pinch point (the cursor)
      palm: null,          // smoothed palm
      vel: { x: 0, y: 0 }, // px/s of the palm
      speed: 0,
      pinching: false,
      pinchStartAt: 0,
      pinchStartPos: null,
      pinchTravel: 0,
      fistCount: 0,
      fist: false,
      fistStartAt: 0,
      fistEndAt: -1e9,
      charge: 0,
      armed: false,
      lastSwipeAt: -1e9,
      lastSeen: 0,
      grip: 0,
      // powers
      lastSmashAt: -1e9,
      sizeHist: [],
      openFrames: 0,
      lastPushAt: -1e9,
      lastBlastAt: -1e9,
      snapReadyAt: -1e9,
      snapFrom: null,
      pointCount: 0,
      pointing: false,
      trail: [],
      lastCircleAt: -1e9
    };

    t.update = function (a, now, dtMs) {
      var ev = [];
      var dt = Math.max(dtMs, 1) / 1000;
      var s = CFG.smooth;
      var cursorRaw = a.pinchDist < CFG.pinchOff ? a.pinchPoint : a.indexTip;
      if (!t.pos) {
        t.pos = { x: cursorRaw.x, y: cursorRaw.y };
        t.palm = { x: a.palm.x, y: a.palm.y };
      } else {
        var px = t.palm.x, py = t.palm.y;
        t.pos.x = t.pos.x * s + cursorRaw.x * (1 - s);
        t.pos.y = t.pos.y * s + cursorRaw.y * (1 - s);
        t.palm.x = t.palm.x * s + a.palm.x * (1 - s);
        t.palm.y = t.palm.y * s + a.palm.y * (1 - s);
        var vx = (t.palm.x - px) / dt, vy = (t.palm.y - py) / dt;
        t.vel.x = t.vel.x * 0.5 + vx * 0.5;
        t.vel.y = t.vel.y * 0.5 + vy * 0.5;
      }
      t.speed = Math.hypot(t.vel.x, t.vel.y);
      t.grip = clamp(1 - (a.pinchDist - 0.15) / (0.9 - 0.15), 0, 1);
      t.a = a;
      t.lastSeen = now;

      // Fist and pulse
      if (a.fist) t.fistCount++; else t.fistCount = 0;
      var nowFist = t.fistCount >= CFG.fistFrames;
      if (nowFist && !t.fist) { t.fist = true; t.fistStartAt = now; ev.push({ type: 'fistStart' }); }
      // Ground smash: a fist slammed downward. It uses up the charge, so no pulse follows.
      if (t.fist && a.fist && t.vel.y > CFG.smashSpeed && Math.abs(t.vel.y) > Math.abs(t.vel.x) && now - t.lastSmashAt > CFG.smashCooldownMs) {
        t.lastSmashAt = now; t.armed = false; t.charge = 0; t.fistStartAt = now;
        ev.push({ type: 'smash', x: t.palm.x, y: t.palm.y });
      }
      if (t.fist) {
        t.charge = clamp((now - t.fistStartAt) / CFG.chargeMs, 0, 1);
        if (t.charge >= 1 && !t.armed) { t.armed = true; ev.push({ type: 'armed' }); }
      }
      if (!a.fist && t.fist) {
        t.fist = false; t.fistEndAt = now;
        ev.push({ type: 'fistEnd' });
      }
      if (!t.fist) {
        if (t.armed && a.open && now - t.fistEndAt <= CFG.blastWindowMs) {
          ev.push({ type: 'blast', x: t.palm.x, y: t.palm.y, power: 1 });
          t.armed = false; t.lastBlastAt = now;
        }
        if (t.armed && now - t.fistEndAt > CFG.blastWindowMs) t.armed = false;
        t.charge = Math.max(0, t.charge - dt * 3);
      }

      // Pinch, with hysteresis. A fist is never a pinch.
      if (!t.pinching && !a.fist && !t.fist && a.pinchDist < CFG.pinchOn) {
        t.pinching = true; t.pinchStartAt = now;
        t.pinchStartPos = { x: t.pos.x, y: t.pos.y }; t.pinchTravel = 0;
        ev.push({ type: 'pinchStart', x: t.pos.x, y: t.pos.y });
      } else if (t.pinching && (a.pinchDist > CFG.pinchOff || a.fist)) {
        t.pinching = false;
        var held = now - t.pinchStartAt;
        ev.push({ type: 'pinchEnd', x: t.pos.x, y: t.pos.y, vx: t.vel.x, vy: t.vel.y });
        if (held <= CFG.tapMs && t.pinchTravel <= CFG.tapMove) ev.push({ type: 'tap', x: t.pos.x, y: t.pos.y });
      }
      if (t.pinching && t.pinchStartPos) {
        t.pinchTravel = Math.max(t.pinchTravel, Math.hypot(t.pos.x - t.pinchStartPos.x, t.pos.y - t.pinchStartPos.y));
      }

      // Energy blast: an open palm pushed toward the camera (the hand gets bigger fast).
      t.openFrames = a.open ? t.openFrames + 1 : 0;
      t.sizeHist.push({ t: now, s: a.size });
      while (t.sizeHist.length && now - t.sizeHist[0].t > CFG.pushWindowMs) t.sizeHist.shift();
      if (a.open && t.openFrames > 4 && !t.pinching && t.sizeHist.length > 2 &&
          a.size / t.sizeHist[0].s >= CFG.pushGrow && now - t.lastPushAt > CFG.pushCooldownMs && now - t.lastBlastAt > 600) {
        t.lastPushAt = now; t.sizeHist = [];
        ev.push({ type: 'push', x: t.palm.x, y: t.palm.y });
      }

      // Snap: thumb on the middle fingertip, then they spring apart quickly.
      if (a.snapReady) { t.snapReadyAt = now; t.snapFrom = { x: a.thumbTip.x, y: a.thumbTip.y }; }
      else if (t.snapFrom && a.snapDist > CFG.snapApart) {
        if (now - t.snapReadyAt <= CFG.snapReleaseMs) ev.push({ type: 'snap', x: t.snapFrom.x, y: t.snapFrom.y });
        t.snapFrom = null;
      }

      // Pointing (laser) and the path of the fingertip (portal)
      t.pointCount = a.point ? t.pointCount + 1 : 0;
      if (!t.pointing && t.pointCount >= CFG.pointFrames) { t.pointing = true; t.trail = []; ev.push({ type: 'pointStart' }); }
      if (t.pointing && !a.point) { t.pointing = false; t.trail = []; ev.push({ type: 'pointEnd' }); }
      if (t.pointing) {
        t.trail.push({ x: t.pos.x, y: t.pos.y, t: now });
        while (t.trail.length && now - t.trail[0].t > CFG.trailMs) t.trail.shift();
        var c = findCircle(t.trail);
        if (c && now - t.lastCircleAt > CFG.circleCooldownMs) {
          t.lastCircleAt = now; t.trail = [];
          ev.push({ type: 'circle', x: c.x, y: c.y, r: c.r });
        }
      }

      // Swipe: open palm moving fast sideways
      if (a.open && !t.pinching && Math.abs(t.vel.x) > CFG.swipeSpeed && Math.abs(t.vel.x) > Math.abs(t.vel.y) * 1.8 &&
          now - t.lastSwipeAt > CFG.swipeCooldownMs) {
        t.lastSwipeAt = now;
        ev.push({ type: 'swipe', dir: t.vel.x > 0 ? 1 : -1 });
      }
      return ev;
    };

    // Called when the hand disappears, so nothing stays stuck "held".
    t.lost = function () {
      var ev = [];
      if (t.pinching) { t.pinching = false; ev.push({ type: 'pinchEnd', x: t.pos.x, y: t.pos.y, vx: 0, vy: 0 }); }
      t.fist = false; t.armed = false; t.charge = 0;
      if (t.pointing) { t.pointing = false; ev.push({ type: 'pointEnd' }); }
      t.trail = []; t.snapFrom = null; t.sizeHist = [];
      return ev;
    };
    return t;
  }

  // Match this frame's hands to existing trackers by nearest palm.
  function matchHands(trackers, analyses, maxJump) {
    var pairs = [];
    var used = {};
    analyses.forEach(function (a, i) {
      var best = -1, bestD = maxJump;
      trackers.forEach(function (t, j) {
        if (used[j] || !t.palm) return;
        var d = dist(t.palm, a.palm);
        if (d < bestD) { bestD = d; best = j; }
      });
      if (best >= 0) used[best] = true;
      pairs.push({ analysis: a, tracker: best >= 0 ? trackers[best] : null, index: i });
    });
    return pairs;
  }

  // A made-up hand in one of three poses, used by demo mode and the tests.
  // (cx, cy): where the cursor point should land, in pixels. size: wrist to
  // middle-finger knuckle, in pixels. Returns landmarks normalised to W x H.
  function makeHand(cx, cy, size, pose, W, H, flip) {
    var f = flip ? -1 : 1;
    var base = [
      [0, 0], [-0.35, -0.25], [-0.55, -0.45], [-0.65, -0.65], [-0.72, -0.85],
      [-0.32, -1.0], [-0.33, -1.45], [-0.34, -1.75], [-0.35, -1.95],
      [0, -1.0], [0, -1.5], [0, -1.82], [0, -2.02],
      [0.26, -0.95], [0.28, -1.4], [0.3, -1.68], [0.31, -1.86],
      [0.48, -0.85], [0.52, -1.18], [0.55, -1.38], [0.57, -1.52]
    ];
    var pts = base.map(function (p) { return [p[0], p[1]]; });
    if (pose === 'point' || pose === 'snap') {
      var curl2 = function (m, a, b, c) {
        var mx = pts[m][0], my = pts[m][1];
        pts[a] = [mx, my - 0.32]; pts[b] = [mx + 0.02 * Math.sign(mx || 1), my - 0.12]; pts[c] = [mx, my + 0.42];
      };
      curl2(13, 14, 15, 16); curl2(17, 18, 19, 20);
      if (pose === 'point') {
        curl2(9, 10, 11, 12);
        pts[2] = [-0.45, -0.5]; pts[3] = [-0.3, -0.62]; pts[4] = [-0.12, -0.66]; // thumb tucked
      } else {
        curl2(5, 6, 7, 8);
        pts[10] = [0, -1.45]; pts[11] = [-0.1, -1.62]; pts[12] = [-0.25, -1.6]; // middle bent toward the thumb
        pts[2] = [-0.5, -0.6]; pts[3] = [-0.5, -1.0]; pts[4] = [-0.3, -1.55];  // thumb pressed on it
      }
    } else if (pose === 'fist' || pose === 'pinch') {
      // curl middle, ring, little finger (index too for a fist)
      var curl = function (m, a, b, c) {
        var mx = pts[m][0], my = pts[m][1];
        pts[a] = [mx, my - 0.32]; pts[b] = [mx + 0.02 * Math.sign(mx || 1), my - 0.12]; pts[c] = [mx, my + 0.42];
      };
      if (pose === 'fist') {
        curl(5, 6, 7, 8); curl(9, 10, 11, 12); curl(13, 14, 15, 16); curl(17, 18, 19, 20);
        pts[2] = [-0.45, -0.5]; pts[3] = [-0.3, -0.62]; pts[4] = [-0.12, -0.66];
      } else {
        // OK sign: index and thumb tips meet, the other three stay up
        pts[6] = [-0.36, -1.38]; pts[7] = [-0.46, -1.42]; pts[8] = [-0.5, -1.22];
        pts[2] = [-0.6, -0.5]; pts[3] = [-0.62, -0.85]; pts[4] = [-0.53, -1.18];
      }
    }
    // anchor: the point that should sit under (cx, cy)
    var ax, ay;
    if (pose === 'pinch') { ax = (pts[4][0] + pts[8][0]) / 2; ay = (pts[4][1] + pts[8][1]) / 2; }
    else if (pose === 'fist') { ax = 0.05; ay = -0.6; }
    else { ax = pts[8][0]; ay = pts[8][1]; }
    return pts.map(function (p) {
      return { x: (cx + (p[0] - ax) * size * f) / W, y: (cy + (p[1] - ay) * size) / H, z: 0 };
    });
  }

  var api = { findCircle: findCircle, makeHand: makeHand, analyzeHand: analyzeHand, createTracker: createTracker, matchHands: matchHands, CFG: CFG, dist: dist, clamp: clamp };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.JarvisGestures = api;
})(this);
