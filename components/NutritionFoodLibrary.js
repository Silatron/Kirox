import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { ensureFoodPacksLoaded, searchFoods } from "./FOOD_DB";
import { FOOD_DB as LEGACY_DB } from "./foodDatabase";
import {
  addFoodToLog,
  addPantryItem,
  getFoodAlternatives,
  todayKey,
  toggleFavoriteFood,
} from "./nutritionStore";

const BG = "#070C12";
const CARD = "#0f1623";
const STROKE = "#1e293b";
const TEXT = "#f1f5f9";
const MUTED = "#64748b";
const PRIMARY = "#3b82f6";
const GREEN = "#22c55e";
const AMBER = "#f59e0b";

function n(v, fallback = 0) {
  const x = Number(String(v ?? "").trim().replace(",", "."));
  return Number.isFinite(x) ? x : fallback;
}

function cleanText(v, fallback = "") {
  const out = String(v ?? "").trim();
  return out || fallback;
}

function isServingBasedFood(item) {
  return item?.unit === "serving" || item?.unit === "scoop" || item?.unit === "each" || item?.unit === "bottle" || !!item?.perServing;
}

function getFoodDisplay(item) {
  const servingBased = isServingBasedFood(item);
  const baseVal = servingBased ? item?.perServing || {} : item?.per100 || {};
  return {
    calDisplay: n(baseVal?.kcal, n(baseVal?.cal, n(item?.kcal, n(item?.cal, 0)))),
    p: n(baseVal?.proteinG, n(baseVal?.p, 0)),
    c: n(baseVal?.carbsG, n(baseVal?.c, 0)),
    f: n(baseVal?.fatsG, n(baseVal?.f, 0)),
    unitDisplay: servingBased ? `per ${item?.unit || "serving"}` : "per 100g",
  };
}

function FilterChip({ label, active, onPress }) {
  return (
    <TouchableOpacity style={[styles.filterChip, active && styles.filterChipOn]} onPress={onPress}>
      <Text style={[styles.filterChipText, active && styles.filterChipTextOn]}>{label}</Text>
    </TouchableOpacity>
  );
}

export default function NutritionFoodLibrary({ onLogged }) {
  const [search, setSearch] = useState("");
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(null);
  const [qty, setQty] = useState("1");
  const [mode, setMode] = useState("log");
  const [altOpen, setAltOpen] = useState(false);
  const [filters, setFilters] = useState({ highProtein: false, meatFree: false, dairyFree: false, glutenFree: false });
  const [quickName, setQuickName] = useState("");
  const [quickCal, setQuickCal] = useState("");
  const [quickP, setQuickP] = useState("");
  const [quickC, setQuickC] = useState("");
  const [quickF, setQuickF] = useState("");

  const logDateKey = useMemo(() => todayKey(), []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        setLoading(true);
        await ensureFoodPacksLoaded(["gym", "keto", "micros"]);
        if (!mounted) return;
        setResults(searchFoods("", { limit: 40 }));
      } catch (e) {
        Alert.alert("Food DB failed", String(e?.message || e));
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (loading) return;
    let next = searchFoods(search, { limit: 60 });
    const tagsAny = [];
    if (filters.highProtein) tagsAny.push("protein");
    if (filters.meatFree) tagsAny.push("vegan", "meat free");
    if (filters.dairyFree) next = next.filter((item) => !/yogurt|milk|cheese/i.test(item.name));
    if (filters.glutenFree) next = next.filter((item) => !/bread|wrap|pasta|wheat/i.test(item.name));
    if (tagsAny.length) {
      next = next.filter((item) => tagsAny.some((tag) => (item.tags || []).map((x) => String(x).toLowerCase()).includes(tag.toLowerCase())));
    }
    if (!search && LEGACY_DB?.snack?.length && !next.length) {
      next = LEGACY_DB.snack.slice(0, 20).map((item, idx) => ({ id: `${item.name}_${idx}`, name: item.name, unit: item.unit || "serving", perServing: { grams: 100, kcal: 180, p: item.p || 0, c: item.c || 0, f: item.f || 0 }, tags: ["legacy"], category: "snack" }));
    }
    setResults(next);
  }, [search, filters, loading]);

  const toggleFilter = (key) => setFilters((prev) => ({ ...prev, [key]: !prev[key] }));

  const openQuantity = (item, nextMode = "log") => {
    setSelected(item);
    setMode(nextMode);
    setQty(isServingBasedFood(item) ? "1" : "100");
  };

  const submitSelected = async () => {
    if (!selected) return;
    const amount = Math.max(0.01, n(qty, isServingBasedFood(selected) ? 1 : 100));
    try {
      if (mode === "pantry") {
        const res = await addPantryItem(selected, amount);
        if (!res?.ok) throw new Error(res?.error || "Could not add to pantry");
        Alert.alert("Pantry updated", `${selected.name} added to pantry.`);
      } else {
        const res = await addFoodToLog(logDateKey, selected, amount);
        if (!res?.ok) throw new Error(res?.error || "Could not log food");
        Alert.alert("Logged", `${selected.name} added.`);
        onLogged?.();
      }
      setSelected(null);
    } catch (e) {
      Alert.alert("Action failed", e?.message || String(e));
    }
  };

  const handleQuickAdd = async () => {
    try {
      const calories = Math.max(0, Math.round(n(quickCal, 0)));
      if (!calories) {
        Alert.alert("Quick add", "Enter calories first.");
        return;
      }
      const item = {
        id: `quick_${Date.now()}`,
        name: cleanText(quickName, "Quick Add"),
        label: cleanText(quickName, "Quick Add"),
        amount: 1,
        unit: "serving",
        calories,
        macros: { proteinG: Math.max(0, n(quickP, 0)), carbsG: Math.max(0, n(quickC, 0)), fatsG: Math.max(0, n(quickF, 0)) },
        category: "other",
        tags: ["manual"],
      };
      const res = await addFoodToLog(logDateKey, item, 1);
      if (!res?.ok) throw new Error(res?.error || "Unknown error");
      setQuickName("");
      setQuickCal("");
      setQuickP("");
      setQuickC("");
      setQuickF("");
      Alert.alert("Logged", "Quick entry added.");
      onLogged?.();
    } catch (e) {
      Alert.alert("Quick add failed", String(e?.message || e));
    }
  };

  const alternatives = useMemo(() => (selected ? getFoodAlternatives(selected, filters) : []), [selected, filters]);

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Food Library</Text>
        <Text style={styles.subTitle}>Search, log, favorite, or add foods to pantry.</Text>
      </View>

      <View style={styles.quickCard}>
        <Text style={styles.quickTitle}>Quick Add</Text>
        <View style={styles.quickRow}>
          <TextInput style={[styles.input, { flex: 1.4 }]} placeholder="Name" placeholderTextColor={MUTED} value={quickName} onChangeText={setQuickName} />
          <TextInput style={styles.input} placeholder="Cal" placeholderTextColor={MUTED} keyboardType="numeric" value={quickCal} onChangeText={setQuickCal} />
        </View>
        <View style={styles.quickRow}>
          <TextInput style={styles.input} placeholder="P" placeholderTextColor={MUTED} keyboardType="numeric" value={quickP} onChangeText={setQuickP} />
          <TextInput style={styles.input} placeholder="C" placeholderTextColor={MUTED} keyboardType="numeric" value={quickC} onChangeText={setQuickC} />
          <TextInput style={styles.input} placeholder="F" placeholderTextColor={MUTED} keyboardType="numeric" value={quickF} onChangeText={setQuickF} />
          <TouchableOpacity style={styles.addBtn} onPress={handleQuickAdd}><Text style={styles.addBtnTxt}>+ Add</Text></TouchableOpacity>
        </View>
      </View>

      <TextInput style={styles.searchBar} placeholder="Search food..." placeholderTextColor={MUTED} value={search} onChangeText={setSearch} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
        <FilterChip label="High Protein" active={filters.highProtein} onPress={() => toggleFilter("highProtein")} />
        <FilterChip label="Meat Free" active={filters.meatFree} onPress={() => toggleFilter("meatFree")} />
        <FilterChip label="Dairy Free" active={filters.dairyFree} onPress={() => toggleFilter("dairyFree")} />
        <FilterChip label="Gluten Free" active={filters.glutenFree} onPress={() => toggleFilter("glutenFree")} />
      </ScrollView>

      {loading ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator color={PRIMARY} />
          <Text style={styles.loadingText}>Loading food packs…</Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 90 }} keyboardShouldPersistTaps="handled">
          {results.map((item, index) => {
            const meta = getFoodDisplay(item);
            return (
              <View key={`${cleanText(item?.id, cleanText(item?.name, "food"))}_${index}`} style={styles.item}>
                <View style={{ flex: 1, marginRight: 12 }}>
                  <Text style={styles.itemName}>{cleanText(item?.name, "Food")}</Text>
                  <Text style={styles.itemSub}>{meta.calDisplay} kcal · {meta.unitDisplay} · P {meta.p} C {meta.c} F {meta.f}</Text>
                  {!!item?.tags?.length && <Text style={styles.itemTags}>{item.tags.slice(0, 4).join(" · ")}</Text>}
                </View>
                <View style={styles.actionCol}>
                  <TouchableOpacity style={styles.sideBtn} onPress={() => openQuantity(item, "log")}><Text style={styles.sideBtnText}>Log</Text></TouchableOpacity>
                  <TouchableOpacity style={[styles.sideBtn, styles.sideBtnAlt]} onPress={() => openQuantity(item, "pantry")}><Text style={styles.sideBtnTextAlt}>Pantry</Text></TouchableOpacity>
                  <TouchableOpacity style={[styles.sideBtn, styles.sideBtnGhost]} onPress={async () => { await toggleFavoriteFood(item); Alert.alert("Updated", `${item.name} favorite toggled.`); }}><Text style={styles.sideBtnTextGhost}>★</Text></TouchableOpacity>
                </View>
              </View>
            );
          })}
          {!results.length ? <Text style={styles.empty}>No food found.</Text> : null}
        </ScrollView>
      )}

      <Modal visible={!!selected} transparent animationType="slide" onRequestClose={() => setSelected(null)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>{selected?.name || "Food"}</Text>
            <Text style={styles.modalSub}>{mode === "pantry" ? "Add to pantry" : "Log to today"}</Text>
            <TextInput style={styles.modalInput} value={qty} onChangeText={setQty} keyboardType="numeric" placeholder={isServingBasedFood(selected) ? "1" : "100"} placeholderTextColor={MUTED} />
            <Text style={styles.modalHint}>{selected ? `Enter ${isServingBasedFood(selected) ? selected.unit || "servings" : "grams"}` : ""}</Text>
            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.modalBtnGhost} onPress={() => setSelected(null)}><Text style={styles.modalBtnGhostText}>Close</Text></TouchableOpacity>
              <TouchableOpacity style={styles.modalBtn} onPress={submitSelected}><Text style={styles.modalBtnText}>{mode === "pantry" ? "Add to Pantry" : "Log Food"}</Text></TouchableOpacity>
            </View>
            <TouchableOpacity style={styles.altTrigger} onPress={() => setAltOpen(true)}><Text style={styles.altTriggerText}>Show alternatives</Text></TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal visible={altOpen} transparent animationType="slide" onRequestClose={() => setAltOpen(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Alternatives</Text>
            <Text style={styles.modalSub}>{selected?.name || "Food"}</Text>
            <ScrollView style={{ maxHeight: 340 }}>
              {alternatives.map((item) => (
                <View key={item.id} style={styles.altCard}>
                  <View style={{ flex: 1, marginRight: 10 }}>
                    <Text style={styles.altTitle}>{item.name}</Text>
                    <Text style={styles.altReason}>{item.reason}</Text>
                    <Text style={styles.altMeta}>{Math.round(item.calories)} kcal · P {Math.round(item.macros?.proteinG || 0)} · C {Math.round(item.macros?.carbsG || 0)} · F {Math.round(item.macros?.fatsG || 0)}</Text>
                  </View>
                  <TouchableOpacity style={styles.altLogBtn} onPress={async () => { await addFoodToLog(logDateKey, item, 1); setAltOpen(false); setSelected(null); onLogged?.(); Alert.alert("Logged", `${item.name} added.`); }}>
                    <Text style={styles.altLogBtnText}>Log</Text>
                  </TouchableOpacity>
                </View>
              ))}
              {!alternatives.length && <Text style={styles.empty}>No alternatives found.</Text>}
            </ScrollView>
            <TouchableOpacity style={styles.modalBtnGhost} onPress={() => setAltOpen(false)}><Text style={styles.modalBtnGhostText}>Close</Text></TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: BG },
  header: { padding: 16, paddingBottom: 8 },
  title: { color: TEXT, fontSize: 20, fontWeight: "900" },
  subTitle: { color: MUTED, fontSize: 12, marginTop: 4 },
  quickCard: { backgroundColor: CARD, borderWidth: 1, borderColor: STROKE, borderRadius: 16, padding: 14, marginHorizontal: 16, marginBottom: 12 },
  quickTitle: { color: TEXT, fontSize: 14, fontWeight: "900", marginBottom: 10 },
  quickRow: { flexDirection: "row", gap: 8, marginBottom: 8 },
  input: { flex: 1, backgroundColor: CARD, borderWidth: 1, borderColor: STROKE, borderRadius: 10, padding: 12, color: TEXT, fontWeight: "700" },
  addBtn: { backgroundColor: PRIMARY, justifyContent: "center", paddingHorizontal: 16, borderRadius: 10 },
  addBtnTxt: { color: "#fff", fontWeight: "900" },
  searchBar: { backgroundColor: CARD, marginHorizontal: 16, marginBottom: 8, padding: 14, borderRadius: 12, color: TEXT, borderWidth: 1, borderColor: STROKE },
  filterRow: { paddingHorizontal: 16, paddingBottom: 8, gap: 8 },
  filterChip: { backgroundColor: CARD, borderWidth: 1, borderColor: STROKE, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 9 },
  filterChipOn: { borderColor: PRIMARY, backgroundColor: "rgba(59,130,246,0.15)" },
  filterChipText: { color: MUTED, fontWeight: "800", fontSize: 12 },
  filterChipTextOn: { color: TEXT },
  loadingWrap: { paddingTop: 48, alignItems: "center", justifyContent: "center" },
  loadingText: { color: MUTED, marginTop: 10, fontSize: 13, fontWeight: "700" },
  item: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", padding: 14, borderRadius: 14, borderWidth: 1, borderColor: STROKE, backgroundColor: CARD, marginBottom: 10 },
  itemName: { color: TEXT, fontWeight: "800", fontSize: 15 },
  itemSub: { color: MUTED, fontSize: 12, marginTop: 4, lineHeight: 18 },
  itemTags: { color: AMBER, fontSize: 11, marginTop: 5 },
  actionCol: { gap: 8 },
  sideBtn: { backgroundColor: PRIMARY, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, alignItems: "center" },
  sideBtnAlt: { backgroundColor: "rgba(34,197,94,0.15)", borderWidth: 1, borderColor: GREEN },
  sideBtnGhost: { backgroundColor: CARD, borderWidth: 1, borderColor: STROKE },
  sideBtnText: { color: "#fff", fontWeight: "800", fontSize: 12 },
  sideBtnTextAlt: { color: GREEN, fontWeight: "800", fontSize: 12 },
  sideBtnTextGhost: { color: TEXT, fontWeight: "900", fontSize: 12 },
  empty: { color: MUTED, textAlign: "center", marginTop: 20, fontStyle: "italic" },
  modalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.84)", justifyContent: "center", padding: 20 },
  modalCard: { backgroundColor: CARD, borderRadius: 20, borderWidth: 1, borderColor: STROKE, padding: 18, maxHeight: "90%" },
  modalTitle: { color: TEXT, fontSize: 18, fontWeight: "900", textAlign: "center" },
  modalSub: { color: MUTED, fontSize: 12, fontWeight: "700", textAlign: "center", marginTop: 4, marginBottom: 12 },
  modalInput: { backgroundColor: BG, borderWidth: 1, borderColor: STROKE, borderRadius: 12, color: TEXT, padding: 14, fontWeight: "700" },
  modalHint: { color: MUTED, fontSize: 12, marginTop: 8, textAlign: "center" },
  modalActions: { flexDirection: "row", gap: 10, marginTop: 14 },
  modalBtnGhost: { flex: 1, backgroundColor: CARD, borderWidth: 1, borderColor: STROKE, borderRadius: 12, paddingVertical: 12, alignItems: "center", marginTop: 12 },
  modalBtnGhostText: { color: MUTED, fontWeight: "800" },
  modalBtn: { flex: 1, backgroundColor: PRIMARY, borderRadius: 12, paddingVertical: 12, alignItems: "center" },
  modalBtnText: { color: "#fff", fontWeight: "900" },
  altTrigger: { alignItems: "center", marginTop: 10 },
  altTriggerText: { color: AMBER, fontWeight: "800" },
  altCard: { flexDirection: "row", alignItems: "center", gap: 10, borderWidth: 1, borderColor: STROKE, borderRadius: 14, padding: 12, marginBottom: 10, backgroundColor: CARD },
  altTitle: { color: TEXT, fontWeight: "900", fontSize: 14 },
  altReason: { color: MUTED, fontSize: 12, lineHeight: 17, marginTop: 4 },
  altMeta: { color: AMBER, fontSize: 12, fontWeight: "700", marginTop: 6 },
  altLogBtn: { backgroundColor: GREEN, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10 },
  altLogBtnText: { color: "#022c22", fontWeight: "900" },
});
