// Runs MediaPipe body tracking off the main thread, so the page can track taped
// stick tips, play sounds and draw while a pose is being worked out.
// Messages in:  { type: 'init', model, wasm }  { type: 'frame', bitmap, ts }
// Messages out: { type: 'ready', delegate }  { type: 'pose', landmarks, ts, ms }  { type: 'error', message }
/* global Vision */
importScripts('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/vision_bundle.js');

let landmarker = null;

self.onmessage = async ({ data }) => {
  if (data.type === 'init') {
    try {
      const files = await Vision.FilesetResolver.forVisionTasks(data.wasm);
      landmarker?.close();
      const make = delegate => Vision.PoseLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: data.model, delegate },
        runningMode: 'VIDEO', numPoses: 1,
        minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
      });
      let delegate = 'GPU';
      try { landmarker = await make('GPU'); } catch { landmarker = await make('CPU'); delegate = 'CPU'; }
      self.postMessage({ type: 'ready', delegate });
    } catch (e) {
      self.postMessage({ type: 'error', message: String(e?.message || e) });
    }
    return;
  }
  if (data.type === 'frame') {
    const { bitmap, ts } = data;
    let landmarks = null, ms = 0;
    try {
      const t0 = performance.now();
      const result = landmarker?.detectForVideo(bitmap, ts);
      ms = performance.now() - t0;
      const lm = result?.landmarks?.[0];
      if (lm) landmarks = lm.map(p => ({ x: p.x, y: p.y, visibility: p.visibility }));
    } catch (e) {
      console.warn(e);
    }
    bitmap.close();
    self.postMessage({ type: 'pose', landmarks, ts, ms });
  }
};
