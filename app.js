// AirDrums web prototype.
// Camera -> MediaPipe pose -> stroke detection -> zone lookup -> Web Audio.
import { FilesetResolver, PoseLandmarker } from 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/vision_bundle.mjs';

const WASM_PATH = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm';
const MODEL_URL = {
  lite: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
  full: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task',
};

// ---------- Kit ----------

const PIECES = [
  { id: 'kick',    name: 'Kick',      color: '#ff4d4d', foot: true },
  { id: 'snare',   name: 'Snare',     color: '#ff9f1c' },
  { id: 'hihat',   name: 'Hi-hat',    color: '#ffd43b' },
  { id: 'tom',     name: 'Tom',       color: '#51cf66' },
  { id: 'floor',   name: 'Floor tom', color: '#38d9a9' },
  { id: 'crash',   name: 'Crash',     color: '#4dabf7' },
  { id: 'ride',    name: 'Ride',      color: '#748ffc' },
  { id: 'cowbell', name: 'Cowbell',   color: '#da77f2' },
];
const PIECE = Object.fromEntries(PIECES.map(p => [p.id, p]));

// Default layout in torso lengths relative to the hip center: [dx, dy, w, h].
// +x is screen right (your right in the mirrored view), +y is down.
const SPOTS = {
  hihat:   [-1.05, -0.25, 0.60, 0.35],
  snare:   [-0.40,  0.10, 0.60, 0.35],
  tom:     [-0.20, -0.45, 0.50, 0.30],
  floor:   [ 0.75,  0.15, 0.60, 0.35],
  crash:   [-1.15, -0.90, 0.70, 0.40],
  ride:    [ 1.15, -0.65, 0.70, 0.40],
  cowbell: [ 0.45, -0.50, 0.40, 0.25],
  kick:    [ 0.20,  1.10, 0.80, 0.45],
};

function clampRect(r, min = 0.04) {
  const w = Math.min(Math.max(r.w, min), 1), h = Math.min(Math.max(r.h, min), 1);
  return { ...r, w, h, x: Math.min(Math.max(r.x, 0), 1 - w), y: Math.min(Math.max(r.y, 0), 1 - h) };
}

function layoutKit(hip, torso, aspect) {
  const tx = torso / aspect;
  return PIECES.map(p => {
    const [dx, dy, sw, sh] = SPOTS[p.id];
    const w = sw * tx, h = sh * torso;
    return clampRect({ id: p.id, x: hip.x + dx * tx - w / 2, y: hip.y + dy * torso - h / 2, w, h });
  });
}
const defaultKit = () => layoutKit({ x: 0.5, y: 0.55 }, 0.3, 16 / 9);

// ---------- Storage (optional: private mode may refuse) ----------

const store = {
  get(key, fallback) { try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} },
};

let zones = store.get('airdrums.zones.v1', null);
if (!Array.isArray(zones) || zones.length !== PIECES.length || !zones.every(z => PIECE[z.id])) zones = defaultKit();
const settings = Object.assign({ sensitivity: 1, stick: 0.6, model: 'lite', facing: 'user', skeleton: true },
  store.get('airdrums.settings.v1', {}));
const saveZones = () => store.set('airdrums.zones.v1', zones);
const saveSettings = () => store.set('airdrums.settings.v1', settings);

// ---------- Audio ----------

let ctx, master;
const buffers = {};

function renderSounds(sr) {
  const TAU = Math.PI * 2, rnd = () => Math.random() * 2 - 1;
  const gen = (dur, f) => { const n = Math.floor(sr * dur), a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = f(i / sr); return a; };
  const hp = (x, fc) => {
    const rc = 1 / (TAU * fc), k = rc / (rc + 1 / sr), y = new Float32Array(x.length);
    for (let i = 1; i < x.length; i++) y[i] = k * (y[i - 1] + x[i] - x[i - 1]);
    return y;
  };
  const sq = (f, t) => ((f * t) % 1) < 0.5 ? 1 : -1;
  const METAL = [205.3, 304.4, 369.6, 522.7, 540, 800];
  const cymbal = (dur, decay, fc, mix, pitch) => {
    const raw = gen(dur, t => { let m = 0; for (const f of METAL) m += sq(f * pitch, t); return (m / 6) * (1 - mix) + rnd() * mix; });
    return hp(hp(raw, fc), fc).map((x, i) => { const t = i / sr; return x * Math.exp(-decay * t) * Math.min(1, t / 0.002); });
  };
  const tom = base => gen(0.6, t =>
    Math.sin(TAU * (base * t + base * 0.6 / 12 * (1 - Math.exp(-12 * t)))) * Math.exp(-8 * t) +
    (t < 0.01 ? rnd() * (1 - t / 0.01) * 0.2 : 0));

  const raw = {
    kick: gen(0.5, t =>
      Math.sin(TAU * (50 * t + (110 / 30) * (1 - Math.exp(-30 * t)))) * Math.exp(-7 * t) +
      (t < 0.004 ? rnd() * (1 - t / 0.004) * 0.4 : 0)),
    snare: (() => {
      const noise = hp(gen(0.3, rnd), 1500);
      return noise.map((n, i) => { const t = i / sr;
        return Math.sin(TAU * 185 * t) * Math.exp(-25 * t) * 0.6 + Math.sin(TAU * 330 * t) * Math.exp(-30 * t) * 0.3 + n * Math.exp(-16 * t) * 0.9; });
    })(),
    hihat: cymbal(0.15, 40, 7000, 0.6, 1),
    crash: cymbal(2.0, 2.2, 4000, 0.7, 1),
    ride: cymbal(1.8, 2.0, 3000, 0.3, 1.6).map((x, i) => { const t = i / sr;
      return x + (Math.sin(TAU * 2400 * t) * 0.15 + Math.sin(TAU * 3700 * t) * 0.1) * Math.exp(-6 * t); }),
    tom: tom(190),
    floor: tom(95),
    cowbell: hp(gen(0.4, t => (sq(587, t) + sq(845, t)) * 0.5 * (0.7 * Math.exp(-14 * t) + 0.3 * Math.exp(-4 * t))), 400),
  };
  const GAIN = { kick: 0.95, snare: 0.9, tom: 0.85, floor: 0.85, crash: 0.6, hihat: 0.5, ride: 0.5, cowbell: 0.5 };
  for (const [id, data] of Object.entries(raw)) {
    let peak = 0; for (const v of data) peak = Math.max(peak, Math.abs(v));
    const k = GAIN[id] / (peak || 1);
    const buf = ctx.createBuffer(1, data.length, sr);
    buf.copyToChannel(data.map(v => v * k), 0);
    buffers[id] = buf;
  }
}

async function initAudio() {
  // Lets Web Audio play even when the iPhone's silent switch is on (Safari 17+).
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
  ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
  master = ctx.createGain();
  master.gain.value = 0.85;
  master.connect(ctx.destination);
  renderSounds(ctx.sampleRate);
  await ctx.resume();
}

const hitLog = []; // for testing and future stats
function play(id, velocity) {
  hitLog.push({ id, velocity, t: performance.now() });
  if (hitLog.length > 200) hitLog.shift();
  flashes[id] = { t: performance.now(), v: velocity };
  if (!ctx || !buffers[id]) return;
  if (ctx.state !== 'running') ctx.resume();
  const src = ctx.createBufferSource();
  src.buffer = buffers[id];
  const g = ctx.createGain();
  g.gain.value = 0.1 + 0.9 * Math.pow(Math.min(Math.max(velocity, 0), 1), 1.4);
  src.connect(g).connect(master);
  src.start();
}

// ---------- Hit detection ----------
// A hit is a fast downward stroke that brakes hard or bounces back, long enough
// to rule out tracking jitter. Speeds are in torso lengths per second.

const TUNING = {
  hand: { start: 1.4, max: 7.0, travel: 0.12 },
  foot: { start: 0.5, max: 3.0, travel: 0.04 },
  refractory: 0.07,
};

class StrokeTracker {
  constructor() { this.last = null; this.vy = 0; this.inStroke = false; this.peak = 0; this.low = null; this.top = 0; this.lastHit = -Infinity; this.recent = []; }
  update(p, t, scale, start, max, travel) {
    this.recent.push([t, p.y]);
    while (this.recent.length && t - this.recent[0][0] > 0.3) this.recent.shift();
    const last = this.last; this.last = { x: p.x, y: p.y, t };
    if (!last) return null;
    const dt = t - last.t;
    if (dt <= 0.001 || dt >= 0.15) { this.inStroke = false; this.vy = 0; return null; }

    const vy = (p.y - last.y) / dt / Math.max(scale, 0.05); // + = downward
    this.vy = 0.65 * vy + 0.35 * this.vy;

    if (this.vy > start) {
      if (!this.inStroke) {
        this.inStroke = true; this.peak = 0; this.low = { x: p.x, y: p.y };
        this.top = Math.min(...this.recent.map(r => r[1])); // where the stroke started
      }
      this.peak = Math.max(this.peak, this.vy);
      if (p.y > this.low.y) this.low = { x: p.x, y: p.y };
      return null;
    }
    if (!this.inStroke) return null;
    if (p.y > this.low.y) this.low = { x: p.x, y: p.y };
    if (this.vy >= this.peak * 0.25) return null; // still moving down
    this.inStroke = false;
    if ((this.low.y - this.top) / Math.max(scale, 0.05) < travel) return null;
    if (t - this.lastHit <= TUNING.refractory) return null;
    this.lastHit = t;
    const n = (this.peak - start) / Math.max(max - start, 0.01);
    return { point: this.low, velocity: 0.15 + 0.85 * Math.min(Math.max(n, 0), 1) };
  }
}

const LIMBS = [
  { id: 'lh', foot: false, color: '#f783ac' },
  { id: 'rh', foot: false, color: '#3bc9db' },
  { id: 'lf', foot: true, color: '#ffffff' },
  { id: 'rf', foot: true, color: '#ffffff' },
];
const trackers = {};
let smoothScale = null;

function zoneAt(p, foot) {
  let best = null, bestD = Infinity;
  for (const z of zones) {
    if (!!PIECE[z.id].foot !== foot) continue;
    const m = 0.01;
    if (p.x < z.x - m || p.x > z.x + z.w + m || p.y < z.y - m || p.y > z.y + z.h + m) continue;
    const d = Math.hypot(p.x - (z.x + z.w / 2), p.y - (z.y + z.h / 2));
    if (d < bestD) { bestD = d; best = z; }
  }
  return best;
}

function detectHits(pose, t) {
  const raw = pose.scale ?? smoothScale ?? 0.3;
  smoothScale = smoothScale == null ? raw : 0.9 * smoothScale + 0.1 * raw;
  const s = settings.sensitivity;
  const hits = [];
  for (const limb of LIMBS) {
    const p = pose.strikes[limb.id];
    if (!p) continue; // keep state: a frame or two of blur shouldn't break a stroke
    const tune = limb.foot ? TUNING.foot : TUNING.hand;
    const tr = trackers[limb.id] ??= new StrokeTracker();
    const stroke = tr.update(p, t, smoothScale, tune.start / s, tune.max, tune.travel / s);
    if (!stroke) continue;
    const z = zoneAt(stroke.point, limb.foot);
    if (z) hits.push({ id: z.id, velocity: stroke.velocity, point: stroke.point, limb: limb.id });
  }
  return hits;
}

// ---------- Pose ----------
// MediaPipe landmarks: 11/12 shoulders, 13/14 elbows, 15/16 wrists, 23/24 hips,
// 25/26 knees, 27/28 ankles, 29/30 heels, 31/32 toes.

const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [24, 26], [26, 28], [27, 29], [29, 31], [27, 31], [28, 30], [30, 32], [28, 32]];

function readPose(lm, aspect, mirror) {
  const P = lm.map(p => ({ x: mirror ? 1 - p.x : p.x, y: p.y, v: p.visibility ?? 1 }));
  const ok = (i, min = 0.3) => (P[i] && P[i].v >= min ? P[i] : null);
  const mid = (a, b) => (a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null);
  const sh = mid(ok(11, 0.5), ok(12, 0.5));
  const hip = mid(ok(23), ok(24));
  const scale = sh && hip ? Math.max(Math.hypot((sh.x - hip.x) * aspect, sh.y - hip.y), 0.05) : null;
  const tip = (w, e) => (!w ? null : !e ? { x: w.x, y: w.y }
    : { x: w.x + (w.x - e.x) * settings.stick, y: w.y + (w.y - e.y) * settings.stick });
  return {
    P, hip, scale,
    strikes: {
      lh: tip(ok(15), ok(13)),
      rh: tip(ok(16), ok(14)),
      // Middle of heel and toe moves for both heel-up and heel-down kicking.
      lf: mid(ok(29), ok(31)) ?? ok(27),
      rf: mid(ok(30), ok(32)) ?? ok(28),
    },
    wrists: { lh: ok(15), rh: ok(16) },
  };
}

// ---------- Camera + model ----------

const $ = id => document.getElementById(id);
const video = $('video'), canvas = $('stage'), g2 = canvas.getContext('2d');
let stream = null, landmarker = null, running = false;
let pose = null, poseTime = 0;
const recentPoses = [];
const flashes = {};
const stats = { frames: [], ms: 0 };

async function startCamera() {
  stream?.getTracks().forEach(t => t.stop());
  stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: settings.facing, width: { ideal: 960 }, height: { ideal: 540 }, frameRate: { ideal: 60 } },
  });
  video.srcObject = stream;
  await video.play();
  for (const k in trackers) delete trackers[k];
}

async function loadModel() {
  const files = await FilesetResolver.forVisionTasks(WASM_PATH);
  landmarker?.close();
  landmarker = null;
  const make = delegate => PoseLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: MODEL_URL[settings.model], delegate },
    runningMode: 'VIDEO', numPoses: 1,
    minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
  });
  try { landmarker = await make('GPU'); } catch (e) { console.warn('GPU failed, using CPU', e); landmarker = await make('CPU'); }
}

let lastVideoTime = -1;
function onFrame() {
  if (!running) return;
  if (landmarker && video.readyState >= 2 && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    const t0 = performance.now();
    let result = null;
    try { result = landmarker.detectForVideo(video, t0); } catch (e) { console.warn(e); }
    stats.ms = performance.now() - t0;
    stats.frames.push(t0);
    const lm = result?.landmarks?.[0];
    handlePose(lm ? readPose(lm, video.videoWidth / video.videoHeight, settings.facing === 'user') : null, t0 / 1000);
  }
  draw();
  schedule();
}
const schedule = () => (video.requestVideoFrameCallback ? video.requestVideoFrameCallback(onFrame) : requestAnimationFrame(onFrame));

function handlePose(p, t) {
  pose = p; poseTime = t;
  if (!p) return;
  if (p.hip && p.scale) {
    recentPoses.push({ t, hip: p.hip, scale: p.scale });
    while (recentPoses.length && t - recentPoses[0].t > 0.6) recentPoses.shift();
  }
  for (const h of detectHits(p, t)) {
    play(h.id, h.velocity);
    marks.push({ ...h, t: performance.now() });
  }
}
const marks = [];

// ---------- Drawing ----------

let view = { x: 0, y: 0, w: 1, h: 1 }, dpr = 1;
const toX = x => view.x + x * view.w, toY = y => view.y + y * view.h;

function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(innerWidth * dpr);
  canvas.height = Math.round(innerHeight * dpr);
  canvas.style.width = innerWidth + 'px';
  canvas.style.height = innerHeight + 'px';
}
addEventListener('resize', resize);
resize();

function fitView() {
  const vw = video.videoWidth || 16, vh = video.videoHeight || 9;
  const s = Math.min(innerWidth / vw, innerHeight / vh);
  view = { w: vw * s, h: vh * s, x: (innerWidth - vw * s) / 2, y: (innerHeight - vh * s) / 2 };
}

function roundRect(x, y, w, h, r) {
  g2.beginPath();
  g2.roundRect ? g2.roundRect(x, y, w, h, r) : g2.rect(x, y, w, h);
}

function draw() {
  fitView();
  const now = performance.now();
  g2.setTransform(dpr, 0, 0, dpr, 0, 0);
  g2.fillStyle = '#0d0e11';
  g2.fillRect(0, 0, innerWidth, innerHeight);

  if (video.readyState >= 2) {
    g2.save();
    if (settings.facing === 'user') { g2.translate(view.x + view.w, view.y); g2.scale(-1, 1); g2.drawImage(video, 0, 0, view.w, view.h); }
    else g2.drawImage(video, view.x, view.y, view.w, view.h);
    g2.restore();
    g2.fillStyle = 'rgba(0,0,0,.28)';
    g2.fillRect(view.x, view.y, view.w, view.h);
  }

  // Zones
  for (const z of zones) {
    const p = PIECE[z.id], f = flashes[z.id];
    const k = f ? Math.max(0, 1 - (now - f.t) / 300) : 0;
    const x = toX(z.x), y = toY(z.y), w = z.w * view.w, h = z.h * view.h;
    const grow = k * 0.06;
    roundRect(x - w * grow / 2, y - h * grow / 2, w * (1 + grow), h * (1 + grow), 12);
    g2.globalAlpha = 0.16 + 0.6 * k * (0.5 + 0.5 * (f?.v ?? 1));
    g2.fillStyle = p.color; g2.fill();
    g2.globalAlpha = 1;
    g2.lineWidth = editing ? 3 : 2;
    g2.setLineDash(editing ? [8, 5] : []);
    g2.strokeStyle = p.color; g2.stroke();
    g2.setLineDash([]);
    g2.font = '700 14px Archivo, system-ui, sans-serif';
    g2.textAlign = 'center'; g2.textBaseline = 'middle';
    g2.lineWidth = 4; g2.strokeStyle = 'rgba(0,0,0,.7)';
    g2.strokeText(p.name, x + w / 2, y + h / 2);
    g2.fillStyle = '#fff'; g2.fillText(p.name, x + w / 2, y + h / 2);
    if (editing) {
      g2.beginPath(); g2.arc(x + w, y + h, 11, 0, Math.PI * 2);
      g2.fillStyle = '#fff'; g2.fill();
      g2.strokeStyle = p.color; g2.lineWidth = 3; g2.stroke();
    }
  }

  // Skeleton and sticks
  if (pose && performance.now() / 1000 - poseTime < 0.3) {
    if (settings.skeleton) {
      g2.strokeStyle = 'rgba(255,255,255,.55)'; g2.lineWidth = 3; g2.beginPath();
      for (const [a, b] of BONES) {
        const A = pose.P[a], B = pose.P[b];
        if (A?.v > 0.3 && B?.v > 0.3) { g2.moveTo(toX(A.x), toY(A.y)); g2.lineTo(toX(B.x), toY(B.y)); }
      }
      g2.stroke();
    }
    for (const limb of LIMBS) {
      const s = pose.strikes[limb.id];
      if (!s) continue;
      const w = pose.wrists[limb.id];
      if (w) { // virtual stick
        g2.strokeStyle = '#e9c891'; g2.lineWidth = 5; g2.lineCap = 'round';
        g2.beginPath(); g2.moveTo(toX(w.x), toY(w.y)); g2.lineTo(toX(s.x), toY(s.y)); g2.stroke();
      }
      g2.beginPath(); g2.arc(toX(s.x), toY(s.y), limb.foot ? 7 : 9, 0, Math.PI * 2);
      g2.fillStyle = limb.color; g2.fill();
      g2.strokeStyle = 'rgba(0,0,0,.6)'; g2.lineWidth = 2; g2.stroke();
    }
  }

  // Hit markers
  while (marks.length && now - marks[0].t > 400) marks.shift();
  for (const m of marks) {
    const k = 1 - (now - m.t) / 400;
    g2.beginPath(); g2.arc(toX(m.point.x), toY(m.point.y), 10 + 26 * (1 - k), 0, Math.PI * 2);
    g2.strokeStyle = `rgba(255,255,255,${k})`; g2.lineWidth = 3; g2.stroke();
  }

  // Fit countdown
  if (countdownEnd) {
    const left = Math.ceil((countdownEnd - now) / 1000);
    g2.font = '800 120px Archivo, system-ui, sans-serif';
    g2.textAlign = 'center'; g2.textBaseline = 'middle';
    g2.lineWidth = 8; g2.strokeStyle = 'rgba(0,0,0,.6)';
    g2.strokeText(String(left), innerWidth / 2, innerHeight / 2);
    g2.fillStyle = '#ff5a1f'; g2.fillText(String(left), innerWidth / 2, innerHeight / 2);
  }

  updateHud(now);
}

let hudAt = 0;
function updateHud(now) {
  if (now - hudAt < 250) return;
  hudAt = now;
  while (stats.frames.length && now - stats.frames[0] > 1000) stats.frames.shift();
  $('fps').textContent = `${stats.frames.length} fps`;
  $('ms').textContent = `${stats.ms.toFixed(0)} ms tracking`;
  const seen = pose && now / 1000 - poseTime < 0.3;
  $('track').textContent = seen ? 'Tracking you' : 'Looking for you…';
  $('track').className = seen ? 'ok' : 'no';
}

// ---------- UI ----------

let editing = false, drag = null, countdownEnd = 0, toastTimer = 0;

function toast(msg, ms = 2600) {
  const el = $('toast');
  el.textContent = msg; el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

function setStatus(msg, err = false) { const el = $('status'); el.textContent = msg; el.className = err ? 'err' : ''; }

$('go').addEventListener('click', async () => {
  const btn = $('go');
  btn.disabled = true;
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot use the camera here. Open the page over https in Safari or Chrome.');
    setStatus('Starting sound…');
    await initAudio();
    setStatus('Starting camera…');
    await startCamera();
    setStatus('Loading body tracking… (first time takes a moment)');
    await loadModel();
    $('start').hidden = true;
    $('stats').hidden = false; $('tools').hidden = false;
    try { await navigator.wakeLock?.request('screen'); } catch {}
    running = true;
    schedule();
    toast('Tap the gear, then “Fit kit to me”', 4000);
  } catch (e) {
    console.error(e);
    const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
    setStatus(denied ? 'Camera access was blocked. Allow the camera for this site in Settings › Safari › Camera, then reload.' : `Could not start: ${e.message || e}`, true);
    btn.disabled = false;
  }
});

// Re-acquire the wake lock when coming back to the tab.
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'visible' && running) {
    try { await navigator.wakeLock?.request('screen'); } catch {}
    ctx?.resume();
  }
});

const bSkel = $('bSkel'), bSetup = $('bSetup');
bSkel.setAttribute('aria-pressed', String(settings.skeleton));
bSkel.addEventListener('click', () => {
  settings.skeleton = !settings.skeleton; saveSettings();
  bSkel.setAttribute('aria-pressed', String(settings.skeleton));
});

$('bFlip').addEventListener('click', async () => {
  settings.facing = settings.facing === 'user' ? 'environment' : 'user';
  saveSettings();
  try { await startCamera(); } catch (e) { toast('Could not switch camera'); }
});

bSetup.addEventListener('click', () => {
  editing = !editing;
  bSetup.setAttribute('aria-pressed', String(editing));
  $('panel').hidden = !editing;
});

$('bFit').addEventListener('click', () => {
  countdownEnd = performance.now() + 5000;
  $('panel').hidden = true;
  setTimeout(fitKit, 5000);
});

function fitKit() {
  countdownEnd = 0;
  $('panel').hidden = !editing;
  if (!recentPoses.length) { toast('I couldn’t see you. Make sure your head to knees are in the picture and try again.', 4000); return; }
  const n = recentPoses.length;
  const hip = { x: recentPoses.reduce((a, p) => a + p.hip.x, 0) / n, y: recentPoses.reduce((a, p) => a + p.hip.y, 0) / n };
  const scale = recentPoses.reduce((a, p) => a + p.scale, 0) / n;
  zones = layoutKit(hip, scale, view.w / view.h);
  saveZones();
  toast('Kit fitted to you. Drag zones to fine-tune.');
}

$('bMove').addEventListener('click', () => $('panel').classList.toggle('top'));
$('bReset').addEventListener('click', () => { zones = defaultKit(); saveZones(); toast('Kit reset'); });

const sens = $('sens'), stick = $('stick'), model = $('model');
sens.value = settings.sensitivity; stick.value = settings.stick; model.value = settings.model;
const showVals = () => { $('sensV').textContent = (+settings.sensitivity).toFixed(2) + '×'; $('stickV').textContent = (+settings.stick).toFixed(2); };
showVals();
sens.addEventListener('input', () => { settings.sensitivity = +sens.value; showVals(); saveSettings(); });
stick.addEventListener('input', () => { settings.stick = +stick.value; showVals(); saveSettings(); });
model.addEventListener('change', async () => {
  settings.model = model.value; saveSettings();
  toast('Loading model…', 10000);
  try { await loadModel(); toast('Model loaded'); } catch (e) { toast('Could not load that model'); }
});

// Zone editing (setup open) or tap-to-hear (setup closed).
const css = e => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

canvas.addEventListener('pointerdown', e => {
  if (!running) return;
  const p = css(e);
  const list = [...zones].reverse(); // topmost first
  if (editing) {
    for (const z of list) {
      if (Math.hypot(p.x - toX(z.x + z.w), p.y - toY(z.y + z.h)) < 26) { drag = { z, mode: 'size', start: { ...z }, p0: p }; break; }
    }
    if (!drag) for (const z of list) {
      if (p.x >= toX(z.x) && p.x <= toX(z.x + z.w) && p.y >= toY(z.y) && p.y <= toY(z.y + z.h)) { drag = { z, mode: 'move', start: { ...z }, p0: p }; break; }
    }
    if (drag) canvas.setPointerCapture(e.pointerId);
  } else {
    const z = list.find(z => p.x >= toX(z.x) && p.x <= toX(z.x + z.w) && p.y >= toY(z.y) && p.y <= toY(z.y + z.h));
    if (z) play(z.id, 0.8);
  }
});

canvas.addEventListener('pointermove', e => {
  if (!drag) return;
  const p = css(e), dx = (p.x - drag.p0.x) / view.w, dy = (p.y - drag.p0.y) / view.h, s = drag.start;
  const next = drag.mode === 'move' ? { ...s, x: s.x + dx, y: s.y + dy } : { ...s, w: s.w + dx, h: s.h + dy };
  Object.assign(drag.z, clampRect(next));
});

const endDrag = () => { if (drag) { drag = null; saveZones(); } };
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

// Small hook for automated tests and debugging in the console.
window.airdrums = {
  feed(landmarks, tSec, aspect = 16 / 9) { handlePose(readPose(landmarks, aspect, false), tSec); },
  hits: hitLog, settings, get zones() { return zones; },
};
