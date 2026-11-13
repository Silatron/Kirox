/**
 * FaceEngineView.js
 *
 * On-device face codes (no photos leave the device). Runs face-api inside a WebView.
 *
 * Props:
 *   useCamera (default false) — show and use this device's camera
 *   facing ("front" | "back"), watch (continuous scanning), watchIntervalMs
 *   style — pass a 1×1 style when useCamera is false (engine only, nothing to show)
 *   onFaces({ faces, width, height, t }) — continuous results while watching
 *   onStatus({ stage, message })         — camera | camera_ready | model | ready | error
 *   onReady()                            — models loaded
 *
 * Ref:
 *   describeImage(base64) → Promise<faces>   (IP camera frames, enrolment photos)
 *   describeFrame()       → Promise<faces>   (this device's camera)
 *   isReady()             → boolean
 *   faces: [{ box: {x,y,w,h} (0–1), score, descriptor: number[128] }], largest first
 */

import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef } from "react";
import { WebView } from "react-native-webview";
import { buildFaceEngineHtml } from "./faceEngineHtml";

const REQUEST_TIMEOUT_MS = 20000;

const FaceEngineView = forwardRef(function FaceEngineView(
  {
    useCamera = false,
    facing = "front",
    watch = false,
    watchIntervalMs = 700,
    style,
    onFaces,
    onStatus,
    onReady,
  },
  ref
) {
  const webRef = useRef(null);
  const pendingRef = useRef({});
  const nextIdRef = useRef(1);
  const readyRef = useRef(false);
  const onFacesRef = useRef(onFaces);
  const onStatusRef = useRef(onStatus);
  const onReadyRef = useRef(onReady);
  useEffect(() => { onFacesRef.current = onFaces; }, [onFaces]);
  useEffect(() => { onStatusRef.current = onStatus; }, [onStatus]);
  useEffect(() => { onReadyRef.current = onReady; }, [onReady]);

  // watch is toggled live (no reload); the page starts with the initial value
  const watchRef = useRef(watch);
  watchRef.current = watch;
  const html = useMemo(
    () => buildFaceEngineHtml({ useCamera, facing, watch: watchRef.current, watchIntervalMs, showVideo: useCamera }),
    [useCamera, facing, watchIntervalMs]
  );

  useEffect(() => { readyRef.current = false; }, [html]);

  useEffect(() => {
    webRef.current?.injectJavaScript(`window.kxSetWatch && window.kxSetWatch(${watch ? "true" : "false"}); true;`);
  }, [watch]);

  useEffect(() => () => {
    Object.values(pendingRef.current).forEach((p) => {
      clearTimeout(p.timer);
      p.reject(new Error("Face engine closed."));
    });
    pendingRef.current = {};
  }, []);

  const request = useCallback((script) => new Promise((resolve, reject) => {
    if (!webRef.current || !readyRef.current) {
      reject(new Error("Face recognition is still loading."));
      return;
    }
    const id = nextIdRef.current++;
    const timer = setTimeout(() => {
      delete pendingRef.current[id];
      reject(new Error("Face recognition timed out."));
    }, REQUEST_TIMEOUT_MS);
    pendingRef.current[id] = { resolve, reject, timer };
    webRef.current.injectJavaScript(`${script(id)}; true;`);
  }), []);

  useImperativeHandle(ref, () => ({
    describeImage: (base64) => request((id) =>
      `window.kxDescribeImage && window.kxDescribeImage(${id}, ${JSON.stringify(String(base64 || ""))})`),
    describeFrame: () => request((id) => `window.kxDescribeFrame && window.kxDescribeFrame(${id})`),
    isReady: () => readyRef.current,
  }), [request]);

  const handleMessage = useCallback((event) => {
    let msg;
    try { msg = JSON.parse(event?.nativeEvent?.data || "{}"); } catch { return; }

    if (msg.type === "faces") {
      if (msg.id && pendingRef.current[msg.id]) {
        const p = pendingRef.current[msg.id];
        clearTimeout(p.timer);
        delete pendingRef.current[msg.id];
        if (msg.error) p.reject(new Error(msg.error));
        else p.resolve(Array.isArray(msg.faces) ? msg.faces : []);
        return;
      }
      if (!msg.id) {
        onFacesRef.current?.({
          faces: Array.isArray(msg.faces) ? msg.faces : [],
          width: Number(msg.w) || 0,
          height: Number(msg.h) || 0,
          t: Number(msg.t) || Date.now(),
        });
      }
      return;
    }

    if (msg.type === "status") {
      if (msg.stage === "ready") {
        readyRef.current = true;
        webRef.current?.injectJavaScript(`window.kxSetWatch && window.kxSetWatch(${watchRef.current ? "true" : "false"}); true;`);
        onReadyRef.current?.();
      }
      onStatusRef.current?.({ stage: msg.stage, message: msg.message || "" });
    }
  }, []);

  return (
    <WebView
      key={`${useCamera}-${facing}`}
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
    />
  );
});

export default FaceEngineView;
