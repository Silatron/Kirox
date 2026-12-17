import * as FileSystem from "expo-file-system/legacy";

/**
 * cam = { baseUrl: string, username: string, password: string, channel?: number }
 * All functions accept this config object — no credentials are hardcoded here.
 */

export function validateCamConfig(cam) {
  if (!cam?.baseUrl) throw new Error("Camera IP / address not configured. Set it in Monitor Settings.");
  if (!cam?.username) throw new Error("Camera username not configured.");
  if (!cam?.password) throw new Error("Camera password not configured.");
}

// A wrong IP or a camera on another network otherwise hangs until the phone gives up
const LOGIN_TIMEOUT_MS = 6000;
const SNAP_TIMEOUT_MS = 8000;

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); }),
  ]).finally(() => clearTimeout(timer));
}

export async function reolinkLogin(cam) {
  validateCamConfig(cam);
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const abortTimer = controller ? setTimeout(() => controller.abort(), LOGIN_TIMEOUT_MS) : null;
  let data;
  try {
    const resp = await fetch(`${cam.baseUrl}/cgi-bin/api.cgi?cmd=Login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify([{
        cmd: "Login", action: 0,
        param: { User: { userName: cam.username, password: cam.password } },
      }]),
      signal: controller?.signal,
    });
    if (!resp.ok) throw new Error(`Camera unreachable (HTTP ${resp.status})`);
    data = await resp.json();
  } catch (e) {
    if (e?.name === "AbortError") throw new Error("Camera didn't answer — check the IP and that the phone is on the same Wi-Fi");
    if (e instanceof SyntaxError || /JSON/i.test(String(e?.message || ""))) {
      throw new Error("Something answered at that address, but not a Reolink camera — check the IP");
    }
    if (/network request failed/i.test(String(e?.message || ""))) {
      throw new Error("Can't reach the camera — check the phone is on the same Wi-Fi and Kirox is allowed Local Network access");
    }
    throw e;
  } finally {
    if (abortTimer) clearTimeout(abortTimer);
  }
  const token = data?.[0]?.value?.Token?.name;
  if (!token) throw new Error("Login failed — check username and password");
  return token;
}

let snapSeq = 0;
let sizedSnapsWork = true;

async function readReply(b64) {
  try { return typeof atob === "function" ? atob(b64.slice(0, 800)) : ""; } catch { return ""; }
}

// opts.small asks for a 640-wide frame (coach checks); opts.keep leaves the file for display (body scans)
export async function reolinkSnap(token, cam, label = "snap", opts = {}) {
  const channel = cam?.channel ?? 0;
  const baseUrl = cam?.baseUrl || "";
  const small = !!opts.small && sizedSnapsWork;
  // A unique rs stops the camera or phone handing back a cached frame
  const stamp = `${label}${Date.now().toString(36)}${(snapSeq++ % 1000).toString(36)}`;
  const size = small ? "&width=640&height=360" : "";
  const snapUrl = `${baseUrl}/cgi-bin/api.cgi?cmd=Snap&channel=${channel}&rs=${stamp}${size}&token=${token}`;
  const dest = FileSystem.cacheDirectory + `kirox_reolink_${opts.keep ? label : stamp}.jpg`;
  let keepFile = !!opts.keep;
  try {
    const result = await withTimeout(FileSystem.downloadAsync(snapUrl, dest), SNAP_TIMEOUT_MS, "Camera snapshot timed out");
    if (result.status < 200 || result.status >= 300) throw new Error(`Camera HTTP ${result.status}`);
    const b64 = await FileSystem.readAsStringAsync(dest, { encoding: FileSystem.EncodingType.Base64 });
    if (!b64.startsWith("/9j/")) {
      // The camera answered with JSON instead of a picture; only a bad token means log in again
      const reply = await readReply(b64);
      if (!reply || /"rspCode"\s*:\s*-6\b/.test(reply) || /login/i.test(reply)) throw new Error("auth_expired");
      if (small) {
        // Older firmware may refuse a sized snapshot, so fall back to full size from now on
        sizedSnapsWork = false;
        return reolinkSnap(token, cam, label, opts);
      }
      throw new Error("Camera sent no picture");
    }
    return { localUri: result.localUri || dest, base64: b64 };
  } finally {
    if (!keepFile) FileSystem.deleteAsync(dest, { idempotent: true }).catch(() => {});
  }
}

export function reolinkLiveHtml(token, cam) {
  const channel = cam?.channel ?? 0;
  const baseUrl = cam?.baseUrl || "";
  const u = `${baseUrl}/cgi-bin/api.cgi?cmd=Snap&channel=${channel}&width=640&height=360&token=${token}`;
  return `<html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1"><style>*{margin:0;padding:0}body{background:#000;overflow:hidden;width:100vw;height:100vh}img{width:100%;height:100%;object-fit:contain}</style></head><body><img id="c"/><script>var u='${u}',i=document.getElementById('c'),bad=0;function load(){var n=new Image();n.onload=function(){bad=0;i.src=n.src;setTimeout(load,1000)};n.onerror=function(){bad++;if(bad===3&&window.ReactNativeWebView)window.ReactNativeWebView.postMessage('expired');setTimeout(load,bad>5?5000:1500)};n.src=u+'&_t='+Date.now()}load();</script></body></html>`;
}
