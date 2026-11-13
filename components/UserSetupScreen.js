// components/UserSetupScreen.js
import { useEffect, useState } from "react";
import {
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { supabase } from "../lib/supabase";
import { saveUserProfile } from "./workoutStore";

const KIROX_LOGO = require("../kirox_x_icon.png");

// Turns "steve.doyle@hotmail.com" into "Steve Doyle"
function nameFromEmail(emailStr = "") {
  const local = emailStr.split("@")[0] || "";
  return local
    .replace(/[._\-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

export default function UserSetupScreen({ onComplete }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  // Auto-fill email from the account they signed in with
  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      const authEmail = data?.user?.email || "";
      if (authEmail) {
        setEmail(authEmail);
        // Pre-fill name too if they haven't typed one yet
        setName((prev) => prev || nameFromEmail(authEmail));
      }
    });
  }, []);

  const makePayload = () => {
    // Use typed name, or derive from email, or fall back to "You"
    const resolvedName = name.trim() || nameFromEmail(email.trim()) || "You";
    return {
      name: resolvedName,
      email: email.trim(),
      phone: phone.trim(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  };

  const persistProfileAndContinue = async (payload) => {
    try {
      setSaving(true);
      const saved = await saveUserProfile(payload, { syncCloud: true });
      if (!saved || !saved.name) {
        Alert.alert("Save failed", "Profile did not persist. Try again.");
        return;
      }
      onComplete?.(saved);
    } catch (e) {
      Alert.alert("Save failed", String(e?.message || e || "Unknown error"));
    } finally {
      setSaving(false);
    }
  };

  const handleContinue = async () => {
    if (!name.trim()) {
      setError("Please enter a name, or tap Skip.");
      return;
    }
    setError("");
    await persistProfileAndContinue(makePayload());
  };

  const handleSkip = async () => {
    setError("");
    await persistProfileAndContinue(makePayload());
  };

  const formattedDate = new Date().toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={Platform.OS === "ios" ? 60 : 0}
      >
        <ScrollView
          style={styles.container}
          contentContainerStyle={{ flexGrow: 1, justifyContent: "center" }}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.brandHeader}>
            <Image source={KIROX_LOGO} style={styles.logo} resizeMode="contain" />
            <Text style={styles.dateText}>{formattedDate}</Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.title}>Set up your profile</Text>
            <Text style={styles.subtitle}>
              Quick basics first. Goals + training + nutrition comes next.
            </Text>

            <Text style={styles.sectionLabel}>About you</Text>
            <Text style={styles.sectionHint}>
              Saved to your Kirox account — each login gets its own setup.
            </Text>

            <View style={styles.fieldBlock}>
              <Text style={styles.fieldLabel}>
                Name <Text style={styles.required}>*</Text>
              </Text>
              <TextInput
                style={styles.input}
                placeholder="What should we call you?"
                placeholderTextColor="#6b7280"
                value={name}
                onChangeText={setName}
              />
            </View>

            <View style={styles.fieldBlock}>
              <Text style={styles.fieldLabel}>Email</Text>
              <TextInput
                style={styles.input}
                placeholder="Email address"
                placeholderTextColor="#6b7280"
                keyboardType="email-address"
                autoCapitalize="none"
                value={email}
                onChangeText={setEmail}
              />
            </View>

            <View style={styles.fieldBlock}>
              <Text style={styles.fieldLabel}>Phone</Text>
              <TextInput
                style={styles.input}
                placeholder="Phone number"
                placeholderTextColor="#6b7280"
                keyboardType="phone-pad"
                value={phone}
                onChangeText={setPhone}
              />
            </View>

            <Text style={styles.footerHint}>
              You can change this later in Settings.
            </Text>

            {error ? <Text style={styles.error}>{error}</Text> : null}

            <View style={styles.buttonRow}>
              <TouchableOpacity
                style={[styles.secondaryBtn, saving && { opacity: 0.6 }]}
                onPress={handleSkip}
                disabled={saving}
              >
                <Text style={styles.secondaryText}>
                  {saving ? "Saving…" : "Skip for now"}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.primaryBtn, saving && { opacity: 0.6 }]}
                onPress={handleContinue}
                disabled={saving}
              >
                <Text style={styles.primaryText}>
                  {saving ? "Saving…" : "Continue"}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#050509" },
  container: { flex: 1, backgroundColor: "#050509", paddingHorizontal: 20 },

  brandHeader: { alignItems: "center", marginBottom: 24 },
  logo: { width: 80, height: 80, marginBottom: 6 },
  dateText: { color: "#9ca3af", fontSize: 13, marginTop: 4 },

  card: {
    backgroundColor: "#0b0c10",
    borderRadius: 24,
    padding: 18,
    borderWidth: 1,
    borderColor: "#1f2933",
  },

  title: { color: "#F9FAFB", fontSize: 18, fontWeight: "700", marginBottom: 4 },
  subtitle: { color: "#9ca3af", fontSize: 12, marginBottom: 16 },

  sectionLabel: { color: "#e5e7eb", fontSize: 13, fontWeight: "600" },
  sectionHint: { color: "#6b7280", fontSize: 11, marginBottom: 14, marginTop: 2 },

  fieldBlock: { marginBottom: 12 },
  fieldLabel: { color: "#d1d5db", fontSize: 12, marginBottom: 6 },
  required: { color: "#f97373" },

  input: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#1f2937",
    backgroundColor: "#020617",
    paddingHorizontal: 14,
    paddingVertical: 10,
    color: "#e5e7eb",
    fontSize: 13,
  },

  footerHint: { color: "#6b7280", fontSize: 11, marginTop: 8 },
  error: { color: "#f97373", fontSize: 11, marginTop: 6 },

  buttonRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 18,
  },
  secondaryBtn: {
    flex: 1,
    marginRight: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#4b5563",
    paddingVertical: 10,
    alignItems: "center",
  },
  secondaryText: { color: "#e5e7eb", fontSize: 13, fontWeight: "600" },

  primaryBtn: {
    flex: 1,
    marginLeft: 6,
    borderRadius: 999,
    paddingVertical: 10,
    alignItems: "center",
    backgroundColor: "#f9fafb",
  },
  primaryText: { color: "#020617", fontSize: 13, fontWeight: "700" },
});