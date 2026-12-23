/* The 33-point tracker, off the page's main thread so the picture never waits for it. */
const MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/latest/pose_landmarker_heavy.task', MP = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0';
let lm = null, last = 0;
self.onmessage = async e => {
  const m = e.data;
  if (m.load) { try { await load(); postMessage({ ready:true }); } catch (x) { postMessage({ fail:String(x && x.message || x) }); } return; }
  if (!lm || !m.bmp) return;
  const a = performance.now(); let p = null, bad = null;
  try {
    const w = m.w, h = m.h, res = lm.detectForVideo(m.bmp, last = Math.max(last + 1, Math.round(m.t))), L = res.landmarks && res.landmarks[0];
    if (L) { p = new Float32Array(132); for (let i = 0; i < 33; i++) { const q = L[i]; p[i * 4] = m.x + q.x * w; p[i * 4 + 1] = m.y + q.y * h; p[i * 4 + 2] = q.z * w; p[i * 4 + 3] = q.visibility == null ? 1 : q.visibility; } }
    if (res.close) res.close();
  } catch (x) { bad = String(x && x.message || x); }
  m.bmp.close(); postMessage({ t:m.t, p, ms:performance.now() - a, bad });
};
async function load(){
  if (lm) return;
  const libP = import(MP + '/vision_bundle.mjs'); libP.catch(() => {});
  const r = await fetch(MODEL); if (!r.ok) throw new Error('model');
  const total = 30664242, rd = r.body.getReader(), parts = []; let got = 0, said = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; if (got - said > 5e5) { said = got; postMessage({ msg:'Downloading the coach, ' + Math.round(got / 1e6) + ' of ' + Math.round(total / 1e6) + ' MB. Only the first time.' }); } }
  const bytes = new Uint8Array(got); let at = 0; parts.forEach(q => { bytes.set(q, at); at += q.length; });
  postMessage({ msg:'Starting the coach…' });
  const mod = await libP, files = await mod.FilesetResolver.forVisionTasks(MP + '/wasm');
  const make = d => mod.PoseLandmarker.createFromOptions(files, { baseOptions:{ modelAssetBuffer:bytes.slice(), delegate:d }, canvas:new OffscreenCanvas(1, 1), runningMode:'VIDEO', numPoses:1, minPoseDetectionConfidence:.4, minPosePresenceConfidence:.4, minTrackingConfidence:.5 });
  try { lm = await make('GPU'); } catch (x) { lm = await make('CPU'); }
}
