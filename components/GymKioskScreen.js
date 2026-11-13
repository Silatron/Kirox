import * as FileSystem from "expo-file-system/legacy";
import * as KeepAwake from "expo-keep-awake";
import { useRouter } from "expo-router";
import * as Speech from "expo-speech";
import { useEffect, useRef, useState } from "react";
import { Animated, Modal, ScrollView, Text, TextInput, TouchableOpacity, View } from "react-native";
import { WebView } from "react-native-webview";
import {
    clearMemberFace, createGymMember, deleteGymMember,
    getTimeGreeting, loadGymMembers, readMemberPhotoBase64, setMemberFace, syncCloudMembers, updateGymMember,
} from "../lib/gymMembersStore";
import { createGym, loadGymFaceMembers, loadMyOwnedGym } from "../lib/gymCheckInStore";
import { reolinkLiveHtml, reolinkLogin, reolinkSnap } from "../lib/reolinkClient";
import BodyScanCaptureModal from "./BodyScanCaptureModal";
import FaceEngineView from "./faceId/FaceEngineView";
import { addDescriptor, createMatchVoter, matchFace, memberDescriptors, pickEnrolmentFace } from "./faceId/faceMatcher";
import { getCamConfig, loadGymMonitorSettings } from "./gymMonitorStore";
import {
    formatDateKey,
    loadActiveWorkout,
    loadPlannerTasks, loadWorkoutPlan,
    saveActiveWorkout,
    startActiveWorkoutFromPlannerTask,
} from "./workoutStore";

let ExpoSpeechRecognitionModule = {
  stop: () => {},
  start: () => {},
  requestPermissionsAsync: async () => ({ granted: false }),
};
let useSpeechRecognitionEvent = (_event, _handler) => { useEffect(() => {}, []); };
try {
  const sr = require("expo-speech-recognition");
  if (sr.ExpoSpeechRecognitionModule) ExpoSpeechRecognitionModule = sr.ExpoSpeechRecognitionModule;
  if (typeof sr.useSpeechRecognitionEvent === "function") useSpeechRecognitionEvent = sr.useSpeechRecognitionEvent;
} catch (_) {}

const BG     = "#050509";
const CARD   = "#091427";
const CARD2  = "#0D1A31";
const BORDER = "rgba(148,163,184,0.12)";
const TEXT   = "#EAF2FF";
const MUTED  = "#8EA0BD";
const ACCENT = "#60A5FA";
const GREEN  = "#22C55E";
const AMBER  = "#FB923C";

const SCAN_INTERVAL_BURST = 2000;  // first ~20s after someone might have entered
const SCAN_INTERVAL_IDLE  = 7000;  // back-off once nobody detected for a while
const GREETING_DISMISS_MS = 60000;

// ─── helpers ─────────────────────────────────────────────────────────────────

async function getTodayPlanInfo() {
  try {
    const todayKey = formatDateKey(new Date());
    const [tasks, plan] = await Promise.all([loadPlannerTasks(), loadWorkoutPlan()]);

    // Try planner first — this respects the scheduled day
    const task = (tasks || []).find(t => t.dateKey === todayKey && t.source === "plan_auto");
    if (task) {
      const session = plan?.sessions?.find(s =>
        s.id === task.sessionId || s.label === task.title
      );
      return { task, session, isScheduled: true };
    }

    // Fallback: match plan session by weekday
    const today = new Date();
    const jsWeekday = today.getDay(); // app convention: 0=Sun ... 6=Sat
    const legacyAiWeekday = (jsWeekday + 6) % 7; // old prompt briefly used 0=Mon ... 6=Sun
    const session =
      plan?.sessions?.find(s => s.weekday === jsWeekday) ||
      plan?.sessions?.find(s => s.weekday === legacyAiWeekday);
    if (session) return { task: null, session, isScheduled: false };

    return { task: null, session: null, isScheduled: false };
  } catch {
    return { task: null, session: null, isScheduled: false };
  }
}

async function attachAthleteToActiveWorkout(member) {
  if (!member) return;
  const active = await loadActiveWorkout().catch(() => null);
  if (!active) return;
  const next = {
    ...active,
    athlete: {
      memberId: member.id || "",
      name: member.name || "",
      supabaseUserId: member.supabaseUserId || null,
    },
  };
  await saveActiveWorkout(next).catch(() => {});
}

function estimateSessionMinutes(session) {
  const exercises = Array.isArray(session?.exercises) ? session.exercises : [];
  if (!exercises.length) return 0;
  const totalSeconds = exercises.reduce((sum, exercise) => {
    const sets = Array.isArray(exercise?.sets) ? exercise.sets : [];
    const setSeconds = sets.reduce((setSum, setLike) => setSum + 45 + (Number(setLike?.rest) || 75), 0);
    return sum + setSeconds + 90;
  }, 8 * 60);
  return Math.max(20, Math.round(totalSeconds / 60 / 5) * 5);
}

function buildVoiceGreeting(memberName, session) {
  const time = getTimeGreeting();
  if (!session) return `Good ${time}, ${memberName}. No workout scheduled today. Enjoy your recovery.`;
  const sessionTitle = (session.label || "Workout").replace(/\s+/g, " ").trim();
  const minutes = estimateSessionMinutes(session);
  return `Good ${time}, ${memberName}. Today is ${sessionTitle}, scheduled for ${minutes} minutes. Say Kirox begin when you are ready. I will watch movement, log reps, and coach your form.`;
}

// ─── Pulsing dot ─────────────────────────────────────────────────────────────
function PulseDot({ active }) {
  const anim = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!active) { anim.setValue(1); return; }
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(anim, { toValue: 0.2, duration: 900, useNativeDriver: true }),
      Animated.timing(anim, { toValue: 1, duration: 900, useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [active]);
  return <Animated.View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: active ? GREEN : MUTED, opacity: anim }} />;
}

// ─── Member setup modal ───────────────────────────────────────────────────────
function MemberSetupModal({ visible, member, describeImage, describeFrame, onSave, onDelete, onClose }) {
  const [name, setName] = useState("");
  const [descriptors, setDescriptors] = useState([]);
  const [consent, setConsent] = useState(false);
  const [captureVisible, setCaptureVisible] = useState(false);
  const [faceBusy, setFaceBusy] = useState(false);
  const [faceError, setFaceError] = useState("");

  useEffect(() => {
    if (!visible) return;
    setName(member?.name || "");
    setDescriptors(memberDescriptors(member));
    setConsent(!!member?.faceConsentAt);
    setFaceError("");
  }, [visible, member]);

  // Turn the captured photo into a face code on the device, then forget the photo
  async function handleCapture(uri) {
    setCaptureVisible(false);
    setFaceError("");
    setFaceBusy(true);
    try {
      const base64 = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
      const faces = await describeImage(base64);
      const pick = pickEnrolmentFace(faces);
      if (pick.error) setFaceError(pick.error);
      else setDescriptors((prev) => addDescriptor(prev, pick.face.descriptor));
    } catch (e) {
      setFaceError(e?.message || "Couldn't read that photo. Try again.");
    } finally {
      FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
      setFaceBusy(false);
    }
  }

  // Kiosk camera mode: read the face straight from the tablet camera (it's already running)
  async function captureFromKioskCamera() {
    setFaceError("");
    setFaceBusy(true);
    try {
      const pick = pickEnrolmentFace(await describeFrame());
      if (pick.error) setFaceError(pick.error);
      else setDescriptors((prev) => addDescriptor(prev, pick.face.descriptor));
    } catch (e) {
      setFaceError(e?.message || "Couldn't read a face. Try again.");
    } finally {
      setFaceBusy(false);
    }
  }

  const faceCount = descriptors.length;
  const canSave = !!name.trim() && !faceBusy && (faceCount === 0 || consent);

  return (
    <Modal visible={visible} animationType="slide">
      <View style={{ flex: 1, backgroundColor: BG }}>
        <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 60, gap: 16 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={{ color: TEXT, fontSize: 22, fontWeight: "900" }}>{member ? "Edit Member" : "Register Member"}</Text>
            <TouchableOpacity onPress={onClose}><Text style={{ color: MUTED, fontSize: 18, fontWeight: "900" }}>✕</Text></TouchableOpacity>
          </View>

          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="First name (e.g. Steve)"
            placeholderTextColor={MUTED}
            style={{ backgroundColor: CARD, borderWidth: 1, borderColor: BORDER, borderRadius: 14, padding: 14, color: TEXT, fontSize: 16, fontWeight: "700" }}
          />

          <View style={{ backgroundColor: CARD, borderWidth: 1, borderColor: BORDER, borderRadius: 18, padding: 16, gap: 10 }}>
            <Text style={{ color: MUTED, fontSize: 11, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.6 }}>Face check-in (optional)</Text>
            <Text style={{ color: faceCount ? GREEN : MUTED, fontSize: 13, fontWeight: "700" }}>
              {faceCount
                ? `${faceCount} face code${faceCount === 1 ? "" : "s"} saved${consent ? "" : " — tick the consent box to save"}`
                : "Not set up — this member checks in another way"}
            </Text>
            <Text style={{ color: MUTED, fontSize: 12, lineHeight: 18 }}>
              {describeFrame
                ? "Have the member face the kiosk camera, then tap the button. "
                : ""}Each photo is turned into a face code on this device and then deleted — no photos are stored or sent anywhere. Add 2–3 from slightly different angles for the best results.
            </Text>
            {!!faceError && (
              <Text style={{ color: AMBER, fontSize: 12, fontWeight: "700" }}>{faceError}</Text>
            )}
            <TouchableOpacity
              style={{ backgroundColor: CARD2, borderWidth: 1, borderColor: BORDER, borderRadius: 12, paddingVertical: 12, alignItems: "center", opacity: faceBusy ? 0.6 : 1 }}
              onPress={() => (describeFrame ? captureFromKioskCamera() : setCaptureVisible(true))}
              disabled={faceBusy}
            >
              <Text style={{ color: ACCENT, fontSize: 14, fontWeight: "900" }}>
                {faceBusy ? "Reading face…" : faceCount ? "Add Another Photo" : "Take Face Photo"}
              </Text>
            </TouchableOpacity>
            {faceCount > 0 && (
              <>
                <TouchableOpacity
                  onPress={() => setConsent((c) => !c)}
                  style={{ flexDirection: "row", alignItems: "flex-start", gap: 10, paddingVertical: 4 }}
                >
                  <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: consent ? GREEN : MUTED, backgroundColor: consent ? GREEN : "transparent", alignItems: "center", justifyContent: "center", marginTop: 1 }}>
                    {consent && <Text style={{ color: "#000", fontSize: 13, fontWeight: "900" }}>✓</Text>}
                  </View>
                  <Text style={{ color: TEXT, fontSize: 13, lineHeight: 19, flex: 1 }}>
                    {(name.trim() || "This member") + " agrees to be recognised by face when entering the gym, and knows they can check in another way or have their face data removed at any time."}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => { setDescriptors([]); setConsent(false); }}>
                  <Text style={{ color: "#EF4444", fontSize: 13, fontWeight: "800" }}>Remove face data</Text>
                </TouchableOpacity>
              </>
            )}
          </View>

          <TouchableOpacity
            style={{ backgroundColor: ACCENT, borderRadius: 16, paddingVertical: 15, alignItems: "center", opacity: canSave ? 1 : 0.5 }}
            onPress={() => { if (canSave) onSave({ name: name.trim(), descriptors, consent }); }}
            disabled={!canSave}
          >
            <Text style={{ color: "#fff", fontSize: 16, fontWeight: "900" }}>Save</Text>
          </TouchableOpacity>

          {member && (
            <TouchableOpacity
              style={{ borderWidth: 1, borderColor: "rgba(239,68,68,0.3)", borderRadius: 16, paddingVertical: 13, alignItems: "center" }}
              onPress={onDelete}
            >
              <Text style={{ color: "#EF4444", fontSize: 14, fontWeight: "900" }}>Remove Member</Text>
            </TouchableOpacity>
          )}
        </ScrollView>

        <BodyScanCaptureModal
          visible={captureVisible}
          angle="front"
          onCapture={handleCapture}
          onClose={() => setCaptureVisible(false)}
        />
      </View>
    </Modal>
  );
}

// ─── Main screen ──────────────────────────────────────────────────────────────
export default function GymKioskScreen() {
  const router = useRouter();

  const [camConfig, setCamConfig]  = useState(null);
  const [camToken,  setCamToken]  = useState(null);
  const [camError,  setCamError]  = useState(null);
  const [members,   setMembers]   = useState([]);
  const [status, setStatus]       = useState("watching"); // watching | scanning | greeting
  const [greeted, setGreeted]     = useState(null);       // { member, session, task }
  const [clock, setClock]         = useState("");
  const [adminVisible, setAdminVisible]   = useState(false);
  const [setupVisible, setSetupVisible]   = useState(false);
  const [editingMember, setEditingMember] = useState(null);
  const [starting, setStarting]   = useState(false);
  const [voiceListening, setVoiceListening] = useState(false);
  const [useDeviceCam, setUseDeviceCam] = useState(false); // this tablet's camera instead of the IP camera
  const [faceEngineReady, setFaceEngineReady] = useState(false);
  const [faceEngineError, setFaceEngineError] = useState("");
  const [ownedGym, setOwnedGym] = useState(null);       // { id, name, joinCode } when signed in as the gym owner
  const [gymNameDraft, setGymNameDraft] = useState("");
  const [gymSyncMsg, setGymSyncMsg] = useState("");

  const engineRef       = useRef(null);
  const membersRef      = useRef([]);
  const statusRef       = useRef("watching");
  const voterRef        = useRef(createMatchVoter({ needed: 2, windowMs: 5000 }));
  const migratingRef    = useRef(false);
  membersRef.current = members;
  statusRef.current = status;

  const tokenRef        = useRef(null);
  const camConfigRef    = useRef(null);
  const scanTimer       = useRef(null);
  const dismissTimer    = useRef(null);
  const greetingAnim    = useRef(new Animated.Value(0)).current;
  const scanActive      = useRef(false);
  const tapCount        = useRef(0);
  const tapTimer        = useRef(null);

  useSpeechRecognitionEvent("result", (event) => {
    if (!voiceListening || !greeted || starting) return;
    const text = String(event?.results?.[0]?.transcript || "").toLowerCase();
    if (
      text.includes("kirox begin") ||
      text.includes("kirox start") ||
      text.includes("kairox begin") ||
      text.includes("kai rocks begin")
    ) {
      setVoiceListening(false);
      ExpoSpeechRecognitionModule.stop();
      handleLetsGo();
    }
  });

  useSpeechRecognitionEvent("end", () => {
    setVoiceListening(false);
  });
  const missedScans     = useRef(0);  // consecutive no-match scans — used to back off interval

  // ── Boot ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    KeepAwake.activateKeepAwake();
    loadGymMembers().then(setMembers);
    loadGymMonitorSettings().then(settings => {
      if (settings?.cameraSource !== "ip_camera") {
        setUseDeviceCam(true);
        return;
      }
      const cfg = getCamConfig(settings);
      setCamConfig(cfg);
      camConfigRef.current = cfg;
      loginCamera(cfg);
    });
    tick();
    const clockId = setInterval(tick, 30000);
    syncGym();
    const syncId = setInterval(syncGym, 10 * 60 * 1000);
    return () => {
      clearInterval(syncId);
      KeepAwake.deactivateKeepAwake();
      ExpoSpeechRecognitionModule.stop();
      clearInterval(clockId);
      clearTimeout(scanTimer.current);
      clearTimeout(dismissTimer.current);
      scanActive.current = false;
    };
  }, []);

  useEffect(() => {
    if (camToken && faceEngineReady) startScanLoop();
    return () => clearTimeout(scanTimer.current);
  }, [camToken, faceEngineReady]);

  // One-time: convert members saved with an old recognition photo into face codes
  useEffect(() => {
    if (!faceEngineReady || migratingRef.current) return;
    const pending = members.filter((m) => (m.faceUri || m.faceBase64) && !memberDescriptors(m).length);
    if (!pending.length) return;
    migratingRef.current = true;
    (async () => {
      for (const m of pending) {
        try {
          const base64 = await readMemberPhotoBase64(m);
          if (!base64) continue;
          const pick = pickEnrolmentFace(await engineRef.current.describeImage(base64));
          if (pick.face) await setMemberFace(m.id, { descriptors: [pick.face.descriptor], consentAt: m.createdAt });
        } catch {}
      }
      setMembers(await loadGymMembers());
      migratingRef.current = false;
    })();
  }, [faceEngineReady, members]);

  // Pull members who set up face check-in on their own phone (signed in as the gym owner)
  async function syncGym() {
    try {
      const gym = await loadMyOwnedGym();
      setOwnedGym(gym);
      if (!gym) return;
      const cloud = await loadGymFaceMembers(gym.id);
      setMembers(await syncCloudMembers(cloud));
      setGymSyncMsg(`Synced ${cloud.length} member${cloud.length === 1 ? "" : "s"} from phones · ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`);
    } catch (e) {
      setGymSyncMsg(e?.message || "Couldn't sync with the gym server.");
    }
  }

  async function handleCreateGym() {
    try {
      const gym = await createGym(gymNameDraft || "My gym");
      setOwnedGym(gym);
      setGymSyncMsg("");
    } catch (e) {
      setGymSyncMsg(e?.message || "Couldn't create the gym.");
    }
  }

  // Match faces from either camera — the same person must be matched twice within 5 s
  async function handleFaces(faces) {
    if (statusRef.current === "greeting" || !Array.isArray(faces) || !faces.length) return false;
    const now = Date.now();
    for (const face of faces) {
      const match = matchFace(face.descriptor, membersRef.current);
      const winner = voterRef.current.add(match, now);
      if (winner) {
        await triggerGreeting(winner.member);
        return true;
      }
    }
    return false;
  }

  function tick() {
    const d = new Date();
    setClock(d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
  }

  // ── Camera login ─────────────────────────────────────────────────────────
  async function loginCamera(cfg) {
    const activeCfg = cfg || camConfigRef.current;
    if (!activeCfg?.baseUrl || !activeCfg?.username || !activeCfg?.password) {
      setCamError("Camera not configured — open Monitor Settings to add IP, username, and password");
      return;
    }
    try {
      const t = await reolinkLogin(activeCfg);
      tokenRef.current = t;
      setCamToken(t);
      setCamError(null);
    } catch (e) {
      setCamError(e?.message || "Camera offline");
      setTimeout(() => loginCamera(), 12000);
    }
  }

  // ── Recognition loop ─────────────────────────────────────────────────────
  function startScanLoop(burst = true) {
    scanActive.current = true;
    if (burst) missedScans.current = 0; // reset to burst speed when loop (re)starts
    const delay = burst ? SCAN_INTERVAL_BURST : SCAN_INTERVAL_IDLE;
    scanTimer.current = setTimeout(runScan, delay);
  }

  async function runScan() {
    if (!scanActive.current || statusRef.current === "greeting" || !membersRef.current.some((m) => memberDescriptors(m).length)) {
      if (scanActive.current) {
        const interval = missedScans.current < 10 ? SCAN_INTERVAL_BURST : SCAN_INTERVAL_IDLE;
        scanTimer.current = setTimeout(runScan, interval);
      }
      return;
    }
    setStatus("scanning");
    try {
      const cfg = camConfigRef.current;
      if (!tokenRef.current) tokenRef.current = await reolinkLogin(cfg);
      const { base64 } = await reolinkSnap(tokenRef.current, cfg, "kiosk");
      const faces = await engineRef.current.describeImage(base64);
      if (faces.length) missedScans.current = 0; // someone is there — keep scanning fast
      if (await handleFaces(faces)) return;
    } catch (e) {
      if (e?.message === "auth_expired") {
        tokenRef.current = null;
        try { tokenRef.current = await reolinkLogin(camConfigRef.current); } catch {}
      }
    }
    missedScans.current += 1;
    if (statusRef.current !== "greeting") setStatus("watching");
    if (scanActive.current) {
      // Burst for first 10 scans (~20s), then back off to idle pace
      const interval = missedScans.current < 10 ? SCAN_INTERVAL_BURST : SCAN_INTERVAL_IDLE;
      scanTimer.current = setTimeout(runScan, interval);
    }
  }

  // ── Greeting ─────────────────────────────────────────────────────────────
  async function triggerGreeting(member) {
    const { task, session } = await getTodayPlanInfo();
    setGreeted({ member, session, task });
    setStatus("greeting");
    scanActive.current = false;
    clearTimeout(scanTimer.current);

    Animated.spring(greetingAnim, { toValue: 1, tension: 55, friction: 10, useNativeDriver: true }).start();
    Speech.speak(buildVoiceGreeting(member.name, session), { language: "en-NZ", rate: 0.92, pitch: 1.0 });
    startBeginListening();

    dismissTimer.current = setTimeout(dismissGreeting, GREETING_DISMISS_MS);
  }

  async function startBeginListening() {
    try {
      const { granted } = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!granted) return;
      setVoiceListening(true);
      ExpoSpeechRecognitionModule.start({ lang: "en-NZ", interimResults: true, continuous: true });
    } catch {
      setVoiceListening(false);
    }
  }

  function dismissGreeting() {
    Speech.stop();
    ExpoSpeechRecognitionModule.stop();
    setVoiceListening(false);
    clearTimeout(dismissTimer.current);
    Animated.timing(greetingAnim, { toValue: 0, duration: 350, useNativeDriver: true }).start(() => {
      setGreeted(null);
      setStatus("watching");
      voterRef.current.reset();
      if (!useDeviceCam) startScanLoop(true); // burst speed — another person may be arriving
    });
  }

  async function handleLetsGo() {
    if (!greeted || starting) return;
    Speech.stop();
    ExpoSpeechRecognitionModule.stop();
    setVoiceListening(false);
    clearTimeout(dismissTimer.current);
    setStarting(true);
    try {
      if (greeted.task) {
        await startActiveWorkoutFromPlannerTask(greeted.task);
      } else if (greeted.session) {
        // No planner task for today — start directly from the session
        await startActiveWorkoutFromPlannerTask({ sessionId: greeted.session.id, title: greeted.session.label, dateKey: formatDateKey(new Date()) });
      }
      await attachAthleteToActiveWorkout(greeted.member);
      router.push("/livecoach");
    } catch (e) {
      // Navigate anyway - live coach handles missing active state.
      router.push("/livecoach");
    } finally {
      setStarting(false);
    }
  }

  // ── Admin (5 quick taps on status row) ───────────────────────────────────
  function handleStatusTap() {
    tapCount.current += 1;
    clearTimeout(tapTimer.current);
    tapTimer.current = setTimeout(() => { tapCount.current = 0; }, 2000);
    if (tapCount.current >= 5) { tapCount.current = 0; setAdminVisible(true); }
  }

  async function handleSaveMember({ name, descriptors = [], consent = false }) {
    const withFace = descriptors.length > 0 && consent;
    if (editingMember) {
      await updateGymMember(editingMember.id, { name });
      if (withFace) await setMemberFace(editingMember.id, { descriptors, consentAt: editingMember.faceConsentAt });
      else await clearMemberFace(editingMember.id);
    } else {
      await createGymMember({
        name,
        faceDescriptors: withFace ? descriptors : null,
        faceConsentAt: withFace ? new Date().toISOString() : null,
      });
    }
    setMembers(await loadGymMembers());
    setSetupVisible(false);
    setEditingMember(null);
  }

  async function handleDeleteMember() {
    if (editingMember) await deleteGymMember(editingMember.id);
    setMembers(await loadGymMembers());
    setSetupVisible(false);
    setEditingMember(null);
  }

  // ── Render ────────────────────────────────────────────────────────────────
  const slideUp = greetingAnim.interpolate({ inputRange: [0, 1], outputRange: [500, 0] });
  const session = greeted?.session;
  const previewExercises = session?.exercises?.slice(0, 4).map(e => e.name) || [];

  return (
    <View style={{ flex: 1, backgroundColor: BG }}>

      {/* Header */}
      <View style={{ paddingTop: 58, paddingHorizontal: 24, paddingBottom: 8, flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end" }}>
        <View>
          <Text style={{ color: TEXT, fontSize: 36, fontWeight: "900", letterSpacing: 5 }}>KIROX</Text>
          <Text style={{ color: MUTED, fontSize: 12, fontWeight: "700", letterSpacing: 1.5, marginTop: 1 }}>YOUR GYM AI</Text>
        </View>
        <Text style={{ color: MUTED, fontSize: 18, fontWeight: "700" }}>{clock}</Text>
      </View>

      {/* Camera feed */}
      <View style={{ flex: 1, marginHorizontal: 16, marginTop: 8, borderRadius: 20, overflow: "hidden", backgroundColor: "#000" }}>
        {useDeviceCam ? (
          // This tablet's own camera, scanned on the device for face codes
          <FaceEngineView
            ref={engineRef}
            useCamera
            facing="front"
            watch={status !== "greeting" && !adminVisible && !setupVisible}
            watchIntervalMs={600}
            style={{ flex: 1 }}
            onFaces={({ faces }) => { handleFaces(faces); }}
            onReady={() => { setFaceEngineReady(true); setFaceEngineError(""); }}
            onStatus={(st) => { if (st.stage === "error") setFaceEngineError(st.message); }}
          />
        ) : camError ? (
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 6 }}>
            <Text style={{ color: "#EF4444", fontSize: 15, fontWeight: "900" }}>Camera offline</Text>
            <Text style={{ color: MUTED, fontSize: 12 }}>{camError}</Text>
          </View>
        ) : !camToken ? (
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
            <Text style={{ color: ACCENT, fontSize: 14, fontWeight: "700" }}>Connecting…</Text>
          </View>
        ) : (
          <>
            <WebView
              source={{ html: reolinkLiveHtml(camToken, camConfig), baseUrl: camConfig?.baseUrl || "" }}
              style={{ flex: 1 }}
              scrollEnabled={false}
              originWhitelist={["*"]}
              mixedContentMode="always"
              javaScriptEnabled
            />
            {/* Scanning indicator overlay */}
            {status === "scanning" && (
              <View style={{
                position: "absolute", top: 14, left: 14,
                backgroundColor: "rgba(0,0,0,0.65)",
                borderRadius: 20, paddingVertical: 6, paddingHorizontal: 14,
                flexDirection: "row", alignItems: "center", gap: 8,
              }}>
                <PulseDot active />
                <Text style={{ color: ACCENT, fontSize: 13, fontWeight: "900" }}>Scanning…</Text>
              </View>
            )}
            {/* Corner frame guides when watching */}
            {status === "watching" && members.length > 0 && (
              <View style={{ position: "absolute", top: 14, left: 14, right: 14, bottom: 14, pointerEvents: "none" }}>
                {/* top-left */}
                <View style={{ position: "absolute", top: 0, left: 0, width: 30, height: 30, borderTopWidth: 2, borderLeftWidth: 2, borderColor: `${ACCENT}88`, borderTopLeftRadius: 6 }} />
                {/* top-right */}
                <View style={{ position: "absolute", top: 0, right: 0, width: 30, height: 30, borderTopWidth: 2, borderRightWidth: 2, borderColor: `${ACCENT}88`, borderTopRightRadius: 6 }} />
                {/* bottom-left */}
                <View style={{ position: "absolute", bottom: 0, left: 0, width: 30, height: 30, borderBottomWidth: 2, borderLeftWidth: 2, borderColor: `${ACCENT}88`, borderBottomLeftRadius: 6 }} />
                {/* bottom-right */}
                <View style={{ position: "absolute", bottom: 0, right: 0, width: 30, height: 30, borderBottomWidth: 2, borderRightWidth: 2, borderColor: `${ACCENT}88`, borderBottomRightRadius: 6 }} />
              </View>
            )}
          </>
        )}
      </View>

      {/* Face engine for IP camera frames and enrolment photos — runs hidden */}
      {!useDeviceCam && (
        <View style={{ position: "absolute", width: 1, height: 1, opacity: 0 }} pointerEvents="none">
          <FaceEngineView
            ref={engineRef}
            style={{ width: 1, height: 1 }}
            onReady={() => { setFaceEngineReady(true); setFaceEngineError(""); }}
            onStatus={(st) => { if (st.stage === "error") setFaceEngineError(st.message); }}
          />
        </View>
      )}

      {/* Status row — tap 5× for admin */}
      <TouchableOpacity onPress={handleStatusTap} activeOpacity={1} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 24, paddingVertical: 14 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <PulseDot active={status === "watching"} />
          <Text style={{ color: MUTED, fontSize: 14, fontWeight: "700" }}>
            {faceEngineError
              ? "Face check-in unavailable — check the internet connection"
              : !faceEngineReady
              ? "Loading face check-in…"
              : status === "watching"
              ? members.some((m) => memberDescriptors(m).length) ? "Watching for you…" : "No members set up for face check-in"
              : status === "scanning" ? "Checking…" : ""}
          </Text>
        </View>
        {members.length === 0 && (
          <Text style={{ color: AMBER, fontSize: 11, fontWeight: "700" }}>Tap here 5× to add members</Text>
        )}
      </TouchableOpacity>

      {/* Greeting card — slides up when someone is recognised */}
      {greeted && (
        <Animated.View style={{
          position: "absolute", left: 0, right: 0, bottom: 0,
          transform: [{ translateY: slideUp }],
          backgroundColor: CARD,
          borderTopLeftRadius: 30, borderTopRightRadius: 30,
          borderTopWidth: 1, borderLeftWidth: 1, borderRightWidth: 1, borderColor: BORDER,
          paddingHorizontal: 24, paddingTop: 28, paddingBottom: 48, gap: 18,
        }}>
          {/* Name + greeting */}
          <View>
            <Text style={{ color: MUTED, fontSize: 13, fontWeight: "700", letterSpacing: 0.5 }}>{getTimeGreeting().toUpperCase()}</Text>
            <Text style={{ color: TEXT, fontSize: 38, fontWeight: "900", letterSpacing: -1, marginTop: 2 }}>{greeted.member.name}</Text>
          </View>

          {/* Today's session */}
          {session ? (
            <View style={{ backgroundColor: CARD2, borderWidth: 1, borderColor: BORDER, borderRadius: 22, padding: 18, gap: 10 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: MUTED, fontSize: 10, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.8 }}>Today&apos;s session</Text>
                  <Text style={{ color: TEXT, fontSize: 26, fontWeight: "900", marginTop: 3 }}>{session.label}</Text>
                  <Text style={{ color: ACCENT, fontSize: 13, marginTop: 8, fontWeight: "900" }}>
                    Scheduled for {estimateSessionMinutes(session)} minutes
                  </Text>
                  {session.focusGroups?.length > 0 && (
                    <Text style={{ color: MUTED, fontSize: 13, marginTop: 2 }}>{session.focusGroups.join(" · ")}</Text>
                  )}
                </View>
                <View style={{ backgroundColor: `${ACCENT}22`, borderRadius: 14, padding: 10, alignItems: "center", minWidth: 60 }}>
                  <Text style={{ color: ACCENT, fontSize: 22, fontWeight: "900" }}>{session.exercises?.length || 0}</Text>
                  <Text style={{ color: ACCENT, fontSize: 10, fontWeight: "900" }}>exercises</Text>
                </View>
              </View>

              {previewExercises.length > 0 && (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  {previewExercises.map((name, i) => (
                    <View key={i} style={{ backgroundColor: CARD, borderWidth: 1, borderColor: BORDER, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 5 }}>
                      <Text style={{ color: TEXT, fontSize: 12, fontWeight: "700" }}>{name}</Text>
                    </View>
                  ))}
                  {(session.exercises?.length || 0) > 4 && (
                    <View style={{ backgroundColor: CARD, borderWidth: 1, borderColor: BORDER, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 5 }}>
                      <Text style={{ color: MUTED, fontSize: 12, fontWeight: "700" }}>+{session.exercises.length - 4} more</Text>
                    </View>
                  )}
                </View>
              )}
            </View>
          ) : (
            <View style={{ backgroundColor: CARD2, borderWidth: 1, borderColor: BORDER, borderRadius: 22, padding: 18 }}>
              <Text style={{ color: MUTED, fontSize: 15, fontWeight: "700" }}>Rest day — no session scheduled. Recovery is progress too.</Text>
            </View>
          )}

          {/* Buttons */}
          <Text style={{ color: voiceListening ? GREEN : MUTED, fontSize: 13, fontWeight: "800", textAlign: "center" }}>
            {voiceListening ? 'Listening for "Kirox begin"' : 'Say "Kirox begin" or tap Start AI Coach.'}
          </Text>
          <View style={{ flexDirection: "row", gap: 12 }}>
            <TouchableOpacity
              style={{ flex: 2, backgroundColor: ACCENT, borderRadius: 18, paddingVertical: 16, alignItems: "center", opacity: starting ? 0.7 : 1 }}
              onPress={handleLetsGo}
              disabled={starting || !session}
            >
              <Text style={{ color: "#fff", fontSize: 17, fontWeight: "900" }}>{starting ? "Starting..." : "Start AI Coach"}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={{ flex: 1, borderWidth: 1, borderColor: BORDER, borderRadius: 18, paddingVertical: 16, alignItems: "center" }}
              onPress={dismissGreeting}
            >
              <Text style={{ color: MUTED, fontSize: 15, fontWeight: "900" }}>Later</Text>
            </TouchableOpacity>
          </View>
        </Animated.View>
      )}

      {/* Admin modal */}
      <Modal visible={adminVisible} animationType="slide">
        <View style={{ flex: 1, backgroundColor: BG }}>
          <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 60, gap: 12 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <Text style={{ color: TEXT, fontSize: 22, fontWeight: "900" }}>Registered Members</Text>
              <TouchableOpacity onPress={() => setAdminVisible(false)}>
                <Text style={{ color: MUTED, fontSize: 16, fontWeight: "900" }}>Done</Text>
              </TouchableOpacity>
            </View>

            <Text style={{ color: MUTED, fontSize: 13, lineHeight: 19, marginBottom: 4 }}>
              Members who opt in are recognised by a face code made on this device — no photos are kept or sent anywhere. Their workout schedule comes from the Kirox planner automatically.
            </Text>

            {/* Gym code — members join from their own phone */}
            <View style={{ backgroundColor: CARD, borderWidth: 1, borderColor: BORDER, borderRadius: 18, padding: 16, gap: 10 }}>
              <Text style={{ color: MUTED, fontSize: 11, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.6 }}>Members&apos; phones</Text>
              {ownedGym ? (
                <>
                  <Text style={{ color: TEXT, fontSize: 15, fontWeight: "800" }}>{ownedGym.name}</Text>
                  <Text style={{ color: ACCENT, fontSize: 30, fontWeight: "900", letterSpacing: 6 }}>{ownedGym.joinCode}</Text>
                  <Text style={{ color: MUTED, fontSize: 12, lineHeight: 18 }}>
                    Members enter this code in Kirox → Settings → Gym Check-in and set up face check-in on their own phone.
                  </Text>
                  <TouchableOpacity
                    style={{ backgroundColor: CARD2, borderWidth: 1, borderColor: BORDER, borderRadius: 12, paddingVertical: 11, alignItems: "center" }}
                    onPress={syncGym}
                  >
                    <Text style={{ color: ACCENT, fontSize: 14, fontWeight: "900" }}>Sync Now</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <>
                  <Text style={{ color: MUTED, fontSize: 12, lineHeight: 18 }}>
                    Create your gym to get a join code. Sign in to Kirox on this kiosk with the gym owner&apos;s account first.
                  </Text>
                  <TextInput
                    value={gymNameDraft}
                    onChangeText={setGymNameDraft}
                    placeholder="Gym name"
                    placeholderTextColor={MUTED}
                    style={{ backgroundColor: CARD2, borderWidth: 1, borderColor: BORDER, borderRadius: 12, padding: 12, color: TEXT, fontSize: 15, fontWeight: "700" }}
                  />
                  <TouchableOpacity
                    style={{ backgroundColor: ACCENT, borderRadius: 12, paddingVertical: 11, alignItems: "center" }}
                    onPress={handleCreateGym}
                  >
                    <Text style={{ color: "#fff", fontSize: 14, fontWeight: "900" }}>Create Gym</Text>
                  </TouchableOpacity>
                </>
              )}
              {!!gymSyncMsg && <Text style={{ color: MUTED, fontSize: 12 }}>{gymSyncMsg}</Text>}
            </View>

            {members.map(m => (
              <TouchableOpacity
                key={m.id}
                style={{ backgroundColor: CARD, borderWidth: 1, borderColor: BORDER, borderRadius: 18, padding: 16, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
                onPress={() => { if (String(m.id).startsWith("cloud_")) return; setEditingMember(m); setSetupVisible(true); }}
              >
                <View>
                  <Text style={{ color: TEXT, fontSize: 16, fontWeight: "900" }}>{m.name}</Text>
                  <Text style={{ color: memberDescriptors(m).length ? GREEN : AMBER, fontSize: 12, marginTop: 2, fontWeight: "700" }}>
                    {memberDescriptors(m).length
                      ? `Face check-in on · ${memberDescriptors(m).length} face code${memberDescriptors(m).length === 1 ? "" : "s"}`
                      : (m.faceUri || m.faceBase64) ? "Converting old photo…" : "No face check-in"}
                  </Text>
                </View>
                <Text style={{ color: String(m.id).startsWith("cloud_") ? MUTED : ACCENT, fontSize: 13, fontWeight: "900" }}>
                  {String(m.id).startsWith("cloud_") ? "From phone" : "Edit"}
                </Text>
              </TouchableOpacity>
            ))}

            <TouchableOpacity
              style={{ backgroundColor: ACCENT, borderRadius: 16, paddingVertical: 14, alignItems: "center", marginTop: 4 }}
              onPress={() => { setEditingMember(null); setSetupVisible(true); }}
            >
              <Text style={{ color: "#fff", fontSize: 15, fontWeight: "900" }}>+ Register New Member</Text>
            </TouchableOpacity>
          </ScrollView>
        </View>
      </Modal>

      <MemberSetupModal
        visible={setupVisible}
        member={editingMember}
        describeImage={(b64) => {
          if (!engineRef.current?.isReady?.()) return Promise.reject(new Error("Face check-in is still loading. Try again in a moment."));
          return engineRef.current.describeImage(b64);
        }}
        describeFrame={useDeviceCam ? () => {
          if (!engineRef.current?.isReady?.()) return Promise.reject(new Error("Face check-in is still loading. Try again in a moment."));
          return engineRef.current.describeFrame();
        } : null}
        onSave={handleSaveMember}
        onDelete={handleDeleteMember}
        onClose={() => { setSetupVisible(false); setEditingMember(null); }}
      />
    </View>
  );
}
