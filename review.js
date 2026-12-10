/* Set Review page: pick or film a set → track every frame on the phone → scored, rep-by-rep replay with a coach panel,
   a shareable video of it, a result code for Daily Vitals, and a history of your reviews. */
import { extract } from './pose-extract.js';

const $ = id => document.getElementById(id);
const EX = {}; (window.EXERCISES || []).forEach(e => { EX[e.id] = e; });
const FE = window.FormEngine, RE = window.ReviewEngine, RD = window.ReviewDraw;
const LS = 'fc-review-prefs-v1', HIST = 'fc-review-history-v1';
const load = (k, d) => { try { return Object.assign({}, d, JSON.parse(localStorage.getItem(k) || 'null') || {}); } catch (e) { return Object.assign({}, d); } };
const loadArr = k => { try { const a = JSON.parse(localStorage.getItem(k) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const prefs = load(LS, { ex: 'pulldown', h: 180.5, model: 'heavy', style: 'panel' });
const EQN = { machine: 'Machine', cable: 'Cable', free: 'Free weight', bw: 'Bodyweight' };
const q = new URLSearchParams(location.search + (location.hash.startsWith('#') ? '&' + location.hash.slice(1) : ''));
if (q.get('ex') && EX[q.get('ex')]) prefs.ex = q.get('ex');
const slot = /^[a-z0-9_]{1,24}$/i.test(q.get('k') || '') ? q.get('k') : null;
let A = null, video = $('src'), abortCtl = null, dpr = Math.min(3, window.devicePixelRatio || 1);

/* ---------- setup ---------- */
function supported(id) { const r = FE.ruleFor(id); return r && !r.none; }
function fillSelect() {
  const groups = {};
  window.EXERCISES.forEach(e => { if (!supported(e.id)) return; (groups[e.g] = groups[e.g] || []).push(e); });
  $('exSel').innerHTML = Object.keys(groups).map(g => '<optgroup label="' + esc(g) + '">' + groups[g].map(e => '<option value="' + e.id + '">' + esc(e.n) + '</option>').join('') + '</optgroup>').join('');
  if (!supported(prefs.ex)) prefs.ex = 'pulldown';
  $('exSel').value = prefs.ex;
}
function showTip() {
  const id = prefs.ex, rule = FE.ruleFor(id), fam = RE.FAM[id];
  let t = FE.tipFor(rule);
  if (fam === 'vpull') t = 'Film from the side (lean, elbow angle, bar to chest) or straight from behind (grip width, both arms even, shoulders down). Phone about chest height, 2–3 m away, the whole bar in frame.';
  $('exTip').textContent = t + ' Start filming a second before the first rep and stop after the last.';
  renderHistory();
}
function syncSeg() { document.querySelectorAll('[data-m]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.m === prefs.model))); }
$('exSel').addEventListener('change', () => { prefs.ex = $('exSel').value; save(LS, prefs); showTip(); });
$('hIn').addEventListener('change', () => { const v = parseFloat($('hIn').value); if (v >= 120 && v <= 230) { prefs.h = v; save(LS, prefs); } else $('hIn').value = prefs.h; });
document.querySelectorAll('[data-m]').forEach(b => b.addEventListener('click', () => { prefs.model = b.dataset.m; save(LS, prefs); syncSeg(); }));
['pickIn', 'camIn'].forEach(id => $(id).addEventListener('change', e => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) run(f); }));

function renderHistory() {
  const all = loadArr(HIST), mine = all.filter(h => h.ex === prefs.ex);
  $('histCard').hidden = !mine.length;
  if (!mine.length) return;
  const last = mine.slice(-8);
  const peaks = last.map(h => h.score || 0), mx = Math.max(100, ...peaks);
  $('trend').innerHTML = last.map(h => '<i style="height:' + Math.max(6, Math.round((h.score || 0) / mx * 100)) + '%" title="' + (h.score || 0) + '"></i>').join('');
  $('histNote').textContent = mine.length + ' set' + (mine.length === 1 ? '' : 's') + ' · set score';
  $('histList').innerHTML = mine.slice(-6).reverse().map(h => {
    const d = new Date(h.t), when = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    return '<li><b>' + (h.score == null ? '–' : h.score) + '</b><span>' + h.n + ' reps · peak ' + (h.peak ? h.peak.toFixed(2) + ' m/s' : '–') + (h.fix ? '<br><small>Fix: ' + esc(h.fix) + '</small>' : '<br><small>No faults</small>') + '</span><small>' + when + '</small></li>';
  }).join('');
}

/* ---------- reading the clip ---------- */
const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28], [27, 31], [28, 32]];
function preview(p) {
  const c = $('workOv'), ctx = c.getContext('2d');
  if (c.width !== video.videoWidth) { c.width = video.videoWidth; c.height = video.videoHeight; }
  ctx.clearRect(0, 0, c.width, c.height);
  if (!p) return;
  const lw = Math.max(3, c.width / 180);
  ctx.strokeStyle = '#B6F03A'; ctx.lineWidth = lw; ctx.lineCap = 'round';
  BONES.forEach(([a, b]) => { if (p[a * 4 + 3] < 0.4 || p[b * 4 + 3] < 0.4) return; ctx.beginPath(); ctx.moveTo(p[a * 4], p[a * 4 + 1]); ctx.lineTo(p[b * 4], p[b * 4 + 1]); ctx.stroke(); });
  ctx.fillStyle = '#fff'; [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28].forEach(j => { if (p[j * 4 + 3] < 0.4) return; ctx.beginPath(); ctx.arc(p[j * 4], p[j * 4 + 1], lw * 1.1, 0, 7); ctx.fill(); });
}
function show(id) {
  ['setup', 'work', 'review'].forEach(s => { $(s).hidden = s !== id; }); window.scrollTo(0, 0);
  // the clip sits in the tracking view while it is read, and in an invisible holder otherwise (it must stay rendered)
  const home = id === 'work' ? document.querySelector('#work .stagebox') : $('ghost');
  if (video.parentNode !== home) home.insertBefore(video, home.firstChild);
}
function fail(msg) { show('setup'); $('setupStatus').textContent = msg; $('setupStatus').classList.add('err'); }

async function run(file) {
  $('setupStatus').textContent = ''; $('setupStatus').classList.remove('err');
  const ex = prefs.ex, h = prefs.h;
  show('work'); $('workEx').textContent = EX[ex].n; $('workBar').style.width = '0%'; $('workMsg').textContent = 'Opening the clip…';
  if (video.src) URL.revokeObjectURL(video.src);
  video.src = URL.createObjectURL(file);
  try {
    await new Promise((res, rej) => { video.onloadeddata = res; video.onerror = () => rej(new Error('This video can’t be played in the browser. Try a clip from your camera app (MP4).')); setTimeout(() => rej(new Error('The clip took too long to open.')), 20000); });
  } catch (e) { fail(e.message); return; }
  if (video.duration > 120) { fail('That clip is over 2 minutes. Trim it to the one set (about 10–60 seconds) and try again.'); return; }
  abortCtl = new AbortController();
  const t0 = performance.now();
  let raw = null;
  const opts = kind => ({ kind, signal: abortCtl.signal, onMsg: m => { $('workMsg').textContent = m; }, onFrame: (t, p) => preview(p),
    onProgress: (f, info) => { $('workBar').style.width = Math.round(f * 100) + '%'; const el = (performance.now() - t0) / 1000, left = f > 0.05 ? el / f - el : null; $('workMsg').textContent = 'Tracking your body, frame by frame… ' + Math.round(f * 100) + '%' + (left != null ? ' · about ' + Math.max(1, Math.round(left)) + ' s left' : ''); } });
  try { raw = await extract(video, opts(prefs.model)); }
  catch (e) {
    if (e && e.name === 'AbortError') { show('setup'); return; }
    if (prefs.model === 'heavy') { try { $('workMsg').textContent = 'Switching to the faster model…'; raw = await extract(video, opts('full')); } catch (e2) { fail('Tracking didn’t start: ' + (e2 && e2.message || e2) + '. Check your connection the first time (the model downloads once).'); return; } }
    else { fail('Tracking didn’t start: ' + (e && e.message || e) + '.'); return; }
  }
  $('workMsg').textContent = 'Scoring the reps…';
  await new Promise(r => setTimeout(r, 30));
  let res;
  try { res = RE.analyze(raw, ex, { heightCm: h }); } catch (e) { console.error(e); fail('Something went wrong while scoring this clip.'); return; }
  if (res.error) { fail(res.message || 'Couldn’t read the set from this clip.'); return; }
  A = res; A.exId = ex; A.title = EX[ex].n; A.raw = raw;
  record();
  openReview();
}
$('cancelBtn').addEventListener('click', () => { if (abortCtl) abortCtl.abort(); show('setup'); });

/* ---------- the review ---------- */
let vcan = $('vcan'), vctx = vcan.getContext('2d'), pcan = $('panel'), pctx = pcan.getContext('2d'), hits = [], playing = false, rates = [1, 0.5, 0.25], rateI = 0, lastI = -1;
function layout() {
  const W = Math.min(document.documentElement.clientWidth, 560), aspect = A.w / A.h;
  const H = Math.round(Math.min(W / aspect, window.innerHeight * 0.5, W * 1.25));
  vcan.style.width = W + 'px'; vcan.style.height = H + 'px'; vcan.width = Math.round(W * dpr); vcan.height = Math.round(H * dpr);
  $('ctrl').style.top = H + 'px';
  const pw = Math.min(document.documentElement.clientWidth, 480), units = Math.ceil(RD.panelHeight(A));
  pcan.style.width = pw + 'px'; pcan.style.height = Math.round(units * pw / 400) + 'px';
  pcan.width = Math.round(pw * dpr); pcan.height = Math.round(units * pw / 400 * dpr);
}
function paint(t, force) {
  const i = Math.round((t - A.t0) * 30);
  vctx.fillStyle = '#000'; vctx.fillRect(0, 0, vcan.width, vcan.height);
  RD.drawVideo(vctx, A, video, { x: 0, y: 0, w: vcan.width, h: vcan.height }, t, { fit: 'contain', k: dpr });
  if (i !== lastI || force) {
    lastI = i;
    const g = pctx.createLinearGradient(0, 0, 0, pcan.height); g.addColorStop(0, '#201D44'); g.addColorStop(1, '#14132A');
    pctx.fillStyle = g; pctx.fillRect(0, 0, pcan.width, pcan.height);
    const r = RD.drawPanel(pctx, A, 0, 0, pcan.width / 400, t, { title: A.title });
    hits = r.hits;
  }
  if (!$('scrub').matches(':active')) $('scrub').value = Math.round(t / (video.duration || 1) * 1000);
}
function loop(now, md) { if (!playing) return; paint(md ? md.mediaTime : video.currentTime); video.requestVideoFrameCallback(loop); }
function setPlay(on) {
  playing = on;
  $('playBtn').innerHTML = on ? '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>' : '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z"/></svg>';
  $('playBtn').setAttribute('aria-label', on ? 'Pause' : 'Play');
  if (on) { if (video.ended || video.currentTime >= video.duration - 0.05) video.currentTime = 0; video.playbackRate = rates[rateI]; video.play().catch(() => setPlay(false)); video.requestVideoFrameCallback(loop); }
  else { video.pause(); paint(video.currentTime, true); }
}
function seek(t) { video.currentTime = Math.max(0, Math.min(video.duration - 0.01, t)); }
video.addEventListener('seeked', () => { if (!playing && !$('review').hidden) paint(video.currentTime, true); });
video.addEventListener('ended', () => { if (!$('review').hidden && !exporting) setPlay(false); });
$('playBtn').addEventListener('click', () => setPlay(!playing));
vcan.addEventListener('click', () => setPlay(!playing));
$('rateBtn').addEventListener('click', () => { rateI = (rateI + 1) % rates.length; $('rateBtn').textContent = rates[rateI] === 1 ? '1×' : rates[rateI] === 0.5 ? '½×' : '¼×'; video.playbackRate = rates[rateI]; });
$('scrub').addEventListener('input', () => { if (playing) setPlay(false); seek($('scrub').value / 1000 * video.duration); });
function repJump(dir) {
  if (playing) setPlay(false);
  const i = Math.round((video.currentTime - A.t0) * 30), cur = A.repAt(i);
  let idx = cur ? cur.i - 1 : 0;
  if (dir < 0 && cur && i > cur.c0 + 6) idx = cur.i - 1; else idx = Math.max(0, Math.min(A.reps.length - 1, idx + dir));
  const r = A.reps[idx]; if (r) seek(A.t0 + Math.max(r.a, r.c0 - 8) / 30);
}
$('prevRep').addEventListener('click', () => repJump(-1));
$('nextRep').addEventListener('click', () => repJump(1));
pcan.addEventListener('click', e => {
  const b = pcan.getBoundingClientRect(), x = (e.clientX - b.left) * pcan.width / b.width, y = (e.clientY - b.top) * pcan.height / b.height;
  const h = hits.find(z => x >= z.x && x <= z.x + z.w && y >= z.y && y <= z.y + z.h);
  if (h) { if (playing) setPlay(false); const r = A.reps[h.rep - 1]; seek(A.t0 + Math.max(r.a, r.c0 - 8) / 30); }
});
window.addEventListener('resize', () => { if (A && !$('review').hidden) { layout(); paint(video.currentTime, true); } });

function openReview() {
  show('review'); setPlay(false); layout();
  video.currentTime = 0; paint(0, true);
  renderSummary();
  $('code').value = codeFor(); $('copyStatus').textContent = '';
}

function renderSummary() {
  const f1 = v => Math.round(v * 10) / 10;
  const reps = A.reps;
  let h = '<div class="row" style="justify-content:space-between;align-items:flex-end"><div class="big"><b>' + (A.score == null ? '–' : A.score) + '</b><small>/100 set score</small></div><span class="eyebrow">' + reps.length + ' rep' + (reps.length === 1 ? '' : 's') + '</span></div>';
  h += '<div class="chips">' + reps.map(r => '<span class="chip ' + (r.verdict === 'partial' ? 'p' : r.verdict === 'stretch partial' ? 's' : '') + '"><b>' + r.score + '</b>' + (r.verdict === 'full' ? 'rep ' + r.i : r.verdict) + '</span>').join('') + '</div>';
  const peaks = reps.map(r => r.peak).filter(isFinite);
  if (peaks.length) h += '<p class="note">Peak speed ' + Math.min(...peaks).toFixed(2) + '–' + Math.max(...peaks).toFixed(2) + ' m/s' + (A.vLoss != null && reps.length > 2 ? ' · last rep ' + Math.round(A.vLoss * 100) + '% slower than your fastest' : '') + '.</p>';
  h += '<div class="tiles">' + [['Peak speed', A.peakAll != null ? A.peakAll.toFixed(2) : '–', 'm/s'], ['Time under tension', A.tut != null ? Math.round(A.tut) : '–', 's']]
    .map(t => '<div class="tile"><small>' + t[0] + '</small><b>' + t[1] + '<i>' + t[2] + '</i></b></div>').join('') + '</div>';
  const roms = reps.map(r => r.rom).filter(isFinite), mx = Math.max(1, ...roms), med = roms.length ? roms.slice().sort((a, b) => a - b)[roms.length >> 1] : 0;
  if (roms.length) h += '<div class="row" style="justify-content:space-between"><span class="eyebrow">Range of motion</span><span class="note">' + (A.romUnit === '°' ? 'degrees' : A.romUnit || 'range') + ' per rep</span></div><div class="rom">' +
    reps.map(r => { const c = r.verdict === 'partial' ? 'p' : r.verdict === 'stretch partial' || r.rom < med * 0.88 ? 's' : ''; return '<div>' + (isFinite(r.rom) ? Math.round(r.rom) : '–') + '<span class="' + c + '" style="height:' + Math.max(4, Math.round((r.rom || 0) / mx * 80)) + 'px"></span>' + r.i + '</div>'; }).join('') + '</div>';
  if (A.notes && A.notes.length) h += '<span class="eyebrow">Coach notes</span><ul class="notes">' + A.notes.map(n => '<li class="' + n.kind + '"><i>' + (n.kind === 'good' ? '✓' : n.kind === 'info' ? 'i' : '!') + '</i><span><b>' + esc(n.title) + '</b>' + esc(n.text) + '</span></li>').join('') + '</ul>';
  const notes = [];
  notes.push('Seen from the ' + (A.view === 'oblique' ? 'side, at an angle' : A.view) + (A.view === 'side' || A.view === 'oblique' ? ' (your ' + A.side + ' side nearest the camera)' : '') + '. Tracked ' + Math.round(A.coverage * 100) + '% of the clip.');
  if (A.cal && A.cal.ok) notes.push(A.cal.text);
  A.warn.forEach(w => notes.push(w));
  notes.push('Angles from one phone camera can be off by 10–15°, so compare reps with each other rather than trusting one number. Checks marked “not seen” were hidden from the camera and aren’t scored.');
  h += notes.map(n => '<p class="note">' + esc(n) + '</p>').join('');
  $('sumCard').innerHTML = h;
}

/* ---------- history and Daily Vitals ---------- */
function record() {
  const all = loadArr(HIST), peaks = A.reps.map(r => r.peak).filter(isFinite);
  all.push({ t: Date.now(), ex: A.exId, n: A.reps.length, score: A.score, reps: A.reps.map(r => r.score), peak: peaks.length ? peaks.reduce((a, b) => a + b, 0) / peaks.length : null, vloss: A.vLoss, fix: A.fixes[0] ? A.fixes[0].fix : null, view: A.view });
  save(HIST, all.slice(-120));
}
function b64url(s) { return btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function codeFor() {
  const d = new Date(), ymd = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const r1 = v => v == null || !isFinite(v) ? null : Math.round(v * 10) / 10;
  const known = {}; FE.metaFor(A.exId).forEach(m => { known[m.code] = m.kind; });
  const MAP = { chest: 'pull', lock: 'lockout', ecc: 'tempo' };
  const reps = A.reps.map(r => {
    const f = r.fe || {}, o = { e: r1(f.ext), o: r1(f.other), c: r1(r.tEcc), h: r1(r.tHold), a: [], s: [], f: [], q: [] };
    if (A.profile.generic) { o.a = f.fails || []; o.s = f.spFails || []; o.f = f.flags || []; o.q = f.cues || []; return o; }
    r.checks.forEach(c => {
      const code = MAP[c.id] || c.id; if (!known[code] || c.status === 'na' || c.status === 'good' || c.status === 'info') return;
      if (c.must && c.status === 'fault') o.a.push(code);
      else if (c.nice && c.status === 'fault') o.s.push(code);
      else if (known[code] === 'flag' && c.status === 'fault') o.f.push(code);
      else if (known[code] === 'cue') o.q.push(code);
    });
    return o;
  });
  const o = { x: A.exId, d: ymd, t: Date.now(), cov: Math.round(A.coverage * 100) / 100, w: A.warn.slice(0, 3), r: reps, src: 'review', sc: A.score };
  if (slot) o.k = slot;
  return 'VFC1.' + b64url(JSON.stringify(o));
}
$('copyBtn').addEventListener('click', () => {
  const t = $('code').value; if (!t) return;
  const done = ok => { $('copyStatus').textContent = ok ? 'Copied. Paste it in Daily Vitals → Gym.' : 'Select the code above and copy it.'; };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(() => done(true), () => { $('code').select(); done(false); });
  else { $('code').select(); done(false); }
});
$('againBtn').addEventListener('click', () => { setPlay(false); show('setup'); renderHistory(); });

/* ---------- saving the video ---------- */
let exporting = false, outFile = null;
function pickMime() {
  const c = ['video/mp4;codecs=avc1.640028', 'video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  return c.find(m => window.MediaRecorder && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) || '';
}
async function exportVideo() {
  if (exporting) return;
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) { alert('This browser can’t record video. Try Chrome.'); return; }
  setPlay(false); exporting = true; outFile = null;
  const full = prefs.style === 'full', opt = { title: A.title, eq: EQN[(EX[A.exId] || {}).eq] || '' };
  const W = 1080, H = full ? 1920 : Math.max(1350, Math.ceil((RD.panelHeight(A) + 24) / 2) * 2);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const ctx = cv.getContext('2d');
  const prev = $('savePrev'), pctx2 = prev.getContext('2d'); prev.width = 360; prev.height = Math.round(360 * H / W);
  $('saveSheet').hidden = false; $('saveDone').hidden = true; $('saveBar').style.width = '0%'; $('saveTitle').textContent = 'Making your video'; $('saveMsg').textContent = 'Rendering at normal speed…';
  const mime = pickMime(), stream = cv.captureStream(30), chunks = [];
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 8e6 } : { videoBitsPerSecond: 8e6 });
  rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
  const stopped = new Promise(r => { rec.onstop = r; });
  video.pause(); video.playbackRate = 1;
  await new Promise(r => { video.addEventListener('seeked', r, { once: true }); video.currentTime = 0; });
  const draw = t => { if (full) RD.hud(ctx, A, video, W, H, t, opt); else RD.composite(ctx, A, video, W, H, t, opt); pctx2.drawImage(cv, 0, 0, prev.width, prev.height); $('saveBar').style.width = Math.round(t / video.duration * 92) + '%'; };
  draw(0); rec.start(500);
  await new Promise(res => {
    const cb = (now, md) => { if (!exporting) { res(); return; } draw(md.mediaTime); if (video.ended || md.mediaTime >= video.duration - 0.03) { res(); return; } video.requestVideoFrameCallback(cb); };
    video.addEventListener('ended', () => setTimeout(res, 100), { once: true });
    video.requestVideoFrameCallback(cb); video.play().catch(res);
  });
  draw(video.duration); await new Promise(r => setTimeout(r, 300));
  // the set summary slides up over the last frame and holds for a few seconds
  $('saveMsg').textContent = 'Adding the set summary…';
  await new Promise(res => {
    const t0 = performance.now(), len = 5200;
    const step = () => { if (!exporting) { res(); return; } const el = performance.now() - t0; RD.summaryCard(ctx, A, video, W, H, el / 600, opt); pctx2.drawImage(cv, 0, 0, prev.width, prev.height); $('saveBar').style.width = Math.round(92 + 8 * el / len) + '%'; if (el >= len) res(); else requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
  rec.stop(); await stopped; video.pause();
  if (!exporting) return;
  exporting = false;
  const type = (rec.mimeType || mime || 'video/webm').split(';')[0], ext = type.includes('mp4') ? 'mp4' : 'webm';
  const d = new Date(), ymd = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const name = 'Set review ' + A.title.replace(/[^A-Za-z0-9 -]/g, '') + ' ' + ymd + (full ? ' full screen' : '') + '.' + ext;
  outFile = new File(chunks, name, { type });
  const url = URL.createObjectURL(outFile);
  $('dlLink').href = url; $('dlLink').download = name;
  $('saveBar').style.width = '100%'; $('saveTitle').textContent = 'Your video is ready';
  $('saveMsg').textContent = (outFile.size / 1048576).toFixed(1) + ' MB · ' + ext.toUpperCase();
  $('shareBtn').hidden = !(navigator.canShare && navigator.canShare({ files: [outFile] }));
  $('saveDone').hidden = false;
  window.__lastExport = { name, size: outFile.size, type };
}
$('saveBtn').addEventListener('click', exportVideo);
function syncStyle() {
  document.querySelectorAll('[data-style]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.style === prefs.style)));
  $('styleNote').textContent = prefs.style === 'full' ? 'Full-screen phone video (9:16): the lift fills the frame with a live dashboard, then the set summary. Ready for a story or status.' : 'The replay with the coach panel beside the lift, then the set summary. Ready to share.';
}
document.querySelectorAll('[data-style]').forEach(b => b.addEventListener('click', () => { prefs.style = b.dataset.style; save(LS, prefs); syncStyle(); }));
syncStyle();
$('shareBtn').addEventListener('click', () => { if (outFile) navigator.share({ files: [outFile], title: 'Set review · ' + A.title }).catch(() => {}); });
$('saveClose').addEventListener('click', () => { exporting = false; $('saveSheet').hidden = true; video.pause(); paint(video.currentTime, true); });

/* ---------- boot ---------- */
fillSelect(); syncSeg(); $('hIn').value = prefs.h; showTip();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
// test hook: analyse a ready-made pose track for a clip (used to check the page without re-tracking)
window.__review = {
  async fromPoses(videoUrl, raw, ex, h) {
    prefs.ex = ex || prefs.ex; video.src = URL.createObjectURL(await (await fetch(videoUrl)).blob());   // a blob, like a picked file (seekable)
    await new Promise(r => { video.onloadeddata = r; });
    raw.frames.forEach(f => { if (f.p && !(f.p instanceof Float32Array)) f.p = Float32Array.from(f.p); });
    A = RE.analyze(raw, prefs.ex, { heightCm: h || prefs.h }); if (A.error) return A;
    A.exId = prefs.ex; A.title = EX[prefs.ex].n; record(); openReview(); return { ok: true, n: A.reps.length, score: A.score };
  },
  run, seek: t => { seek(t); }, A: () => A, paint: t => paint(t, true), exportVideo
};
