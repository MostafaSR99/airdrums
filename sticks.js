// Finds coloured stick tips (bright tape) in the camera image.
// Works on a small copy of the frame, only around the player's hands.

export function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : d / max, v: max };
}

/** Returns a test for "this pixel is the tape colour". `tol` 0.5 (strict) .. 2 (loose). */
export function makeMatcher(target, tol = 1) {
  if (target.s < 0.2) { // white or grey tips: match bright, unsaturated pixels
    const minV = Math.max(0.5, target.v - 0.15 * tol);
    return (r, g, b) => { const c = rgbToHsv(r, g, b); return c.s < 0.15 + 0.1 * tol && c.v >= minV; };
  }
  const hueTol = 14 * tol;
  const minS = Math.max(0.25, target.s * (1 - 0.35 * tol));
  const minV = Math.max(0.15, target.v * (1 - 0.4 * tol));
  return (r, g, b) => {
    const c = rgbToHsv(r, g, b);
    if (c.s < minS || c.v < minV) return false;
    const dh = Math.abs(c.h - target.h);
    return Math.min(dh, 360 - dh) <= hueTol;
  };
}

/**
 * Connected blobs of matching pixels inside `roi` ({x0,y0,x1,y1} in pixels) of an
 * RGBA buffer. Returns [{x, y, area}] in pixels, biggest first.
 */
export function findBlobs(data, w, h, roi, match, minArea = 2) {
  const x0 = Math.max(0, roi.x0 | 0), y0 = Math.max(0, roi.y0 | 0);
  const x1 = Math.min(w, Math.ceil(roi.x1)), y1 = Math.min(h, Math.ceil(roi.y1));
  const rw = x1 - x0, rh = y1 - y0;
  if (rw <= 0 || rh <= 0) return [];
  const mask = new Uint8Array(rw * rh);
  for (let y = 0; y < rh; y++) {
    let o = ((y + y0) * w + x0) * 4;
    for (let x = 0; x < rw; x++, o += 4) if (match(data[o], data[o + 1], data[o + 2])) mask[y * rw + x] = 1;
  }
  const blobs = [], stack = [];
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] !== 1) continue;
    let sx = 0, sy = 0, n = 0;
    mask[i] = 2; stack.push(i);
    while (stack.length) {
      const j = stack.pop(), jx = j % rw, jy = (j / rw) | 0;
      sx += jx; sy += jy; n++;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = jx + dx, ny = jy + dy;
        if (nx < 0 || ny < 0 || nx >= rw || ny >= rh) continue;
        const k = ny * rw + nx;
        if (mask[k] === 1) { mask[k] = 2; stack.push(k); }
      }
    }
    if (n >= minArea) blobs.push({ x: x0 + sx / n, y: y0 + sy / n, area: n });
  }
  return blobs.sort((a, b) => b.area - a.area);
}

export class StickFinder {
  constructor(width = 384) {
    this.width = width;
    this.canvas = document.createElement('canvas');
    this.g = this.canvas.getContext('2d', { willReadFrequently: true });
  }

  grab(video) {
    const w = this.width, h = Math.round(w * video.videoHeight / video.videoWidth) || 216;
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    this.g.drawImage(video, 0, 0, w, h);
    return { w, h };
  }

  /**
   * Tips near the hands. `roi` is in normalized *unmirrored* image coordinates.
   * Returns normalized unmirrored points, biggest first.
   */
  find(video, roi, target, tol) {
    const { w, h } = this.grab(video);
    const px = { x0: roi.x0 * w, y0: roi.y0 * h, x1: roi.x1 * w, y1: roi.y1 * h };
    const ix = Math.max(0, px.x0 | 0), iy = Math.max(0, px.y0 | 0);
    const iw = Math.min(w, Math.ceil(px.x1)) - ix, ih = Math.min(h, Math.ceil(px.y1)) - iy;
    if (iw <= 0 || ih <= 0) return [];
    const img = this.g.getImageData(ix, iy, iw, ih);
    const blobs = findBlobs(img.data, iw, ih, { x0: 0, y0: 0, x1: iw, y1: ih }, makeMatcher(target, tol));
    return blobs.slice(0, 4).map(b => ({ x: (b.x + ix + 0.5) / w, y: (b.y + iy + 0.5) / h, area: b.area }));
  }

  /** Average colour in a small square around a normalized unmirrored point. */
  sample(video, x, y) {
    const { w, h } = this.grab(video);
    const cx = Math.round(x * w), cy = Math.round(y * h), r = 2;
    const img = this.g.getImageData(Math.max(0, cx - r), Math.max(0, cy - r), r * 2 + 1, r * 2 + 1).data;
    let R = 0, G = 0, B = 0, n = 0;
    for (let i = 0; i < img.length; i += 4) { R += img[i]; G += img[i + 1]; B += img[i + 2]; n++; }
    const rgb = [R / n, G / n, B / n].map(Math.round);
    return { ...rgbToHsv(...rgb), rgb };
  }
}
