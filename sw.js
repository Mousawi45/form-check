/* Keeps the page, the model library and the 8 MB pose model on the phone, so the gym's signal doesn't matter. */
const CACHE = 'form-check-live-v8';
const CORE = ['./', 'index.html', 'pose-runtime.js', 'form-engine.js?v=8', 'exercises.js', 'app.js?v=8', 'pose-model.json', 'manifest.webmanifest',
  'live-worker.js?v=8', 'live-view.js?v=8', 'pose-worker.js?v=8', 'form-engine.js', 'review-engine.js', 'review-draw.js', 'review.html', 'review.js', 'review-engine.js?v=8', 'review-draw.js?v=8', 'pose-extract.js', 'set-review.js?v=8', 'set-review.css?v=8',
  'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js'];
/* Set Review's pose library and model are cached the first time they are used (the model is about 30 MB). */
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(CORE.map(u => c.add(new Request(u, { mode: u.startsWith('http') ? 'cors' : 'same-origin' })).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  // carry the big pose model over to the new version, so an update never downloads it again
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(async k => {
    try { const o = await caches.open(k), n = await caches.open(CACHE); for (const q of await o.keys()) if (/mediapipe/.test(q.url) && !(await n.match(q))) await n.put(q, await o.match(q)); } catch (x) {}
    return caches.delete(k);
  }))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  const same = u.origin === self.location.origin, lib = u.href.startsWith('https://cdn.jsdelivr.net/npm/@tensorflow/') || u.href.startsWith('https://cdn.jsdelivr.net/npm/@mediapipe/') || u.href.startsWith('https://storage.googleapis.com/mediapipe-models/');
  if (!same && !lib) return;
  // page shell: network first so updates arrive; everything else: cache first
  if (same && (u.pathname.endsWith('/') || u.pathname.endsWith('.html'))) {
    e.respondWith(fetch(e.request).then(r => { const cp = r.clone(); caches.open(CACHE).then(c => c.put(e.request, cp)); return r; }).catch(() => caches.match(e.request)));
    return;
  }
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(r => { if (r.ok) { const cp = r.clone(); caches.open(CACHE).then(c => c.put(e.request, cp)); } return r; })));
});
