import * as SecureStore from "expo-secure-store";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

const KIROX_LOGO = require("../kirox_x_icon.png");
const PIN_KEY = "kirox_user_pin";
const MIN_PIN_LEN = 4;
const MAX_PIN_LEN = 6;
const AUTO_SUBMIT_DELAY_MS = 450;

export default function LockScreen({ mode, onSetupComplete, onUnlockSuccess }) {
  const isSetup = mode === "setup";

  const [step, setStep] = useState("enter"); // setup: enter | confirm
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [savedPin, setSavedPin] = useState("");
  const [loadingSavedPin, setLoadingSavedPin] = useState(!isSetup);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const submitGuard = useRef(false);

  const activePin = isSetup && step === "confirm" ? confirmPin : pin;

  const heading = useMemo(() => {
    if (!isSetup) return "Enter your PIN";
    return step === "enter" ? "Create a PIN" : "Confirm your PIN";
  }, [isSetup, step]);

  const subheading = useMemo(() => {
    if (!isSetup) {
      return savedPin
        ? `Enter your ${savedPin.length}-digit PIN`
        : "Enter your PIN to continue";
    }

    return step === "enter"
      ? "Choose a 4 to 6 digit PIN"
      : "Re-enter the same PIN to confirm";
  }, [isSetup, step, savedPin]);

  useEffect(() => {
    let mounted = true;

    (async () => {
      if (isSetup) {
        setLoadingSavedPin(false);
        return;
      }

      try {
        setLoadingSavedPin(true);
        const stored = (await SecureStore.getItemAsync(PIN_KEY)) || "";
        if (!mounted) return;
        setSavedPin(stored);

        if (!stored) {
          setError("No PIN found. Please set one up first.");
        }
      } catch (e) {
        if (!mounted) return;
        setError("Unable to access saved PIN.");
      } finally {
        if (mounted) setLoadingSavedPin(false);
      }
    })();

    return () => {
      mounted = false;
    };
  }, [isSetup]);

  useEffect(() => {
    setError("");
  }, [step]);

  const handleKey = (digit) => {
    if (submitting || loadingSavedPin) return;
    setError("");

    if (isSetup) {
      if (step === "enter") {
        setPin((prev) => (prev.length >= MAX_PIN_LEN ? prev : prev + digit));
      } else {
        setConfirmPin((prev) =>
          prev.length >= MAX_PIN_LEN ? prev : prev + digit
        );
      }
    } else {
      setPin((prev) => (prev.length >= MAX_PIN_LEN ? prev : prev + digit));
    }
  };

  const handleDelete = () => {
    if (submitting || loadingSavedPin) return;

    if (isSetup) {
      if (step === "enter") {
        setPin((prev) => prev.slice(0, -1));
      } else {
        setConfirmPin((prev) => prev.slice(0, -1));
      }
    } else {
      setPin((prev) => prev.slice(0, -1));
    }
  };

  const handleSubmit = async () => {
    if (submitGuard.current || submitting || loadingSavedPin) return;

    submitGuard.current = true;
    setSubmitting(true);

    try {
      if (isSetup) {
        if (step === "enter") {
          if (pin.length < MIN_PIN_LEN) {
            setError("PIN must be 4 to 6 digits");
            return;
          }

          setStep("confirm");
          setConfirmPin("");
          return;
        }

        if (confirmPin.length < MIN_PIN_LEN) {
          setError("PIN must be 4 to 6 digits");
          return;
        }

        if (confirmPin !== pin) {
          setError("PINs do not match");
          setConfirmPin("");
          return;
        }

        await SecureStore.setItemAsync(PIN_KEY, pin);
        onSetupComplete?.(pin);
        return;
      }

      const stored = savedPin || (await SecureStore.getItemAsync(PIN_KEY)) || "";

      if (!stored) {
        setError("No PIN found. Please set one up first.");
        return;
      }

      if (pin === stored) {
        onUnlockSuccess?.();
      } else {
        setError("Wrong PIN");
        setPin("");
      }
    } finally {
      setSubmitting(false);
      setTimeout(() => {
        submitGuard.current = false;
      }, 150);
    }
  };

  useEffect(() => {
    if (loadingSavedPin || submitting) return;

    const current = activePin;

    if (isSetup) {
      if (step === "enter") {
        if (current.length < MIN_PIN_LEN) return;

        const timer = setTimeout(() => {
          handleSubmit();
        }, AUTO_SUBMIT_DELAY_MS);

        return () => clearTimeout(timer);
      }

      if (step === "confirm") {
        if (current.length < MIN_PIN_LEN) return;
        if (pin.length >= MIN_PIN_LEN && current.length !== pin.length) return;

        const timer = setTimeout(() => {
          handleSubmit();
        }, AUTO_SUBMIT_DELAY_MS);

        return () => clearTimeout(timer);
      }

      return;
    }

    if (!savedPin) {
      if (current.length < MIN_PIN_LEN) return;

      const timer = setTimeout(() => {
        handleSubmit();
      }, AUTO_SUBMIT_DELAY_MS);

      return () => clearTimeout(timer);
    }

    if (current.length !== savedPin.length) return;

    const timer = setTimeout(() => {
      handleSubmit();
    }, 120);

    return () => clearTimeout(timer);
  }, [activePin, isSetup, step, savedPin, loadingSavedPin, submitting, pin, confirmPin]);

  const dotsFilled = activePin.length;

  const renderKey = (label, onPress, kind = "normal") => {
    if (label === "") {
      return <View style={[styles.key, styles.keySpacer]} />;
    }

    return (
      <TouchableOpacity
        key={`${kind}_${label}`}
        style={[
          styles.key,
          kind === "action" && styles.keyAction,
          (submitting || loadingSavedPin) && styles.keyDisabled,
        ]}
        onPress={onPress}
        disabled={submitting || loadingSavedPin}
        activeOpacity={0.85}
      >
        <Text style={styles.keyText}>{label}</Text>
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.logoWrap}>
        <Image source={KIROX_LOGO} style={styles.logo} />
        <Text style={styles.dateText}>
          {new Date().toLocaleDateString(undefined, {
            weekday: "long",
            day: "numeric",
            month: "long",
          })}
        </Text>
      </View>

      <Text style={styles.title}>{heading}</Text>
      <Text style={styles.subtitle}>{subheading}</Text>

      {error ? <Text style={styles.error}>{error}</Text> : <View style={styles.errorSpacer} />}

      <View style={styles.pinDotsRow}>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <View
            key={i}
            style={[styles.pinDot, dotsFilled > i && styles.pinDotFilled]}
          />
        ))}
      </View>

      {loadingSavedPin ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator color="#3b82f6" />
          <Text style={styles.loadingText}>Checking PIN…</Text>
        </View>
      ) : (
        <View style={styles.keypad}>
          {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((num) =>
            renderKey(String(num), () => handleKey(String(num)))
          )}
          {renderKey("", null)}
          {renderKey("0", () => handleKey("0"))}
          {renderKey("⌫", handleDelete, "action")}
        </View>
      )}

      <TouchableOpacity
        style={[
          styles.submitBtn,
          (submitting || loadingSavedPin) && styles.submitBtnDisabled,
        ]}
        onPress={handleSubmit}
        disabled={submitting || loadingSavedPin}
        activeOpacity={0.9}
      >
        {submitting ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <Text style={styles.submitText}>
            {isSetup
              ? step === "enter"
                ? "Continue"
                : "Confirm PIN"
              : "Unlock"}
          </Text>
        )}
      </TouchableOpacity>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#050509",
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 24,
  },

  logoWrap: {
    alignItems: "center",
    marginBottom: 28,
  },
  logo: {
    width: 120,
    height: 120,
    resizeMode: "contain",
  },
  dateText: {
    color: "#64748b",
    fontSize: 14,
    marginTop: 12,
  },

  title: {
    color: "#f8fafc",
    fontSize: 26,
    fontWeight: "900",
    marginBottom: 6,
  },
  subtitle: {
    color: "#94a3b8",
    fontSize: 14,
    textAlign: "center",
    marginBottom: 8,
  },

  error: {
    color: "#ef4444",
    fontSize: 14,
    fontWeight: "700",
    marginBottom: 12,
    minHeight: 20,
    textAlign: "center",
  },
  errorSpacer: {
    height: 32,
  },

  pinDotsRow: {
    flexDirection: "row",
    marginBottom: 34,
    gap: 12,
  },
  pinDot: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: "#64748b",
    backgroundColor: "transparent",
  },
  pinDotFilled: {
    backgroundColor: "#3b82f6",
    borderColor: "#3b82f6",
  },

  loadingWrap: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 280,
  },
  loadingText: {
    color: "#94a3b8",
    fontSize: 14,
    marginTop: 12,
    fontWeight: "700",
  },

  keypad: {
    flexDirection: "row",
    flexWrap: "wrap",
    width: 276,
    gap: 12,
    justifyContent: "center",
  },
  key: {
    width: 84,
    height: 84,
    backgroundColor: "#1e293b",
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  keySpacer: {
    backgroundColor: "transparent",
  },
  keyAction: {
    backgroundColor: "#162235",
  },
  keyDisabled: {
    opacity: 0.5,
  },
  keyText: {
    color: "#e2e8f0",
    fontSize: 28,
    fontWeight: "900",
  },

  submitBtn: {
    marginTop: 28,
    minWidth: 180,
    backgroundColor: "#3b82f6",
    paddingHorizontal: 40,
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  submitBtnDisabled: {
    opacity: 0.6,
  },
  submitText: {
    color: "#fff",
    fontWeight: "900",
    fontSize: 16,
  },
});