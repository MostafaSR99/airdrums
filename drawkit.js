// Draws a rock drum kit (wine-red shells, chrome, bronze cymbals) into the zone
// rectangles. Each piece fills its zone, so what you see is what you can hit.

const SHELL = [[0, '#2a0609'], [0.18, '#7d0f1d'], [0.42, '#d0263a'], [0.55, '#e94a5c'], [0.75, '#8a1222'], [1, '#2a0609']];
const STEEL = [[0, '#4a4e55'], [0.2, '#c9ced6'], [0.45, '#f7f9fb'], [0.6, '#9ea4ad'], [0.85, '#dde1e6'], [1, '#55595f']];
const CHROME_LINE = '#c9ced6';

function linear(g, x0, x1, stops) {
  const gr = g.createLinearGradient(x0, 0, x1, 0);
  for (const [o, c] of stops) gr.addColorStop(o, c);
  return gr;
}

function stand(g, x, top, floor, spread) {
  if (floor <= top) return;
  g.strokeStyle = CHROME_LINE; g.lineCap = 'round';
  g.lineWidth = Math.max(2, spread * 0.09);
  g.beginPath(); g.moveTo(x, top); g.lineTo(x, floor - spread * 0.5); g.stroke();
  g.lineWidth = Math.max(1.5, spread * 0.06);
  g.beginPath();
  g.moveTo(x, floor - spread * 0.5); g.lineTo(x - spread, floor);
  g.moveTo(x, floor - spread * 0.5); g.lineTo(x + spread, floor);
  g.moveTo(x, floor - spread * 0.5); g.lineTo(x + spread * 0.15, floor + spread * 0.12);
  g.stroke();
}

function drum(g, r, { steel = false, flash = 0, deep = 1 } = {}) {
  const cx = r.x + r.w / 2, rx = r.w / 2;
  const ry = Math.min(r.h * 0.2, r.w * 0.16);
  const top = r.y + ry, bot = r.y + r.h - ry * 0.9 * deep;
  // Shell
  g.beginPath();
  g.moveTo(r.x, top); g.lineTo(r.x, bot);
  g.ellipse(cx, bot, rx, ry * 0.9, 0, Math.PI, 0, true);
  g.lineTo(r.x + r.w, top); g.closePath();
  g.fillStyle = linear(g, r.x, r.x + r.w, steel ? STEEL : SHELL);
  g.fill();
  // Lugs
  g.fillStyle = linear(g, 0, 1, STEEL);
  const lugH = Math.max(4, (bot - top) * (steel ? 0.5 : 0.35));
  for (const k of [-0.78, -0.4, 0, 0.4, 0.78]) {
    const lx = cx + rx * k, lw = Math.max(2, rx * 0.06);
    g.fillStyle = k < 0 ? '#aeb4bc' : '#e3e7ec';
    g.fillRect(lx - lw / 2, top + (bot - top) / 2 - lugH / 2, lw, lugH);
  }
  // Bottom hoop (front half)
  g.lineWidth = Math.max(2, ry * 0.25);
  g.strokeStyle = linear(g, r.x, r.x + r.w, STEEL);
  g.beginPath(); g.ellipse(cx, bot, rx, ry * 0.9, 0, 0, Math.PI); g.stroke();
  // Head
  const head = g.createRadialGradient(cx - rx * 0.2, top - ry * 0.3, rx * 0.05, cx, top, rx);
  head.addColorStop(0, '#fffdf8'); head.addColorStop(0.7, '#ece6da'); head.addColorStop(1, '#c9c1b1');
  g.fillStyle = head;
  g.beginPath(); g.ellipse(cx, top, rx * 0.97, ry * 0.94, 0, 0, Math.PI * 2); g.fill();
  if (flash > 0) {
    g.fillStyle = `rgba(255,236,190,${0.75 * flash})`;
    g.beginPath(); g.ellipse(cx, top, rx * 0.97, ry * 0.94, 0, 0, Math.PI * 2); g.fill();
  }
  // Top hoop
  g.lineWidth = Math.max(2, ry * 0.28);
  g.beginPath(); g.ellipse(cx, top, rx, ry, 0, 0, Math.PI * 2); g.stroke();
  return { cx, top, bot, rx, ry };
}

function cymbal(g, r, { tilt = 0, flash = 0, wobble = 0, thin = 0.24 } = {}) {
  const cx = r.x + r.w / 2, cy = r.y + r.h * 0.5, rx = r.w / 2, ry = Math.max(3, Math.min(r.h * 0.4, r.w * thin));
  g.save();
  g.translate(cx, cy);
  g.rotate(tilt + wobble);
  const gr = g.createRadialGradient(-rx * 0.15, -ry * 0.4, rx * 0.04, 0, 0, rx);
  gr.addColorStop(0, '#fff1b8'); gr.addColorStop(0.18, '#f1c766'); gr.addColorStop(0.6, '#c9922f'); gr.addColorStop(1, '#7e5216');
  g.fillStyle = gr;
  g.beginPath(); g.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2); g.fill();
  if (flash > 0) { // glow without shadowBlur, which is slow on phones
    g.fillStyle = `rgba(255,226,140,${0.45 * flash})`;
    g.beginPath(); g.ellipse(0, 0, rx * 1.08, ry * 1.25, 0, 0, Math.PI * 2); g.fill();
  }
  // Lathe rings
  g.strokeStyle = 'rgba(90,55,10,.28)'; g.lineWidth = 1;
  for (let i = 2; i <= 6; i++) { g.beginPath(); g.ellipse(0, 0, rx * i / 7, ry * i / 7, 0, 0, Math.PI * 2); g.stroke(); }
  // Shine
  g.strokeStyle = `rgba(255,250,225,${0.55 + 0.45 * flash})`; g.lineWidth = Math.max(1.5, ry * 0.12);
  g.beginPath(); g.ellipse(0, 0, rx * 0.72, ry * 0.72, 0, Math.PI * 1.1, Math.PI * 1.55); g.stroke();
  // Bell
  const bell = g.createRadialGradient(-rx * 0.03, -ry * 0.25, 1, 0, -ry * 0.1, rx * 0.17);
  bell.addColorStop(0, '#fff5c9'); bell.addColorStop(1, '#c08a2a');
  g.fillStyle = bell;
  g.beginPath(); g.ellipse(0, -ry * 0.1, rx * 0.17, ry * 0.42, 0, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#6b4410'; g.lineWidth = 1.2;
  g.beginPath(); g.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2); g.stroke();
  g.restore();
  return { cx, cy, ry };
}

function bassDrum(g, kick, floor) {
  const R = kick.w * 0.85, cx = kick.x + kick.w / 2, cy = floor - R;
  g.save();
  g.globalAlpha *= 0.72;
  // Shell band and chrome hoop
  g.fillStyle = linear(g, cx - R, cx + R, SHELL);
  g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.fill();
  const head = g.createRadialGradient(cx - R * 0.3, cy - R * 0.3, R * 0.1, cx, cy, R * 0.9);
  head.addColorStop(0, '#2b2d33'); head.addColorStop(1, '#0c0d10');
  g.fillStyle = head;
  g.beginPath(); g.arc(cx, cy, R * 0.86, 0, Math.PI * 2); g.fill();
  g.strokeStyle = linear(g, cx - R, cx + R, STEEL); g.lineWidth = Math.max(3, R * 0.07);
  g.beginPath(); g.arc(cx, cy, R * 0.9, 0, Math.PI * 2); g.stroke();
  // Logo and port hole
  g.font = `800 ${Math.max(10, R * 0.26)}px Archivo, system-ui, sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = '#f4f2ee'; g.fillText('Air', cx - R * 0.2, cy - R * 0.05);
  g.fillStyle = '#ff5a1f'; g.fillText('Drums', cx + R * 0.22, cy + R * 0.2);
  g.fillStyle = '#000';
  g.beginPath(); g.arc(cx - R * 0.42, cy + R * 0.5, R * 0.12, 0, Math.PI * 2); g.fill();
  // Spurs
  g.strokeStyle = CHROME_LINE; g.lineWidth = Math.max(2, R * 0.04);
  g.beginPath(); g.moveTo(cx - R * 0.8, cy + R * 0.5); g.lineTo(cx - R * 1.05, floor);
  g.moveTo(cx + R * 0.8, cy + R * 0.5); g.lineTo(cx + R * 1.05, floor); g.stroke();
  g.restore();
  return { cx, cy, R };
}

function pedal(g, r, flash) {
  const cx = r.x + r.w / 2, w = r.w * 0.38, base = r.y + r.h * 0.92, top = r.y + r.h * 0.45;
  // Footboard in perspective
  g.fillStyle = '#1b1d22';
  g.beginPath();
  g.moveTo(cx - w * 0.45, top); g.lineTo(cx + w * 0.45, top);
  g.lineTo(cx + w * 0.6, base); g.lineTo(cx - w * 0.6, base); g.closePath(); g.fill();
  g.strokeStyle = CHROME_LINE; g.lineWidth = 2; g.stroke();
  g.fillStyle = `rgba(255,236,190,${0.6 * flash})`;
  if (flash > 0) g.fill();
  // Beater
  const lift = (1 - flash) * r.h * 0.25;
  g.strokeStyle = CHROME_LINE; g.lineWidth = 2.5;
  g.beginPath(); g.moveTo(cx, top); g.lineTo(cx, top - r.h * 0.15 - lift); g.stroke();
  g.fillStyle = '#eee';
  g.beginPath(); g.arc(cx, top - r.h * 0.15 - lift, Math.max(3, r.w * 0.05), 0, Math.PI * 2); g.fill();
}

function cowbell(g, r, flash) {
  const cx = r.x + r.w / 2, t = r.y + r.h * 0.15, b = r.y + r.h * 0.85;
  const tw = r.w * 0.22, bw = r.w * 0.45;
  g.fillStyle = linear(g, cx - bw, cx + bw, [[0, '#2c2f35'], [0.4, '#8b919a'], [0.55, '#c3c8cf'], [1, '#2c2f35']]);
  g.beginPath(); g.moveTo(cx - tw, t); g.lineTo(cx + tw, t); g.lineTo(cx + bw, b); g.lineTo(cx - bw, b); g.closePath(); g.fill();
  g.fillStyle = '#0b0c0e';
  g.beginPath(); g.ellipse(cx, b, bw, Math.max(2, r.h * 0.08), 0, 0, Math.PI * 2); g.fill();
  if (flash > 0) {
    g.fillStyle = `rgba(255,255,255,${0.5 * flash})`;
    g.beginPath(); g.moveTo(cx - tw, t); g.lineTo(cx + tw, t); g.lineTo(cx + bw, b); g.lineTo(cx - bw, b); g.closePath(); g.fill();
  }
}

/**
 * @param z map of piece id -> rect in CSS pixels
 * @param fx function(id) -> { flash 0..1, wobble radians }
 */
export function drawKit(g, z, { fx, pedalOpen = false, lefty = false }) {
  const floor = Math.max(z.kick.y + z.kick.h, z.hhpedal.y + z.hhpedal.h);
  const side = lefty ? -1 : 1;
  g.save();
  g.globalAlpha = 0.9;

  // Stands behind everything
  for (const id of ['crash', 'ride']) stand(g, z[id].x + z[id].w / 2, z[id].y + z[id].h / 2, floor, z[id].w * 0.25);
  // Hi-hat rod runs down to its pedal
  const hp = z.hhpedal, hx = z.hihat.x + z.hihat.w / 2, px = hp.x + hp.w / 2, pTop = hp.y + hp.h * 0.45;
  g.strokeStyle = CHROME_LINE; g.lineWidth = Math.max(2, z.hihat.w * 0.03);
  g.beginPath(); g.moveTo(hx, z.hihat.y + z.hihat.h / 2); g.lineTo(px, pTop - hp.h * 0.1); g.stroke();
  g.lineWidth = Math.max(1.5, z.hihat.w * 0.02);
  g.beginPath(); g.moveTo(px, pTop - hp.h * 0.1); g.lineTo(px - hp.w * 0.35, floor); g.moveTo(px, pTop - hp.h * 0.1); g.lineTo(px + hp.w * 0.35, floor); g.stroke();
  const snareC = z.snare.x + z.snare.w / 2;
  stand(g, snareC, z.snare.y + z.snare.h * 0.8, floor, z.snare.w * 0.3);

  const bd = bassDrum(g, z.kick, floor);

  // Floor tom with legs
  g.strokeStyle = CHROME_LINE; g.lineWidth = 2.5;
  g.beginPath();
  g.moveTo(z.floor.x + z.floor.w * 0.1, z.floor.y + z.floor.h * 0.5); g.lineTo(z.floor.x - z.floor.w * 0.05, floor);
  g.moveTo(z.floor.x + z.floor.w * 0.9, z.floor.y + z.floor.h * 0.5); g.lineTo(z.floor.x + z.floor.w * 1.05, floor);
  g.stroke();
  drum(g, z.floor, { flash: fx('floor').flash, deep: 1.2 });

  // Rack toms on arms from the bass drum
  for (const id of ['tom1', 'tom2']) {
    const r = z[id];
    g.strokeStyle = CHROME_LINE; g.lineWidth = 3;
    g.beginPath(); g.moveTo(r.x + r.w / 2, r.y + r.h * 0.8); g.lineTo(bd.cx, bd.cy - bd.R * 0.95); g.stroke();
    drum(g, r, { flash: fx(id).flash });
  }

  drum(g, z.snare, { steel: true, flash: fx('snare').flash });

  // Hi-hat: two cymbals that part when the pedal foot is lifted
  const hh = z.hihat, hfx = fx('hihat');
  const gap = (pedalOpen ? 0.22 : 0.06) * hh.h;
  cymbal(g, { x: hh.x, y: hh.y + gap / 2, w: hh.w, h: hh.h }, { flash: hfx.flash * 0.6, thin: 0.12 });
  cymbal(g, { x: hh.x, y: hh.y - gap / 2, w: hh.w, h: hh.h }, { flash: hfx.flash, wobble: hfx.wobble * 0.3, thin: 0.12 });

  cymbal(g, z.crash, { tilt: -0.12 * side, ...fx('crash') });
  cymbal(g, z.ride, { tilt: 0.1 * side, ...fx('ride'), thin: 0.2 });
  // Cowbell clamped on an arm from the bass drum hoop
  g.strokeStyle = CHROME_LINE; g.lineWidth = 2.5;
  g.beginPath(); g.moveTo(z.cowbell.x + z.cowbell.w / 2, z.cowbell.y + z.cowbell.h * 0.2); g.lineTo(bd.cx + bd.R * 0.3, bd.cy - bd.R * 0.9); g.stroke();
  cowbell(g, z.cowbell, fx('cowbell').flash);
  pedal(g, z.kick, fx('kick').flash);
  pedal(g, z.hhpedal, fx('hhpedal').flash);
  g.restore();
}
