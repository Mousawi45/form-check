/* Live scoring for Form Check Live. The page sends each tracked frame here; this keeps reading the last
   seconds of the set with the same engine as the set review and sends back what the screen shows. */
self.window = self;
importScripts('form-engine.js?v=8', 'review-engine.js?v=8', 'review-draw.js?v=8');
const HZ = 30, SPAN = 14, RD = self.ReviewDraw, num = v => typeof v === 'number' && isFinite(v);
const CAND = []; for (let l = 11; l < 33; l++) CAND.push([l, l]); [[11, 12], [23, 24], [15, 16], [25, 26], [27, 28]].forEach(c => CAND.push(c));
const AT_END = /^(Bar tilt|Elbow difference)$/;   // only judged at the end position, as in the review
let S = null, busy = false;
self.onmessage = e => {
  const m = e.data;
  if (m.set) { S = Object.assign({ frames:[], reps:[], votes:{}, anch:{}, held:{}, last:-1 }, m.set); return; }
  if (m.redo) { m.redo.forEach(q => feed(q)); return; }
  if (S && (m.p || m.p === null)) feed(m);
};
function feed(m){
  S.frames.push({ t:m.t, p:m.p });
  if (!busy) { busy = true; setTimeout(run, 0); }
}
function run(){
  try { const out = read(S); if (out) postMessage(out); } catch (e) { postMessage({ error:String(e && e.message || e) }); }
  if (S.frames.length && S.frames[S.frames.length - 1].t > S.last) setTimeout(run, 15); else busy = false;
}
function read(S){
  const F = S.frames, T = F[F.length - 1].t; S.last = T;
  if (T < 1.2) return null;
  while (F.length && F[0].t < T - SPAN - 1) F.shift();
  const from = Math.max(0, T - SPAN), fr = F.filter(f => f.t >= from).map(f => ({ t:f.t - from, p:f.p }));
  const A = ReviewEngine.analyze({ w:S.w, h:S.h, duration:T - from + 0.02, frames:fr }, S.ex, { heightCm:S.h_cm || 175, view:S.view });
  if (A.error || !A.reps) return { t:T, reps:S.reps };
  if (!S.view) { S.votes[A.view] = (S.votes[A.view] || 0) + 1; if (A.reps.length && S.votes[A.view] >= 6) S.view = A.view; }
  const i = Math.max(0, A.n - 3), fresh = [];
  A.reps.forEach(z => {
    const t = A.t0 + from + (z.c1 + z.e0) / 2 / HZ;
    if (from > 0 && z.c0 < 12) return;                                  // the window cuts into this one; it was read before
    let r = S.reps.find(q => Math.abs(q.t - t) < 0.9);
    if (!r) {
      const L = S.reps[S.reps.length - 1];
      if (A.n - z.e0 < 6 || L && t < L.t + 0.9) return;                 // count it once the return has started
      r = { i:S.reps.length + 1, t, score:null }; S.reps.push(r); fresh.push({ i:r.i, kind:'count' });
    }
    if (r.final) return;
    r.t = t;
    if (z.eccSeg[1] < A.n - 20) {                                        // the return is over, so every check has its number
      const w = z.checks.filter(c => c.lost > 0).sort((a, b) => b.lost - a.lost)[0], first = r.score == null;
      r.score = z.score; r.fix = w ? w.fix : ''; r.what = w ? w.label : ''; r.partial = z.verdict === 'partial'; r.peak = num(z.peak) ? z.peak : null; r.ecc = z.tEcc;
      r.final = z.eccSeg[1] < A.n - 30;
      if (first) fresh.push({ i:r.i, kind:'score' });
    }
  });
  // markers are sent as "which joint", so the page can draw them where that joint is right now
  const lp = F[F.length - 1].p, j = A.n - 1;
  const near = m => {
    const at = m.at(A.R, j), sum = S.anch[m.label] = S.anch[m.label] || CAND.map(() => 0);
    if (at && lp) CAND.forEach((c, q) => { sum[q] = sum[q] * 0.9 + Math.min(400, Math.hypot((lp[c[0] * 4] + lp[c[1] * 4]) / 2 - at[0], (lp[c[0] * 4 + 1] + lp[c[1] * 4 + 1]) / 2 - at[1])); });
    let b = 0; sum.forEach((v, q) => { if (v < sum[b]) b = q; }); return CAND[b];
  };
  // where the lifter is right now, from the main angle: the engine only names a phase once a rep is over
  const fe = A.fe, y = fe.series, md = (a, b) => { const q = []; for (let z = Math.max(0, a); z <= b; z++) if (num(y[z])) q.push(y[z]); q.sort((e, f) => e - f); return q.length ? q[q.length >> 1] : NaN; }, v0 = md(j - 5, j - 1), v1 = md(j - 14, j - 10), lr = fe.reps[fe.reps.length - 1], sg = fe.better === 'lower' ? -1 : 1;
  const rng = lr ? Math.abs(lr.ext - lr.otherBefore) : 60, dv = num(v0) && num(v1) ? (v0 - v1) * sg / rng : 0, far = lr && num(v0) ? (v0 - lr.otherBefore) / (lr.ext - lr.otherBefore) : 0;
  const phase = dv > 0.09 ? 'into' : dv < -0.09 ? 'out' : far > 0.6 ? 'ext' : 'other';
  const COL = RD.COL, tone = { [COL.magenta]:'b', [COL.amber]:'m', [COL.violet]:'i' };
  let n = 0;
  const live = A.live.map(m => { let v = m.f(A.R, i); const h = S.held[m.label]; if (num(v)) S.held[m.label] = { v, t:T }; else if (h && T - h.t < 1) v = h.v;   // a joint hidden for a moment
    return { n:m.at ? ++n : 0, label:m.label, text:RD.fmt(v, m.unit, m.signed), st:(phase !== 'ext' && AT_END.test(m.label) && tone[RD.markerCol(m, v)] ? 'i' : tone[RD.markerCol(m, v)]) || 'g', j:m.at ? near(m) : null }; });
  const path = []; if (A.drawSpec.bar) for (let q = Math.max(0, A.n - 45); q <= A.n - 1; q += 3) { const l = A.R.load(q); if (l) path.push([Math.round(l[0]), Math.round(l[1])]); }
  const sp = A.speed[i], up = A.profile.horiz ? A.vFwd[i] : A.vUp[i], P = A.profile.phases;
  return { t:T, view:A.view, reps:S.reps, fresh, live, path, sy:A.drawSpec.shoulderLine && num(A.R.shY(j)) ? A.R.shY(j) : null,
    speed:num(sp) ? sp : null, moving:sp > 0.05, dir:up > 0 ? A.profile.words[0] : A.profile.words[1], phases:[['into', P.into], ['ext', P.ext], ['out', P.out], ['other', P.other]], phase, cue:A.profile.cues[phase] || '', first:A.profile.cues.into };
}
