/* The live picture. The camera is shown about a quarter of a second late, so every frame is drawn with the points
   that belong to that frame: they stay on the joints, and they can be smoothed using what came just after.
   The view also zooms and pans to keep the lifter filling the free part of the screen. */
(function(){
'use strict';
const TONE = { g:'#7FE0C3', m:'#F4D27A', b:'#FF9A8F' }, med = a => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[b.length >> 1] : NaN; }, clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const UP = [0, 11, 12, 13, 14, 15, 16, 23, 24], ALL = UP.concat([25, 26, 27, 28]);
let W = null, ready = null;
const API = window.LiveView = {
  can:() => !!(window.Worker && window.OffscreenCanvas && window.createImageBitmap && HTMLVideoElement.prototype.requestVideoFrameCallback),
  load(on){
    if (ready) return ready.p;
    const w = W = new Worker('pose-worker.js?v=8'), r = ready = { on };
    r.p = new Promise((yes, no) => {
      w.onmessage = e => { const m = e.data; if (m.msg) r.on(m.msg); else if (m.ready) yes(); else if (m.fail) no(new Error(m.fail)); else if (r.got) r.got(m); };
      w.onerror = () => no(new Error('worker')); w.postMessage({ load:1 });
    });
    r.p.catch(() => API.drop()); return r.p;
  },
  drop(){ if (W) W.terminate(); W = null; ready = null; },
  open:(o) => new View(o)
};
class View {
  constructor(o){
    Object.assign(this, o);   // video, canvas, flip, legs, region(), onSample(t,p)
    this.ring = []; this.free = []; this.S = []; this.busy = false; this.on = true; this.gap = 90; this.lat = 90; this.cam = null; this.moving = false; this.mv = []; this.n = 0; this.marks = []; this.aim = null; this.boxes = []; this.lastT = 0; this.born = performance.now();
    this.small = document.createElement('canvas'); this.small.width = 48; this.small.height = 64; this.sx = this.small.getContext('2d', { willReadFrequently:true });
    this.g = this.canvas.getContext('2d'); ready.got = m => this.got(m);
    const cap = now => { if (!this.on) return; this.cap(now); this.video.requestVideoFrameCallback(cap); }; this.video.requestVideoFrameCallback(cap);
    const draw = now => { if (!this.on) return; this.draw(now); requestAnimationFrame(draw); }; requestAnimationFrame(draw);
  }
  stop(){ this.on = false; if (ready) ready.got = null; this.ring = []; this.free = []; }
  cap(){
    const v = this.video, w = v.videoWidth, h = v.videoHeight, t = performance.now(); if (!w) return;
    if (this.vw !== w || this.vh !== h) { this.vw = w; this.vh = h; this.ring = []; this.free = []; this.S = []; this.boxes = []; this.cam = null; this.crop = this.mid = null; }
    let c = this.free.pop(); if (!c) { if (this.ring.length > 17) c = this.ring.shift().c; else { c = document.createElement('canvas'); c.width = w; c.height = h; c.g = c.getContext('2d', { alpha:false }); } }
    c.g.drawImage(v, 0, 0, w, h); this.ring.push({ t, c });
    if (!this.busy && W) { this.busy = true; const z = this.window(w, h); createImageBitmap(c, z[0], z[1], z[2] - z[0], z[3] - z[1]).then(b => { if (this.on && W) W.postMessage({ bmp:b, t, x:z[0], y:z[1], w:z[2] - z[0], h:z[3] - z[1] }, [b]); else b.close(); }).catch(() => { this.busy = false; }); }
    if (t - (this.shakeT || 0) > 130) { this.shakeT = t; this.shake(t); }
  }
  got(m){
    this.busy = false; if (m.bad) { this.bad = (this.bad || 0) + 1; if (this.bad > 5 && this.onFail) this.onFail(m.bad); return; }
    const now = performance.now(); if (this.lastT) this.gap += (clamp(m.t - this.lastT, 20, 600) - this.gap) * 0.15; this.lat += (clamp(now - m.t, 20, 800) - this.lat) * 0.15; this.lastT = m.t; this.n++;
    m.p = this.lock(m.p);
    this.S.push({ t:m.t, p:m.p, d:m.p && this.tidy(m.p) }); while (this.S.length && this.S[0].t < m.t - 4000) this.S.shift();
    if (m.p) this.seen = now; this.onSample(m.t, m.p);
  }
  /* The tracker only gets the part of the picture around the lifter: people walking past are outside it, and someone
     far from the phone is bigger in it. Until it finds you it looks in the middle, then everywhere. */
  window(w, h){
    if (this.crop) return this.crop; const k = this.tries = (this.tries || 0) + 1;
    return (Math.floor((k - 1) / 3) % 2 ? [0, 0, w, h] : [w * 0.2, h * 0.1, w * 0.8, h * 0.75]).map(Math.round);
  }
  lock(p){
    const w = this.vw, h = this.vh, miss = () => { if (++this.lost > 9) { this.crop = null; this.mid = null; } return null; }; this.lost = this.lost || 0; if (!p) return miss();
    let b = [1e9, 1e9, -1e9, -1e9], n = 0; [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26].forEach(i => { if (p[i * 4 + 3] <= 0.3) return; n++; b = [Math.min(b[0], p[i * 4]), Math.min(b[1], p[i * 4 + 1]), Math.max(b[2], p[i * 4]), Math.max(b[3], p[i * 4 + 1])]; });
    const cx = (p[44] + p[48] + p[92] + p[96]) / 4, cy = (p[45] + p[49] + p[93] + p[97]) / 4, D = Math.max(b[2] - b[0], b[3] - b[1]), M = this.mid;
    if (n < 5 || !this.crop && (cx < w * 0.3 || cx > w * 0.7) || M && Math.hypot(cx - M[0], cy - M[1]) > 1.1 * M[2]) return miss();
    this.lost = 0; this.mid = [cx, cy, Math.max(40, D * 0.6)];
    const grow = m => [Math.max(0, b[0] - D * m), Math.max(0, b[1] - D * m), Math.min(w, b[2] + D * m), Math.min(h, b[3] + D * m)].map(Math.round), q = grow(0.18), C = this.crop;
    if (!C || q[0] < C[0] || q[1] < C[1] || q[2] > C[2] || q[3] > C[3] || Math.max(C[2] - C[0], C[3] - C[1]) > 3.4 * D) this.crop = grow(0.6);
    return p;
  }
  fps(){ return 1000 / this.gap; }
  /* for drawing: undo left and right trading names, and mark a joint that leaps away for one reading and comes back */
  tidy(p){
    const S = this.S, b = S[S.length - 1], a = S[S.length - 2], d = p.slice(); if (!b || !b.d) return d;
    const size = Math.max(30, Math.hypot(p[44] - p[92], p[45] - p[93], p[44] - p[48])), dist = (x, i, y, j) => Math.hypot(x[i * 4] - y[j * 4], x[i * 4 + 1] - y[j * 4 + 1]); let keep = 0, swap = 0;
    [11, 13, 15, 23].forEach(i => { keep += dist(d, i, b.d, i) + dist(d, i + 1, b.d, i + 1); swap += dist(d, i, b.d, i + 1) + dist(d, i + 1, b.d, i); });
    if (keep > size && swap < keep * 0.5) for (let i = 1; i < 32; i++) { const j = i > 10 ? (i % 2 ? i + 1 : 0) : 0; if (j) for (let q = 0; q < 4; q++) { const z = d[i * 4 + q]; d[i * 4 + q] = d[j * 4 + q]; d[j * 4 + q] = z; } }
    if (a && a.d) for (let i = 11; i < 33; i++) { const gap = dist(a.d, i, d, i), mx = (a.d[i * 4] + d[i * 4]) / 2, my = (a.d[i * 4 + 1] + d[i * 4 + 1]) / 2, off = Math.hypot(b.d[i * 4] - mx, b.d[i * 4 + 1] - my); if (off > size * 0.22 && off > gap * 0.9) { b.d[i * 4] = mx; b.d[i * 4 + 1] = my; b.d[i * 4 + 3] = Math.min(b.d[i * 4 + 3], 0.5); } }
    return d;
  }
  /* points at time t, from the samples on both sides of it: a small line fit per joint, so it neither lags nor jitters */
  at(t){
    const near = this.S.filter(s => s.d && Math.abs(s.t - t) < 230); if (!near.length || Math.min(...near.map(s => Math.abs(s.t - t))) > 200) return null;
    const sg = Math.max(65, this.gap * 0.8), w = near.map(s => Math.exp(-((s.t - t) ** 2) / (2 * sg * sg))), out = new Float32Array(132);
    for (let i = 0; i < 33; i++) {
      let S0 = 0, S1 = 0, S2 = 0, X = 0, Y = 0, XT = 0, YT = 0, V = 0, K = 0;
      near.forEach((s, j) => { const c = s.d[i * 4 + 3], q = w[j] * (0.05 + c), d = (s.t - t) / 100, x = s.d[i * 4], y = s.d[i * 4 + 1]; S0 += q; S1 += q * d; S2 += q * d * d; X += q * x; Y += q * y; XT += q * x * d; YT += q * y * d; V += w[j] * c; K += w[j]; });
      const D = S0 * S2 - S1 * S1 + 0.02 * S0 * S0; out[i * 4] = ((S2 + 0.02 * S0) * X - S1 * XT) / D; out[i * 4 + 1] = ((S2 + 0.02 * S0) * Y - S1 * YT) / D; out[i * 4 + 3] = V / K;
    }
    return out;
  }
  /* has the phone itself moved? compares the background now with 0.4 s ago, leaving the lifter out */
  shake(t){
    const x = this.sx; x.drawImage(this.video, 0, 0, 48, 64); const d = x.getImageData(0, 0, 48, 64).data, a = new Uint8Array(3072); for (let i = 0; i < 3072; i++) a[i] = (d[i * 4] + d[i * 4 + 1] * 2 + d[i * 4 + 2]) >> 2;
    const Q = this.pics = this.pics || []; Q.push(a); if (Q.length < 4) return; const b = Q.shift(), L = this.S.length && this.S[this.S.length - 1].p; let bx = [99, 99, -1, -1];
    if (L) ALL.forEach(i => { if (L[i * 4 + 3] > 0.3) { const u = L[i * 4] / this.vw * 48, v = L[i * 4 + 1] / this.vh * 64; bx = [Math.min(bx[0], u - 4), Math.min(bx[1], v - 5), Math.max(bx[2], u + 4), Math.max(bx[3], v + 4)]; } });
    let best = 1e9, zero = 0, bs = 0;
    for (let dy = -5; dy <= 5; dy++) for (let dx = -5; dx <= 5; dx++) { let s = 0, n = 0; for (let v = 6; v < 58; v += 2) for (let u = 6; u < 42; u += 2) { if (u > bx[0] && u < bx[2] && v > bx[1] && v < bx[3]) continue; s += Math.abs(a[v * 48 + u] - b[(v + dy) * 48 + u + dx]); n++; } s /= n || 1; if (!dx && !dy) zero = s; if (s < best) { best = s; bs = Math.hypot(dx, dy); } }
    this.mv.push(bs >= 1 && best < zero * 0.85 ? 1 : 0); if (this.mv.length > 9) this.mv.shift(); const k = this.mv.reduce((q, z) => q + z, 0); this.moving = this.moving ? k > 2 : k > 4;
  }
  box(p){ let b = [1e9, 1e9, -1e9, -1e9], n = 0; (this.legs ? ALL : UP).forEach(i => { if (p[i * 4 + 3] < 0.45) return; n++; const x = p[i * 4], y = p[i * 4 + 1]; b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)]; }); return n > 4 ? b : null; }
  frame(p, dt, W0, H0, R){
    const cov = Math.max(W0 / this.vw, H0 / this.vh), con = Math.min(W0 / this.vw, H0 / this.vh), b = p && this.box(p), now = this.tau;
    if (b) this.boxes.push({ t:now, b }); while (this.boxes.length && this.boxes[0].t < now - (this.moving ? 900 : 3500)) this.boxes.shift();
    let T = { s:con, x:this.vw / 2, y:this.vh / 2 };
    if (this.boxes.length) { const q = k => this.boxes.map(z => z.b[k]), x0 = Math.min(...q(0)), y0 = Math.min(...q(1)), x1 = Math.max(...q(2)), y1 = Math.max(...q(3)), h = y1 - y0, w = x1 - x0; T = { s:clamp(Math.min((R[3] - R[1]) / (h * 1.32 + 1), (R[2] - R[0]) / (w * 1.3 + 1)), con, cov * 2.4), x:(x0 + x1) / 2, y:(y0 + y1) / 2 - h * 0.05 }; }
    else if (this.goal) T = this.goal;
    const G = this.goal; if (!G || Math.abs(T.s / G.s - 1) > 0.07 || Math.hypot(T.x - G.x, T.y - G.y) * T.s > 0.045 * H0) this.goal = T;
    const C = this.cam = this.cam || Object.assign({}, this.goal), k = 1 - Math.exp(-dt / (this.moving ? 350 : 650));
    C.s *= Math.pow(this.goal.s / C.s, k); C.x += (this.goal.x - C.x) * k; C.y += (this.goal.y - C.y) * k;
    let ox = (R[0] + R[2]) / 2 - C.x * C.s, oy = (R[1] + R[3]) / 2 - C.y * C.s; const vw = this.vw * C.s, vh = this.vh * C.s;
    ox = vw >= W0 ? clamp(ox, W0 - vw, 0) : (W0 - vw) / 2; if (vh >= H0) oy = clamp(oy, H0 - vh, 0); else if (vh >= R[3] - R[1]) oy = clamp(oy, R[3] - vh, R[1]); else oy = (R[1] + R[3] - vh) / 2;
    return { s:C.s, ox, oy };
  }
  draw(now){
    const c = this.canvas, r = c.getBoundingClientRect(), u = Math.min(2, window.devicePixelRatio || 1), W0 = Math.round(r.width * u), H0 = Math.round(r.height * u); if (!W0) return;
    if (c.width !== W0 || c.height !== H0) { c.width = W0; c.height = H0; }
    const lag = clamp(this.lat + this.gap * 1.15 + 25, 140, 480); this.lag = this.lag ? this.lag + clamp(lag - this.lag, -1.5, 1.5) : lag; const tau = now - this.lag;
    while (this.ring.length > 1 && this.ring[1].t <= tau) this.free.push(this.ring.shift().c); const f = this.ring[0]; if (!f || f.t === this.shown) return;
    this.tau = f.t; const dt = this.shown ? f.t - this.shown : 33; this.shown = f.t;
    if (now - (this.regT || 0) > 400 || !this.reg) { this.regT = now; this.reg = this.region().map(z => z * u); }
    const p = this.at(f.t), F = this.frame(p, dt, W0, H0, this.reg), g = this.g, flip = this.flip;
    g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#0A2327'; g.fillRect(0, 0, W0, H0);
    if (flip) g.setTransform(-1, 0, 0, 1, W0, 0); g.drawImage(f.c, F.ox, F.oy, this.vw * F.s, this.vh * F.s); g.setTransform(1, 0, 0, 1, 0, 0);
    this.view = F; this.pts = p; if (p) this.bones(g, p, F, u, flip ? W0 : 0);
  }
  bones(g, p, F, u, mir){
    const X = (x, y) => [mir ? mir - F.ox - x * F.s : F.ox + x * F.s, F.oy + y * F.s], V = this.vis = this.vis || new Float32Array(33);
    for (let i = 0; i < 33; i++) V[i] += (clamp((p[i * 4 + 3] - 0.3) / 0.35, 0, 1) - V[i]) * 0.2;
    const P = l => X(p[l * 4], p[l * 4 + 1]), bad = {}; this.marks.forEach(m => { m.j.forEach(j => { bad[j] = m.st; }); });
    const line = (a, b, w) => { const o = Math.min(V[a], V[b]); if (o < 0.08) return; const q = P(a), z = P(b); g.globalAlpha = o; g.strokeStyle = 'rgba(8,28,32,.55)'; g.lineWidth = (w + 3) * u; g.beginPath(); g.moveTo(q[0], q[1]); g.lineTo(z[0], z[1]); g.stroke(); g.strokeStyle = TONE.g; g.lineWidth = w * u; g.stroke(); };
    g.lineCap = g.lineJoin = 'round';
    [[11, 12], [11, 23], [12, 24], [23, 24]].forEach(l => line(l[0], l[1], 3)); [[11, 13], [13, 15], [12, 14], [14, 16]].forEach(l => line(l[0], l[1], 4.5)); if (this.legs) [[23, 25], [25, 27], [24, 26], [26, 28]].forEach(l => line(l[0], l[1], 4.5));
    (this.legs ? [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28] : [11, 12, 13, 14, 15, 16, 23, 24]).forEach(i => { if (V[i] < 0.08) return; const z = P(i); g.globalAlpha = V[i]; g.fillStyle = bad[i] ? TONE[bad[i]] : '#fff'; g.beginPath(); g.arc(z[0], z[1], (bad[i] ? 9 : 5) * u, 0, 7); g.fill(); });
    g.globalAlpha = 1; if (this.aim) this.target(g, p, X, u);
  }
  /* where to move to: a dashed limb or line at the target, green once you are there */
  target(g, p, X, u){
    const A = this.aim, P = l => X(p[l * 4], p[l * 4 + 1]), side = q => (p[q[0] * 4 + 3] + p[q[1] * 4 + 3] + p[q[2] * 4 + 3]) >= (p[q[0] * 4 + 7] + p[q[1] * 4 + 7] + p[q[2] * 4 + 7]) ? 0 : 1;
    let text = A.text, at, hit = false; const dash = () => { g.strokeStyle = hit ? TONE.g : '#FFB27A'; g.lineWidth = 4 * u; g.setLineDash([2 * u, 9 * u]); g.stroke(); g.setLineDash([]); };
    if (A.kind === 'line') { const a = P(11), b = P(12), y = (a[1] + b[1]) / 2, m = (a[0] + b[0]) / 2, h = Math.max(120 * u, Math.abs(a[0] - b[0])); hit = (p[61] + p[65]) / 2 >= (p[45] + p[49]) / 2; g.beginPath(); g.moveTo(m - h, y); g.lineTo(m + h, y); dash(); at = [m - h, y]; }
    else if (A.kind === 'thigh') { const s = side([23, 25, 25]), k = P(25 + s), hp = P(23 + s), d = Math.sign(hp[0] - k[0]) || 1, n = Math.hypot(hp[0] - k[0], hp[1] - k[1]); hit = hp[1] >= k[1] - n * 0.09; g.beginPath(); g.moveTo(k[0], k[1]); g.lineTo(k[0] + d * n * 1.15, k[1]); dash(); at = [k[0] + d * n * 1.15 - (d < 0 ? 0 : 90 * u), k[1]]; }
    else {
      const s = side(A.j), a = P(A.j[0] + s), b = P(A.j[1] + s), c = P(A.j[2] + s), v = [a[0] - b[0], a[1] - b[1]], w = [c[0] - b[0], c[1] - b[1]], n = Math.hypot(w[0], w[1]), th = Math.atan2(v[1], v[0]), cr = v[0] * w[1] - v[1] * w[0], now = Math.acos(clamp((v[0] * w[0] + v[1] * w[1]) / (Math.hypot(v[0], v[1]) * n || 1), -1, 1)) * 57.3;
      if (Math.abs(now) < 165 || !this.turn) this.turn = cr >= 0 ? 1 : -1; hit = A.low ? now <= A.deg : now >= A.deg; const z = th + this.turn * A.deg / 57.3; at = [b[0] + Math.cos(z) * n, b[1] + Math.sin(z) * n]; if (hit) return;
      g.beginPath(); g.moveTo(b[0], b[1]); g.lineTo(at[0], at[1]); dash(); g.beginPath(); g.arc(at[0], at[1], 9 * u, 0, 7); g.lineWidth = 3 * u; g.stroke();
    }
    g.font = '500 ' + 15 * u + 'px Outfit, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'bottom'; g.lineWidth = 4 * u; g.strokeStyle = 'rgba(8,28,32,.8)'; g.fillStyle = hit ? TONE.g : '#FFB27A'; const tw = g.measureText(text).width, x = clamp(at[0], 10 * u, this.canvas.width - tw - 10 * u); g.strokeText(text, x, at[1] - 8 * u); g.fillText(text, x, at[1] - 8 * u);
  }
  /* is this a good place to film from? one answer per thing that has to be right */
  place(want){
    const now = performance.now(), S = this.S.filter(s => s.t > now - 1500), P = S.filter(s => s.p).map(s => s.p), w = this.vw, h = this.vh, n = P.length, share = f => P.filter(f).length / Math.max(1, n), here = n >= Math.max(2, S.length * 0.6), out = [];
    const inn = (p, i) => p[i * 4 + 3] > 0.4 && p[i * 4] > w * 0.015 && p[i * 4] < w * 0.985 && p[i * 4 + 1] > h * 0.01 && p[i * 4 + 1] < h * 0.99, any = a => share(p => inn(p, a) || inn(p, a + 1)) > 0.6;
    const arms = here && any(15) && any(11), hips = here && any(23), legs = !this.legs || here && any(25) && any(27);
    out.push({ ok:arms && hips && legs, good:'You are all in the frame', fix:!here ? 'Step into the frame' : !legs ? 'Move the phone back until your feet show' : !hips ? 'Move the phone back until your hips show' : 'Move the phone back until both hands show' });
    const still = { ok:!this.moving, good:'Phone is still', fix:'Rest the phone on something, it is moving' }; if (!here) return out.concat(still);
    const size = med(P.map(p => { let a = [1e9, 1e9, -1e9, -1e9]; ALL.forEach(i => { if (p[i * 4 + 3] > 0.4) a = [Math.min(a[0], p[i * 4]), Math.min(a[1], p[i * 4 + 1]), Math.max(a[2], p[i * 4]), Math.max(a[3], p[i * 4 + 1])]; }); return Math.max(a[2] - a[0], a[3] - a[1]) / Math.max(w, h); }));
    out.push({ ok:here && size > 0.24, good:'Close enough', fix:'Bring the phone closer' });
    const r = med(P.map(p => Math.abs(p[44] - p[48]) / (Math.hypot((p[44] + p[48] - p[92] - p[96]) / 2, (p[45] + p[49] - p[93] - p[97]) / 2) || 1))), sd = r < 0.4, fr = r > 0.6;
    out.push({ ok:here && (want === 'side' ? sd : want === 'front' ? fr : sd || fr), good:want === 'side' ? 'Filmed from the side' : want === 'front' ? 'Filmed from the front' : 'Good angle', fix:want === 'side' ? 'Move the phone round to your side' : want === 'front' ? 'Put the phone in front of you' : 'Put the phone straight behind you or at your side' });
    out.push(still);
    return out;
  }
}
})();
