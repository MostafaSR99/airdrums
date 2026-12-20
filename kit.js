// Drum kit: pieces, the standard layout and the "follow me" transform.

export const PIECES = [
  { id: 'crash',   name: 'Crash',        color: '#4dabf7' },
  { id: 'ride',    name: 'Ride',         color: '#748ffc' },
  { id: 'hihat',   name: 'Hi-hat',       color: '#ffd43b' },
  { id: 'tom1',    name: 'Tom 1',        color: '#69db7c' },
  { id: 'tom2',    name: 'Tom 2',        color: '#38d9a9' },
  { id: 'cowbell', name: 'Cowbell',      color: '#da77f2' },
  { id: 'snare',   name: 'Snare',        color: '#ff9f1c' },
  { id: 'floor',   name: 'Floor tom',    color: '#20c997' },
  { id: 'hhpedal', name: 'Hi-hat pedal', color: '#fab005', foot: true },
  { id: 'kick',    name: 'Kick',         color: '#ff4d4d', foot: true },
];
export const PIECE = Object.fromEntries(PIECES.map(p => [p.id, p]));

// Standard right-handed kit as seen in the mirror, in torso lengths relative to
// the hip center: [dx, dy, w, h]. +x = screen right = the player's right, +y = down.
// Hi-hat and snare sit close together, with the hi-hat higher, so a crossed-arm
// groove (right hand on the hi-hat above the left hand on the snare) lands right.
const SPOTS = {
  crash:   [-0.95, -1.05, 0.65, 0.35],
  ride:    [ 1.05, -0.75, 0.65, 0.35],
  hihat:   [-0.90, -0.40, 0.50, 0.30],
  tom1:    [-0.25, -0.60, 0.45, 0.28],
  tom2:    [ 0.25, -0.60, 0.45, 0.28],
  cowbell: [ 0.45, -1.00, 0.30, 0.20],
  snare:   [-0.35, -0.15, 0.55, 0.30],
  floor:   [ 0.80, -0.05, 0.55, 0.32],
  hhpedal: [-0.40,  1.00, 0.60, 0.40],
  kick:    [ 0.25,  1.00, 0.60, 0.40],
};

export function clampRect(r, min = 0.03) {
  const w = Math.min(Math.max(r.w, min), 1), h = Math.min(Math.max(r.h, min), 1);
  return { ...r, w, h, x: Math.min(Math.max(r.x, -0.5), 1.5 - w), y: Math.min(Math.max(r.y, -0.5), 1.5 - h) };
}

/** Zones in normalized image coordinates around a body at `hip` with torso length `torso` (y units). */
export function layoutKit(hip, torso, aspect, lefty = false) {
  const tx = torso / aspect;
  return PIECES.map(p => {
    const [dx0, dy, sw, sh] = SPOTS[p.id];
    const dx = lefty ? -dx0 : dx0;
    const w = sw * tx, h = sh * torso;
    return { id: p.id, x: hip.x + dx * tx - w / 2, y: hip.y + dy * torso - h / 2, w, h };
  });
}

export const DEFAULT_ANCHOR = { hip: { x: 0.5, y: 0.55 }, scale: 0.3 };

/**
 * "Follow me": zones are stored as they were around `anchor` (the body when the kit
 * was laid out) and redrawn around the body's current smoothed position and size.
 */
export function toLive(z, anchor, body) {
  if (!body) return z;
  const s = body.scale / anchor.scale;
  return {
    id: z.id,
    x: body.hip.x + (z.x - anchor.hip.x) * s,
    y: body.hip.y + (z.y - anchor.hip.y) * s,
    w: z.w * s, h: z.h * s,
  };
}

export function fromLive(r, anchor, body) {
  if (!body) return r;
  const s = body.scale / anchor.scale;
  return {
    id: r.id,
    x: anchor.hip.x + (r.x - body.hip.x) / s,
    y: anchor.hip.y + (r.y - body.hip.y) / s,
    w: r.w / s, h: r.h / s,
  };
}

/** The zone that holds point p (for hands or feet), nearest center wins on overlaps. */
export function zoneAt(zones, p, foot) {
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
