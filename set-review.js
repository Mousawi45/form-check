/* Set Review overlay: the same scored review as the Gym tab in Plate Crew, used by Form Check Live.
   Generated from Plate Crew's source; the page supplies the model download and the file saving. */
(()=>{
'use strict';
const plain=v=>JSON.parse(JSON.stringify(v)), clampN=(x,a,b)=>Math.max(a,Math.min(b,x));
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dayK=()=>{ const d=new Date(); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); };
const Crew={canPost:()=>false,post:()=>Promise.reject()};
const MODEL='https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/latest/pose_landmarker_heavy.task', MP='https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0';
window.SetReviewHost={
  basic:'Keep the live result',
  async model(signal,say){
    say('Getting the coach ready','Loading the tracking model.',0);
    const libP=import(MP+'/vision_bundle.mjs'); libP.catch(()=>{});
    const r=await fetch(MODEL,{signal}); if(!r.ok) throw new Error('model');
    const total=30664242, rd=r.body.getReader(), parts=[]; let got=0;
    for(;;){ const {done,value}=await rd.read(); if(done) break; parts.push(value); got+=value.length; say('Getting the coach ready','Downloading the tracking model, '+Math.round(got/1e6)+' of '+Math.round(total/1e6)+' MB. This happens once on each phone.',Math.min(1,got/total)); }
    const bytes=new Uint8Array(got); let at=0; parts.forEach(p=>{ bytes.set(p,at); at+=p.length; });
    say('Getting the coach ready','Starting the tracking model.',1);
    const mod=await libP, files=await mod.FilesetResolver.forVisionTasks(MP+'/wasm');
    const make=d=>mod.PoseLandmarker.createFromOptions(files,{baseOptions:{modelAssetBuffer:bytes.slice(),delegate:d},runningMode:'VIDEO',numPoses:1,minPoseDetectionConfidence:.4,minPosePresenceConfidence:.4,minTrackingConfidence:.5});
    try{ return await make('GPU'); }catch(e){ return await make('CPU'); }
  },
  async save(name,blob){
    const file=new File([blob],name,{type:blob.type});
    if(/Mobi|Android|iPhone|iPad/.test(navigator.userAgent)&&navigator.canShare&&navigator.canShare({files:[file]})){ try{ await navigator.share({files:[file]}); return; }catch(e){ if(e&&e.name==='AbortError') throw {code:'cancelled'}; } }
    const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=name; document.body.append(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(a.href),60000);
  }
};
/* ---------- set review ----------
   A filmed set, tracked on the phone and scored rep by rep. The gym tab opens this with a clip and gets the
   result back; the clip itself never leaves the device. The pose model ships as this page's own files. */
const SetReview=(()=>{
  const RE=window.ReviewEngine, RD=window.ReviewDraw, FE=window.FormEngine;
  const VER='1.3.0', LIB='https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@'+VER;
  const PARTS=['runtime','heavy-1','heavy-2','heavy-3','heavy-4'], BYTES=[5668281,10221449,10221449,10221449,10221441], ALL=BYTES.reduce((a,b)=>a+b,0);
  const HOST=window.SetReviewHost||{};   // the live page brings its own model download and file saving
  const $=s=>el.querySelector(s), isN=v=>typeof v==='number'&&isFinite(v);
  const colOf=s=>s==null?'var(--c2)':s>=85?'var(--g)':s>=70?'var(--m)':'var(--b)';
  const I={x:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    play:'<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.500v15l13-7.500z"/></svg>',pause:'<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>',
    prev:'<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5 5h3v14H5zM20 5v14L9 12z"/></svg>',next:'<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16 5h3v14h-3zM4 5l11 7-11 7z"/></svg>'};
  let el=null, job=null, A=null, video=null, url='', playing=false, tab='s', rate=1, lastI=-1, ctl=null, lm=null, lmP=null, saving=false, still=false, back=null, touched=false;

  const can=()=>!!(RE&&RD&&window.WebAssembly&&window.DecompressionStream&&HTMLVideoElement.prototype.requestVideoFrameCallback);
  const supports=ex=>{ const r=FE.ruleFor(ex); return !!(r&&!r.none); };

  /* ----- the pose model: downloaded the first time, then kept on this device ----- */
  const store=mode=>new Promise(res=>{ try{ const q=indexedDB.open('crew-pose',1); q.onupgradeneeded=()=>q.result.createObjectStore('f'); q.onerror=()=>res(null); q.onsuccess=()=>{ try{ res(q.result.transaction('f',mode).objectStore('f')); }catch(e){ res(null); } }; }catch(e){ res(null); } });
  const keepGet=async k=>{ const s=await store('readonly'); return s?new Promise(r=>{ const q=s.get(k); q.onsuccess=()=>r(q.result||null); q.onerror=()=>r(null); }):null; };
  const keepPut=async(k,v)=>{ const s=await store('readwrite'); if(s) try{ s.put(v,k); }catch(e){} };
  function unb64(t){ if(Uint8Array.fromBase64) return Uint8Array.fromBase64(t); const s=atob(t), a=new Uint8Array(s.length); for(let i=0;i<s.length;i++) a[i]=s.charCodeAt(i); return a; }
  async function bytesOf(name,onBytes,signal){
    const key=VER+'/'+name, had=await keepGet(key); if(had) return had;
    const r=await fetch('pose/'+name+'.json',{signal}); if(!r.ok) throw {code:'model'};
    let text; if(r.body&&r.body.getReader){ const rd=r.body.getReader(), dec=new TextDecoder(), out=[]; for(;;){ const {done,value}=await rd.read(); if(done) break; onBytes(value.length); out.push(dec.decode(value,{stream:true})); } text=out.join(''); } else text=await r.text();
    const b=unb64(JSON.parse(text).b); keepPut(key,b); return b;
  }
  async function loadModel(signal){
    let got=0; const on=n=>{ got+=n; const f=Math.min(1,got/ALL); say('Getting the coach ready','Downloading the tracking model, '+Math.round(f*ALL/1e6)+' of '+Math.round(ALL/1e6)+' MB. This happens once on each phone.',f); };
    say('Getting the coach ready','Loading the tracking model.',0);
    const libP=import(LIB+'/vision_bundle.mjs'); libP.catch(()=>{});
    const parts=[]; for(const p of PARTS) parts.push(await bytesOf(p,on,signal));
    const wasm=await new Response(new Blob([parts[0]]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    const model=new Uint8Array(parts.slice(1).reduce((n,p)=>n+p.length,0)); let at=0; parts.slice(1).forEach(p=>{ model.set(p,at); at+=p.length; });
    say('Getting the coach ready','Starting the tracking model.',1);
    const mod=await libP, W='https://pose.invalid/vision.wasm', real=window.fetch;
    // the library asks for its runtime by address; this hands over the copy that came with the page
    window.fetch=function(u,o){ return String(u&&u.url||u)===W?Promise.resolve(new Response(wasm.slice(0),{headers:{'Content-Type':'application/wasm'}})):real.call(window,u,o); };
    const make=d=>mod.PoseLandmarker.createFromOptions({wasmLoaderPath:LIB+'/wasm/vision_wasm_internal.js',wasmBinaryPath:W},{baseOptions:{modelAssetBuffer:model.slice(),delegate:d},runningMode:'VIDEO',numPoses:1,minPoseDetectionConfidence:.4,minPosePresenceConfidence:.4,minTrackingConfidence:.5});
    try{ try{ return await make('GPU'); }catch(e){ console.warn('GPU tracking unavailable',e); return await make('CPU'); } } finally{ window.fetch=real; }
  }
  function getModel(signal){ if(lm) return Promise.resolve(lm); if(!lmP) lmP=(HOST.model?HOST.model(signal,say):loadModel(signal)).then(m=>lm=m).catch(e=>{ lmP=null; throw e; }); return lmP; }

  /* ----- tracking: every frame of the clip, held still or slowed to what the phone can keep up with ----- */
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

let tsBase=0;   // the tracker needs its clock to keep moving forward from one clip to the next
async function extract(video,lm,{onFrame,onProgress,signal}={}){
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
  let lastTs = tsBase - 1, lastPres = -1, dropped = 0, presented = 0, infAvg = 0, n = 0, mode = 'hold', rate = 1;
  video.playbackRate = 1;
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = () => {
      if (done) return; done = true;
      video.pause(); video.playbackRate = 1;
      tsBase = lastTs + 2000; resolve({ w, h, duration: dur, frames, dropped, presented, mode });
    };
    const fail = e => { if (done) return; done = true; tsBase = Math.max(tsBase, lastTs + 2000); video.pause(); video.playbackRate = 1; reject(e); };
    if (signal) signal.addEventListener('abort', () => fail(new DOMException('Stopped', 'AbortError')), { once: true });
    const cb = (now, md) => {
      if (done) return;
      try {
        const t = md.mediaTime;
        if (mode === 'hold') video.pause();
        if (lastPres >= 0) { const gap = md.presentedFrames - lastPres; if (gap > 1) { dropped += gap - 1; if (mode === 'flow') { mode = 'hold'; rate = 1; video.playbackRate = 1; video.pause(); } } presented += Math.max(1, gap); } else presented = 1;
        lastPres = md.presentedFrames;
        const ts = Math.max(lastTs + 1, tsBase + Math.round(t * 1000)); lastTs = ts;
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
        onProgress && onProgress(Math.min(1, t / dur), { rate, inf: infAvg, dropped, mode });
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


  /* ----- the screen ----- */
  function build(){
    el=document.createElement('div'); el.className='sr'; el.setAttribute('role','dialog'); el.setAttribute('aria-modal','true'); el.setAttribute('aria-label','Set review'); el.hidden=true;
    el.innerHTML='<div class="sr-top"><h2></h2><span id="sr-sc"></span><button type="button" class="sr-x" data-a="close" aria-label="Close">'+I.x+'</button></div>'+
      '<div class="sr-body sr-work"><div class="sr-w"><div class="stage2"><video muted playsinline></video><canvas></canvas></div><h3 role="status"></h3><p class="sr-q" style="margin:0" id="sr-msg"></p><div class="sr-bar"><i></i></div>'+
        '<label class="sr-h"><span>Your height in cm<small>Turns pixels into centimetres and bar speed</small></span><input id="sr-h1" inputmode="decimal" autocomplete="off"></label><p class="sr-q">Keep this screen open until it’s done. The video stays on your phone.</p></div></div>'+
      '<div class="sr-body sr-fail" hidden><div class="sr-w"><p class="sr-e" role="alert"></p><div class="sr-a"><button type="button" class="sr-btn p" data-a="basic">'+(HOST.basic||'Use the quick check')+'</button><button type="button" class="sr-btn" data-a="close">Close</button></div></div></div>'+
      '<div class="sr-body sr-rev" hidden><div class="sr-l"><div class="sr-v"><canvas id="sr-vc" role="img" aria-label="Replay with tracked joints"></canvas></div><div class="sr-c"><button type="button" data-a="prev" aria-label="Previous rep">'+I.prev+'</button><button type="button" data-a="play" aria-label="Play">'+I.play+'</button><button type="button" data-a="next" aria-label="Next rep">'+I.next+'</button><input type="range" min="0" max="1000" value="0" aria-label="Position in the clip"><button type="button" data-a="rate" aria-label="Playback speed">1×</button></div><div class="sr-r"></div></div>'+
        '<div class="sr-rt"><div class="sr-t"><button type="button" data-t="s">Coach</button><button type="button" data-t="l">Live numbers</button></div><div class="sr-s"><div id="sr-sum"></div><canvas id="sr-pc" hidden></canvas></div></div></div>'+
      '<div class="sr-save" hidden><canvas></canvas><h3></h3><p role="status"></p><div class="sr-bar"><i></i></div><div class="sr-a"><button type="button" class="sr-btn p" data-a="keep" hidden>Save to phone</button><button type="button" class="sr-btn" data-a="unsave">Cancel</button></div></div>';
    document.body.append(el); video=$('video');
    el.addEventListener('click',click);
    $('.sr-c input').addEventListener('input',e=>{ if(playing) setPlay(false); seek(e.target.value/1000*video.duration); });
    $('#sr-vc').addEventListener('click',()=>setPlay(!playing));
    el.addEventListener('change',e=>{ if(e.target.id==='sr-h1'||e.target.id==='sr-h2'){ const v=parseFloat(String(e.target.value).replace(',','.')); if(v>=120&&v<=230){ job.height=v; job.o.onHeight&&job.o.onHeight(v); if(A&&job.raw&&e.target.id==='sr-h2') score(); } else e.target.value=job.height; } });
    video.addEventListener('seeked',()=>{ if(A&&!playing&&!saving&&!still) paint(video.currentTime,true); });
    video.addEventListener('ended',()=>{ if(A&&!saving) setPlay(false); });
    addEventListener('resize',()=>{ if(A&&!el.hidden){ layout(); paint(video.currentTime,true); } });
    document.addEventListener('keydown',e=>{ if(!el.hidden&&e.key==='Escape') close(); });
  }
  function page(n){ ['work','fail','rev'].forEach(k=>$('.sr-'+k).hidden=k!==n); const home=n==='work'?$('.stage2'):$('.sr-v'); if(video.parentNode!==home) home.prepend(video); video.className=n==='work'?'':'sr-src'; if(n!=='rev') $('#sr-sc').textContent=''; }
  let sayTo=null;   // the live screen shows the download on its own page
  function say(h,m,f){ if(sayTo){ sayTo(m,f); return; } if(!el) return; const t=$('.sr-work h3'); if(t.textContent!==h) t.textContent=h; $('#sr-msg').textContent=m; $('.sr-work .sr-bar i').style.width=Math.round((f||0)*100)+'%'; }
  function fail(msg,basic){ page('fail'); $('.sr-e').textContent=msg; $('[data-a=basic]').hidden=basic===false; }
  function show(){ back=document.activeElement; el.hidden=false; behind(true); $('.sr-x').focus(); }
  const behind=on=>Array.from(document.body.children).forEach(e=>{ if(e!==el&&!/^(SCRIPT|STYLE)$/.test(e.tagName)) e.inert=on; });
  function close(){
    if(!el||el.hidden) return; if(saving) stopSave(); if(A) setPlay(false);
    const live=!A&&job&&!job.failed; if(ctl) ctl.abort();
    el.hidden=true; behind(false); if((live||!A)&&job&&job.o.onCancel) job.o.onCancel(); try{ back&&back.focus(); }catch(e){}
  }
  let lock=null; async function awake(on){ try{ if(on) lock=await navigator.wakeLock.request('screen'); else if(lock){ lock.release(); lock=null; } }catch(e){} }

  const BONES=[[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],[23,25],[25,27],[24,26],[26,28]];
  function preview(p){
    const c=$('.stage2 canvas'), x=c.getContext('2d'); if(c.width!==video.videoWidth||c.height!==video.videoHeight){ c.width=video.videoWidth; c.height=video.videoHeight; } x.clearRect(0,0,c.width,c.height); if(!p) return;
    const lw=Math.max(3,c.width/170); x.strokeStyle='#3DD488'; x.lineWidth=lw; x.lineCap='round';
    BONES.forEach(([a,b])=>{ if(p[a*4+3]<.4||p[b*4+3]<.4) return; x.beginPath(); x.moveTo(p[a*4],p[a*4+1]); x.lineTo(p[b*4],p[b*4+1]); x.stroke(); });
  }
  /* o: {file, ex, title, set, height, prev:{sc,d}, onHeight, onResult, onCancel, onBasic} */
  async function open(o){
    if(!el) build(); if(ctl) ctl.abort();
    const J=job={o,height:o.height||tallness()||175,raw:null,failed:false,shared:false}; A=null; tab='s'; touched=false; lastI=-1; setRate(1);
    $('.sr-top h2').textContent=o.title+(o.set?', set '+o.set:''); $('#sr-h1').value=J.height; preview0(); page('work'); say('Opening your clip','',0); show();
    const c=ctl=new AbortController(), dead=()=>c.signal.aborted||job!==J, die=(m,b)=>{ if(dead()) return; J.failed=true; fail(m,b); };
    if(url) URL.revokeObjectURL(url); url=URL.createObjectURL(o.file); video.src=url; video.load(); awake(true);
    try{
      try{ await new Promise((res,rej)=>{ video.onloadeddata=res; video.onerror=()=>rej(new Error('x')); setTimeout(()=>rej(new Error('x')),20000); }); }
      catch(e){ die('This video didn’t open here. Try one from your camera app, saved as MP4.',false); return; }
      if(dead()) return;
      if(!isFinite(video.duration)){ video.currentTime=1e6; await new Promise(r=>{ video.addEventListener('seeked',r,{once:true}); setTimeout(r,4000); }); video.currentTime=0; }
      if(video.duration>120){ die('That clip is over 2 minutes. Trim it to the one set and try again.',false); return; }
      let m; try{ m=await getModel(c.signal); }catch(e){ if(dead()) return; console.warn('Tracking model failed',e); die('The tracking model didn’t load on this phone. '+(HOST.model?'Check your connection. Your live result is still there.':'The quick check still counts your reps and range, without the score and replay.')); return; }
      if(dead()) return;
      const t0=performance.now();
      try{ J.raw=await extract(video,m,{signal:c.signal,onFrame:(t,p)=>preview(p),onProgress:f=>{ const s=(performance.now()-t0)/1000, left=f>.06?s/f-s:null; say('Tracking every frame',Math.round(f*100)+'% done'+(left!=null?', about '+(left>90?Math.round(left/60)+' min':Math.max(1,Math.round(left))+' s')+' left':''),f); }}); }
      catch(e){ if(dead()) return; console.warn('Tracking stopped',e); lm=null; lmP=null; die('Tracking stopped partway. Close other apps and try again, '+(HOST.model?'or keep the live result.':'or use the quick check.')); return; }
      if(dead()) return; say('Scoring your reps','',1); await seekTo(0); await new Promise(r=>setTimeout(r,30));
      if(score()) openRev();
    } finally{ awake(false); }
  }
  function preview0(){ const c=$('.stage2 canvas'); c.width=c.height=1; }
  function tallness(){ try{ return Body.height(); }catch(e){ return null; } }

  /* Scoring runs on the saved track, so changing the angle or height re-scores at once. */
  function score(){
    let r; try{ r=RE.analyze(job.raw,job.o.ex,{heightCm:job.height,view:job.view}); }catch(e){ console.error(e); r={error:1}; }
    if(r.error||!r.reps||!r.reps.length){ if(A){ return false; } job.failed=true; fail((r.message||'No clear reps in this clip.')+' Keep your whole body and the full movement in frame, have only yourself in view if you can, start filming a second before the first rep, and keep the phone still.'); return false; }
    r.title=job.o.title; A=r; if(!$('.sr-rev').hidden){ layout(); summaryPaint(); reps(); paint(video.currentTime,true); }
    shots().then(s=>{ if(A===r&&job.o.onResult) job.o.onResult(result(r),s); }); return true;
  }
  function result(A){
    const r1=v=>isN(v)?Math.round(v*10)/10:null, known={}; FE.metaFor(job.o.ex).forEach(m=>known[m.code]=m.kind); const MAP={chest:'pull',lock:'lockout',ecc:'tempo'};
    const rs=A.reps.map(r=>{ const f=r.fe||{}, o={e:r1(f.ext),o:r1(f.other),c:r1(r.tEcc),h:r1(r.tHold),a:[],s:[],f:[],q:[]};
      if(A.profile.generic){ o.a=f.fails||[]; o.s=f.spFails||[]; o.f=f.flags||[]; o.q=f.cues||[]; return o; }
      r.checks.forEach(c=>{ const code=MAP[c.id]||c.id; if(!known[code]||!(c.status==='minor'||c.status==='fault')) return;
        if(c.must&&c.status==='fault') o.a.push(code); else if(c.nice&&c.status==='fault') o.s.push(code); else if(known[code]==='flag'&&c.status==='fault') o.f.push(code); else if(known[code]==='cue') o.q.push(code); }); return o; });
    return plain({x:job.o.ex,cov:Math.round(A.coverage*100)/100,w:A.warn.slice(0,3),r:rs,sc:A.score,rs:A.reps.map(r=>r.score),pk:isN(A.peakAll)?Math.round(A.peakAll*100)/100:null,vw:A.view,
      nt:(A.notes||[]).slice(0,4).map(n=>({k:n.kind,t:n.title,x:n.text}))});
  }
  /* two stills for the set's card: the best and the weakest rep at the end range */
  async function shots(){
    const R=A.reps, by=R.slice().sort((a,b)=>b.score-a.score), pick=[[by[0],'Best rep']]; if(by.length>1&&by[by.length-1].score<by[0].score) pick.push([by[by.length-1],'Weakest rep']);
    const out=[], was=video.currentTime, me=A, W=480, H=Math.min(720,Math.round(W*A.h/A.w)), cv=document.createElement('canvas'); cv.width=W; cv.height=H; const x=cv.getContext('2d');
    try{ await document.fonts.load('700 20px "Barlow Condensed"'); }catch(e){}
    still=true;
    for(const [r,label] of pick){ if(playing||A!==me) break; const t=me.t0+Math.round((r.c1+r.e0)/2)/30; await seekTo(t); if(playing||A!==me) break; RD.drawVideo(x,me,video,{x:0,y:0,w:W,h:H},t,{fit:'contain',k:1}); try{ out.push({rep:r.i,label,t,url:cv.toDataURL('image/jpeg',.82)}); }catch(e){} }
    if(!playing&&A===me) await seekTo(was); still=false; if(!playing&&A===me&&!el.hidden) paint(video.currentTime,true); return out;
  }
  const seekTo=t=>new Promise(r=>{ t=clampN(t,0,video.duration-.01); if(Math.abs(video.currentTime-t)<.001) return r(); let d=0; const f=()=>{ if(!d){ d=1; r(); } }; video.addEventListener('seeked',f,{once:true}); setTimeout(f,2500); video.currentTime=t; });

  /* ----- replay ----- */
  const dpr=()=>Math.min(3,window.devicePixelRatio||1), PO=()=>({bare:true,title:A.title});
  function layout(){
    const box=$('.sr-l'), W=box.clientWidth, wide=innerWidth>=860, maxH=wide?el.clientHeight-190:innerHeight*(tab==='l'?.4:.44), w=Math.min(W,maxH*A.w/A.h), h=w*A.h/A.w, c=$('#sr-vc'), k=dpr();
    c.style.width=Math.round(w)+'px'; c.style.height=Math.round(h)+'px'; c.width=Math.round(w*k); c.height=Math.round(h*k);
    const p=$('#sr-pc'), pw=Math.min($('.sr-s').clientWidth-8,520), u=Math.ceil(RD.panelHeight(A,PO())); p.style.width=pw+'px'; p.style.height=Math.round(u*pw/400)+'px'; p.width=Math.round(pw*k); p.height=Math.round(u*pw/400*k);
  }
  function openRev(){ page('rev'); $('[data-t=s]').focus({preventScroll:true}); summaryPaint(); reps(); setTab('s'); try{ Promise.all([document.fonts.load('700 20px "Barlow Condensed"'),document.fonts.load('600 20px Barlow')]).then(()=>A&&paint(video.currentTime,true)); }catch(e){} }
  function setTab(t){ tab=t; el.querySelectorAll('[data-t]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.t===t)); $('#sr-sum').hidden=t!=='s'; $('#sr-pc').hidden=t!=='l'; $('.sr-s').scrollTop=0; layout(); paint(video.currentTime,true); }
  function reps(){ $('#sr-sc').innerHTML='<span style="color:'+colOf(A.score)+'">'+(A.score==null?'–':A.score)+'</span><small> /100</small>';
    $('.sr-r').innerHTML=A.reps.map(r=>'<button type="button" data-rep="'+r.i+'" style="--sc:'+colOf(r.score)+'" aria-label="Rep '+r.i+', '+r.score+' out of 100"><b>'+r.score+'</b><small>rep '+r.i+'</small></button>').join(''); }
  function paint(t,force){
    const c=$('#sr-vc'), x=c.getContext('2d'), i=Math.round((t-A.t0)*30); x.fillStyle='#000'; x.fillRect(0,0,c.width,c.height);
    const st=RD.drawVideo(x,A,video,{x:0,y:0,w:c.width,h:c.height},t,{fit:'contain',k:dpr()});
    if(i!==lastI||force){ lastI=i; const p=$('#sr-pc'); if(!p.hidden){ const y=p.getContext('2d'); y.clearRect(0,0,p.width,p.height); RD.drawPanel(y,A,0,0,p.width/400,t,PO()); }
      el.querySelectorAll('.sr-r button').forEach(b=>{ const on=String(st.rep&&st.rep.i===+b.dataset.rep); if(b.getAttribute('aria-current')!==on){ b.setAttribute('aria-current',on); if(on==='true'&&playing) b.parentNode.scrollLeft=b.offsetLeft-b.parentNode.clientWidth/2+b.offsetWidth/2; } }); }
    const s=$('.sr-c input'); if(!s.matches(':active')) s.value=Math.round(t/(video.duration||1)*1000);
  }
  function loop(n,md){ if(!playing) return; paint(md.mediaTime); video.requestVideoFrameCallback(loop); }
  function setPlay(on){ if(on===playing&&!on) return; playing=on; const b=$('[data-a=play]'); b.innerHTML=on?I.pause:I.play; b.setAttribute('aria-label',on?'Pause':'Play');
    if(on){ if(!touched){ touched=true; setTab('l'); } if(video.ended||video.currentTime>video.duration-.05) video.currentTime=0; video.playbackRate=rate; video.requestVideoFrameCallback(loop); video.play().catch(()=>setPlay(false)); } else { video.pause(); if(A) paint(video.currentTime,true); } }
  function setRate(r){ rate=r; if(el){ $('[data-a=rate]').textContent=r===1?'1×':r===.5?'½×':'¼×'; if(video&&!saving) video.playbackRate=r; } }
  const seek=t=>{ video.currentTime=clampN(t,0,video.duration-.01); };
  const toRep=n=>{ setPlay(false); const r=A.reps[clampN(n,1,A.reps.length)-1]; seek(A.t0+Math.max(r.a,r.c0-4)/30); };
  function jump(d){ const i=Math.round((video.currentTime-A.t0)*30), cur=A.repAt(i); toRep(!cur?1:d<0&&i>cur.c0+8?cur.i:cur.i+d); }

  /* ----- coach page ----- */
  function trend(){ const p=job.o.prev; if(!p||A.score==null) return 'First scored set of this lift.'; const d=A.score-p.sc, day=new Date(p.d+'T12:00').toLocaleDateString('en-GB',{day:'numeric',month:'short'}); return d>0?'Up '+d+' on your last scored set ('+p.sc+', '+day+').':d<0?'Down '+-d+' from your last scored set ('+p.sc+', '+day+').':'Same as your last scored set ('+day+').'; }
  function summaryPaint(){
    const R=A.reps, roms=R.map(r=>r.rom).filter(isN), mx=Math.max(1,...roms), med=roms.slice().sort((a,b)=>a-b)[roms.length>>1], K={good:'var(--g)',fix:'var(--b)',warn:'var(--m)'};
    const pt=R.filter(r=>r.verdict==='partial').length, sp=R.filter(r=>r.verdict==='stretch partial').length, v=A.view==='oblique'?'side':A.view;
    const line=!pt&&!sp?(R.length===1?'1 rep, full range':'All '+R.length+' reps full range'):[R.length-pt-sp+' full',sp?sp+' stretch partial':'',pt?pt+' partial':''].filter(Boolean).join(', ');
    let h='<div class="sr-big" style="--sc:'+colOf(A.score)+'"><b>'+(A.score==null?'–':A.score)+'</b><div><p>'+line+'.</p><p>'+esc(trend())+'</p></div></div>';
    if(A.notes&&A.notes.length) h+='<ul class="sr-n">'+A.notes.map(n=>'<li style="--k:'+(K[n.kind]||'var(--q)')+'"><span><b>'+esc(n.title)+'</b>'+esc(n.text)+'</span></li>').join('')+'</ul>';
    h+='<h3>The set in numbers</h3><div class="sr-3"><div><b>'+(isN(A.peakAll)?A.peakAll.toFixed(2)+' m/s':'–')+'</b><span>fastest rep</span></div><div><b>'+(A.vLoss!=null&&R.length>2?(Math.round(A.vLoss*100)?'−'+Math.round(A.vLoss*100)+'%':'0%'):'–')+'</b><span>last rep’s speed vs the fastest</span></div><div><b>'+(isN(A.tut)?Math.round(A.tut)+' s':'–')+'</b><span>under tension</span></div></div>';
    if(roms.length) h+='<h3>Range each rep'+(A.romUnit?', in '+(A.romUnit==='°'?'degrees':A.romUnit):'')+'</h3><div class="sr-m">'+R.map(r=>'<div>'+(isN(r.rom)?Math.round(r.rom):'–')+'<i style="height:'+Math.max(3,Math.round((r.rom||0)/mx*72))+'px;--k:'+(r.verdict==='partial'?'var(--b)':r.verdict!=='full'||r.rom<med*.88?'var(--m)':'var(--g)')+'"></i>rep '+r.i+'</div>').join('')+'</div>';
    const crew=Crew.canPost(), save=window.MediaRecorder&&HTMLCanvasElement.prototype.captureStream;
    h+='<div class="sr-a">'+(crew?'<button type="button" class="sr-btn p" data-a="share"'+(job.shared?' disabled>Posted to the crew':'>Post score to the crew')+'</button>':'')+(save?'<button type="button" class="sr-btn" data-a="vid" data-s="panel">Make a video with numbers</button><button type="button" class="sr-btn" data-a="vid" data-s="full">Make a full-screen video</button>':'')+'</div>'+(crew?'<p class="sr-q" id="sr-sh">Friends get the score in chat, not the video.</p>':'');
    h+='<h3>Where was the phone?</h3><div class="sr-f">'+[['side','Side'],['rear','Behind'],['front','In front']].map(x=>'<button type="button" data-v="'+x[0]+'" aria-pressed="'+(v===x[0])+'">'+x[1]+'</button>').join('')+'</div>'+
      '<label class="sr-h"><span>Your height in cm<small>Changing either one scores the set again</small></span><input id="sr-h2" inputmode="decimal" autocomplete="off" value="'+job.height+'"></label>';
    const q=[]; A.warn.forEach(w=>q.push(w)); if(job.o.ex!=='pulldown') q.push('Scoring for this lift is new. Lat pulldown is the only one checked against real clips so far, so read these numbers with the replay beside them.');
    q.push('One phone camera can be 10 to 15° off, so compare reps with each other more than with a single number. Anything hidden from the camera isn’t scored.');
    $('#sr-sum').innerHTML=h+q.map(x=>'<p class="sr-q">'+esc(x)+'</p>').join('');
  }
  function click(e){
    const b=e.target.closest('button'); if(!b) return; const a=b.dataset.a;
    if(b.dataset.rep) toRep(+b.dataset.rep); else if(b.dataset.t){ touched=true; setTab(b.dataset.t); }
    else if(b.dataset.v){ const was=job.view; job.view=b.dataset.v; if(!score()){ job.view=was; b.textContent='No reps seen'; } }
    else if(a==='close') close(); else if(a==='play') setPlay(!playing); else if(a==='prev') jump(-1); else if(a==='next') jump(1);
    else if(a==='rate') setRate(rate===1?.5:rate===.5?.25:1);
    else if(a==='basic'){ const o=job.o; job.o={}; close(); o.onBasic&&o.onBasic(); }
    else if(a==='share'){ b.disabled=true; b.textContent='Posting'; const top=(A.notes||[]).find(n=>n.kind==='good'), J=job; Crew.post(A.title+': '+A.score+'/100 over '+A.reps.length+' rep'+(A.reps.length===1?'':'s')+'. '+(J.o.prev&&A.score>J.o.prev.sc?'Up '+(A.score-J.o.prev.sc)+' on my last one.':top?top.title+'.':'')).then(()=>{ J.shared=true; b.textContent='Posted to the crew'; },()=>{ b.disabled=false; b.textContent='Post score to the crew'; $('#sr-sh').textContent='That didn’t send. Check your connection and try again.'; }); }
    else if(a==='vid') makeVideo(b.dataset.s); else if(a==='unsave') stopSave(); else if(a==='keep') keepVideo(b);
  }

  /* ----- the video to keep ----- */
  let out=null, stopRec=null;
  function stopSave(){ saving=false; if(stopRec) stopRec(); $('.sr-save').hidden=true; video.pause(); video.playbackRate=rate; if(A) paint(video.currentTime,true); }
  async function makeVideo(style){
    if(saving) return; setPlay(false); saving=true; out=null; const me=A, full=style==='full', opt={title:me.title,eq:''}, W=1080, H=full?1920:Math.max(1350,Math.ceil((RD.panelHeight(me,opt)+24)/2)*2);
    const box=$('.sr-save'), pv=box.querySelector('canvas'), bar=box.querySelector('i'), px=pv.getContext('2d'), msg=box.querySelector('p'); pv.width=360; pv.height=Math.round(360*H/W);
    box.hidden=false; box.querySelector('h3').textContent='Making your video'; msg.textContent='This takes as long as the clip plays.'; bar.style.width='0%'; box.querySelector('.sr-bar').hidden=false; $('[data-a=keep]').hidden=true; $('[data-a=unsave]').textContent='Cancel';
    const cv=document.createElement('canvas'); cv.width=W; cv.height=H; const x=cv.getContext('2d'), bg=()=>{ px.drawImage(cv,0,0,pv.width,pv.height); };
    const mime=['video/mp4;codecs=avc1.640028','video/mp4;codecs=avc1.42E01E','video/mp4','video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm'].find(m=>MediaRecorder.isTypeSupported(m))||'';
    let rec; const chunks=[];
    try{
      rec=new MediaRecorder(cv.captureStream(30),mime?{mimeType:mime,videoBitsPerSecond:7e6}:{videoBitsPerSecond:7e6}); rec.ondataavailable=e=>{ if(e.data&&e.data.size) chunks.push(e.data); };
      const stopped=new Promise(r=>rec.onstop=r); stopRec=()=>{ try{ if(rec.state!=='inactive') rec.stop(); }catch(e){} };
      await seekTo(0); video.playbackRate=1;
      const draw=t=>{ if(full) RD.hud(x,me,video,W,H,t,opt); else RD.composite(x,me,video,W,H,t,opt); bg(); bar.style.width=Math.round(t/video.duration*88)+'%'; };
      draw(0); rec.start(500);
      await new Promise(res=>{ const cb=(n,md)=>{ if(!saving) return res(); draw(md.mediaTime); if(video.ended||md.mediaTime>=video.duration-.03) return res(); video.requestVideoFrameCallback(cb); }; video.addEventListener('ended',()=>setTimeout(res,100),{once:true}); video.requestVideoFrameCallback(cb); video.play().catch(res); });
      if(!saving) return;
      await new Promise(res=>{ const t0=performance.now(), len=5000; const st=()=>{ if(!saving) return res(); const e=performance.now()-t0; RD.summaryCard(x,me,video,W,H,e/600,opt); bg(); bar.style.width=Math.round(88+12*e/len)+'%'; if(e>=len) res(); else requestAnimationFrame(st); }; requestAnimationFrame(st); });
      if(!saving) return; stopRec(); await stopped; if(!saving) return;
      const type=(rec.mimeType||mime||'video/webm').split(';')[0], ext=type.includes('mp4')?'mp4':'webm'; out={blob:new Blob(chunks,{type}),name:'Set review '+me.title.replace(/[^A-Za-z0-9 -]/g,'')+' '+dayK()+(full?' full screen':'')+'.'+ext};
      box.querySelector('h3').textContent='Your video is ready'; msg.textContent=(out.blob.size/1048576).toFixed(1)+' MB'; box.querySelector('.sr-bar').hidden=true; $('[data-a=keep]').hidden=false; $('[data-a=keep]').textContent='Save to phone'; $('[data-a=unsave]').textContent='Back to the review';
    }catch(e){ console.warn('Video failed',e); if(saving){ box.querySelector('h3').textContent='The video didn’t work'; msg.textContent='This browser couldn’t record it. The review itself is saved.'; box.querySelector('.sr-bar').hidden=true; $('[data-a=unsave]').textContent='Back to the review'; } }
  }
  async function keepVideo(b){ const msg=$('.sr-save p'); try{ if(HOST.save) await HOST.save(out.name,out.blob); else { const d=await window.claude.use('downloads'); if(!d) throw 0; await d.save({filename:out.name,data:out.blob}); } msg.textContent='Saved. Look in your downloads.'; b.textContent='Save again'; }catch(e){ msg.textContent=e&&(e.code==='declined'||e.code==='cancelled')?'Not saved.':'It couldn’t be saved from here. Try opening the app in your browser.'; } }

  return {can,supports,open,tracker:async(signal,on)=>{ sayTo=on; try{ return await getModel(signal); }finally{ sayTo=null; } },drop:()=>{ lm=null; lmP=null; },clock:v=>v===undefined?tsBase:(tsBase=Math.max(tsBase,v)),has:id=>!!(A&&job&&job.o.id===id),reopen(){ if(A){ page('rev'); show(); layout(); paint(video.currentTime,true); } },close,_a:()=>A,_job:()=>job};
})();
window.SetReview=SetReview;

})();
