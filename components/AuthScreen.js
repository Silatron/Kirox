// components/AuthScreen.js
import { useState } from "react";
import {
    ActivityIndicator,
    Image,
    KeyboardAvoidingView,
    Platform,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { supabase } from "../lib/supabase";

const KIROX_LOGO = require("../assets/kirox-logo.png.png");

const BG = "#050509";
const CARD = "#0b0f1a";
const BORDER = "#1a2332";
const TEXT = "#E8F0FE";
const MUTED = "#6B7E96";
const ACCENT = "#3B82F6";
const GREEN = "#22C55E";
const RED = "#EF4444";

export default function AuthScreen() {
  const [mode, setMode] = useState("signin"); // "signin" | "signup" | "forgot"
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState({ text: "", ok: true });

  function setMsg(text, ok = true) {
    setMessage({ text, ok });
  }

  async function handleSignIn() {
    if (!email.trim() || !password.trim()) {
      setMsg("Please enter your email and password.", false);
      return;
    }
    try {
      setLoading(true);
      setMsg("");
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) throw error;
      // App will automatically navigate away once session is detected
    } catch (err) {
      setMsg(err?.message || "Could not sign in. Check your details and try again.", false);
    } finally {
      setLoading(false);
    }
  }

  async function handleSignUp() {
    if (!email.trim() || !password.trim()) {
      setMsg("Please enter an email and password.", false);
      return;
    }
    if (password.length < 6) {
      setMsg("Password must be at least 6 characters.", false);
      return;
    }
    try {
      setLoading(true);
      setMsg("");
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
      });
      if (error) throw error;
      if (data?.session) {
        setMsg("Account created — welcome to Kirox!", true);
      } else {
        setMsg("Account created! Check your email to confirm it, then sign in.", true);
        setMode("signin");
      }
    } catch (err) {
      setMsg(err?.message || "Could not create account. Try again.", false);
    } finally {
      setLoading(false);
    }
  }

  async function handleForgotPassword() {
    if (!email.trim()) {
      setMsg("Enter your email address above first.", false);
      return;
    }
    try {
      setLoading(true);
      setMsg("");
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim());
      if (error) throw error;
      setMsg("Password reset email sent — check your inbox.", true);
      setMode("signin");
    } catch (err) {
      setMsg(err?.message || "Could not send reset email.", false);
    } finally {
      setLoading(false);
    }
  }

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
      >
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
        >
          {/* Logo */}
          <View style={styles.brandWrap}>
            <Image source={KIROX_LOGO} style={styles.logo} resizeMode="contain" />
            <Text style={styles.tagline}>AI-powered Personal Operating System</Text>
            <Text style={styles.dateText}>{formattedDate}</Text>
          </View>

          {/* Card */}
          <View style={styles.card}>

            {/* Tabs — only show for signin/signup */}
            {mode !== "forgot" && (
              <View style={styles.tabs}>
                <TouchableOpacity
                  style={[styles.tab, mode === "signin" && styles.tabActive]}
                  onPress={() => { setMode("signin"); setMsg(""); }}
                >
                  <Text style={[styles.tabText, mode === "signin" && styles.tabTextActive]}>
                    Sign in
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.tab, mode === "signup" && styles.tabActive]}
                  onPress={() => { setMode("signup"); setMsg(""); }}
                >
                  <Text style={[styles.tabText, mode === "signup" && styles.tabTextActive]}>
                    Create account
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            {/* Forgot password heading */}
            {mode === "forgot" && (
              <View style={{ marginBottom: 20 }}>
                <Text style={styles.title}>Reset password</Text>
                <Text style={styles.subtitle}>
                  Enter your email and we&apos;ll send you a reset link.
                </Text>
              </View>
            )}

            {/* Email */}
            <Text style={styles.label}>Email</Text>
            <TextInput
              style={styles.input}
              value={email}
              onChangeText={setEmail}
              placeholder="your@email.com"
              placeholderTextColor={MUTED}
              autoCapitalize="none"
              keyboardType="email-address"
            />

            {/* Password — hidden on forgot screen */}
            {mode !== "forgot" && (
              <>
                <Text style={styles.label}>Password</Text>
                <TextInput
                  style={styles.input}
                  value={password}
                  onChangeText={setPassword}
                  placeholder={mode === "signup" ? "Min. 6 characters" : "Password"}
                  placeholderTextColor={MUTED}
                  secureTextEntry
                />
              </>
            )}

            {/* Message */}
            {!!message.text && (
              <Text style={[styles.message, { color: message.ok ? GREEN : RED }]}>
                {message.text}
              </Text>
            )}

            {/* Primary button */}
            {loading ? (
              <ActivityIndicator color={ACCENT} style={{ marginTop: 20 }} />
            ) : (
              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={
                  mode === "signin"
                    ? handleSignIn
                    : mode === "signup"
                    ? handleSignUp
                    : handleForgotPassword
                }
              >
                <Text style={styles.primaryBtnText}>
                  {mode === "signin"
                    ? "Sign in"
                    : mode === "signup"
                    ? "Create account"
                    : "Send reset link"}
                </Text>
              </TouchableOpacity>
            )}

            {/* Forgot password link */}
            {mode === "signin" && (
              <TouchableOpacity
                style={styles.linkBtn}
                onPress={() => { setMode("forgot"); setMsg(""); }}
              >
                <Text style={styles.linkText}>Forgot your password?</Text>
              </TouchableOpacity>
            )}

            {/* Back link on forgot screen */}
            {mode === "forgot" && (
              <TouchableOpacity
                style={styles.linkBtn}
                onPress={() => { setMode("signin"); setMsg(""); }}
              >
                <Text style={styles.linkText}>Back to sign in</Text>
              </TouchableOpacity>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: BG },
  scroll: {
    flexGrow: 1,
    justifyContent: "center",
    paddingHorizontal: 20,
    paddingVertical: 40,
  },

  brandWrap: { alignItems: "center", marginBottom: 32 },
  logo: { width: 220, height: 110, marginBottom: 6 },
  tagline: { color: ACCENT, fontSize: 12, fontWeight: "700", letterSpacing: 0.5, textTransform: "uppercase", marginBottom: 2 },
  dateText: { color: MUTED, fontSize: 13, marginTop: 4 },

  card: {
    backgroundColor: CARD,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: BORDER,
    padding: 22,
  },

  tabs: {
    flexDirection: "row",
    backgroundColor: "#070c14",
    borderRadius: 12,
    padding: 4,
    marginBottom: 22,
  },
  tab: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 9,
    alignItems: "center",
  },
  tabActive: { backgroundColor: ACCENT },
  tabText: { color: MUTED, fontWeight: "700", fontSize: 13 },
  tabTextActive: { color: "#fff" },

  title: { color: TEXT, fontSize: 18, fontWeight: "800", marginBottom: 4 },
  subtitle: { color: MUTED, fontSize: 13, lineHeight: 18 },

  label: { color: MUTED, fontSize: 12, fontWeight: "600", marginBottom: 6 },
  input: {
    backgroundColor: "#070c14",
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
    color: TEXT,
    fontSize: 14,
    marginBottom: 14,
  },

  message: {
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 10,
    fontWeight: "600",
  },

  primaryBtn: {
    backgroundColor: ACCENT,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 4,
  },
  primaryBtnText: { color: "#fff", fontWeight: "800", fontSize: 15 },

  linkBtn: { alignItems: "center", marginTop: 16 },
  linkText: { color: MUTED, fontSize: 13, fontWeight: "600" },
});