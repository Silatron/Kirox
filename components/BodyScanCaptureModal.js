import { useEffect, useRef, useState } from "react";
import { Image, Modal, Text, TouchableOpacity, View } from "react-native";
import { WebView } from "react-native-webview";
import { checkBodyScanPosition } from "./aiHelper";
import { getCamConfig, loadGymMonitorSettings } from "./gymMonitorStore";
import { reolinkLiveHtml, reolinkLogin, reolinkSnap } from "../lib/reolinkClient";

const ANGLE_LABELS = { front: "Front Shot", side: "Side Shot", back: "Back Shot" };
const ANGLE_INSTRUCTIONS = {
  front: "Face the camera · arms at sides · full body in frame",
  side:  "Turn sideways · full body in frame",
  back:  "Face away from camera · full body in frame",
};
const TIMER_OPTIONS = [3, 5, 10];

export default function BodyScanCaptureModal({ visible, angle = "front", onCapture, onClose }) {
  const [camConfig, setCamConfig]       = useState(null);
  const [camToken,  setCamToken]        = useState(null);
  const [camError,  setCamError]        = useState(null);
  const [mode,      setMode]            = useState(null); // null | 'timer_select' | 'timer' | 'auto'
  const [timerSecs, setTimerSecs]       = useState(5);
  const [countdown, setCountdown]       = useState(null);
  const [autoFeedback, setAutoFeedback] = useState("Position yourself in frame");
  const [autoReadyCount, setAutoReadyCount] = useState(null);
  const [capturedUri, setCapturedUri]   = useState(null);
  const [capturing, setCapturing]       = useState(false);

  const countdownInterval = useRef(null);
  const autoTimeout       = useRef(null);
  const autoActive        = useRef(false);
  const tokenRef          = useRef(null);
  const camConfigRef      = useRef(null);

  useEffect(() => {
    if (!visible) {
      stopAll();
      setCamToken(null); setCamError(null); setMode(null);
      setCountdown(null); setCapturedUri(null); setCapturing(false);
      setAutoFeedback("Position yourself in frame"); setAutoReadyCount(null);
      tokenRef.current = null; camConfigRef.current = null;
      return;
    }
    // Load camera settings then login
    loadGymMonitorSettings().then(settings => {
      const cfg = getCamConfig(settings);
      setCamConfig(cfg);
      camConfigRef.current = cfg;
      if (!cfg.baseUrl || !cfg.username || !cfg.password) {
        setCamError("Camera not configured — set IP, username, and password in Monitor Settings");
        return;
      }
      return reolinkLogin(cfg);
    }).then(t => {
      if (t) { tokenRef.current = t; setCamToken(t); setCamError(null); }
    }).catch(e => setCamError(e?.message || "Camera login failed"));
  }, [visible]);

  function stopAll() {
    clearInterval(countdownInterval.current);
    clearTimeout(autoTimeout.current);
    autoActive.current = false;
  }

  async function snap() {
    const cfg = camConfigRef.current;
    if (!cfg) throw new Error("Camera not configured");
    try {
      if (!tokenRef.current) tokenRef.current = await reolinkLogin(cfg);
      return await reolinkSnap(tokenRef.current, cfg, `bscan_${angle}`, { keep: true });
    } catch (e) {
      if (e?.message === "auth_expired") {
        tokenRef.current = await reolinkLogin(cfg);
        return reolinkSnap(tokenRef.current, cfg, `bscan_${angle}`, { keep: true });
      }
      throw e;
    }
  }

  // ── Timer mode ─────────────────────────────────────────────────────────────
  function startTimer() {
    setMode("timer");
    let rem = timerSecs;
    setCountdown(rem);
    countdownInterval.current = setInterval(async () => {
      rem -= 1;
      setCountdown(rem);
      if (rem <= 0) {
        clearInterval(countdownInterval.current);
        setCountdown(null);
        setCapturing(true);
        try {
          const { localUri } = await snap();
          setCapturedUri(localUri);
        } catch (e) {
          setCamError(e?.message || "Capture failed");
          setMode(null);
        } finally {
          setCapturing(false);
        }
      }
    }, 1000);
  }

  // ── Auto-detect mode ───────────────────────────────────────────────────────
  function startAuto() {
    autoActive.current = true;
    setMode("auto");
    setAutoFeedback("Checking position...");
    runAutoLoop();
  }

  async function runAutoLoop() {
    if (!autoActive.current) return;
    try {
      const { base64, localUri } = await snap();
      if (!autoActive.current) return;
      const { ready, feedback } = await checkBodyScanPosition({ base64, angle });
      if (!autoActive.current) return;
      setAutoFeedback(feedback);
      if (ready) {
        let rc = 3;
        setAutoReadyCount(rc);
        countdownInterval.current = setInterval(async () => {
          if (!autoActive.current) { clearInterval(countdownInterval.current); return; }
          rc -= 1;
          setAutoReadyCount(rc);
          if (rc <= 0) {
            clearInterval(countdownInterval.current);
            setAutoReadyCount(null);
            autoActive.current = false;
            setCapturing(true);
            try {
              const { localUri: uri } = await snap();
              setCapturedUri(uri);
            } catch (e) {
              setCamError(e?.message || "Capture failed");
              setMode(null);
            } finally {
              setCapturing(false);
            }
          }
        }, 1000);
        return;
      }
    } catch {}
    if (autoActive.current) autoTimeout.current = setTimeout(runAutoLoop, 2500);
  }

  function cancelMode() {
    stopAll();
    setMode(null);
    setCountdown(null);
    setAutoReadyCount(null);
    setAutoFeedback("Position yourself in frame");
  }

  const overlayCount = countdown ?? autoReadyCount;

  return (
    <Modal visible={visible} animationType="slide" statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: "#050509" }}>

        {/* Header */}
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingTop: 56, paddingBottom: 12 }}>
          <Text style={{ color: "#EAF2FF", fontSize: 22, fontWeight: "900", letterSpacing: -0.5 }}>
            {ANGLE_LABELS[angle]}
          </Text>
          <TouchableOpacity onPress={() => { stopAll(); onClose(); }} style={{ padding: 8 }}>
            <Text style={{ color: "#8EA0BD", fontSize: 18, fontWeight: "900" }}>✕</Text>
          </TouchableOpacity>
        </View>

        {/* Camera / captured preview */}
        <View style={{ flex: 1, backgroundColor: "#000", position: "relative" }}>
          {capturedUri ? (
            <Image source={{ uri: capturedUri }} style={{ flex: 1 }} resizeMode="contain" />
          ) : camError ? (
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24 }}>
              <Text style={{ color: "#EF4444", fontSize: 15, fontWeight: "900", marginBottom: 6 }}>Camera error</Text>
              <Text style={{ color: "#FB923C", fontSize: 13, textAlign: "center" }}>{camError}</Text>
            </View>
          ) : !camToken ? (
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
              <Text style={{ color: "#60A5FA", fontSize: 14, fontWeight: "700" }}>Connecting to camera…</Text>
            </View>
          ) : (
            <>
              <WebView
                source={{ html: reolinkLiveHtml(camToken, camConfig), baseUrl: camConfig?.baseUrl || "" }}
                style={{ flex: 1 }}
                scrollEnabled={false}
                originWhitelist={["*"]}
                mixedContentMode="always"
                javaScriptEnabled={true}
              />
              {overlayCount !== null && (
                <View style={{ position: "absolute", inset: 0, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.4)" }}>
                  <Text style={{ color: "#fff", fontSize: 112, fontWeight: "900", lineHeight: 120 }}>{overlayCount}</Text>
                </View>
              )}
              {mode === "auto" && overlayCount === null && (
                <View style={{ position: "absolute", bottom: 16, left: 16, right: 16, backgroundColor: "rgba(9,20,39,0.92)", borderRadius: 14, padding: 12, borderWidth: 1, borderColor: "rgba(96,165,250,0.3)", alignItems: "center" }}>
                  <Text style={{ color: "#EAF2FF", fontSize: 15, fontWeight: "900" }}>{autoFeedback}</Text>
                </View>
              )}
            </>
          )}
        </View>

        {/* Bottom controls */}
        <View style={{ backgroundColor: "#091427", paddingHorizontal: 16, paddingTop: 16, paddingBottom: 40, gap: 10 }}>
          {capturedUri ? (
            <>
              <TouchableOpacity
                style={{ backgroundColor: "#60A5FA", borderRadius: 16, paddingVertical: 15, alignItems: "center" }}
                onPress={() => { onCapture(capturedUri); onClose(); }}
              >
                <Text style={{ color: "#fff", fontSize: 16, fontWeight: "900" }}>Use this photo</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ borderWidth: 1, borderColor: "rgba(148,163,184,0.2)", borderRadius: 16, paddingVertical: 13, alignItems: "center" }}
                onPress={() => { setCapturedUri(null); setMode(null); }}
              >
                <Text style={{ color: "#8EA0BD", fontSize: 15, fontWeight: "900" }}>Retake</Text>
              </TouchableOpacity>
            </>
          ) : mode === null ? (
            <>
              <Text style={{ color: "#8EA0BD", fontSize: 12, textAlign: "center", marginBottom: 2 }}>
                {ANGLE_INSTRUCTIONS[angle]}
              </Text>
              <View style={{ flexDirection: "row", gap: 10 }}>
                <TouchableOpacity
                  style={{ flex: 1, backgroundColor: "#091427", borderWidth: 1.5, borderColor: "#60A5FA", borderRadius: 16, paddingVertical: 14, alignItems: "center", gap: 2 }}
                  onPress={startAuto}
                  disabled={!camToken}
                >
                  <Text style={{ color: "#60A5FA", fontSize: 14, fontWeight: "900" }}>Kirox Auto</Text>
                  <Text style={{ color: "#475569", fontSize: 11 }}>AI captures when ready</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={{ flex: 1, backgroundColor: "#091427", borderWidth: 1, borderColor: "rgba(148,163,184,0.2)", borderRadius: 16, paddingVertical: 14, alignItems: "center", gap: 2 }}
                  onPress={() => setMode("timer_select")}
                  disabled={!camToken}
                >
                  <Text style={{ color: "#EAF2FF", fontSize: 14, fontWeight: "900" }}>Timer</Text>
                  <Text style={{ color: "#475569", fontSize: 11 }}>Countdown then snap</Text>
                </TouchableOpacity>
              </View>
            </>
          ) : mode === "timer_select" ? (
            <>
              <Text style={{ color: "#8EA0BD", fontSize: 12, textAlign: "center" }}>Choose countdown</Text>
              <View style={{ flexDirection: "row", gap: 10 }}>
                {TIMER_OPTIONS.map(s => (
                  <TouchableOpacity
                    key={s}
                    style={{ flex: 1, backgroundColor: timerSecs === s ? "#60A5FA" : "#0D1A31", borderWidth: 1, borderColor: timerSecs === s ? "#60A5FA" : "rgba(148,163,184,0.2)", borderRadius: 14, paddingVertical: 14, alignItems: "center" }}
                    onPress={() => setTimerSecs(s)}
                  >
                    <Text style={{ color: timerSecs === s ? "#fff" : "#8EA0BD", fontSize: 20, fontWeight: "900" }}>{s}s</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <TouchableOpacity
                style={{ backgroundColor: "#60A5FA", borderRadius: 16, paddingVertical: 15, alignItems: "center" }}
                onPress={startTimer}
              >
                <Text style={{ color: "#fff", fontSize: 16, fontWeight: "900" }}>Start {timerSecs}s countdown</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={cancelMode} style={{ alignItems: "center", paddingVertical: 8 }}>
                <Text style={{ color: "#475569", fontSize: 13, fontWeight: "700" }}>Back</Text>
              </TouchableOpacity>
            </>
          ) : (mode === "timer" || mode === "auto") ? (
            <TouchableOpacity
              onPress={cancelMode}
              style={{ borderWidth: 1, borderColor: "rgba(148,163,184,0.2)", borderRadius: 16, paddingVertical: 13, alignItems: "center" }}
            >
              <Text style={{ color: "#8EA0BD", fontSize: 15, fontWeight: "900" }}>Cancel</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}
