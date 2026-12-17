import { Alert, Text, TextInput, TouchableOpacity, View } from "react-native";
import { CameraView } from "expo-camera";
import { useEffect, useRef, useState } from "react";
import { WebView } from "react-native-webview";
import { saveCoachAudioSettings } from "./coachAudioStore";
import { speakListenNow } from "./coachAudioEngine";
import { getCamConfig, photosToAiAllowed, saveGymMonitorSettings, saveGymMonitorState } from "./gymMonitorStore";
import { reolinkLogin, reolinkSnap, reolinkLiveHtml } from "../lib/reolinkClient";
import { identifyExerciseFromImage } from "./aiHelper";
import PoseCameraView from "./liveCoach/PoseCameraView";
import { needsSideOnCamera } from "../lib/formFrames";

const AUDIO_MODES = ["muted", "listen_now", "rest_alerts", "safety_only", "full_coach"];
const AUDIO_MODE_LABELS = {
  muted: "Muted",
  listen_now: "Cues only",
  rest_alerts: "Rest alerts",
  safety_only: "Safety only",
  full_coach: "Full coach",
};

function formatSeconds(total) {
  const sec = Math.max(0, Number(total) || 0);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function GymMonitorPanel({
  theme,
  gymMonitorSettings,
  setGymMonitorSettings,
  gymMonitorState,
  setGymMonitorState,
  coachAudioSettings,
  setCoachAudioSettings,
  currentExerciseName,
  restRemaining,
  open,
  onToggleOpen,
  cameraRef,
  cameraReady,
  setCameraReady,
  cameraPermission,
  requestCameraPermission,
  isAnalyzing,
  latestReview,
  monitorPhase,
  autoRestActive,
  autoRestRemaining,
  liveReps = 0,
  livePhaseLabel = "",
  onSnapshotNow,
  sessionExercises,
  onExerciseSwitch,
  onPose,
  poseStatus,
  onPoseStatus,
  poseSetSummary,
  cameraLoad,
  onConfirmCameraLoad,
  onDismissCameraLoad,
  onReviewPhotoConsent,
}) {
  // (hidden-panel check moved below the hooks — returning before them crashes React)

  const CARD    = theme.card;
  const CARD2   = theme.cardInner;
  const BORDER  = theme.border;
  const TEXT    = theme.text;
  const MUTED   = theme.muted;
  const PRIMARY = theme.accent;
  const GREEN   = theme.green;
  const RED     = theme.red;
  const AMBER   = theme.orange;

  const monEnabled    = !!gymMonitorSettings?.enabled;
  const photosOn      = photosToAiAllowed(gymMonitorSettings);
  const cameraSource  = gymMonitorSettings?.cameraSource || "device";
  const isIpCam       = cameraSource === "ip_camera";
  // On-device body tracking unless turned off or the WebView camera itself failed
  const usePoseCamera = gymMonitorSettings?.poseTracking !== false
    && !(poseStatus?.stage === "error" && /^Camera unavailable/i.test(poseStatus?.message || ""));

  // Derive cam config from stored settings
  const camConfig = getCamConfig(gymMonitorSettings);
  const camConfigured = !!(camConfig.baseUrl && camConfig.username && camConfig.password);

  const currentAudioMode = coachAudioSettings?.mode || "listen_now";
  const nextAudioMode = AUDIO_MODES[(AUDIO_MODES.indexOf(currentAudioMode) + 1) % AUDIO_MODES.length];

  // ── Camera setup form drafts ──────────────────────────────────────────────
  const [ipDraft,   setIpDraft]   = useState(gymMonitorSettings?.ipAddress || "");
  const [userDraft, setUserDraft] = useState(gymMonitorSettings?.username  || "");
  const [passDraft, setPassDraft] = useState(gymMonitorSettings?.password  || "");
  const [chanDraft, setChanDraft] = useState(String(gymMonitorSettings?.channel ?? 0));
  const [testing,   setTesting]   = useState(false);
  const [testResult, setTestResult] = useState(null); // null | { ok, msg }
  const [debugOpen, setDebugOpen] = useState(false);

  // ── Camera live state ─────────────────────────────────────────────────────
  const [camToken,  setCamToken]  = useState(null);
  const [camError,  setCamError]  = useState(null);

  // ── Exercise identification ────────────────────────────────────────────────
  const [detectedExercise, setDetectedExercise] = useState(null);
  const [switchSuggestion, setSwitchSuggestion] = useState(null);
  const detectTokenRef     = useRef(null);
  const detectTimer        = useRef(null);
  const detectBusy         = useRef(false);
  const switchConfirmCount = useRef(0);
  const detectFails        = useRef(0);
  const detectAgree        = useRef(0);
  const previewRelogin     = useRef(false);

  // ── Debug state ───────────────────────────────────────────────────────────
  const [lastSnapTime,   setLastSnapTime]   = useState(null);
  const [lastDetectResult, setLastDetectResult] = useState(null);
  const [detectErrorCount, setDetectErrorCount] = useState(0);

  // Sync drafts when settings update asynchronously from parent
  useEffect(() => {
    setIpDraft(gymMonitorSettings?.ipAddress || "");
    setUserDraft(gymMonitorSettings?.username || "");
    setPassDraft(gymMonitorSettings?.password || "");
    setChanDraft(String(gymMonitorSettings?.channel ?? 0));
  }, [gymMonitorSettings?.ipAddress, gymMonitorSettings?.username, gymMonitorSettings?.channel]);

  // Login once when IP cam mode is active and credentials are available
  useEffect(() => {
    if (!isIpCam || !camConfigured) return;
    let cancelled = false;
    reolinkLogin(camConfig)
      .then(t => {
        if (!cancelled) { setCamToken(t); detectTokenRef.current = t; setCamError(null); }
      })
      .catch(e => {
        if (!cancelled) setCamError(e?.message || "Login failed");
      });
    return () => { cancelled = true; };
  }, [isIpCam, camConfig.baseUrl, camConfig.username, camConfig.password]);

  // Exercise identification loop — every 5s while a set is in progress
  useEffect(() => {
    if (!isIpCam || !monEnabled || !photosOn || monitorPhase !== "exercising" || autoRestActive) {
      clearTimeout(detectTimer.current);
      return;
    }
    let cancelled = false;
    async function identify() {
      if (detectBusy.current || cancelled) return;
      detectBusy.current = true;
      try {
        if (!detectTokenRef.current) detectTokenRef.current = await reolinkLogin(camConfig);
        const { base64 } = await reolinkSnap(detectTokenRef.current, camConfig, "detect", { small: true });
        setLastSnapTime(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
        const names = Array.isArray(sessionExercises) ? sessionExercises.map(e => e.name || e) : [];
        const result = await identifyExerciseFromImage({ base64, exerciseNames: names });
        if (!cancelled && result?.exercise && result.confidence !== "low") {
          setDetectedExercise(result);
          setLastDetectResult(result.exercise);
          if (currentExerciseName && result.exercise.toLowerCase() !== currentExerciseName.toLowerCase()) {
            switchConfirmCount.current += 1;
            if (switchConfirmCount.current >= 2) {
              setSwitchSuggestion(result.exercise);
              onExerciseSwitch?.(result.exercise);
              switchConfirmCount.current = 0;
            }
          } else {
            switchConfirmCount.current = 0;
            setSwitchSuggestion(null);
          }
        }
        detectFails.current = 0;
        detectAgree.current = result?.exercise && currentExerciseName && result.exercise.toLowerCase() === currentExerciseName.toLowerCase()
          ? detectAgree.current + 1
          : 0;
      } catch (e) {
        detectFails.current += 1;
        if (e?.message === "auth_expired") {
          detectTokenRef.current = null;
          try { detectTokenRef.current = await reolinkLogin(camConfig); } catch {}
        }
        if (!cancelled) setDetectErrorCount(n => n + 1);
      } finally {
        detectBusy.current = false;
        // Back off when the camera or AI keeps failing, and check less often once the exercise is confirmed
        const delay = detectFails.current
          ? Math.min(30000, 5000 * 2 ** Math.min(detectFails.current, 3))
          : detectAgree.current >= 2 ? 15000 : 5000;
        if (!cancelled) detectTimer.current = setTimeout(identify, delay);
      }
    }
    detectAgree.current = 0;
    identify();
    return () => { cancelled = true; clearTimeout(detectTimer.current); };
  }, [isIpCam, monEnabled, photosOn, monitorPhase, autoRestActive, currentExerciseName]);

  // ── Save camera settings ──────────────────────────────────────────────────
  async function saveCameraSettings() {
    const patch = {
      ipAddress: ipDraft.trim(),
      username:  userDraft.trim(),
      password:  passDraft,
      channel:   Number(chanDraft) || 0,
      cameraSource: "ip_camera",
    };
    const saved = await saveGymMonitorSettings(patch).catch(() => null);
    if (saved) setGymMonitorSettings(saved);
    else setGymMonitorSettings(p => ({ ...(p || {}), ...patch }));
    setCamToken(null);
    detectTokenRef.current = null;
    setTestResult(null);
    setCamError(null);
  }

  // ── Test camera connection ────────────────────────────────────────────────
  async function testConnection() {
    if (testing) return;
    setTesting(true);
    setTestResult(null);
    const cfg = {
      baseUrl:  ipDraft.trim() ? (ipDraft.startsWith("http") ? ipDraft.trim() : `http://${ipDraft.trim()}`) : "",
      username: userDraft.trim(),
      password: passDraft,
      channel:  Number(chanDraft) || 0,
    };
    try {
      const token = await reolinkLogin(cfg);
      await reolinkSnap(token, cfg, "test");
      setTestResult({ ok: true,  msg: "Connected — snapshot successful" });
    } catch (e) {
      setTestResult({ ok: false, msg: e?.message || "Connection failed" });
    } finally {
      setTesting(false);
    }
  }

  // ── Monitor enable/disable ────────────────────────────────────────────────
  const enableMonitor = async () => {
    if (!isIpCam && !cameraPermission?.granted) {
      const result = await requestCameraPermission();
      if (!result?.granted) {
        Alert.alert("Camera needed", "Allow camera access so Kirox can watch your form.");
        return;
      }
    }
    if (isIpCam && !camConfigured) {
      Alert.alert("Camera not set up", "Enter and save your camera settings first.");
      return;
    }
    const next = { ...(gymMonitorSettings || {}), enabled: true, monitoringMode: "listen_now" };
    const saved = await saveGymMonitorSettings(next).catch(() => null);
    if (saved) setGymMonitorSettings(saved);
    else setGymMonitorSettings(p => ({ ...(p || {}), enabled: true }));
    saveGymMonitorState({ status: "watching" })
      .then(s => { if (s) setGymMonitorState(p => ({ ...(p || {}), status: "watching" })); })
      .catch(() => {});
  };

  const disableMonitor = async () => {
    const next = { ...(gymMonitorSettings || {}), enabled: false };
    const saved = await saveGymMonitorSettings(next).catch(() => null);
    if (saved) setGymMonitorSettings(saved);
    else setGymMonitorSettings(p => ({ ...(p || {}), enabled: false }));
    saveGymMonitorState({ status: "idle" })
      .then(s => { if (s) setGymMonitorState(p => ({ ...(p || {}), status: "idle" })); })
      .catch(() => {});
  };

  const headerSubtitle = isAnalyzing
    ? "Analysing your form…"
    : autoRestActive
    ? `Rest · ${formatSeconds(autoRestRemaining)} left`
    : monEnabled && monitorPhase === "exercising"
    ? "Watching — set in progress…"
    : monEnabled
    ? "Watching — waiting for your next set"
    : "Start to get live technique coaching";

  if (gymMonitorSettings?.showPanelInWorkout === false) return null;

  return (
    <View style={{
      backgroundColor: CARD,
      borderWidth: 1,
      borderColor: monEnabled ? PRIMARY + "55" : BORDER,
      borderRadius: 18,
      marginBottom: 14,
      overflow: "hidden",
    }}>
      {/* Header */}
      <TouchableOpacity
        onPress={onToggleOpen}
        style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 14 }}
      >
        <View style={{ flex: 1, paddingRight: 12 }}>
          <Text style={{ color: PRIMARY, fontSize: 11, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.6 }}>
            📹  Video Form Coach
          </Text>
          <Text style={{ color: TEXT, fontSize: 14, fontWeight: "800", marginTop: 2 }}>
            {headerSubtitle}
          </Text>
        </View>
        <Text style={{ color: PRIMARY, fontWeight: "900", fontSize: 13 }}>
          {open ? "Hide ▲" : "Open ▼"}
        </Text>
      </TouchableOpacity>

      {/* Camera stays on while monitoring even when the panel is hidden — hiding it used to switch the camera off mid-set */}
      {(open || monEnabled) && (
        <View>
          {/* ── Camera view (only when monitoring is on) ── */}
          {monEnabled && (
            <View style={[{ position: "relative", backgroundColor: "#000", marginHorizontal: 14, borderRadius: 14, overflow: "hidden", marginBottom: 14 }, !open && { width: 168, alignSelf: "flex-end" }]}>
              {isIpCam ? (
                !camConfigured ? (
                  <View style={{ width: "100%", aspectRatio: 4 / 3, alignItems: "center", justifyContent: "center", padding: 16 }}>
                    <Text style={{ color: AMBER, fontSize: 13, fontWeight: "900", textAlign: "center" }}>
                      Camera not configured — tap "Open ▼" when off to enter settings
                    </Text>
                  </View>
                ) : camError ? (
                  <View style={{ width: "100%", aspectRatio: 4 / 3, alignItems: "center", justifyContent: "center", padding: 16 }}>
                    <Text style={{ color: RED, fontSize: 13, fontWeight: "900", marginBottom: 6 }}>📡  Camera error</Text>
                    <Text style={{ color: AMBER, fontSize: 12, fontWeight: "700", textAlign: "center" }}>{camError}</Text>
                  </View>
                ) : !camToken ? (
                  <View style={{ width: "100%", aspectRatio: 4 / 3, alignItems: "center", justifyContent: "center" }}>
                    <Text style={{ color: PRIMARY, fontSize: 12, fontWeight: "700" }}>Connecting to camera…</Text>
                  </View>
                ) : (
                  <WebView
                    source={{ html: reolinkLiveHtml(camToken, camConfig), baseUrl: camConfig.baseUrl }}
                    style={{ width: "100%", aspectRatio: 4 / 3, backgroundColor: "#000" }}
                    scrollEnabled={false}
                    originWhitelist={["*"]}
                    mixedContentMode="always"
                    javaScriptEnabled={true}
                    onMessage={(ev) => {
                      // The preview's token expired: log in again once and reload it
                      if (ev?.nativeEvent?.data !== "expired" || previewRelogin.current) return;
                      previewRelogin.current = true;
                      reolinkLogin(camConfig)
                        .then(t => { setCamToken(t); detectTokenRef.current = t; setCamError(null); })
                        .catch(err => setCamError(err?.message || "Login failed"))
                        .finally(() => { setTimeout(() => { previewRelogin.current = false; }, 10000); });
                    }}
                  />
                )
              ) : (
                usePoseCamera ? (
                  <PoseCameraView
                    ref={cameraRef}
                    style={{ width: "100%", aspectRatio: 4 / 3 }}
                    facing="back"
                    onCameraReady={() => setCameraReady && setCameraReady(true)}
                    onPose={onPose}
                    onStatus={(st) => {
                      if (st?.stage === "error" && /^Camera unavailable/i.test(st.message || "")) {
                        setCameraReady && setCameraReady(false);
                      }
                      onPoseStatus && onPoseStatus(st);
                    }}
                  />
                ) : (
                  <CameraView
                    ref={cameraRef}
                    style={{ width: "100%", aspectRatio: 4 / 3 }}
                    facing="back"
                    onCameraReady={() => setCameraReady && setCameraReady(true)}
                  />
                )
              )}

              {/* Body tracking status — bottom left while loading / unavailable */}
              {open && !isIpCam && usePoseCamera && poseStatus && poseStatus.stage !== "ready" && poseStatus.stage !== "camera_ready" && (
                <View style={{ position: "absolute", bottom: 8, left: 8, right: 8, backgroundColor: "rgba(0,0,0,0.7)", borderRadius: 10, paddingVertical: 5, paddingHorizontal: 10 }}>
                  <Text style={{ color: poseStatus.stage === "error" ? AMBER : PRIMARY, fontSize: 11, fontWeight: "800" }} numberOfLines={2}>
                    {poseStatus.stage === "error"
                      ? `Body tracking off — using photo checks. ${poseStatus.message || ""}`
                      : poseStatus.message || "Loading body tracking…"}
                  </Text>
                </View>
              )}

              {/* Hinges only count side-on: from the front the hip angle barely changes */}
              {open && !isIpCam && monitorPhase !== "exercising" && needsSideOnCamera(currentExerciseName)
                && (!usePoseCamera || !poseStatus || poseStatus.stage === "ready" || poseStatus.stage === "camera_ready") && (
                <View style={{ position: "absolute", bottom: 8, left: 8, right: 8, backgroundColor: "rgba(0,0,0,0.75)", borderRadius: 10, paddingVertical: 6, paddingHorizontal: 10 }}>
                  <Text style={{ color: AMBER, fontSize: 12, fontWeight: "800" }} numberOfLines={2}>
                    Film this one side-on: phone about hip height, 2 to 3 m away, whole body in view.
                  </Text>
                </View>
              )}

              {/* Phase indicator — top left */}
              {!isAnalyzing && (
                <View style={{
                  position: "absolute", top: 10, left: 10,
                  backgroundColor: monitorPhase === "exercising" ? GREEN + "DD" : autoRestActive ? AMBER + "DD" : "rgba(0,0,0,0.55)",
                  paddingVertical: 4, paddingHorizontal: 10, borderRadius: 20,
                }}>
                  <Text style={{ color: "#000", fontSize: 12, fontWeight: "900" }}>
                    {monitorPhase === "exercising"
                      ? `● SET · ${Number(liveReps) || gymMonitorState?.liveReps || 0} reps`
                      : autoRestActive
                      ? `⏱ REST ${formatSeconds(autoRestRemaining)}`
                      : "● WATCHING"}
                  </Text>
                </View>
              )}

              {/* Live rep phase — top center when set active */}
              {open && !isAnalyzing && monitorPhase === "exercising" && !!(livePhaseLabel || gymMonitorState?.livePhase) && (
                <View style={{
                  position: "absolute", top: 10, alignSelf: "center", left: "35%", right: "35%",
                  backgroundColor: "rgba(0,0,0,0.65)",
                  paddingVertical: 4, paddingHorizontal: 8, borderRadius: 12, alignItems: "center",
                }}>
                  <Text style={{ color: GREEN, fontSize: 11, fontWeight: "900" }} numberOfLines={1}>
                    {livePhaseLabel || gymMonitorState?.livePhase || "Ready"}
                  </Text>
                </View>
              )}

              {/* Analysing overlay */}
              {isAnalyzing && (
                <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.65)", alignItems: "center", justifyContent: "center" }}>
                  <Text style={{ color: PRIMARY, fontSize: 16, fontWeight: "900" }}>Analysing form…</Text>
                </View>
              )}

              {/* Latest cue — bottom */}
              {open && !isAnalyzing && gymMonitorState?.lastCue ? (
                <View style={{ position: "absolute", bottom: 0, left: 0, right: 0, backgroundColor: "rgba(0,0,0,0.72)", padding: 10 }}>
                  <Text style={{ color: TEXT, fontSize: 13, fontWeight: "700" }} numberOfLines={2}>{gymMonitorState.lastCue}</Text>
                </View>
              ) : null}

              {/* Snapshot now */}
              {open && !isAnalyzing && !!onSnapshotNow && cameraReady && (
                <TouchableOpacity
                  onPress={onSnapshotNow}
                  style={{ position: "absolute", top: 10, right: 10, backgroundColor: PRIMARY + "DD", paddingVertical: 6, paddingHorizontal: 12, borderRadius: 20 }}
                >
                  <Text style={{ color: "#000", fontSize: 12, fontWeight: "900" }}>Check form now</Text>
                </TouchableOpacity>
              )}

              {/* Ki sees overlay — bottom right */}
              {open && !!detectedExercise && !isAnalyzing && (
                <View style={{
                  position: "absolute", bottom: gymMonitorState?.lastCue ? 52 : 8, right: 8,
                  backgroundColor: "rgba(0,0,0,0.75)", borderRadius: 10, paddingVertical: 5, paddingHorizontal: 10, maxWidth: "60%",
                }}>
                  <Text style={{ color: PRIMARY, fontSize: 10, fontWeight: "900" }}>Ki sees: {detectedExercise.exercise}</Text>
                  {!!detectedExercise.formNote && (
                    <Text style={{ color: AMBER, fontSize: 10, fontWeight: "700", marginTop: 2 }} numberOfLines={2}>{detectedExercise.formNote}</Text>
                  )}
                </View>
              )}

              {/* Exercise switch banner */}
              {open && !!switchSuggestion && (
                <View style={{
                  position: "absolute", top: 44, left: 8, right: 8,
                  backgroundColor: AMBER + "EE", borderRadius: 10, paddingVertical: 7, paddingHorizontal: 12,
                  flexDirection: "row", alignItems: "center", justifyContent: "space-between",
                }}>
                  <Text style={{ color: "#000", fontSize: 12, fontWeight: "900", flex: 1 }}>Switched to {switchSuggestion}?</Text>
                  <TouchableOpacity onPress={() => setSwitchSuggestion(null)} style={{ marginLeft: 8 }}>
                    <Text style={{ color: "#000", fontSize: 12, fontWeight: "900" }}>✕</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          )}

          {open && (
          <View style={{ padding: 14, paddingTop: 0, gap: 10 }}>

            {/* ── Camera weight read ── */}
            {monEnabled && !!cameraLoad?.weightKg && (
              <View style={{ backgroundColor: CARD2, borderWidth: 1, borderColor: cameraLoad.autoAccept ? GREEN + "77" : AMBER + "99", borderRadius: 12, padding: 12, gap: 8 }}>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                  <Text style={{ color: TEXT, fontSize: 14, fontWeight: "900", flex: 1 }}>
                    {cameraLoad.autoAccept
                      ? `⚖️  ${cameraLoad.weightKg} kg read from camera ✓`
                      : `⚖️  Camera reads ${cameraLoad.weightKg} kg — is that right?`}
                  </Text>
                  <TouchableOpacity onPress={onDismissCameraLoad} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                    <Text style={{ color: MUTED, fontSize: 14, fontWeight: "900" }}>✕</Text>
                  </TouchableOpacity>
                </View>
                {!!cameraLoad.evidence && (
                  <Text style={{ color: MUTED, fontSize: 12, fontWeight: "600" }} numberOfLines={2}>
                    {cameraLoad.evidence}{cameraLoad.confidence ? ` · ${cameraLoad.confidence} confidence` : ""}
                  </Text>
                )}
                {!cameraLoad.autoAccept && (
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    <TouchableOpacity
                      onPress={() => onConfirmCameraLoad && onConfirmCameraLoad(cameraLoad.weightKg)}
                      style={{ flex: 1, backgroundColor: PRIMARY, borderRadius: 10, paddingVertical: 9, alignItems: "center" }}
                    >
                      <Text style={{ color: "#000", fontSize: 13, fontWeight: "900" }}>Use {cameraLoad.weightKg} kg</Text>
                    </TouchableOpacity>
                    {!!cameraLoad.plannedWeightKg && cameraLoad.plannedWeightKg !== cameraLoad.weightKg && (
                      <TouchableOpacity
                        onPress={() => onConfirmCameraLoad && onConfirmCameraLoad(cameraLoad.plannedWeightKg)}
                        style={{ flex: 1, borderWidth: 1, borderColor: BORDER, borderRadius: 10, paddingVertical: 9, alignItems: "center" }}
                      >
                        <Text style={{ color: TEXT, fontSize: 13, fontWeight: "800" }}>{`It's ${cameraLoad.plannedWeightKg} kg (plan)`}</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                )}
              </View>
            )}

            {/* ── Last set from body tracking ── */}
            {monEnabled && !!poseSetSummary?.reps && monitorPhase !== "exercising" && (
              <View style={{ backgroundColor: CARD2, borderWidth: 1, borderColor: BORDER, borderRadius: 12, padding: 12 }}>
                <Text style={{ color: PRIMARY, fontSize: 11, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.5 }}>
                  Last set · {poseSetSummary.exerciseName || "tracked"}
                </Text>
                <Text style={{ color: TEXT, fontSize: 14, fontWeight: "800", marginTop: 4 }}>
                  {poseSetSummary.reps} reps · {poseSetSummary.avgRom}° range
                  {poseSetSummary.rpe ? ` · about RPE ${poseSetSummary.rpe}` : ""}
                  {poseSetSummary.partialReps ? ` · ${poseSetSummary.partialReps} partial` : ""}
                </Text>
                {(poseSetSummary.slowdown >= 1.3 || poseSetSummary.romDrop >= 20) && (
                  <Text style={{ color: AMBER, fontSize: 12, fontWeight: "700", marginTop: 4 }}>
                    {poseSetSummary.slowdown >= 1.3 ? `Last rep ${Math.round((poseSetSummary.slowdown - 1) * 100)}% slower than the first — close to failure. ` : ""}
                    {poseSetSummary.romDrop >= 20 ? `Depth dropped ${poseSetSummary.romDrop}% by the end.` : ""}
                  </Text>
                )}
              </View>
            )}

            {/* ── OFF state ── */}
            {!monEnabled && (
              <View style={{ gap: 10 }}>
                {/* Source selector */}
                <View style={{ flexDirection: "row", gap: 8 }}>
                  {[
                    { value: "device",    label: "📱 Phone camera" },
                    { value: "ip_camera", label: "📡 IP / CCTV camera" },
                  ].map(opt => (
                    <TouchableOpacity
                      key={opt.value}
                      style={{
                        flex: 1, paddingVertical: 10, borderRadius: 12, borderWidth: 2,
                        borderColor: cameraSource === opt.value ? PRIMARY : BORDER,
                        backgroundColor: cameraSource === opt.value ? PRIMARY + "18" : CARD2,
                        alignItems: "center",
                      }}
                      onPress={async () => {
                        const saved = await saveGymMonitorSettings({ cameraSource: opt.value }).catch(() => null);
                        if (saved) setGymMonitorSettings(saved);
                        else setGymMonitorSettings(p => ({ ...(p || {}), cameraSource: opt.value }));
                      }}
                    >
                      <Text style={{ color: cameraSource === opt.value ? PRIMARY : MUTED, fontWeight: "900", fontSize: 12, textAlign: "center" }}>
                        {opt.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                {/* ── Camera setup form ── */}
                {isIpCam && (
                  <View style={{ gap: 8 }}>
                    <Text style={{ color: MUTED, fontSize: 11, fontWeight: "800" }}>CAMERA SETTINGS</Text>

                    {/* IP Address */}
                    <View>
                      <Text style={{ color: MUTED, fontSize: 10, fontWeight: "800", marginBottom: 4 }}>IP ADDRESS</Text>
                      <TextInput
                        value={ipDraft}
                        onChangeText={setIpDraft}
                        placeholder="192.168.1.76"
                        placeholderTextColor={MUTED + "88"}
                        autoCapitalize="none"
                        autoCorrect={false}
                        keyboardType="url"
                        style={{ color: TEXT, backgroundColor: CARD2, borderRadius: 10, borderWidth: 1, borderColor: BORDER, paddingHorizontal: 12, paddingVertical: 10, fontSize: 13, fontWeight: "700" }}
                      />
                    </View>

                    {/* Username */}
                    <View>
                      <Text style={{ color: MUTED, fontSize: 10, fontWeight: "800", marginBottom: 4 }}>USERNAME</Text>
                      <TextInput
                        value={userDraft}
                        onChangeText={setUserDraft}
                        placeholder="admin"
                        placeholderTextColor={MUTED + "88"}
                        autoCapitalize="none"
                        autoCorrect={false}
                        style={{ color: TEXT, backgroundColor: CARD2, borderRadius: 10, borderWidth: 1, borderColor: BORDER, paddingHorizontal: 12, paddingVertical: 10, fontSize: 13, fontWeight: "700" }}
                      />
                    </View>

                    {/* Password */}
                    <View>
                      <Text style={{ color: MUTED, fontSize: 10, fontWeight: "800", marginBottom: 4 }}>PASSWORD</Text>
                      <TextInput
                        value={passDraft}
                        onChangeText={setPassDraft}
                        placeholder="••••••••"
                        placeholderTextColor={MUTED + "88"}
                        secureTextEntry
                        autoCapitalize="none"
                        autoCorrect={false}
                        style={{ color: TEXT, backgroundColor: CARD2, borderRadius: 10, borderWidth: 1, borderColor: BORDER, paddingHorizontal: 12, paddingVertical: 10, fontSize: 13, fontWeight: "700" }}
                      />
                    </View>

                    {/* Channel */}
                    <View>
                      <Text style={{ color: MUTED, fontSize: 10, fontWeight: "800", marginBottom: 4 }}>CHANNEL (default 0)</Text>
                      <TextInput
                        value={chanDraft}
                        onChangeText={setChanDraft}
                        placeholder="0"
                        placeholderTextColor={MUTED + "88"}
                        keyboardType="number-pad"
                        style={{ color: TEXT, backgroundColor: CARD2, borderRadius: 10, borderWidth: 1, borderColor: BORDER, paddingHorizontal: 12, paddingVertical: 10, fontSize: 13, fontWeight: "700" }}
                      />
                    </View>

                    {/* Save + Test row */}
                    <View style={{ flexDirection: "row", gap: 8 }}>
                      <TouchableOpacity
                        style={{ flex: 1, paddingVertical: 11, borderRadius: 12, backgroundColor: PRIMARY + "18", borderWidth: 1.5, borderColor: PRIMARY + "66", alignItems: "center" }}
                        onPress={saveCameraSettings}
                      >
                        <Text style={{ color: PRIMARY, fontWeight: "900", fontSize: 13 }}>Save Camera</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={{ flex: 1, paddingVertical: 11, borderRadius: 12, backgroundColor: CARD2, borderWidth: 1, borderColor: BORDER, alignItems: "center", opacity: testing ? 0.6 : 1 }}
                        onPress={testConnection}
                        disabled={testing}
                      >
                        <Text style={{ color: TEXT, fontWeight: "900", fontSize: 13 }}>
                          {testing ? "Testing…" : "Test Connection"}
                        </Text>
                      </TouchableOpacity>
                    </View>

                    {/* Test result */}
                    {testResult && (
                      <View style={{ backgroundColor: testResult.ok ? GREEN + "18" : RED + "18", borderWidth: 1, borderColor: testResult.ok ? GREEN + "55" : RED + "55", borderRadius: 10, padding: 10 }}>
                        <Text style={{ color: testResult.ok ? GREEN : RED, fontWeight: "900", fontSize: 13 }}>
                          {testResult.ok ? "✓ " : "✗ "}{testResult.msg}
                        </Text>
                      </View>
                    )}

                    {camConfigured && (
                      <Text style={{ color: GREEN, fontSize: 11, fontWeight: "700" }}>
                        ✓ Camera configured — {gymMonitorSettings?.ipAddress}
                      </Text>
                    )}
                  </View>
                )}

                {/* Start watching button */}
                <TouchableOpacity
                  style={{ paddingVertical: 18, borderRadius: 14, backgroundColor: PRIMARY + "18", borderWidth: 2, borderColor: PRIMARY + "88", alignItems: "center" }}
                  onPress={enableMonitor}
                >
                  <Text style={{ color: PRIMARY, fontSize: 17, fontWeight: "900" }}>▶  Start watching</Text>
                  <Text style={{ color: MUTED, fontSize: 13, marginTop: 4, textAlign: "center", paddingHorizontal: 16 }}>
                    {isIpCam ? "Kirox watches your CCTV camera and coaches after each set" : "Place phone/tablet facing you · Kirox coaches after each set"}
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            {/* ── ON state — form review ── */}
            {monEnabled && !!latestReview && (() => {
              const scoreColor = latestReview.score >= 8 ? GREEN : latestReview.score >= 6 ? AMBER : RED;
              return (
                <View style={{ backgroundColor: CARD2, borderRadius: 14, borderWidth: 1, borderColor: scoreColor + "55", padding: 14 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                    <View>
                      <Text style={{ color: scoreColor, fontSize: 11, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.6 }}>Form check</Text>
                      {!!currentExerciseName && (
                        <Text style={{ color: scoreColor, fontSize: 10, fontWeight: "700", opacity: 0.7, marginTop: 1 }}>{currentExerciseName}</Text>
                      )}
                    </View>
                    <View style={{ alignItems: "flex-end", gap: 2 }}>
                      <Text style={{ color: scoreColor, fontSize: 24, fontWeight: "900" }}>{latestReview.score}/10</Text>
                      {latestReview.repCount != null && (
                        <Text style={{ color: MUTED, fontSize: 11, fontWeight: "800" }}>~{latestReview.repCount} reps</Text>
                      )}
                    </View>
                  </View>
                  <Text style={{ color: TEXT, fontSize: 14, fontWeight: "700", lineHeight: 20 }}>{latestReview.overall}</Text>
                  {latestReview.corrections?.length > 0 && (
                    <View style={{ marginTop: 8 }}>
                      {latestReview.corrections.map((c, i) => (
                        <Text key={i} style={{ color: AMBER, fontSize: 13, fontWeight: "700", marginTop: 4 }}>→ {c}</Text>
                      ))}
                    </View>
                  )}
                  {!!latestReview.nextSetCue && (
                    <View style={{ marginTop: 10, backgroundColor: AMBER + "1A", borderRadius: 10, borderWidth: 1, borderColor: AMBER + "55", padding: 10 }}>
                      <Text style={{ color: AMBER, fontSize: 10, fontWeight: "900", textTransform: "uppercase", letterSpacing: 1, marginBottom: 4 }}>Focus next set</Text>
                      <Text style={{ color: TEXT, fontSize: 14, fontWeight: "800" }}>{latestReview.nextSetCue}</Text>
                    </View>
                  )}
                  {!!latestReview.tempoNote && (
                    <Text style={{ color: MUTED, fontSize: 12, fontWeight: "700", marginTop: 8 }}>Tempo: {latestReview.tempoNote}</Text>
                  )}
                  {latestReview.safetyFlag && (
                    <Text style={{ color: RED, fontSize: 13, fontWeight: "900", marginTop: 8 }}>⚠ Safety concern noted</Text>
                  )}
                </View>
              );
            })()}

            {/* ── ON state — live phase status ── */}
            {monEnabled && !isAnalyzing && (
              <View style={{ padding: 12, backgroundColor: CARD2, borderRadius: 12, alignItems: "center", borderWidth: 1, borderColor: monitorPhase === "exercising" ? GREEN + "55" : autoRestActive ? AMBER + "55" : BORDER }}>
                {monitorPhase === "exercising" ? (
                  <>
                    <Text style={{ color: GREEN, fontSize: 22, fontWeight: "900", textAlign: "center" }}>
                      {Number(liveReps) || gymMonitorState?.liveReps || 0}
                      <Text style={{ fontSize: 14, color: MUTED }}> reps</Text>
                    </Text>
                    <Text style={{ color: GREEN, fontSize: 13, fontWeight: "800", marginTop: 4, textAlign: "center" }}>
                      {livePhaseLabel || gymMonitorState?.livePhase || "Watching movement"}
                    </Text>
                    <Text style={{ color: MUTED, fontSize: 11, marginTop: 4, textAlign: "center" }}>
                      Live rep engine · lower → bottom → drive → lockout
                    </Text>
                  </>
                ) : autoRestActive ? (
                  <>
                    <Text style={{ color: AMBER, fontSize: 18, fontWeight: "900" }}>Rest · {formatSeconds(autoRestRemaining)}</Text>
                    {(Number(liveReps) > 0 || gymMonitorState?.liveReps > 0) && (
                      <Text style={{ color: MUTED, fontSize: 12, marginTop: 4 }}>
                        Last live count: {Number(liveReps) || gymMonitorState?.liveReps || 0} reps
                      </Text>
                    )}
                    <Text style={{ color: MUTED, fontSize: 12, marginTop: 4 }}>Kirox will alert you when ready for next set</Text>
                  </>
                ) : (
                  <Text style={{ color: MUTED, fontSize: 13, fontWeight: "700", textAlign: "center", lineHeight: 20 }}>
                    {latestReview ? "Set complete — do your next set when ready" : "Camera watching — start your first set"}
                  </Text>
                )}
              </View>
            )}

            {/* Last set + rest info */}
            {(gymMonitorState?.lastSetText || restRemaining > 0) && (
              <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                {gymMonitorState?.lastSetText ? (
                  <Text style={{ color: MUTED, fontSize: 12 }}>Last set: <Text style={{ color: TEXT, fontWeight: "800" }}>{gymMonitorState.lastSetText}</Text></Text>
                ) : <View />}
                {restRemaining > 0 ? (
                  <Text style={{ color: PRIMARY, fontSize: 12, fontWeight: "900" }}>Rest {formatSeconds(restRemaining)}</Text>
                ) : null}
              </View>
            )}

            {/* ── Controls row (when monitoring on) ── */}
            {monEnabled && (
              <View style={{ flexDirection: "row", gap: 8 }}>
                <TouchableOpacity
                  style={{ flex: 1, paddingVertical: 10, backgroundColor: RED + "18", borderRadius: 12, borderWidth: 1, borderColor: RED + "55", alignItems: "center" }}
                  onPress={disableMonitor}
                >
                  <Text style={{ color: RED, fontWeight: "900", fontSize: 13 }}>Stop</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={{ flex: 1, paddingVertical: 10, backgroundColor: CARD2, borderRadius: 12, borderWidth: 1, borderColor: BORDER, alignItems: "center" }}
                  onPress={() => {
                    speakListenNow({
                      exerciseName: gymMonitorState?.currentExerciseName || currentExerciseName || "",
                      lastSetText: gymMonitorState?.lastSetText || "",
                      cue: gymMonitorState?.lastCue || "",
                      restRemaining,
                    }).catch(() => {});
                  }}
                >
                  <Text style={{ color: TEXT, fontWeight: "900", fontSize: 13 }}>🔊 Listen</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={{ flex: 1, paddingVertical: 10, backgroundColor: CARD2, borderRadius: 12, borderWidth: 1, borderColor: BORDER, alignItems: "center" }}
                  onPress={async () => {
                    const saved = await saveCoachAudioSettings({ mode: nextAudioMode }).catch(() => null);
                    if (saved) setCoachAudioSettings(saved);
                    else setCoachAudioSettings(p => ({ ...(p || {}), mode: nextAudioMode }));
                  }}
                >
                  <Text style={{ color: MUTED, fontSize: 10, fontWeight: "800" }}>Audio</Text>
                  <Text style={{ color: TEXT, fontWeight: "900", fontSize: 11 }}>{AUDIO_MODE_LABELS[currentAudioMode]}</Text>
                </TouchableOpacity>
              </View>
            )}

            {/* ── Photos to the AI (asked once on the consent screen) ── */}
            <TouchableOpacity
              style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10, paddingHorizontal: 12, backgroundColor: CARD2, borderRadius: 12, borderWidth: 1, borderColor: !photosOn && isIpCam ? AMBER + "88" : BORDER }}
              onPress={async () => {
                if (!photosOn) {
                  onReviewPhotoConsent?.();
                  return;
                }
                const patch = { photoConsent: "no", photoConsentAt: new Date().toISOString() };
                const saved = await saveGymMonitorSettings(patch).catch(() => null);
                if (saved) setGymMonitorSettings(saved);
                else setGymMonitorSettings(p => ({ ...(p || {}), ...patch }));
              }}
              activeOpacity={0.85}
            >
              <View style={{ flex: 1 }}>
                <Text style={{ color: TEXT, fontSize: 12, fontWeight: "900" }}>Photos to the AI: {photosOn ? "on" : "off"}</Text>
                <Text style={{ color: !photosOn && isIpCam ? AMBER : MUTED, fontSize: 11, fontWeight: "700", marginTop: 2 }}>
                  {photosOn
                    ? "Form checks and weight reads use photos from your sets."
                    : isIpCam
                      ? "The IP camera can't follow your sets without this. The phone camera counts reps on the phone."
                      : "Reps are counted on the phone. No form checks or weight reads."}
                </Text>
              </View>
              <Text style={{ color: PRIMARY, fontSize: 12, fontWeight: "900" }}>{photosOn ? "Turn off" : "Review"}</Text>
            </TouchableOpacity>

            {/* ── Debug panel ── */}
            <TouchableOpacity onPress={() => setDebugOpen(o => !o)} style={{ paddingVertical: 6 }}>
              <Text style={{ color: MUTED, fontSize: 10, fontWeight: "800", letterSpacing: 0.6 }}>
                {debugOpen ? "▲ HIDE DEBUG" : "▼ DEBUG"}
              </Text>
            </TouchableOpacity>
            {debugOpen && (
              <View style={{ backgroundColor: CARD2, borderRadius: 10, borderWidth: 1, borderColor: BORDER, padding: 10, gap: 4 }}>
                {[
                  ["Camera source",    cameraSource],
                  ["Configured",       camConfigured ? "yes" : "no — enter settings above"],
                  ["Connected",        camToken ? "yes" : camError || "no"],
                  ["Last snap",        lastSnapTime || "—"],
                  ["Last detection",   lastDetectResult || "—"],
                  ["Phase",            monitorPhase || "idle"],
                  ["Switch confirms",  String(switchConfirmCount.current)],
                  ["Last cue",         gymMonitorState?.lastCue || "—"],
                  ["Detect errors",    String(detectErrorCount)],
                ].map(([k, v]) => (
                  <View key={k} style={{ flexDirection: "row", justifyContent: "space-between" }}>
                    <Text style={{ color: MUTED, fontSize: 11 }}>{k}</Text>
                    <Text style={{ color: TEXT, fontSize: 11, fontWeight: "700", maxWidth: "60%", textAlign: "right" }} numberOfLines={1}>{String(v)}</Text>
                  </View>
                ))}
              </View>
            )}
          </View>
          )}
        </View>
      )}
    </View>
  );
}
