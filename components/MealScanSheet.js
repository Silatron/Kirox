// components/MealScanSheet.js
// Cal AI-style meal scan result sheet — photo preview + itemised breakdown + quantity controls.

import { Image } from "expo-image";
import { useEffect, useMemo, useState } from "react";
import {
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

const BG     = "#050509";
const CARD   = "#091427";
const CARD2  = "#0e1c31";
const BORDER = "rgba(148,163,184,0.12)";
const TEXT   = "#EAF2FF";
const MUTED  = "#8EA0BD";
const ACCENT = "#60A5FA";
const GREEN  = "#22C55E";
const AMBER  = "#f59e0b";
const RED    = "#ef4444";

const CONFIDENCE_COLOR = { high: GREEN, medium: AMBER, low: RED };
const MULTIPLIERS = [0.5, 1, 1.5, 2];

function MacroRow({ p, c, f }) {
  return (
    <View style={s.macroRow}>
      <View style={s.macroPill}>
        <Text style={s.macroLetter}>P</Text>
        <Text style={s.macroVal}>{Math.round(p)}g</Text>
      </View>
      <View style={s.macroPill}>
        <Text style={s.macroLetter}>C</Text>
        <Text style={s.macroVal}>{Math.round(c)}g</Text>
      </View>
      <View style={s.macroPill}>
        <Text style={s.macroLetter}>F</Text>
        <Text style={s.macroVal}>{Math.round(f)}g</Text>
      </View>
    </View>
  );
}

export default function MealScanSheet({ visible, imageUri, result, onLog, onDismiss }) {
  const insets = useSafeAreaInsets();
  const items = result?.items || [];

  const [selected, setSelected] = useState({});
  const [qty, setQty] = useState({});

  useEffect(() => {
    if (!visible) return;
    const sel = {};
    const q = {};
    items.forEach((_, i) => { sel[i] = true; q[i] = 1; });
    setSelected(sel);
    setQty(q);
  }, [visible, items.length]);

  const toggleItem = (i) => setSelected((prev) => ({ ...prev, [i]: !prev[i] }));
  const setMultiplier = (i, m) => setQty((prev) => ({ ...prev, [i]: m }));

  const totals = useMemo(() => {
    let cal = 0, p = 0, c = 0, f = 0;
    items.forEach((item, i) => {
      if (!selected[i]) return;
      const m = qty[i] ?? 1;
      cal += item.calories * m;
      p   += item.macros.proteinG * m;
      c   += item.macros.carbsG * m;
      f   += item.macros.fatsG * m;
    });
    return { cal: Math.round(cal), p: Math.round(p), c: Math.round(c), f: Math.round(f) };
  }, [selected, qty, items]);

  const selectedCount = Object.values(selected).filter(Boolean).length;

  const handleLog = () => {
    const toLog = items
      .filter((_, i) => selected[i])
      .map((item, idx) => {
        // Find original index for qty
        const origIdx = items.indexOf(item);
        const m = qty[origIdx] ?? 1;
        return {
          name: item.name,
          calories: Math.round(item.calories * m),
          macros: {
            proteinG: Math.round(item.macros.proteinG * m * 10) / 10,
            carbsG:   Math.round(item.macros.carbsG * m * 10) / 10,
            fatsG:    Math.round(item.macros.fatsG * m * 10) / 10,
          },
          amount: Math.round(item.grams * m),
          unit: "g",
          category: "other",
        };
      });
    onLog(toLog);
  };

  if (!visible) return null;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onDismiss}>
      <View style={[s.overlay, { paddingBottom: insets.bottom }]}>
        <View style={s.sheet}>
          {/* Header */}
          <View style={s.header}>
            <View>
              <Text style={s.headerTitle}>Meal Analysis</Text>
              <Text style={s.headerSub}>
                {items.length} item{items.length !== 1 ? "s" : ""} identified
                {result?.overallConfidence ? ` · ${result.overallConfidence} confidence` : ""}
              </Text>
            </View>
            <TouchableOpacity style={s.closeBtn} onPress={onDismiss}>
              <Text style={s.closeTxt}>✕</Text>
            </TouchableOpacity>
          </View>

          <ScrollView style={s.scroll} showsVerticalScrollIndicator={false}>
            {/* Photo preview */}
            {!!imageUri && (
              <View style={s.photoWrap}>
                <Image source={{ uri: imageUri }} style={s.photo} contentFit="cover" />
                {result?.mealType && (
                  <View style={s.mealTypeChip}>
                    <Text style={s.mealTypeText}>{result.mealType.toUpperCase()}</Text>
                  </View>
                )}
              </View>
            )}

            {/* Totals bar */}
            <View style={s.totalsBar}>
              <View style={s.totalKcal}>
                <Text style={s.totalKcalNum}>{totals.cal}</Text>
                <Text style={s.totalKcalLabel}>kcal</Text>
              </View>
              <MacroRow p={totals.p} c={totals.c} f={totals.f} />
            </View>

            {/* AI coach note */}
            {!!result?.coachNote && (
              <View style={s.coachCard}>
                <Text style={s.coachIcon}>🧠</Text>
                <Text style={s.coachText}>{result.coachNote}</Text>
              </View>
            )}

            {/* Item list */}
            <Text style={s.sectionLabel}>DETECTED ITEMS</Text>
            {items.map((item, i) => {
              const m = qty[i] ?? 1;
              const scaledCal = Math.round(item.calories * m);
              const isOn = !!selected[i];
              const confColor = CONFIDENCE_COLOR[item.confidence] || MUTED;
              return (
                <View key={i} style={[s.itemCard, !isOn && s.itemCardOff]}>
                  <TouchableOpacity style={[s.checkbox, isOn && s.checkboxOn]} onPress={() => toggleItem(i)}>
                    {isOn && <Text style={s.checkmark}>✓</Text>}
                  </TouchableOpacity>
                  <View style={s.itemBody}>
                    <View style={s.itemTopRow}>
                      <Text style={[s.itemName, !isOn && s.itemNameOff]}>{item.name}</Text>
                      <Text style={[s.itemCal, !isOn && { color: MUTED }]}>{scaledCal} kcal</Text>
                    </View>
                    {!!item.portionNote && (
                      <Text style={s.portionNote}>{item.portionNote}</Text>
                    )}
                    <View style={s.itemMacroRow}>
                      <Text style={s.itemMacro}>P {Math.round(item.macros.proteinG * m)}g</Text>
                      <Text style={s.itemMacroDot}>·</Text>
                      <Text style={s.itemMacro}>C {Math.round(item.macros.carbsG * m)}g</Text>
                      <Text style={s.itemMacroDot}>·</Text>
                      <Text style={s.itemMacro}>F {Math.round(item.macros.fatsG * m)}g</Text>
                      <View style={[s.confDot, { backgroundColor: confColor }]} />
                    </View>
                    {isOn && (
                      <View style={s.qtyRow}>
                        {MULTIPLIERS.map((mult) => (
                          <TouchableOpacity
                            key={mult}
                            style={[s.qtyBtn, m === mult && s.qtyBtnOn]}
                            onPress={() => setMultiplier(i, mult)}
                          >
                            <Text style={[s.qtyBtnTxt, m === mult && s.qtyBtnTxtOn]}>{mult}×</Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                    )}
                  </View>
                </View>
              );
            })}
            <View style={{ height: 20 }} />
          </ScrollView>

          {/* Log button */}
          <View style={s.footer}>
            <TouchableOpacity
              style={[s.logBtn, selectedCount === 0 && s.logBtnDisabled]}
              onPress={handleLog}
              disabled={selectedCount === 0}
            >
              <Text style={s.logBtnTxt}>
                {selectedCount === 0
                  ? "Select items to log"
                  : `Log ${selectedCount} item${selectedCount !== 1 ? "s" : ""} · ${totals.cal} kcal`}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.88)", justifyContent: "flex-end" },
  sheet: { backgroundColor: CARD, borderTopLeftRadius: 28, borderTopRightRadius: 28, maxHeight: "92%", overflow: "hidden" },

  header: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", padding: 20, paddingBottom: 12 },
  headerTitle: { color: TEXT, fontSize: 20, fontWeight: "900" },
  headerSub: { color: MUTED, fontSize: 13, marginTop: 2 },
  closeBtn: { width: 32, height: 32, borderRadius: 16, backgroundColor: "rgba(148,163,184,0.12)", alignItems: "center", justifyContent: "center" },
  closeTxt: { color: MUTED, fontWeight: "700", fontSize: 14 },

  scroll: { flexGrow: 0 },

  photoWrap: { marginHorizontal: 16, borderRadius: 16, overflow: "hidden", position: "relative", marginBottom: 12 },
  photo: { width: "100%", height: 200 },
  mealTypeChip: { position: "absolute", top: 10, left: 10, backgroundColor: "rgba(0,0,0,0.65)", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4 },
  mealTypeText: { color: "#fff", fontSize: 10, fontWeight: "900", letterSpacing: 1 },

  totalsBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: CARD2, borderRadius: 14, marginHorizontal: 16, padding: 14, marginBottom: 10 },
  totalKcal: { alignItems: "center" },
  totalKcalNum: { color: TEXT, fontSize: 28, fontWeight: "900", lineHeight: 30 },
  totalKcalLabel: { color: MUTED, fontSize: 11, fontWeight: "800" },
  macroRow: { flexDirection: "row", gap: 8 },
  macroPill: { backgroundColor: "rgba(96,165,250,0.1)", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, alignItems: "center" },
  macroLetter: { color: ACCENT, fontSize: 10, fontWeight: "900" },
  macroVal: { color: TEXT, fontSize: 14, fontWeight: "900" },

  coachCard: { flexDirection: "row", alignItems: "flex-start", gap: 8, backgroundColor: "rgba(96,165,250,0.07)", borderRadius: 12, borderWidth: 1, borderColor: "rgba(96,165,250,0.18)", marginHorizontal: 16, padding: 12, marginBottom: 14 },
  coachIcon: { fontSize: 16 },
  coachText: { color: "#bfdbfe", fontSize: 13, lineHeight: 19, flex: 1 },

  sectionLabel: { color: MUTED, fontSize: 10, fontWeight: "900", letterSpacing: 1, paddingHorizontal: 18, marginBottom: 8, textTransform: "uppercase" },

  itemCard: { flexDirection: "row", alignItems: "flex-start", backgroundColor: CARD2, borderRadius: 14, marginHorizontal: 16, marginBottom: 8, padding: 14, gap: 12, borderWidth: 1, borderColor: BORDER },
  itemCardOff: { opacity: 0.45 },
  checkbox: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: BORDER, alignItems: "center", justifyContent: "center", marginTop: 1, flexShrink: 0 },
  checkboxOn: { backgroundColor: ACCENT, borderColor: ACCENT },
  checkmark: { color: "#fff", fontSize: 13, fontWeight: "900" },
  itemBody: { flex: 1 },
  itemTopRow: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 2 },
  itemName: { color: TEXT, fontSize: 14, fontWeight: "800", flex: 1, marginRight: 8 },
  itemNameOff: { color: MUTED },
  itemCal: { color: ACCENT, fontSize: 14, fontWeight: "900" },
  portionNote: { color: MUTED, fontSize: 11, marginBottom: 4 },
  itemMacroRow: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 2 },
  itemMacro: { color: MUTED, fontSize: 11, fontWeight: "700" },
  itemMacroDot: { color: MUTED, fontSize: 11 },
  confDot: { width: 6, height: 6, borderRadius: 3, marginLeft: 4 },
  qtyRow: { flexDirection: "row", gap: 6, marginTop: 10 },
  qtyBtn: { flex: 1, backgroundColor: BG, borderRadius: 8, borderWidth: 1, borderColor: BORDER, paddingVertical: 6, alignItems: "center" },
  qtyBtnOn: { backgroundColor: "rgba(96,165,250,0.15)", borderColor: ACCENT },
  qtyBtnTxt: { color: MUTED, fontSize: 12, fontWeight: "800" },
  qtyBtnTxtOn: { color: ACCENT },

  footer: { padding: 16, paddingTop: 12, borderTopWidth: 1, borderTopColor: BORDER },
  logBtn: { backgroundColor: ACCENT, borderRadius: 14, padding: 16, alignItems: "center" },
  logBtnDisabled: { backgroundColor: "rgba(96,165,250,0.3)" },
  logBtnTxt: { color: "#fff", fontSize: 16, fontWeight: "900" },
});
