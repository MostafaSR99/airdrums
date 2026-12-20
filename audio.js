// Rock kit playback: recorded samples ("The Black Pearl" kit by Glen MacArthur,
// GPL-2, see sounds/LICENSE-GPL-2.txt) with five loudness layers per piece,
// a rock-style stereo spread and a little room reverb.

const LAYERS = 5;
const SOUNDS = {
  //          mix   pan    reverb send
  kick:      [1.00,  0.00, 0.06],
  snare:     [0.95,  0.00, 0.22],
  tom1:      [0.85, -0.15, 0.18],
  tom2:      [0.85,  0.15, 0.18],
  floor:     [0.90,  0.40, 0.18],
  hihat:     [0.55, -0.35, 0.06],
  hihatOpen: [0.55, -0.35, 0.08],
  chick:     [0.50, -0.30, 0.05],
  crash:     [0.60, -0.45, 0.10],
  ride:      [0.55,  0.45, 0.08],
  cowbell:   [0.45,  0.30, 0.10],
};

let ctx = null, master = null, reverb = null, openHat = null;
const buffers = {}; // id -> [{ buffer, offset }] per layer

/** A short, slightly dark room: noise with an exponential decay. */
function makeRoom(seconds = 0.9) {
  const n = Math.floor(ctx.sampleRate * seconds), ir = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      lp += 0.35 * ((Math.random() * 2 - 1) - lp); // gentle low-pass
      d[i] = lp * Math.exp(-6 * i / n) * (i < 200 ? i / 200 : 1); // fades about 50 dB over its length
    }
  }
  return ir;
}

/** Where the sound actually starts (skips MP3 encoder silence), in seconds. */
function onset(buf) {
  const d = buf.getChannelData(0);
  let peak = 0; for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
  const th = peak * 0.02;
  for (let i = 0; i < d.length; i++) if (Math.abs(d[i]) > th) return Math.max(0, i - 22) / buf.sampleRate;
  return 0;
}

export async function initAudio(onProgress = () => {}) {
  // Lets Web Audio play even with the iPhone's silent switch on (Safari 17+).
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
  ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
  master = ctx.createGain();
  master.gain.value = 0.8;
  master.connect(ctx.destination);
  reverb = ctx.createConvolver();
  reverb.buffer = makeRoom();
  const wet = ctx.createGain();
  wet.gain.value = 0.5;
  reverb.connect(wet).connect(master);
  await ctx.resume(); // must happen inside the tap that started us

  const jobs = [];
  for (const id of Object.keys(SOUNDS)) for (let l = 1; l <= LAYERS; l++) jobs.push([id, l]);
  let done = 0;
  await Promise.all(jobs.map(async ([id, l]) => {
    const res = await fetch(`sounds/${id}-${l}.mp3`);
    if (!res.ok) throw new Error(`Missing sound ${id}-${l}`);
    const data = await res.arrayBuffer();
    const buffer = await new Promise((ok, fail) => ctx.decodeAudioData(data, ok, fail));
    (buffers[id] ??= [])[l - 1] = { buffer, offset: onset(buffer) };
    onProgress(++done, jobs.length);
  }));
}

export const resumeAudio = () => ctx?.resume();

/** Plays a sound at velocity 0..1. A closed hi-hat or the pedal cuts a ringing open hi-hat. */
export function playSound(id, velocity) {
  const layers = buffers[id];
  if (!ctx || !layers) return;
  if (ctx.state !== 'running') ctx.resume();
  const v = Math.min(Math.max(velocity, 0), 1);
  const now = ctx.currentTime;

  if ((id === 'hihat' || id === 'chick' || id === 'hihatOpen') && openHat) {
    openHat.g.gain.cancelScheduledValues(now);
    openHat.g.gain.setValueAtTime(openHat.g.gain.value, now);
    openHat.g.gain.linearRampToValueAtTime(0, now + 0.05);
    openHat = null;
  }

  // Pick the loudness layer, sometimes a neighbour, so repeated hits don't sound robotic.
  let layer = Math.min(LAYERS - 1, Math.floor(v * LAYERS));
  if (Math.random() < 0.3) layer = Math.min(LAYERS - 1, Math.max(0, layer + (Math.random() < 0.5 ? -1 : 1)));
  const { buffer, offset } = layers[layer];
  const [mix, pan, send] = SOUNDS[id];

  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.value = 1 + (Math.random() - 0.5) * 0.02;
  const g = ctx.createGain();
  g.gain.value = mix * (0.55 + 0.45 * v);
  const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
  if (p) { p.pan.value = pan; src.connect(g).connect(p).connect(master); } else src.connect(g).connect(master);
  const s = ctx.createGain();
  s.gain.value = send;
  g.connect(s).connect(reverb);
  src.start(0, offset);
  if (id === 'hihatOpen') openHat = { g };
}
