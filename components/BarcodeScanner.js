// components/Barcodescanner.js
import { useCallback, useEffect, useMemo, useState } from "react";
import {
    ActivityIndicator,
    KeyboardAvoidingView,
    Modal,
    Platform,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from "react-native";
import { lookupFoodByBarcode } from "./nutritionStore";

const BG = "#050509";
const CARD = "#0F172A";
const CARD_ALT = "#111827";
const BORDER = "#1E293B";
const TEXT = "#E5E7EB";
const MUTED = "#94A3B8";
const ACCENT = "#3B82F6";
const SUCCESS = "#22C55E";
const WARNING = "#F59E0B";
const DANGER = "#EF4444";

const DEMO_CODES = [
  { code: "9300675000315", label: "Coke Zero" },
  { code: "5000159484695", label: "Mars Bar" },
  { code: "9415007000016", label: "Chicken Breast" },
  { code: "9400553000159", label: "Firm Tofu" },
];

function cleanText(v, fallback = "") {
  const out = String(v ?? "").trim();
  return out || fallback;
}

function normaliseCode(v) {
  return cleanText(v).replace(/\D/g, "");
}

function resolveDetectedPayload(code, hit) {
  return {
    barcode: code,
    code,
    food: hit || null,
    found: !!hit,
  };
}

export default function Barcodescanner({
  visible = true,
  onClose,
  onDetected,
  onScanned,
  onFound,
  onSelectFood,
  onPickFood,
  title = "Barcode Scanner",
}) {
  const [barcode, setBarcode] = useState("");
  const [loading, setLoading] = useState(false);
  const [searchedCode, setSearchedCode] = useState("");
  const [result, setResult] = useState(null);
  const [errorText, setErrorText] = useState("");

  useEffect(() => {
    if (!visible) {
      setBarcode("");
      setLoading(false);
      setSearchedCode("");
      setResult(null);
      setErrorText("");
    }
  }, [visible]);

  const cleanedBarcode = useMemo(() => normaliseCode(barcode), [barcode]);

  const emitResult = useCallback(
    (code, hit) => {
      const payload = resolveDetectedPayload(code, hit);

      if (typeof onDetected === "function") onDetected(payload);
      if (typeof onScanned === "function") onScanned(payload);
      if (typeof onFound === "function" && hit) onFound(hit);
      if (typeof onSelectFood === "function" && hit) onSelectFood(hit);
      if (typeof onPickFood === "function" && hit) onPickFood(hit);
    },
    [onDetected, onScanned, onFound, onSelectFood, onPickFood]
  );

  const handleLookup = useCallback(
    async (codeOverride = "") => {
      const code = normaliseCode(codeOverride || cleanedBarcode);

      if (!code) {
        setErrorText("Enter a barcode to search.");
        setResult(null);
        setSearchedCode("");
        return;
      }

      try {
        setLoading(true);
        setErrorText("");
        setSearchedCode(code);

        const hit = await lookupFoodByBarcode(code);
        setResult(hit || null);

        emitResult(code, hit || null);
      } catch (e) {
        console.log("BARCODE LOOKUP ERROR", e?.message || e);
        setResult(null);
        setErrorText("Barcode lookup failed.");
      } finally {
        setLoading(false);
      }
    },
    [cleanedBarcode, emitResult]
  );

  const handleUseItem = useCallback(() => {
    if (!result) return;
    emitResult(searchedCode || cleanedBarcode, result);
    if (typeof onClose === "function") onClose();
  }, [result, searchedCode, cleanedBarcode, emitResult, onClose]);

  const content = (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={styles.flex}
    >
      <View style={styles.sheet}>
        <View style={styles.header}>
          <View style={styles.headerTextWrap}>
            <Text style={styles.title}>{title}</Text>
            <Text style={styles.subtitle}>
              Camera scanning is not installed, so this fallback uses manual barcode entry.
            </Text>
          </View>

          <TouchableOpacity
            style={styles.closeBtn}
            onPress={onClose}
            activeOpacity={0.85}
          >
            <Text style={styles.closeBtnText}>Close</Text>
          </TouchableOpacity>
        </View>

        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.heroCard}>
            <Text style={styles.heroTitle}>Manual Barcode Search</Text>
            <Text style={styles.heroText}>
              Paste or type the barcode digits below, then search.
            </Text>

            <TextInput
              value={barcode}
              onChangeText={(t) => {
                setBarcode(normaliseCode(t));
                setErrorText("");
              }}
              placeholder="Enter barcode"
              placeholderTextColor={MUTED}
              keyboardType="number-pad"
              style={styles.input}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              onSubmitEditing={() => handleLookup()}
            />

            <TouchableOpacity
              style={[styles.primaryBtn, !cleanedBarcode && styles.primaryBtnDisabled]}
              onPress={() => handleLookup()}
              activeOpacity={0.9}
              disabled={!cleanedBarcode || loading}
            >
              {loading ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={styles.primaryBtnText}>Search barcode</Text>
              )}
            </TouchableOpacity>

            {!!errorText && <Text style={styles.errorText}>{errorText}</Text>}
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Quick test codes</Text>
            <Text style={styles.sectionSub}>
              Tap one to test lookup without typing.
            </Text>

            <View style={styles.demoGrid}>
              {DEMO_CODES.map((item) => (
                <TouchableOpacity
                  key={item.code}
                  style={styles.demoCard}
                  onPress={() => {
                    setBarcode(item.code);
                    handleLookup(item.code);
                  }}
                  activeOpacity={0.88}
                >
                  <Text style={styles.demoLabel}>{item.label}</Text>
                  <Text style={styles.demoCode}>{item.code}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Lookup result</Text>

            {loading ? (
              <View style={styles.resultCard}>
                <ActivityIndicator color={ACCENT} />
                <Text style={styles.resultMuted}>Looking up barcode...</Text>
              </View>
            ) : result ? (
              <View style={styles.resultCard}>
                <View style={styles.resultHeader}>
                  <Text style={styles.resultName}>{result.name || "Food found"}</Text>
                  <View style={styles.badgeSuccess}>
                    <Text style={styles.badgeText}>Matched</Text>
                  </View>
                </View>

                <Text style={styles.resultMeta}>
                  {result.brand ? `${result.brand} · ` : ""}
                  {result.category || "food"}
                </Text>

                <View style={styles.macroRow}>
                  <View style={styles.macroBox}>
                    <Text style={styles.macroLabel}>Calories</Text>
                    <Text style={styles.macroValue}>
                      {Number(result.calories || result.kcal || result.cal || 0)}
                    </Text>
                  </View>

                  <View style={styles.macroBox}>
                    <Text style={styles.macroLabel}>Protein</Text>
                    <Text style={styles.macroValue}>
                      {Number(result?.macros?.proteinG || 0)}g
                    </Text>
                  </View>

                  <View style={styles.macroBox}>
                    <Text style={styles.macroLabel}>Carbs</Text>
                    <Text style={styles.macroValue}>
                      {Number(result?.macros?.carbsG || 0)}g
                    </Text>
                  </View>

                  <View style={styles.macroBox}>
                    <Text style={styles.macroLabel}>Fats</Text>
                    <Text style={styles.macroValue}>
                      {Number(result?.macros?.fatsG || 0)}g
                    </Text>
                  </View>
                </View>

                <Text style={styles.resultMeta}>
                  Barcode: {searchedCode || cleanedBarcode}
                </Text>

                <TouchableOpacity
                  style={styles.useBtn}
                  onPress={handleUseItem}
                  activeOpacity={0.9}
                >
                  <Text style={styles.useBtnText}>Use this item</Text>
                </TouchableOpacity>
              </View>
            ) : searchedCode ? (
              <View style={styles.resultCard}>
                <View style={styles.resultHeader}>
                  <Text style={styles.resultName}>No match found</Text>
                  <View style={styles.badgeWarn}>
                    <Text style={styles.badgeText}>No result</Text>
                  </View>
                </View>

                <Text style={styles.resultMuted}>
                  No saved food match exists for barcode {searchedCode}.
                </Text>
              </View>
            ) : (
              <View style={styles.resultCard}>
                <Text style={styles.resultMuted}>
                  Search a barcode to see the matched food here.
                </Text>
              </View>
            )}
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Why this screen changed</Text>
            <View style={styles.infoCard}>
              <Text style={styles.infoText}>
                Your project does not currently have the camera package installed, so this
                fallback keeps Nutrition working instead of crashing.
              </Text>
              <Text style={styles.infoHint}>
                Later, real camera scanning can be restored by installing the Expo camera package.
              </Text>
            </View>
          </View>
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  );

  if (visible === false) return null;

  return (
    <Modal visible={!!visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <View style={styles.modalWrap}>{content}</View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },

  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "flex-end",
  },

  modalWrap: {
    maxHeight: "92%",
    minHeight: "70%",
    backgroundColor: BG,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: BORDER,
  },

  sheet: {
    flex: 1,
    backgroundColor: BG,
  },

  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 12,
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: BORDER,
    backgroundColor: CARD,
  },

  headerTextWrap: {
    flex: 1,
  },

  title: {
    color: TEXT,
    fontSize: 22,
    fontWeight: "900",
    marginBottom: 4,
  },

  subtitle: {
    color: MUTED,
    fontSize: 13,
    lineHeight: 18,
  },

  closeBtn: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: "#172033",
    borderWidth: 1,
    borderColor: BORDER,
  },

  closeBtnText: {
    color: TEXT,
    fontSize: 12,
    fontWeight: "800",
  },

  content: {
    padding: 18,
    paddingBottom: 34,
  },

  heroCard: {
    backgroundColor: CARD,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: BORDER,
    padding: 16,
    marginBottom: 18,
  },

  heroTitle: {
    color: TEXT,
    fontSize: 18,
    fontWeight: "900",
    marginBottom: 6,
  },

  heroText: {
    color: MUTED,
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 14,
  },

  input: {
    backgroundColor: CARD_ALT,
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 14,
    color: TEXT,
    fontSize: 16,
    fontWeight: "700",
    marginBottom: 12,
  },

  primaryBtn: {
    backgroundColor: ACCENT,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: "center",
    justifyContent: "center",
  },

  primaryBtnDisabled: {
    opacity: 0.55,
  },

  primaryBtnText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "900",
  },

  errorText: {
    color: DANGER,
    fontSize: 12,
    fontWeight: "700",
    marginTop: 10,
  },

  section: {
    marginBottom: 18,
  },

  sectionTitle: {
    color: TEXT,
    fontSize: 15,
    fontWeight: "900",
    marginBottom: 4,
  },

  sectionSub: {
    color: MUTED,
    fontSize: 12,
    lineHeight: 17,
    marginBottom: 10,
  },

  demoGrid: {
    gap: 10,
  },

  demoCard: {
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 16,
    padding: 14,
  },

  demoLabel: {
    color: TEXT,
    fontSize: 14,
    fontWeight: "800",
    marginBottom: 4,
  },

  demoCode: {
    color: ACCENT,
    fontSize: 12,
    fontWeight: "700",
  },

  resultCard: {
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 18,
    padding: 16,
    gap: 10,
  },

  resultHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },

  resultName: {
    color: TEXT,
    fontSize: 18,
    fontWeight: "900",
    flex: 1,
  },

  resultMeta: {
    color: MUTED,
    fontSize: 12,
    lineHeight: 17,
  },

  resultMuted: {
    color: MUTED,
    fontSize: 13,
    lineHeight: 18,
  },

  badgeSuccess: {
    backgroundColor: "rgba(34,197,94,0.16)",
    borderWidth: 1,
    borderColor: "rgba(34,197,94,0.26)",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },

  badgeWarn: {
    backgroundColor: "rgba(245,158,11,0.16)",
    borderWidth: 1,
    borderColor: "rgba(245,158,11,0.26)",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },

  badgeText: {
    color: TEXT,
    fontSize: 11,
    fontWeight: "800",
  },

  macroRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },

  macroBox: {
    flexGrow: 1,
    minWidth: "47%",
    backgroundColor: CARD_ALT,
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 14,
    padding: 12,
  },

  macroLabel: {
    color: MUTED,
    fontSize: 11,
    fontWeight: "800",
    marginBottom: 6,
    textTransform: "uppercase",
  },

  macroValue: {
    color: TEXT,
    fontSize: 18,
    fontWeight: "900",
  },

  useBtn: {
    marginTop: 4,
    backgroundColor: SUCCESS,
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: "center",
    justifyContent: "center",
  },

  useBtnText: {
    color: "#04110A",
    fontSize: 14,
    fontWeight: "900",
  },

  infoCard: {
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 18,
    padding: 16,
  },

  infoText: {
    color: TEXT,
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 8,
  },

  infoHint: {
    color: WARNING,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: "700",
  },
});