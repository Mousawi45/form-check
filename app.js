(function(){
'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const LS = 'form-check-live.v1';
let prefs = { ex:'hack', cam:'environment', snd:'voice', rev:'on', h:0 };
try { Object.assign(prefs, JSON.parse(localStorage.getItem(LS) || '{}')); } catch (e) {}
const savePrefs = () => { try { localStorage.setItem(LS, JSON.stringify(prefs)); } catch (e) {} };
const EX = {}; (window.EXERCISES || []).forEach(x => { EX[x.id] = x; });

/* ---------- plan from Daily Vitals ---------- */
const DV_URL = 'https://claude.ai/artifact/79HREb7uoFQKNjZaryAH33#gym', EVIDENCE_DOC = 'https://claude.ai/artifact/H5w4Hkk4P93VMvSpE3J2xz';
const CREW_URL = 'https://claude.ai/artifact/FNEcJeitSfiwLzDi9G4Pwr';
let plan = null, cur = null;   // plan: { d, wk, n, it:[{ k, s, x, sets, lo, hi, done }], got }; cur: the plan item being trained
const int = (v, lo, hi) => { v = Math.round(Number(v)); return isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null; };
function parsePlan(str){
  try {
    const o = JSON.parse(decodeURIComponent(escape(atob(str.replace(/-/g, '+').replace(/_/g, '/')))));
    if (!o || o.v !== 1 || !Array.isArray(o.it)) return null;
    const it = o.it.slice(0, 16).filter(i => i && typeof i.k === 'string' && /^[a-z0-9_]{2,12}$/.test(i.k) && EX[i.x]).map(i => ({ k:i.k, s:String(i.s || '').slice(0, 4), x:i.x, sets:int(i.sets, 1, 10) || 3, lo:int(i.lo, 1, 50), hi:int(i.hi, 1, 60), done:int(i.done, 0, 20) || 0 }));
    if (!it.length) return null;
    return { d:/^\d{4}-\d\d-\d\d$/.test(o.d) ? o.d : '', wk:String(o.wk || '').slice(0, 4), n:String(o.n || 'Today').slice(0, 40), app:o.app === 'crew' ? 'crew' : '', hcm:int(o.hcm, 0, 230) || 0, cur:typeof o.cur === 'string' ? o.cur : '', it, got:Date.now() };
  } catch (e) { return null; }
}
const item = k => plan && plan.it.find(i => i.k === k);
const nextUndone = () => plan && (plan.it.find(i => i.done < i.sets) || null);
function loadPlan(text){
  const m = /[#&]plan=([A-Za-z0-9_-]+)/.exec(text == null ? location.hash : text), inc = m ? parsePlan(m[1]) : null;
  if (text != null && !inc) return false;
  const saved = prefs.plan && Date.now() - (prefs.plan.got || 0) < 16 * 3600e3 ? prefs.plan : null;
  if (inc) {
    if (saved && saved.d === inc.d && saved.wk === inc.wk) inc.it.forEach(i => { const o = saved.it.find(z => z.k === i.k && z.x === i.x); if (o) i.done = Math.max(i.done, o.done); });
    plan = inc; cur = item(inc.cur) ? inc.cur : (nextUndone() || plan.it[0]).k;
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
  } else if (saved) { plan = saved; cur = item(prefs.cur) ? prefs.cur : null; }
  else prefs.plan = null;
  if (plan) { prefs.plan = plan; if (cur) prefs.ex = item(cur).x; }
  if (inc && plan.hcm >= 120) prefs.h = plan.hcm;
  if (inc && plan.app) prefs.app = plan.app; else if (inc) prefs.app = '';
  prefs.cur = cur; savePrefs(); nameApp();
  return !!inc;
}
/* Opened from the home-screen icon: paste the link copied in Daily Vitals. */
const PASTE_HINT = $('planPasteMsg').innerHTML;
$('planPaste').addEventListener('input', e => {
  const v = e.target.value.trim(); if (!v) { $('planPasteMsg').innerHTML = PASTE_HINT; return; }
  if (loadPlan(v)) { e.target.value = ''; $('planPasteMsg').innerHTML = PASTE_HINT; showEx(); renderPlan(); }
  else $('planPasteMsg').textContent = 'That isn’t a workout link. In the Gym tab tap Go live, then Copy link.';
});
/* Results go back to whichever tracker the workout came from. */
function nameApp(){
  const n = prefs.app === 'crew' ? 'Plate Crew' : 'Daily Vitals';
  document.querySelectorAll('[data-app]').forEach(e => { e.textContent = n; });
  $('dvLink').href = prefs.app === 'crew' ? CREW_URL : DV_URL; $('dvLink').textContent = 'Open ' + n;
}
function renderPlan(){
  $('planCard').hidden = !plan; $('planIn').hidden = !!plan; if (!plan) return;
  $('planTitle').textContent = plan.n;
  const left = plan.it.filter(i => i.done < i.sets).length;
  $('planNote').textContent = left ? left + ' of ' + plan.it.length + ' to go' : 'All done';
  $('planList').innerHTML = plan.it.map(i => { const x = EX[i.x], ok = i.done >= i.sets; return '<button type="button" class="pi' + (ok ? ' done' : '') + '" data-k="' + esc(i.k) + '" aria-pressed="' + (i.k === cur) + '"><span class="ps">' + esc(i.s) + '</span><span class="pn"><b>' + esc(x.n) + '</b><small>' + Math.min(i.done, i.sets) + ' of ' + i.sets + ' sets' + (i.lo ? ' · ' + i.lo + '–' + i.hi + ' reps' : '') + (x.per ? ' ' + esc(x.per) : '') + '</small></span><span class="pk" aria-hidden="true">' + (ok ? '✓' : '') + '</span></button>'; }).join('');
}
$('planList').addEventListener('click', e => { const b = e.target.closest('.pi'); if (!b || !item(b.dataset.k)) return; choose(item(b.dataset.k).x, b.dataset.k); });

/* ---------- exercise picker with search ---------- */
const SYN = { Chest:'pecs push', Back:'lats pull row', Legs:'quads glutes hamstrings hams calves thighs', 'Shoulders & arms':'delts biceps triceps arms', Abs:'core' };
const EQN = { machine:'Machine', cable:'Cable', free:'Free weight', bw:'Bodyweight' };
const norm = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const textOf = x => norm(x.n + ' ' + (EQN[x.eq] || '') + ' ' + x.g + ' ' + (SYN[x.g] || ''));
function hit(text, q){ const flat = text.replace(/ /g, ''); return norm(q).split(' ').filter(Boolean).every(w => (' ' + text).indexOf(' ' + w) >= 0 || flat.indexOf(w) >= 0); }
function renderPicker(){
  const q = $('q').value, groups = {}, inPlan = plan ? new Set(plan.it.map(i => i.x)) : new Set();
  window.EXERCISES.forEach(x => { if (!q || hit(textOf(x), q)) (groups[x.g] = groups[x.g] || []).push(x); });
  const row = x => '<button type="button" class="po" data-x="' + x.id + '" aria-pressed="' + (x.id === prefs.ex) + '"><b>' + esc(x.n) + '</b><small>' + esc(EQN[x.eq] || '') + (inPlan.has(x.id) ? ' · in today’s workout' : '') + '</small></button>';
  let h = '';
  if (plan && !q) h += '<div class="pg"><span class="eyebrow">Today’s workout</span>' + plan.it.map(i => EX[i.x]).map(row).join('') + '</div>';
  h += Object.keys(groups).map(g => '<div class="pg"><span class="eyebrow">' + esc(g) + '</span>' + groups[g].map(row).join('') + '</div>').join('');
  $('pickList').innerHTML = h || '<p class="note">Nothing matches. Try a muscle (chest, quads), a machine or part of the name.</p>';
}
function openPicker(){ $('picker').hidden = false; $('setup').inert = true; $('q').value = ''; renderPicker(); setTimeout(() => $('q').focus(), 30); }
function closePicker(){ $('picker').hidden = true; $('setup').inert = false; $('pickBtn').focus(); }
$('pickBtn').addEventListener('click', openPicker);
$('pickClose').addEventListener('click', closePicker);
$('q').addEventListener('input', renderPicker);
$('q').addEventListener('keydown', e => { if (e.key !== 'Enter') return; e.preventDefault(); const f = $('pickList').querySelector('.po'); if (f) setTimeout(() => f.click(), 0); });
$('pickList').addEventListener('click', e => { const b = e.target.closest('.po'); if (!b) return; choose(b.dataset.x); closePicker(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('picker').hidden) closePicker(); });
function choose(id, k){
  if (!EX[id]) return;
  prefs.ex = id;
  cur = k || (plan && (plan.it.find(i => i.x === id && i.done < i.sets) || plan.it.find(i => i.x === id)) || {}).k || null;
  prefs.cur = cur; savePrefs(); showEx(); renderPlan();
}

/* ---------- what gets checked, with the evidence ---------- */
const EVL = { strong:'Strong evidence', moderate:'Moderate evidence', low:'Low evidence' };
const KIND = { must:['Range', 'missing it makes a partial'], nice:['Range', 'missing it makes a stretch partial, which still counts'], flag:['Form', 'flagged, rep still counts'], cue:['Plan cue', 'from your plan; little growth evidence either way'] };
const evLine = m => '<span class="ev">' + EVL[m.ev] + '</span>' + (m.src && m.src.length ? ' · ' + m.src.map(x => '<a href="' + esc(x.url) + '" target="_blank" rel="noopener">' + esc(x.a) + '</a>').join(', ') : '');
function showEx(){
  const rule = FormEngine.ruleFor(prefs.ex), x = EX[prefs.ex], it = item(cur);
  $('exName').textContent = x.n;
  const rl = $('revLink'); if (rl) rl.href = 'review.html?ex=' + encodeURIComponent(prefs.ex) + (it ? '&k=' + encodeURIComponent(cur) : '');
  $('exMeta').textContent = (it ? it.s + ' · ' + Math.min(it.done, it.sets) + ' of ' + it.sets + ' sets · ' : '') + (EQN[x.eq] || '') + ' · ' + x.g;
  $('exCues').innerHTML = (x.c || []).map(c => '<li>' + esc(c) + '</li>').join('');
  if (!rule || rule.none) { $('exTip').textContent = rule && rule.none ? rule.none : 'No form check for this one yet.'; $('exChecks').innerHTML = ''; $('startBtn').disabled = true; return; }
  $('startBtn').disabled = false;
  $('exTip').textContent = FormEngine.tipFor(rule) + (x.per ? ' Do one side per set; reps are counted ' + x.per + '.' : '');
  $('exChecks').innerHTML = FormEngine.metaFor(prefs.ex).map(m => '<li class="k-' + m.kind + '"><span><b>' + esc(m.label) + '</b> <small>' + KIND[m.kind][0] + ': ' + KIND[m.kind][1] + '</small></span><small>' + evLine(m) + '</small></li>').join('');
}
document.querySelectorAll('[data-cam]').forEach(b => b.addEventListener('click', () => { prefs.cam = b.dataset.cam; savePrefs(); syncSeg(); }));
document.querySelectorAll('[data-snd]').forEach(b => b.addEventListener('click', () => { prefs.snd = b.dataset.snd; savePrefs(); syncSeg(); }));
document.querySelectorAll('[data-rev]').forEach(b => b.addEventListener('click', () => { prefs.rev = b.dataset.rev; savePrefs(); syncSeg(); }));
function syncSeg(){
  document.querySelectorAll('[data-rev]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.rev === prefs.rev)));
  document.querySelectorAll('[data-cam]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.cam === prefs.cam)));
  document.querySelectorAll('[data-snd]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.snd === prefs.snd)));
}

/* ---------- sound ---------- */
let actx = null;
function unlockAudio(){
  try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume(); } catch (e) { actx = null; }
  try { if (window.speechSynthesis) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } } catch (e) {}
}
function tone(f, d, at){ if (!actx) return; const t = actx.currentTime + (at || 0), o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = f; o.type = 'sine'; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.35, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + d); o.connect(g).connect(actx.destination); o.start(t); o.stop(t + d + 0.02); }
function say(text){ try { if (!window.speechSynthesis) return; speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.rate = 1.15; speechSynthesis.speak(u); } catch (e) {} }
/* p partial (stretched end missed) · s stretch partial (still counts) · f form flag · g full */
const repKind = r => r.partial ? 'p' : r.flags.length ? 'f' : r.sp ? 's' : 'g';
function cue(rep){
  const kind = repKind(rep);
  try { if (navigator.vibrate) navigator.vibrate(kind === 'g' ? 60 : kind === 's' ? [60, 50, 40] : [80, 60, 80]); } catch (e) {}
  if (prefs.snd === 'off') return;
  if (prefs.snd === 'voice') say(rep.i + (kind === 'p' ? ', partial' : kind === 's' ? ', stretch partial' : kind === 'f' ? ', check form' : ''));
  else if (kind === 'g') tone(880, 0.13); else if (kind === 's') { tone(880, 0.1); tone(660, 0.12, 0.14); } else if (kind === 'p') { tone(330, 0.16); tone(330, 0.16, 0.22); } else { tone(600, 0.1); tone(600, 0.1, 0.16); }
}

/* ---------- model ---------- */
let rt = null, SZ = 512, modelP = null;
function loadModel(onMsg){
  if (rt) return Promise.resolve(rt);
  if (modelP) return modelP;
  modelP = (async () => {
    onMsg('Loading the pose model…');
    if (!window.tf) throw new Error('The model library didn’t load. Check your connection and reload.');
    try { await tf.setBackend('webgl'); await tf.ready(); } catch (e) { throw new Error('This browser can’t run the pose model (WebGL is off).'); }
    const r = await fetch('pose-model.json'); if (!r.ok) throw new Error('The pose model didn’t download. Check your connection.');
    const spec = await r.json();
    rt = new PoseRT(tf, spec); SZ = rt.inputSize;
    onMsg('Warming up…');
    const w = tf.tidy(() => rt.forward(tf.zeros([1, SZ, SZ, 3]))); await w.data(); w.dispose();
    return rt;
  })();
  modelP.catch(() => { modelP = null; });
  return modelP;
}
function iou(a, b){ const x1 = Math.max(a[0], b[0]), y1 = Math.max(a[1], b[1]), x2 = Math.min(a[2], b[2]), y2 = Math.min(a[3], b[3]), i = Math.max(0, x2 - x1) * Math.max(0, y2 - y1), u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i; return u > 0 ? i / u : 0; }
function pick(d, N, prev, map){
  let best = -1, bs = -1, bb = null;
  for (let i = 0; i < N; i++) {
    const c = d[4 * N + i]; if (c < 0.3) continue;
    const cx = d[i], cy = d[N + i], w = d[2 * N + i], h = d[3 * N + i], box = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
    const s = prev ? iou(box, prev) * 2 + c * 0.2 : c * w * h;
    if (s > bs) { bs = s; best = i; bb = box; }
  }
  if (best < 0 || (prev && bs < 0.3)) return null;
  const k = [];
  for (let j = 0; j < 17; j++) k.push([(d[(5 + 3 * j) * N + best] - map.dx) / map.sc, (d[(6 + 3 * j) * N + best] - map.dy) / map.sc, d[(7 + 3 * j) * N + best]]);
  return { k, box:bb };
}

/* ---------- recording the set, so it can be scored right after ---------- */
let rec = null, recChunks = [], clip = null, clipP = null;
const REC_MIME = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp8', 'video/webm'];
const canReview = () => !!(window.SetReview && window.MediaRecorder && SetReview.can() && SetReview.supports(prefs.ex));
function recStartClip(){
  rec = null; clip = null; clipP = null; recChunks = [];
  if (prefs.rev !== 'on' || !canReview()) return;
  try {
    const m = REC_MIME.find(x => MediaRecorder.isTypeSupported(x)), r = rec = new MediaRecorder(stream, Object.assign({ videoBitsPerSecond:5e6 }, m ? { mimeType:m } : {})), chunks = recChunks;
    r.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    clipP = new Promise(res => { r.onstop = () => res(new Blob(chunks, { type:(r.mimeType || m || 'video/webm').split(';')[0] })); });
    r.start(1000);
  } catch (e) { rec = null; clipP = null; }
}

/* ---------- live score ----------
   The live tracker has 17 joints and fewer frames than the review, so this is an estimate. It was close to the
   review filmed from the side and not from behind, so from behind the score waits for the review. */
const J33 = { 0:0, 11:5, 12:6, 13:7, 14:8, 15:9, 16:10, 17:9, 18:10, 19:9, 20:10, 21:9, 22:10, 23:11, 24:12, 25:13, 26:14, 27:15, 28:16, 29:15, 30:16, 31:15, 32:16 };
let est = [], estAt = 0, vidW = 0, vidH = 0;
function estimate(tNow){
  if (!window.ReviewEngine || !lastRes || tNow - estAt < 0.9) return;
  const due = lastRes.reps.slice(0, announced).filter(r => est[r.i - 1] === undefined && tNow - r.t > 2);
  if (!due.length) return;
  estAt = tNow;
  const from = Math.max(0, tNow - 10), fr = track.filter(f => f.t >= from).map(f => { let p = null; if (f.k) { p = new Float32Array(132); for (const l in J33) { const q = f.k[J33[l]]; p[l * 4] = q[0]; p[l * 4 + 1] = q[1]; p[l * 4 + 3] = q[2]; } } return { t:f.t - from, p }; });
  let A; try { A = ReviewEngine.analyze({ w:vidW, h:vidH, duration:tNow - from, frames:fr }, prefs.ex, { heightCm:prefs.h || 175 }); } catch (e) { A = null; }
  due.forEach(r => {
    const m = A && !A.error && A.view === 'side' && A.reps.find(z => Math.abs(A.t0 + from + (z.c1 + z.e0) / 2 / 30 - r.t) < 1.2 && z.eccSeg[1] < A.n - 14);
    if (m) est[r.i - 1] = { s:m.score }; else if (tNow - r.t > 6) est[r.i - 1] = null;
  });
  const L = est.slice().reverse().find(x => x);
  if (L) { const i = est.lastIndexOf(L), box = $('estBox'); box.hidden = false; box.className = 'est ' + (L.s >= 85 ? 'g' : L.s >= 70 ? 'm' : 'b'); box.innerHTML = '<b>' + L.s + '</b><span>rep ' + (i + 1) + '<br>live estimate</span>'; }
}

/* ---------- live coach ----------
   The set review's own tracker (33 points) follows the lifter in the background, LiveView draws the picture, and a
   second worker scores the set as it happens. If the phone can't run it, the quick tracker counts reps instead. */
let view = null, work = null, C = null, saidFix = '', calm = {}, posOK = 0, posSaid = '', hands = null, wrong = false;
const COCO33 = [0, 2, 5, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
const canCoach = () => !!(window.SetReview && window.LiveView && LiveView.can() && SetReview.can() && SetReview.supports(prefs.ex));
const fam = () => (window.ReviewEngine && ReviewEngine.FAM[prefs.ex]) || '';
async function loadCoach(st){
  const skip = document.createElement('button'); skip.type = 'button'; skip.className = 'skip'; skip.textContent = 'Use the quick tracker instead';
  const t = setTimeout(() => st.after(skip), 4000); let quit, off = false;
  const left = new Promise((_, no) => { quit = no; }); skip.onclick = () => { off = true; LiveView.drop(); quit(new Error('skipped')); };
  try { await Promise.race([LiveView.load(m => { if (!off) st.textContent = m; }), left]); return true; }
  catch (e) { return false; }
  finally { clearTimeout(t); skip.remove(); }
}
function coachOn(on){ $('live').classList.toggle('coach-on', on); $('coach').hidden = $('phases').hidden = !on; $('gauge').hidden = on; if (!on) $('lScore').hidden = $('posCard').hidden = true; }
const tone3 = s => s >= 85 ? 'g' : s >= 70 ? 'm' : 'b';
function put(el, html){ if (el._h !== html) { el._h = html; el.innerHTML = html; } }
function openView(){
  const v = $('vid'), rule = FormEngine.ruleFor(prefs.ex);
  view = LiveView.open({ video:v, canvas:$('ov'), flip:prefs.cam === 'user', legs:legsOf(rule),
    region(){
      const L = $('live').getBoundingClientRect(), h = document.querySelector('.hud').getBoundingClientRect(), low = $('posCard').hidden ? $('coach') : $('posCard'), c = low.getBoundingClientRect(), wide = L.width > L.height && L.height <= 560;
      return wide ? [0, 0, c.left - L.left, L.height] : [0, h.bottom - L.top - 14, L.width, c.top - L.top];
    },
    onSample(t, p){
      const now = performance.now(); if (p) lastSeen = now;
      if (recording && work) {
        const s = (t - recStart) / 1000;
        if (s >= 0) { track.push({ t:s, k:p ? COCO33.map(l => [p[l * 4], p[l * 4 + 1], p[l * 4 + 3]]) : null }); const m = { t:s, p, moving:view.moving }; replay.push(m); work.postMessage(m); if (p) watchHands(p); }
      }
      $('fps').textContent = Math.round(view.fps()) + ' fps'; onAir(now);
    },
    onFail(){ quick(); } });
}
const legsOf = r => !['elbow', 'elbowMin', 'wristSep', 'abdMax', 'abdAvg'].includes(r.sig || r.signal || '') && !/elbow|hand gap|arm angle/.test(r.what);
/* one short line while the set runs, only when something is wrong for a while */
function onAir(now){
  const b = $('banner'), gone = now - lastSeen > 1500, shaky = recording && view && view.moving; calm.shaky = shaky ? calm.shaky || now : 0;
  if (wrong || !$('posCard').hidden) return;
  const t = gone ? 'Step back into the frame' : shaky && now - calm.shaky > 1200 ? 'The phone is moving. Rest it on something' : ''; b.hidden = !t; if (t) put(b, t);
}
function aimFor(v){
  const r = FormEngine.ruleFor(prefs.ex), f = fam();
  if (f === 'vpull' && v !== 'side') return { kind:'line', text:'bar to here' };
  if (v !== 'side' || r.rel || r.target == null) return null;
  if (r.what === 'thigh angle') return { kind:'thigh', text:'hips to here' };
  const j = /elbow/.test(r.what) ? [11, 13, 15] : /knee/.test(r.what) ? [23, 25, 27] : /hip/.test(r.what) ? [11, 23, 25] : null;
  return j ? { kind:'joint', j, deg:r.target, low:r.better === 'lower', text:/hip/.test(r.what) ? 'legs to here' : j[0] === 11 ? 'hands to here' : 'feet to here' } : null;
}
/* ----- before the set: where the phone and you should be ----- */
function posCheck(){
  const rule = FormEngine.ruleFor(prefs.ex), want = fam() === 'vpull' ? 'any' : rule.view === 'front' ? 'front' : 'side', x = EX[prefs.ex];
  $('posCard').hidden = false; $('coach').hidden = $('phases').hidden = true; posOK = 0; posSaid = ''; let spoke = performance.now() - 2000;
  put($('posYou'), x.c && x.c[0] ? '<b>You:</b> ' + esc(x.c[0]) : ''); $('stopBtn').textContent = 'Back'; let last = '', since = 0;
  return new Promise(done => {
    const end = r => { clearInterval(w); $('posGo').onclick = null; $('posCard').hidden = true; $('coach').hidden = $('phases').hidden = false; $('stopBtn').textContent = 'Stop set'; done(r); };
    $('posGo').onclick = () => end('now');
    const w = setInterval(() => {
      if (!running || !view) { end(''); return; } if (view.n < 4) { put($('posMsg'), 'Looking for you…'); return; }
      const L = view.place(want), bad = L.find(q => !q.ok), now = performance.now(), msg = bad ? bad.fix : 'Good position. Hold it';
      if (msg !== last) { last = msg; since = now; }
      if (now - since > 350) { put($('posMsg'), esc(msg)); $('posMsg').className = bad ? '' : 'ok'; put($('posList'), L.map(q => '<li class="' + (q.ok ? 'ok' : 'no') + '"><i aria-hidden="true">' + (q.ok ? '✓' : '') + '</i>' + esc(q.ok ? q.good : q.fix) + '</li>').join('')); }
      if (prefs.snd === 'voice' && msg !== posSaid && now - since > 900 && now - spoke > 3000) { posSaid = msg; spoke = now; say(msg); }
      if (bad) posOK = 0; else { posOK = posOK || now; if (now - posOK > 1400) end('ok'); }
    }, 200);
  });
}
/* ----- is it the exercise that was picked? ----- */
const OVER = ['vpull', 'vpress'], UNDER = ['hpull', 'curl', 'hinge'];
function watchHands(p){
  if (Math.min(p[63], p[67]) < 0.4 && Math.max(p[63], p[67]) < 0.6) return;
  const sy = (p[45] + p[49]) / 2, hy = (p[93] + p[97]) / 2, len = Math.max(20, Math.hypot((p[44] + p[48] - p[92] - p[96]) / 2, sy - hy)), up = (sy - Math.min(p[61], p[65])) / len;
  hands = hands || { n:0, up:0 }; hands.n++; if (up > 0.25) hands.up++;
}
function checkExercise(reps){
  if (wrong !== false || !hands || hands.n < 25 || reps < 1) return;
  const f = fam(), q = hands.up / hands.n; let to = null, what = '';
  if (OVER.includes(f) && q < 0.03) { what = 'Your hands never go overhead'; to = f === 'vpull' ? 'cs_row' : null; }
  else if (UNDER.includes(f) && q > 0.35) { what = 'Your hands are going overhead'; to = f === 'hpull' ? 'pulldown' : null; }
  if (!what) return;
  wrong = true; const b = $('banner'); b._h = ''; b.hidden = false; b.classList.add('ask');
  b.innerHTML = '<p>' + what + ', so this doesn’t look like ' + esc(EX[prefs.ex].n) + '.' + (to ? ' Is it a ' + (to === 'cs_row' ? 'row' : 'pulldown') + '?' : ' The scores may be wrong.') + '</p><div>' + (to ? '<button type="button" data-y>Yes, switch</button>' : '') + '<button type="button" data-n>' + (to ? 'No, keep it' : 'OK') + '</button></div>';
  const shut = () => { b.classList.remove('ask'); b.innerHTML = ''; b._h = ''; b.hidden = true; wrong = null; };
  b.querySelector('[data-n]').onclick = shut;
  if (to) b.querySelector('[data-y]').onclick = () => { shut(); prefs.ex = to; savePrefs(); showEx(); headFor(); startCoach(); work.postMessage({ redo:replay }); };
}
let replay = [];   // the whole set so far, so a switch re-reads it as the right exercise
function headFor(){ const x = EX[prefs.ex], it = item(cur) && item(cur).x === prefs.ex ? item(cur) : null; put($('hudEx'), (it ? esc(it.s) + ' · ' : '') + esc(x.n) + '<small></small>'); }
function startCoach(){
  if (work) work.terminate(); C = null; saidFix = ''; calm = {};
  const w = work = new Worker('live-worker.js?v=8'); w.onmessage = e => { if (running && work === w) onCoach(e.data); };
  w.postMessage({ set:{ ex:prefs.ex, w:$('vid').videoWidth, h:$('vid').videoHeight, h_cm:prefs.h || 175 } });
}
function onCoach(m){
  if (m.error) { console.warn('live coach', m.error); return; }
  if (!m.live) return;
  C = m; const now = performance.now(), R = m.reps, n = R.length, done = R.filter(x => x.score != null), L = done[done.length - 1];
  // the phase has to hold for two readings, and numbers change twice a second at most, so they can be read
  if (m.phase === calm.next || !calm.phase) calm.phase = m.phase; calm.next = m.phase;
  put($('phases'), m.phases.map(p => '<span' + (p[0] === calm.phase ? ' class="on"' : '') + '>' + esc(p[1]) + '</span>').join(''));
  const still = !(view && view.moving);
  if (now - (calm.at || 0) > 480) {
    calm.at = now; const sp = still && m.speed != null && m.speed < 1.6 ? m.speed : null;
    put($('cSp'), (sp == null ? '–' : sp.toFixed(2)) + '<small> m/s</small>'); put($('cDir'), sp > 0.05 ? esc(m.dir) : 'bar speed');
    const V = m.live.filter(l => l.n), a = V.find(l => /^(Elbow|Elbows|Knee|Hip)$/.test(l.label)), two = (a ? [a] : []).concat(V.filter(l => l !== a)).slice(0, 2);
    put($('cLive'), two.map(l => '<div class="' + (still ? l.st : 'i') + '"><dd>' + (still || l === a ? esc(l.text) : '–') + '</dd><dt>' + esc(l.label) + '</dt></div>').join(''));
  }
  if (view) {   // colour a joint only when it has been off for a moment
    const off = calm.off = calm.off || {}; m.live.forEach(l => { off[l.label] = still && l.j && (l.st === 'm' || l.st === 'b') ? (off[l.label] || now) : 0; });
    view.marks = m.live.filter(l => off[l.label] && now - off[l.label] > 600).map(l => ({ j:l.j, st:l.st })); view.aim = aimFor(m.view);
  }
  if (m.view && $('hudEx').querySelector('small')) put($('hudEx').querySelector('small'), m.view === 'rear' ? 'From behind' : m.view === 'front' ? 'From the front' : m.view === 'side' ? 'From the side' : 'At an angle');
  put($('hudReps'), n + '<small>rep' + (n === 1 ? '' : 's') + '</small>'); announced = n;
  $('lScore').hidden = !L; if (L) { $('lScore').className = 'lscore s-' + tone3(L.score); put($('lScore'), L.score + '<small>rep ' + L.i + '</small>'); }
  put($('cReps'), R.slice(-7).map(x => '<span class="' + (x.score == null ? 'w' : tone3(x.score)) + '" aria-label="Rep ' + x.i + '">' + (x.score == null ? (m.t - x.t > 5 ? '–' : '…') : x.score) + '</span>').join(''));
  // one thing to work on: it stays up until a rep fixes it
  $('cCue').className = 'c-cue' + (L ? (L.fix ? ' fix' : ' ok') : ''); put($('cCue'), L ? (L.fix ? esc(L.fix) : 'Good rep. Keep doing that') : esc(m.first || m.cue));
  checkExercise(n);
  m.fresh.forEach(f => {
    const x = R[f.i - 1];
    if (f.kind === 'count') {
      try { if (navigator.vibrate) navigator.vibrate(60); } catch (e) {}
      if (prefs.snd === 'voice') say(String(f.i)); else if (prefs.snd === 'beep') tone(880, 0.13);
    } else if (x.score < 85 || x.partial) {
      if (prefs.snd === 'voice') { if (x.fix && x.fix !== saidFix) say(x.fix); saidFix = x.fix; } else if (prefs.snd === 'beep') { tone(330, 0.16); tone(330, 0.16, 0.22); }
    } else saidFix = '';
  });
}
/* the coach can't keep up on this phone: count with the quick tracker, score after the set */
async function quick(){
  if (!view) return; view.stop(); view = null; C = null; LiveView.drop(); if (work) { work.terminate(); work = null; } coachOn(false);
  $('last').className = 'last s'; $('last').textContent = 'Quick tracker: your score comes after the set'; $('last').hidden = false; $('hudReps').innerHTML = announced + '<small>reps</small>';
  try { await loadModel(() => {}); } catch (e) { stopStream(); home(e.message); return; }
  if (running) tick();
}
function home(msg){ $('live').hidden = true; $('setup').hidden = false; $('startBtn').disabled = false; const st = $('setupStatus'); st.textContent = msg || ''; st.classList.toggle('err', !!msg); }

/* ---------- live ---------- */
let stream = null, running = false, track = [], prevBox = null, miss = 0, t0 = 0, recStart = 0, recording = false, announced = 0, lastSeen = 0, frames = 0, fpsT = 0, lastRes = null, wake = null;
const cv = document.createElement('canvas'), cx = cv.getContext('2d');
async function start(){
  unlockAudio();
  const st = $('setupStatus'); let coach = false; st.classList.remove('err');
  $('startBtn').disabled = true;
  try {
    coach = canCoach() && await loadCoach(st); C = null;
    if (!coach) await loadModel(m => { st.textContent = m; });
    st.textContent = 'Opening the camera…';
    stream = await navigator.mediaDevices.getUserMedia({ video:{ facingMode:prefs.cam, width:{ ideal:1280 }, height:{ ideal:720 } }, audio:false });
  } catch (e) {
    st.classList.add('err');
    st.textContent = e && e.name === 'NotAllowedError' ? 'Camera access was blocked. Allow the camera for this site in your browser settings, then try again.' : (e && e.message) || 'Couldn’t start. Try again.';
    $('startBtn').disabled = false; return;
  }
  st.textContent = '';
  const v = $('vid'); v.srcObject = stream; await v.play().catch(() => {});
  $('setup').hidden = true; $('summary').hidden = true; $('live').hidden = false;
  $('live').classList.toggle('mirror', prefs.cam === 'user');
  const x = EX[prefs.ex], rule = FormEngine.ruleFor(prefs.ex), it = item(cur);
  $('hudEx').innerHTML = (it ? esc(it.s) + ' · ' : '') + esc(x.n) + '<small>' + esc(rule.what) + (rule.target != null && !rule.rel ? ' · target ' + (rule.better === 'lower' ? '≤ ' : '≥ ') + rule.target + '°' : '') + '</small>';
  $('hudReps').innerHTML = '0<small>reps</small>'; $('last').hidden = true; $('gVal').textContent = '–'; $('gLbl').textContent = rule.rel ? '' : rule.what;
  track = []; prevBox = null; miss = 0; announced = 0; lastRes = null; recording = false; frames = 0; fpsT = performance.now(); t0 = performance.now(); lastSeen = 0;
  try { wake = await navigator.wakeLock.request('screen'); } catch (e) { wake = null; }
  coachOn(coach); $('banner').hidden = true; $('banner').classList.remove('ask'); $('count').hidden = true;
  replay = []; hands = null; wrong = false; calm = {}; running = true;
  if (coach) {
    ['phases', 'cReps', 'cLive'].forEach(k => put($(k), '')); put($('cSp'), '–'); put($('cDir'), 'bar speed'); put($('cCue'), 'Get ready'); $('cCue').className = 'c-cue'; $('lScore').hidden = true; $('hudReps')._h = ''; headFor(); openView();
    const how = await posCheck(); if (!running) return; if (view && view.n > 6 && view.gap > 230) await quick();
  } else tick();
  // countdown, then record
  const cnt = $('count'); cnt.hidden = false;
  for (let n = 5; n > 0 && running; n--) { $('countN').textContent = n; if (prefs.snd !== 'off') tone(n === 1 ? 660 : 520, 0.08); await new Promise(r => setTimeout(r, 1000)); }
  cnt.hidden = true;
  if (!running) return;
  if (view) { startCoach(); put($('cCue'), 'Start your set'); }
  if (prefs.snd === 'voice') say('Go'); else if (prefs.snd === 'beep') tone(990, 0.2);
  recStart = performance.now(); est = []; estAt = 0; $('estBox').hidden = true; recStartClip(); recording = true;
}
function schedule(){ const v = $('vid'); if (!running) return; if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(() => tick()); else requestAnimationFrame(() => tick()); }
async function tick(){
  if (!running || view) return;
  const v = $('vid');
  if (v.readyState < 2 || !v.videoWidth) { schedule(); return; }
  const vw = v.videoWidth, vh = v.videoHeight;
  if (!rt) { schedule(); return; }
  if (cv.width !== SZ) { cv.width = SZ; cv.height = SZ; }
  const sc = SZ / Math.max(vw, vh), map = { sc, dx:(SZ - vw * sc) / 2, dy:(SZ - vh * sc) / 2 };
  cx.fillStyle = '#727272'; cx.fillRect(0, 0, SZ, SZ); cx.drawImage(v, map.dx, map.dy, vw * sc, vh * sc);
  const out = tf.tidy(() => rt.forward(tf.browser.fromPixels(cv).toFloat().div(255).expandDims(0)));
  const d = await out.data(), N = out.shape[2]; out.dispose();
  if (!running) return;
  const p = pick(d, N, prevBox, map), now = performance.now();
  if (p) { prevBox = p.box; miss = 0; lastSeen = now; } else if (++miss > 6) prevBox = null;
  draw(p ? p.k : null, vw, vh);
  if (recording) {
    track.push({ t:(now - recStart) / 1000, k:p ? p.k : null });
    vidW = vw; vidH = vh;
    if (track.length >= 10) { live(now); estimate((now - recStart) / 1000); }
  }
  after(now);
}
function after(now){
  $('banner').hidden = !(now - lastSeen > 1500);
  if (!$('banner').hidden) $('banner').textContent = 'Step into frame: whole body visible';
  frames++; if (now - fpsT > 1000) { $('fps').textContent = (frames * 1000 / (now - fpsT)).toFixed(0) + ' fps'; frames = 0; fpsT = now; }
  schedule();
}
function draw(k, vw, vh){
  const c = $('ov'), r = c.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
  if (c.width !== Math.round(r.width * dpr)) { c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); }
  const g = c.getContext('2d'); g.clearRect(0, 0, c.width, c.height);
  if (!k) return;
  const s = Math.min(c.width / vw, c.height / vh), ox = (c.width - vw * s) / 2, oy = (c.height - vh * s) / 2;
  const E = [[5,7],[7,9],[6,8],[8,10],[5,6],[5,11],[6,12],[11,12],[11,13],[13,15],[12,14],[14,16]];
  g.lineCap = 'round'; g.lineWidth = 5 * dpr; g.strokeStyle = 'rgba(61,214,140,.95)';
  E.forEach(e => { const a = k[e[0]], b = k[e[1]]; if (a[2] < 0.35 || b[2] < 0.35) return; g.beginPath(); g.moveTo(ox + a[0] * s, oy + a[1] * s); g.lineTo(ox + b[0] * s, oy + b[1] * s); g.stroke(); });
  g.fillStyle = '#fff';
  for (let i = 5; i < 17; i++) { const q = k[i]; if (q[2] < 0.35) continue; g.beginPath(); g.arc(ox + q[0] * s, oy + q[1] * s, 5 * dpr, 0, 7); g.fill(); }
}
function fmtVal(rule, v){ if (!isFinite(v)) return '–'; if (rule.rel) return ''; const x = Math.round(v); return (rule.what === 'thigh angle' && x > 0 ? '+' : '') + x + (rule.unit === '°' ? '°' : ''); }
function sideOn(){   // shoulders narrow next to the trunk = filmed from the side
  const r = []; for (let i = Math.max(0, track.length - 40); i < track.length; i++) { const k = track[i].k; if (k && k[5][2] > 0.35 && k[6][2] > 0.35 && k[11][2] > 0.35) r.push(Math.abs(k[5][0] - k[6][0]) / (Math.hypot(k[5][0] - k[11][0], k[5][1] - k[11][1]) || 1)); }
  r.sort((a, b) => a - b); return !r.length || r[r.length >> 1] < 0.45;
}
function live(now){
  const rule = FormEngine.ruleFor(prefs.ex), res = FormEngine.analyze(track, prefs.ex);
  if (res.error) return;
  lastRes = res;
  const y = res.series[res.series.length - 1];
  if (!rule.rel) {
    $('gVal').textContent = fmtVal(rule, y);
    $('gauge').classList.toggle('ok', rule.target != null && (rule.better === 'lower' ? y <= rule.target : y >= rule.target));
  }
  // announce a rep once its return half is under way (so the finish of the rep is measured too)
  while (announced < res.n) {
    const rep = res.reps[announced], tNow = (now - recStart) / 1000, since = tNow - rep.t;
    const back = Math.abs(rep.ext - rep.otherBefore) > 0 ? Math.abs(y - rep.otherBefore) / Math.abs(rep.ext - rep.otherBefore) : 0;
    if (since < 0.35 || (back > 0.25 && since < 2) || (rep.partial && since < 2.5)) break;   // a partial is only called once the return had time to finish
    announced++;
    const sure = rule.view === 'front' || sideOn();
    cue(sure ? rep : { i:rep.i, flags:[] });
    $('hudReps').innerHTML = announced + '<small>rep' + (announced === 1 ? '' : 's') + (res.per ? ' this side' : '') + '</small>';
    const L = $('last'), kind = repKind(rep);
    L.className = 'last ' + (sure ? kind : 's'); L.hidden = false;
    if (!sure) { L.textContent = 'Rep ' + rep.i + ' · scored after the set'; continue; }
    const why = rep.fails.concat(rep.spFails || [], rep.flags, rep.cues || []).map(c => res.labels[c]).filter(Boolean)[0];
    L.textContent = 'Rep ' + rep.i + (rule.rel ? '' : ' · ' + fmtVal(rule, rep.ext)) + ' · ' + (kind === 'p' ? 'partial' : kind === 's' ? 'stretch partial' : 'full') + (why ? ': ' + why.toLowerCase() : '');
  }
}
function stopStream(){ running = false; recording = false; if (work) { work.terminate(); work = null; } if (view) { view.stop(); view = null; } try { if (rec && rec.state !== 'inactive') rec.stop(); } catch (e) {} try { stream && stream.getTracks().forEach(t => t.stop()); } catch (e) {} stream = null; try { wake && wake.release(); } catch (e) {} wake = null; try { speechSynthesis.cancel(); } catch (e) {} }
function stop(){
  if (!recording) { stopStream(); home(); return; }
  const seen = view && C ? C.reps : null; stopStream(); LiveView.drop();
  const res = track.length >= 8 ? FormEngine.analyze(track, prefs.ex) : { error:'short', message:'The set was too short to read. Record the whole set.' };
  // the summary keeps the live coach's verdict on each rep, so the two never disagree
  if (seen && !res.error && seen.length === res.n) {
    res.reps.forEach((r, i) => { if (r.partial && seen[i].score != null && !seen[i].partial) { r.partial = false; r.fails = []; res.nPartial--; res.nGood++; } });
  }
  showSummary(res);
  if (clipP && (seen && seen.length || !res.error && res.n)) clipP.then(b => { if (b.size > 20000) { clip = b; revCard(); review(); } });
}

/* ---------- the scored review of the set you just did ---------- */
let revFor = 0;
function revCard(){
  const c = $('revCard'); c.hidden = !clip; if (!clip) return;
  $('revBtn').textContent = SetReview.has(revFor) ? 'Open the replay' : 'Score every rep';
}
function scoredBefore(){ const a = (prefs.scores || {})[prefs.ex]; return a && a.length ? a[a.length - 1] : null; }
function review(){
  if (!clip) return;
  if (SetReview.has(revFor)) { SetReview.reopen(); return; }
  const id = revFor = Date.now(), ex = prefs.ex, it = item(cur) && item(cur).x === ex ? item(cur) : null, prev = scoredBefore(); let first = true;
  SetReview.open({ id, file:clip, ex, title:EX[ex].n, set:it ? it.done : 0, height:prefs.h || null, prev,
    onHeight:v => { prefs.h = v; savePrefs(); },
    onResult:o => {
      if (id !== revFor || $('summary').hidden) return;
      const d = new Date(), ymd = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      const all = prefs.scores = prefs.scores || {}, list = all[ex] = all[ex] || []; if (!first) list.pop(); first = false; list.push({ sc:o.sc, d:ymd }); all[ex] = list.slice(-20); savePrefs();
      const code = Object.assign({ d:ymd, t:Date.now(), src:'review' }, o); if (it) code.k = it.k;
      $('code').value = 'VFC1.' + b64url(JSON.stringify(code)); $('copyBtn').disabled = false; $('copyStatus').textContent = '';
      $('revScore').innerHTML = '<div class="big">' + o.sc + '<small>/100</small></div><div class="chips">' + o.rs.map((s, i) => '<span class="chip ' + (s >= 85 ? '' : s >= 70 ? 's' : 'p') + '"><b>' + s + '</b><small>rep ' + (i + 1) + '</small></span>').join('') + '</div>' + (o.nt || []).filter(n => n.k !== 'good').slice(0, 1).map(n => '<p class="tip"><b>' + esc(n.t) + '.</b> ' + esc(n.x) + '</p>').join('');
      $('revNote').textContent = 'The result below now carries this score.'; revCard();
    }, onCancel:() => { revCard(); }, onBasic:() => { revCard(); } });
}
$('revBtn').addEventListener('click', review);

/* ---------- summary ---------- */
function chart(r){
  const ys = r.series, ts = r.times, n = ys.length; if (n < 2) return '';
  const W = 320, H = 96, pl = 30, pr = 6, pt = 8, pb = 16, vals = ys.filter(v => !isNaN(v)); if (!vals.length) return '';
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (r.target != null && !r.rel) { lo = Math.min(lo, r.target); hi = Math.max(hi, r.target); }
  const pad = (hi - lo) * 0.08 || 1; lo -= pad; hi += pad;
  const X = i => pl + (W - pl - pr) * (ts[i] - ts[0]) / Math.max(0.001, ts[n - 1] - ts[0]), Y = v => pt + (H - pt - pb) * (hi - v) / (hi - lo);
  let d = '', pen = false; for (let i = 0; i < n; i++) { if (isNaN(ys[i])) { pen = false; continue; } d += (pen ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(ys[i]).toFixed(1); pen = true; }
  let g = '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(r.what) + ' over the set">';
  if (r.target != null && !r.rel) { const ty = Y(r.target), a = r.better === 'lower' ? ty : pt, b = r.better === 'lower' ? H - pb : ty; g += '<rect class="tz" x="' + pl + '" y="' + Math.min(a, b).toFixed(1) + '" width="' + (W - pl - pr) + '" height="' + Math.abs(b - a).toFixed(1) + '"/><line class="tg" x1="' + pl + '" x2="' + (W - pr) + '" y1="' + ty.toFixed(1) + '" y2="' + ty.toFixed(1) + '"/><text class="ax" x="' + (pl - 4) + '" y="' + (ty + 3).toFixed(1) + '" text-anchor="end">' + r.target + '°</text>'; }
  g += '<path class="ln" d="' + d + '"/>';
  r.reps.forEach(rep => { g += '<circle class="' + (rep.partial ? 'dp' : rep.sp ? 'ds' : 'dg') + '" cx="' + X(rep.e).toFixed(1) + '" cy="' + Y(rep.ext).toFixed(1) + '" r="5"/>'; });
  return g + '<text class="ax" x="' + pl + '" y="' + (H - 3) + '">0 s</text><text class="ax" x="' + (W - pr) + '" y="' + (H - 3) + '" text-anchor="end">' + Math.round(ts[n - 1] - ts[0]) + ' s</text></svg>';
}
function b64url(s){ return btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function codeFor(r){
  const today = new Date(), ymd = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0');
  const r1 = v => v == null || !isFinite(v) ? null : Math.round(v * 10) / 10;
  const o = { x:prefs.ex, d:ymd, t:Date.now(), cov:Math.round(r.coverage * 100) / 100, w:r.warn.slice(0, 3),
    r:r.reps.map(p => ({ e:r1(p.ext), o:r1(p.other), c:r1(p.ecc), h:r1(p.holdExt), a:p.fails, s:p.spFails || [], f:p.flags, q:p.cues || [] })) };
  if (item(cur) && item(cur).x === prefs.ex) o.k = cur;   // lands on this exercise slot in Daily Vitals
  return 'VFC1.' + b64url(JSON.stringify(o));
}
function showSummary(res){
  $('live').hidden = true; $('summary').hidden = false; $('setup').hidden = true; window.scrollTo(0, 0);
  const x = EX[prefs.ex], it = item(cur) && item(cur).x === prefs.ex ? item(cur) : null; $('sumEx').textContent = (it ? it.s + ' · ' : '') + x.n;
  $('revCard').hidden = true; $('revScore').innerHTML = ''; $('revNote').textContent = 'Score, replay and bar path from the set you just did. The video stays on this phone.';
  const card = $('sumCard');
  if (res.error) { card.innerHTML = '<p class="tip">' + esc(res.message || 'Couldn’t read the set.') + '</p>'; $('code').value = ''; $('copyBtn').disabled = true; nextLabel(); return; }
  $('copyBtn').disabled = !res.n;
  if (it && res.n) { it.done = Math.min(20, it.done + 1); prefs.plan = plan; savePrefs(); }
  let h = '<div class="row" style="justify-content:space-between;align-items:flex-end"><div class="big">' + res.n + '<small>rep' + (res.n === 1 ? '' : 's') + (res.per ? ' this side' : '') + '</small></div><div class="split">' + (res.n ? '<span class="g">' + res.nGood + ' full</span>' + (res.nSp ? '<span class="s">' + res.nSp + ' stretch partial</span>' : '') + (res.nPartial ? '<span class="p">' + res.nPartial + ' partial</span>' : '') : '<span class="n">No reps found</span>') + '</div></div>';
  if (it) h += '<p class="note">Set ' + it.done + ' of ' + it.sets + (it.lo ? ' · plan ' + it.lo + '–' + it.hi + ' reps' : '') + '</p>';
  h += chart(res);
  h += '<div class="chips">' + res.reps.map(p => '<span class="chip ' + repKind(p) + '"><b>' + p.i + '</b><small>' + (fmtVal(FormEngine.ruleFor(prefs.ex), p.ext) || (p.partial ? 'short' : 'full')) + '</small></span>').join('') + '</div>';
  const meta = {}; (res.meta || []).forEach(m => { meta[m.code] = m; });
  const order = { must:0, nice:1, flag:2, cue:3 }, by = {};
  res.reps.forEach(p => p.fails.concat(p.partial ? [] : p.spFails || [], p.flags, p.cues || []).forEach(c => (by[c] = by[c] || []).push(p.i)));
  const items = Object.keys(by).sort((a, b) => order[(meta[a] || {}).kind || 'cue'] - order[(meta[b] || {}).kind || 'cue']).map(c => {
    const m = meta[c] || { label:res.labels[c] || c, kind:'cue', ev:'low', src:[] }, on = ' on rep' + (by[c].length > 1 ? 's ' : ' ') + by[c].join(', ');
    const t = m.kind === 'must' ? ' missed' + on + ' (partial)' : m.kind === 'nice' ? ' missed' + on + '. Stretched end reached, so these still count' : on + (m.kind === 'cue' ? ' (plan cue)' : '');
    return '<li class="' + ({ must:'p', nice:'s', flag:'f', cue:'q' })[m.kind] + '"><i></i><span><b>' + esc(m.label) + '</b>' + t + '<small>' + evLine(m) + '</small></span></li>';
  });
  if (res.n && !items.length) items.push('<li><i></i><span><b>Every rep hit the standard.</b></span></li>');
  if (items.length) h += '<ul class="issues">' + items.join('') + '</ul>';
  res.warn.forEach(w => { h += '<p class="note">' + esc(w) + '</p>'; });
  h += '<p class="note">Phone-camera angles can be off by 10–15°, so compare reps with each other rather than trusting one number.</p>';
  card.innerHTML = h;
  $('code').value = res.n ? codeFor(res) : '';
  $('pasteWhere').textContent = it ? it.s + ' ' + x.n : x.n;
  $('copyStatus').textContent = '';
  nextLabel();
}
/* after the last planned set of an exercise, the main button moves on to the next one */
function nextLabel(){ const it = item(cur), nx = nextUndone(); $('nextBtn').textContent = it && it.done >= it.sets && nx ? 'Next exercise' : 'Next set'; }
$('copyBtn').addEventListener('click', () => {
  const t = $('code').value; if (!t) return;
  const done = ok => { $('copyStatus').textContent = ok ? 'Copied. Paste it in ' + (prefs.app === 'crew' ? 'Plate Crew' : 'Daily Vitals') + ' → Gym.' : 'Select the code above and copy it.'; };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(() => done(true), () => { $('code').select(); done(false); });
  else { $('code').select(); done(false); }
});
$('startBtn').addEventListener('click', start);
$('stopBtn').addEventListener('click', stop);
function toSetup(){ clip = null; revFor = 0; $('summary').hidden = true; $('setup').hidden = false; showEx(); renderPlan(); window.scrollTo(0, 0); }
$('nextBtn').addEventListener('click', () => {
  const it = item(cur), nx = nextUndone();
  if (it && it.done >= it.sets && nx) { choose(nx.x, nx.k); toSetup(); return; }   // new exercise: see the camera tip first
  toSetup(); start();
});
$('changeBtn').addEventListener('click', () => { toSetup(); openPicker(); });
document.addEventListener('visibilitychange', async () => { if (document.visibilityState === 'visible' && running && !wake) { try { wake = await navigator.wakeLock.request('screen'); } catch (e) {} } });

function boot(){
  if (!window.FormEngine || !window.EXERCISES) { setTimeout(boot, 50); return; }
  if (!EX[prefs.ex]) prefs.ex = 'hack';
  loadPlan(); nameApp(); showEx(); renderPlan(); syncSeg();
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { $('setupStatus').textContent = 'This browser can’t open the camera here. Open the page in Safari or Chrome.'; $('setupStatus').classList.add('err'); }
  if (window.tf) loadModel(() => {}).catch(() => {});   // start downloading early
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
boot();
window.__fc = { analyze:() => lastRes, track:() => track, plan:() => plan, cur:() => cur, summary:showSummary };
})();
