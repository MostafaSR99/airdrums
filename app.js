// AirDrums web version.
// Camera -> MediaPipe pose (+ optional tape colour tracking) -> stick/foot tracks
// -> stroke detection -> zone lookup -> Web Audio.
import { FilesetResolver, PoseLandmarker } from 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/vision_bundle.mjs';
import { PIECE, layoutKit, DEFAULT_ANCHOR, toLive, fromLive, clampRect, zoneAt } from './kit.js';
import { Slots, StrokeTracker, tuned, dist } from './detect.js';
import { drawKit } from './drawkit.js';
import { StickFinder } from './sticks.js';
import { initAudio, playSound, resumeAudio } from './audio.js';

const WASM_PATH = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm';
const MODEL_URL = {
  lite: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
  full: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task',
};

// ---------- Saved state (optional: private browsing may refuse) ----------

const store = {
  get(key, fallback) { try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} },
};

const settings = Object.assign({
  sensitivity: 1, stick: 0.25, model: 'auto', facing: 'user', skeleton: true,
  follow: true, lefty: false, sticks: false, stickColor: null, tol: 1, debug: false,
}, store.get('airdrums.settings.v1', {}));
const saveSettings = () => store.set('airdrums.settings.v1', settings);
if ((settings.rev ?? 0) < 3) { // new defaults: shorter stick guess, automatic tracking model
  Object.assign(settings, { stick: 0.25, model: 'auto', rev: 3 });
  saveSettings();
}
// 'auto' starts with the accurate model and drops to the fast one if the phone can't keep up.
let activeModel = settings.model === 'auto' ? 'full' : settings.model, modelLoadedAt = 0, switching = false;

let kit = store.get('airdrums.kit.v3', null);
if (!kit || !Array.isArray(kit.zones) || !kit.zones.every(z => PIECE[z.id]) || kit.zones.length !== Object.keys(PIECE).length) {
  kit = { anchor: structuredClone(DEFAULT_ANCHOR), zones: layoutKit(DEFAULT_ANCHOR.hip, DEFAULT_ANCHOR.scale, 16 / 9, settings.lefty) };
}
const saveKit = () => store.set('airdrums.kit.v3', kit);

// ---------- Pose ----------
// MediaPipe landmarks: 11/12 shoulders, 13/14 elbows, 15/16 wrists, 17/18 pinkies,
// 19/20 index fingers, 23/24 hips, 27/28 ankles, 29/30 heels, 31/32 toes.

const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [15, 19], [16, 20], [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [24, 26], [26, 28], [27, 29], [29, 31], [27, 31], [28, 30], [30, 32], [28, 32]];

/**
 * Where the stick strikes, without tape: just past the knuckles, in the direction the
 * hand points. (Extending the forearm throws the point far off when the forearm lies
 * flat, as in a crossed-arm hi-hat groove.) Falls back to the forearm direction when
 * the hand points aren't visible.
 */
function estimateTip(w, e, i, k, aspect) {
  const knuckles = i && k ? { x: (i.x + k.x) / 2, y: (i.y + k.y) / 2 } : i || k;
  const base = knuckles || w;
  const fl = e ? Math.hypot((w.x - e.x) * aspect, w.y - e.y) : 0;
  let dx = 0, dy = 0;
  if (knuckles) { dx = (knuckles.x - w.x) * aspect; dy = knuckles.y - w.y; }
  else if (e) { dx = (w.x - e.x) * aspect; dy = w.y - e.y; }
  const n = Math.hypot(dx, dy);
  if (!n || !fl) return { x: base.x, y: base.y };
  const len = fl * settings.stick;
  return { x: base.x + dx / n * len / aspect, y: base.y + dy / n * len };
}

function readPose(lm, aspect, mirror) {
  const P = lm.map(p => ({ x: mirror ? 1 - p.x : p.x, y: p.y, v: p.visibility ?? 1 }));
  const ok = (i, min = 0.3) => (P[i] && P[i].v >= min ? P[i] : null);
  const mid = (a, b) => (a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null);
  const sh = mid(ok(11, 0.5), ok(12, 0.5));
  const hip = mid(ok(23), ok(24));
  const scale = sh && hip ? Math.max(Math.hypot((sh.x - hip.x) * aspect, sh.y - hip.y), 0.05) : null;
  const arms = [[15, 13, 19, 17], [16, 14, 20, 18]].map(([w, e, i, k]) => {
    // Middle ground: fast strokes blur the wrist and lower its score, but very low
    // scores are the model guessing, which pulls the point off the hand.
    const W = ok(w, 0.25), E = ok(e, 0.25);
    return W ? { wrist: W, elbow: E, tip: estimateTip(W, E, ok(i), ok(k), aspect) } : null;
  }).filter(Boolean);
  // Middle of heel and toe moves for both heel-up and heel-down kicking.
  const feet = [[29, 31, 27], [30, 32, 28]].map(([h, t, a]) => mid(ok(h), ok(t)) ?? ok(a)).filter(Boolean);
  return { P, hip, scale, arms, feet };
}

// ---------- Camera + model ----------

const $ = id => document.getElementById(id);
const video = $('video'), canvas = $('stage'), g2 = canvas.getContext('2d');
let stream = null, landmarker = null, running = false;
const finder = new StickFinder();

async function startCamera() {
  stream?.getTracks().forEach(t => t.stop());
  stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    // Small frames: the pose model shrinks them anyway, and they arrive faster.
    video: { facingMode: settings.facing, width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 60 } },
  });
  video.srcObject = stream;
  video.classList.toggle('mirror', mirrored());
  await video.play();
  resetTracking();
}

// Body tracking runs in a background worker when the browser allows it, so taped
// tips, sound and drawing never wait for it. Otherwise it runs on this thread.
let worker = null, workerReady = false, workerBusy = false, delegate = '', where = '';

function startWorker() {
  return new Promise((resolve, reject) => {
    worker?.terminate();
    workerReady = false; workerBusy = false;
    worker = new Worker('pose-worker.js');
    const timer = setTimeout(() => reject(new Error('Tracking worker took too long to start')), 60000);
    worker.onmessage = ({ data }) => {
      if (data.type === 'ready') { clearTimeout(timer); workerReady = true; delegate = data.delegate; where = 'background'; resolve(); }
      else if (data.type === 'error') { clearTimeout(timer); reject(new Error(data.message)); }
      else if (data.type === 'pose') { workerBusy = false; stats.ms = data.ms; onPose(data.landmarks, data.ts); }
    };
    worker.onerror = e => { clearTimeout(timer); reject(new Error(e.message || 'worker error')); };
    worker.postMessage({ type: 'init', model: MODEL_URL[activeModel], wasm: WASM_PATH });
  });
}

async function loadModel() {
  if (window.Worker && window.createImageBitmap) {
    try { await startWorker(); landmarker?.close(); landmarker = null; modelLoadedAt = performance.now(); return; }
    catch (e) { console.warn('Background tracking unavailable, using the page instead:', e); worker?.terminate(); worker = null; }
  }
  const files = await FilesetResolver.forVisionTasks(WASM_PATH);
  landmarker?.close();
  landmarker = null;
  const make = d => PoseLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: MODEL_URL[activeModel], delegate: d },
    runningMode: 'VIDEO', numPoses: 1,
    minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
  });
  try { landmarker = await make('GPU'); delegate = 'GPU'; }
  catch (e) { console.warn('GPU failed, using CPU', e); landmarker = await make('CPU'); delegate = 'CPU'; }
  where = 'page';
  modelLoadedAt = performance.now();
}

const aspectNow = () => (video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9);
const mirrored = () => settings.facing === 'user';

/** Taped tips near the hands, in display (mirrored) coordinates. */
function findTips(p, aspect) {
  if (!settings.sticks || !settings.stickColor || !p.arms.length || !p.scale) return null;
  const r = 1.1 * p.scale, mx = x => (mirrored() ? 1 - x : x);
  const xs = p.arms.map(a => mx(a.wrist.x)), ys = p.arms.map(a => a.wrist.y);
  const roi = { x0: Math.min(...xs) - r / aspect, x1: Math.max(...xs) + r / aspect, y0: Math.min(...ys) - r, y1: Math.max(...ys) + r };
  const blobs = finder.find(video, roi, settings.stickColor, settings.tol).map(b => ({ x: mx(b.x), y: b.y, area: b.area }));
  // Each arm takes at most one tip: the biggest blob within stick reach of its own hand.
  // Anything else of that colour in the room is ignored.
  const out = [], used = new Set();
  for (const arm of p.arms) {
    let best = null;
    for (const b of blobs) {
      if (used.has(b) || dist(arm.wrist, b, aspect, p.scale) > 1.0) continue;
      const other = p.arms.find(o => o !== arm);
      if (other && dist(other.wrist, b, aspect, p.scale) < dist(arm.wrist, b, aspect, p.scale) * 0.7) continue; // clearly the other hand's
      if (!best || b.area > best.area) best = b;
    }
    if (best) { used.add(best); out.push({ x: best.x, y: best.y, area: best.area, a: arm.elbow ?? arm.wrist }); }
  }
  return out;
}

let lastVideoTime = -1;
const stats = { cam: [], pose: [], ms: 0 };
function onFrame() {
  if (!running) return;
  if (video.readyState >= 2 && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    const ts = performance.now();
    stats.cam.push(ts);
    if (worker && workerReady) {
      if (!workerBusy) { // hand the newest frame to the worker; skip frames while it's busy
        workerBusy = true;
        createImageBitmap(video)
          .then(bitmap => worker.postMessage({ type: 'frame', bitmap, ts }, [bitmap]))
          .catch(() => { workerBusy = false; });
      }
    } else if (landmarker) {
      let result = null;
      try { result = landmarker.detectForVideo(video, ts); } catch (e) { console.warn(e); }
      stats.ms = performance.now() - ts;
      onPose(result?.landmarks?.[0] ?? null, ts);
    }
    trackTips(ts / 1000); // taped tips: every camera frame
  }
  schedule();
}
// Drawing runs on its own loop so a slow frame of drawing never delays tracking.
function drawLoop() { if (running) { draw(); requestAnimationFrame(drawLoop); } }
const schedule = () => (video.requestVideoFrameCallback ? video.requestVideoFrameCallback(onFrame) : requestAnimationFrame(onFrame));

// ---------- Tracking + hits ----------

let pose = null, poseTime = 0, tips = null, lastTipT = -Infinity, handKind = 'hand';
let body = null, smoothScale = null;
let handSlots = new Slots(2), footSlots = new Slots(2);
let strokes = {};
let footRest = [[], []], pedalOpen = false;
const recentPoses = [], flashes = {}, marks = [], hitLog = [];

function resetTracking() {
  handSlots = new Slots(2); footSlots = new Slots(2); strokes = {}; footRest = [[], []];
}

function stroke(key, gen) {
  const s = strokes[key];
  if (s && s.gen === gen) return s.tr;
  return (strokes[key] = { gen, tr: new StrokeTracker() }).tr;
}

/** Zones as drawn and played right now (moved with the player when "follow me" is on). */
function liveZones() {
  return settings.follow && body ? kit.zones.map(z => toLive(z, kit.anchor, body)) : kit.zones;
}

function updateBody(p) {
  if (!p.hip || !p.scale || editing) return; // frozen while you're at the phone editing
  if (!body) { body = { hip: { ...p.hip }, scale: p.scale }; return; }
  const a = 0.05;
  body.hip.x += a * (p.hip.x - body.hip.x);
  body.hip.y += a * (p.hip.y - body.hip.y);
  body.scale += a * (p.scale - body.scale);
}

/** The foot nearest the hi-hat pedal opens the hi-hat when lifted off its resting height. */
function updatePedal(feet, t, scale, live) {
  const pedal = live.find(z => z.id === 'hhpedal');
  let best = -1, bestD = Infinity;
  feet.forEach((f, i) => {
    const hist = footRest[i];
    if (f) { hist.push([t, f.y]); }
    while (hist.length && t - hist[0][0] > 8) hist.shift(); // the floor: feet come back to it often
    if (f && pedal) {
      const d = Math.abs(f.x - (pedal.x + pedal.w / 2));
      if (d < bestD) { bestD = d; best = i; }
    }
  });
  if (best < 0) { pedalOpen = false; return; }
  const rest = Math.max(...footRest[best].map(h => h[1]));
  pedalOpen = (rest - feet[best].y) / scale > 0.08;
}

const tapeOn = () => settings.sticks && settings.stickColor;
const tapeSeen = t => tapeOn() && t - lastTipT < 0.4;

/** A new body pose (from the worker or this thread), `ts` in ms. */
function onPose(lm, ts, aspect = aspectNow()) {
  const t = ts / 1000;
  stats.pose.push(performance.now());
  const p = lm ? readPose(lm, aspect, mirrored()) : null;
  pose = p; poseTime = t;
  if (!p) return;
  updateBody(p);
  if (p.hip && p.scale) {
    recentPoses.push({ t, hip: p.hip, scale: p.scale });
    while (recentPoses.length && t - recentPoses[0].t > 0.6) recentPoses.shift();
  }
  const raw = p.scale ?? smoothScale ?? 0.3;
  smoothScale = smoothScale == null ? raw : 0.9 * smoothScale + 0.1 * raw;
  feetFromPose(p, t, aspect);
  // Without visible tape, the stick tips are guessed from the arms.
  if (!tapeSeen(t)) handsUpdate(p.arms.map(a => ({ ...a.tip, a: a.elbow ?? a.wrist })), 'hand', t, aspect);
}

/** Looks for taped tips near the last known hands, on every camera frame. */
function trackTips(t) {
  if (!tapeOn() || !pose?.arms.length || !pose.scale) { tips = null; return; }
  const aspect = aspectNow();
  tips = findTips(pose, aspect);
  if (tips?.length) { lastTipT = t; handsUpdate(tips, 'stick', t, aspect); }
  else if (tapeSeen(t)) handsUpdate([], 'stick', t, aspect); // brief loss (motion blur): wait
}

function handsUpdate(cands, kind, t, aspect) {
  if (kind !== handKind) { handKind = kind; handSlots = new Slots(2); }
  const scale = smoothScale ?? 0.3, live = liveZones(), tune = tuned(kind, settings.sensitivity);
  handSlots.assign(cands, t, aspect, scale, 0.9).forEach((pt, i) => {
    if (!pt) return;
    const st = stroke(kind + i, handSlots.gen[i]).update(pt, t, aspect, scale, tune);
    if (!st) return;
    if (st.rejected) return miss(st.rejected, st.point);
    const z = zoneAt(live, st.point, false);
    if (!z) return miss('no drum here', st.point);
    hit(z.id, z.id === 'hihat' && pedalOpen ? 'hihatOpen' : z.id, st.velocity, st.point);
  });
}

function feetFromPose(p, t, aspect) {
  const scale = smoothScale ?? 0.3, live = liveZones(), tune = tuned('foot', settings.sensitivity);
  const feet = footSlots.assign(p.feet, t, aspect, scale, 0.6);
  updatePedal(feet, t, scale, live);
  feet.forEach((pt, i) => {
    if (!pt) return;
    const st = stroke('f' + i, footSlots.gen[i]).update(pt, t, aspect, scale, tune);
    if (!st) return;
    if (st.rejected) return miss(st.rejected, st.point);
    const z = zoneAt(live, st.point, true);
    if (!z) return miss('no pedal here', st.point);
    hit(z.id, z.id === 'hhpedal' ? 'chick' : z.id, st.velocity, st.point);
  });
}

/** A stroke that didn't play: counted, and labelled on screen when debugging. */
const misses = [];
function miss(reason, point) {
  const now = performance.now();
  misses.push({ reason, point, t: now });
  while (misses.length && now - misses[0].t > 10000) misses.shift();
}

function hit(zoneId, sound, velocity, point) {
  const now = performance.now();
  playSound(sound, velocity);
  flashes[zoneId] = { t: now, v: velocity };
  if (point) marks.push({ point, t: now });
  hitLog.push({ id: zoneId, sound, velocity, t: now });
  if (hitLog.length > 300) hitLog.shift();
}

// ---------- Drawing ----------

let view = { x: 0, y: 0, w: 1, h: 1 }, dpr = 1;
const toX = x => view.x + x * view.w, toY = y => view.y + y * view.h;

function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 1.5); // the overlay doesn't need full retina sharpness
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

function label(text, x, y, size = 14) {
  g2.font = `700 ${size}px Archivo, system-ui, sans-serif`;
  g2.textAlign = 'center'; g2.textBaseline = 'middle';
  g2.lineWidth = 4; g2.strokeStyle = 'rgba(0,0,0,.7)';
  g2.strokeText(text, x, y);
  g2.fillStyle = '#fff'; g2.fillText(text, x, y);
}

function draw() {
  fitView();
  const now = performance.now();
  g2.setTransform(dpr, 0, 0, dpr, 0, 0);
  g2.clearRect(0, 0, innerWidth, innerHeight); // the camera <video> shows through underneath
  g2.fillStyle = 'rgba(0,0,0,.25)';
  g2.fillRect(view.x, view.y, view.w, view.h);

  const live = liveZones();
  const px = Object.fromEntries(live.map(z => [z.id, { x: toX(z.x), y: toY(z.y), w: z.w * view.w, h: z.h * view.h }]));
  const fx = id => {
    const f = flashes[id], age = f ? now - f.t : Infinity;
    const flash = Math.max(0, 1 - age / 280) * (0.6 + 0.4 * (f?.v ?? 1));
    const wobble = age < 900 ? 0.1 * (f?.v ?? 1) * Math.exp(-age / 250) * Math.sin(age / 45) : 0;
    return { flash, wobble };
  };
  drawKit(g2, px, { fx, pedalOpen, lefty: settings.lefty });

  if (editing) { // hit areas, names and resize handles
    for (const z of live) {
      const p = PIECE[z.id], r = px[z.id];
      g2.beginPath(); g2.roundRect(r.x, r.y, r.w, r.h, 10);
      g2.lineWidth = 2; g2.setLineDash([8, 5]); g2.strokeStyle = p.color; g2.stroke(); g2.setLineDash([]);
      label(p.name, r.x + r.w / 2, r.y + r.h / 2, r.w < 70 ? 12 : 14);
      g2.beginPath(); g2.arc(r.x + r.w, r.y + r.h, 11, 0, Math.PI * 2);
      g2.fillStyle = '#fff'; g2.fill();
      g2.strokeStyle = p.color; g2.lineWidth = 3; g2.stroke();
    }
  }

  const fresh = pose && now / 1000 - poseTime < 0.3;
  if (fresh && settings.skeleton) {
    g2.strokeStyle = 'rgba(255,255,255,.55)'; g2.lineWidth = 3; g2.beginPath();
    for (const [a, b] of BONES) {
      const A = pose.P[a], B = pose.P[b];
      if (A?.v > 0.3 && B?.v > 0.3) { g2.moveTo(toX(A.x), toY(A.y)); g2.lineTo(toX(B.x), toY(B.y)); }
    }
    g2.stroke();
    if (tips) for (const b of tips) { // what the tape tracker sees
      g2.beginPath(); g2.arc(toX(b.x), toY(b.y), 14, 0, Math.PI * 2);
      g2.strokeStyle = '#fff'; g2.lineWidth = 2; g2.setLineDash([4, 4]); g2.stroke(); g2.setLineDash([]);
    }
  }
  if (fresh) {
    // Sticks: from each wrist to the tracked tip nearest it.
    const aspect = aspectNow(), sc = smoothScale ?? 0.3;
    handSlots.s.forEach((s, i) => {
      if (!s || now / 1000 - s.t > 0.2) return;
      const w = pose.arms.map(a => a.wrist).sort((a, b) => dist(a, s, aspect, sc) - dist(b, s, aspect, sc))[0];
      if (w && dist(w, s, aspect, sc) < 1.3) {
        g2.strokeStyle = '#e9c891'; g2.lineWidth = 5; g2.lineCap = 'round';
        g2.beginPath(); g2.moveTo(toX(w.x), toY(w.y)); g2.lineTo(toX(s.x), toY(s.y)); g2.stroke();
      }
      g2.beginPath(); g2.arc(toX(s.x), toY(s.y), 9, 0, Math.PI * 2);
      g2.fillStyle = i ? '#3bc9db' : '#f783ac'; g2.fill();
      g2.strokeStyle = 'rgba(0,0,0,.6)'; g2.lineWidth = 2; g2.stroke();
    });
    footSlots.s.forEach(s => {
      if (!s || now / 1000 - s.t > 0.2) return;
      g2.beginPath(); g2.arc(toX(s.x), toY(s.y), 7, 0, Math.PI * 2);
      g2.fillStyle = '#fff'; g2.fill();
    });
  }

  if (settings.debug) for (const m of misses) { // why strokes didn't play
    const age = now - m.t;
    if (age > 900) continue;
    g2.globalAlpha = 1 - age / 900;
    label(m.reason, toX(m.point.x), toY(m.point.y) + 22, 13);
    g2.globalAlpha = 1;
  }

  while (marks.length && now - marks[0].t > 400) marks.shift();
  for (const m of marks) {
    const k = 1 - (now - m.t) / 400;
    g2.beginPath(); g2.arc(toX(m.point.x), toY(m.point.y), 10 + 26 * (1 - k), 0, Math.PI * 2);
    g2.strokeStyle = `rgba(255,255,255,${k})`; g2.lineWidth = 3; g2.stroke();
  }

  if (countdownEnd) label(String(Math.max(1, Math.ceil((countdownEnd - now) / 1000))), innerWidth / 2, innerHeight / 2, 120);
  if (sampling) label('Tap a taped stick tip', innerWidth / 2, view.y + 40, 22);
  updateHud(now);
}

let hudAt = 0;
function updateHud(now) {
  if (now - hudAt < 250) return;
  hudAt = now;
  for (const a of [stats.cam, stats.pose]) while (a.length && now - a[0] > 1000) a.shift();
  $('fps').textContent = `Camera ${stats.cam.length} fps · body ${stats.pose.length} fps`;
  if (settings.model === 'auto' && activeModel === 'full' && !switching && modelLoadedAt && now - modelLoadedAt > 5000 && stats.pose.length < 22) {
    switching = true; activeModel = 'lite';
    toast('Switching to fast tracking to keep up', 3000);
    loadModel().catch(e => console.warn(e)).finally(() => { switching = false; });
  }
  const ms = $('missStats');
  ms.hidden = !settings.debug;
  if (settings.debug) {
    const played = hitLog.filter(h => now - h.t < 10000).length;
    const why = {};
    for (const m of misses) why[m.reason] = (why[m.reason] || 0) + 1;
    const top = Object.entries(why).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([r, n]) => `${r} ${n}`).join(', ');
    ms.textContent = `Last 10 s: ${played} played, ${misses.length} missed${top ? ' (' + top + ')' : ''}`;
  }
  $('ms').textContent = `${activeModel === 'full' ? 'Accurate' : 'Fast'} model · ${stats.ms.toFixed(0)} ms · ${delegate || '…'} ${where === 'background' ? 'in background' : 'on page'} · ${video.videoWidth}×${video.videoHeight}`;
  const seen = pose && now / 1000 - poseTime < 0.3;
  $('track').textContent = seen ? 'Tracking you' : 'Looking for you…';
  $('track').className = seen ? 'ok' : 'no';
  const tape = $('tape');
  tape.hidden = !(settings.sticks && settings.stickColor);
  const tapeSeen = now / 1000 - lastTipT < 0.5;
  tape.textContent = tapeSeen ? 'Tape tips found' : 'Tape tips not found';
  tape.className = tapeSeen ? 'ok' : 'no';
}

// ---------- UI ----------

let editing = false, drag = null, countdownEnd = 0, toastTimer = 0, sampling = false;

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
    await initAudio((n, of) => setStatus(`Loading rock kit sounds… ${n} of ${of}`));
    setStatus('Starting camera…');
    await startCamera();
    setStatus('Loading body tracking… (first time takes a moment)');
    await loadModel();
    $('start').hidden = true;
    $('stats').hidden = false; $('tools').hidden = false;
    try { await navigator.wakeLock?.request('screen'); } catch {}
    running = true;
    schedule();
    requestAnimationFrame(drawLoop);
    toast(settings.follow ? 'Sit down and play. The kit follows you.' : 'Tap the gear, then “Fit kit to me”', 4000);
  } catch (e) {
    console.error(e);
    const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
    setStatus(denied ? 'Camera access was blocked. Allow the camera for this site in Settings › Safari › Camera, then reload.' : `Could not start: ${e.message || e}`, true);
    btn.disabled = false;
  }
});

document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'visible' && running) {
    try { await navigator.wakeLock?.request('screen'); } catch {}
    resumeAudio();
  }
});

const bSkel = $('bSkel'), bSetup = $('bSetup');
bSkel.setAttribute('aria-pressed', String(settings.skeleton));
bSkel.addEventListener('click', () => {
  settings.skeleton = !settings.skeleton; saveSettings();
  bSkel.setAttribute('aria-pressed', String(settings.skeleton));
});

$('bFlip').addEventListener('click', async () => {
  settings.facing = mirrored() ? 'environment' : 'user';
  saveSettings();
  try { await startCamera(); } catch { toast('Could not switch camera'); }
});

bSetup.addEventListener('click', () => {
  editing = !editing;
  sampling = false;
  bSetup.setAttribute('aria-pressed', String(editing));
  $('panel').hidden = !editing;
});

$('bMove').addEventListener('click', () => $('panel').classList.toggle('top'));

// Laying out the kit
function layoutAround(anchor) {
  kit = { anchor: { hip: { ...anchor.hip }, scale: anchor.scale }, zones: layoutKit(anchor.hip, anchor.scale, aspectNow(), settings.lefty) };
  saveKit();
}

function showFitLabel() { $('bFit').textContent = settings.follow ? 'Reset layout' : 'Fit kit to me (5 s)'; }
showFitLabel();

$('bFit').addEventListener('click', () => {
  if (settings.follow) { // the kit already sits on you: just restore the standard layout
    layoutAround(body ?? DEFAULT_ANCHOR);
    toast('Standard layout restored');
    return;
  }
  countdownEnd = performance.now() + 5000;
  $('panel').hidden = true;
  setTimeout(() => {
    countdownEnd = 0;
    $('panel').hidden = !editing;
    if (!recentPoses.length) { toast('I couldn’t see you. Make sure your head to feet are in the picture and try again.', 4000); return; }
    const n = recentPoses.length;
    layoutAround({
      hip: { x: recentPoses.reduce((a, p) => a + p.hip.x, 0) / n, y: recentPoses.reduce((a, p) => a + p.hip.y, 0) / n },
      scale: recentPoses.reduce((a, p) => a + p.scale, 0) / n,
    });
    toast('Kit fitted to you. Drag zones to fine-tune.');
  }, 5000);
});

const debug = $('debug');
debug.checked = settings.debug;
debug.addEventListener('change', () => { settings.debug = debug.checked; saveSettings(); });

const follow = $('follow'), lefty = $('lefty');
follow.checked = settings.follow; lefty.value = settings.lefty ? 'left' : 'right';
follow.addEventListener('change', () => {
  // Keep the kit where it is on screen when switching.
  if (body) {
    if (!follow.checked) kit.zones = liveZones(); // freeze where it is now
    kit.anchor = { hip: { ...body.hip }, scale: body.scale }; // zones are now relative to this body
  }
  settings.follow = follow.checked; saveSettings(); saveKit(); showFitLabel();
});
lefty.addEventListener('change', () => {
  settings.lefty = lefty.value === 'left'; saveSettings();
  layoutAround(settings.follow ? kit.anchor : (body ?? kit.anchor));
  toast(settings.lefty ? 'Left-handed kit' : 'Right-handed kit');
});

// Sliders
const sens = $('sens'), stick = $('stick'), model = $('model'), tol = $('tol'), tipMode = $('tipMode');
sens.value = settings.sensitivity; stick.value = settings.stick; model.value = settings.model; tol.value = settings.tol;
tipMode.value = settings.sticks ? 'tape' : 'hands';
const showVals = () => {
  $('sensV').textContent = (+settings.sensitivity).toFixed(2) + '×';
  $('stickV').textContent = (+settings.stick).toFixed(2);
  $('tolV').textContent = (+settings.tol).toFixed(1);
  const c = settings.stickColor;
  $('swatch').style.background = c ? `rgb(${c.rgb.join(',')})` : 'transparent';
  $('tapeOpts').hidden = !settings.sticks;
  $('stickRow').hidden = settings.sticks;
};
showVals();
sens.addEventListener('input', () => { settings.sensitivity = +sens.value; showVals(); saveSettings(); });
stick.addEventListener('input', () => { settings.stick = +stick.value; showVals(); saveSettings(); });
tol.addEventListener('input', () => { settings.tol = +tol.value; showVals(); saveSettings(); });
tipMode.addEventListener('change', () => {
  settings.sticks = tipMode.value === 'tape'; saveSettings(); showVals();
  if (settings.sticks && !settings.stickColor) startSampling();
});
model.addEventListener('change', async () => {
  settings.model = model.value; saveSettings();
  activeModel = settings.model === 'auto' ? 'full' : settings.model;
  toast('Loading model…', 10000);
  try { await loadModel(); toast('Model loaded'); } catch { toast('Could not load that model'); }
});

function startSampling() {
  sampling = true;
  toast('Hold a taped stick tip still in view, then tap it on the screen', 5000);
}
$('bSample').addEventListener('click', startSampling);

function sampleAt(p) {
  sampling = false;
  const nx = (p.x - view.x) / view.w, ny = (p.y - view.y) / view.h;
  if (nx < 0 || nx > 1 || ny < 0 || ny > 1) { toast('Tap inside the camera picture'); return; }
  const c = finder.sample(video, mirrored() ? 1 - nx : nx, ny);
  settings.stickColor = c; settings.sticks = true; tipMode.value = 'tape';
  saveSettings(); showVals();
  const skinLike = c.s < 0.2 ? c.v < 0.75 : (c.h < 45 && c.s < 0.6) || c.s < 0.3;
  toast(skinLike ? 'Colour saved, but it looks close to skin, wood or the background. Bright neon tape works best.'
    : 'Tape colour saved. The dashed circles show the tips it finds.', 4500);
}

// Pointer: tape sampling, zone editing (setup open) or tap-to-hear (setup closed).
const css = e => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
const inside = (p, z) => p.x >= toX(z.x) && p.x <= toX(z.x + z.w) && p.y >= toY(z.y) && p.y <= toY(z.y + z.h);

canvas.addEventListener('pointerdown', e => {
  if (!running) return;
  const p = css(e);
  if (sampling) { sampleAt(p); return; }
  const list = liveZones().map((z, i) => ({ z, i })).reverse(); // topmost first
  if (editing) {
    let found = list.find(({ z }) => Math.hypot(p.x - toX(z.x + z.w), p.y - toY(z.y + z.h)) < 26);
    let mode = 'size';
    if (!found) { found = list.find(({ z }) => inside(p, z)); mode = 'move'; }
    if (found) { drag = { i: found.i, mode, start: { ...found.z }, p0: p }; canvas.setPointerCapture(e.pointerId); }
  } else {
    const f = list.find(({ z }) => inside(p, z));
    if (f) hit(f.z.id, f.z.id === 'hhpedal' ? 'chick' : f.z.id, 0.8, null);
  }
});

canvas.addEventListener('pointermove', e => {
  if (!drag) return;
  const p = css(e), dx = (p.x - drag.p0.x) / view.w, dy = (p.y - drag.p0.y) / view.h, s = drag.start;
  const live = clampRect(drag.mode === 'move' ? { ...s, x: s.x + dx, y: s.y + dy } : { ...s, w: s.w + dx, h: s.h + dy });
  kit.zones[drag.i] = settings.follow && body ? fromLive(live, kit.anchor, body) : live;
});

const endDrag = () => { if (drag) { drag = null; saveKit(); } };
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

// Small hook for automated tests and console debugging.
window.airdrums = {
  feed(landmarks, tSec, aspect = 16 / 9, tipsFound = null) {
    if (tipsFound?.length) lastTipT = tSec;
    const m = settings.facing; settings.facing = 'environment'; // test poses are given unmirrored
    onPose(landmarks, tSec * 1000, aspect);
    settings.facing = m;
    if (tipsFound?.length) handsUpdate(tipsFound, 'stick', tSec, aspect);
  },
  get engine() { return { where, delegate }; },
  hits: hitLog, settings,
  tap(id) { hit(id, id, 0.9, null); },
  get zones() { return liveZones(); },
  get pedalOpen() { return pedalOpen; },
};
