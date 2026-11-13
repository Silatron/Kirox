/**
 * faceEngineHtml.js
 *
 * Page run inside a WebView that turns faces into 128-number face codes
 * (face-api / FaceNet-style descriptors) entirely on the device.
 * No photos leave the device — only the codes come back to React Native.
 *
 * Two sources:
 *   - camera: the device's own camera (getUserMedia), optional continuous watch
 *   - images: base64 frames pushed in (IP camera snapshots, enrolment photos)
 *
 * Messages to React Native:
 *   { type: "status", stage: "camera" | "camera_ready" | "model" | "ready" | "error", message }
 *   { type: "faces", id, faces: [{ box: {x,y,w,h} (0–1), score, descriptor: number[128] }], w, h, t }
 *   { type: "faces", id, error }
 * Injected calls:
 *   window.kxDescribeImage(id, base64Jpeg)
 *   window.kxDescribeFrame(id)
 *   window.kxSetWatch(bool)
 */

export const FACE_API_VERSION = "1.7.15";
export const FACE_API_CDN = `https://cdn.jsdelivr.net/npm/@vladmandic/face-api@${FACE_API_VERSION}`;

export function buildFaceEngineHtml({
  useCamera = false,
  facing = "front",
  watch = false,
  watchIntervalMs = 700,
  showVideo = true,
  cdn = FACE_API_CDN,
} = {}) {
  const config = {
    useCamera: !!useCamera,
    facing: facing === "back" ? "environment" : "user",
    watch: !!watch,
    watchIntervalMs: Math.max(250, Number(watchIntervalMs) || 700),
    showVideo: !!showVideo,
    lib: `${cdn}/dist/face-api.esm.js`,
    models: `${cdn}/model`,
  };

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
<style>
  html, body { margin: 0; padding: 0; height: 100%; background: #000; overflow: hidden; }
  video, canvas.ov { position: absolute; left: 0; top: 0; width: 100%; height: 100%; object-fit: contain; }
  video { transform: ${config.facing === "user" ? "scaleX(-1)" : "none"}; }
  canvas.ov { transform: ${config.facing === "user" ? "scaleX(-1)" : "none"}; }
  #msg { position: absolute; left: 0; right: 0; bottom: 8px; text-align: center; color: #9fb3c8;
         font: 600 12px -apple-system, Roboto, sans-serif; }
</style>
</head>
<body>
<video id="video" playsinline muted autoplay style="display:${config.showVideo && config.useCamera ? "block" : "none"}"></video>
<canvas id="overlay" class="ov"></canvas>
<div id="msg"></div>
<script type="module">
const CFG = ${JSON.stringify(config)};
const video = document.getElementById("video");
const overlay = document.getElementById("overlay");
const msg = document.getElementById("msg");
let faceapi = null;
let ready = false;
let watching = CFG.watch;
let busy = false;

const post = (o) => { try { window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(o)); } catch (e) {} };
const status = (stage, message) => { msg.textContent = stage === "ready" ? "" : (message || ""); post({ type: "status", stage, message: message || "" }); };

async function describe(input, w, h) {
  const results = await faceapi
    .detectAllFaces(input, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.5, maxResults: 5 }))
    .withFaceLandmarks()
    .withFaceDescriptors();
  const r5 = (n) => Math.round(n * 100000) / 100000;
  const faces = results
    .map((r) => {
      const b = r.detection.box;
      return {
        box: { x: b.x / w, y: b.y / h, w: b.width / w, h: b.height / h },
        score: Math.round(r.detection.score * 1000) / 1000,
        descriptor: Array.from(r.descriptor, r5),
      };
    })
    .sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h)
    .slice(0, 3);
  drawBoxes(faces, w, h);
  return faces;
}

function drawBoxes(faces, w, h) {
  if (!CFG.showVideo || !CFG.useCamera) return;
  if (overlay.width !== w || overlay.height !== h) { overlay.width = w; overlay.height = h; }
  const ctx = overlay.getContext("2d");
  ctx.clearRect(0, 0, w, h);
  ctx.lineWidth = Math.max(3, w / 200);
  ctx.strokeStyle = "rgba(96,165,250,0.95)";
  for (const f of faces) ctx.strokeRect(f.box.x * w, f.box.y * h, f.box.w * w, f.box.h * h);
}

function loadImage(base64) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not read image"));
    img.src = base64.startsWith("data:") ? base64 : "data:image/jpeg;base64," + base64;
  });
}

window.kxSetWatch = (on) => { watching = !!on; };

window.kxDescribeImage = async (id, base64) => {
  if (!ready) { post({ type: "faces", id, error: "Face engine not ready" }); return; }
  try {
    const img = await loadImage(base64);
    const faces = await describe(img, img.naturalWidth, img.naturalHeight);
    post({ type: "faces", id, faces, w: img.naturalWidth, h: img.naturalHeight, t: Date.now() });
  } catch (e) {
    post({ type: "faces", id, error: String(e && e.message || e) });
  }
};

window.kxDescribeFrame = async (id) => {
  if (!ready || !CFG.useCamera || video.readyState < 2) { post({ type: "faces", id, error: "Camera not ready" }); return; }
  try {
    const faces = await describe(video, video.videoWidth, video.videoHeight);
    post({ type: "faces", id, faces, w: video.videoWidth, h: video.videoHeight, t: Date.now() });
  } catch (e) {
    post({ type: "faces", id, error: String(e && e.message || e) });
  }
};

async function watchLoop() {
  if (watching && ready && !busy && video.readyState >= 2) {
    busy = true;
    try {
      const faces = await describe(video, video.videoWidth, video.videoHeight);
      post({ type: "faces", id: 0, faces, w: video.videoWidth, h: video.videoHeight, t: Date.now() });
    } catch (e) {}
    busy = false;
  }
  setTimeout(watchLoop, CFG.watchIntervalMs);
}

async function start() {
  if (CFG.useCamera) {
    try {
      status("camera", "Starting camera…");
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: CFG.facing }, width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      video.srcObject = stream;
      await video.play().catch(() => {});
      await new Promise((res) => { if (video.readyState >= 2) res(); else video.onloadeddata = () => res(); });
      post({ type: "status", stage: "camera_ready", message: "" });
    } catch (e) {
      status("error", "Camera unavailable: " + (e && e.message || e));
      return;
    }
  }
  try {
    status("model", "Loading face recognition…");
    faceapi = await import(CFG.lib);
    try { await faceapi.tf.setBackend("webgl"); } catch (e) { await faceapi.tf.setBackend("cpu"); }
    await faceapi.tf.ready();
    await Promise.all([
      faceapi.nets.ssdMobilenetv1.loadFromUri(CFG.models),
      faceapi.nets.faceLandmark68Net.loadFromUri(CFG.models),
      faceapi.nets.faceRecognitionNet.loadFromUri(CFG.models),
    ]);
    ready = true;
    status("ready", "");
    watchLoop();
  } catch (e) {
    status("error", "Face recognition failed to load: " + (e && e.message || e));
  }
}

start();
</script>
</body>
</html>`;
}

export default buildFaceEngineHtml;
