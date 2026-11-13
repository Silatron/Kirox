// components/BodyScanScreen.js

import * as ImagePicker from "expo-image-picker";
import { useCallback, useEffect, useMemo, useState } from "react";
import BodyScanCaptureModal from "./BodyScanCaptureModal";
import {
    ActivityIndicator,
    Alert,
    Image,
    RefreshControl,
    ScrollView,
    StyleSheet,
    Switch,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTheme } from "../contexts/ThemeContext";
import { analyseBodyScan, compareBodyScans } from "../lib/bodyScanEngine";
import {
    createBodyScan,
    deleteBodyScan,
    loadBodyScans,
} from "../lib/bodyScanStore";
import { loadMeasurements } from "../lib/measurementsStore";
import { loadWeightLog } from "../lib/weightStore";

function n(value, fallback = null) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function scoreColor(theme, value) {
  const s = n(value, 0);

  if (s >= 80) return theme.green || "#22C55E";
  if (s >= 65) return theme.accent || "#60A5FA";
  if (s >= 50) return theme.orange || "#F59E0B";
  return theme.red || "#EF4444";
}

function photoLabel(angle) {
  if (angle === "front") return "Front";
  if (angle === "side") return "Side";
  if (angle === "back") return "Back";
  return "Photo";
}

async function getLatestWeightKg() {
  try {
    const log = await loadWeightLog();
    if (Array.isArray(log) && log.length && log[0]?.kg) return Number(log[0].kg);
  } catch {}

  return null;
}

async function getLatestMeasurements() {
  try {
    const log = await loadMeasurements();
    if (Array.isArray(log) && log.length) return log[0];
  } catch {}

  return {};
}

function ListBlock({ title, items, styles, theme }) {
  const list = Array.isArray(items) ? items : [];

  if (!list.length) return null;

  return (
    <View style={styles.listBlock}>
      <Text style={styles.listTitle}>{title}</Text>

      {list.map((item, index) => (
        <View key={`${title}_${index}`} style={styles.listRow}>
          <View style={[styles.dot, { backgroundColor: theme.accent }]} />
          <Text style={styles.listText}>{item}</Text>
        </View>
      ))}
    </View>
  );
}

function ScorePill({ label, value, styles, theme }) {
  if (value == null) return null;

  const color = scoreColor(theme, value);

  return (
    <View style={styles.scorePill}>
      <Text style={styles.scoreLabel}>{label}</Text>
      <Text style={[styles.scoreValue, { color }]}>{value}</Text>
    </View>
  );
}

function PhotoSlot({ angle, uri, onPick, onCapture, onClear, styles }) {
  return (
    <View style={styles.photoSlot}>
      {uri ? (
        <>
          <Image source={{ uri }} style={styles.photoPreview} />
          <View style={styles.photoOverlay}>
            <Text style={styles.photoOverlayText}>{photoLabel(angle)}</Text>
          </View>
        </>
      ) : (
        <View style={styles.photoEmpty}>
          <Text style={styles.photoEmptyIcon}>
            {angle === "front" ? "🧍" : angle === "side" ? "↔️" : "🔙"}
          </Text>
          <Text style={styles.photoEmptyText}>{photoLabel(angle)}</Text>
        </View>
      )}

      <View style={styles.photoBtns}>
        <TouchableOpacity style={styles.photoBtn} onPress={onCapture}>
          <Text style={styles.photoBtnText}>📷</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.photoBtn} onPress={onPick}>
          <Text style={styles.photoBtnText}>{uri ? "Gallery" : "Gallery"}</Text>
        </TouchableOpacity>
        {uri ? (
          <TouchableOpacity style={styles.photoBtn} onPress={onClear}>
            <Text style={styles.photoBtnText}>✕</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
}

function ScanResultCard({ scan, comparison, onDelete, styles, theme }) {
  const analysis = scan?.analysis || {};
  const scores = analysis?.scores || {};

  return (
    <View style={styles.scanCard}>
      <View style={styles.scanHeader}>
        <View>
          <Text style={styles.scanDate}>{scan.date}</Text>
          <Text style={styles.scanMeta}>
            {scan.weightKg ? `${scan.weightKg}kg · ` : ""}
            {analysis.confidence ? `${analysis.confidence} confidence` : "scan saved"}
          </Text>
        </View>

        <TouchableOpacity style={styles.deleteBtn} onPress={onDelete}>
          <Text style={styles.deleteBtnText}>Delete</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.savedPhotos}>
        {["front", "side", "back"].map((angle) =>
          scan?.photos?.[angle] ? (
            <Image
              key={angle}
              source={{ uri: scan.photos[angle] }}
              style={styles.savedPhoto}
            />
          ) : null
        )}
      </View>

      {!!analysis.summary && <Text style={styles.summaryText}>{analysis.summary}</Text>}

      {!!analysis.bodyFatEstimateRange && (
        <View style={styles.estimateBox}>
          <Text style={styles.estimateLabel}>Estimated body fat range</Text>
          <Text style={styles.estimateValue}>{analysis.bodyFatEstimateRange}</Text>
          <Text style={styles.estimateHint}>
            Broad visual estimate only, not a measurement.
          </Text>
        </View>
      )}

      <View style={styles.scoreGrid}>
        <ScorePill label="Leanness" value={scores.leanness} styles={styles} theme={theme} />
        <ScorePill label="Muscle" value={scores.muscularity} styles={styles} theme={theme} />
        <ScorePill label="Posture" value={scores.posture} styles={styles} theme={theme} />
        <ScorePill label="Symmetry" value={scores.symmetry} styles={styles} theme={theme} />
        <ScorePill label="Progress" value={scores.progress} styles={styles} theme={theme} />
      </View>

      {comparison?.hasComparison ? (
        <View style={styles.comparisonBox}>
          <Text style={styles.comparisonTitle}>Compared with previous scan</Text>
          <Text style={styles.comparisonText}>{comparison.summary}</Text>
          {comparison.weightDelta != null ? (
            <Text style={styles.comparisonText}>
              Weight change: {comparison.weightDelta > 0 ? "+" : ""}
              {comparison.weightDelta}kg
            </Text>
          ) : null}
        </View>
      ) : null}

      <ListBlock title="Strengths" items={analysis.strengths} styles={styles} theme={theme} />
      <ListBlock title="Focus areas" items={analysis.focusAreas} styles={styles} theme={theme} />
      <ListBlock title="Posture notes" items={analysis.postureNotes} styles={styles} theme={theme} />
      <ListBlock title="Muscle balance" items={analysis.muscleBalanceNotes} styles={styles} theme={theme} />
      <ListBlock title="Fat distribution" items={analysis.fatDistributionNotes} styles={styles} theme={theme} />
      <ListBlock title="Recommendations" items={analysis.recommendations} styles={styles} theme={theme} />
      <ListBlock title="Cautions" items={analysis.cautions} styles={styles} theme={theme} />
    </View>
  );
}

export default function BodyScanScreen({ onBack }) {
  const { theme } = useTheme();

  const [frontUri, setFrontUri] = useState(null);
  const [sideUri, setSideUri] = useState(null);
  const [backUri, setBackUri] = useState(null);
  const [captureAngle, setCaptureAngle] = useState(null); // null = modal closed

  const [weightKg, setWeightKg] = useState("");
  const [notes, setNotes] = useState("");
  const [consent, setConsent] = useState(false);

  const [measurements, setMeasurements] = useState({});
  const [scans, setScans] = useState([]);
  const [latestComparison, setLatestComparison] = useState(null);

  const [loading, setLoading] = useState(true);
  const [analysing, setAnalysing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        safe: {
          flex: 1,
          backgroundColor: theme.bg,
        },
        content: {
          padding: 16,
          paddingBottom: 34,
          gap: 14,
        },
        header: {
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "flex-start",
          gap: 12,
        },
        title: {
          color: theme.text,
          fontSize: 30,
          fontWeight: "900",
          letterSpacing: -0.8,
        },
        subtitle: {
          color: theme.muted,
          fontSize: 13,
          lineHeight: 19,
          marginTop: 4,
          fontWeight: "650",
        },
        backBtn: {
          borderWidth: 1,
          borderColor: theme.border,
          backgroundColor: theme.card,
          paddingHorizontal: 12,
          paddingVertical: 9,
          borderRadius: 12,
        },
        backBtnText: {
          color: theme.text,
          fontWeight: "900",
        },
        card: {
          backgroundColor: theme.card,
          borderWidth: 1,
          borderColor: theme.border,
          borderRadius: 22,
          padding: 16,
          gap: 12,
        },
        sectionLabel: {
          color: theme.muted,
          fontSize: 11,
          fontWeight: "900",
          textTransform: "uppercase",
          letterSpacing: 0.7,
        },
        infoText: {
          color: theme.muted,
          fontSize: 13,
          lineHeight: 20,
        },
        photoGrid: {
          flexDirection: "row",
          gap: 10,
        },
        photoSlot: {
          flex: 1,
          minHeight: 210,
          borderRadius: 18,
          borderWidth: 1,
          borderColor: theme.border,
          backgroundColor: theme.cardInner || theme.card,
          overflow: "hidden",
        },
        photoPreview: {
          width: "100%",
          height: 165,
          backgroundColor: theme.border,
        },
        photoOverlay: {
          position: "absolute",
          top: 8,
          left: 8,
          backgroundColor: "rgba(0,0,0,0.55)",
          paddingHorizontal: 8,
          paddingVertical: 5,
          borderRadius: 999,
        },
        photoOverlayText: {
          color: "#fff",
          fontSize: 11,
          fontWeight: "900",
        },
        photoEmpty: {
          height: 165,
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
        },
        photoEmptyIcon: {
          fontSize: 30,
        },
        photoEmptyText: {
          color: theme.text,
          fontSize: 13,
          fontWeight: "900",
        },
        photoBtns: {
          flexDirection: "row",
          borderTopWidth: 1,
          borderTopColor: theme.border,
        },
        photoBtn: {
          flex: 1,
          alignItems: "center",
          paddingVertical: 11,
        },
        photoBtnText: {
          color: theme.text,
          fontSize: 12,
          fontWeight: "900",
        },
        row: {
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
        },
        input: {
          backgroundColor: theme.cardInner || theme.card,
          borderWidth: 1,
          borderColor: theme.border,
          borderRadius: 14,
          paddingHorizontal: 13,
          paddingVertical: 12,
          color: theme.text,
          fontSize: 14,
          fontWeight: "700",
        },
        textArea: {
          minHeight: 76,
          textAlignVertical: "top",
        },
        consentBox: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          borderWidth: 1,
          borderColor: theme.border,
          backgroundColor: theme.cardInner || theme.card,
          borderRadius: 16,
          padding: 12,
        },
        consentTitle: {
          color: theme.text,
          fontSize: 14,
          fontWeight: "900",
        },
        consentText: {
          color: theme.muted,
          fontSize: 12,
          lineHeight: 17,
          marginTop: 3,
          flex: 1,
        },
        scanBtn: {
          backgroundColor: theme.accent,
          borderRadius: 16,
          paddingVertical: 14,
          alignItems: "center",
          justifyContent: "center",
          opacity: analysing ? 0.7 : 1,
        },
        scanBtnText: {
          color: "#fff",
          fontSize: 15,
          fontWeight: "900",
        },
        scanCard: {
          backgroundColor: theme.card,
          borderWidth: 1,
          borderColor: theme.border,
          borderRadius: 22,
          padding: 16,
          gap: 12,
        },
        scanHeader: {
          flexDirection: "row",
          justifyContent: "space-between",
          gap: 10,
        },
        scanDate: {
          color: theme.text,
          fontSize: 18,
          fontWeight: "900",
        },
        scanMeta: {
          color: theme.muted,
          fontSize: 12,
          fontWeight: "700",
          marginTop: 3,
        },
        deleteBtn: {
          borderWidth: 1,
          borderColor: `${theme.red}55`,
          borderRadius: 12,
          paddingHorizontal: 10,
          paddingVertical: 8,
          alignSelf: "flex-start",
        },
        deleteBtnText: {
          color: theme.red,
          fontSize: 12,
          fontWeight: "900",
        },
        savedPhotos: {
          flexDirection: "row",
          gap: 8,
        },
        savedPhoto: {
          flex: 1,
          height: 145,
          borderRadius: 14,
          backgroundColor: theme.border,
        },
        summaryText: {
          color: theme.text,
          fontSize: 14,
          lineHeight: 21,
          fontWeight: "750",
        },
        estimateBox: {
          borderWidth: 1,
          borderColor: theme.border,
          backgroundColor: theme.cardInner || theme.card,
          borderRadius: 16,
          padding: 12,
        },
        estimateLabel: {
          color: theme.muted,
          fontSize: 11,
          fontWeight: "900",
          textTransform: "uppercase",
        },
        estimateValue: {
          color: theme.text,
          fontSize: 22,
          fontWeight: "900",
          marginTop: 4,
        },
        estimateHint: {
          color: theme.muted,
          fontSize: 12,
          marginTop: 3,
        },
        scoreGrid: {
          flexDirection: "row",
          flexWrap: "wrap",
          gap: 8,
        },
        scorePill: {
          width: "31.5%",
          borderWidth: 1,
          borderColor: theme.border,
          backgroundColor: theme.cardInner || theme.card,
          borderRadius: 15,
          padding: 10,
          gap: 3,
        },
        scoreLabel: {
          color: theme.muted,
          fontSize: 10,
          fontWeight: "900",
          textTransform: "uppercase",
        },
        scoreValue: {
          fontSize: 22,
          fontWeight: "900",
        },
        comparisonBox: {
          borderWidth: 1,
          borderColor: `${theme.accent}55`,
          backgroundColor: `${theme.accent}14`,
          borderRadius: 16,
          padding: 12,
        },
        comparisonTitle: {
          color: theme.text,
          fontSize: 14,
          fontWeight: "900",
        },
        comparisonText: {
          color: theme.muted,
          fontSize: 13,
          lineHeight: 19,
          marginTop: 3,
        },
        listBlock: {
          gap: 7,
        },
        listTitle: {
          color: theme.text,
          fontSize: 14,
          fontWeight: "900",
        },
        listRow: {
          flexDirection: "row",
          alignItems: "flex-start",
          gap: 9,
        },
        dot: {
          width: 7,
          height: 7,
          borderRadius: 4,
          marginTop: 6,
        },
        listText: {
          flex: 1,
          color: theme.text,
          fontSize: 13,
          lineHeight: 19,
          fontWeight: "650",
        },
        loadingWrap: {
          flex: 1,
          alignItems: "center",
          justifyContent: "center",
        },
      }),
    [theme, analysing]
  );

  const load = useCallback(async () => {
    setLoading(true);

    try {
      const [loadedScans, latestWeight, latestMeasurements] = await Promise.all([
        loadBodyScans(),
        getLatestWeightKg(),
        getLatestMeasurements(),
      ]);

      setScans(loadedScans);
      setWeightKg(latestWeight ? String(latestWeight) : "");
      setMeasurements(latestMeasurements || {});

      if (loadedScans.length >= 2) {
        const comparison = compareBodyScans(loadedScans[0], loadedScans[1]);
        setLatestComparison(comparison);
      } else {
        setLatestComparison(null);
      }
    } catch (e) {
      console.log("BodyScanScreen load failed", e?.message || e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const pickPhoto = useCallback(async (angle) => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();

    if (!permission.granted) {
      Alert.alert("Permission needed", "Allow photo access to select body scan photos.");
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      allowsEditing: false,
      quality: 0.85,
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
    });

    if (result.canceled) return;

    const uri = result.assets?.[0]?.uri;
    if (!uri) return;

    if (angle === "front") setFrontUri(uri);
    if (angle === "side") setSideUri(uri);
    if (angle === "back") setBackUri(uri);
  }, []);

  const runScan = useCallback(async () => {
    if (analysing) return;

    if (!frontUri || !sideUri || !backUri) {
      Alert.alert("Photos needed", "Add front, side and back photos before running a full body scan.");
      return;
    }

    if (!consent) {
      Alert.alert(
        "AI consent required",
        "Turn on AI analysis consent first. Body photos are sensitive, so this should be deliberate."
      );
      return;
    }

    try {
      setAnalysing(true);

      const analysis = await analyseBodyScan({
        frontUri,
        sideUri,
        backUri,
        weightKg: weightKg ? Number(weightKg) : null,
        measurements,
        notes,
        consentedToAiAnalysis: consent,
      });

      await createBodyScan({
        frontUri,
        sideUri,
        backUri,
        weightKg: weightKg ? Number(weightKg) : null,
        measurements,
        notes,
        analysis,
        meta: {
          consentedToAiAnalysis: consent,
          analysisProvider: consent ? "gemini-proxy" : "local-fallback",
          model: "gemini",
        },
      });

      setFrontUri(null);
      setSideUri(null);
      setBackUri(null);
      setNotes("");

      await load();

      Alert.alert("Body scan saved", analysis.summary || "Scan completed.");
    } catch (e) {
      Alert.alert("Scan failed", e?.message || "Something went wrong.");
    } finally {
      setAnalysing(false);
    }
  }, [analysing, frontUri, sideUri, backUri, consent, weightKg, measurements, notes, load]);

  const handleDelete = useCallback(
    (scan) => {
      Alert.alert("Delete scan?", "This will remove the scan and its saved photos.", [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            await deleteBodyScan(scan.id);
            await load();
          },
        },
      ]);
    },
    [load]
  );

  if (loading) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.loadingWrap}>
          <ActivityIndicator color={theme.accent} />
        </View>
      </SafeAreaView>
    );
  }

  const latestScan = scans[0] || null;

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.accent} />
        }
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>Body Scan</Text>
            <Text style={styles.subtitle}>
              Full front, side and back visual progress scan with AI guidance.
            </Text>
          </View>

          {onBack ? (
            <TouchableOpacity style={styles.backBtn} onPress={onBack}>
              <Text style={styles.backBtnText}>Back</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionLabel}>Scan photos</Text>
          <Text style={styles.infoText}>
            Use the same lighting, distance and pose each time. Tight clothing works better than loose clothing.
          </Text>

          <View style={styles.photoGrid}>
            <PhotoSlot
              angle="front"
              uri={frontUri}
              onPick={() => pickPhoto("front")}
              onCapture={() => setCaptureAngle("front")}
              onClear={() => setFrontUri(null)}
              styles={styles}
            />
            <PhotoSlot
              angle="side"
              uri={sideUri}
              onPick={() => pickPhoto("side")}
              onCapture={() => setCaptureAngle("side")}
              onClear={() => setSideUri(null)}
              styles={styles}
            />
            <PhotoSlot
              angle="back"
              uri={backUri}
              onPick={() => pickPhoto("back")}
              onCapture={() => setCaptureAngle("back")}
              onClear={() => setBackUri(null)}
              styles={styles}
            />
          </View>

          <TextInput
            value={weightKg}
            onChangeText={setWeightKg}
            style={styles.input}
            placeholder="Current weight kg"
            placeholderTextColor={theme.muted}
            keyboardType="decimal-pad"
          />

          <TextInput
            value={notes}
            onChangeText={setNotes}
            style={[styles.input, styles.textArea]}
            placeholder="Notes: lighting, training phase, injuries, goal, how you feel..."
            placeholderTextColor={theme.muted}
            multiline
          />

          <View style={styles.consentBox}>
            <View style={{ flex: 1 }}>
              <Text style={styles.consentTitle}>AI body analysis</Text>
              <Text style={styles.consentText}>
                Sends selected photos to your AI proxy for visual fitness analysis. This is not medical advice.
              </Text>
            </View>

            <Switch value={consent} onValueChange={setConsent} />
          </View>

          <TouchableOpacity style={styles.scanBtn} onPress={runScan} disabled={analysing}>
            <Text style={styles.scanBtnText}>
              {analysing ? "Analysing scan..." : "Run full body scan"}
            </Text>
          </TouchableOpacity>
        </View>

        {latestScan ? (
          <ScanResultCard
            scan={latestScan}
            comparison={latestComparison}
            onDelete={() => handleDelete(latestScan)}
            styles={styles}
            theme={theme}
          />
        ) : (
          <View style={styles.card}>
            <Text style={styles.sectionLabel}>No scans yet</Text>
            <Text style={styles.infoText}>
              Add front, side and back photos to create your first scan. Future scans will compare progress.
            </Text>
          </View>
        )}

        {scans.slice(1).map((scan, index) => (
          <ScanResultCard
            key={scan.id}
            scan={scan}
            comparison={compareBodyScans(scan, scans[index + 2])}
            onDelete={() => handleDelete(scan)}
            styles={styles}
            theme={theme}
          />
        ))}
      </ScrollView>

      <BodyScanCaptureModal
        visible={captureAngle !== null}
        angle={captureAngle || "front"}
        onCapture={(uri) => {
          if (captureAngle === "front") setFrontUri(uri);
          else if (captureAngle === "side") setSideUri(uri);
          else if (captureAngle === "back") setBackUri(uri);
        }}
        onClose={() => setCaptureAngle(null)}
      />
    </SafeAreaView>
  );
}
