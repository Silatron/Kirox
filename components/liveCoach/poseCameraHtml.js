/**
 * poseCameraHtml.js
 *
 * Self-contained page run inside a WebView: phone camera + MediaPipe Pose
 * Landmarker (WASM/GPU) + skeleton overlay. Posts JSON messages to React Native:
 *   { type: "status", stage: "camera" | "model" | "ready" | "error", message, delegate }
 *   { type: "pose", t, w, h, lm: [[x, y, z, visibility] × 33] | [] }
 *   { type: "capture", id, base64, w, h } | { type: "capture", id, error }
 * Accepts injected calls:
 *   window.kxCapture(id, quality, maxWidth)
 *   window.kxCaptureAt(id, t, quality)   (a recent frame from the ring, nearest to pose time t)
 *   window.kxSetActive(bool)
 */

export const MEDIAPIPE_VERSION = "0.10.35";
export const MEDIAPIPE_CDN = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}`;
export const POSE_MODELS = {
  lite: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task",
  full: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task",
};

export function buildPoseCameraHtml({
  facing = "back",
  fps = 15,
  model = "lite",
  showSkeleton = true,
  cdn = MEDIAPIPE_CDN,
  modelUrl = null,
} = {}) {
  const config = {
    facing: facing === "front" ? "user" : "environment",
    fps: Math.max(5, Math.min(30, Number(fps) || 15)),
    modelUrl: modelUrl || POSE_MODELS[model] || POSE_MODELS.lite,
    cdn,
    showSkeleton: !!showSkeleton,
  };

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
<style>
  html, body { margin: 0; padding: 0; height: 100%; background: #000; overflow: hidden; }
  #wrap { position: relative; width: 100%; height: 100%; }
  video, canvas { position: absolute; left: 0; top: 0; width: 100%; height: 100%; object-fit: contain; }
  #msg { position: absolute; left: 0; right: 0; bottom: 8px; text-align: center; color: #9fb3c8;
         font: 600 12px -apple-system, Roboto, sans-serif; }
</style>
</head>
<body>
<div id="wrap">
  <video id="video" playsinline muted autoplay></video>
  <canvas id="overlay"></canvas>
  <div id="msg">Starting camera…</div>
</div>
<script type="module">
const CFG = ${JSON.stringify(config)};
const video = document.getElementById("video");
const overlay = document.getElementById("overlay");
const ctx = overlay.getContext("2d");
const msg = document.getElementById("msg");
const grab = document.createElement("canvas");

let landmarker = null;
let active = true;
let lastFrameAt = 0;
let lastVideoTime = -1;
let lastEmptyPostAt = 0;
let lastNewFrameAt = 0;
let detectErrors = 0;
let makeLandmarker = null;
let rebuilding = false;
let restarting = false;
let lastRestartAt = -Infinity;
let seenVideoTime = -1;
let restartFails = 0;
let modelState = "idle"; // idle | loading | ready | failed

const post = (obj) => {
  try { window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(obj)); } catch (e) {}
};
const status = (stage, message, extra) => {
  msg.textContent = stage === "ready" ? "" : (message || "");
  post(Object.assign({ type: "status", stage, message: message || "" }, extra || {}));
};

window.kxSetActive = (on) => { active = !!on; };

// The last ~3 s of small frames, keyed by the same time posted with each pose, so a frame from the
// exact bottom of a rep can be fetched after the rep is counted (the live frame is already past it).
// The frame is drawn before pose detection runs, so it is the same picture the landmarks came from.
const RING_SIZE = 32;
const RING_WIDTH = 300;
const RING_GAP_MS = 95;
const ring = [];
let ringNext = 0;
let lastRingAt = -Infinity;
function drawRingFrame(now) {
  if (now - lastRingAt < RING_GAP_MS) return null;
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw || !vh) return null;
  let slot = ring[ringNext];
  if (!slot) { slot = { c: document.createElement("canvas"), t: 0 }; ring[ringNext] = slot; }
  const scale = Math.min(1, RING_WIDTH / vw);
  const w = Math.round(vw * scale), h = Math.round(vh * scale);
  if (slot.c.width !== w || slot.c.height !== h) { slot.c.width = w; slot.c.height = h; }
  slot.t = 0;
  slot.c.getContext("2d").drawImage(video, 0, 0, w, h);
  return slot;
}
// Keep the drawn frame only when a body was found in it
function keepRingFrame(slot, t, now) {
  if (!slot) return;
  slot.t = t;
  lastRingAt = now;
  ringNext = (ringNext + 1) % RING_SIZE;
}

window.kxCaptureAt = (id, t, quality) => {
  try {
    if (!Number.isFinite(Number(t))) throw new Error("No frame time");
    let best = null;
    for (const s of ring) {
      if (s && s.t && (!best || Math.abs(s.t - t) < Math.abs(best.t - t))) best = s;
    }
    if (!best || Math.abs(best.t - t) > 400) throw new Error("No frame near that time");
    const url = best.c.toDataURL("image/jpeg", Math.max(0.2, Math.min(0.95, Number(quality) || 0.65)));
    post({ type: "capture", id, base64: url.split(",")[1] || "", w: best.c.width, h: best.c.height, t: best.t });
  } catch (e) {
    post({ type: "capture", id, error: String(e && e.message || e) });
  }
};

window.kxCapture = (id, quality, maxWidth) => {
  try {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) throw new Error("Camera not ready");
    const scale = Math.min(1, (Number(maxWidth) || vw) / vw);
    grab.width = Math.round(vw * scale);
    grab.height = Math.round(vh * scale);
    grab.getContext("2d").drawImage(video, 0, 0, grab.width, grab.height);
    const url = grab.toDataURL("image/jpeg", Math.max(0.2, Math.min(0.95, Number(quality) || 0.6)));
    post({ type: "capture", id, base64: url.split(",")[1] || "", w: grab.width, h: grab.height });
  } catch (e) {
    post({ type: "capture", id, error: String(e && e.message || e) });
  }
};

const BONES = [[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],[23,25],[25,27],[24,26],[26,28],[27,31],[28,32]];

function draw(lm) {
  if (!CFG.showSkeleton) return;
  const vw = video.videoWidth, vh = video.videoHeight;
  if (overlay.width !== vw || overlay.height !== vh) { overlay.width = vw; overlay.height = vh; }
  ctx.clearRect(0, 0, vw, vh);
  if (!lm || !lm.length) return;
  ctx.lineWidth = Math.max(3, vw / 160);
  ctx.strokeStyle = "rgba(0,255,159,0.9)";
  ctx.fillStyle = "rgba(96,165,250,0.95)";
  for (const [a, b] of BONES) {
    const p = lm[a], q = lm[b];
    if (!p || !q || p.visibility < 0.5 || q.visibility < 0.5) continue;
    ctx.beginPath(); ctx.moveTo(p.x * vw, p.y * vh); ctx.lineTo(q.x * vw, q.y * vh); ctx.stroke();
  }
  for (let i = 11; i < 29; i++) {
    const p = lm[i];
    if (!p || p.visibility < 0.5) continue;
    ctx.beginPath(); ctx.arc(p.x * vw, p.y * vh, Math.max(3, vw / 140), 0, Math.PI * 2); ctx.fill();
  }
}

function loop() {
  requestAnimationFrame(loop);
  const now = performance.now();
  // Picture frozen (camera taken by a call, app was in the background, video dropped its ready
  // state): get the camera back. Checked before the other gates so it also runs while the model loads.
  if (video.srcObject && !restarting) {
    if (video.currentTime !== seenVideoTime) { seenVideoTime = video.currentTime; lastNewFrameAt = now; }
    else if (lastNewFrameAt && now - lastNewFrameAt > 3000) restartCamera("stalled");
  }
  if (!landmarker || !active || video.readyState < 2) return;
  // 0.9x: requestAnimationFrame ticks every ~16.7 ms, so a strict gate lands well under the target fps
  if (now - lastFrameAt < 900 / CFG.fps) return;
  if (video.currentTime === lastVideoTime) return;
  lastFrameAt = now;
  lastVideoTime = video.currentTime;
  let ringSlot = null;
  try { ringSlot = drawRingFrame(now); } catch (e) {}
  let res;
  try {
    res = landmarker.detectForVideo(video, now);
    detectErrors = 0;
  } catch (e) {
    // A lost GPU context fails every frame: rebuild on the CPU instead of going quiet
    detectErrors += 1;
    if (detectErrors >= 10) rebuildOnCpu(e);
    return;
  }
  const lm = res && res.landmarks && res.landmarks[0];
  draw(lm);
  const frameT = Date.now();
  if (lm && lm.length) {
    keepRingFrame(ringSlot, frameT, now);
    const r = (n) => Math.round(n * 10000) / 10000;
    post({ type: "pose", t: frameT, w: video.videoWidth, h: video.videoHeight,
           lm: lm.map((p) => [r(p.x), r(p.y), r(p.z), r(p.visibility ?? 1)]) });
  } else if (Date.now() - lastEmptyPostAt > 500) {
    lastEmptyPostAt = Date.now();
    post({ type: "pose", t: Date.now(), w: video.videoWidth, h: video.videoHeight, lm: [] });
  }
}

async function openCamera() {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: CFG.facing }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
  });
  stream.getVideoTracks().forEach((track) => { track.onended = () => restartCamera("ended"); });
  video.srcObject = stream;
  await video.play().catch(() => {});
  await new Promise((res) => { if (video.readyState >= 2) res(); else video.onloadeddata = () => res(); });
}

async function restartCamera(reason) {
  const now = performance.now();
  // Failed restarts back off (3 s, 6 s … 15 s) so a camera that's still taken isn't hammered
  if (restarting || now - lastRestartAt < (restartFails ? Math.min(15000, 3000 * restartFails) : 5000)) return;
  restarting = true;
  lastRestartAt = now;
  try {
    const old = video.srcObject;
    if (old && old.getTracks) old.getTracks().forEach((track) => { track.onended = null; try { track.stop(); } catch (e) {} });
    await openCamera();
    lastNewFrameAt = performance.now();
    restartFails = 0;
    post({ type: "status", stage: "camera_ready", message: "", w: video.videoWidth, h: video.videoHeight, restarted: reason });
  } catch (e) {
    // Usually the camera is still taken (a call, another app, the app is in the background).
    // Keep trying instead of giving up on body tracking for the rest of the workout.
    restartFails += 1;
    status("camera_lost", "Camera paused, reconnecting…", { detail: String(e && e.message || e) });
    // The frozen-picture check in loop() tries again once the back-off has passed
    if (!lastNewFrameAt) lastNewFrameAt = performance.now();
  } finally {
    restarting = false;
  }
}

// The app came back to the front (Android WebViews get no visibilitychange): restart a dead or
// frozen camera, and try body tracking again if it never loaded
window.kxResume = () => {
  const tracks = video.srcObject && video.srcObject.getVideoTracks ? video.srcObject.getVideoTracks() : [];
  const dead = !tracks.length || tracks.some((track) => track.readyState === "ended");
  const frozen = lastNewFrameAt && performance.now() - lastNewFrameAt > 1500;
  if (dead || frozen) { lastRestartAt = -Infinity; restartCamera("resume"); }
  if (modelState === "failed") loadModel();
};
if (window.addEventListener) window.addEventListener("online", () => { if (modelState === "failed") loadModel(); });

async function rebuildOnCpu(err) {
  if (rebuilding || !makeLandmarker) return;
  rebuilding = true;
  const old = landmarker;
  landmarker = null;
  try { old && old.close && old.close(); } catch (e) {}
  try {
    landmarker = await makeLandmarker("CPU");
    detectErrors = 0;
    status("ready", "", { delegate: "CPU", rebuilt: true });
    // The GPU often comes back after the app returns from the background: try it again later
    setTimeout(tryGpuAgain, 60000);
  } catch (e) {
    status("error", "Body tracking stopped: " + (err && err.message || err));
  } finally {
    rebuilding = false;
  }
}

async function tryGpuAgain() {
  if (rebuilding || !makeLandmarker || !landmarker) return;
  rebuilding = true;
  try {
    const gpu = await makeLandmarker("GPU");
    const old = landmarker;
    landmarker = gpu;
    detectErrors = 0;
    try { old && old.close && old.close(); } catch (e) {}
    status("ready", "", { delegate: "GPU", rebuilt: true });
  } catch (e) {
  } finally {
    rebuilding = false;
  }
}

// Coming back from the background or the lock screen: the camera stream is often dead
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    const tracks = video.srcObject && video.srcObject.getVideoTracks ? video.srcObject.getVideoTracks() : [];
    if (!tracks.length || tracks.some((track) => track.readyState === "ended")) restartCamera("resume");
  }
});

async function loadVision() {
  // The library and model come from the web: one retry covers a slow gym Wi-Fi moment
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      // A stalled download on gym Wi-Fi never settles by itself
      return await Promise.race([
        (async () => {
          const vision = await import(CFG.cdn + "/vision_bundle.mjs");
          const fileset = await vision.FilesetResolver.forVisionTasks(CFG.cdn + "/wasm");
          return { vision, fileset };
        })(),
        new Promise((_, rej) => setTimeout(() => rej(new Error("Timed out loading body tracking")), 25000)),
      ]);
    } catch (e) {
      lastErr = e;
      await new Promise((res) => setTimeout(res, 2000));
    }
  }
  throw lastErr;
}

async function start() {
  try {
    status("camera", "Starting camera…");
    await openCamera();
    post({ type: "status", stage: "camera_ready", message: "", w: video.videoWidth, h: video.videoHeight });
  } catch (e) {
    status("error", "Camera unavailable: " + (e && e.message || e));
    return;
  }
  loadModel();
}

async function loadModel() {
  if (modelState === "loading" || modelState === "ready") return;
  modelState = "loading";
  try {
    status("model", "Loading body tracking…");
    const { vision, fileset } = await loadVision();
    const make = (delegate) => vision.PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: CFG.modelUrl, delegate },
      runningMode: "VIDEO",
      numPoses: 1,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
    makeLandmarker = make;
    let delegate = "GPU";
    try { landmarker = await make("GPU"); } catch (e) { delegate = "CPU"; landmarker = await make("CPU"); }
    modelState = "ready";
    status("ready", "", { delegate });
  } catch (e) {
    // Tried again when the connection comes back or the app returns to the front
    modelState = "failed";
    status("error", "Body tracking failed to load: " + (e && e.message || e));
  }
}

requestAnimationFrame(loop);
start();
</script>
</body>
</html>`;
}

export default buildPoseCameraHtml;
