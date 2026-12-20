// Hit detection: follow each stick/foot over time and spot strokes.
//
// Distances are in torso lengths (shoulders to hips) so it doesn't matter how far
// the player sits from the camera. `aspect` (width / height) turns normalized x into
// the same units as normalized y.

export const dist = (a, b, aspect, scale) => Math.hypot((a.x - b.x) * aspect, a.y - b.y) / scale;

/**
 * Keeps N anonymous tracks (two sticks, or two feet) and gives each frame's
 * candidate points to the track they continue, by predicted position.
 * This ignores the pose model's left/right labels, which swap when arms cross.
 */
export class Slots {
  constructor(n) { this.n = n; this.s = Array.from({ length: n }, () => null); this.gen = Array(n).fill(0); }

  /** Returns one point (or null) per slot. `gate` is the largest jump allowed, in torso lengths. */
  assign(cands, t, aspect, scale, gate = 0.8) {
    const preds = this.s.map(s => (s && t - s.t < 0.25 ? { x: s.x + s.vx * (t - s.t), y: s.y + s.vy * (t - s.t) } : null));
    const cost = (slot, c) => {
      if (c < 0) return gate; // slot gets nothing this frame
      if (!preds[slot]) return gate * 0.6; // free slot takes a new point
      const d = dist(preds[slot], cands[c], aspect, scale);
      return d <= gate ? d : Infinity;
    };
    // Try every way of handing out candidates (n is 2, candidates are few).
    let best = null, bestCost = Infinity;
    const pick = (slot, used, acc, total) => {
      if (total >= bestCost) return;
      if (slot === this.n) { bestCost = total; best = acc.slice(); return; }
      for (let c = -1; c < cands.length; c++) {
        if (c >= 0 && used.has(c)) continue;
        const k = cost(slot, c);
        if (k === Infinity) continue;
        if (c >= 0) used.add(c);
        acc.push(c); pick(slot + 1, used, acc, total + k); acc.pop();
        if (c >= 0) used.delete(c);
      }
    };
    pick(0, new Set(), [], 0);

    return this.s.map((s, i) => {
      const c = best ? best[i] : -1;
      if (c < 0) {
        if (s && t - s.t >= 0.25) this.s[i] = null; // lost
        return null;
      }
      const p = cands[c];
      if (!preds[i]) { // new track
        this.s[i] = { x: p.x, y: p.y, vx: 0, vy: 0, t };
        this.gen[i]++;
      } else {
        const dt = Math.max(t - s.t, 1e-3);
        this.s[i] = { x: p.x, y: p.y, t,
          vx: 0.5 * s.vx + 0.5 * (p.x - s.x) / dt,
          vy: 0.5 * s.vy + 0.5 * (p.y - s.y) / dt };
      }
      return p;
    });
  }
}

/**
 * One Euro filter: smooths jitter when a point is slow, follows it closely when
 * it's fast (so strokes don't lag). Speed is measured in torso lengths per second.
 */
export class OneEuro {
  constructor(minCutoff = 2.5, beta = 1.5, dCutoff = 4) { Object.assign(this, { minCutoff, beta, dCutoff }); this.prev = null; }
  static alpha(cutoff, dt) { const tau = 1 / (2 * Math.PI * cutoff); return 1 / (1 + tau / dt); }
  filter(p, t, aspect, scale) {
    if (!this.prev) { this.prev = { x: p.x, y: p.y }; this.dx = 0; this.dy = 0; this.t = t; return { ...this.prev }; }
    const dt = Math.max(t - this.t, 1e-3); this.t = t;
    const ad = OneEuro.alpha(this.dCutoff, dt);
    this.dx += ad * ((p.x - this.prev.x) / dt - this.dx);
    this.dy += ad * ((p.y - this.prev.y) / dt - this.dy);
    const speed = Math.hypot(this.dx * aspect, this.dy) / Math.max(scale, 0.05);
    const a = OneEuro.alpha(this.minCutoff + this.beta * speed, dt);
    this.prev = { x: this.prev.x + a * (p.x - this.prev.x), y: this.prev.y + a * (p.y - this.prev.y) };
    return { ...this.prev };
  }
}

/**
 * Spots a hit: a fast downward stroke that stops sharply (the stick meeting a drum),
 * long enough to rule out jitter. Not a hit:
 * - a hand being lowered, which slows down gently;
 * - jumps no real stick can make (tracking glitches);
 * - a second stroke before the stick has lifted again after the last hit.
 */
export class StrokeTracker {
  constructor() {
    this.last = null; this.vy = 0; this.inStroke = false; this.peak = 0; this.tPeak = 0;
    this.low = null; this.top = 0; this.lastHit = -Infinity; this.recent = [];
    this.armed = true; this.armY = 0;
  }

  update(p, t, aspect, scale, tune) {
    this.recent.push([t, p.y]);
    while (this.recent.length && t - this.recent[0][0] > 0.35) this.recent.shift();
    const last = this.last; this.last = { x: p.x, y: p.y, t };
    if (!last) return null;
    const dt = t - last.t;
    if (dt <= 0.001 || dt >= 0.15) return this.cancel();

    const sc = Math.max(scale, 0.05);
    if (dist(p, last, aspect, sc) / dt > tune.glitch) { this.recent = [[t, p.y]]; return this.cancel(); }
    if (!this.armed && (this.armY - p.y) / sc > tune.rearm) this.armed = true;

    const vy = (p.y - last.y) / dt / sc; // + = downward
    this.vy = 0.65 * vy + 0.35 * this.vy;

    if (this.vy > tune.start) {
      if (!this.inStroke) {
        if (!this.armed) return null;
        this.inStroke = true; this.peak = 0; this.low = { x: p.x, y: p.y };
        this.top = Math.min(...this.recent.map(r => r[1])); // where the stroke began
      }
      if (this.vy > this.peak) { this.peak = this.vy; this.tPeak = t; }
      if (p.y > this.low.y) this.low = { x: p.x, y: p.y };
      return null;
    }
    if (!this.inStroke) return null;
    if (p.y > this.low.y) this.low = { x: p.x, y: p.y };
    if (this.vy >= this.peak * 0.25) return null; // still travelling down
    this.inStroke = false;
    if (this.peak < tune.start * 1.3) return null;           // too slow overall
    if (t - this.tPeak > tune.impact) return null;           // eased to a stop: lowering, not hitting
    if ((this.low.y - this.top) / sc < tune.travel) return null; // too short: jitter
    if (t - this.lastHit <= 0.07) return null;
    this.lastHit = t;
    this.armed = false; this.armY = this.low.y;
    const n = (this.peak - tune.start) / Math.max(tune.max - tune.start, 0.01);
    return { point: this.low, top: this.top, velocity: 0.15 + 0.85 * Math.min(Math.max(n, 0), 1) };
  }

  cancel() { this.inStroke = false; this.vy = 0; return null; }
}

/** Base thresholds (torso lengths per second / torso lengths / seconds). Divided by sensitivity. */
export const TUNING = {
  hand:  { start: 1.6, max: 8,  travel: 0.14, glitch: 30, rearm: 0.06, impact: 0.1 },
  stick: { start: 2.2, max: 13, travel: 0.20, glitch: 40, rearm: 0.08, impact: 0.1 },
  foot:  { start: 0.6, max: 3,  travel: 0.05, glitch: 15, rearm: 0.025, impact: 0.12 },
};

export function tuned(kind, sensitivity) {
  const b = TUNING[kind];
  return { ...b, start: b.start / sensitivity, travel: b.travel / sensitivity };
}
