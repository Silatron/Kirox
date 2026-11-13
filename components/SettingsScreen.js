// components/SettingsScreen.js
import { useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
    Alert,
    Platform,
    ScrollView,
    StatusBar,
    StyleSheet,
    Switch,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from "react-native";
import { themes } from "../constants/theme";
import { useTheme } from "../contexts/ThemeContext";
import { getPermissionStatus } from "../lib/notificationService";
import { supabase } from "../lib/supabase";
import { useSyncStatus } from "../lib/syncStatus";
import { getUnits, setUnits } from "../lib/unitsStore";
import {
    addHouseholdMember,
    ensureHousehold,
    removeHouseholdMember,
    setCurrentMember,
} from "./householdStore";
import { hasGeminiKey } from "./kiroxConfig";

const APP_VERSION = require("../app.json").expo.version;

export default function SettingsScreen({
  config,
  pinEnabled = false,
  onUpdateConfig,
  onSetupPin,
  onRemovePin,
  onFactoryReset,
  onRebuildWorkoutPlan,
  onRebuildNutritionPlan,
  onHouseholdChanged,
  onSignOut,
  onKioskMode,
  gymModeEnabled = false,
  onGymModeEnabled,
}) {
  const { theme, themeId, setThemeId } = useTheme();
  const router = useRouter();
  const BG = theme.bg;
  const CARD = theme.card;
  const CARD2 = theme.cardInner;
  const TEXT = theme.text;
  const MUTED = theme.muted;
  const STROKE = theme.border;
  const ACCENT = theme.accent;
  const GREEN = theme.green;
  const RED = theme.red;
  const AMBER = theme.orange;
  const aiReady = hasGeminiKey();
  const syncStatus = useSyncStatus();
  const [household, setHousehold] = useState(null);
  const [newMemberName, setNewMemberName] = useState("");
  const [busy, setBusy] = useState("");

  // Diagnostics
  const [diag, setDiag] = useState(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
      const supabaseKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
      const hasEnv = !!(supabaseUrl && supabaseKey);

      let supabaseState = 'missing env';
      if (hasEnv) {
        try {
          const { data } = await supabase.auth.getSession();
          supabaseState = data?.session ? 'connected' : 'signed out';
        } catch { supabaseState = 'error'; }
      }

      let notifState = 'unavailable';
      try {
        const status = await getPermissionStatus();
        if (status === 'granted') notifState = 'granted';
        else if (status === 'denied') notifState = 'denied';
        else if (status === 'undetermined') notifState = 'not asked';
        else notifState = status;
      } catch {}

      let mapsState = 'unavailable';
      try { require('react-native-maps'); mapsState = 'available'; } catch {}

      let speechState = 'dev build required';
      try {
        const sr = require('expo-speech-recognition');
        if (sr?.ExpoSpeechRecognitionModule) speechState = 'available';
      } catch {}

      if (alive) setDiag({ supabaseState, notifState, mapsState, speechState });
    })();
    return () => { alive = false; };
  }, []);

  // Display name
  const [displayName, setDisplayName] = useState("");
  const [displayNameMsg, setDisplayNameMsg] = useState(null);

  // Password change
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordMsg, setPasswordMsg] = useState(null);

  // Units
  const [units, setUnitsState] = useState({ weight: "kg", height: "cm" });

  const refreshHousehold = useCallback(async () => {
    try {
      const next = await ensureHousehold();
      setHousehold(next);
    } catch (e) {
      console.log("SETTINGS household refresh error", e?.message || e);
      setHousehold(null);
    }
  }, []);

  useEffect(() => {
    refreshHousehold();
    getUnits().then(setUnitsState);
    supabase.auth.getUser().then(({ data }) => {
      const name = data?.user?.user_metadata?.display_name || data?.user?.user_metadata?.full_name || "";
      setDisplayName(name);
    });
  }, [refreshHousehold]);

  const members = Array.isArray(household?.members) ? household.members : [];
  const currentMember =
    members.find((m) => m.id === household?.currentMemberId) || null;

  const canAddMember = useMemo(
    () => String(newMemberName || "").trim().length > 0,
    [newMemberName]
  );

  const runBusy = async (key, fn) => {
    if (busy) return;
    setBusy(key);
    try {
      await fn();
    } finally {
      setBusy("");
    }
  };

  const notifyHouseholdChanged = () => {
    try {
      onHouseholdChanged?.();
    } catch (e) {
      console.log("HOUSEHOLD change notify error", e?.message || e);
    }
  };

  const removePin = () => {
    Alert.alert("Remove PIN?", "This will disable the lock screen PIN.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: async () => {
          try {
            await runBusy("remove_pin", async () => {
              await onRemovePin?.();
            });
          } catch (e) {
            Alert.alert("Error", e?.message || "Could not remove PIN.");
          }
        },
      },
    ]);
  };

  const resetApp = () => {
    Alert.alert(
      "Factory reset?",
      "This wipes ALL local data on this device for every Kirox account (plans, logs, settings, habits, health), then signs you out. Cloud backups for other accounts are not deleted.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Reset",
          style: "destructive",
          onPress: async () => {
            try {
              await runBusy("factory_reset", async () => {
                await onFactoryReset?.();
              });
            } catch (e) {
              Alert.alert("Error", e?.message || "Could not reset app.");
            }
          },
        },
      ]
    );
  };

  const signOut = () => {
    Alert.alert(
      "Sign out?",
      "You will need to sign back in to access your data.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Sign out",
          style: "destructive",
          onPress: () => onSignOut?.(),
        },
      ]
    );
  };

  const handleAddMember = () => {
    runBusy("add_member", async () => {
      const name = String(newMemberName || "").trim();
      if (!name) return;
      try {
        await addHouseholdMember(name);
        setNewMemberName("");
        await refreshHousehold();
        notifyHouseholdChanged();
      } catch (e) {
        Alert.alert("Could not add member", e?.message || "Unknown error.");
      }
    });
  };

  const handleRemoveMember = (memberId, memberName) => {
    Alert.alert(
      `Remove ${memberName}?`,
      "Their scoped data will remain but they will be removed from the household.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: () =>
            runBusy(`remove_${memberId}`, async () => {
              try {
                await removeHouseholdMember(memberId);
                await refreshHousehold();
                notifyHouseholdChanged();
              } catch (e) {
                Alert.alert("Error", e?.message || "Could not remove member.");
              }
            }),
        },
      ]
    );
  };

  const handleSelectMember = (memberId) => {
    runBusy(`select_${memberId}`, async () => {
      try {
        await setCurrentMember(memberId);
        await refreshHousehold();
        notifyHouseholdChanged();
      } catch (e) {
        Alert.alert("Error", e?.message || "Could not switch member.");
      }
    });
  };

  const handleChangeDisplayName = async () => {
    const name = displayName.trim();
    if (!name) { setDisplayNameMsg({ ok: false, text: "Name cannot be empty." }); return; }
    await runBusy("display_name", async () => {
      const { error } = await supabase.auth.updateUser({ data: { display_name: name } });
      if (error) {
        setDisplayNameMsg({ ok: false, text: error.message || "Could not update name." });
      } else {
        setDisplayNameMsg({ ok: true, text: "Name updated." });
      }
    });
  };

  const handleChangePassword = async () => {
    const pw = newPassword.trim();
    const confirm = confirmPassword.trim();
    if (pw.length < 8) {
      setPasswordMsg({ ok: false, text: "Password must be at least 8 characters." });
      return;
    }
    if (pw !== confirm) {
      setPasswordMsg({ ok: false, text: "Passwords do not match." });
      return;
    }
    await runBusy("change_pw", async () => {
      const { error } = await supabase.auth.updateUser({ password: pw });
      if (error) {
        setPasswordMsg({ ok: false, text: error.message || "Could not update password." });
      } else {
        setNewPassword("");
        setConfirmPassword("");
        setPasswordMsg({ ok: true, text: "Password updated successfully." });
      }
    });
  };

  const handleUnitToggle = async (field, value) => {
    const next = { ...units, [field]: value };
    setUnitsState(next);
    await setUnits(next);
  };

  const styles = useMemo(() => StyleSheet.create({
    container: { flex: 1, backgroundColor: BG },
    content: { padding: 16, paddingTop: (Platform.OS === "android" ? (StatusBar.currentHeight || 0) : 44) + 16, paddingBottom: 40 },
    pageTitle: { color: TEXT, fontSize: 28, fontWeight: "900", marginBottom: 6 },
    pageSub: { color: MUTED, fontSize: 14, lineHeight: 20, marginBottom: 18 },
    card: {
      backgroundColor: CARD,
      borderRadius: 18,
      padding: 16,
      borderWidth: 1,
      borderColor: STROKE,
      marginBottom: 14,
    },
    cardTitle: { color: TEXT, fontSize: 18, fontWeight: "900", marginBottom: 8 },
    cardSub: { color: MUTED, fontSize: 13, lineHeight: 18 },
    cardText: { color: MUTED, fontSize: 13, lineHeight: 19, marginBottom: 14 },
    warningText: { color: AMBER, fontSize: 12, lineHeight: 18, marginBottom: 14 },
    row: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      backgroundColor: CARD2,
      borderWidth: 1,
      borderColor: STROKE,
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
      marginBottom: 12,
    },
    label: { color: MUTED, fontSize: 13, fontWeight: "700" },
    value: { color: TEXT, fontSize: 13, fontWeight: "900" },
    primaryBtn: {
      backgroundColor: ACCENT,
      borderRadius: 12,
      paddingVertical: 14,
      paddingHorizontal: 16,
      alignItems: "center",
      marginBottom: 10,
    },
    primaryBtnText: { color: "#fff", fontSize: 15, fontWeight: "900" },
    secondaryBtn: {
      backgroundColor: CARD2,
      borderRadius: 12,
      paddingVertical: 13,
      paddingHorizontal: 16,
      alignItems: "center",
      borderWidth: 1,
      borderColor: STROKE,
      marginTop: 12,
    },
    secondaryBtnText: { color: TEXT, fontSize: 14, fontWeight: "800" },
    dangerBtn: {
      backgroundColor: RED,
      borderRadius: 12,
      paddingVertical: 14,
      paddingHorizontal: 16,
      alignItems: "center",
      marginTop: 6,
    },
    dangerBtnText: { color: "#fff", fontSize: 15, fontWeight: "900" },
    btnDisabled: { opacity: 0.55 },
    infoBox: {
      marginTop: 12,
      borderWidth: 1,
      borderColor: STROKE,
      borderRadius: 12,
      padding: 12,
      backgroundColor: CARD2,
    },
    infoTitle: { fontSize: 13, fontWeight: "900", marginBottom: 4 },
    infoText: { color: MUTED, fontSize: 12, lineHeight: 18 },
    memberWrap: { marginBottom: 12 },
    memberCard: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: CARD2,
      borderWidth: 1,
      borderColor: STROKE,
      borderRadius: 14,
      padding: 12,
      marginBottom: 10,
    },
    memberCardActive: {
      borderColor: ACCENT,
      backgroundColor: theme.accentSoft,
    },
    memberTop: { flexDirection: "row", alignItems: "center", marginBottom: 4 },
    memberDot: { width: 12, height: 12, borderRadius: 6, marginRight: 10 },
    memberName: { color: TEXT, fontSize: 14, fontWeight: "900" },
    memberMeta: { color: MUTED, fontSize: 12, fontWeight: "700" },
    memberDeleteBtn: {
      marginLeft: 12,
      width: 34,
      height: 34,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: STROKE,
      backgroundColor: BG,
      alignItems: "center",
      justifyContent: "center",
    },
    memberDeleteText: { color: RED, fontSize: 16, fontWeight: "900" },
    addMemberRow: { flexDirection: "row", alignItems: "center" },
    memberInput: {
      flex: 1,
      backgroundColor: CARD2,
      borderWidth: 1,
      borderColor: STROKE,
      borderRadius: 12,
      color: TEXT,
      paddingHorizontal: 14,
      paddingVertical: 12,
      marginRight: 10,
    },
    memberAddBtn: {
      backgroundColor: ACCENT,
      borderRadius: 12,
      paddingVertical: 12,
      paddingHorizontal: 16,
      alignItems: "center",
      justifyContent: "center",
      minWidth: 76,
    },
    memberAddText: { color: "#fff", fontWeight: "900", fontSize: 14 },
    input: {
      backgroundColor: CARD2,
      borderWidth: 1,
      borderColor: STROKE,
      borderRadius: 12,
      color: TEXT,
      paddingHorizontal: 14,
      paddingVertical: 13,
      fontSize: 15,
    },
    feedbackText: { fontSize: 13, fontWeight: "700", marginTop: 10, marginBottom: 4 },
    unitLabel: { color: MUTED, fontSize: 12, fontWeight: "800", letterSpacing: 0.8, marginBottom: 8 },
    segmentRow: { flexDirection: "row", gap: 10 },
    segmentBtn: {
      flex: 1,
      backgroundColor: CARD2,
      borderWidth: 1,
      borderColor: STROKE,
      borderRadius: 12,
      paddingVertical: 13,
      alignItems: "center",
    },
    segmentBtnOn: { borderColor: ACCENT, backgroundColor: theme.accentSoft },
    segmentText: { color: MUTED, fontSize: 15, fontWeight: "800" },
    segmentTextOn: { color: ACCENT },
  }), [theme]);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.pageTitle}>Settings</Text>
      <Text style={styles.pageSub}>
        Manage your account, plans, household, and app preferences.
      </Text>

      {/* ── Appearance ── */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Appearance</Text>
        <Text style={[styles.cardSub, { marginBottom: 12 }]}>Choose how Kirox looks. Theme applies across the whole app.</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {Object.values(themes).map((t) => {
            const on = themeId === t.id;
            return (
              <TouchableOpacity
                key={t.id}
                style={{
                  width: "31%",
                  borderRadius: 14,
                  borderWidth: on ? 2 : 1,
                  borderColor: on ? t.accent : STROKE,
                  backgroundColor: t.card,
                  paddingVertical: 14,
                  paddingHorizontal: 8,
                  alignItems: "center",
                }}
                onPress={() => setThemeId(t.id)}
                activeOpacity={0.8}
              >
                <Text style={{ fontSize: 24, marginBottom: 5 }}>{t.emoji}</Text>
                <Text style={{ color: t.text, fontSize: 11, fontWeight: "800" }}>{t.name}</Text>
                <View style={{ width: 28, height: 4, borderRadius: 2, backgroundColor: t.accent, marginTop: 6, opacity: on ? 1 : 0.4 }} />
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {/* ── Profile ── */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Profile</Text>
        <TextInput
          style={styles.input}
          placeholder="Display name"
          placeholderTextColor={MUTED}
          value={displayName}
          onChangeText={(t) => { setDisplayName(t); setDisplayNameMsg(null); }}
          autoCorrect={false}
          returnKeyType="done"
          onSubmitEditing={handleChangeDisplayName}
        />
        {displayNameMsg && (
          <Text style={{ color: displayNameMsg.ok ? GREEN : RED, fontSize: 13, marginTop: 8 }}>
            {displayNameMsg.text}
          </Text>
        )}
        <TouchableOpacity
          style={[styles.primaryBtn, { marginTop: 12 }, busy === "display_name" && styles.btnDisabled]}
          onPress={handleChangeDisplayName}
          disabled={!!busy}
        >
          <Text style={styles.primaryBtnText}>
            {busy === "display_name" ? "Saving..." : "Save Name"}
          </Text>
        </TouchableOpacity>
      </View>

      {/* ── Gym Kiosk ── */}
      {onGymModeEnabled && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Gym Mode (Advanced)</Text>
          <Text style={styles.cardText}>
            Keep this off for the core personal app flow. Turn on only if you need kiosk, CCTV, or shared gym setup.
          </Text>
          <View style={{ marginTop: 10, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Text style={{ color: MUTED, fontSize: 13, fontWeight: "700" }}>
              {gymModeEnabled ? "Enabled" : "Disabled"}
            </Text>
            <Switch
              value={!!gymModeEnabled}
              onValueChange={(v) => onGymModeEnabled?.(!!v)}
              trackColor={{ false: theme.border, true: ACCENT + "55" }}
              thumbColor={gymModeEnabled ? ACCENT : MUTED}
            />
          </View>
        </View>
      )}

      {onKioskMode && !!gymModeEnabled && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Gym Kiosk</Text>
          <Text style={styles.cardText}>
            Launch Kirox in kiosk mode — the camera watches for you as you enter the gym and greets you with today's workout.
          </Text>
          <TouchableOpacity style={styles.primaryBtn} onPress={onKioskMode}>
            <Text style={styles.primaryBtnText}>Launch Kiosk Mode</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* ── Gym check-in ── */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Gym Check-in</Text>
        <Text style={styles.cardText}>
          Join your gym with its code and, if you want, set up face check-in so the gym&apos;s Kirox kiosk greets you with today&apos;s workout.
        </Text>
        <TouchableOpacity style={styles.secondaryBtn} onPress={() => router.push("/gymcheckin")}>
          <Text style={styles.secondaryBtnText}>Open Gym Check-in</Text>
        </TouchableOpacity>
      </View>

      {/* ── Account ── */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Account</Text>
        <Text style={styles.cardText}>
          Sign out to switch accounts or end your session.
        </Text>

        <TouchableOpacity
          style={[styles.dangerBtn, busy === "sign_out" && styles.btnDisabled]}
          onPress={signOut}
          disabled={!!busy}
        >
          <Text style={styles.dangerBtnText}>
            {busy === "sign_out" ? "Signing out..." : "Sign out"}
          </Text>
        </TouchableOpacity>
      </View>

      {/* ── Change Password ── */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Change Password</Text>
        <TextInput
          style={styles.input}
          placeholder="New password"
          placeholderTextColor={MUTED}
          secureTextEntry
          value={newPassword}
          onChangeText={(t) => { setNewPassword(t); setPasswordMsg(null); }}
          autoCapitalize="none"
          autoCorrect={false}
        />
        <TextInput
          style={[styles.input, { marginTop: 10 }]}
          placeholder="Confirm new password"
          placeholderTextColor={MUTED}
          secureTextEntry
          value={confirmPassword}
          onChangeText={(t) => { setConfirmPassword(t); setPasswordMsg(null); }}
          autoCapitalize="none"
          autoCorrect={false}
        />
        {passwordMsg && (
          <Text style={[styles.feedbackText, { color: passwordMsg.ok ? GREEN : RED }]}>
            {passwordMsg.text}
          </Text>
        )}
        <TouchableOpacity
          style={[styles.primaryBtn, (!newPassword || !confirmPassword || busy === "change_pw") && styles.btnDisabled]}
          onPress={handleChangePassword}
          disabled={!newPassword || !confirmPassword || !!busy}
        >
          <Text style={styles.primaryBtnText}>
            {busy === "change_pw" ? "Updating…" : "Update Password"}
          </Text>
        </TouchableOpacity>
      </View>

      {/* ── Units ── */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Units</Text>

        <Text style={styles.unitLabel}>Weight</Text>
        <View style={styles.segmentRow}>
          {["kg", "lb"].map((opt) => (
            <TouchableOpacity
              key={opt}
              style={[styles.segmentBtn, units.weight === opt && styles.segmentBtnOn]}
              onPress={() => handleUnitToggle("weight", opt)}
            >
              <Text style={[styles.segmentText, units.weight === opt && styles.segmentTextOn]}>
                {opt}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <Text style={[styles.unitLabel, { marginTop: 14 }]}>Height</Text>
        <View style={styles.segmentRow}>
          {["cm", "in"].map((opt) => (
            <TouchableOpacity
              key={opt}
              style={[styles.segmentBtn, units.height === opt && styles.segmentBtnOn]}
              onPress={() => handleUnitToggle("height", opt)}
            >
              <Text style={[styles.segmentText, units.height === opt && styles.segmentTextOn]}>
                {opt === "in" ? "ft / in" : "cm"}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      {/* ── AI ── */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>AI Coach</Text>
        <View style={styles.row}>
          <Text style={styles.label}>Gemini API Key</Text>
          <Text style={[styles.value, { color: aiReady ? GREEN : RED }]}>
            {aiReady ? "Configured ✓" : "Missing ✗"}
          </Text>
        </View>
        {!aiReady && (
          <Text style={styles.warningText}>
            Add your Gemini API key to app.json under expo.extra.geminiKey to enable the AI coach.
          </Text>
        )}
      </View>

      {/* ── Plans ── */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Plans</Text>
        <Text style={styles.cardText}>
          Rebuild your workout or nutrition plan from your current setup.
        </Text>

        <TouchableOpacity
          style={[styles.primaryBtn, busy && styles.btnDisabled]}
          onPress={() => Alert.alert(
            "Rebuild Workout Plan?",
            "Your current workout plan will be replaced with a new AI-generated plan based on your setup. This cannot be undone.",
            [
              { text: "Cancel", style: "cancel" },
              { text: "Rebuild", style: "destructive", onPress: () => runBusy("rebuild_workout", async () => onRebuildWorkoutPlan?.()) },
            ]
          )}
          disabled={!!busy}
        >
          <Text style={styles.primaryBtnText}>
            {busy === "rebuild_workout" ? "Rebuilding..." : "Rebuild Workout Plan"}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.primaryBtn, { marginTop: 10 }, busy && styles.btnDisabled]}
          onPress={() => Alert.alert(
            "Rebuild Nutrition Plan?",
            "Your current nutrition plan will be replaced based on your current setup. Logged meals are not affected.",
            [
              { text: "Cancel", style: "cancel" },
              { text: "Rebuild", style: "destructive", onPress: () => runBusy("rebuild_nutrition", async () => onRebuildNutritionPlan?.()) },
            ]
          )}
          disabled={!!busy}
        >
          <Text style={styles.primaryBtnText}>
            {busy === "rebuild_nutrition" ? "Rebuilding..." : "Rebuild Nutrition Plan"}
          </Text>
        </TouchableOpacity>
      </View>

      {/* ── Security ── */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Security</Text>
        <View style={styles.row}>
          <Text style={styles.label}>Lock Screen PIN</Text>
          <Text style={[styles.value, { color: pinEnabled ? GREEN : MUTED }]}>
            {pinEnabled ? "Enabled" : "Disabled"}
          </Text>
        </View>

        {!pinEnabled && (
          <TouchableOpacity
            style={[styles.primaryBtn, busy && styles.btnDisabled]}
            onPress={onSetupPin}
            disabled={!!busy}
          >
            <Text style={styles.primaryBtnText}>Enable PIN</Text>
          </TouchableOpacity>
        )}

        {pinEnabled && (
          <TouchableOpacity
            style={[styles.secondaryBtn, busy && styles.btnDisabled]}
            onPress={removePin}
            disabled={!!busy}
          >
            <Text style={styles.secondaryBtnText}>
              {busy === "remove_pin" ? "Removing..." : "Remove PIN"}
            </Text>
          </TouchableOpacity>
        )}
      </View>

      {/* ── Friends & Family ── */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Friends & Family</Text>
        <Text style={styles.cardText}>
          Add people to your app and switch between them easily. This stays focused on planning, sharing, and household access.
        </Text>

        <View style={styles.memberWrap}>
          {members.map((m) => {
            const isActive = m.id === household?.currentMemberId;
            return (
              <TouchableOpacity
                key={m.id}
                style={[styles.memberCard, isActive && styles.memberCardActive]}
                onPress={() => handleSelectMember(m.id)}
                activeOpacity={0.85}
              >
                <View style={{ flex: 1 }}>
                  <View style={styles.memberTop}>
                    <View style={[styles.memberDot, { backgroundColor: m.color }]} />
                    <Text style={styles.memberName}>{m.name}</Text>
                  </View>
                  <Text style={styles.memberMeta}>
                    {isActive ? "Active — tap another to switch" : "Tap to switch"}
                  </Text>
                </View>
                {members.length > 1 && (
                  <TouchableOpacity
                    style={styles.memberDeleteBtn}
                    onPress={() => handleRemoveMember(m.id, m.name)}
                  >
                    <Text style={styles.memberDeleteText}>✕</Text>
                  </TouchableOpacity>
                )}
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={styles.addMemberRow}>
          <TextInput
            style={styles.memberInput}
            placeholder="Add friend or family name..."
            placeholderTextColor={MUTED}
            value={newMemberName}
            onChangeText={setNewMemberName}
            onSubmitEditing={handleAddMember}
            returnKeyType="done"
          />
          <TouchableOpacity
            style={[styles.memberAddBtn, !canAddMember && styles.btnDisabled]}
            onPress={handleAddMember}
            disabled={!canAddMember || !!busy}
          >
            <Text style={styles.memberAddText}>
              {busy === "add_member" ? "..." : "Add"}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* ── Diagnostics ── */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Diagnostics</Text>
        {[
          { label: "Supabase",      value: diag?.supabaseState ?? "checking…",  ok: diag?.supabaseState === "connected" },
          { label: "AI proxy",      value: aiReady ? "configured" : "not configured", ok: aiReady },
          { label: "Sync",          value: syncStatus.label,                    ok: syncStatus.state === "synced" || syncStatus.state === "syncing" },
          { label: "Notifications", value: diag?.notifState ?? "checking…",     ok: diag?.notifState === "granted" },
          { label: "Maps",          value: diag?.mapsState ?? "checking…",      ok: diag?.mapsState === "available" },
          { label: "Speech",        value: diag?.speechState ?? "checking…",    ok: diag?.speechState === "available" },
        ].map(({ label, value, ok }, i, arr) => (
          <View key={label} style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 8, borderBottomWidth: i < arr.length - 1 ? 1 : 0, borderBottomColor: STROKE }}>
            <Text style={styles.cardText}>{label}</Text>
            <Text style={{ color: ok ? GREEN : AMBER, fontSize: 12, fontWeight: "700" }}>{value}</Text>
          </View>
        ))}
      </View>

      {/* ── About ── */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>About</Text>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: STROKE }}>
          <Text style={styles.cardText}>Version</Text>
          <Text style={{ color: TEXT, fontSize: 14, fontWeight: "800" }}>{APP_VERSION}</Text>
        </View>

        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 8 }}>
          <Text style={styles.cardText}>AI Coach</Text>
          <Text style={{ color: aiReady ? GREEN : AMBER, fontSize: 13, fontWeight: "800" }}>{aiReady ? "Configured ✓" : "Not configured"}</Text>
        </View>
      </View>

      {/* ── Danger zone ── */}
      <View style={styles.card}>
        <Text style={[styles.cardTitle, { color: RED }]}>Danger Zone</Text>
        <Text style={styles.cardText}>
          Factory reset wipes all local data on this device for every account, then signs you out. Cloud backups for other accounts are not deleted.
        </Text>

        <TouchableOpacity
          style={[styles.dangerBtn, busy && styles.btnDisabled]}
          onPress={resetApp}
          disabled={!!busy}
        >
          <Text style={styles.dangerBtnText}>
            {busy === "factory_reset" ? "Resetting..." : "Factory Reset"}
          </Text>
        </TouchableOpacity>

        <View style={[styles.infoBox, { borderColor: "rgba(245,158,11,0.25)" }]}>
          <Text style={[styles.infoTitle, { color: AMBER }]}>Heads up</Text>
          <Text style={styles.infoText}>
            This wipes the lot. Big red mushroom territory.
          </Text>
        </View>
      </View>
    </ScrollView>
  );
}

