import { buildTimeline, segmentAt, youtubeId } from '/timeline.js';
import { spectrumFeatures, createBlowDetector } from '/blow.js';

const $ = (s, el = document) => el.querySelector(s);
const qs = new URLSearchParams(location.search);
const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const deviceId = (localStorage.deviceId ||= Math.random().toString(36).slice(2, 10) + Date.now().toString(36));
let deviceName = qs.get('name') || localStorage.deviceName || `Laptop ${deviceId.slice(0, 4).toUpperCase()}`;
$('#name').value = deviceName;

let state = null;
let solo = null; // this laptop's own show clock after "Join without admin sync"; admin show commands are then ignored
let timeline = [];
let joined = false;
const status = { name: deviceName, audio: 'not joined', mic: '-', cam: '-' };

// ---------------- socket + clock sync ----------------
const socket = io({ auth: { role: 'display', deviceId, name: deviceName, claimMain: qs.has('main') } });
const report = (patch) => {
  if (Object.entries(patch).every(([k, v]) => status[k] === v)) return;
  Object.assign(status, patch);
  socket.emit('status', status);
};

let offset = 0, samples = [];
const serverNow = () => Date.now() + offset;
function syncClock() {
  // NTP-style: keep the offset from the lowest-latency round trip
  for (let i = 0; i < 5; i++) setTimeout(() => {
    const t0 = Date.now();
    socket.timeout(3000).emit('time', null, (err, st) => {
      if (err) return;
      const t1 = Date.now();
      samples.push({ rtt: t1 - t0, off: st - (t0 + t1) / 2 });
      samples = samples.slice(-12);
      offset = samples.reduce((a, b) => (b.rtt < a.rtt ? b : a)).off;
    });
  }, i * 250);
}
setInterval(syncClock, 15000);

socket.on('connect', () => { samples = []; syncClock(); socket.emit('status', status); });
socket.on('state', (raw) => {
  if (!samples.length) offset = raw.serverNow - Date.now();
  // solo keeps the server's config (messages, photos, music) but runs its own show, and is its own birthday laptop
  const s = (state = solo ? { ...raw, show: solo, mainDeviceId: deviceId } : raw);
  timeline = buildTimeline(s.config);
  const isMain = s.mainDeviceId === deviceId;
  document.body.classList.toggle('main', isMain);
  $('#join .note').textContent = isMain
    ? "This is the birthday laptop. After you click Join, allow the microphone and camera. They're used only to notice when the candle is blown out, and nothing is recorded or sent anywhere."
    : 'Click once so this laptop can play music and go full screen.';
  $('#join .warn').textContent = isMain && !window.isSecureContext
    ? 'Microphone access needs a secure page. Open this laptop at http://localhost:3000/?main (run the server on it), or see README for the Chrome flag.'
    : '';
  detector?.set({ thresholdDb: s.config.thresholdDb, minFlatness: s.config.minFlatness });
  if (joined) ensurePlayer();
});
socket.on('meter', (m) => { if (state?.mainDeviceId !== deviceId) { remoteMeter = m; remoteMeterAt = performance.now(); } });
socket.on('identify', () => {
  const el = $('#identify');
  el.textContent = deviceName;
  el.hidden = false;
  setTimeout(() => (el.hidden = true), 3000);
});
socket.on('reload', () => location.reload());

// ---------------- join (user gesture unlocks audio) ----------------
async function join() {
  deviceName = $('#name').value.trim() || deviceName;
  localStorage.deviceName = deviceName;
  socket.auth.name = deviceName;
  report({ name: deviceName, audio: 'joined' });
  joined = true;
  $('#join').hidden = true;
  document.body.classList.add('joined');
  document.documentElement.requestFullscreen?.().catch(() => {});
  ensurePlayer();
  if (fileAudio.getAttribute('src') && !(state.show.startedAt && !state.show.pausedAt)) fileAudio.play().then(() => fileAudio.pause()).catch(() => {});
  if (state?.mainDeviceId === deviceId || qs.has('main')) await setupMedia();
}
$('#joinBtn').addEventListener('click', join);
$('#soloBtn').addEventListener('click', () => {
  solo = { runId: -1, startedAt: serverNow() + 1500, pausedAt: null, extinguishedAt: null, videoAt: null };
  if (state) state = { ...state, show: solo, mainDeviceId: deviceId };
  document.body.classList.add('main');
  join();
  report({ name: `${deviceName} (solo)` });
});
$('#name').addEventListener('keydown', (e) => e.key === 'Enter' && join());

// ---------------- background particles ----------------
(function particles() {
  const c = $('#bg'), ctx = c.getContext('2d');
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 64;
  const sg = sprite.getContext('2d'), g = sg.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,240,205,1)'); g.addColorStop(.25, 'rgba(232,196,120,.6)'); g.addColorStop(1, 'rgba(214,178,110,0)');
  sg.fillStyle = g; sg.fillRect(0, 0, 64, 64);
  let W, H, parts = [];
  const make = (y) => {
    const bokeh = Math.random() < .12;
    return { x: Math.random() * W, y: y ?? Math.random() * H, r: bokeh ? 18 + Math.random() * 40 : 2 + Math.random() * 6,
      a: bokeh ? .05 + Math.random() * .07 : .25 + Math.random() * .6, vy: -(.05 + Math.random() * .3), vx: (Math.random() - .5) * .15,
      tw: .5 + Math.random() * 2, ph: Math.random() * 6.3 };
  };
  const resize = () => {
    const dpr = Math.min(2, devicePixelRatio || 1);
    W = innerWidth; H = innerHeight; c.width = W * dpr; c.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    parts = Array.from({ length: Math.min(150, Math.round(W * H / 14000)) }, () => make());
  };
  resize(); addEventListener('resize', resize);
  (function loop(t) {
    requestAnimationFrame(loop);
    ctx.clearRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'lighter';
    for (const p of parts) {
      p.x += p.vx; p.y += p.vy;
      if (p.y < -60) Object.assign(p, make(H + 50));
      ctx.globalAlpha = p.a * (.55 + .45 * Math.sin(t / 1000 * p.tw + p.ph));
      ctx.drawImage(sprite, p.x - p.r, p.y - p.r, p.r * 2, p.r * 2);
    }
  })(0);
})();

// ---------------- confetti + golden sparks ----------------
const confetti = (() => {
  const c = $('#confetti'), ctx = c.getContext('2d');
  const colors = ['#f6e3b4', '#d6b26e', '#b98d45', '#fff8ea', '#e8c7a4', '#c9a25a', '#fdf0cf'];
  let W, H, parts = [], running = false;
  const resize = () => { const dpr = Math.min(2, devicePixelRatio || 1); W = innerWidth; H = innerHeight; c.width = W * dpr; c.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); };
  resize(); addEventListener('resize', resize);
  const R = Math.random;
  function loop() {
    ctx.clearRect(0, 0, W, H);
    parts = parts.filter((p) => p.y < H + 40 && p.life > 0);
    for (const p of parts) {
      if (p.spark) {
        p.vy += .04; p.vx *= .985; p.vy *= .985; p.life -= .012;
        ctx.globalAlpha = clamp(p.life); ctx.fillStyle = p.c;
        ctx.beginPath(); ctx.arc(p.x += p.vx, p.y += p.vy, p.w, 0, 6.3); ctx.fill();
        continue;
      }
      p.vy = Math.min(p.vy + .03, 2.6); p.flip += p.vf; p.rot += p.vr;
      p.x += p.vx + Math.sin(p.flip) * .6; p.y += p.vy;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.scale(1, Math.cos(p.flip));
      ctx.globalAlpha = .9; ctx.fillStyle = p.c; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }
    if ((running = parts.length > 0)) requestAnimationFrame(loop);
  }
  const start = () => { if (!running) { running = true; requestAnimationFrame(loop); } };
  return {
    burst(n = 160) {
      for (let i = 0; i < n; i++) parts.push({ x: R() * W, y: -20 - R() * H * .6, vx: (R() - .5) * 1.5, vy: 1 + R() * 2, rot: R() * 6.3, vr: (R() - .5) * .15,
        w: 5 + R() * 7, h: 9 + R() * 12, c: colors[(R() * colors.length) | 0], flip: R() * 6.3, vf: .04 + R() * .12, life: 1 });
      start();
    },
    sparks(x, y, n = 90) {
      for (let i = 0; i < n; i++) { const a = R() * 6.3, v = 2 + R() * 6; parts.push({ spark: true, x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 1.5, w: 1 + R() * 2, c: colors[(R() * 3) | 0], life: .8 + R() * .6 }); }
      start();
    },
  };
})();

// ---------------- scenes ----------------
const scenes = ['standby', 'greeting', 'gallery', 'cake'];
const showScene = (id) => scenes.forEach((s) => $('#' + s).classList.toggle('on', s === id));
const msgEl = $('#greeting .msg'), typedEl = $('#greeting .typed'), caretEl = $('#greeting .caret');
const cakeEl = $('#cake'), flameLean = $('.flame-lean'), flameOut = $('.flame-out');
let currentKey = '', fx = {};

function enter(seg, pos) {
  fx = {}; // per-scene one-shot effects
  if (seg.type !== 'cake') { stopDetection(); document.body.classList.remove('dim'); }
  if (seg.type === 'standby') return showScene('standby');
  if (seg.type === 'intro') return showScene(null);
  if (seg.type === 'msg') {
    showScene('greeting');
    msgEl.classList.toggle('big', seg.last);
    typedEl.textContent = '';
    return;
  }
  if (seg.type === 'photo') {
    showScene('gallery');
    const wrap = $('.photo-wrap');
    const el = document.createElement('div');
    el.className = `photo kb${seg.i % 4}`;
    el.style.setProperty('--d', `${seg.dur + 1.5}s`);
    el.style.setProperty('--delay', `${-(pos - seg.start)}s`); // late joiners start mid-motion
    for (const cls of ['back', 'front']) {
      const img = new Image();
      img.className = cls; img.src = seg.src; img.alt = cls === 'front' ? seg.caption || 'Photograph' : '';
      el.append(img);
    }
    wrap.append(el);
    while (wrap.children.length > 2) wrap.firstElementChild.remove();
    $('#gallery .caption p').textContent = seg.caption || '';
    return;
  }
  if (seg.type === 'cake') {
    showScene('cake');
    const [l1, l2] = state.config.cakeMessages;
    $('.l1').textContent = l1; $('.l2').textContent = l2;
    const [wish, hb] = state.config.finalMessages;
    $('.wish').textContent = wish; $('.hb').textContent = hb;
    for (const el of document.querySelectorAll('.line, .wish, .hb')) el.classList.remove('show');
    cakeEl.classList.remove('out', 'gone', 'ended');
    flameOut.classList.remove('out');
    smoke.clear();
    $('.cake-box').style.animation = 'none'; void $('.cake-box').offsetWidth; $('.cake-box').style.animation = '';
  }
}

function update(seg, pos) {
  const off = pos - seg.start;
  if (seg.type === 'msg') {
    const text = seg.text, typeDur = Math.min(text.length * .055, seg.dur * .5);
    const p = clamp((off - .35) / typeDur);
    typedEl.textContent = text.slice(0, Math.round(text.length * p));
    caretEl.classList.toggle('off', p >= 1 && off > typeDur + 1.6);
    const out = clamp((seg.dur - off) / .9);
    msgEl.style.opacity = Math.min(clamp(off / .5), out);
    msgEl.style.filter = `blur(${(1 - out) * 10}px)`;
    msgEl.style.transform = `translateY(${(1 - out) * -16}px) scale(${1 + (1 - out) * .03})`;
    if (seg.last && p >= 1 && !fx.confetti && off < typeDur + 2) {
      fx.confetti = true;
      confetti.burst(200);
      confetti.sparks(innerWidth / 2, innerHeight / 2);
    }
  } else if (seg.type === 'photo') {
    const cur = $('.photo-wrap').lastElementChild;
    if (cur) cur.style.opacity = Math.min(clamp(off / 1.2), clamp((seg.dur - off) / 1.2));
    const cap = $('#gallery .caption');
    const c = Math.min(clamp((off - .6) / 1.2), clamp((seg.dur - off) / .9));
    cap.style.opacity = c;
    cap.style.transform = `translateY(${(1 - c) * 18}px)`;
  } else if (seg.type === 'cake') {
    updateCake(off);
  }
}

// ---------------- cake ----------------
function cakeDecor() {
  // drips and pearls are generated along each tier's front rim
  const tiers = [{ id: 1, cx: 250, cy: 215, rx: 120, ry: 20, bottom: 300 }, { id: 2, cx: 250, cy: 300, rx: 180, ry: 28, bottom: 385 }];
  for (const t of tiers) {
    const rim = (x) => t.cy + t.ry * Math.sqrt(Math.max(0, 1 - ((x - t.cx) / t.rx) ** 2));
    const x0 = t.cx - t.rx, x1 = t.cx + t.rx;
    // ganache: a band just below the rim with rounded drips of varied length hanging from it
    const base = (x) => rim(x) + 3, f = (x) => x.toFixed(1);
    let d = `M${x0} ${t.cy} L${x0} ${f(base(x0))} `;
    for (let x = x0 + 8; x < x1 - 16; x += 10 + ((x * 7.3) % 12)) {
      const w = 6 + ((x * 3.1) % 5), r = w / 2, bottom = base(x + r) + 6 + ((x * 5.7) % (t.ry * 1.7));
      d += `L${f(x)} ${f(base(x))} L${f(x)} ${f(bottom - r)} A${f(r)} ${f(r)} 0 0 0 ${f(x + w)} ${f(bottom - r)} L${f(x + w)} ${f(base(x + w))} `;
    }
    d += `L${x1} ${f(base(x1))} L${x1} ${t.cy} A${t.rx} ${t.ry} 0 0 0 ${x0} ${t.cy} Z`;
    $(`#drip${t.id}`).setAttribute('d', d);
    const g = $(`#pearls${t.id}`);
    const by = (x) => t.bottom + (t.ry) * Math.sqrt(Math.max(0, 1 - ((x - t.cx) / t.rx) ** 2)) - 3;
    for (let k = 1; k < 30; k++) {
      const x = x0 + (x1 - x0) * k / 30;
      g.insertAdjacentHTML('beforeend', `<circle cx="${x.toFixed(1)}" cy="${by(x).toFixed(1)}" r="${t.id === 1 ? 3.4 : 4.4}" fill="#fffaf0" stroke="#cdb58a" stroke-width=".6"/>`);
    }
  }
}
cakeDecor();

const smoke = (() => {
  const c = $('.smoke'), ctx = c.getContext('2d');
  let parts = [], emitUntil = 0, running = false, dir = 1;
  function origin() {
    const a = $('.flame-anchor').getBoundingClientRect(), r = c.getBoundingClientRect();
    return { x: (a.left - r.left) * (c.width / r.width), y: (a.top - r.top) * (c.height / r.height) };
  }
  function loop(t) {
    const o = origin(), s = c.width / 600;
    ctx.clearRect(0, 0, c.width, c.height);
    if (t < emitUntil) for (let i = 0; i < 2; i++) parts.push({ x: o.x, y: o.y - 4 * s, r: 2 * s, a: .32, age: 0, seed: Math.random() * 6, vx: dir * (.3 + Math.random() * .4) * s });
    parts = parts.filter((p) => p.a > .005);
    for (const p of parts) {
      p.age++; p.y -= (1.1 + p.age * .004) * s; p.x += p.vx + Math.sin(p.age * .045 + p.seed) * .7 * s; p.vx *= .985;
      p.r += .28 * s; p.a *= .985;
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
      g.addColorStop(0, `rgba(215,210,205,${p.a})`); g.addColorStop(1, 'rgba(215,210,205,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.3); ctx.fill();
    }
    if ((running = parts.length > 0 || t < emitUntil)) requestAnimationFrame(loop);
  }
  return {
    start(d) {
      dir = d;
      const r = c.getBoundingClientRect();
      c.width = r.width * Math.min(2, devicePixelRatio || 1); c.height = r.height * Math.min(2, devicePixelRatio || 1);
      emitUntil = performance.now() + 2600;
      if (!running) { running = true; requestAnimationFrame(loop); }
    },
    clear() { parts = []; emitUntil = 0; ctx.clearRect(0, 0, c.width, c.height); },
  };
})();

let flameDir = 1, remoteMeter = null, remoteMeterAt = 0;
function flameReact(strength) {
  const s = clamp(strength, 0, 1.3);
  flameLean.style.setProperty('--lean', (flameDir * s * 26).toFixed(1));
  flameLean.style.setProperty('--squash', clamp(s).toFixed(2));
  flameLean.classList.toggle('gusty', s > .25);
}

function updateCake(off) {
  const isMain = state.mainDeviceId === deviceId;
  $('.l1').classList.toggle('show', off > .9);
  $('.l2').classList.toggle('show', off > 3.4);
  const ext = state.show.extinguishedAt;
  if (!ext) {
    if (isMain && joined && off > 2.2 && !state.show.pausedAt) startDetection();
    if (solo && off > 6) blow(); // no admin to press "Blow out candle", so solo laptops do it themselves
    if (!isMain) {
      if (remoteMeter && performance.now() - remoteMeterAt < 500) { flameDir = remoteMeter.dir || 1; flameReact(remoteMeter.strength); }
      else flameReact(0);
    }
    return;
  }
  const e = (serverNow() - ext) / 1000;
  if (!fx.out) {
    fx.out = true;
    stopDetection();
    flameReact(0);
    cakeEl.classList.add('out');
    if (e < 2.5) {
      flameOut.style.setProperty('--dir', flameDir);
      flameOut.classList.add('out');
      setTimeout(() => smoke.start(flameDir), 900);
    } else cakeEl.classList.add('gone'); // joined late: no replay
  }
  document.body.classList.toggle('dim', e > 1.1 && e < 9.5);
  $('.wish').classList.toggle('show', e > 2.8 && e < 9);
  const hb = e > 9.4;
  $('.hb').classList.toggle('show', hb);
  cakeEl.classList.toggle('ended', e > 2.4);
  // solo laptops play the finale video by themselves, after a countdown that starts with the final greeting
  const VIDEO_AT = 15.4, vidIn = VIDEO_AT - e, autoVideo = solo && state.config.videoFile;
  $('#countdown').hidden = !(autoVideo && hb && vidIn > 0);
  if (autoVideo && vidIn > 0) $('#countdown b').textContent = Math.ceil(vidIn);
  if (autoVideo && solo.videoAt == null && vidIn < 1.5) solo.videoAt = ext + VIDEO_AT * 1000; // set 1.5 s early: the video layer fades in during that lead
  if (hb && !fx.hb && e < 13) {
    fx.hb = true;
    confetti.burst(260);
    confetti.sparks(innerWidth * .3, innerHeight * .35, 70);
    setTimeout(() => confetti.sparks(innerWidth * .7, innerHeight * .3, 70), 450);
    setTimeout(() => confetti.sparks(innerWidth * .5, innerHeight * .22, 90), 900);
    setTimeout(() => confetti.burst(160), 2500);
  }
}

// ---------------- microphone + camera blow detection (main laptop only) ----------------
let audioCtx = null, micStream = null, camAllowed = false, detector = null, detStop = null;
const cam = $('#cam');

async function setupMedia() {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) return report({ mic: 'needs https/localhost', cam: '-' });
  audioCtx = new AudioContext();
  const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false }; // these filters would erase a blow
  try {
    if (solo) throw new Error('solo mode: microphone only, never ask for the camera');
    const s = await navigator.mediaDevices.getUserMedia({ audio, video: { facingMode: 'user', width: 640, height: 480 } });
    s.getVideoTracks().forEach((t) => t.stop()); // camera light off until the candle scene
    micStream = s; camAllowed = true;
    report({ mic: 'ready', cam: 'ready' });
  } catch {
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio });
      report({ mic: 'ready', cam: solo ? 'off (solo)' : 'unavailable' });
    } catch (e) { report({ mic: e.name === 'NotAllowedError' ? 'denied' : 'unavailable', cam: '-' }); }
  }
}

async function startFace(face) {
  try {
    const v = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: 640, height: 480 } });
    if (face.dead) return v.getTracks().forEach((t) => t.stop());
    cam.srcObject = v; await cam.play();
    const CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
    const { FaceLandmarker, FilesetResolver } = await import(`${CDN}/vision_bundle.mjs`);
    const fileset = await FilesetResolver.forVisionTasks(`${CDN}/wasm`);
    const lm = await FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task', delegate: 'GPU' },
      outputFaceBlendshapes: true, runningMode: 'VIDEO', numFaces: 1,
    });
    report({ cam: 'tracking' });
    const timer = setInterval(() => {
      if (face.dead) { clearInterval(timer); lm.close(); return; }
      const r = lm.detectForVideo(cam, performance.now());
      const bs = r.faceBlendshapes?.[0]?.categories;
      if (!bs) { face.pucker = 0; return; }
      const get = (n) => bs.find((c) => c.categoryName === n)?.score ?? 0;
      face.pucker = Math.max(get('mouthPucker'), get('mouthFunnel'));
      // camera image is not mirrored: a face on the image's left sits on the screen's right, so air pushes the flame left
      face.dir = r.faceLandmarks[0][1].x < .5 ? -1 : 1;
    }, 110);
  } catch (e) {
    console.warn('camera tracking unavailable, microphone only', e);
    report({ cam: 'mic only' });
  }
}

async function startDetection() {
  if (detector || !micStream || !audioCtx) return;
  const cfg = state.config;
  detector = createBlowDetector({ thresholdDb: cfg.thresholdDb, minFlatness: cfg.minFlatness });
  await audioCtx.resume();
  if (!detector) return; // scene changed while waiting
  const src = audioCtx.createMediaStreamSource(micStream);
  const an = audioCtx.createAnalyser();
  an.fftSize = 2048; an.smoothingTimeConstant = .5;
  src.connect(an);
  const buf = new Float32Array(an.frequencyBinCount), binHz = audioCtx.sampleRate / an.fftSize;
  const face = { pucker: 0, dir: 1, dead: false };
  if (camAllowed) startFace(face);
  const debug = qs.has('debug') ? $('.debug') : null;
  if (debug) debug.hidden = false;
  let last = performance.now(), lastMeter = 0, raf;
  const tick = () => {
    raf = requestAnimationFrame(tick);
    const t = performance.now(), dt = Math.min(100, t - last);
    last = t;
    an.getFloatFrequencyData(buf);
    const f = spectrumFeatures(buf, binHz);
    const r = detector.update(f, dt, face.pucker);
    flameDir = face.dir;
    if (!state.show.extinguishedAt) flameReact(r.strength);
    if (t - lastMeter > 100) {
      lastMeter = t;
      const m = { strength: +r.strength.toFixed(2), excess: +(r.excess || 0).toFixed(1), flatness: +f.flatness.toFixed(3), pucker: +face.pucker.toFixed(2), progress: +r.progress.toFixed(2), calibrating: r.calibrating, dir: face.dir };
      socket.volatile.emit('meter', m);
      if (debug) debug.textContent = `calibrating ${m.calibrating}\nlevel over room  ${m.excess} dB  (need ${state.config.thresholdDb})\nnoise-likeness   ${m.flatness}  (need ${state.config.minFlatness})\nlip pucker       ${m.pucker}\nhold             ${Math.round(m.progress * 100)}%`;
    }
    if (r.triggered) blow();
  };
  tick();
  detStop = () => { cancelAnimationFrame(raf); src.disconnect(); face.dead = true; cam.srcObject?.getTracks().forEach((t) => t.stop()); cam.srcObject = null; };
}
function stopDetection() {
  detStop?.(); detStop = null; detector = null;
}

function blow() {
  if (!solo) return socket.emit('blow');
  if (currentKey.split(':')[1] === 'cake') solo.extinguishedAt ??= serverNow();
}
const manualBlow = () => state?.mainDeviceId === deviceId && blow();
$('.fallback').addEventListener('click', manualBlow);
addEventListener('keydown', (e) => { if (joined && e.key.toLowerCase() === 'b' && !e.repeat) manualBlow(); });

// ---------------- music (uploaded file or YouTube), synced to the show clock ----------------
let lastVol = -1, player = null, playerReady = false, playerVid = null, apiLoading = false, curVol = 0, seekCooldown = 0, playAttemptAt = 0;
const fileAudio = new Audio();
fileAudio.preload = 'auto';
fileAudio.volume = 0;
fileAudio.addEventListener('playing', () => { report({ audio: 'playing' }); $('#soundChip').hidden = true; });
fileAudio.addEventListener('error', () => fileAudio.getAttribute('src') && report({ audio: 'music file error' }));

// one interface over both sources so the sync logic below doesn't care which is playing
function music() {
  if (state?.config.musicFile) {
    return fileAudio.readyState < 1 ? null : {
      playing: !fileAudio.paused, dur: fileAudio.duration || 0, time: () => fileAudio.currentTime,
      seek: (t) => { fileAudio.currentTime = t; }, play: () => fileAudio.play().catch(() => {}), pause: () => fileAudio.pause(),
      volume: (v) => { fileAudio.volume = v / 100; },
    };
  }
  if (!playerReady || !youtubeId(state?.config.youtubeUrl)) return null;
  const st = player.getPlayerState();
  return {
    playing: st === 1 || st === 3, dur: player.getDuration() || 0, time: () => player.getCurrentTime(),
    seek: (t) => player.seekTo(t, true), play: () => player.playVideo(), pause: () => player.pauseVideo(),
    volume: (v) => player.setVolume(v),
  };
}

function ensurePlayer() {
  const file = state?.config.musicFile;
  if (file) {
    if (fileAudio.getAttribute('src') !== file) { fileAudio.src = file; lastVol = -1; report({ audio: 'ready (file)' }); }
    if (playerReady) player.stopVideo();
    return;
  }
  if (fileAudio.getAttribute('src')) { fileAudio.pause(); fileAudio.removeAttribute('src'); fileAudio.load(); lastVol = -1; }
  const vid = youtubeId(state?.config.youtubeUrl);
  if (!vid) { if (playerReady) player.stopVideo(); report({ audio: 'no song set' }); return; }
  if (!window.YT?.Player) {
    if (!apiLoading) {
      apiLoading = true;
      window.onYouTubeIframeAPIReady = ensurePlayer;
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.onerror = () => report({ audio: 'youtube unreachable' });
      document.head.append(s);
    }
    return;
  }
  if (!player) {
    playerVid = vid;
    player = new YT.Player('ytPlayer', {
      width: 200, height: 200, videoId: vid,
      playerVars: { autoplay: 0, controls: 0, disablekb: 1, playsinline: 1, rel: 0, fs: 0, iv_load_policy: 3 },
      events: {
        onReady: () => { playerReady = true; player.setVolume(0); report({ audio: 'ready' }); },
        onError: (e) => report({ audio: [101, 150].includes(e.data) ? 'song blocks embedding' : `youtube error ${e.data}` }),
        onStateChange: (e) => { if (e.data === 1) { report({ audio: 'playing' }); $('#soundChip').hidden = true; } },
      },
    });
  } else if (playerReady && vid !== playerVid) {
    playerVid = vid;
    player.cueVideoById(vid);
  }
}

function syncMusic(pos, seg) {
  const m = joined && music();
  if (!m) return;
  const s = state.show, cfg = state.config;
  const shouldPlay = pos != null && pos >= 0 && s.pausedAt == null;
  const ducked = seg?.type === 'cake' && !s.extinguishedAt && state.mainDeviceId === deviceId; // quieter while the mic listens
  const target = !shouldPlay || cfg.muted || videoOn ? 0 : cfg.volume * (ducked ? .35 : 1); // music steps aside for the video
  curVol += clamp(target - curVol, -1.2, 1.2); // ~3 s fades at 60 fps
  if (Math.round(curVol) !== lastVol) m.volume((lastVol = Math.round(curVol)));

  const playing = m.playing;
  if (!shouldPlay) { if (playing && curVol < 1) m.pause(); return; }
  const now = performance.now();
  if (now < seekCooldown) return;
  const dur = m.dur;
  let expect = cfg.songStart + pos;
  if (dur > cfg.songStart + 5 && expect > dur - .5) expect = cfg.songStart + (pos % (dur - cfg.songStart - .5)); // loop the song
  if (!playing) {
    m.seek(expect); m.play();
    seekCooldown = now + 2500;
    if (!playAttemptAt) playAttemptAt = now;
    if (now - playAttemptAt > 5000) { $('#soundChip').hidden = false; report({ audio: 'blocked - needs a tap' }); }
  } else {
    playAttemptAt = 0;
    if (Math.abs(m.time() - expect) > .6) { m.seek(expect + .15); seekCooldown = now + 2500; }
  }
}
$('#soundChip').addEventListener('click', () => { playAttemptAt = 0; seekCooldown = 0; music()?.play(); if (videoOn) finale.play().catch(() => {}); });

// ---------------- finale video, started by the admin and synced to the shared clock ----------------
const finale = $('#finale');
let videoOn = false, videoCooldown = 0;
finale.addEventListener('playing', () => ($('#soundChip').hidden = true));
function syncVideo() {
  const s = state.show, file = state.config.videoFile;
  if ((finale.getAttribute('src') || '') !== file) {
    if (file) finale.src = file; else { finale.removeAttribute('src'); finale.load(); }
  }
  const t = s.videoAt == null || !file ? null : ((s.pausedAt ?? serverNow()) - s.videoAt) / 1000;
  videoOn = t != null && !finale.ended && !(finale.duration && t > finale.duration); // fades in during the 1.5 s lead, out once it has ended
  finale.classList.toggle('on', videoOn);
  if (!videoOn || !joined || t < 0 || s.pausedAt != null) {
    if (!finale.paused) finale.pause();
    if (t != null && t < 0 && finale.readyState && finale.currentTime > .1) finale.currentTime = 0;
    return;
  }
  finale.muted = state.config.muted;
  const now = performance.now();
  if (now < videoCooldown) return;
  if (finale.paused) {
    finale.currentTime = t;
    finale.play().catch(() => { $('#soundChip').hidden = false; });
    videoCooldown = now + 1500;
  } else if (Math.abs(finale.currentTime - t) > .4) {
    finale.currentTime = t + .1;
    videoCooldown = now + 2000;
  }
}

// ---------------- main loop: everything is derived from the shared clock ----------------
(function frame() {
  requestAnimationFrame(frame);
  if (!state) return;
  const s = state.show;
  const pos = s.startedAt == null ? null : ((s.pausedAt ?? serverNow()) - s.startedAt) / 1000;
  document.body.classList.toggle('paused', s.pausedAt != null);
  const seg = pos == null ? { type: 'standby' } : segmentAt(timeline, pos) ?? { type: 'intro' };
  const key = `${s.runId}:${seg.type}:${seg.i ?? ''}`;
  if (key !== currentKey) { currentKey = key; enter(seg, pos); }
  if (pos != null && seg.start != null) update(seg, pos);
  syncVideo();
  syncMusic(pos, seg);
})();

if (qs.has('autojoin')) join(); // kiosk mode: needs Chrome's autoplay flag (see README)
