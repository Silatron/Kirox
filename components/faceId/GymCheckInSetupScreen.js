/**
 * GymCheckInSetupScreen.js
 *
 * Member side of gym face check-in, on the member's own phone:
 *   1. join a gym with its 6-character code
 *   2. optionally set up face check-in: 3 quick captures from the front camera
 *      are turned into face codes on the phone (no photos uploaded), saved to
 *      the gym only after the member ticks the consent box
 *   3. turn face check-in off or leave the gym at any time
 */

import { useCameraPermissions } from "expo-camera";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, ScrollView, Text, TextInput, TouchableOpacity, View } from "react-native";
import { useTheme } from "../../contexts/ThemeContext";
import {
  joinGym,
  leaveGym,
  loadMyGymMemberships,
  removeMyFaceCodes,
  saveMyFaceCodes,
} from "../../lib/gymCheckInStore";
import { supabase } from "../../lib/supabase";
import FaceEngineView from "./FaceEngineView";
import { addDescriptor, pickEnrolmentFace } from "./faceMatcher";

const RECOMMENDED_CAPTURES = 3;

export default function GymCheckInSetupScreen({ onClose }) {
  const { theme } = useTheme();
  const CARD = theme.card;
  const CARD2 = theme.cardInner || theme.card;
  const BORDER = theme.border;
  const TEXT = theme.text;
  const MUTED = theme.muted;
  const ACCENT = theme.accent;
  const GREEN = theme.green || "#22C55E";
  const AMBER = theme.orange || "#FB923C";
  const RED = theme.red || "#EF4444";

  const [signedIn, setSignedIn] = useState(null);
  const [memberships, setMemberships] = useState([]);
  const [loading, setLoading] = useState(true);
  const [code, setCode] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");

  // Face setup
  const [setupGym, setSetupGym] = useState(null); // membership being set up
  const [descriptors, setDescriptors] = useState([]);
  const [consent, setConsent] = useState(false);
  const [engineReady, setEngineReady] = useState(false);
  const [engineError, setEngineError] = useState("");
  const [captureError, setCaptureError] = useState("");
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const engineRef = useRef(null);

  async function refresh() {
    setLoading(true);
    try {
      const { data } = await supabase.auth.getSession();
      const ok = !!data?.session;
      setSignedIn(ok);
      if (ok) setMemberships(await loadMyGymMemberships());
    } catch (e) {
      setMessage(e?.message || "Couldn't load your gyms.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { refresh(); }, []);

  async function handleJoin() {
    if (code.trim().length !== 6) {
      setMessage("Gym codes are 6 letters/numbers.");
      return;
    }
    setBusy("join");
    setMessage("");
    try {
      const res = await joinGym(code, displayName);
      setCode("");
      setMessage(`Joined ${res.gymName}.`);
      await refresh();
    } catch (e) {
      setMessage(e?.message || "Couldn't join that gym.");
    } finally {
      setBusy("");
    }
  }

  async function startFaceSetup(membership) {
    if (!cameraPermission?.granted) {
      const res = await requestCameraPermission();
      if (!res?.granted) {
        setMessage("Camera permission is needed to set up face check-in.");
        return;
      }
    }
    setDescriptors([]);
    setConsent(false);
    setCaptureError("");
    setEngineReady(false);
    setEngineError("");
    setSetupGym(membership);
  }

  async function capture() {
    setCaptureError("");
    setBusy("capture");
    try {
      const pick = pickEnrolmentFace(await engineRef.current.describeFrame());
      if (pick.error) setCaptureError(pick.error);
      else setDescriptors((prev) => addDescriptor(prev, pick.face.descriptor));
    } catch (e) {
      setCaptureError(e?.message || "Couldn't read your face. Try again.");
    } finally {
      setBusy("");
    }
  }

  async function saveFace() {
    setBusy("save");
    try {
      await saveMyFaceCodes(setupGym.gymId, descriptors, consent);
      setMessage(`Face check-in is on for ${setupGym.gymName}.`);
      setSetupGym(null);
      await refresh();
    } catch (e) {
      setCaptureError(e?.message || "Couldn't save face check-in.");
    } finally {
      setBusy("");
    }
  }

  function confirmRemoveFace(m) {
    Alert.alert("Turn off face check-in?", `Your face codes will be deleted from ${m.gymName}.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Turn off",
        style: "destructive",
        onPress: async () => {
          try { await removeMyFaceCodes(m.gymId); await refresh(); } catch (e) { setMessage(e?.message || "Couldn't turn it off."); }
        },
      },
    ]);
  }

  function confirmLeave(m) {
    Alert.alert("Leave gym?", `You'll be removed from ${m.gymName}, including any face check-in data.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Leave",
        style: "destructive",
        onPress: async () => {
          try { await leaveGym(m.gymId); await refresh(); } catch (e) { setMessage(e?.message || "Couldn't leave the gym."); }
        },
      },
    ]);
  }

  const btn = (bg, border) => ({
    backgroundColor: bg, borderWidth: border ? 1 : 0, borderColor: BORDER,
    borderRadius: 12, paddingVertical: 12, alignItems: "center",
  });

  // ── Face setup view ──────────────────────────────────────────────────────
  if (setupGym) {
    const count = descriptors.length;
    return (
      <ScrollView style={{ flex: 1, backgroundColor: theme.background || theme.bg || "#050509" }} contentContainerStyle={{ padding: 18, paddingTop: 56, gap: 14 }}>
        <Text style={{ color: TEXT, fontSize: 22, fontWeight: "900" }}>Face check-in · {setupGym.gymName}</Text>
        <Text style={{ color: MUTED, fontSize: 13, lineHeight: 19 }}>
          Hold the phone at eye level in good light. Take {RECOMMENDED_CAPTURES} captures, turning your head slightly between each.
          Your face is turned into a code on this phone — no photos are uploaded or stored.
        </Text>
        <View style={{ borderRadius: 16, overflow: "hidden", backgroundColor: "#000", height: 360 }}>
          <FaceEngineView
            ref={engineRef}
            useCamera
            facing="front"
            style={{ flex: 1 }}
            onReady={() => setEngineReady(true)}
            onStatus={(st) => { if (st.stage === "error") setEngineError(st.message); }}
          />
          {!engineReady && !engineError && (
            <View style={{ position: "absolute", left: 0, right: 0, bottom: 10, alignItems: "center" }}>
              <Text style={{ color: ACCENT, fontSize: 12, fontWeight: "800" }}>Loading face recognition (first time ~12 MB)…</Text>
            </View>
          )}
        </View>
        {!!engineError && <Text style={{ color: RED, fontSize: 13, fontWeight: "700" }}>{engineError}</Text>}
        {!!captureError && <Text style={{ color: AMBER, fontSize: 13, fontWeight: "700" }}>{captureError}</Text>}
        <Text style={{ color: count >= RECOMMENDED_CAPTURES ? GREEN : TEXT, fontSize: 14, fontWeight: "800" }}>
          {count}/{RECOMMENDED_CAPTURES} captures{count >= RECOMMENDED_CAPTURES ? " — ready" : ""}
        </Text>
        <TouchableOpacity
          style={[btn(ACCENT), { opacity: engineReady && !busy ? 1 : 0.5 }]}
          onPress={capture}
          disabled={!engineReady || !!busy}
        >
          <Text style={{ color: "#fff", fontSize: 15, fontWeight: "900" }}>{busy === "capture" ? "Reading…" : "Capture"}</Text>
        </TouchableOpacity>

        {count > 0 && (
          <TouchableOpacity onPress={() => setConsent((c) => !c)} style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
            <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: consent ? GREEN : MUTED, backgroundColor: consent ? GREEN : "transparent", alignItems: "center", justifyContent: "center", marginTop: 1 }}>
              {consent && <Text style={{ color: "#000", fontSize: 13, fontWeight: "900" }}>✓</Text>}
            </View>
            <Text style={{ color: TEXT, fontSize: 13, lineHeight: 19, flex: 1 }}>
              I agree to {setupGym.gymName} recognising me by face when I enter. I can turn this off or leave the gym at any time, which deletes my face codes.
            </Text>
          </TouchableOpacity>
        )}

        <TouchableOpacity
          style={[btn(GREEN), { opacity: count > 0 && consent && !busy ? 1 : 0.5 }]}
          onPress={saveFace}
          disabled={!(count > 0 && consent) || !!busy}
        >
          <Text style={{ color: "#000", fontSize: 15, fontWeight: "900" }}>{busy === "save" ? "Saving…" : "Save Face Check-in"}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={btn(CARD2, true)} onPress={() => setSetupGym(null)}>
          <Text style={{ color: MUTED, fontSize: 14, fontWeight: "800" }}>Cancel</Text>
        </TouchableOpacity>
      </ScrollView>
    );
  }

  // ── Main view ────────────────────────────────────────────────────────────
  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.background || theme.bg || "#050509" }} contentContainerStyle={{ padding: 18, paddingTop: 56, gap: 14 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Text style={{ color: TEXT, fontSize: 24, fontWeight: "900" }}>Gym Check-in</Text>
        {!!onClose && (
          <TouchableOpacity onPress={onClose}><Text style={{ color: MUTED, fontSize: 16, fontWeight: "900" }}>Done</Text></TouchableOpacity>
        )}
      </View>

      {loading ? (
        <ActivityIndicator color={ACCENT} />
      ) : !signedIn ? (
        <Text style={{ color: MUTED, fontSize: 14 }}>Sign in to Kirox to join a gym.</Text>
      ) : (
        <>
          {memberships.map((m) => (
            <View key={m.gymId} style={{ backgroundColor: CARD, borderWidth: 1, borderColor: BORDER, borderRadius: 18, padding: 16, gap: 10 }}>
              <Text style={{ color: TEXT, fontSize: 18, fontWeight: "900" }}>{m.gymName}</Text>
              <Text style={{ color: m.hasFace ? GREEN : MUTED, fontSize: 13, fontWeight: "700" }}>
                {m.hasFace ? `Face check-in on · ${m.faceCodeCount} face code${m.faceCodeCount === 1 ? "" : "s"}` : "Face check-in off"}
              </Text>
              <TouchableOpacity style={btn(ACCENT)} onPress={() => startFaceSetup(m)}>
                <Text style={{ color: "#fff", fontSize: 14, fontWeight: "900" }}>{m.hasFace ? "Redo Face Check-in" : "Set Up Face Check-in"}</Text>
              </TouchableOpacity>
              {m.hasFace && (
                <TouchableOpacity style={btn(CARD2, true)} onPress={() => confirmRemoveFace(m)}>
                  <Text style={{ color: AMBER, fontSize: 14, fontWeight: "800" }}>Turn Off Face Check-in</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity onPress={() => confirmLeave(m)}>
                <Text style={{ color: RED, fontSize: 13, fontWeight: "800" }}>Leave gym</Text>
              </TouchableOpacity>
            </View>
          ))}

          <View style={{ backgroundColor: CARD, borderWidth: 1, borderColor: BORDER, borderRadius: 18, padding: 16, gap: 10 }}>
            <Text style={{ color: MUTED, fontSize: 11, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.6 }}>Join a gym</Text>
            <TextInput
              value={code}
              onChangeText={(t) => setCode(t.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6))}
              placeholder="Gym code (6 characters)"
              placeholderTextColor={MUTED}
              autoCapitalize="characters"
              style={{ backgroundColor: CARD2, borderWidth: 1, borderColor: BORDER, borderRadius: 12, padding: 12, color: TEXT, fontSize: 18, fontWeight: "900", letterSpacing: 4 }}
            />
            <TextInput
              value={displayName}
              onChangeText={setDisplayName}
              placeholder="Name the kiosk should greet you by"
              placeholderTextColor={MUTED}
              style={{ backgroundColor: CARD2, borderWidth: 1, borderColor: BORDER, borderRadius: 12, padding: 12, color: TEXT, fontSize: 15, fontWeight: "700" }}
            />
            <TouchableOpacity style={[btn(ACCENT), { opacity: busy ? 0.6 : 1 }]} onPress={handleJoin} disabled={!!busy}>
              <Text style={{ color: "#fff", fontSize: 14, fontWeight: "900" }}>{busy === "join" ? "Joining…" : "Join Gym"}</Text>
            </TouchableOpacity>
          </View>
        </>
      )}

      {!!message && <Text style={{ color: MUTED, fontSize: 13, fontWeight: "700" }}>{message}</Text>}
    </ScrollView>
  );
}
