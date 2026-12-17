/**
 * PoseCameraView.js
 *
 * Drop-in replacement for expo-camera's CameraView in the Gym Monitor:
 * phone camera + on-device MediaPipe body tracking, running inside a WebView
 * (works in Expo Go — no native build needed).
 *
 * Props:
 *   style, facing ("back" | "front"), active (pause tracking when false)
 *   fps (default 15), model ("lite" | "full"), showSkeleton (default true)
 *   onCameraReady()                 — camera is streaming (snapshots work)
 *   onPose({ landmarks, t, width, height, aspect })  — landmarks: [] when nobody in view
 *   onStatus({ stage, message, delegate })           — camera | camera_ready | model | ready | error
 *
 * Ref (same shape the monitor already uses):
 *   takePictureAsync({ quality, maxWidth }) → { base64, width, height }
 *   resume()  — call when the app returns to the front
 *   captureAtAsync({ t, quality }) → { base64, width, height, t }  (recent frame nearest pose time t)
 */

import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { WebView } from "react-native-webview";
import { buildPoseCameraHtml } from "./poseCameraHtml";

const CAPTURE_TIMEOUT_MS = 6000;
const RING_CAPTURE_TIMEOUT_MS = 1500;

const PoseCameraView = forwardRef(function PoseCameraView(
  {
    style,
    facing = "back",
    active = true,
    fps = 15,
    model = "lite",
    showSkeleton = true,
    onCameraReady,
    onPose,
    onStatus,
  },
  ref
) {
  const webRef = useRef(null);
  const pendingRef = useRef({});
  const nextIdRef = useRef(1);
  const readyRef = useRef(false);
  // Bumped when Android kills the WebView's renderer, so the camera page loads again
  const [renderGen, setRenderGen] = useState(0);

  // Latest callbacks without reloading the page
  const onPoseRef = useRef(onPose);
  const onStatusRef = useRef(onStatus);
  const onReadyRef = useRef(onCameraReady);
  useEffect(() => { onPoseRef.current = onPose; }, [onPose]);
  useEffect(() => { onStatusRef.current = onStatus; }, [onStatus]);
  useEffect(() => { onReadyRef.current = onCameraReady; }, [onCameraReady]);

  const html = useMemo(
    () => buildPoseCameraHtml({ facing, fps, model, showSkeleton }),
    [facing, fps, model, showSkeleton]
  );

  useEffect(() => {
    readyRef.current = false;
  }, [html]);

  // If the camera page never starts (old WebView, script failed to load), say so instead of
  // leaving the coach silently dead, so the panel can fall back to photo checks
  const heardRef = useRef(false);
  useEffect(() => {
    heardRef.current = false;
    const id = setTimeout(() => {
      if (!heardRef.current) onStatusRef.current?.({ stage: "error", message: "Camera unavailable: the camera page did not start" });
    }, 20000);
    return () => clearTimeout(id);
  }, [html, renderGen]);

  const activeRef = useRef(active);
  useEffect(() => {
    activeRef.current = active;
    webRef.current?.injectJavaScript(`window.kxSetActive && window.kxSetActive(${active ? "true" : "false"}); true;`);
  }, [active]);

  const failPending = (reason) => {
    Object.values(pendingRef.current).forEach((p) => {
      clearTimeout(p.timer);
      p.reject(new Error(reason));
    });
    pendingRef.current = {};
  };

  // The web page was killed (Android renderer gone, iOS content process ended under memory
  // pressure): load it again instead of leaving a blank, silent camera
  const handleProcessGone = () => {
    readyRef.current = false;
    failPending("Camera restarting.");
    onStatusRef.current?.({ stage: "camera", message: "Restarting camera…" });
    setRenderGen((g) => g + 1);
  };

  // Fail any captures still waiting when the view goes away
  useEffect(() => () => failPending("Camera closed."), []);

  useImperativeHandle(ref, () => ({
    // App back in front: restart a dead or frozen camera, retry body tracking if it never loaded
    resume: () => {
      webRef.current?.injectJavaScript("window.kxResume && window.kxResume(); true;");
    },
    takePictureAsync: ({ quality = 0.6, maxWidth = 960 } = {}) =>
      new Promise((resolve, reject) => {
        if (!webRef.current || !readyRef.current) {
          reject(new Error("Camera not ready."));
          return;
        }
        const id = nextIdRef.current++;
        const timer = setTimeout(() => {
          delete pendingRef.current[id];
          reject(new Error("Camera capture timed out."));
        }, CAPTURE_TIMEOUT_MS);
        pendingRef.current[id] = { resolve, reject, timer };
        webRef.current.injectJavaScript(
          `window.kxCapture && window.kxCapture(${id}, ${Number(quality) || 0.6}, ${Number(maxWidth) || 960}); true;`
        );
      }),
    // A frame from the last ~1.8 s, nearest to pose time t (the `t` passed to onPose)
    captureAtAsync: ({ t, quality = 0.65 } = {}) =>
      new Promise((resolve, reject) => {
        if (!webRef.current || !readyRef.current || !Number.isFinite(Number(t))) {
          reject(new Error("Camera not ready."));
          return;
        }
        const id = nextIdRef.current++;
        const timer = setTimeout(() => {
          delete pendingRef.current[id];
          reject(new Error("Camera capture timed out."));
        }, RING_CAPTURE_TIMEOUT_MS);
        pendingRef.current[id] = { resolve, reject, timer };
        webRef.current.injectJavaScript(
          `window.kxCaptureAt && window.kxCaptureAt(${id}, ${Number(t)}, ${Number(quality) || 0.65}); true;`
        );
      }),
  }), []);

  const handleMessage = useCallback((event) => {
    let msg;
    try { msg = JSON.parse(event?.nativeEvent?.data || "{}"); } catch { return; }
    heardRef.current = true;

    if (msg.type === "pose") {
      const width = Number(msg.w) || 0;
      const height = Number(msg.h) || 0;
      onPoseRef.current?.({
        landmarks: Array.isArray(msg.lm) ? msg.lm : [],
        t: Number(msg.t) || Date.now(),
        width,
        height,
        aspect: width > 0 && height > 0 ? width / height : 1,
      });
      return;
    }

    if (msg.type === "capture") {
      const pending = pendingRef.current[msg.id];
      if (!pending) return;
      clearTimeout(pending.timer);
      delete pendingRef.current[msg.id];
      if (msg.error || !msg.base64) pending.reject(new Error(msg.error || "No image returned from camera."));
      else pending.resolve({ base64: msg.base64, width: msg.w, height: msg.h, t: msg.t });
      return;
    }

    if (msg.type === "status") {
      if (msg.stage === "camera_ready" && !readyRef.current) {
        readyRef.current = true;
        onReadyRef.current?.();
        // A pause sent before the page loaded was lost
        if (!activeRef.current) webRef.current?.injectJavaScript("window.kxSetActive && window.kxSetActive(false); true;");
      }
      onStatusRef.current?.({ stage: msg.stage, message: msg.message || "", delegate: msg.delegate || null });
    }
  }, []);

  return (
    <WebView
      key={`${html.length}${facing}${model}${renderGen}`}
      ref={webRef}
      style={[{ backgroundColor: "#000" }, style]}
      source={{ html, baseUrl: "https://localhost/" }}
      originWhitelist={["*"]}
      javaScriptEnabled
      domStorageEnabled
      cacheEnabled
      scrollEnabled={false}
      bounces={false}
      allowsInlineMediaPlayback
      mediaPlaybackRequiresUserAction={false}
      mediaCapturePermissionGrantType="grant"
      androidLayerType="hardware"
      onMessage={handleMessage}
      onError={(e) => onStatusRef.current?.({ stage: "error", message: e?.nativeEvent?.description || "WebView error" })}
      onRenderProcessGone={handleProcessGone}
      onContentProcessDidTerminate={handleProcessGone}
    />
  );
});

export default PoseCameraView;
