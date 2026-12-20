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

  /**
   * Returns one point (or null) per slot. `gate` is the largest jump allowed from the
   * predicted position, in torso lengths; it grows with the time since the slot was last
   * seen, so fast strokes at a low frame rate don't break the track.
   */
  assign(cands, t, aspect, scale, gate = 0.8) {
    const preds = this.s.map(s => (s && t - s.t < 0.3 ? { x: s.x + s.vx * (t - s.t), y: s.y + s.vy * (t - s.t) } : null));
    const gates = this.s.map(s => gate + (s ? 10 * Math.max(0, t - s.t) : 0));
    const cost = (slot, c) => {
      if (c < 0) return gates[slot]; // slot gets nothing this frame
      if (!preds[slot]) return gate * 0.6; // free slot takes a new point
      const d = dist(preds[slot], cands[c], aspect, scale);
      if (d > gates[slot]) return Infinity;
      // Candidates can carry an anchor (the elbow of their arm). Elbows move little and
      // don't cross over, so they keep each track on its own arm when the hands cross.
      const s = this.s[slot], a = cands[c].a;
      return s.a && a ? d + 2 * dist(s.a, a, aspect, scale) : d;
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
        if (s && t - s.t >= 0.3) this.s[i] = null; // lost
        return null;
      }
      const p = cands[c];
      if (!preds[i]) { // new track
        this.s[i] = { x: p.x, y: p.y, vx: 0, vy: 0, t, a: p.a };
        this.gen[i]++;
      } else {
        const dt = Math.max(t - s.t, 1e-3);
        this.s[i] = { x: p.x, y: p.y, t, a: p.a ?? s.a,
          vx: 0.5 * s.vx + 0.5 * (p.x - s.x) / dt,
          vy: 0.5 * s.vy + 0.5 * (p.y - s.y) / dt };
      }
      return p;
    });
  }
}

/**
 * Spots a hit: a fast downward stroke that brakes hard or bounces back, long enough
 * to rule out tracking jitter. Jumps no real stick can make are treated as glitches.
 * Returns { point, velocity } for a hit, or { rejected, point } for a stroke that
 * was too short (shown on screen with "Show why notes are missed").
 */
export class StrokeTracker {
  constructor() { this.last = null; this.vy = 0; this.inStroke = false; this.peak = 0; this.low = null; this.top = 0; this.lastHit = -Infinity; this.recent = []; }

  update(p, t, aspect, scale, tune) {
    this.recent.push([t, p.y]);
    while (this.recent.length && t - this.recent[0][0] > 0.35) this.recent.shift();
    const last = this.last; this.last = { x: p.x, y: p.y, t };
    if (!last) return null;
    const dt = t - last.t;
    if (dt <= 0.001 || dt >= 0.25) return this.cancel(); // tolerate a dropped frame or two

    const sc = Math.max(scale, 0.05);
    if (dist(p, last, aspect, sc) / dt > tune.glitch) { this.recent = [[t, p.y]]; return this.cancel(); }

    const vy = (p.y - last.y) / dt / sc; // + = downward
    this.vy = 0.8 * vy + 0.2 * this.vy; // light smoothing: follow the real motion

    if (this.vy > tune.start) {
      if (!this.inStroke) {
        this.inStroke = true; this.peak = 0; this.low = { x: p.x, y: p.y };
        this.top = Math.min(...this.recent.map(r => r[1])); // where the stroke began
      }
      this.peak = Math.max(this.peak, this.vy);
      if (p.y > this.low.y) this.low = { x: p.x, y: p.y };
      return null;
    }
    if (!this.inStroke) return null;
    if (p.y > this.low.y) this.low = { x: p.x, y: p.y };
    if (this.vy >= this.peak * 0.5) return null; // still travelling down; hit as soon as it brakes
    this.inStroke = false;
    if ((this.low.y - this.top) / sc < tune.travel) return { rejected: 'stroke too short', point: this.low };
    if (t - this.lastHit <= 0.035) return null; // allows double strokes and rolls
    this.lastHit = t;
    const n = (this.peak - tune.start) / Math.max(tune.max - tune.start, 0.01);
    return { point: this.low, velocity: 0.35 + 0.65 * Math.min(Math.max(n, 0), 1) }; // small fast strokes stay audible
  }

  cancel() { this.inStroke = false; this.vy = 0; return null; }
}

/** Base thresholds (torso lengths per second / torso lengths). Divided by sensitivity. */
export const TUNING = {
  hand:  { start: 0.9, max: 6,  travel: 0.07, glitch: 50 },
  stick: { start: 1.2, max: 10, travel: 0.09, glitch: 60 },
  foot:  { start: 0.4, max: 3,  travel: 0.03, glitch: 25 },
};

export function tuned(kind, sensitivity) {
  const b = TUNING[kind];
  return { ...b, start: b.start / sensitivity, travel: b.travel / sensitivity };
}
