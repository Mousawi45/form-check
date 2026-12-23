/* Set Review renderer: draws the replay (video + skeleton, numbered markers, bar path) and the coach panel
   (scores, phase tabs, the set's chart recorder, live numbers, checks, the cue) onto a canvas.
   The same drawing serves the screen (panel under the video) and the saved video (panel beside it). */
(function (root) {
  'use strict';
  var C = { lime: '#3DD488', amber: '#F4BC12', magenta: '#FF5A60', violet: '#C9C9CF', cyan: '#7FA8FF', white: '#FFFFFF',
    ink2: 'rgba(255,255,255,0.64)', ink3: 'rgba(255,255,255,0.36)', line: 'rgba(255,255,255,0.14)', tab: 'rgba(255,255,255,0.12)', grey: 'rgba(255,255,255,0.28)' };
  var FONT = '"Barlow","Helvetica Neue",Arial,sans-serif', FONTC = '"Barlow Condensed","Arial Narrow",Arial,sans-serif';
  var STATUS = { good: C.lime, minor: C.amber, fault: C.magenta, info: C.violet, na: C.grey, wait: C.grey };
  var HZ = 30;
  function isN(v) { return typeof v === 'number' && isFinite(v); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function cap(s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); }
  function font(ctx, w, px, cond) { ctx.font = Math.min(700, w) + ' ' + px + 'px ' + (cond ? FONTC : FONT); }
  function rr(ctx, x, y, w, h, r) { ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h); }
  function fit(ctx, text, maxW, w, px, cond, minPx) { var p = px; font(ctx, w, p, cond); while (ctx.measureText(text).width > maxW && p > (minPx || 10)) { p -= 1; font(ctx, w, p, cond); } return p; }

  /* ---------- what is known at a moment of the replay ---------- */
  function frameState(A, t) {
    var i = clamp(Math.round((t - A.t0) * HZ), 0, A.n - 1);
    var rep = A.repAt(i), ph = A.phaseAt(i), reps = A.reps;
    var st = { i: i, t: t, rep: rep, phase: ph, repNo: rep ? rep.i : 0 };
    st.checks = rep ? rep.checks.map(function (c) { var known = i >= c.at; return { c: c, known: known, status: known ? c.status : 'wait' }; }) : [];
    st.lost = st.checks.reduce(function (a, k) { return a + (k.known ? k.c.lost || 0 : 0); }, 0);
    st.score = rep ? Math.max(0, Math.round(100 - st.lost)) : null;
    // the cue: the costliest fault seen so far in this rep, else the coaching cue for this phase
    var worst = null; st.checks.forEach(function (k) { if (k.known && k.c.lost > 0 && (!worst || k.c.lost > worst.c.lost)) worst = k; });
    st.cue = worst ? { text: worst.c.fix, col: worst.status === 'fault' ? C.magenta : C.amber } : { text: A.profile.cues[ph] || '', col: C.lime };
    st.repStarted = function (r) { return i >= r.a; };
    st.repDone = function (r) { return i >= Math.min(A.n - 1, r.e1 + 3); };
    return st;
  }

  /* ---------- video + overlay ---------- */
  var blurC = null;
  function blurredBackdrop(ctx, video, x, y, w, h, dark) {
    if (!video || !video.videoWidth) { ctx.fillStyle = '#111'; ctx.fillRect(x, y, w, h); return; }
    if (!blurC) blurC = document.createElement('canvas');
    var bw = 24, bh = Math.max(8, Math.round(24 * h / w));
    blurC.width = bw; blurC.height = bh;
    var b = blurC.getContext('2d'), vw = video.videoWidth, vh = video.videoHeight, s = Math.max(bw / vw, bh / vh);
    b.drawImage(video, (bw - vw * s) / 2, (bh - vh * s) / 2, vw * s, vh * s);
    ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(blurC, x, y, w, h);
    ctx.fillStyle = dark; ctx.fillRect(x, y, w, h); ctx.restore();
  }
  /* where the video sits inside a box: cover when the crop is small, else contain over a blurred fill */
  function placeVideo(vw, vh, box, mode) {
    var sc = Math.min(box.w / vw, box.h / vh), sv = Math.max(box.w / vw, box.h / vh);
    var crop = 1 - Math.min(box.w / (vw * sv), box.h / (vh * sv));
    var s = mode === 'cover' || (mode === 'auto' && crop < 0.16) ? sv : sc;
    return { s: s, x: box.x + (box.w - vw * s) / 2, y: box.y + (box.h - vh * s) / 2, w: vw * s, h: vh * s };
  }
  function landmarkPts(A, i) {
    var T = A.T, s = A.side === 'right' ? 1 : 0, P = function (l) { var x = T.X[l][i], y = T.Y[l][i]; return isN(x) && isN(y) ? [x, y] : null; };
    var G = A.G, near = function (a, b) { return P(s ? b : a) || P(s ? a : b); };
    var mid = function (a, b) { return a && b ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : a || b; };
    var hand = function (sd) { return G.hand(sd, i); };
    var o = {
      shN: near(11, 12), elN: near(13, 14), wrN: near(15, 16), hipN: near(23, 24), kneeN: near(25, 26), ankN: near(27, 28),
      footN: (function () { var h = near(29, 30), f = near(31, 32); return mid(h, f); })(),
      handN: hand(s) || hand(1 - s), sh0: P(11), sh1: P(12), el0: P(13), el1: P(14), hand0: hand(0), hand1: hand(1), hip0: P(23), hip1: P(24)
    };
    if (A.view === 'front' || A.view === 'rear') {   // pair joints by screen side so limbs never cross
      var q = A.R.scr(i); o.sh0 = q.sh[0]; o.sh1 = q.sh[1]; o.el0 = q.el[0]; o.el1 = q.el[1]; o.hand0 = q.hd[0]; o.hand1 = q.hd[1]; o.hip0 = q.hp[0]; o.hip1 = q.hp[1];
    }
    o.neck = o.sh0 && o.sh1 ? [(o.sh0[0] + o.sh1[0]) / 2, (o.sh0[1] + o.sh1[1]) / 2 - 0.35 * Math.abs(o.sh0[0] - o.sh1[0])] : null;
    o.midHip = mid(o.hip0, o.hip1);
    return o;
  }

  function drawVideo(ctx, A, video, box, t, opt) {
    opt = opt || {};
    var vw = A.w, vh = A.h, st = frameState(A, t), i = st.i, k = opt.k || 1;
    ctx.save();
    ctx.beginPath(); ctx.rect(box.x, box.y, box.w, box.h); ctx.clip();
    var pl = placeVideo(vw, vh, box, opt.fit || 'contain');
    if (pl.w < box.w - 1 || pl.h < box.h - 1) blurredBackdrop(ctx, video, box.x, box.y, box.w, box.h, 'rgba(10,10,20,0.55)');
    if (video && video.readyState >= 2) ctx.drawImage(video, pl.x, pl.y, pl.w, pl.h);
    var X = function (p) { return [pl.x + p[0] * pl.s, pl.y + p[1] * pl.s]; };
    var L = landmarkPts(A, i), spec = A.drawSpec, lw = Math.max(2.5, 4.2 * k * pl.s / (box.h / vh > 0 ? 1 : 1)) ;
    lw = clamp(pl.w / 160, 2.5, 7) * (opt.thin || 1);
    var stOf = {}; st.checks.forEach(function (c) { stOf[c.c.id] = c.status; });
    var colFor = function (ck) { var s2 = ck && stOf[ck]; return s2 === 'fault' ? C.magenta : s2 === 'minor' ? C.amber : C.lime; };
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';

    // shoulder line
    if (spec.shoulderLine) {
      var sy = A.R.shY(i), shp = A.view === 'side' || A.view === 'oblique' ? L.shN : (L.sh0 && L.sh1 ? [(L.sh0[0] + L.sh1[0]) / 2, sy] : L.shN);
      if (isN(sy) && shp) {
        var p = X([shp[0], sy]), half = pl.w * 0.42;
        ctx.save(); ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.setLineDash([0.1, lw * 2.6]); ctx.lineWidth = lw * 0.9;
        ctx.beginPath(); ctx.moveTo(Math.max(box.x + 8, p[0] - half), p[1]); ctx.lineTo(Math.min(box.x + box.w - 8, p[0] + half), p[1]); ctx.stroke(); ctx.restore();
        var lx = A.facing > 0 && (A.view === 'side' || A.view === 'oblique') ? p[0] + half * 0.55 : p[0] - half * 0.95;
        if (A.view !== 'side' && A.view !== 'oblique') lx = p[0] + half * 0.55;
        label(ctx, 'shoulder line', clamp(lx, box.x + 6, box.x + box.w - 120 * k), p[1] + 6 * k, Math.min(15 * k, pl.w * 0.036));
      }
    }
    // bar path strobe for the current rep
    if (spec.bar && st.rep) {
      var r0 = Math.max(st.rep.a, st.rep.c0 - 2);
      for (var q = r0; q <= i; q += 3) {
        var lp = A.R.load(q); if (!lp) continue; var pp = X(lp), age = (i - q) / Math.max(1, i - r0 + 1);
        ctx.fillStyle = 'rgba(255,255,255,' + (0.35 + 0.5 * (1 - age)).toFixed(2) + ')'; ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(pp[0], pp[1], lw * 0.75, 0, 7); ctx.fill(); ctx.stroke();
      }
    }
    // skeleton
    spec.lines.forEach(function (ln) {
      var pts = ln.l.map(function (n) { return L[n] ? X(L[n]) : null; });
      if (pts.some(function (p2) { return !p2; })) return;
      ctx.strokeStyle = ln.spine ? 'rgba(255,255,255,0.0)' : colFor(ln.ck); ctx.lineWidth = lw;
      if (ln.spine) { ctx.save(); ctx.strokeStyle = C.lime; ctx.lineWidth = lw * 0.8; }
      if (ln.wide && pts.length === 2) {   // the bar: extend a little past the hands
        var dx = pts[1][0] - pts[0][0], dy = pts[1][1] - pts[0][1], e2 = 0.12;
        pts = [[pts[0][0] - dx * e2, pts[0][1] - dy * e2], [pts[1][0] + dx * e2, pts[1][1] + dy * e2]];
      }
      ctx.beginPath(); pts.forEach(function (p2, j) { if (j) ctx.lineTo(p2[0], p2[1]); else ctx.moveTo(p2[0], p2[1]); }); ctx.stroke();
      if (ln.spine) ctx.restore();
    });
    var joints = {}; spec.lines.forEach(function (ln) { ln.l.forEach(function (n) { if (L[n] && !/hand|neck|midHip/.test(n)) joints[n] = L[n]; }); });
    Object.keys(joints).forEach(function (n) { var p2 = X(joints[n]); ctx.fillStyle = '#fff'; ctx.strokeStyle = 'rgba(0,0,0,0.75)'; ctx.lineWidth = lw * 0.45; ctx.beginPath(); ctx.arc(p2[0], p2[1], lw * 1.25, 0, 7); ctx.fill(); ctx.stroke(); });
    // load point ring
    if (spec.bar) { var lp2 = A.R.load(i); if (lp2) { var b2 = X(lp2); ctx.strokeStyle = C.cyan; ctx.lineWidth = lw * 0.9; ctx.beginPath(); ctx.arc(b2[0], b2[1], lw * 3.2, 0, 7); ctx.stroke(); } }
    if (opt.style === 'hud') { hudMarks(ctx, A, L, X, st, i, lw, box, k); ctx.restore(); return st; }
    // numbered markers
    var body = L.hipN && L.shN ? X([(L.hipN[0] + L.shN[0]) / 2, (L.hipN[1] + L.shN[1]) / 2]) : [pl.x + pl.w / 2, pl.y + pl.h / 2];
    var num = 0;
    A.live.forEach(function (m) {
      if (!m.at) return; num++;
      var a = m.at(A.R, i); if (!a) return; var p2 = X(a);
      var dx = p2[0] - body[0], dy = p2[1] - body[1], d = Math.hypot(dx, dy) || 1, off = lw * 11;
      var mx = clamp(p2[0] + dx / d * off, box.x + 22 * k, box.x + box.w - 22 * k), my = clamp(p2[1] + dy / d * off * 0.7, box.y + 22 * k, box.y + box.h - 22 * k);
      var v = m.f(A.R, i), col = markerCol(m, v);
      ctx.strokeStyle = col; ctx.lineWidth = lw * 0.6; ctx.beginPath(); ctx.moveTo(p2[0], p2[1]); ctx.lineTo(mx, my); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.strokeStyle = 'rgba(0,0,0,0.7)'; ctx.lineWidth = lw * 0.4; ctx.beginPath(); ctx.arc(p2[0], p2[1], lw * 1.1, 0, 7); ctx.fill(); ctx.stroke();
      badge(ctx, mx, my, Math.max(13, lw * 4.2), num, col);
    });
    ctx.restore();
    return st;
  }
  /* ---------- full-screen style: angle wedge, angle pill and a speed tag that follows the hands ---------- */
  function ringMetric(A) {
    var pick = null;
    A.live.forEach(function (m) { if (!pick && m.unit === '°' && /^(Elbow|Elbows|Knee|Hip)$/.test(m.label)) pick = m; });
    if (!pick) A.live.forEach(function (m) { if (!pick && m.unit === '°') pick = m; });
    return pick || A.live[0];
  }
  function wedgePts(A, L, m) {
    var lab = m && m.label;
    if (lab === 'Elbow') return [L.shN, L.elN, L.handN];
    if (lab === 'Elbows') return [L.sh0, L.el0, L.hand0];
    if (lab === 'Knee') return [L.hipN, L.kneeN, L.ankN];
    if (lab === 'Hip') return [L.shN, L.hipN, L.kneeN];
    return null;
  }
  function pill(ctx, x, y, text, px, bg, fg, icon) {
    font(ctx, 800, px, false);
    var tw = ctx.measureText(text).width, h = px * 1.9, ic = icon ? h * 0.82 : 0, w = tw + px * 1.4 + (icon ? ic + px * 0.3 : 0);
    rr(ctx, x, y - h / 2, w, h, h / 2); ctx.fillStyle = bg; ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.14)'; ctx.lineWidth = Math.max(1, px * 0.06); ctx.stroke();
    var tx = x + px * 0.7;
    if (icon) {
      var cx = tx + ic / 2; ctx.fillStyle = icon.col; ctx.beginPath(); ctx.arc(cx, y, ic / 2, 0, 7); ctx.fill();
      ctx.strokeStyle = '#10131C'; ctx.lineWidth = Math.max(2, ic * 0.12); ctx.lineCap = 'round'; ctx.beginPath();
      var d = icon.up ? -1 : 1; ctx.moveTo(cx, y - d * ic * 0.28); ctx.lineTo(cx, y + d * ic * 0.28); ctx.moveTo(cx - ic * 0.2, y - d * ic * 0.08); ctx.lineTo(cx, y - d * ic * 0.3); ctx.lineTo(cx + ic * 0.2, y - d * ic * 0.08); ctx.stroke();
      tx += ic + px * 0.3;
    }
    ctx.fillStyle = fg; ctx.textBaseline = 'middle'; ctx.fillText(text, tx, y + px * 0.04); ctx.textBaseline = 'alphabetic';
    return w;
  }
  function hudMarks(ctx, A, L, X, st, i, lw, box, k) {
    var m = ringMetric(A), w = wedgePts(A, L, m), px = Math.max(18, 30 * k);
    if (w && w[0] && w[1] && w[2]) {
      var a = X(w[0]), b = X(w[1]), c = X(w[2]), r = Math.min(Math.hypot(a[0] - b[0], a[1] - b[1]), Math.hypot(c[0] - b[0], c[1] - b[1])) * 0.55;
      var a1 = Math.atan2(a[1] - b[1], a[0] - b[0]), a2 = Math.atan2(c[1] - b[1], c[0] - b[0]), d = a2 - a1;
      while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      ctx.fillStyle = 'rgba(61,212,136,0.28)'; ctx.strokeStyle = 'rgba(61,212,136,0.9)'; ctx.lineWidth = lw * 0.6;
      ctx.beginPath(); ctx.moveTo(b[0], b[1]); ctx.arc(b[0], b[1], r, a1, a1 + d, d < 0); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.arc(b[0], b[1], r, a1, a1 + d, d < 0); ctx.stroke();
      var v = m.f(A.R, i);
      if (isN(v)) pill(ctx, clamp(b[0] - r - 140 * k, box.x + 20 * k, box.x + box.w - 160 * k), clamp(b[1] - r - 30 * k, box.y + 200 * k, box.y + box.h - 700 * k), Math.round(v) + '°', px, 'rgba(18,18,22,0.62)', '#fff');
    }
    var lp = A.R.load(i), spd = A.speed[i];
    if (lp && isN(spd)) {
      var p = X(lp), vdir = A.profile.horiz ? A.vFwd[i] : A.vUp[i];
      ctx.strokeStyle = C.cyan; ctx.lineWidth = lw * 0.9; ctx.beginPath(); ctx.arc(p[0], p[1], lw * 2.6, 0, 7); ctx.stroke();
      pill(ctx, clamp(p[0] + lw * 5, box.x + 10, box.x + box.w - 300 * k), p[1], spd.toFixed(2) + ' m/s', px, 'rgba(18,18,22,0.62)', '#fff', { col: C.cyan, up: vdir > 0 });
    }
  }
  function markerCol(m, v) {
    if (m.info) return C.violet;
    if (m.warn && isN(v)) { var a = Math.abs(v); if (a > m.warn[1]) return C.magenta; if (a > m.warn[0]) return C.amber; }
    return C.lime;
  }
  function badge(ctx, x, y, r, n, col) {
    ctx.fillStyle = col; ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = Math.max(1.5, r * 0.12);
    ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#10130A'; font(ctx, 900, Math.round(r * 1.25), true); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(n), x, y + r * 0.06); ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  }
  function label(ctx, text, x, y, px) {
    font(ctx, 700, px, false); ctx.lineWidth = Math.max(2, px * 0.22); ctx.strokeStyle = 'rgba(0,0,0,0.75)'; ctx.fillStyle = '#fff';
    ctx.textBaseline = 'top'; ctx.strokeText(text, x, y); ctx.fillText(text, x, y); ctx.textBaseline = 'alphabetic';
  }

  /* ---------- the coach panel, laid out on a 400-unit-wide column ---------- */
  function fmt(v, unit, signed) {
    if (!isN(v)) return '–';
    var a = unit === 's' ? Math.round(v * 10) / 10 : unit === '×' ? Math.round(v * 10) / 10 : unit === 'm/s' ? v.toFixed(2) : unit === 'cm' && Math.abs(v) < 10 ? Math.round(v * 10) / 10 : Math.round(v);
    var s = String(a); if (unit === 's' && s.indexOf('.') < 0) s += '.0';
    if (signed && v > 0) s = '+' + s;
    return s + (unit === '°' ? '°' : unit === '×' ? 'x' : unit ? ' ' + unit : '');
  }
  function phaseWords(A) {
    var ph = A.profile.phases, intoConc = A.R.rule.ecc === 'from';
    var conc = intoConc ? ph.into : ph.out, ecc = intoConc ? ph.out : ph.into;
    return { conc: conc, ecc: ecc, ext: ph.ext, other: ph.other };
  }
  function sectionHead(ctx, x, y, w, text, right) {
    font(ctx, 800, 17, false); ctx.fillStyle = '#fff'; ctx.fillText(text, x, y);
    if (right) { font(ctx, 500, 14, false); ctx.fillStyle = C.ink2; ctx.textAlign = 'right'; ctx.fillText(right, x + w, y); ctx.textAlign = 'left'; }
    ctx.fillStyle = C.line; ctx.fillRect(x, y + 8, w, 1);
    ctx.fillStyle = C.cyan; ctx.fillRect(x, y + 7, 40, 3);
  }

  function drawPanel(ctx, A, x0, y0, k, t, opt) {
    opt = opt || {};
    var st = frameState(A, t), W = 400, pad = 22, cw = W - pad * 2, hits = [];
    ctx.save(); ctx.translate(x0, y0); ctx.scale(k, k);
    var y = 0;
    // title + score (the page shows its own above the replay)
    if (!opt.bare) {
    y += 50;
    var name = (opt.title || '').toUpperCase(), scoreTxt = st.score == null ? '–' : String(st.score);
    font(ctx, 900, 52, true); var sw = ctx.measureText(scoreTxt).width;
    font(ctx, 700, 15, false); var sw2 = ctx.measureText('/100').width;
    fit(ctx, name, cw - sw - sw2 - 14, 900, 40, true, 22); ctx.fillStyle = '#fff'; ctx.fillText(name, pad, y);
    font(ctx, 900, 52, true); ctx.fillStyle = '#fff'; ctx.fillText(scoreTxt, pad + cw - sw - sw2 - 2, y + 4);
    font(ctx, 700, 15, false); ctx.fillStyle = C.cyan; ctx.fillText('/100', pad + cw - sw2, y + 4);
    y += 28; font(ctx, 500, 16, false); ctx.fillStyle = C.ink2;
    ctx.fillText(A.view + ' view' + (st.rep ? ', rep ' + st.rep.i + ' of ' + A.reps.length : A.reps.length ? '' : ', no reps found'), pad, y);
    }
    // phase tabs
    y += 18; var ph = A.profile.phases, order = ['into', 'ext', 'out', 'other'], tw = (cw - 3 * 6) / 4;
    order.forEach(function (key, j) {
      var on = st.phase === key && st.rep, tx = pad + j * (tw + 6);
      rr(ctx, tx, y, tw, 30, 3); ctx.fillStyle = on ? C.cyan : C.tab; ctx.fill();
      font(ctx, on ? 800 : 600, 15, false); ctx.fillStyle = on ? '#10131C' : 'rgba(255,255,255,0.85)'; ctx.textAlign = 'center';
      ctx.fillText(ph[key], tx + tw / 2, y + 20); ctx.textAlign = 'left';
    });
    // rep cards
    y += 40;
    if (!opt.bare) {
    var nR = A.reps.length, show = A.reps, first = 0;
    if (nR > 6) { first = clamp((st.rep ? st.rep.i - 1 : 0) - 2, 0, nR - 6); show = A.reps.slice(first, first + 6); }
    var cardsN = Math.max(4, show.length), cwid = (cw - (cardsN - 1) * 6) / cardsN;
    for (var c = 0; c < cardsN; c++) {
      var r = show[c], cx = pad + c * (cwid + 6), on2 = r && st.rep === r;
      rr(ctx, cx, y, cwid, 54, 3); ctx.fillStyle = 'rgba(255,255,255,0.07)'; ctx.fill(); ctx.lineWidth = on2 ? 2 : 1; ctx.strokeStyle = on2 ? C.cyan : 'rgba(255,255,255,0.22)'; ctx.stroke();
      if (!r) continue;
      hits.push({ x: cx, y: y, w: cwid, h: 54, rep: r.i });
      font(ctx, 600, 12, false); ctx.fillStyle = C.ink2; ctx.fillText(String(r.i), cx + 6, y + 15);
      var started = st.repStarted(r), sc = r === st.rep ? st.score : st.repDone(r) ? r.score : null;
      font(ctx, 900, 30, true); ctx.fillStyle = started && sc != null ? '#fff' : C.ink3; ctx.textAlign = 'right';
      ctx.fillText(started && sc != null ? String(sc) : '–', cx + cwid - 7, y + 34); ctx.textAlign = 'left';
      // check strip
      var cks = r.checks.filter(function (q) { return q.status !== 'na'; }), bw = (cwid - 12) / Math.max(1, cks.length);
      cks.forEach(function (q, j) {
        var known = st.i >= q.at, col = known ? STATUS[q.status] || C.grey : 'rgba(255,255,255,0.18)';
        ctx.fillStyle = col; ctx.fillRect(cx + 6 + j * bw, y + 43, Math.max(2, bw - 2), 5);
      });
    }
    y += 60; }
    // the same blocks in two orders: on the phone, what changes while the clip plays comes first
    var rep = st.rep;
    var bChart = function () {
    // chart recorder
    y += 22; sectionHead(ctx, pad, y, cw, A.posLabel, Math.max(0, st.t).toFixed(1) + ' of ' + Math.round(A.t0 + A.duration) + ' s');
    y += 20; chart(ctx, A, st, pad, y, cw, 150);
    y += 168;
    };
    var bSpeed = function () {
    // speed now
    var spd = A.speed[st.i], vdir = A.profile.horiz ? A.vFwd[st.i] : A.vUp[st.i], moving = isN(spd) && spd > 0.05;
    font(ctx, 900, 84, true); ctx.fillStyle = '#fff'; var sTxt = isN(spd) ? spd.toFixed(2) : '–'; ctx.fillText(sTxt, pad, y + 62);
    var sw3 = ctx.measureText(sTxt).width; font(ctx, 600, 16, false); ctx.fillStyle = '#fff'; ctx.fillText('m/s', pad + sw3 + 8, y + 62);
    var ax2 = pad + sw3 + 50;
    if (moving) { ctx.fillStyle = C.cyan; ctx.beginPath(); if (vdir > 0) { ctx.moveTo(ax2, y + 34); ctx.lineTo(ax2 + 13, y + 12); ctx.lineTo(ax2 + 26, y + 34); } else { ctx.moveTo(ax2, y + 12); ctx.lineTo(ax2 + 13, y + 34); ctx.lineTo(ax2 + 26, y + 12); } ctx.fill(); }
    font(ctx, 500, 15, false); ctx.fillStyle = C.ink2; ctx.fillText(A.speedLabel || 'bar speed now', ax2 + 36, y + 26);
    font(ctx, 700, 16, false); ctx.fillStyle = C.cyan; ctx.fillText(moving ? (vdir > 0 ? A.profile.words[0] : A.profile.words[1]) : 'still', ax2 + 36, y + 49);
    y += 102;
    };
    var bNums = function () {
    // rep numbers
    var pw = phaseWords(A);
    sectionHead(ctx, pad, y, cw, 'Rep ' + (rep ? rep.i : '–') + ' numbers');
    y += 30;
    var concEnd = rep ? rep.concSeg[1] : 0, eccEnd = rep ? rep.eccSeg[1] : 0;
    var known = function (idx) { return rep && st.i >= idx; };
    var cells = [
      [cap(pw.conc) + ' time', rep && known(concEnd) ? fmt(rep.tConc, 's') : '…'],
      ['Hold at the ' + pw.ext, rep && known(rep.e0) ? fmt(rep.tHold, 's') : '…'],
      [cap(pw.ecc) + ' time', rep && known(eccEnd) ? fmt(rep.tEcc, 's') : '…'],
      ['Peak ' + pw.conc + ' speed', rep && known(concEnd) ? fmt(rep.peak, 'm/s') : '…'],
      ['Avg ' + pw.conc + ' speed', rep && known(concEnd) ? fmt(rep.mean, 'm/s') : '…'],
      ['Peak speed vs rep 1', rep && known(concEnd) ? (rep.vsFirst == null ? (rep.i === 1 ? 'first rep' : '–') : (rep.vsFirst >= 0 ? '+' : '') + Math.round(rep.vsFirst * 100) + '%') : '…']];
    var colW = cw / 2;
    [[0, 2, 4], [1, 3, 5]].forEach(function (col, ci) {
      col.forEach(function (idx, ri) {
        var cx2 = pad + ci * (colW + 4), cy = y + ri * 52;
        font(ctx, 500, 14, false); ctx.fillStyle = C.ink2; ctx.fillText(cells[idx][0], cx2, cy);
        font(ctx, 800, 28, true); ctx.fillStyle = '#fff'; ctx.fillText(cells[idx][1], cx2, cy + 30);
      });
    });
    y += 164;
    };
    var bLive = function () {
    // live
    sectionHead(ctx, pad, y, cw, 'Live', 'now'); y += 30;
    var num = 0;
    A.live.forEach(function (m) {
      var v = m.f(A.R, st.i), col = markerCol(m, v);
      if (m.at) { num++; badge(ctx, pad + 11, y - 6, 11, num, col); }
      else { ctx.fillStyle = C.violet; ctx.beginPath(); ctx.arc(pad + 11, y - 6, 5, 0, 7); ctx.fill(); }
      font(ctx, 500, 16, false); ctx.fillStyle = '#fff'; ctx.fillText(m.label, pad + 32, y);
      font(ctx, 800, 28, true); ctx.fillStyle = col; ctx.textAlign = 'right'; ctx.fillText(fmt(v, m.unit, m.signed), pad + cw, y + 2); ctx.textAlign = 'left';
      y += 30;
    });
    y += 14;
    };
    var bChecks = function () {
    // checks
    sectionHead(ctx, pad, y, cw, 'Rep ' + (rep ? rep.i : '–') + ' checks', 'scored'); y += 30;
    st.checks.forEach(function (kk) {
      if (kk.c.status === 'na' && kk.known) { kk = { c: kk.c, known: true, status: 'na' }; }
      var col = STATUS[kk.status] || C.grey;
      ctx.fillStyle = kk.known ? col : 'rgba(255,255,255,0.25)'; ctx.fillRect(pad, y - 11, 11, 11);
      font(ctx, 500, 15, false); ctx.fillStyle = kk.known ? '#fff' : 'rgba(255,255,255,0.7)';
      var lab = kk.c.label; fit(ctx, lab, cw - 90, 500, 15, false, 12); ctx.fillText(lab, pad + 20, y);
      font(ctx, 700, 15, false); ctx.textAlign = 'right';
      ctx.fillStyle = !kk.known ? C.ink2 : kk.status === 'na' ? C.ink3 : col;
      ctx.fillText(!kk.known ? 'waiting' : kk.status === 'na' ? 'not seen' : fmt(kk.c.v, kk.c.unit, kk.c.signed), pad + cw, y); ctx.textAlign = 'left';
      y += 24;
    });
    if (!st.checks.length) { font(ctx, 500, 15, false); ctx.fillStyle = C.ink2; ctx.fillText(A.reps.length ? 'Waiting for the first rep' : 'No reps were found in this clip', pad, y); y += 24; }
    };
    if (opt.bare) { y += 20; bSpeed(); y -= 4; bLive(); y -= 4; bChart(); y += 24; bChecks(); y += 14; bNums(); } else { bChart(); bSpeed(); bNums(); bLive(); bChecks(); }
    // cue
    y += 8;
    if (st.cue && st.cue.text) {
      var ct = st.cue.text; fit(ctx, ct, cw - 24, 700, 17, false, 12);
      rr(ctx, pad, y, cw, 38, 2); ctx.fillStyle = st.cue.col; ctx.fill();
      ctx.fillStyle = '#10130A'; ctx.fillText(ct, pad + 12, y + 25);
      y += 38;
    }
    y += 22;
    ctx.restore();
    return { h: y * k, hits: hits.map(function (h) { return { x: x0 + h.x * k, y: y0 + h.y * k, w: h.w * k, h: h.h * k, rep: h.rep }; }), st: st };
  }

  function chart(ctx, A, st, x, y, w, h) {
    var n = A.n, pos = A.pos, spd = A.speed, top = 4, posH = h - 46, spH = 30, spY = y + posH + 14;
    var lo = Infinity, hi = -Infinity; for (var i = 0; i < n; i++) if (isN(pos[i])) { if (pos[i] < lo) lo = pos[i]; if (pos[i] > hi) hi = pos[i]; }
    if (!isFinite(lo)) return;
    var unitDeg = A.posUnit === '°', step = unitDeg ? 30 : 10;
    var gLo = Math.min(0, Math.floor(lo / step) * step), gHi = Math.max(gLo + step, Math.ceil(hi / step) * step);
    if (unitDeg) { gLo = Math.floor(lo / step) * step; }
    var lx = x + 34, lw2 = w - 34;
    var X = function (j) { return lx + lw2 * j / Math.max(1, n - 1); }, Y = function (v) { return y + top + (posH - top) * (gHi - v) / (gHi - gLo); };
    // rep bands
    A.reps.forEach(function (r, j) {
      ctx.fillStyle = j % 2 ? 'rgba(255,255,255,0.035)' : 'rgba(255,255,255,0.075)';
      ctx.fillRect(X(r.a), y, X(r.b) - X(r.a), posH + 2);
      font(ctx, 600, 12, false); ctx.fillStyle = C.ink2; ctx.fillText(String(r.i), X(r.c0) + 3, y + 12);
    });
    // axis labels
    font(ctx, 500, 12, false); ctx.fillStyle = C.ink2; ctx.textAlign = 'right';
    [gHi, gLo < 0 && !unitDeg ? 0 : gLo].forEach(function (v) { ctx.fillText((v > 0 && !unitDeg ? '+' : '') + Math.round(v) + (unitDeg ? '°' : ''), lx - 6, Y(v) + 4); });
    ctx.textAlign = 'left';
    if (!unitDeg && gLo < 0) { ctx.strokeStyle = 'rgba(255,255,255,0.2)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(lx, Y(0)); ctx.lineTo(lx + lw2, Y(0)); ctx.stroke(); }
    // current rep fill
    if (st.rep) {
      var r0 = st.rep.a, r1 = Math.min(st.i, st.rep.b), base = Y(Math.max(gLo, Math.min(0, gHi)));
      if (unitDeg) base = Y(gLo);
      var grd = ctx.createLinearGradient(0, y, 0, y + posH); grd.addColorStop(0, 'rgba(127,168,255,0.45)'); grd.addColorStop(1, 'rgba(127,168,255,0.05)');
      ctx.fillStyle = grd; ctx.beginPath(); ctx.moveTo(X(r0), base);
      for (var q = r0; q <= r1; q++) if (isN(pos[q])) ctx.lineTo(X(q), Y(pos[q]));
      ctx.lineTo(X(r1), base); ctx.closePath(); ctx.fill();
    }
    // line: past cyan, future grey
    var seg = function (from, to, col, wd) { ctx.strokeStyle = col; ctx.lineWidth = wd; ctx.beginPath(); var pen = false; for (var q2 = from; q2 <= to; q2++) { if (!isN(pos[q2])) { pen = false; continue; } if (pen) ctx.lineTo(X(q2), Y(pos[q2])); else { ctx.moveTo(X(q2), Y(pos[q2])); pen = true; } } ctx.stroke(); };
    seg(st.i, n - 1, 'rgba(255,255,255,0.32)', 2); seg(0, st.i, C.cyan, 3);
    // speed strip
    font(ctx, 500, 12, false); ctx.fillStyle = C.ink2; ctx.fillText('m/s', x, spY + spH - 4);
    var sMax = 0; for (var q3 = 0; q3 < n; q3++) if (isN(spd[q3]) && spd[q3] > sMax) sMax = spd[q3];
    sMax = Math.max(0.5, sMax);
    var inConc = new Uint8Array(n); A.reps.forEach(function (r) { for (var q4 = r.concSeg[0]; q4 <= r.concSeg[1] && q4 < n; q4++) inConc[q4] = 1; });
    for (var q5 = 0; q5 < n - 1; q5++) {
      if (!isN(spd[q5])) continue;
      var hgt = spH * Math.min(1, spd[q5] / sMax), past = q5 <= st.i;
      ctx.fillStyle = inConc[q5] ? (past ? C.cyan : 'rgba(127,168,255,0.4)') : (past ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.2)');
      ctx.fillRect(X(q5), spY + spH - hgt, Math.max(1, X(q5 + 1) - X(q5) + 0.6), hgt);
    }
    // cursor
    var cx = X(st.i); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(cx, y); ctx.lineTo(cx, spY + spH); ctx.stroke();
    if (isN(pos[st.i])) { ctx.fillStyle = C.cyan; ctx.strokeStyle = '#10131C'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(cx, Y(pos[st.i]), 6, 0, 7); ctx.fill(); ctx.stroke(); }
  }

  /* ---------- the saved video: video left, panel right, like a coach's breakdown ---------- */
  function composite(ctx, A, video, W, H, t, opt) {
    var panelW = 400 * (W / 1080), vidW = W - panelW;
    blurredBackdrop(ctx, video, 0, 0, W, H, 'rgba(20,20,22,0.55)');
    drawVideo(ctx, A, video, { x: 0, y: 0, w: vidW, h: H }, t, { fit: 'auto', k: W / 1080 });
    ctx.fillStyle = 'rgba(32,32,36,0.84)'; ctx.fillRect(vidW, 0, panelW, H);
    ctx.fillStyle = 'rgba(255,255,255,0.18)'; ctx.fillRect(vidW, 0, 2, H);
    drawPanel(ctx, A, vidW, Math.round(10 * W / 1080), W / 1080, t, opt);
  }
  function wrap(ctx, text, maxW) {
    var words = String(text).split(' '), lines = [], cur = '';
    words.forEach(function (w) { var t = cur ? cur + ' ' + w : w; if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t; });
    if (cur) lines.push(cur); return lines;
  }
  function glass(ctx, x, y, w, h, r, a) { rr(ctx, x, y, w, h, r); ctx.fillStyle = 'rgba(22,22,28,' + (a || 0.66) + ')'; ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,0.13)'; ctx.lineWidth = 2; ctx.stroke(); }
  function mmss(t) { t = Math.max(0, Math.round(t)); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); }

  /* The saved video in full-screen phone format: the lift fills the frame, a glass bar on top, a glass dashboard below. */
  function hud(ctx, A, video, W, H, t, opt) {
    opt = opt || {};
    var k = W / 1080, st;
    blurredBackdrop(ctx, video, 0, 0, W, H, 'rgba(10,10,16,0.5)');
    st = drawVideo(ctx, A, video, { x: 0, y: 0, w: W, h: H }, t, { fit: 'auto', k: k, style: 'hud', thin: 1.25 });
    ctx.save(); ctx.scale(k, k);
    var Hu = H / k, rep = st.rep, nR = A.reps.length;
    // top bar
    glass(ctx, 30, 44, 1020, 126, 40, 0.55);
    var frac = clamp((t - A.t0) / A.duration, 0, 1);
    ctx.lineWidth = 9; ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.beginPath(); ctx.arc(104, 107, 32, 0, 7); ctx.stroke();
    ctx.strokeStyle = C.lime; ctx.lineCap = 'round'; ctx.beginPath(); ctx.arc(104, 107, 32, -Math.PI / 2, -Math.PI / 2 + frac * 2 * Math.PI); ctx.stroke();
    fit(ctx, opt.title || '', 560, 800, 42, false, 26); ctx.fillStyle = '#fff'; ctx.fillText(opt.title || '', 160, 102);
    font(ctx, 500, 28, false); ctx.fillStyle = C.ink2; ctx.fillText((opt.eq ? opt.eq + ' · ' : '') + mmss(t - A.t0) + (rep && st.score != null ? ' · rep score ' + st.score : ''), 160, 142);
    font(ctx, 900, 70, true); var rn = String(rep ? rep.i : 0), tot = '/' + nR; var tw2 = (function () { font(ctx, 700, 34, false); return ctx.measureText(tot).width; })();
    font(ctx, 900, 70, true); var rw = ctx.measureText(rn).width;
    ctx.fillStyle = C.lime; ctx.fillText(rn, 1012 - tw2 - rw, 132); font(ctx, 700, 34, false); ctx.fillStyle = '#fff'; ctx.fillText(tot, 1012 - tw2, 132);
    // cue pill above the dashboard
    var y0 = Hu - 530;
    if (st.cue && st.cue.text) { font(ctx, 800, 30, false); var cw = Math.min(1020, ctx.measureText(st.cue.text).width + 60); rr(ctx, 540 - cw / 2, y0 - 82, cw, 62, 31); ctx.fillStyle = st.cue.col; ctx.fill(); fit(ctx, st.cue.text, 980, 800, 30, false, 18); ctx.fillStyle = '#10130A'; ctx.textAlign = 'center'; ctx.fillText(st.cue.text, 540, y0 - 40); ctx.textAlign = 'left'; }
    // dashboard
    glass(ctx, 30, y0, 1020, 500, 44, 0.7);
    var ph = A.profile.phases, order = ['into', 'ext', 'out', 'other'], tw = (980 - 12) / 4;
    rr(ctx, 50, y0 + 22, 980, 64, 18); ctx.fillStyle = 'rgba(255,255,255,0.07)'; ctx.fill();
    order.forEach(function (key, j) {
      var on = rep && st.phase === key, x = 56 + j * (tw + 4);
      if (on) { rr(ctx, x, y0 + 28, tw, 52, 14); ctx.fillStyle = 'rgba(255,255,255,0.2)'; ctx.fill(); }
      font(ctx, on ? 800 : 500, 28, false); ctx.fillStyle = on ? '#fff' : 'rgba(255,255,255,0.55)'; ctx.textAlign = 'center'; ctx.fillText(cap(ph[key]), x + tw / 2, y0 + 64); ctx.textAlign = 'left';
    });
    // ring gauge
    var m = ringMetric(A), v = m ? m.f(A.R, st.i) : NaN, cx = 180, cy = y0 + 225, r = 100;
    ctx.lineCap = 'round'; ctx.lineWidth = 22; ctx.strokeStyle = 'rgba(255,255,255,0.1)'; ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.stroke();
    if (isN(v)) { ctx.strokeStyle = markerCol(m, v); ctx.beginPath(); ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + clamp(v / 180, 0, 1) * 2 * Math.PI); ctx.stroke(); }
    font(ctx, 800, 64, false); ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.fillText(isN(v) ? Math.round(v) + '°' : '–', cx, cy + 14);
    font(ctx, 500, 24, false); ctx.fillStyle = C.ink2; ctx.fillText(m ? m.label.replace(/s$/, '') + ' angle' : '', cx, cy + 50); ctx.textAlign = 'left';
    // stats
    var others = A.live.filter(function (q) { return q !== m && q.at; }).slice(0, 2);
    var repT = rep ? (st.i < rep.c0 ? null : (Math.min(st.i, rep.e1) - rep.c0) / HZ) : null;
    var cells = [{ l: A.profile.horiz ? 'Handle speed' : 'Bar speed', v: isN(A.speed[st.i]) ? A.speed[st.i].toFixed(2) : '–', u: 'm/s', c: C.cyan }];
    others.forEach(function (q) { var vv = q.f(A.R, st.i); cells.push({ l: q.label, v: isN(vv) ? fmt(vv, q.unit, q.signed).replace(/ ?(cm|°|s)$/, '') : '–', u: q.unit === '°' ? '°' : q.unit, c: markerCol(q, vv) }); });
    cells.push({ l: 'Rep time', v: repT == null ? '–' : repT.toFixed(1), u: 's', c: C.amber });
    cells.slice(0, 4).forEach(function (c2, j) {
      var x = j % 2 ? 720 : 360, y = y0 + 140 + Math.floor(j / 2) * 128;
      font(ctx, 500, 26, false); ctx.fillStyle = C.ink2; fit(ctx, c2.l, 300, 500, 26, false, 18); ctx.fillText(c2.l, x, y);
      font(ctx, 800, 66, false); ctx.fillStyle = '#fff'; ctx.fillText(c2.v, x, y + 70); var vw = ctx.measureText(c2.v).width;
      font(ctx, 700, 28, false); ctx.fillStyle = c2.c; ctx.fillText(c2.u, x + vw + 6, y + 70);
    });
    // this rep's angle trace
    if (m && rep) {
      var gx = 60, gw = 900, gy = y0 + 384, gh = 86, a0 = rep.a, a1 = rep.b, ser = [];
      for (var q = a0; q <= a1; q++) ser.push(m.f(A.R, q));
      var Xg = function (j) { return gx + gw * j / Math.max(1, ser.length - 1); }, Yg = function (vv) { return gy + gh - gh * clamp(vv / 180, 0, 1); };
      font(ctx, 500, 20, false); ctx.fillStyle = C.ink3; ctx.textAlign = 'right'; ['180°', '90°', '0°'].forEach(function (lab, j) { ctx.fillText(lab, 1030, gy + 8 + j * gh / 2); }); ctx.textAlign = 'left';
      var upto = Math.min(ser.length - 1, st.i - a0), grd = ctx.createLinearGradient(0, gy, 0, gy + gh);
      grd.addColorStop(0, 'rgba(61,212,136,0.35)'); grd.addColorStop(1, 'rgba(61,212,136,0.02)');
      ctx.beginPath(); var started = false, lastX = gx;
      for (var j2 = 0; j2 <= upto; j2++) { if (!isN(ser[j2])) continue; if (!started) { ctx.moveTo(Xg(j2), gy + gh); started = true; } ctx.lineTo(Xg(j2), Yg(ser[j2])); lastX = Xg(j2); }
      if (started) { ctx.lineTo(lastX, gy + gh); ctx.closePath(); ctx.fillStyle = grd; ctx.fill(); }
      ctx.strokeStyle = C.lime; ctx.lineWidth = 4; ctx.beginPath(); started = false;
      for (j2 = 0; j2 <= upto; j2++) { if (!isN(ser[j2])) continue; if (!started) { ctx.moveTo(Xg(j2), Yg(ser[j2])); started = true; } else ctx.lineTo(Xg(j2), Yg(ser[j2])); }
      ctx.stroke();
      if (upto >= 0 && isN(ser[upto])) { ctx.fillStyle = '#fff'; ctx.strokeStyle = C.lime; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(Xg(upto), Yg(ser[upto]), 9, 0, 7); ctx.fill(); ctx.stroke(); }
    }
    ctx.restore();
    return st;
  }

  /* The end card: set totals, range of motion per rep, and the coach notes. Drawn on a 1080-unit-wide sheet. */
  function summaryHeight(A, opt) { var c = document.createElement('canvas').getContext('2d'); return drawSummary(c, A, 0, 0, 1, opt, true); }
  function drawSummary(ctx, A, x0, y0, k, opt, measure) {
    opt = opt || {};
    ctx.save(); ctx.translate(x0, y0); ctx.scale(k, k);
    var pad = 60, cw = 1080 - pad * 2, y = 0, notesH = 0;
    // measure the notes first
    font(ctx, 500, 27, false);
    var noteBlocks = (A.notes || []).map(function (n) { font(ctx, 500, 27, false); var lines = wrap(ctx, n.text, cw - 150); font(ctx, 800, 32, false); var tl = wrap(ctx, n.title, cw - 150); return { n: n, lines: lines, tl: tl, h: 30 + tl.length * 40 + lines.length * 36 + 26 }; });
    noteBlocks.forEach(function (b) { notesH += b.h; });
    var H = 60 + 150 + 2 * 150 + 20 + 330 + 30 + 80 + notesH + 50;
    if (measure) { ctx.restore(); return H * k; }
    rr(ctx, 30, 0, 1020, H, 48); ctx.fillStyle = 'rgba(26,26,30,0.97)'; ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,0.1)'; ctx.lineWidth = 2; ctx.stroke();
    rr(ctx, 500, 18, 80, 9, 5); ctx.fillStyle = 'rgba(255,255,255,0.3)'; ctx.fill();
    y = 80; font(ctx, 700, 24, false); ctx.fillStyle = C.ink2; ctx.fillText('SUMMARY', pad, y);
    y += 62; fit(ctx, opt.title || '', cw, 800, 56, false, 30); ctx.fillStyle = '#fff'; ctx.fillText(opt.title || '', pad, y);
    y += 46; font(ctx, 500, 28, false); ctx.fillStyle = C.ink2;
    ctx.fillText([opt.eq, A.reps.length + ' rep' + (A.reps.length === 1 ? '' : 's'), Math.round(A.duration) + ' s set', A.view + ' view'].filter(Boolean).join(' · '), pad, y);
    // tiles
    y += 30;
    var tiles = [
      { l: 'Reps', v: String(A.reps.length), u: '', c: C.lime },
      { l: 'Set score', v: A.score == null ? '–' : String(A.score), u: '/100', c: A.score >= 85 ? C.lime : A.score >= 70 ? C.amber : C.magenta },
      { l: 'Peak speed', v: isN(A.peakAll) ? A.peakAll.toFixed(2) : '–', u: 'm/s', c: C.cyan },
      { l: 'Time under tension', v: isN(A.tut) ? String(Math.round(A.tut)) : '–', u: 's', c: C.amber }];
    var tw = (cw - 20) / 2;
    tiles.forEach(function (t2, j) {
      var tx = pad + (j % 2) * (tw + 20), ty = y + Math.floor(j / 2) * 150;
      rr(ctx, tx, ty, tw, 130, 24); ctx.fillStyle = 'rgba(255,255,255,0.07)'; ctx.fill();
      font(ctx, 500, 27, false); ctx.fillStyle = C.ink2; ctx.fillText(t2.l, tx + 26, ty + 44);
      font(ctx, 800, 58, false); ctx.fillStyle = t2.c; ctx.fillText(t2.v, tx + 26, ty + 108); var vw = ctx.measureText(t2.v).width;
      font(ctx, 700, 28, false); ctx.fillText(t2.u, tx + 26 + vw + 6, ty + 108);
    });
    // range of motion per rep
    y += 320; rr(ctx, pad, y, cw, 330, 24); ctx.fillStyle = 'rgba(255,255,255,0.07)'; ctx.fill();
    font(ctx, 700, 30, false); ctx.fillStyle = '#fff'; ctx.fillText('Range of motion', pad + 26, y + 50);
    font(ctx, 500, 24, false); ctx.fillStyle = C.ink2; ctx.textAlign = 'right'; ctx.fillText((A.romUnit === '°' ? 'degrees' : A.romUnit || 'range') + ' per rep', pad + cw - 26, y + 50); ctx.textAlign = 'left';
    var roms = A.reps.map(function (r) { return r.rom; }), mx = Math.max.apply(null, roms.filter(isN).concat([1])), medR = (function () { var b = roms.filter(isN).sort(function (a, c) { return a - c; }); return b.length ? b[b.length >> 1] : 0; })();
    var n = A.reps.length, bw = Math.min(90, (cw - 60) / Math.max(1, n) - 16), gap = n > 1 ? Math.min(70, ((cw - 60) - bw * n) / (n - 1)) : 0, by = y + 280, bh = 170;
    var bx0 = pad + 30 + ((cw - 60) - (n * bw + (n - 1) * gap)) / 2;
    ctx.setLineDash([6, 6]); ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 2; var my = by - bh * medR / mx; ctx.beginPath(); ctx.moveTo(pad + 26, my); ctx.lineTo(pad + cw - 26, my); ctx.stroke(); ctx.setLineDash([]);
    A.reps.forEach(function (r, j) {
      var bx = bx0 + j * (bw + gap), h = isN(r.rom) ? bh * r.rom / mx : 0;
      var col = r.verdict === 'partial' ? C.magenta : r.verdict === 'stretch partial' || (isN(r.rom) && r.rom < medR * 0.88) ? C.amber : C.lime;
      rr(ctx, bx, by - h, bw, h, 10); ctx.fillStyle = col; ctx.fill();
      font(ctx, 600, 22, false); ctx.fillStyle = C.ink2; ctx.textAlign = 'center'; ctx.fillText(isN(r.rom) ? String(Math.round(r.rom)) : '–', bx + bw / 2, by - h - 10);
      font(ctx, 600, 24, false); ctx.fillStyle = '#fff'; ctx.fillText(String(r.i), bx + bw / 2, by + 34); ctx.textAlign = 'left';
    });
    // coach notes
    y += 360; rr(ctx, pad, y, cw, notesH + 100, 24); ctx.fillStyle = 'rgba(255,255,255,0.07)'; ctx.fill();
    font(ctx, 700, 30, false); ctx.fillStyle = '#fff'; ctx.fillText('Coach notes', pad + 26, y + 52);
    var ny = y + 84;
    noteBlocks.forEach(function (b, j) {
      var col = b.n.kind === 'good' ? C.lime : b.n.kind === 'fix' ? C.magenta : b.n.kind === 'warn' ? C.amber : C.cyan;
      var ix = pad + 50, iy = ny + 34;
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(ix, iy, 22, 0, 7); ctx.fill();
      ctx.fillStyle = '#10130A'; ctx.strokeStyle = '#10130A'; ctx.lineWidth = 5; ctx.lineCap = 'round';
      if (b.n.kind === 'good') { ctx.beginPath(); ctx.moveTo(ix - 10, iy + 1); ctx.lineTo(ix - 3, iy + 8); ctx.lineTo(ix + 10, iy - 7); ctx.stroke(); }
      else { font(ctx, 900, 30, false); ctx.textAlign = 'center'; ctx.fillText(b.n.kind === 'info' ? 'i' : '!', ix, iy + 11); ctx.textAlign = 'left'; }
      var tx = pad + 96, ty = ny + 44;
      font(ctx, 800, 32, false); ctx.fillStyle = '#fff'; b.tl.forEach(function (l) { ctx.fillText(l, tx, ty); ty += 40; });
      font(ctx, 500, 27, false); ctx.fillStyle = C.ink2; b.lines.forEach(function (l) { ctx.fillText(l, tx, ty); ty += 36; });
      ny += b.h;
      if (j < noteBlocks.length - 1) { ctx.fillStyle = 'rgba(255,255,255,0.1)'; ctx.fillRect(tx, ny - 12, cw - 130, 2); }
    });
    ctx.restore();
    return H * k;
  }
  /* End card over the frozen last frame; p runs 0 → 1 as it slides up. */
  function summaryCard(ctx, A, video, W, H, p, opt) {
    blurredBackdrop(ctx, video, 0, 0, W, H, 'rgba(8,8,12,0.62)');
    var k = W / 1080, sh = summaryHeight(A, opt), scale = Math.min(1, (H - 60 * k) / sh);
    var e = 1 - Math.pow(1 - clamp(p, 0, 1), 3), top = (H - sh * scale) / 2 + (1 - e) * H * 0.6;
    ctx.save(); ctx.globalAlpha = clamp(p * 3, 0, 1);
    drawSummary(ctx, A, (W - W * scale) / 2, top, k * scale, opt);
    ctx.restore();
  }

  function panelHeight(A, opt) {
    var c = document.createElement('canvas'); c.width = 10; c.height = 10;
    var r = drawPanel(c.getContext('2d'), A, 0, 0, 1, A.t0 + A.duration * 0.5, opt || { title: 'x' });
    var maxChecks = Math.max.apply(null, A.reps.map(function (q) { return q.checks.length; }).concat([1]));
    return r.h + Math.max(0, maxChecks - (r.st.checks.length || 1)) * 24 + 40;
  }

  root.ReviewDraw = { drawVideo: drawVideo, drawPanel: drawPanel, composite: composite, hud: hud, drawSummary: drawSummary, summaryCard: summaryCard, summaryHeight: summaryHeight,
    frameState: frameState, panelHeight: panelHeight, markerCol: markerCol, COL: C, fmt: fmt };
})(window);
