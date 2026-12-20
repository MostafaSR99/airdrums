// Synthesized drum sounds played through Web Audio.

let ctx = null, master = null, openHat = null;
const buffers = {};

function render(sr) {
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
  const tom = base => gen(0.7, t =>
    Math.sin(TAU * (base * t + base * 0.6 / 12 * (1 - Math.exp(-12 * t)))) * Math.exp(-7 * t) +
    (t < 0.01 ? rnd() * (1 - t / 0.01) * 0.2 : 0));

  const snd = {
    kick: gen(0.5, t =>
      Math.sin(TAU * (50 * t + (110 / 30) * (1 - Math.exp(-30 * t)))) * Math.exp(-7 * t) +
      (t < 0.004 ? rnd() * (1 - t / 0.004) * 0.4 : 0)),
    snare: hp(gen(0.3, rnd), 1500).map((n, i) => { const t = i / sr;
      return Math.sin(TAU * 185 * t) * Math.exp(-25 * t) * 0.6 + Math.sin(TAU * 330 * t) * Math.exp(-30 * t) * 0.3 + n * Math.exp(-16 * t) * 0.9; }),
    hihat: cymbal(0.15, 40, 7000, 0.6, 1),
    hihatOpen: cymbal(1.0, 3.5, 6500, 0.6, 1),
    chick: cymbal(0.09, 55, 4500, 0.5, 0.9),
    crash: cymbal(2.0, 2.2, 4000, 0.7, 1),
    ride: cymbal(1.8, 2.0, 3000, 0.3, 1.6).map((x, i) => { const t = i / sr;
      return x + (Math.sin(TAU * 2400 * t) * 0.15 + Math.sin(TAU * 3700 * t) * 0.1) * Math.exp(-6 * t); }),
    tom1: tom(220),
    tom2: tom(165),
    floor: tom(95),
    cowbell: hp(gen(0.4, t => (sq(587, t) + sq(845, t)) * 0.5 * (0.7 * Math.exp(-14 * t) + 0.3 * Math.exp(-4 * t))), 400),
  };
  const GAIN = { kick: 0.95, snare: 0.9, tom1: 0.85, tom2: 0.85, floor: 0.85, crash: 0.6, hihat: 0.5, hihatOpen: 0.5, chick: 0.4, ride: 0.5, cowbell: 0.5 };
  for (const [id, data] of Object.entries(snd)) {
    let peak = 0; for (const v of data) peak = Math.max(peak, Math.abs(v));
    const k = GAIN[id] / (peak || 1);
    const buf = ctx.createBuffer(1, data.length, sr);
    buf.copyToChannel(data.map(v => v * k), 0);
    buffers[id] = buf;
  }
}

export async function initAudio() {
  // Lets Web Audio play even with the iPhone's silent switch on (Safari 17+).
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
  ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
  master = ctx.createGain();
  master.gain.value = 0.85;
  master.connect(ctx.destination);
  render(ctx.sampleRate);
  await ctx.resume();
}

export const resumeAudio = () => ctx?.resume();

/** Plays a sound. A closed hi-hat or the pedal cuts off a ringing open hi-hat. */
export function playSound(id, velocity) {
  if (!ctx || !buffers[id]) return;
  if (ctx.state !== 'running') ctx.resume();
  if ((id === 'hihat' || id === 'chick' || id === 'hihatOpen') && openHat) {
    const { g } = openHat;
    g.gain.cancelScheduledValues(ctx.currentTime);
    g.gain.setValueAtTime(g.gain.value, ctx.currentTime);
    g.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.04);
    openHat = null;
  }
  const src = ctx.createBufferSource();
  src.buffer = buffers[id];
  const g = ctx.createGain();
  g.gain.value = 0.1 + 0.9 * Math.pow(Math.min(Math.max(velocity, 0), 1), 1.4);
  src.connect(g).connect(master);
  src.start();
  if (id === 'hihatOpen') openHat = { src, g };
}
