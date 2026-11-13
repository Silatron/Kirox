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

export async function reolinkLogin(cam) {
  validateCamConfig(cam);
  const resp = await fetch(`${cam.baseUrl}/cgi-bin/api.cgi?cmd=Login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify([{
      cmd: "Login", action: 0,
      param: { User: { userName: cam.username, password: cam.password } },
    }]),
  });
  if (!resp.ok) throw new Error(`Camera unreachable (HTTP ${resp.status})`);
  const data = await resp.json();
  const token = data?.[0]?.value?.Token?.name;
  if (!token) throw new Error("Login failed — check username and password");
  return token;
}

export async function reolinkSnap(token, cam, label = "snap") {
  const channel = cam?.channel ?? 0;
  const baseUrl = cam?.baseUrl || "";
  const snapUrl = `${baseUrl}/cgi-bin/api.cgi?cmd=Snap&channel=${channel}&rs=${label}&token=${token}`;
  const dest = FileSystem.cacheDirectory + `kirox_reolink_${label}.jpg`;
  const result = await FileSystem.downloadAsync(snapUrl, dest);
  if (result.status < 200 || result.status >= 300) throw new Error(`Camera HTTP ${result.status}`);
  const b64 = await FileSystem.readAsStringAsync(dest, { encoding: FileSystem.EncodingType.Base64 });
  if (!b64.startsWith("/9j/")) throw new Error("auth_expired");
  return { localUri: result.localUri || dest, base64: b64 };
}

export function reolinkLiveHtml(token, cam) {
  const channel = cam?.channel ?? 0;
  const baseUrl = cam?.baseUrl || "";
  const u = `${baseUrl}/cgi-bin/api.cgi?cmd=Snap&channel=${channel}&rs=k&token=${token}`;
  return `<html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1"><style>*{margin:0;padding:0}body{background:#000;overflow:hidden;width:100vw;height:100vh}img{width:100%;height:100%;object-fit:contain}</style></head><body><img id="c"/><script>var u='${u}',i=document.getElementById('c');function load(){var n=new Image();n.onload=function(){i.src=n.src;setTimeout(load,300)};n.onerror=function(){setTimeout(load,1500)};n.src=u+'&_t='+Date.now()}load();</script></body></html>`;
}
