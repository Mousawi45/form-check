/* Pose extraction for Set Review: runs MediaPipe Pose Landmarker on every frame of a clip, on the phone.
   The clip plays (muted, slowed down as far as the phone needs) and each presented frame is tracked,
   so nothing leaves the device. Output: { w, h, duration, frames:[{ t, p:Float32Array(33*4) | null }] }
   with p = x, y (video pixels), z (pixels, relative depth), visibility for each of the 33 landmarks. */
const MP_VER = '1.3.0';
export const MP_BASE = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@' + MP_VER;
export const MODELS = {
  heavy: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/latest/pose_landmarker_heavy.task',
  full: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task'
};
const made = {};
let modP = null;

export async function getLandmarker(kind, onMsg) {
  if (made[kind]) return made[kind];
  onMsg && onMsg('Loading the pose model…');
  if (!modP) modP = import(MP_BASE + '/vision_bundle.mjs');
  const mod = await modP;
  const files = await mod.FilesetResolver.forVisionTasks(MP_BASE + '/wasm');
  const opts = delegate => ({
    baseOptions: { modelAssetPath: MODELS[kind], delegate },
    runningMode: 'VIDEO', numPoses: 1,   // with more than one, the library turns off its own smoothing and the joints jitter
   
    minPoseDetectionConfidence: 0.4, minPosePresenceConfidence: 0.4, minTrackingConfidence: 0.5,
    outputSegmentationMasks: false
  });
  let lm = null, delegate = 'GPU';
  try { lm = await mod.PoseLandmarker.createFromOptions(files, opts('GPU')); }
  catch (e) { delegate = 'CPU'; lm = await mod.PoseLandmarker.createFromOptions(files, opts('CPU')); }
  made[kind] = { lm, delegate };
  return made[kind];
}

function box(p) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (let i = 0; i < 33; i++) {
    if (p[i * 4 + 3] < 0.3) continue;
    const x = p[i * 4], y = p[i * 4 + 1];
    if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y;
  }
  return x1 > x0 ? [x0, y0, x1, y1] : null;
}
function iou(a, b) {
  const x0 = Math.max(a[0], b[0]), y0 = Math.max(a[1], b[1]), x1 = Math.min(a[2], b[2]), y1 = Math.min(a[3], b[3]);
  const i = Math.max(0, x1 - x0) * Math.max(0, y1 - y0), u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i;
  return u > 0 ? i / u : 0;
}

/* Picks the lifter: at first the biggest, most central person; then whoever overlaps the last box most,
   so someone walking past can't take over. */
function chooser(w, h) {
  let prev = null;
  return function (poses) {
    if (!poses.length) return null;
    const cand = poses.map(p => ({ p, b: box(p) })).filter(c => c.b);
    if (!cand.length) return null;
    let best = null, bs = -1;
    for (const c of cand) {
      const area = (c.b[2] - c.b[0]) * (c.b[3] - c.b[1]) / (w * h);
      const cx = (c.b[0] + c.b[2]) / 2 / w, cy = (c.b[1] + c.b[3]) / 2 / h;
      let s = prev ? iou(prev, c.b) * 3 + area * 0.5 : area * (1.2 - Math.hypot(cx - 0.5, cy - 0.5));
      if (s > bs) { bs = s; best = c; }
    }
    if (prev && iou(prev, best.b) < 0.05 && cand.length > 1) return null;   // lost the lifter for this frame
    prev = best.b;
    return best.p;
  };
}

/* Tracks a clip that is already loaded in `video`. onFrame(t, p) is called for a live preview,
   onProgress(fraction, info) for the progress bar. Resolves with the pose track. */
let tsBase = 0;   // the tracker's clock has to keep moving forward from one clip to the next
export async function extract(video, { kind = 'heavy', onMsg, onFrame, onProgress, signal } = {}) {
  const { lm, delegate } = await getLandmarker(kind, onMsg);
  const w = video.videoWidth, h = video.videoHeight, dur = video.duration;
  if (!w || !h || !isFinite(dur)) throw new Error('The clip could not be opened.');
  video.muted = true; video.playsInline = true; video.loop = false;
  video.pause();
  if (video.currentTime > 0.01) { video.currentTime = 0; await new Promise(r => video.addEventListener('seeked', r, { once: true })); }
  const pick = chooser(w, h);
  const frames = [];
  // Starts by holding the clip still for each frame (nothing can be skipped) while it times the model;
  // a fast phone then lets the clip play at the speed it can keep up with, and drops back to holding
  // the moment a frame would be missed.
  const base = tsBase; let lastTs = base - 1, lastPres = -1, dropped = 0, presented = 0, infAvg = 0, n = 0, mode = 'hold', rate = 1;
  video.playbackRate = 1;
  onMsg && onMsg('Tracking your body, frame by frame…');
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = () => {
      if (done) return; done = true;
      video.pause(); video.playbackRate = 1;
      resolve({ w, h, duration: dur, delegate, kind, frames, dropped, presented, mode });
    };
    const fail = e => { if (done) return; done = true; video.pause(); video.playbackRate = 1; reject(e); };
    if (signal) signal.addEventListener('abort', () => fail(new DOMException('Stopped', 'AbortError')), { once: true });
    const cb = (now, md) => {
      if (done) return;
      try {
        const t = md.mediaTime;
        if (mode === 'hold') video.pause();
        if (lastPres >= 0) { const gap = md.presentedFrames - lastPres; if (gap > 1) { dropped += gap - 1; if (mode === 'flow') { mode = 'hold'; rate = 1; video.playbackRate = 1; video.pause(); } } presented += Math.max(1, gap); } else presented = 1;
        lastPres = md.presentedFrames;
        const ts = Math.max(lastTs + 1, base + Math.round(t * 1000)); lastTs = ts; tsBase = ts + 2000;
        const t0 = performance.now();
        const res = lm.detectForVideo(video, ts);
        const inf = performance.now() - t0; n++;
        infAvg = n === 1 ? inf : infAvg * 0.8 + inf * 0.2;
        const poses = (res.landmarks || []).map(L => {
          const p = new Float32Array(132);
          for (let i = 0; i < 33; i++) { const q = L[i]; p[i * 4] = q.x * w; p[i * 4 + 1] = q.y * h; p[i * 4 + 2] = q.z * w; p[i * 4 + 3] = q.visibility == null ? 1 : q.visibility; }
          return p;
        });
        if (res.close) try { res.close(); } catch (e) {}
        const p = pick(poses);
        frames.push({ t, p });
        onFrame && onFrame(t, p);
        if (mode === 'hold' && n === 12 && dropped === 0) {
          const r = (1000 / 30) / (infAvg * 1.8);
          if (r >= 0.25) { mode = 'flow'; rate = Math.min(1, r); video.playbackRate = rate; }
        }
        onProgress && onProgress(Math.min(1, t / dur), { rate, delegate, inf: infAvg, dropped, mode });
        if (video.ended || t >= dur - 0.02) { finish(); return; }
        video.requestVideoFrameCallback(cb);
        if (video.paused) { const pp = video.play(); if (pp && pp.catch) pp.catch(() => {}); }
      } catch (e) { fail(e); }
    };
    video.addEventListener('ended', () => setTimeout(finish, 120), { once: true });
    video.requestVideoFrameCallback(cb);
    const p = video.play();
    if (p && p.catch) p.catch(fail);
  });
}
