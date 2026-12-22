/* Set Review engine: turns a clip's pose track (MediaPipe, 33 landmarks) into a rep-by-rep review.
   - cleans and resamples the track to 30 Hz (outlier filter, gap fill, Savitzky-Golay smoothing)
   - works out the camera view and the side nearest the camera
   - calibrates pixels to cm from your height and body proportions
   - finds reps with FormEngine (the same rules as Form Check Live), then splits each rep into phases
   - measures the load point (bar, handles, hips...) in cm and m/s, and scores every rep against checks
     that each carry a good range, an ok range and points; score = 100 minus the points lost.
   Pure functions, no DOM. */
(function (root) {
  'use strict';
  var FE = root.FormEngine || (typeof require !== 'undefined' ? require('./form-engine.js') : null);
  var D = 180 / Math.PI, HZ = 30;
  var SH = [11, 12], EL = [13, 14], WR = [15, 16], PI = [17, 18], IX = [19, 20], HP = [23, 24], KN = [25, 26], AN = [27, 28], HE = [29, 30], FT = [31, 32];
  var COCO = [0, 2, 5, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];

  /* ---------- numeric helpers ---------- */
  function isN(v) { return typeof v === 'number' && isFinite(v); }
  function med(a) { var b = []; for (var i = 0; i < a.length; i++) if (isN(a[i])) b.push(a[i]); if (!b.length) return NaN; b.sort(function (x, y) { return x - y; }); var m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; }
  function pct(a, p) { var b = []; for (var i = 0; i < a.length; i++) if (isN(a[i])) b.push(a[i]); if (!b.length) return NaN; b.sort(function (x, y) { return x - y; }); return b[Math.min(b.length - 1, Math.max(0, Math.round(p * (b.length - 1))))]; }
  function maxOf(a, i0, i1) { var m = -Infinity; for (var i = Math.max(0, i0); i <= i1 && i < a.length; i++) if (isN(a[i]) && a[i] > m) m = a[i]; return m === -Infinity ? NaN : m; }
  function minOf(a, i0, i1) { var m = Infinity; for (var i = Math.max(0, i0); i <= i1 && i < a.length; i++) if (isN(a[i]) && a[i] < m) m = a[i]; return m === Infinity ? NaN : m; }
  function medOf(a, i0, i1) { return med(Array.prototype.slice.call(a, Math.max(0, i0), Math.min(a.length, i1 + 1))); }
  function rangeOf(a, i0, i1) { var hi = maxOf(a, i0, i1), lo = minOf(a, i0, i1); return isN(hi) && isN(lo) ? hi - lo : NaN; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function rollMed(a, h) { var n = a.length, out = new Float64Array(n); for (var i = 0; i < n; i++) out[i] = medOf(a, i - h, i + h); return out; }

  function hampel(a, h, k) {
    var n = a.length, out = Float64Array.from(a);
    for (var i = 0; i < n; i++) {
      if (!isN(a[i])) continue;
      var w = []; for (var j = i - h; j <= i + h; j++) if (j >= 0 && j < n && isN(a[j])) w.push(a[j]);
      if (w.length < 3) continue;
      var m = med(w), dev = med(w.map(function (x) { return Math.abs(x - m); })) * 1.4826;
      if (dev > 0 && Math.abs(a[i] - m) > k * dev) out[i] = NaN;
    }
    return out;
  }
  function fill(a, maxGap) {
    var n = a.length, out = Float64Array.from(a), i = 0;
    while (i < n) {
      if (isN(out[i])) { i++; continue; }
      var j = i; while (j < n && !isN(out[j])) j++;
      if (i > 0 && j < n && j - i <= maxGap) for (var q = i; q < j; q++) out[q] = out[i - 1] + (out[j] - out[i - 1]) * (q - i + 1) / (j - i + 1);
      i = j;
    }
    return out;
  }
  /* Savitzky-Golay, quadratic, window 2m+1; falls back to a mean where the window has gaps. */
  function sg(a, m) {
    var n = a.length, out = new Float64Array(n), c = [], norm = (2 * m + 1) * (4 * m * m + 4 * m - 3);
    for (var i = -m; i <= m; i++) c.push((3 * (3 * m * m + 3 * m - 1) - 15 * i * i) / norm);
    for (var k = 0; k < n; k++) {
      if (!isN(a[k])) { out[k] = NaN; continue; }
      var ok = k - m >= 0 && k + m < n, s = 0;
      if (ok) for (var j = -m; j <= m; j++) { if (!isN(a[k + j])) { ok = false; break; } s += c[j + m] * a[k + j]; }
      if (ok) { out[k] = s; continue; }
      var t = 0, cnt = 0; for (var q = k - 2; q <= k + 2; q++) if (q >= 0 && q < n && isN(a[q])) { t += a[q]; cnt++; }
      out[k] = t / cnt;
    }
    return out;
  }
  /* first derivative per second (central difference over +-h samples) */
  function deriv(a, h) {
    var n = a.length, out = new Float64Array(n);
    for (var k = 0; k < n; k++) {
      var i0 = Math.max(0, k - h), i1 = Math.min(n - 1, k + h);
      while (i0 < k && !isN(a[i0])) i0++; while (i1 > k && !isN(a[i1])) i1--;
      out[k] = i1 > i0 && isN(a[i0]) && isN(a[i1]) ? (a[i1] - a[i0]) / ((i1 - i0) / HZ) : NaN;
    }
    return out;
  }

  /* ---------- 1. resample + clean ---------- */
  function prepare(raw) {
    var fr = raw.frames.filter(function (f) { return isN(f.t); }).sort(function (a, b) { return a.t - b.t; });
    if (fr.length < 8) return null;
    var t0 = fr[0].t, t1 = fr[fr.length - 1].t, n = Math.max(2, Math.floor((t1 - t0) * HZ) + 1);
    var X = [], Y = [], V = [], j, i, l;
    for (l = 0; l < 33; l++) { X.push(new Float64Array(n).fill(NaN)); Y.push(new Float64Array(n).fill(NaN)); V.push(new Float64Array(n)); }
    var k = 0, have = 0;
    for (i = 0; i < n; i++) {
      var t = t0 + i / HZ;
      while (k + 1 < fr.length && fr[k + 1].t <= t) k++;
      var A = fr[k], B = fr[Math.min(fr.length - 1, k + 1)];
      var p0 = A.p, p1 = B.p, w;
      if (A === B || !(B.t > A.t)) { p1 = p0; w = 0; } else w = (t - A.t) / (B.t - A.t);
      if (p0 && !p1) { if (w > 0.5 || B.t - A.t > 0.35) continue; p1 = p0; w = 0; }
      if (!p0 && p1) { if (w < 0.5 || B.t - A.t > 0.35) continue; p0 = p1; w = 0; }
      if (!p0) continue;
      if (B.t - A.t > 0.35 && w > 0.5) { p0 = p1; w = 0; }
      have++;
      for (l = 0; l < 33; l++) {
        var b = l * 4;
        X[l][i] = p0[b] + (p1[b] - p0[b]) * w;
        Y[l][i] = p0[b + 1] + (p1[b + 1] - p0[b + 1]) * w;
        V[l][i] = p0[b + 3] + (p1[b + 3] - p0[b + 3]) * w;
      }
    }
    // A joint that jumps further than the limb can reach is a tracking slip, even when the model is sure of it.
    // The camera can only make a limb look shorter, so each limb's usual longest length is its limit.
    unswap(X, Y, V, n);
    var lost = gateLimbs(X, Y, V, n, raw.h);
    var gap = Math.round(0.6 * HZ), Xs = [], Ys = [], Vs = [];
    for (l = 0; l < 33; l++) {
      var xa = new Float64Array(n), ya = new Float64Array(n);
      // arm points often get a low visibility score from behind or across the body even when they are tracked well,
      // so they are kept down to a lower score and left to the outlier filter
      var vmin = l >= 13 && l <= 22 ? 0.12 : 0.4;
      for (j = 0; j < n; j++) { var ok = V[l][j] >= vmin; xa[j] = ok && !lost[l][j] ? X[l][j] : NaN; ya[j] = ok && lost[l][j] !== 1 ? Y[l][j] : NaN; }
      Xs.push(sg(fill(hampel(xa, 4, 3.5), l >= 15 && l <= 22 ? gap * 2 : gap), 3));
      Ys.push(sg(fill(hampel(ya, 4, 3.5), gap), 3));
      var vv = new Float64Array(n); for (j = 0; j < n; j++) { var s = 0, c = 0; for (var q = j - 2; q <= j + 2; q++) if (q >= 0 && q < n) { s += V[l][q]; c++; } vv[j] = s / c; }
      Vs.push(vv);
    }
    return { n: n, t0: t0, X: Xs, Y: Ys, V: Vs, coverage: have / n, w: raw.w, h: raw.h };
  }

  /* From the front or behind the model sometimes trades left and right for a few frames. Each pair goes back to the
     sides it holds for most of the set; from the side the two overlap, so nothing is touched. */
  function unswap(X, Y, V, n) {
    [[[11, 12]], [[13, 14]], [[15, 16], [17, 18], [19, 20], [21, 22]], [[23, 24]], [[25, 26]], [[27, 28], [29, 30], [31, 32]]].forEach(function (grp) {
      var a = X[grp[0][0]], b = X[grp[0][1]], d = new Float64Array(n), i;
      for (i = 0; i < n; i++) d[i] = a[i] - b[i];
      var m = med(d), tr = med(Array.prototype.map.call(d, function (v) { return Math.abs(v); }));
      var trunk = Math.abs(med(Y[23]) - med(Y[11])); if (!(tr > 0.3 * trunk) || Math.abs(m) < 0.5 * tr) return;
      for (i = 0; i < n; i++) if (isN(d[i]) && d[i] * m < 0) grp.forEach(function (g) { [X, Y, V].forEach(function (Z) { var t = Z[g[0]][i]; Z[g[0]][i] = Z[g[1]][i]; Z[g[1]][i] = t; }); });
    });
  }

  function gateLimbs(X, Y, V, n, h) {
    var lost = []; for (var l = 0; l < 33; l++) lost.push(new Uint8Array(n));
    [[11, 13, [13]], [13, 15, [15, 17, 19, 21]], [12, 14, [14]], [14, 16, [16, 18, 20, 22]], [23, 25, [25]], [25, 27, [27, 29, 31]], [24, 26, [26]], [26, 28, [28, 30, 32]]].forEach(function (g) {
      var a = g[0], b = g[1], L = new Float64Array(n), i;
      for (i = 0; i < n; i++) L[i] = isN(X[a][i]) && isN(X[b][i]) ? Math.hypot(X[a][i] - X[b][i], Y[a][i] - Y[b][i]) : NaN;
      var lim = pct(L, 0.8) * 1.3;
      for (i = 0; i < n; i++) if (lost[a][i] || L[i] > lim) g[2].forEach(function (q) { lost[q][i] = 1; });
    });
    // hands also can't leave and come back within a third of a second
    [[15, [15, 17, 19, 21]], [16, [16, 18, 20, 22]]].forEach(function (g) {
      var y = rollMed(Y[g[0]], 9), x = rollMed(X[g[0]], 9);
      var span = Math.hypot(pct(y, 0.95) - pct(y, 0.05), pct(x, 0.95) - pct(x, 0.05)), far = Math.max(h * 0.04, span * 0.26);
      // 1 = lost, 2 = only sideways is lost (the height still agrees, and height is what sets bar travel and speed)
      for (var i = 0; i < n; i++) { var dy = Math.abs(Y[g[0]][i] - y[i]); if (Math.hypot(dy, X[g[0]][i] - x[i]) > far) g[1].forEach(function (q) { lost[q][i] = lost[q][i] === 1 || !(dy < far * 0.45) ? 1 : 2; }); }
    });
    // the frames on either side of a slip are already on their way to the wrong place
    return lost.map(function (a) { var b = Uint8Array.from(a); for (var i = 0; i < n; i++) if (a[i]) for (var q = Math.max(0, i - 3); q <= Math.min(n - 1, i + 3); q++) if (b[q] !== 1) b[q] = a[i]; return b; });
  }

  /* ---------- geometry ---------- */
  function Geo(T) {
    var G = { T: T, n: T.n };
    G.P = function (l, i) { var x = T.X[l][i], y = T.Y[l][i]; return isN(x) && isN(y) ? [x, y] : null; };
    G.mid = function (a, b) { return a && b ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : a || b || null; };
    G.dist = function (a, b) { return a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : NaN; };
    G.ang = function (a, b, c) {
      if (!a || !b || !c) return NaN;
      var v1x = a[0] - b[0], v1y = a[1] - b[1], v2x = c[0] - b[0], v2y = c[1] - b[1], m = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
      return m ? Math.acos(clamp((v1x * v2x + v1y * v2y) / m, -1, 1)) * D : NaN;
    };
    /* grip point: wrist, index and pinky knuckles averaged */
    G.hand = function (s, i) {   // always the same three points (switching between subsets makes the grip point jump)
      var w = G.P(WR[s], i), a = G.P(IX[s], i), b = G.P(PI[s], i);
      if (w && a && b) return [(w[0] + a[0] + b[0]) / 3, (w[1] + a[1] + b[1]) / 3];
      return w;
    };
    G.foot = function (s, i) { return G.mid(G.P(HE[s], i), G.P(FT[s], i)) || G.P(AN[s], i); };
    return G;
  }
  function series(n, fn) { var a = new Float64Array(n); for (var i = 0; i < n; i++) { var v = fn(i); a[i] = isN(v) ? v : NaN; } return a; }

  /* ---------- 2. view, side, facing ---------- */
  function viewOf(G, T) {
    var n = T.n, ratio = [], sgn = [], nose = [], scL = 0, scR = 0, face = [];
    var nearSet = [[11, 13, 15, 23, 25, 27], [12, 14, 16, 24, 26, 28]];
    for (var i = 0; i < n; i++) {
      var ls = G.P(11, i), rs = G.P(12, i), lh = G.P(23, i), rh = G.P(24, i);
      var trunk = G.dist(G.mid(ls, rs), G.mid(lh, rh));
      if (ls && rs && trunk > 0) { ratio.push(Math.abs(ls[0] - rs[0]) / trunk); sgn.push(Math.sign(rs[0] - ls[0])); }
      nose.push(T.V[0][i]);
      nearSet[0].forEach(function (l) { scL += T.V[l][i]; }); nearSet[1].forEach(function (l) { scR += T.V[l][i]; });
      var no = G.P(0, i), ms = G.mid(ls, rs); if (no && ms) face.push(Math.sign(no[0] - ms[0]));
    }
    var r = med(ratio), view = r < 0.4 ? 'side' : r > 0.56 ? 'front' : 'oblique';
    if (view === 'front' && (med(sgn) > 0 || med(nose) < 0.5)) view = 'rear';
    var s = scR > scL ? 1 : 0, facing = med(face) >= 0 ? 1 : -1;
    return { view: view, ratio: r, side: s, facing: facing };
  }

  /* ---------- 3. calibration ---------- */
  var SEG = [ // landmark pair per side, share of standing height (Drillis & Contini)
    { a: SH, b: HP, f: 0.288, n: 'trunk' }, { a: SH, b: EL, f: 0.186, n: 'upper arm' }, { a: EL, b: WR, f: 0.146, n: 'forearm' },
    { a: HP, b: KN, f: 0.245, n: 'thigh' }, { a: KN, b: AN, f: 0.246, n: 'shin' }];
  function calibrate(G, T, V, heightCm) {
    var est = [], sides = V.view === 'side' ? [V.side] : [0, 1];
    SEG.forEach(function (sg2) {
      sides.forEach(function (s) {
        var L = [];
        for (var i = 0; i < T.n; i++) {
          if (T.V[sg2.a[s]][i] < 0.6 || T.V[sg2.b[s]][i] < 0.6) continue;
          L.push(G.dist(G.P(sg2.a[s], i), G.P(sg2.b[s], i)));
        }
        if (L.length > T.n * 0.25) est.push({ n: sg2.n, hpx: pct(L, 0.85) / sg2.f });
      });
    });
    if (!est.length) return { cmPerPx: NaN, ok: false, text: 'No body segment was seen clearly enough to measure in cm.' };
    var h = med(est.map(function (e) { return e.hpx; }));
    var spread = est.length > 1 ? (pct(est.map(function (e) { return e.hpx; }), 0.9) - pct(est.map(function (e) { return e.hpx; }), 0.1)) / h : 0.3;
    return { cmPerPx: heightCm / h, ok: true, heightCm: heightCm, from: est.map(function (e) { return e.n; }), spread: spread,
      text: 'cm and m/s are scaled from your height (' + heightCm + ' cm) and your body proportions in the clip, about ±10–15%.' };
  }

  /* ---------- 4. exercise profiles ---------- */
  // check: { id, label, unit, at:'ext'|'end'|'conc'|'ecc', m:function(R) -> value, good:[lo,hi], ok:[lo,hi], pts, fix, info }
  function C(id, label, unit, at, m, good, ok, pts, fix, extra) { var c = { id: id, label: label, unit: unit, at: at, m: m, good: good, ok: ok, pts: pts, fix: fix }; return extra ? Object.assign(c, extra) : c; }
  function INFO(id, label, unit, at, m, extra) { return Object.assign({ id: id, label: label, unit: unit, at: at, m: m, info: true }, extra || {}); }
  var INF = Infinity;
  var ECC = function (lo, ok, fix) { return C('ecc', 'Controlled return', 's', 'end', function (R) { return R.rep.tEcc; }, [lo, INF], [ok, INF], 10, fix); };

  var FAM = {
    pulldown: 'vpull', ng_pulldown: 'vpull', assisted_pu: 'vpull', band_pu: 'vpull',
    cs_row: 'hpull', db_cs_row: 'hpull', cable_row: 'hpull', db_row: 'hpull',
    mc_press: 'hpress', db_bench: 'hpress', smith_bench: 'hpress', bb_bench: 'hpress', mc_incline: 'hpress', db_incline: 'hpress', smith_incline: 'hpress', pushup: 'hpress',
    mc_shoulder: 'vpress', db_shoulder: 'vpress', smith_ohp: 'vpress',
    cable_curl: 'curl', preacher_mc: 'curl', db_curl: 'curl', incline_db_curl: 'curl', hammer: 'curl',
    hack: 'squat', smith_squat: 'squat', bb_squat: 'squat', goblet: 'squat',
    leg_press: 'legpress', sl_leg_press: 'legpress',
    db_rdl: 'hinge', bb_rdl: 'hinge', smith_rdl: 'hinge', cable_pullthrough: 'hinge'
  };

  var PROFILES = {
    vpull: {
      axis: 'y', ext: 'min', load: 'hands', stillHips: true, words: ['bar going up', 'bar going down'], phases: { into: 'pull', ext: 'bottom', out: 'return', other: 'top' },
      pos: { label: 'Bar height vs shoulders', unit: 'cm', f: function (R, i) { return R.cm(R.shY(i) - R.loadY[i]); } },
      cues: { into: 'Drive your elbows down to your back pockets', ext: 'Slight lean back, chest up', out: 'Weight goes up under control', other: 'Arms straight, let the lats stretch' },
      live: function (v) {
        if (v === 'side') return [
          { label: 'Lean back', unit: '°', f: function (R, i) { return R.lean[i]; }, at: function (R, i) { return R.near(HP, i); }, warn: [25, 30] },
          { label: 'Elbow', unit: '°', f: function (R, i) { return R.elbowNear[i]; }, at: function (R, i) { return R.near(EL, i); } },
          { label: 'Bar above the shoulders', unit: 'cm', f: function (R, i) { return R.pos[i]; }, at: function (R, i) { return R.load(i); } }];
        return [
          { label: 'Bar tilt', unit: 'cm', f: function (R, i) { return R.barTilt[i]; }, at: function (R, i) { return R.load(i); }, warn: [2, 4] },
          { label: 'Elbow difference', unit: '°', f: function (R, i) { return R.elbowDiff[i]; }, at: function (R, i) { return R.scr(i).el[0]; }, warn: [8, 15] },
          { label: 'Shoulder tilt', unit: 'cm', f: function (R, i) { return R.shTilt[i]; }, at: function (R, i) { return R.G.mid(R.G.mid(R.G.P(11, i), R.G.P(12, i)), R.G.mid(R.G.P(23, i), R.G.P(24, i))); }, warn: [2, 4] },
          { label: 'Elbows', unit: '°', f: function (R, i) { return R.elbowAvg[i]; }, at: function (R, i) { return R.scr(i).el[1]; }, info: true },
          { label: 'Bar vs shoulders', unit: 'cm', f: function (R, i) { return R.pos[i]; }, info: true, signed: true }];
      },
      checks: function (v) {
        var reach = C('chest', v === 'side' ? 'Bar to the upper chest' : 'Hands below the shoulder line', 'cm', 'ext',
          function (R) { return -R.minIn(R.pos, 'ext'); }, [0, INF], [-8, INF], 20, 'Pull the bar all the way to your upper chest', { nice: true });
        var stretch = C('stretch', 'Full stretch at the top', '°', 'end', function (R) { return R.topVal(R.elbowNear, 'max'); }, [150, INF], [135, INF], 25, 'Let the bar all the way up until your arms are straight', { must: true });
        var hips = C('hips', 'Hips stay on the seat', 'cm', 'end', function (R) { return R.rise(HP); }, [-INF, 3], [-INF, 6], 8, 'Tuck your thighs under the pad so your hips stay down');
        var hold = INFO('hold', 'Hold at the bottom', 's', 'ext2', function (R) { return R.rep.tHold; });
        if (v === 'side') return [reach, stretch,
          C('lean', 'Lean back at the bottom', '°', 'ext', function (R) { return R.medIn(R.lean, 'ext'); }, [-3, 25], [-8, 32], 10, 'Lean back only slightly, chest up'),
          C('swing', 'Body swing in the rep', '°', 'end', function (R) { return R.swing(); }, [-INF, 6], [-INF, 12], 10, 'Keep your torso still; pull with your back, not your body'),
          hips, ECC(1.2, 0.8, 'Let the bar up slowly, about 2 seconds'), hold];
        return [reach,
          C('level', 'Bar level at the bottom', 'cm', 'ext', function (R) { return R.medIn(R.barTilt, 'ext'); }, [-INF, 2], [-INF, 4], 8, 'Pull both sides down evenly'),
          C('elbows', 'Elbows even at the bottom', '°', 'ext', function (R) { return R.medIn(R.elbowDiff, 'ext'); }, [-INF, 8], [-INF, 15], 8, 'Drive both elbows down together'),
          C('shoulders', 'Shoulders level at the bottom', 'cm', 'ext', function (R) { return R.medIn(R.shTilt, 'ext'); }, [-INF, 2], [-INF, 4], 8, 'Keep your shoulders level'),
          C('depress', 'Shoulders pulled down', 'cm', 'ext', function (R) { return R.shoulderDrop(); }, [1.5, INF], [0.5, INF], 8, 'Pull your shoulders down, away from your ears'),
          C('forearm', 'Forearms vertical at the bottom', '°', 'ext', function (R) { return R.medIn(R.forearmAvg, 'ext'); }, [-INF, 15], [-INF, 30], 8, 'Narrow the grip, wrists over the elbows'),
          hips, ECC(1.2, 0.8, 'Let the bar up slowly, about 2 seconds'), hold,
          INFO('grip', 'Grip vs shoulder joints', '×', 'ext', function (R) { return R.medIn(R.gripRatio, 'ext'); })];
      },
      draw: function (v) {
        if (v === 'side') return { lines: [{ l: ['hipN', 'shN'], ck: 'lean' }, { l: ['shN', 'elN', 'handN'], ck: 'chest' }], shoulderLine: true, bar: true };
        return { lines: [{ l: ['sh0', 'sh1'], ck: 'shoulders' }, { l: ['sh0', 'hip0'] }, { l: ['sh1', 'hip1'] }, { l: ['hip0', 'hip1'], ck: 'hips' },
          { l: ['sh0', 'el0', 'hand0'], ck: 'forearm' }, { l: ['sh1', 'el1', 'hand1'], ck: 'forearm' }, { l: ['hand0', 'hand1'], ck: 'level', wide: true }, { l: ['neck', 'midHip'], spine: true }], shoulderLine: true, bar: true };
      }
    },
    hpull: {
      axis: 'x', ext: 'min', load: 'hands', stillHips: true, words: ['handles going out', 'handles coming in'], horiz: true, phases: { into: 'pull', ext: 'squeeze', out: 'return', other: 'reach' },
      pos: { label: 'Hands in front of shoulders', unit: 'cm', f: function (R, i) { var sh = R.near(SH, i); return sh ? R.cm(R.fwd(R.loadX[i] - sh[0])) : NaN; } },
      cues: { into: 'Lead with the elbows, back toward your hips', ext: 'Squeeze your shoulder blades, 1 second', out: 'Let your arms reach forward under control', other: 'Full reach, shoulders forward' },
      live: function () { return [
        { label: 'Torso', unit: '°', f: function (R, i) { return R.lean[i]; }, at: function (R, i) { return R.near(HP, i); } },
        { label: 'Elbow', unit: '°', f: function (R, i) { return R.elbowNear[i]; }, at: function (R, i) { return R.near(EL, i); } },
        { label: 'Hands in front', unit: 'cm', f: function (R, i) { return R.pos[i]; }, at: function (R, i) { return R.load(i); } }]; },
      checks: function () { return [
        C('reach', 'Full reach at the front', '°', 'end', function (R) { return R.topVal(R.elbowNear, 'max'); }, [145, INF], [130, INF], 25, 'Let your arms reach all the way forward', { must: true }),
        C('pull', 'Elbows back past your torso', '°', 'ext', function (R) { return R.minIn(R.elbowNear, 'ext'); }, [-INF, 100], [-INF, 125], 12, 'Row further: elbows back past your body', { nice: true }),
        C('still', 'Torso stays still', '°', 'end', function (R) { return R.rangeIn(R.lean, 'rep'); }, [-INF, 8], [-INF, 18], 10, 'Stay still and move only your arms'),
        C('squeeze', 'Squeeze at the back', 's', 'ext2', function (R) { return R.rep.tHold; }, [0.5, INF], [0.2, INF], 5, 'Pause 1 second with your elbows back'),
        ECC(1.2, 0.8, 'Let the weight pull your arms forward slowly')]; },
      draw: function () { return { lines: [{ l: ['hipN', 'shN'], ck: 'still' }, { l: ['shN', 'elN', 'handN'], ck: 'pull' }], bar: true }; }
    },
    hpress: {
      ext: 'min', load: 'hands', stillHips: true, words: ['handles going out', 'handles coming back'], horiz: true, phases: { into: 'lower', ext: 'bottom', out: 'press', other: 'top' },
      pos: { label: 'Hands in front of shoulders', unit: 'cm', f: function (R, i) { return R.cm(R.dirDist(i)); } },
      cues: { into: 'Lower slowly to a stretch across your chest', ext: 'Stretch, no bounce', out: 'Press up and slightly in', other: 'Arms nearly straight, shoulders back' },
      live: function () { return [
        { label: 'Elbow', unit: '°', f: function (R, i) { return R.elbowNear[i]; }, at: function (R, i) { return R.near(EL, i); } },
        { label: 'Back angle', unit: '°', f: function (R, i) { return R.lean[i]; }, at: function (R, i) { return R.near(HP, i); } },
        { label: 'Hands in front', unit: 'cm', f: function (R, i) { return R.pos[i]; }, at: function (R, i) { return R.load(i); } }]; },
      checks: function () { return [
        C('depth', 'Lower to a chest stretch', '°', 'ext', function (R) { return R.minIn(R.elbowNear, 'ext'); }, [-INF, 100], [-INF, 115], 25, 'Lower further, to a stretch across your chest', { must: true }),
        C('lock', 'Press until nearly straight', '°', 'end', function (R) { return R.topVal(R.elbowNear, 'max'); }, [150, INF], [125, INF], 12, 'Press until your arms are nearly straight', { nice: true }),
        C('pad', 'Back stays on the pad', '°', 'end', function (R) { return R.rangeIn(R.lean, 'rep'); }, [-INF, 6], [-INF, 12], 8, 'Keep your back and shoulder blades on the pad'),
        C('ecc', 'Controlled lowering', 's', 'ext', function (R) { return R.rep.tEcc; }, [1.5, INF], [1.0, INF], 10, 'Lower for 2–3 seconds'),
        INFO('hold', 'Pause at the bottom', 's', 'ext2', function (R) { return R.rep.tHold; })]; },
      draw: function () { return { lines: [{ l: ['hipN', 'shN'], ck: 'pad' }, { l: ['shN', 'elN', 'handN'], ck: 'depth' }], bar: true }; }
    },
    vpress: {
      axis: 'y', ext: 'max', load: 'hands', stillHips: true, words: ['hands going up', 'hands coming down'], phases: { into: 'lower', ext: 'bottom', out: 'press', other: 'top' },
      fromExt: true,
      pos: { label: 'Hands above shoulders', unit: 'cm', f: function (R, i) { return R.cm(R.shY(i) - R.loadY[i]); } },
      cues: { into: 'Lower slowly to chin height', ext: 'Handles at chin height', out: 'Press straight up', other: 'Nearly straight overhead, no shrug' },
      live: function () { return [
        { label: 'Elbow', unit: '°', f: function (R, i) { return R.elbowNear[i]; }, at: function (R, i) { return R.near(EL, i); } },
        { label: 'Lean back', unit: '°', f: function (R, i) { return R.lean[i]; }, at: function (R, i) { return R.near(HP, i); } },
        { label: 'Hands above shoulders', unit: 'cm', f: function (R, i) { return R.pos[i]; }, at: function (R, i) { return R.load(i); } }]; },
      checks: function () { return [
        C('bottom', 'Lower to chin height', '°', 'conc', function (R) { return R.otherVal(R.elbowNear, 'min'); }, [-INF, 100], [-INF, 115], 25, 'Bring the handles down to chin height', { must: true }),
        C('lock', 'Press until nearly straight overhead', '°', 'ext', function (R) { return R.maxIn(R.elbowNear, 'ext'); }, [150, INF], [125, INF], 12, 'Press until your arms are nearly straight', { nice: true }),
        C('arch', 'No arching off the pad', '°', 'end', function (R) { return R.rangeIn(R.lean, 'rep'); }, [-INF, 6], [-INF, 12], 10, 'Keep your back flat on the pad'),
        ECC(1.5, 1.0, 'Lower for 2–3 seconds')]; },
      draw: function () { return { lines: [{ l: ['hipN', 'shN'], ck: 'arch' }, { l: ['shN', 'elN', 'handN'], ck: 'bottom' }], shoulderLine: true, bar: true }; }
    },
    curl: {
      ext: 'max', load: 'hands', words: ['hands going up', 'hands going down'], phases: { into: 'curl', ext: 'top', out: 'lower', other: 'bottom' },
      pos: { label: 'Hands vs elbows', unit: 'cm', f: function (R, i) { var el = R.near(EL, i); return el ? R.cm(el[1] - R.loadY[i]) : NaN; } },
      cues: { into: 'Curl without the elbows moving', ext: 'Squeeze at the top', out: 'Lower for 2–3 seconds', other: 'Arms straight at the bottom' },
      live: function () { return [
        { label: 'Elbow', unit: '°', f: function (R, i) { return R.elbowNear[i]; }, at: function (R, i) { return R.near(EL, i); } },
        { label: 'Upper arm', unit: '°', f: function (R, i) { return R.uarm[i]; }, at: function (R, i) { return R.near(SH, i); }, warn: [15, 25] },
        { label: 'Body swing', unit: '°', f: function (R, i) { return R.lean[i]; }, at: function (R, i) { return R.near(HP, i); } }]; },
      checks: function (v, id) { return [
        C('bottom', 'Lower to straight arms', '°', 'end', function (R) { return R.topVal(R.elbowNear, 'max'); }, [id === 'preacher_mc' ? 140 : 145, INF], [125, INF], 25, 'Lower all the way to straight arms', { must: true }),
        C('top', 'Curl all the way up', '°', 'ext', function (R) { return R.minIn(R.elbowNear, 'ext'); }, [-INF, 70], [-INF, 100], 12, 'Curl all the way up', { nice: true }),
        C('pinned', 'Elbows stay pinned', '°', 'end', function (R) { return R.rangeIn(R.uarm, 'rep'); }, [-INF, 15], [-INF, 25], 10, 'Keep your elbows at your sides'),
        C('swing', 'No body swing', '°', 'end', function (R) { return R.rangeIn(R.lean, 'rep'); }, [-INF, 5], [-INF, 10], 10, 'Stand still; no swinging'),
        ECC(1.5, 1.0, 'Lower for 2–3 seconds')]; },
      draw: function () { return { lines: [{ l: ['hipN', 'shN'], ck: 'swing' }, { l: ['shN', 'elN'], ck: 'pinned' }, { l: ['elN', 'handN'], ck: 'top' }], bar: true }; }
    },
    squat: {
      axis: 'y', ext: 'min', load: 'shoulders', words: ['going up', 'going down'], phases: { into: 'down', ext: 'bottom', out: 'up', other: 'top' },
      pos: { label: 'Hips above knees', unit: 'cm', f: function (R, i) { var k = R.near(KN, i), h = R.near(HP, i); return k && h ? R.cm(k[1] - h[1]) : NaN; } },
      cues: { into: 'Sit down slowly between your heels', ext: 'Thighs at least parallel', out: 'Drive through your whole foot', other: 'Stand tall, knees soft' },
      live: function () { return [
        { label: 'Thigh vs parallel', unit: '°', f: function (R, i) { return R.thigh[i]; }, at: function (R, i) { return R.near(HP, i); }, signed: true },
        { label: 'Torso lean', unit: '°', f: function (R, i) { return R.leanFwd[i]; }, at: function (R, i) { return R.near(SH, i); } },
        { label: 'Knee', unit: '°', f: function (R, i) { return R.kneeNear[i]; }, at: function (R, i) { return R.near(KN, i); } }]; },
      checks: function () { return [
        C('depth', 'Thighs at least parallel', '°', 'ext', function (R) { return R.minIn(R.thigh, 'ext'); }, [-INF, 5], [-INF, 20], 25, 'Sit deeper, thighs to at least parallel', { must: true, signed: true }),
        C('stand', 'Stand all the way up', '°', 'end', function (R) { return R.topVal(R.kneeNear, 'max'); }, [150, INF], [125, INF], 10, 'Stand all the way up between reps', { nice: true }),
        C('heels', 'Heels stay down', 'cm', 'ext', function (R) { return R.rise(HE); }, [-INF, 1.5], [-INF, 3], 8, 'Keep your whole foot flat'),
        C('ecc', 'Controlled descent', 's', 'ext', function (R) { return R.rep.tEcc; }, [1.2, INF], [0.8, INF], 10, 'Sit down for about 2 seconds'),
        INFO('lean', 'Torso lean at the bottom', '°', 'ext', function (R) { return R.medIn(R.leanFwd, 'ext'); })]; },
      draw: function () { return { lines: [{ l: ['shN', 'hipN'] }, { l: ['hipN', 'kneeN'], ck: 'depth' }, { l: ['kneeN', 'ankN', 'footN'], ck: 'heels' }], bar: true }; }
    },
    legpress: {
      ext: 'min', load: 'feet', words: ['pressing out', 'coming back'], phases: { into: 'lower', ext: 'bottom', out: 'press', other: 'top' },
      pos: { label: 'Knee angle', unit: '°', f: function (R, i) { return R.kneeNear[i]; } },
      cues: { into: 'Lower slowly, back flat on the pad', ext: 'Knees about 90°', out: 'Press through your whole foot', other: 'Knees soft, not locked' },
      live: function () { return [
        { label: 'Knee', unit: '°', f: function (R, i) { return R.kneeNear[i]; }, at: function (R, i) { return R.near(KN, i); } },
        { label: 'Hip', unit: '°', f: function (R, i) { return R.hipNear[i]; }, at: function (R, i) { return R.near(HP, i); } }]; },
      checks: function () { return [
        C('depth', 'Knees to about 90°', '°', 'ext', function (R) { return R.minIn(R.kneeNear, 'ext'); }, [-INF, 95], [-INF, 110], 25, 'Lower the sled until your knees reach about 90°', { must: true }),
        C('press', 'Press most of the way out', '°', 'end', function (R) { return R.topVal(R.kneeNear, 'max'); }, [135, INF], [115, INF], 10, 'Press most of the way out', { nice: true }),
        C('lock', 'Knees not locked', '°', 'end', function (R) { return R.topVal(R.kneeNear, 'max'); }, [-INF, 172], [-INF, 178], 5, 'Stop just short of locking your knees'),
        C('ecc', 'Controlled lowering', 's', 'ext', function (R) { return R.rep.tEcc; }, [1.5, INF], [1.0, INF], 10, 'Lower for 2–3 seconds')]; },
      draw: function () { return { lines: [{ l: ['shN', 'hipN'] }, { l: ['hipN', 'kneeN', 'ankN'], ck: 'depth' }], bar: true }; }
    },
    hinge: {
      axis: 'y', ext: 'min', load: 'hands', words: ['going up', 'going down'], phases: { into: 'hinge', ext: 'stretch', out: 'up', other: 'top' },
      pos: { label: 'Hands vs knees', unit: 'cm', f: function (R, i) { var k = R.near(KN, i); return k ? R.cm(k[1] - R.loadY[i]) : NaN; } },
      cues: { into: 'Push your hips back, back flat', ext: 'Hamstrings stretched, bar close', out: 'Drive your hips forward', other: 'Stand tall, glutes tight' },
      live: function () { return [
        { label: 'Hip', unit: '°', f: function (R, i) { return R.hipNear[i]; }, at: function (R, i) { return R.near(HP, i); } },
        { label: 'Knee', unit: '°', f: function (R, i) { return R.kneeNear[i]; }, at: function (R, i) { return R.near(KN, i); } },
        { label: 'Hands vs knees', unit: 'cm', f: function (R, i) { return R.pos[i]; }, at: function (R, i) { return R.load(i); }, signed: true }]; },
      checks: function () { return [
        C('depth', 'Hips back to a hamstring stretch', '°', 'ext', function (R) { return R.minIn(R.hipNear, 'ext'); }, [-INF, 115], [-INF, 130], 25, 'Push your hips further back, to a hamstring stretch', { must: true }),
        C('stand', 'Stand tall at the top', '°', 'end', function (R) { return R.topVal(R.hipNear, 'max'); }, [160, INF], [140, INF], 10, 'Finish each rep standing tall', { nice: true }),
        C('knees', 'Soft knees, not a squat', '°', 'ext', function (R) { return R.medIn(R.kneeNear, 'ext'); }, [130, INF], [115, INF], 10, 'Bend your knees less; hips back instead'),
        C('ecc', 'Controlled lowering', 's', 'ext', function (R) { return R.rep.tEcc; }, [1.5, INF], [1.0, INF], 10, 'Lower for 2–3 seconds')]; },
      draw: function () { return { lines: [{ l: ['shN', 'hipN'], ck: 'depth' }, { l: ['hipN', 'kneeN', 'ankN'], ck: 'knees' }, { l: ['shN', 'handN'] }], bar: true }; }
    }
  };

  /* Everything without its own profile: FormEngine's checks, shown with the value each one read. */
  function genericProfile(rule, id) {
    var lower = /knee|thigh|hip|heel/.test(rule.what) || /hipUp|kneeUp|knee|thigh|hip/.test(rule.sig);
    var load = /calf/.test(id) ? 'heels' : /leg_ext|seated_curl|lying_curl|ball_curl/.test(id) ? 'ankles' : /ht|thrust/.test(id) ? 'hips' : lower ? 'hips' : 'hands';
    var into = rule.ecc === 'to' ? 'lower' : 'lift', out = rule.ecc === 'to' ? 'lift' : 'lower';
    return {
      generic: true, load: load, words: ['going up', 'going down'], phases: { into: into, ext: 'end range', out: out, other: 'start' },
      pos: { label: cap(rule.what), unit: rule.rel ? '' : rule.unit, fe: true },
      cues: { into: 'Smooth and controlled', ext: 'Own the end position', out: 'Lower for 2–3 seconds', other: 'Reset, then go again' },
      live: function () { return [{ label: cap(rule.what), unit: rule.rel ? '' : rule.unit, f: function (R, i) { return R.feY[i]; }, at: function (R, i) { return R.load(i); } },
        { label: 'Torso', unit: '°', f: function (R, i) { return R.lean[i]; }, at: function (R, i) { return R.near(HP, i); } }]; },
      checks: null,
      draw: function (v) { return v === 'side' || v === 'oblique' ? { lines: lower ? [{ l: ['shN', 'hipN', 'kneeN', 'ankN'] }] : [{ l: ['hipN', 'shN', 'elN', 'handN'] }], bar: true }
        : { lines: [{ l: ['sh0', 'sh1'] }, { l: ['sh0', 'el0', 'hand0'] }, { l: ['sh1', 'el1', 'hand1'] }, { l: ['sh0', 'hip0'] }, { l: ['sh1', 'hip1'] }, { l: ['hip0', 'hip1'] }], bar: true }; }
    };
  }
  function cap(s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); }

  /* Reps from the load point's path (cm): each extreme in the lift's own direction with enough travel.
     The path is steadier than an elbow or knee angle when a joint is hidden (rear view, plates, pads). */
  function pathReps(y, prof, fe) {
    var n = y.length, lo = pct(y, 0.05), hi = pct(y, 0.95), span = hi - lo;
    if (!(span > 0)) return [];
    var unitDeg = prof.pos.unit === '°', prom = Math.max(unitDeg ? 22 : 8, span * 0.26);
    var yy = Array.prototype.map.call(y, function (v) { return isN(v) ? (prof.ext === 'max' ? v : -v) : NaN; });
    var ev = FE._peaks(yy, prom, Math.round(HZ * 0.6));
    return ev.map(function (e, r) {
      var a = r ? Math.round((ev[r - 1] + e) / 2) : 0, b = r < ev.length - 1 ? Math.round((e + ev[r + 1]) / 2) : n - 1;
      var near = null; (fe.reps || []).forEach(function (f) { if (Math.abs(f.e - e) < HZ * 0.8 && (!near || Math.abs(f.e - e) < Math.abs(near.e - e))) near = f; });
      return { a: a, e: e, b: b, fe: near };
    });
  }

  /* ---------- 5. main ---------- */
  function analyze(raw, id, opt) {
    opt = opt || {};
    if (!FE) return { error: 'engine', message: 'The form rules did not load.' };
    var rule = FE.ruleFor(id);
    if (!rule) return { error: 'no-rule', message: 'This exercise has no form rules yet.' };
    if (rule.none) return { error: 'unsupported', message: rule.none };
    var T = prepare(raw);
    if (!T) return { error: 'short', message: 'The clip is too short. Film the whole set.' };
    var G = Geo(T), n = T.n, V = viewOf(G, T), s = V.side;
    if (opt.view === 'side' || opt.view === 'rear' || opt.view === 'front') V.view = opt.view;   // you told it where the phone was
    var heightCm = opt.heightCm > 0 ? opt.heightCm : 175;
    var cal = calibrate(G, T, V, heightCm);
    var cmPx = cal.ok ? cal.cmPerPx : NaN;

    // FormEngine on the cleaned track (COCO-17 with visibility as confidence)
    var track = [];
    for (var i = 0; i < n; i++) {
      var k = COCO.map(function (l) { var x = T.X[l][i], y = T.Y[l][i]; return isN(x) && isN(y) ? [x, y, T.V[l][i]] : [0, 0, 0]; });
      track.push({ t: i / HZ, k: k });
    }
    var fe = FE.analyze(track, id);
    if (fe.error) return { error: fe.error, message: fe.message, view: V.view };

    var fam = FAM[id], prof = fam ? PROFILES[fam] : genericProfile(rule, id);
    // Seated and machine lifts: the hips barely move, but arms crossing in front of them make the hip points jump.
    // A one-second rolling median keeps them where they really are.
    var hipJit = new Float64Array(T.n);
    if (prof.stillHips) [23, 24].forEach(function (l) {
      var ry = T.Y[l]; T.X[l] = rollMed(T.X[l], 15); T.Y[l] = rollMed(ry, 15);
      for (var q = 0; q < T.n; q++) hipJit[q] = Math.max(hipJit[q], Math.abs(ry[q] - T.Y[l][q]) || 0);
    });
    var R = { G: G, T: T, n: n, view: V.view, side: s, facing: V.facing, cmPerPx: cmPx, rule: rule };
    R.cm = function (px) { return isN(px) && isN(cmPx) ? px * cmPx : NaN; };
    // the far limb stands in only when the near one is hidden for most of the set; swapping frame by frame makes joints jump
    var seen = {}; R.near = function (arr, i) { var key = arr[0]; if (seen[key] === undefined) { var c = 0; for (var q = 0; q < n; q++) if (isN(T.X[arr[s]][q])) c++; seen[key] = c > n * 0.4; } return seen[key] ? G.P(arr[s], i) : G.P(arr[1 - s], i) || G.P(arr[s], i); };
    R.leftOnScreen = (function () { var a = medOf(T.X[11], 0, n - 1), b = medOf(T.X[12], 0, n - 1); return a <= b ? 0 : 1; })();
    R.fwd = function (dx) { return dx * V.facing; };
    var frontish = V.view === 'front' || V.view === 'rear';

    // load point
    var handSeen = (function () { var c = 0; for (var q = 0; q < n; q++) if (G.hand(s, q)) c++; return c / n; })();
    var loadPt = function (i) {
      switch (prof.load) {
        case 'shoulders': return frontish ? G.mid(G.P(11, i), G.P(12, i)) : R.near(SH, i);
        case 'hips': return frontish ? G.mid(G.P(23, i), G.P(24, i)) : R.near(HP, i);
        case 'feet': return frontish ? G.mid(G.foot(0, i), G.foot(1, i)) : G.foot(s, i) || G.foot(1 - s, i);
        case 'ankles': return frontish ? G.mid(G.P(27, i), G.P(28, i)) : R.near(AN, i);
        case 'heels': return frontish ? G.mid(G.P(29, i), G.P(30, i)) : R.near(HE, i);
        default:
          if (frontish) return G.mid(G.hand(0, i), G.hand(1, i));
          var a = G.hand(s, i), b = G.hand(1 - s, i), va = T.V[WR[s]][i], vb = T.V[WR[1 - s]][i];
          if (a && b && vb > 0.5 && va > 0.5) return [(a[0] * va + b[0] * vb) / (va + vb), (a[1] * va + b[1] * vb) / (va + vb)];
          return handSeen > 0.4 ? a : a || b;   // a hidden far hand never fills in for one bad frame of the near one
      }
    };
    R.loadX = sg(fill(hampel(series(n, function (i) { var p = loadPt(i); return p ? p[0] : NaN; }), 4, 3), 8), 3);
    R.loadY = sg(fill(hampel(series(n, function (i) { var p = loadPt(i); return p ? p[1] : NaN; }), 4, 3), 8), 3);
    R.load = function (i) { return isN(R.loadX[i]) ? [R.loadX[i], R.loadY[i]] : null; };
    var vx = deriv(R.loadX, 2), vy = deriv(R.loadY, 2);
    // speed along the lift's own axis (sideways wobble of the hand points is not bar speed); > 4 m/s is a tracking jump
    var ax = prof.axis || 'xy';
    R.speed = sg(fill(hampel(series(n, function (i) {
      var v = isN(cmPx) ? (ax === 'y' ? Math.abs(vy[i]) : ax === 'x' ? Math.abs(vx[i]) : Math.hypot(vx[i], vy[i])) * cmPx / 100 : NaN;
      return v > 4 ? NaN : v;
    }), 4, 3), 6), 4);
    R.vUp = series(n, function (i) { return -vy[i]; });       // px/s, up positive
    R.vFwd = series(n, function (i) { return vx[i] * V.facing; });
    R.shY = function (i) { var p = frontish ? G.mid(G.P(11, i), G.P(12, i)) : R.near(SH, i); return p ? p[1] : NaN; };

    // angle series
    R.elbowNear = series(n, function (i) { return G.ang(R.near(SH, i), R.near(EL, i), G.hand(s, i) || R.near(WR, i)); });
    // From the front or behind, the model sometimes swaps left and right for one joint but not the next;
    // pairing each joint with its neighbour on the same side of the screen keeps the limbs from crossing.
    R.scr = function (i) {
      var srt = function (a, b) { var p = G.P(a, i), q2 = G.P(b, i); return p && q2 && p[0] > q2[0] ? [q2, p] : [p, q2]; };
      var h0 = G.hand(0, i), h1 = G.hand(1, i);
      return { sh: srt(11, 12), el: srt(13, 14), hd: h0 && h1 && h0[0] > h1[0] ? [h1, h0] : [h0, h1], hp: srt(23, 24) };
    };
    var sideAng = function (k) { return function (i) { var q2 = frontish ? R.scr(i) : null; return q2 ? G.ang(q2.sh[k], q2.el[k], q2.hd[k]) : G.ang(G.P(SH[k], i), G.P(EL[k], i), G.hand(k, i)); }; };
    var elbowL = series(n, sideAng(0)), elbowR = series(n, sideAng(1));
    if (frontish) R.elbowNear = series(n, function (i) { return (elbowL[i] + elbowR[i]) / 2; });
    R.elbowAvg = series(n, function (i) { return (elbowL[i] + elbowR[i]) / 2; });
    R.elbowDiff = series(n, function (i) { return Math.abs(elbowL[i] - elbowR[i]); });
    R.kneeNear = series(n, function (i) { return G.ang(R.near(HP, i), R.near(KN, i), R.near(AN, i)); });
    R.hipNear = series(n, function (i) { return G.ang(R.near(SH, i), R.near(HP, i), R.near(KN, i)); });
    R.thigh = series(n, function (i) { var h = R.near(HP, i), k2 = R.near(KN, i); return h && k2 ? Math.atan2(k2[1] - h[1], Math.max(Math.abs(h[0] - k2[0]), 1e-6)) * D : NaN; });
    // torso from vertical: + = leaning back (away from where you face)
    R.lean = series(n, function (i) {
      var sh = frontish ? G.mid(G.P(11, i), G.P(12, i)) : R.near(SH, i), hp = frontish ? G.mid(G.P(23, i), G.P(24, i)) : R.near(HP, i);
      if (!sh || !hp) return NaN;
      var a = Math.atan2(sh[0] - hp[0], hp[1] - sh[1]) * D;
      return frontish ? Math.abs(a) : -a * V.facing;
    });
    R.leanFwd = series(n, function (i) { return -R.lean[i]; });
    R.uarm = series(n, function (i) { var sh = R.near(SH, i), el = R.near(EL, i); return sh && el ? Math.atan2(Math.abs(el[0] - sh[0]), el[1] - sh[1]) * D : NaN; });
    var forearm = function (sd, i) { var q2 = frontish ? R.scr(i) : null, e = q2 ? q2.el[sd] : G.P(EL[sd], i), w = q2 ? q2.hd[sd] : G.hand(sd, i); return e && w ? Math.atan2(Math.abs(w[0] - e[0]), Math.abs(e[1] - w[1])) * D : NaN; };
    R.forearmAvg = series(n, function (i) { return (forearm(0, i) + forearm(1, i)) / 2; });
    R.barTilt = series(n, function (i) { var a = G.hand(0, i), b = G.hand(1, i); return a && b ? R.cm(Math.abs(a[1] - b[1])) : NaN; });
    R.shTilt = series(n, function (i) { var a = G.P(11, i), b = G.P(12, i); return a && b ? R.cm(Math.abs(a[1] - b[1])) : NaN; });
    R.gripRatio = series(n, function (i) { var a = G.hand(0, i), b = G.hand(1, i), c = G.P(11, i), d = G.P(12, i); return a && b && c && d && Math.abs(c[0] - d[0]) > 5 ? Math.abs(a[0] - b[0]) / Math.abs(c[0] - d[0]) : NaN; });
    R.dirDist = function (i) {   // hand distance from the shoulder along the press direction
      var sh = R.near(SH, i); return sh && isN(R.loadX[i]) ? Math.hypot(R.loadX[i] - sh[0], R.loadY[i] - sh[1]) : NaN;
    };
    R.feY = fe.series;
    R.pos = prof.pos.fe ? Float64Array.from(fe.series, function (v) { return isN(v) ? v : NaN; }) : sg(series(n, function (i) { return prof.pos.f(R, i); }), 2);

    // ---- reps and phases ----
    // phases are cut on the load point's own path where the profile has one (cm), else on FormEngine's angle
    var y = prof.generic ? fe.series : R.pos, intoIsConc = rule.ecc === 'from';   // 'from': the extreme is the squeezed end, reached by the lifting phase
    var segs = prof.generic ? fe.reps.map(function (fr) { return { a: fr.a, e: fr.e, b: fr.b, fe: fr }; }) : pathReps(y, prof, fe);
    var reps = segs.map(function (sgm, ri) {
      var e = sgm.e, a = sgm.a, b = sgm.b, fr = sgm.fe || { partial: false, sp: false, aux: {} };
      var yE = y[e], hiE = yE > medOf(y, a, b);
      var oB = hiE ? minOf(y, a, e) : maxOf(y, a, e), oA = hiE ? minOf(y, e, b) : maxOf(y, e, b);
      if (!isN(oB)) oB = oA; if (!isN(oA)) oA = oB;
      var u = function (i, o) { return (y[i] - o) / (yE - o); };
      var i, c0 = a, c1 = e, e0 = e, e1 = b;
      for (i = e; i >= a; i--) if (isN(y[i]) && u(i, oB) <= 0.1) { c0 = i; break; }
      for (i = c0; i <= e; i++) if (isN(y[i]) && u(i, oB) >= 0.92) { c1 = i; break; }
      for (i = e; i <= b; i++) if (isN(y[i]) && u(i, oA) < 0.92) { e0 = i; break; }
      e1 = b; for (i = e0; i <= b; i++) if (isN(y[i]) && u(i, oA) <= 0.1) { e1 = i; break; }
      var rep = { i: ri + 1, a: a, b: b, e: e, c0: c0, c1: c1, e0: e0, e1: e1, fe: fr };
      rep.tInto = (c1 - c0) / HZ; rep.tOut = (e1 - e0) / HZ; rep.tHold = Math.max(0, e0 - c1) / HZ;
      rep.tConc = intoIsConc ? rep.tInto : rep.tOut; rep.tEcc = intoIsConc ? rep.tOut : rep.tInto;
      rep.concSeg = intoIsConc ? [c0, c1] : [e0, e1]; rep.eccSeg = intoIsConc ? [e0, e1] : [c0, c1];
      rep.peak = maxOf(R.speed, rep.concSeg[0], rep.concSeg[1]);
      var sm = 0, cn = 0; for (i = rep.concSeg[0]; i <= rep.concSeg[1]; i++) if (isN(R.speed[i])) { sm += R.speed[i]; cn++; }
      rep.mean = cn ? sm / cn : NaN;
      rep.travel = R.cm(G.dist(R.load(c0), R.load(c1)));
      rep.rom = isN(yE) && isN(oB) ? Math.abs(yE - oB) : NaN;   // range of motion in the path's own unit (cm or °)
      return rep;
    });
    reps.forEach(function (rep, ri) {
      rep.vsFirst = ri && isN(reps[0].peak) && reps[0].peak > 0 ? rep.peak / reps[0].peak - 1 : null;
    });

    // ---- per-rep checks ----
    function windowOf(rep, w) {
      switch (w) {
        case 'ext': return [rep.c1, Math.max(rep.c1, rep.e0)];
        case 'rep': return [rep.c0, rep.e1];
        case 'into': return [rep.c0, rep.c1];
        case 'out': return [rep.e0, rep.e1];
        default: return [rep.a, rep.b];
      }
    }
    function atIndex(rep, at) { return at === 'ext' ? rep.c1 : at === 'ext2' ? rep.e0 : at === 'conc' ? rep.concSeg[1] : at === 'ecc' ? rep.eccSeg[1] : Math.min(n - 1, rep.e1 + 3); }
    var checks = prof.checks ? prof.checks(V.view === 'oblique' ? 'side' : V.view === 'side' ? 'side' : 'front', id) : null;
    reps.forEach(function (rep, ri) {
      var ctx = Object.create(R); ctx.rep = rep;
      ctx.minIn = function (a, w) { var r = windowOf(rep, w); return minOf(a, r[0], r[1]); };
      ctx.maxIn = function (a, w) { var r = windowOf(rep, w); return maxOf(a, r[0], r[1]); };
      ctx.medIn = function (a, w) { var r = windowOf(rep, w); return medOf(a, r[0], r[1]); };
      ctx.rangeIn = function (a, w) { var r = windowOf(rep, w); return rangeOf(a, r[0], r[1]); };
      ctx.topVal = function (a, mode) { var v1 = mode === 'max' ? maxOf(a, rep.e0, rep.b) : minOf(a, rep.e0, rep.b); if (isN(v1)) return v1; return mode === 'max' ? maxOf(a, rep.a, rep.c0) : minOf(a, rep.a, rep.c0); };
      ctx.otherVal = function (a, mode) { var v1 = mode === 'max' ? maxOf(a, rep.a, rep.c1) : minOf(a, rep.a, rep.c1); return v1; };
      ctx.rise = function (arr) {   // how far a landmark rose during the rep vs where it started (cm)
        // hips hidden behind the arms jump around; when they do, this check is left unscored rather than guessed
        if (arr === HP && prof.stillHips && R.cm(medOf(hipJit, rep.c0, rep.e1)) > 1.5) return NaN;
        var ys = series(n, function (i) { var p = frontish ? G.mid(G.P(arr[0], i), G.P(arr[1], i)) : R.near(arr, i); return p ? p[1] : NaN; });
        var base = medOf(ys, Math.max(rep.a, rep.c0 - 5), rep.c0), top = pct(Array.prototype.slice.call(ys, rep.c0, rep.e1 + 1), 0.1);
        return Math.max(0, R.cm(base - top));
      };
      // rocking beyond the deliberate lean: the torso's range in the rep minus the change from top to bottom
      ctx.swing = function () {
        var rg = rangeOf(R.lean, rep.c0, rep.e1), top = medOf(R.lean, Math.max(rep.a, rep.c0 - 4), rep.c0), bot = medOf(R.lean, rep.c1, Math.max(rep.c1, rep.e0));
        return isN(rg) && isN(top) && isN(bot) ? Math.max(0, rg - Math.abs(bot - top)) : NaN;
      };
      ctx.shoulderDrop = function () {
        var ys = series(n, function (i) { return R.shY(i); });
        var top = medOf(ys, Math.max(rep.a, rep.c0 - 6), rep.c0), bot = medOf(ys, rep.c1, Math.max(rep.c1, rep.e0));
        return R.cm(bot - top);
      };
      rep.checks = [];
      if (checks) {
        checks.forEach(function (c) {
          var v = NaN; try { v = c.m(ctx); } catch (err) { v = NaN; }
          var it = { id: c.id, label: c.label, unit: c.unit, v: v, at: atIndex(rep, c.at), info: !!c.info, signed: !!c.signed, fix: c.fix, pts: c.pts || 0, must: !!c.must, nice: !!c.nice };
          grade(it, c);
          rep.checks.push(it);
        });
      } else feChecks(rep, fe, rule, ctx);
      rep.lost = rep.checks.reduce(function (a, c) { return a + (c.lost || 0); }, 0);
      var measurable = rep.checks.filter(function (c) { return !c.info && c.pts; }), seen = measurable.filter(function (c) { return c.status !== 'na'; });
      rep.score = Math.max(0, Math.round(100 - rep.lost));
      rep.partialScore = measurable.length && seen.reduce(function (a, c) { return a + c.pts; }, 0) < 0.6 * measurable.reduce(function (a, c) { return a + c.pts; }, 0);
      var worst = rep.checks.filter(function (c) { return c.lost > 0; }).sort(function (x, z) { return z.lost - x.lost; })[0];
      rep.fix = worst ? { text: worst.fix, status: worst.status, id: worst.id } : null;
      rep.verdict = prof.generic ? fr2v(rep.fe) : rep.checks.some(function (c) { return c.must && c.status === 'fault'; }) ? 'partial'
        : rep.checks.some(function (c) { return c.nice && c.status === 'fault'; }) ? 'stretch partial' : 'full';
    });

    // ---- set summary ----
    var scored = reps.filter(function (r) { return r.checks.length; });
    var setScore = scored.length ? Math.round(scored.reduce(function (a, r) { return a + r.score; }, 0) / scored.length) : null;
    var byId = {};
    reps.forEach(function (r) { r.checks.forEach(function (c) { var o = byId[c.id] || (byId[c.id] = { id: c.id, label: c.label, fix: c.fix, lost: 0, reps: [], good: 0, total: 0, info: c.info }); if (c.status === 'na') return; o.total++; if (c.lost > 0) { o.lost += c.lost; o.reps.push(r.i); } else if (!c.info) o.good++; }); });
    var fixes = Object.keys(byId).map(function (k2) { return byId[k2]; }).filter(function (o) { return o.lost > 0; }).sort(function (a2, b2) { return b2.lost - a2.lost; }).slice(0, 3);
    var strengths = Object.keys(byId).map(function (k2) { return byId[k2]; }).filter(function (o) { return !o.info && o.total && o.good === o.total; }).map(function (o) { return o.label; });
    var peaks = reps.map(function (r) { return r.peak; }).filter(isN);
    var vLoss = peaks.length > 1 ? 1 - peaks[peaks.length - 1] / Math.max.apply(null, peaks) : null;

    var tut = reps.reduce(function (a, r) { return a + Math.max(0, r.e1 - r.c0) / HZ; }, 0);
    var peakAll = peaks.length ? Math.max.apply(null, peaks) : null;
    var romUnit = prof.generic ? (rule.rel ? '' : rule.unit) : prof.pos.unit;
    var notes = coachNotes(reps, prof, rule, vLoss);

    var warn = (fe.warn || []).filter(function (w) { return !/angled rather than side-on|reads best from the front/.test(w) || (prof.generic && w); });
    if (V.view === 'oblique') warn.push('The camera is at an angle, so angles and cm are approximate. Side-on (or straight behind for pulldowns) reads best.');
    if (!cal.ok) warn.push(cal.text);
    if (frontish && fam && fam !== 'vpull') warn.push('This one reads best filmed from the side.');

    return {
      id: id, family: fam || 'generic', view: V.view, side: s ? 'right' : 'left', facing: V.facing, coverage: T.coverage,
      t0: T.t0, hz: HZ, n: n, duration: n / HZ, w: raw.w, h: raw.h, cal: cal, profile: prof, R: R, T: T, G: G, fe: fe,
      pos: R.pos, posLabel: prof.pos.label, posUnit: prof.pos.unit, speed: R.speed, vUp: R.vUp, vFwd: R.vFwd,
      reps: reps, score: setScore, fixes: fixes, strengths: strengths, vLoss: vLoss, warn: warn, notes: notes, tut: tut, peakAll: peakAll, romUnit: romUnit,
      live: prof.live(V.view === 'side' || V.view === 'oblique' ? 'side' : 'front'),
      drawSpec: prof.draw(V.view === 'side' || V.view === 'oblique' ? 'side' : 'front'),
      phaseAt: function (i) { return phaseAt(reps, i); }, repAt: function (i) { return repAt(reps, i); }
    };
  }

  /* ---------- coach notes: a few plain sentences about the set, each with its numbers ---------- */
  var BAD = { chest: 'Bar stopped short of the chest', stretch: 'Short stretch at the top', lean: 'Leaning back too far', swing: 'Body swinging',
    hips: 'Hips lifting off the seat', ecc: 'Fast return', level: 'Bar tilted at the bottom', elbows: 'Elbows uneven', shoulders: 'Shoulders uneven',
    depress: 'Shoulders not pulled down', forearm: 'Forearms angled at the bottom', reach: 'Short reach at the front', pull: 'Short pull',
    still: 'Torso moving', squeeze: 'No squeeze at the back', depth: 'Not deep enough', lock: 'Short lockout', pad: 'Back leaving the pad',
    bottom: 'Short range at the bottom', arch: 'Arching off the pad', top: 'Short curl at the top', pinned: 'Elbows drifting', heels: 'Heels lifting',
    stand: 'Not standing all the way up', knees: 'Knees bending too much', press: 'Short press' };
  function fmtN(v, unit) {
    if (!isN(v)) return '–';
    var a = unit === 's' || unit === '×' || (unit === 'cm' && Math.abs(v) < 10) ? Math.round(v * 10) / 10 : unit === 'm/s' ? Math.round(v * 100) / 100 : Math.round(v);
    return a + (unit === '°' ? '°' : unit === '×' ? '×' : unit ? ' ' + unit : '');
  }
  function rangeTxt(vals, unit) {
    vals = vals.filter(isN); if (!vals.length) return '–';
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
    var a = fmtN(lo, unit), b = fmtN(hi, unit);
    if (a === b || fmtN(lo, '') === fmtN(hi, '')) return b;
    return fmtN(lo, '').replace(/ $/, '') + '–' + b;
  }
  function repList(list) {
    if (!list.length) return '';
    var runs = [], st = list[0], pv = list[0];
    for (var i = 1; i <= list.length; i++) { var x = list[i]; if (x === pv + 1) { pv = x; continue; } runs.push(st === pv ? String(st) : pv === st + 1 ? st + ', ' + pv : st + '–' + pv); st = pv = x; }
    if (list.length === 2 && runs.length === 1) runs = [String(list[0]), String(list[1])];
    if (runs.length === 1 && /, /.test(runs[0])) runs = runs[0].split(', ');
    return (list.length === 1 ? 'rep ' : 'reps ') + (runs.length > 1 ? runs.slice(0, -1).join(', ') + ' and ' + runs[runs.length - 1] : runs[0]);
  }
  function targetTxt(c, unit) {
    var lo = c.good[0], hi = c.good[1];
    if (!isFinite(lo)) return 'under ' + fmtN(hi, unit);
    if (!isFinite(hi)) return 'at least ' + fmtN(lo, unit);
    return fmtN(lo, '').trim().replace('-', '−') + (lo < 0 ? ' to ' : '–') + fmtN(hi, unit).replace('-', '−');
  }
  function overlap(a, b) {   // the two groups' values look the same once rounded: comparing them would read as nonsense
    var va = a.map(function (x) { return x.c.v; }).filter(isN), vb = b.map(function (x) { return x.c.v; }).filter(isN);
    if (!va.length || !vb.length) return true;
    var r = function (v) { return Math.round(v * 10) / 10; };
    return r(Math.min.apply(null, va)) <= r(Math.max.apply(null, vb)) && r(Math.min.apply(null, vb)) <= r(Math.max.apply(null, va));
  }
  function coachNotes(reps, prof, rule, vLoss) {
    var notes = [], byId = {}, order = [];
    reps.forEach(function (r) { r.checks.forEach(function (c) { if (c.info || c.status === 'na') return; if (!byId[c.id]) { byId[c.id] = []; order.push(c.id); } byId[c.id].push({ r: r.i, c: c }); }); });
    var intoConc = rule.ecc === 'from', ph = prof.phases, concW = intoConc ? ph.into : ph.out, eccW = intoConc ? ph.out : ph.into;
    var checkDef = function (id) { var c = null; (prof.checks ? prof.checks('side').concat(prof.checks('front')) : []).forEach(function (d) { if (d.id === id && !c) c = d; }); return c; };
    // what went well
    var ecc = byId.ecc || [], eccGood = ecc.filter(function (x) { return x.c.status === 'good'; });
    if (ecc.length && eccGood.length >= Math.ceil(ecc.length * 0.75) && med(eccGood.map(function (x) { return x.c.v; })) >= 1.5) {   // only worth praising when it is clearly slow
      notes.push({ kind: 'good', title: 'Slow, controlled ' + eccW, text: 'Most reps took ' + rangeTxt(eccGood.map(function (x) { return x.c.v; }), 's') + ' on the ' + eccW + ' versus ' +
        rangeTxt(reps.map(function (r) { return r.tConc; }), 's') + ' on the ' + concW + '. That slow ' + eccW + ' keeps the muscle under tension.' });
    } else {
      var allGood = order.filter(function (id) { return byId[id].length === reps.length && byId[id].every(function (x) { return x.c.status === 'good'; }) && byId[id][0].c.pts >= 10; });
      if (allGood.length) { var g = byId[allGood[0]]; notes.push({ kind: 'good', title: g[0].c.label + ', every rep', text: allGood[0] === 'chest' && g.some(function (x) { return x.c.v < 0; }) ? 'Level with it or lower at the bottom of each rep, counting within 1 cm as level.' : rangeTxt(g.map(function (x) { return x.c.v; }), g[0].c.unit) + ' across the set' + (checkDef(allGood[0]) ? ' (target ' + targetTxt(checkDef(allGood[0]), g[0].c.unit) + ').' : '.') }); }
    }
    // what to fix: the costliest checks, with the reps they hit and the reps that got it right
    order.map(function (id) { return { id: id, list: byId[id], lost: byId[id].reduce(function (a, x) { return a + (x.c.lost || 0); }, 0) }; })
      .filter(function (o) { return o.lost >= 5 || o.list.some(function (x) { return x.c.status === 'fault'; }); }).sort(function (a, b) { return b.lost - a.lost; }).slice(0, 2)
      .forEach(function (o) {
        var bad = o.list.filter(function (x) { return x.c.lost > 0; }), ok = o.list.filter(function (x) { return !(x.c.lost > 0); }), c0 = o.list[0].c, def = checkDef(o.id), unit = c0.unit;
        var every = bad.length === reps.length;
        var title = (BAD[o.id] || c0.label) + (every ? ' on every rep' : ' on ' + repList(bad.map(function (x) { return x.r; })));
        var badVals = bad.map(function (x) { return x.c.v; }), badTxt = rangeTxt(badVals, unit);
        if (def && [def.good[0], def.good[1]].some(function (e) { return isFinite(e) && badTxt.indexOf(fmtN(e, '').trim()) >= 0; }))   // 1.15 s would read as the 1.2 s target
          badTxt = badVals.filter(isN).map(function (v) { return Math.round(v * 100) / 100; }).sort(function (a, b) { return a - b; }).filter(function (v, i, a) { return i === 0 || i === a.length - 1; }).filter(function (v, i, a) { return i === 0 || v !== a[0]; }).join('–') + (unit === '°' ? '°' : unit ? ' ' + unit : '');
        var text = c0.label + ': ' + badTxt + (every ? ' on every rep' : ' on ' + repList(bad.map(function (x) { return x.r; })) +
          (ok.length && !overlap(bad, ok) ? ', versus ' + rangeTxt(ok.map(function (x) { return x.c.v; }), unit) + ' on ' + repList(ok.map(function (x) { return x.r; })) : '')) +
          (def ? ' (target ' + targetTxt(def, unit) + ')' : '') + '. ' + (c0.fix || '') + (/[.!]$/.test(c0.fix || '') ? '' : '.');
        notes.push({ kind: bad.some(function (x) { return x.c.status === 'fault'; }) ? 'fix' : 'warn', title: title, text: text.replace(/\.\.$/, '.') });
      });
    // how hard the set was, from the speed
    var pk = reps.map(function (r) { return r.peak; }).filter(isN);
    if (pk.length >= 3 && isN(vLoss)) {
      if (vLoss >= 0.2) notes.push({ kind: 'info', title: 'Speed fell ' + Math.round(vLoss * 100) + '% by the end', text: 'Peak ' + concW + ' speed went from ' + fmtN(Math.max.apply(null, pk), 'm/s') + ' at best to ' + fmtN(pk[pk.length - 1], 'm/s') + ' on the last rep, a sign the set finished close to failure.' });
      else if (vLoss < 0.1 && pk.length >= 5) notes.push({ kind: 'info', title: 'Speed held steady', text: 'Your last rep was within 10% of your fastest (' + fmtN(pk[pk.length - 1], 'm/s') + ' vs ' + fmtN(Math.max.apply(null, pk), 'm/s') + '), so you likely had several reps left. Fine for a warm-up; for a working set, add reps or weight.' });
    }
    if (!notes.some(function (n) { return n.kind === 'fix' || n.kind === 'warn'; }) && reps.length) notes.push({ kind: 'good', title: 'Every rep hit every check', text: 'Nothing to fix in this set. Keep the same setup and tempo, and add weight when the top of your rep range feels easy.' });
    return notes.slice(0, 4);
  }

  function fr2v(f) { return f.partial ? 'partial' : f.sp ? 'stretch partial' : 'full'; }

  function grade(it, c) {
    var v = it.v;
    if (!isN(v)) { it.status = 'na'; it.lost = 0; return; }
    if (c.info) { it.status = 'info'; it.lost = 0; return; }
    // a value inside the camera's own error is not a fault
    var tol = c.unit === 's' ? 0.15 : c.unit === 'cm' ? 1 : c.unit === '°' ? 3 : 0;
    var inR = function (r) { return v >= r[0] - tol && v <= r[1] + tol; };
    if (inR(c.good)) { it.status = 'good'; it.lost = 0; return; }
    if (inR(c.ok)) {
      var edge = v < c.good[0] ? c.good[0] : c.good[1], far = v < c.good[0] ? c.ok[0] : c.ok[1];
      var frac = isFinite(far) && far !== edge ? clamp((v - edge) / (far - edge), 0, 1) : 0.5;
      it.status = 'minor'; it.lost = Math.round(c.pts * (0.25 + 0.5 * frac)); return;
    }
    it.status = 'fault'; it.lost = c.pts;
  }

  /* FormEngine's checks for the exercises without their own profile; each shows the value its test read. */
  function feChecks(rep, fe, rule, ctx) {
    var f = rep.fe, out = rep.checks;
    (rule.checks || []).forEach(function (c) {
      var keys = [];
      var proxy = new Proxy(f, { get: function (o, k) { if (k === 'aux') return new Proxy(o.aux || {}, { get: function (o2, k2) { keys.push('aux.' + String(k2)); return o2[k2]; } }); keys.push(String(k)); return o[k]; } });
      var pass = true; try { pass = !!c.test(proxy); } catch (e) { pass = true; }
      var key = keys[0] || 'ext', v = key.indexOf('aux.') === 0 ? (f.aux || {})[key.slice(4)] : f[key];
      var unit = /^(ecc|holdExt|holdOther)$/.test(key) ? 's' : key.indexOf('aux.') === 0 ? (key === 'aux.hipX' ? '' : '°') : (rule.rel ? '' : rule.unit);
      var pts = c.kind === 'must' ? 25 : c.kind === 'nice' ? 12 : c.kind === 'flag' ? 10 : 5;
      var at = key === 'other' ? (rule.ecc === 'from' ? Math.min(ctx.rep.b, ctx.rep.e1 + 3) : ctx.rep.c0) : key === 'ext' ? ctx.rep.c1 : Math.min(ctx.rep.b, ctx.rep.e1 + 3);
      var it = { id: c.code, label: c.label, unit: unit, v: isN(v) ? (unit === 's' ? v : v) : NaN, at: at, info: false, fix: c.label, pts: pts };
      if (!isN(it.v) && c.kind !== 'must' && c.kind !== 'nice') { it.status = 'na'; it.lost = 0; }
      else if (pass) { it.status = 'good'; it.lost = 0; }
      else if (c.kind === 'nice' && (!c.floor || safe(c.floor, f))) { it.status = 'minor'; it.lost = Math.round(pts * 0.5); }
      else if (c.kind === 'cue') { it.status = 'minor'; it.lost = pts; }
      else { it.status = 'fault'; it.lost = pts; }
      out.push(it);
    });
    if (!(rule.checks || []).some(function (c) { return c.code === 'tempo'; })) {
      var it2 = { id: 'ecc', label: 'Controlled lowering', unit: 's', v: rep.tEcc, at: rule.ecc === 'from' ? rep.e1 : rep.c1, fix: 'Lower for 2–3 seconds', pts: 10 };
      grade(it2, { good: [1.2, INF], ok: [0.8, INF], pts: 10 }); out.push(it2);
    }
    out.push({ id: 'hold', label: 'Hold at the end range', unit: 's', v: rep.tHold, at: rep.e0, info: true, status: 'info', lost: 0 });
  }
  function safe(fn, r) { try { return !!fn(r); } catch (e) { return true; } }

  function repAt(reps, i) {
    if (!reps.length) return null;
    for (var k = 0; k < reps.length; k++) if (i <= reps[k].b) return reps[k];
    return reps[reps.length - 1];
  }
  function phaseAt(reps, i) {
    var r = repAt(reps, i); if (!r) return 'other';
    if (i < r.c0) return 'other'; if (i < r.c1) return 'into'; if (i < r.e0) return 'ext'; if (i < r.e1) return 'out'; return 'other';
  }

  var API = { analyze: analyze, PROFILES: PROFILES, FAM: FAM, HZ: HZ, _prepare: prepare };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.ReviewEngine = API;
})(typeof window !== 'undefined' ? window : this);
