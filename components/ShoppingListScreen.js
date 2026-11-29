import { useCallback, useEffect, useMemo, useState } from "react";
import {
    ActivityIndicator,
    Alert,
    FlatList,
    Modal,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { loadContacts } from "../lib/contactsStore";
import {
    loadSharedWithMeShoppingLists,
    shareMyShoppingList,
    stopSharingMyShoppingList,
} from "../lib/sharedItemsStore";
import {
    getShoppingAlternatives,
    getShoppingPriceComparison,
    getShoppingSuggestions,
    scanShoppingList,
} from "./aiHelper";
import {
    loadShoppingFrequency,
    loadShoppingItems,
    saveShoppingFrequency,
    saveShoppingItems,
} from "./shoppingStore";
import BackButton from "./BackButton";

const BG = "#050509";
const CARD = "#091427";
const CARD_2 = "#0D1A31";
const TEXT = "#EAF2FF";
const MUTED = "#8EA0BD";
const ACCENT = "#60A5FA";
const ACCENT_SOFT = "rgba(96,165,250,0.14)";
const GREEN = "#22C55E";
const RED = "#ef4444";
const ORANGE = "#FB923C";
const STROKE = "rgba(148,163,184,0.12)";

const CATEGORIES = [
  { id: "all", label: "All Items", emoji: "📋" },
  { id: "protein", label: "Protein", emoji: "🥩" },
  { id: "produce", label: "Produce", emoji: "🥦" },
  { id: "dairy", label: "Dairy", emoji: "🥛" },
  { id: "carbs", label: "Carbs", emoji: "🍞" },
  { id: "snacks", label: "Snacks", emoji: "🥜" },
  { id: "other", label: "Other", emoji: "🛒" },
];

const SECTION_CHOICES = [
  "Produce",
  "Chilled",
  "Pantry",
  "Meat",
  "Snacks",
  "Frozen",
  "Household",
];

const PRIMARY_STORES = ["PAK'nSAVE", "Woolworths", "New World"];
const SECONDARY_STORES = ["Bin Inn", "Reduced to Clear"];

function guessCategory(name) {
  const n = (name || "").toLowerCase();
  if (/chicken|beef|tuna|salmon|egg|whey|protein|turkey|mince|steak|tofu|lamb|pork|ham|fish/.test(n)) return "protein";
  if (/broccoli|spinach|kale|carrot|tomato|lettuce|cucumber|onion|garlic|pepper|zucchini|mushroom|apple|banana|berry|fruit|veg|salad|avocado|potato/.test(n)) return "produce";
  if (/milk|cheese|yogurt|yoghurt|butter|cream|cottage/.test(n)) return "dairy";
  if (/rice|bread|pasta|oat|quinoa|wrap|tortilla|cereal|flour|bagel|noodle/.test(n)) return "carbs";
  if (/nut|almond|cashew|peanut|bar|cracker|chip|seed|popcorn/.test(n)) return "snacks";
  return "other";
}

function guessSection(name) {
  const n = (name || "").toLowerCase();
  if (/milk|cheese|yoghurt|yogurt|butter|cream|egg/.test(n)) return "Chilled";
  if (/apple|banana|berry|lettuce|spinach|broccoli|tomato|onion|fruit|veg|avocado|potato|pepper|capsicum|carrot|cucumber|garlic|mushroom|zucchini|celery|corn|salad|herb|lemon|lime|ginger/.test(n)) return "Produce";
  if (/chicken|beef|mince|steak|fish|ham|pork|lamb|tuna|salmon|turkey|bacon|sausage/.test(n)) return "Meat";
  if (/rice|bread|pasta|oat|wrap|cracker|cereal|flour|sauce|tin|canned|oil|vinegar|honey|jam|peanut butter|soup|stock|spice|seasoning|salt|sugar/.test(n)) return "Pantry";
  if (/nut|almond|cashew|bar|chip|snack|seed|popcorn|biscuit|chocolate|lolly|candy/.test(n)) return "Snacks";
  if (/ice cream|frozen|pizza frozen/.test(n)) return "Frozen";
  if (/shampoo|soap|detergent|toilet|tissue|spray|cleaning|bleach|dishwash|laundry|toothpaste|deodorant/.test(n)) return "Household";
  return "";
}

function normalizeQty(raw) {
  const n = Math.round(Number(raw || 1));
  return Number.isFinite(n) && n > 0 ? n : 1;
}

function parsePriceValue(raw) {
  const cleaned = String(raw || "").replace(/[^0-9.,]/g, "").replace(/,/g, "");
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function parseQuantityValue(raw) {
  const match = String(raw || "").match(/(\d+(?:\.\d+)?)/);
  return match ? normalizeQty(Number(match[1])) : 1;
}

function normalizeItem(raw) {
  return {
    id: String(raw?.id || "").trim() || `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
    text: String(raw?.text || "").trim(),
    category: String(raw?.category || guessCategory(raw?.text || "")).trim() || "other",
    done: !!raw?.done,
    selected: !!raw?.selected,
    source: raw?.source ? String(raw.source) : "",
    price: raw?.price ? String(raw.price) : "",
    section: raw?.section ? String(raw.section) : guessSection(raw?.text || ""),
    quantity: normalizeQty(raw?.quantity),
    addedAt: raw?.addedAt || new Date().toISOString(),
  };
}

function itemKey(text) {
  return String(text || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function upsertItems(existingItems = [], additions = []) {
  const next = Array.isArray(existingItems) ? [...existingItems] : [];
  additions.forEach((raw) => {
    const candidate = normalizeItem(raw);
    if (!candidate.text) return;
    const matchIndex = next.findIndex((it) => !it.done && itemKey(it.text) === itemKey(candidate.text));
    if (matchIndex >= 0) {
      const current = next[matchIndex];
      next[matchIndex] = normalizeItem({
        ...current,
        quantity: normalizeQty(current.quantity) + normalizeQty(candidate.quantity),
        category: current.category || candidate.category,
        section: current.section || candidate.section,
        source: current.source || candidate.source,
        price: current.price || candidate.price,
        addedAt: new Date().toISOString(),
      });
    } else {
      next.unshift(candidate);
    }
  });
  return next;
}

function buildFrequencyMap(current = {}, names = []) {
  const next = { ...(current || {}) };
  names.forEach((name) => {
    const key = String(name || "").trim().toLowerCase();
    if (!key) return;
    next[key] = (next[key] || 0) + 1;
  });
  return next;
}

function cleanLinesToItems(rawText) {
  return String(rawText || "")
    .split(/\n+/)
    .map((line) => line.replace(/^[-•*\d.)\s]+/, "").trim())
    .filter(Boolean)
    .filter((line) => line.length <= 80);
}

function groupRowsByItem(rows = []) {
  const map = {};
  rows.forEach((row) => {
    const key = String(row?.item || "").trim().toLowerCase();
    if (!key) return;
    if (!map[key]) map[key] = { item: row.item, rows: [] };
    map[key].rows.push(row);
  });
  return Object.values(map);
}

function pickBestStoreRows(grouped = []) {
  return grouped.map((group) => {
    const ranked = [...group.rows].sort((a, b) => {
      const pa = parseFloat(String(a.price || "").replace(/[^0-9.]/g, "")) || 9999;
      const pb = parseFloat(String(b.price || "").replace(/[^0-9.]/g, "")) || 9999;
      return pa - pb;
    });
    return { ...group, best: ranked[0] || null };
  });
}

export default function ShoppingListScreen({ isFocused }) {
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState([]);
  const [text, setText] = useState("");
  const [frequency, setFrequency] = useState({});
  const [activeFilter, setFilter] = useState("all");
  const [sectionFilter, setSectionFilter] = useState("all");
  const [selectionMode, setSelectionMode] = useState(false);

  const [suggestOpen, setSuggestOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiSuggestions, setAiSugg] = useState([]);
  const [loadingSugg, setLoadingSugg] = useState(false);
  const [dietaryFilters, setDietaryFilters] = useState([]);

  const [altItem, setAltItem] = useState(null);
  const [altResults, setAltResults] = useState([]);
  const [altLoading, setAltLoading] = useState(false);
  const [altSearched, setAltSearched] = useState(false);

  const [listOpen, setListOpen] = useState(false);
  const [listText, setListText] = useState("");
  const [listLoading, setListLoading] = useState(false);

  const [pricingOpen, setPricingOpen] = useState(false);
  const [pricingLoading, setPricingLoading] = useState(false);
  const [pricingResults, setPricingResults] = useState([]);
  const [pricingError, setPricingError] = useState("");

  const [categoryPickerOpen, setCategoryPickerOpen] = useState(false);
  const [sectionPickerOpen, setSectionPickerOpen] = useState(false);
  const [itemSectionPickId, setItemSectionPickId] = useState(null);

  const [sharePickerOpen,  setSharePickerOpen]  = useState(false);
  const [shareContacts,    setShareContacts]    = useState([]);
  const [shareSelected,    setShareSelected]    = useState([]);
  const [sharedWithMe,     setSharedWithMe]     = useState([]);
  const [shareSaving,      setShareSaving]      = useState(false);
  const [expandedShared,   setExpandedShared]   = useState({});

  const loadAll = useCallback(async () => {
    try {
      const [storedItems, storedFreq, sharedLists] = await Promise.all([
        loadShoppingItems(),
        loadShoppingFrequency(),
        loadSharedWithMeShoppingLists().catch(() => []),
      ]);
      setItems(Array.isArray(storedItems) ? storedItems.map(normalizeItem) : []);
      setFrequency(storedFreq || {});
      setSharedWithMe(Array.isArray(sharedLists) ? sharedLists : []);
    } catch (e) {
      console.log("Shopping load failed", e?.message || e);
      setItems([]);
      setFrequency({});
    }
  }, []);

  useEffect(() => { if (isFocused) loadAll(); }, [isFocused, loadAll]);

  const saveItems = async (next) => {
    const normalized = (next || []).map(normalizeItem);
    setItems(normalized);
    await saveShoppingItems(normalized);
  };

  const saveFrequency = async (next) => {
    const normalized = next || {};
    setFrequency(normalized);
    await saveShoppingFrequency(normalized);
  };

  const bumpFrequency = async (nameOrNames) => {
    const names = Array.isArray(nameOrNames) ? nameOrNames : [nameOrNames];
    const next = buildFrequencyMap(frequency, names);
    await saveFrequency(next);
  };

  const addItem = async (rawText, category = null, extras = {}) => {
    const clean = String(rawText || "").trim();
    if (!clean) return;
    const nextItems = upsertItems(items, [{
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
      text: clean,
      category: category || guessCategory(clean),
      section: extras?.section || guessSection(clean),
      done: false,
      selected: false,
      source: extras?.source || "",
      price: extras?.price || "",
      quantity: extras?.quantity || 1,
      addedAt: new Date().toISOString(),
    }]);
    await saveItems(nextItems);
    await bumpFrequency(clean);
  };

  const handleAdd = async () => {
    if (!text.trim()) return;
    await addItem(text.trim());
    setText("");
  };

  const toggleDone = async (id) => {
    const next = items.map((it) => it.id === id ? { ...it, done: !it.done, selected: false } : it);
    await saveItems(next);
  };

  const toggleSelected = async (id) => {
    const next = items.map((it) => it.id === id ? { ...it, selected: !it.selected } : it);
    await saveItems(next);
  };

  const removeItem = async (id) => {
    await saveItems(items.filter((it) => it.id !== id));
  };

  const setItemSection = useCallback(async (id, section) => {
    await saveItems(items.map(it => it.id === id ? { ...it, section } : it));
    setItemSectionPickId(null);
  }, [items, saveItems]);

  const adjustQuantity = async (id, delta) => {
    const next = items.map((it) => (
      it.id === id
        ? { ...it, quantity: Math.max(1, normalizeQty(it.quantity) + delta) }
        : it
    ));
    await saveItems(next);
  };

  const clearDone = async () => {
    await saveItems(items.filter((it) => !it.done));
    setSelectionMode(false);
  };

  const clearSelectedFlags = async () => {
    await saveItems(items.map((it) => ({ ...it, selected: false })));
  };

  const handleOpenSharePicker = useCallback(async () => {
    if (shareContacts.length === 0) {
      const list = await loadContacts().catch(() => []);
      setShareContacts(Array.isArray(list) ? list : []);
    }
    setSharePickerOpen(true);
  }, [shareContacts]);

  const handleSaveShare = useCallback(async () => {
    setShareSaving(true);
    try {
      if (shareSelected.length > 0) {
        await shareMyShoppingList(items.map(normalizeItem), shareSelected);
      } else {
        await stopSharingMyShoppingList();
      }
      setSharePickerOpen(false);
    } catch (e) {
      Alert.alert('Error', e?.message || 'Could not update sharing.');
    } finally { setShareSaving(false); }
  }, [shareSelected, items]);

  const selectedCount = items.filter((it) => it.selected).length;
  const selectedUnits = items.filter((it) => it.selected).reduce((sum, it) => sum + normalizeQty(it.quantity), 0);
  const doneCount = items.filter((it) => it.done).length;
  const openCount = Math.max(0, items.length - doneCount);
  const completionPct = items.length ? Math.round((doneCount / items.length) * 100) : 0;
  const estimatedSpend = items
    .filter((it) => !it.done)
    .reduce((sum, it) => sum + parsePriceValue(it.price) * normalizeQty(it.quantity), 0);

  const frequentItems = useMemo(() => {
    return Object.entries(frequency)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 8)
      .map(([name, count]) => ({ name, count }));
  }, [frequency]);

  const restockIdeas = useMemo(() => {
    const activeNames = new Set(items.filter((it) => !it.done).map((it) => itemKey(it.text)));
    return frequentItems.filter(({ name }) => !activeNames.has(itemKey(name))).slice(0, 6);
  }, [frequentItems, items]);

  const sectionOptions = useMemo(() => {
    return ["all", ...new Set(items.map((it) => String(it.section || "").trim()).filter(Boolean))];
  }, [items]);

  const filtered = useMemo(() => {
    const byCat = activeFilter === "all" ? items : items.filter((it) => it.category === activeFilter);
    const bySection = sectionFilter === "all" ? byCat : byCat.filter((it) => String(it.section || "") === sectionFilter);
    return [...bySection].sort((a, b) => {
      if (a.done !== b.done) return a.done ? 1 : -1;
      const secA = String(a.section || "");
      const secB = String(b.section || "");
      if (secA !== secB) return secA.localeCompare(secB);
      return new Date(b.addedAt).getTime() - new Date(a.addedAt).getTime();
    });
  }, [items, activeFilter, sectionFilter]);

  const routeSections = useMemo(() => {
    const base = activeFilter === "all" ? items : items.filter((it) => it.category === activeFilter);
    const grouped = {};
    base.filter((it) => !it.done).forEach((it) => {
      const section = String(it.section || "Unsorted").trim();
      grouped[section] = (grouped[section] || 0) + normalizeQty(it.quantity);
    });
    return Object.entries(grouped)
      .map(([section, count]) => ({ section, count }))
      .sort((a, b) => {
        const ia = SECTION_CHOICES.indexOf(a.section);
        const ib = SECTION_CHOICES.indexOf(b.section);
        return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
      });
  }, [activeFilter, items]);

  const filteredSectionCounts = useMemo(() => {
    const grouped = {};
    filtered.forEach((it) => {
      const section = String(it.section || "Unsorted").trim() || "Unsorted";
      grouped[section] = (grouped[section] || 0) + normalizeQty(it.quantity);
    });
    return grouped;
  }, [filtered]);

  const listRows = useMemo(() => {
    const rows = [];
    let currentSection = null;
    filtered.forEach((it) => {
      const section = String(it.section || "Unsorted").trim() || "Unsorted";
      if (section !== currentSection) {
        currentSection = section;
        rows.push({ id: `section_${section}`, rowType: "section", title: section, count: filteredSectionCounts[section] || 0 });
      }
      rows.push({ ...it, rowType: "item" });
    });
    return rows;
  }, [filtered, filteredSectionCounts]);

  const visibleAllSelected = filtered.length > 0 && filtered.every((it) => it.selected);

  const toggleSelectAllVisible = async () => {
    const visibleIds = new Set(filtered.map((it) => it.id));
    const visibleSelected = filtered.length > 0 && filtered.every((it) => it.selected);
    const next = items.map((it) => visibleIds.has(it.id) ? { ...it, selected: !visibleSelected } : it);
    await saveItems(next);
  };

  const markSelectedDone = async () => {
    if (!selectedCount) return;
    await saveItems(items.map((it) => it.selected ? { ...it, done: true, selected: false } : it));
    setSelectionMode(false);
  };

  const removeSelected = async () => {
    if (!selectedCount) return;
    await saveItems(items.filter((it) => !it.selected));
    setSelectionMode(false);
  };

  const applySectionToSelected = async (section) => {
    if (!selectedCount) return;
    await saveItems(items.map((it) => it.selected ? { ...it, section, selected: false } : it));
    setSelectionMode(false);
  };

  const handleAiSuggest = async () => {
    if (!aiPrompt.trim()) {
      Alert.alert("Add a prompt", "Try something like 'high protein week for 2 people under $120'.");
      return;
    }
    setLoadingSugg(true);
    setAiSugg([]);
    try {
      const suggestions = await getShoppingSuggestions({
        prompt: aiPrompt,
        existingItems: items.map((it) => it.text),
        dietaryFilters,
      });
      if (!suggestions.length) {
        Alert.alert("No suggestions", "AI Shopper returned nothing useful.");
        return;
      }
      setAiSugg(suggestions);
    } catch (e) {
      Alert.alert("AI error", e?.message || "Could not get suggestions.");
    } finally {
      setLoadingSugg(false);
    }
  };

  const handleAddWrittenList = async () => {
    if (!listText.trim()) return;
    setListLoading(true);
    try {
      let parsedItems = [];
      try {
        const parsed = await scanShoppingList(listText.trim());
        parsedItems = Array.isArray(parsed)
          ? parsed.map((item) => ({
              name: String(item?.name || "").trim(),
              category: item?.category || null,
              quantity: item?.quantity || "",
            })).filter((item) => item.name)
          : [];
      } catch {}
      if (!parsedItems.length) {
        parsedItems = cleanLinesToItems(listText).map((name) => ({ name, category: null, quantity: "" }));
      }
      if (!parsedItems.length) {
        Alert.alert("Nothing found", "Could not identify any items in that list.");
        return;
      }
      const nextItems = upsertItems(items, parsedItems.map((entry) => ({
        text: entry.name,
        category: entry.category || guessCategory(entry.name),
        section: guessSection(entry.name),
        done: false,
        selected: false,
        quantity: parseQuantityValue(entry.quantity),
        addedAt: new Date().toISOString(),
      })));
      await saveItems(nextItems);
      await bumpFrequency(parsedItems.map((entry) => entry.name));
      setListText("");
      setListOpen(false);
      Alert.alert("Added", `${parsedItems.length} items added or updated.`);
    } catch (e) {
      Alert.alert("Error", e?.message || "Failed to add list.");
    } finally {
      setListLoading(false);
    }
  };

  const handlePhotoImport = () => {
    Alert.alert(
      "Photo helper next step",
      "The UI is ready, but true photo-to-list still needs image picker plus vision support in aiHelper."
    );
  };

  const handleBestPrices = async () => {
    const targetItems = filtered.filter((it) => !it.done).slice(0, 20);
    if (!targetItems.length) {
      Alert.alert("No items", "Add some items first.");
      return;
    }
    setPricingLoading(true);
    setPricingResults([]);
    setPricingError("");
    setPricingOpen(true);
    try {
      const results = await getShoppingPriceComparison(
        targetItems.map((i) => i.text),
        { primaryStores: PRIMARY_STORES, secondaryStores: SECONDARY_STORES }
      );
      if (!results.length) {
        setPricingError("No price data returned. Gemini may not have enough info for these items — try a smaller or more specific list.");
      } else {
        setPricingResults(results);
      }
    } catch (e) {
      setPricingError(e?.message || "Price comparison failed. Check your connection and try again.");
    } finally {
      setPricingLoading(false);
    }
  };

  const handleFindAlternative = async (item) => {
    setAltResults([]);
    setAltSearched(false);
    setAltLoading(true);
    setAltItem(item);
    try {
      const results = await getShoppingAlternatives(item.text, dietaryFilters);
      setAltResults(results);
    } catch (e) {
      Alert.alert("AI error", e?.message || "Could not find alternatives.");
    } finally {
      setAltLoading(false);
      setAltSearched(true);
    }
  };

  const groupedPrices = useMemo(() => groupRowsByItem(pricingResults), [pricingResults]);
  const bestPriceCards = useMemo(() => pickBestStoreRows(groupedPrices), [groupedPrices]);
  const activeCategory = CATEGORIES.find((c) => c.id === activeFilter) || CATEGORIES[0];

  const typeAheadSuggestions = useMemo(() => {
    const q = text.trim().toLowerCase();
    if (!q || q.length < 2) return [];
    const existing = new Set(items.filter(it => !it.done).map(it => itemKey(it.text)));
    return Object.entries(frequency)
      .filter(([name]) => name.includes(q) && !existing.has(name))
      .sort(([, a], [, b]) => b - a)
      .slice(0, 5)
      .map(([name]) => name);
  }, [text, frequency, items]);

  const guessedSection = text.trim() ? guessSection(text.trim()) || "Unsorted" : null;
  const guessedCategory = text.trim() ? guessCategory(text.trim()) : null;

  const listHeader = (
    <View>
      <View style={[s.header, { paddingTop: insets.top + 8 }]}>
        <View style={{ flex: 1 }}>
          <BackButton />
          <Text style={s.title}>Shopping List</Text>
          <Text style={s.subtitle}>{openCount} left • {doneCount} purchased</Text>
        </View>
        <View style={s.headerBtns}>
          <TouchableOpacity style={s.iconBtn} onPress={() => setListOpen(true)}>
            <Text style={s.iconBtnTxt}>📝</Text>
          </TouchableOpacity>
          <TouchableOpacity style={s.iconBtn} onPress={() => setSuggestOpen(true)}>
            <Text style={s.iconBtnTxt}>✨</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[s.iconBtn, { backgroundColor: shareSelected.length > 0 ? 'rgba(96,165,250,0.18)' : undefined }]} onPress={handleOpenSharePicker}>
            <Text style={s.iconBtnTxt}>👥</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[s.iconBtn, { backgroundColor: 'rgba(239,68,68,0.15)' }]} onPress={() => {
            Alert.alert("Clear list", "Remove all items from the shopping list?", [
              { text: "Cancel", style: "cancel" },
              { text: "Clear all", style: "destructive", onPress: () => saveItems([]) },
            ]);
          }}>
            <Text style={s.iconBtnTxt}>🗑️</Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={s.addRow}>
        <TextInput
          style={s.addInput}
          placeholder="Add item..."
          placeholderTextColor={MUTED}
          value={text}
          onChangeText={setText}
          onSubmitEditing={handleAdd}
          returnKeyType="done"
        />
        <TouchableOpacity style={s.addBtn} onPress={handleAdd}>
          <Text style={s.addBtnTxt}>Add</Text>
        </TouchableOpacity>
      </View>

      {/* Type-ahead suggestions */}
      {typeAheadSuggestions.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.suggestRow} contentContainerStyle={s.suggestRowContent}>
          {typeAheadSuggestions.map((name) => (
            <TouchableOpacity key={name} style={s.suggestChip} onPress={() => { addItem(name); setText(""); }}>
              <Text style={s.suggestChipTxt}>+ {name}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      )}

      {/* Category/section preview when typing */}
      {guessedSection && !typeAheadSuggestions.length && (
        <View style={s.guessRow}>
          <Text style={s.guessLabel}>Will add to:</Text>
          <View style={s.guessChip}><Text style={s.guessChipTxt}>📍 {guessedSection}</Text></View>
          {guessedCategory && <View style={s.guessChip}><Text style={s.guessChipTxt}>{CATEGORIES.find(c=>c.id===guessedCategory)?.emoji} {guessedCategory}</Text></View>}
        </View>
      )}

      <View style={s.controlsBar}>
        <TouchableOpacity style={s.dropdownBtn} onPress={() => setCategoryPickerOpen(true)}>
          <Text style={s.dropdownBtnTxt} numberOfLines={1}>{activeCategory.emoji} {activeCategory.label}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[s.miniBtn, selectionMode && s.miniBtnActive]}
          onPress={async () => {
            if (selectionMode) { await clearSelectedFlags(); setSelectionMode(false); }
            else setSelectionMode(true);
          }}
        >
          <Text style={s.miniBtnTxt} numberOfLines={1}>{selectionMode ? "Done" : "Select"}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={s.miniBtn} onPress={handleBestPrices}>
          <Text style={s.miniBtnTxt} numberOfLines={1}>Compare</Text>
        </TouchableOpacity>
        <TouchableOpacity style={s.miniBtn} onPress={() => setSuggestOpen(true)}>
          <Text style={s.miniBtnTxt} numberOfLines={1}>AI Shopper</Text>
        </TouchableOpacity>
      </View>

      {selectionMode && selectedCount > 0 && (
        <View style={s.selectionStrip}>
          <Text style={s.selectionStripText}>{selectedCount} selected • {selectedUnits} total units</Text>
        </View>
      )}

      {routeSections.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.routeWrap} contentContainerStyle={s.routeBar}>
          {routeSections.map(({ section, count }) => (
            <TouchableOpacity
              key={section}
              style={[s.routeChip, sectionFilter === section && s.routeChipActive]}
              onPress={() => setSectionFilter(sectionFilter === section ? "all" : section)}
            >
              <Text style={s.routeChipTxt}>{section} • {count}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      )}

      {bestPriceCards.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.bestBar} contentContainerStyle={s.bestBarContent}>
          {bestPriceCards.slice(0, 6).map((group) => (
            <View key={group.item} style={s.bestCard}>
              <Text style={s.bestItem}>{group.item}</Text>
              <Text style={s.bestStore}>{group.best?.store || "No store"}</Text>
              <Text style={s.bestPrice}>{group.best?.price || "-"}</Text>
            </View>
          ))}
        </ScrollView>
      )}

      {selectionMode && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.bulkWrap} contentContainerStyle={s.bulkBar}>
          <TouchableOpacity style={s.bulkBtn} onPress={toggleSelectAllVisible}>
            <Text style={s.bulkBtnTxt}>{visibleAllSelected ? "Unselect Visible" : "Select Visible"}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={s.bulkBtn} onPress={markSelectedDone}>
            <Text style={s.bulkBtnTxt}>Mark Purchased</Text>
          </TouchableOpacity>
          {SECTION_CHOICES.map((section) => (
            <TouchableOpacity key={section} style={s.bulkBtn} onPress={() => applySectionToSelected(section)}>
              <Text style={s.bulkBtnTxt}>{section}</Text>
            </TouchableOpacity>
          ))}
          <TouchableOpacity style={[s.bulkBtn, s.bulkBtnDanger]} onPress={removeSelected}>
            <Text style={s.bulkBtnTxt}>Remove ({selectedCount})</Text>
          </TouchableOpacity>
        </ScrollView>
      )}

      {/* Shared lists from contacts */}
      {sharedWithMe.map((list) => {
        const sharedItems = Array.isArray(list.items) ? list.items : [];
        const pendingCount = sharedItems.filter(it => !it.done).length;
        const isExpanded = !!expandedShared[list.id];
        return (
          <View key={list.id} style={s.sharedListCard}>
            <TouchableOpacity style={s.sharedListHeader} onPress={() => setExpandedShared(prev => ({ ...prev, [list.id]: !prev[list.id] }))} activeOpacity={0.8}>
              <Text style={s.sharedListTitle}>👥 Shared list</Text>
              <Text style={s.sharedListSub}>{pendingCount} items left</Text>
              <Text style={s.sharedListChevron}>{isExpanded ? '▲' : '▼'}</Text>
            </TouchableOpacity>
            {isExpanded && (
              <View style={s.sharedListItems}>
                {sharedItems.filter(it => !it.done).slice(0, 20).map((it, idx) => (
                  <View key={it.id || idx} style={s.sharedListItem}>
                    <Text style={s.sharedListItemText}>• {it.text}{it.quantity > 1 ? ` ×${it.quantity}` : ''}</Text>
                  </View>
                ))}
                {pendingCount === 0 && <Text style={s.sharedListEmpty}>All purchased!</Text>}
              </View>
            )}
          </View>
        );
      })}

    </View>
  );

  return (
    <View style={s.root}>
      <FlatList
        data={listRows}
        keyExtractor={(it) => it.id}
        contentContainerStyle={s.listPad}
        ListHeaderComponent={listHeader}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={<Text style={s.empty}>{activeFilter === "all" ? "Your list is empty. Add something." : `No ${activeFilter} items yet.`}</Text>}
        ListFooterComponent={doneCount > 0 ? (
          <TouchableOpacity style={s.clearDoneBtn} onPress={clearDone}>
            <Text style={s.clearDoneTxt}>Clear purchased items ({doneCount})</Text>
          </TouchableOpacity>
        ) : null}
        renderItem={({ item }) => {
          if (item.rowType === "section") {
            return (
              <View style={s.sectionHeader}>
                <Text style={s.sectionHeaderText}>{item.title}</Text>
                <Text style={s.sectionHeaderCount}>{item.count}</Text>
              </View>
            );
          }

          return (
            <TouchableOpacity
              style={[s.item, item.done && s.itemDone, item.selected && s.itemSelected]}
              onPress={() => (selectionMode ? toggleSelected(item.id) : toggleDone(item.id))}
              activeOpacity={0.85}
            >
              <View style={[s.checkbox, item.done && s.checkboxDone, item.selected && s.checkboxSelected]}>
                {item.done ? <Text style={s.checkmark}>✓</Text> : item.selected ? <Text style={s.checkmark}>•</Text> : null}
              </View>

              <View style={s.itemContent}>
                <View style={s.itemTitleRow}>
                  <Text style={[s.itemText, item.done && s.itemTextDone]} numberOfLines={1}>{item.text}</Text>
                  <TouchableOpacity onPress={(e) => { e.stopPropagation?.(); setItemSectionPickId(item.id); }}>
                    <Text style={item.section ? s.itemSectionInline : s.itemSectionAdd}>
                      {item.section ? `· ${item.section}` : '📍'}
                    </Text>
                  </TouchableOpacity>
                  {normalizeQty(item.quantity) > 1 ? (
                    <View style={s.qtyBadge}><Text style={s.qtyBadgeTxt}>×{normalizeQty(item.quantity)}</Text></View>
                  ) : null}
                </View>
              </View>

              <View style={s.itemRightCol}>
                {!selectionMode && (
                  <View style={s.qtyStepper}>
                    <TouchableOpacity onPress={(e) => { e.stopPropagation?.(); adjustQuantity(item.id, -1); }} style={s.qtyStepBtn}>
                      <Text style={s.qtyStepTxt}>−</Text>
                    </TouchableOpacity>
                    <Text style={s.qtyStepValue}>{normalizeQty(item.quantity)}</Text>
                    <TouchableOpacity onPress={(e) => { e.stopPropagation?.(); adjustQuantity(item.id, 1); }} style={s.qtyStepBtn}>
                      <Text style={s.qtyStepTxt}>+</Text>
                    </TouchableOpacity>
                  </View>
                )}

                {!selectionMode && (
                  <View style={s.itemActionsCol}>
                    <TouchableOpacity onPress={(e) => { e.stopPropagation?.(); handleFindAlternative(item); }} style={s.altBtn}>
                      <Text style={s.altText}>↔</Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={(e) => { e.stopPropagation?.(); removeItem(item.id); }} style={s.removeBtn}>
                      <Text style={s.removeText}>✕</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            </TouchableOpacity>
          );
        }}
      />

      <Modal visible={categoryPickerOpen} transparent animationType="fade" onRequestClose={() => setCategoryPickerOpen(false)}>
        <View style={s.modalOverlayCenter}>
          <View style={s.pickerCard}>
            <Text style={s.modalTitle}>Choose category</Text>
            {CATEGORIES.map((cat) => (
              <TouchableOpacity
                key={cat.id}
                style={[s.pickerRow, activeFilter === cat.id && s.pickerRowActive]}
                onPress={() => {
                  setFilter(cat.id);
                  setCategoryPickerOpen(false);
                }}
              >
                <Text style={s.pickerRowTxt}>{cat.emoji} {cat.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      </Modal>

      <Modal visible={sectionPickerOpen} transparent animationType="fade" onRequestClose={() => setSectionPickerOpen(false)}>
        <View style={s.modalOverlayCenter}>
          <View style={s.pickerCard}>
            <Text style={s.modalTitle}>Filter by section</Text>
            {sectionOptions.map((name) => (
              <TouchableOpacity
                key={name}
                style={[s.pickerRow, sectionFilter === name && s.pickerRowActive]}
                onPress={() => {
                  setSectionFilter(name);
                  setSectionPickerOpen(false);
                }}
              >
                <Text style={s.pickerRowTxt}>{name === "all" ? "📋 All sections" : `📍 ${name}`}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      </Modal>

      <Modal visible={!!itemSectionPickId} transparent animationType="fade" onRequestClose={() => setItemSectionPickId(null)}>
        <View style={s.modalOverlayCenter}>
          <View style={s.pickerCard}>
            <Text style={s.modalTitle}>Assign section</Text>
            {SECTION_CHOICES.map((name) => (
              <TouchableOpacity
                key={name}
                style={[s.pickerRow, items.find(it => it.id === itemSectionPickId)?.section === name && s.pickerRowActive]}
                onPress={() => setItemSection(itemSectionPickId, name)}
              >
                <Text style={s.pickerRowTxt}>📍 {name}</Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity style={[s.pickerRow, { marginTop: 4 }]} onPress={() => setItemSection(itemSectionPickId, '')}>
              <Text style={[s.pickerRowTxt, { color: MUTED }]}>✕ Clear section</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal visible={suggestOpen} transparent animationType="slide" onRequestClose={() => setSuggestOpen(false)}>
        <View style={s.modalOverlay}>
          <View style={s.modalSheet}>
            <View style={s.modalHeader}>
              <Text style={s.modalTitle}>✨ AI Shopper</Text>
              <TouchableOpacity onPress={() => setSuggestOpen(false)}>
                <Text style={s.modalClose}>✕</Text>
              </TouchableOpacity>
            </View>

            <Text style={s.modalHint}>
              Ask for budget, protein goals, meal prep, or a weekly list. Apply dietary filters below.
            </Text>

            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 2, alignItems: "center", flexDirection: "row" }}>
              {["Meat-free", "Gluten-free", "Dairy-free", "Vegan", "Budget"].map((f) => {
                const on = dietaryFilters.includes(f);
                return (
                  <TouchableOpacity
                    key={f}
                    style={[s.chip, on && s.chipActive]}
                    onPress={() => setDietaryFilters((prev) => on ? prev.filter((x) => x !== f) : [...prev, f])}
                  >
                    <Text style={s.chipTxt}>{f}</Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            <TextInput
              style={s.modalInput}
              placeholder="e.g. high-protein week for 2 people under $120"
              placeholderTextColor={MUTED}
              value={aiPrompt}
              onChangeText={setAiPrompt}
              multiline
            />

            <TouchableOpacity style={[s.modalBtn, loadingSugg && s.disabled]} onPress={handleAiSuggest} disabled={loadingSugg}>
              {loadingSugg ? <ActivityIndicator color="#fff" /> : <Text style={s.modalBtnTxt}>Build Smart List</Text>}
            </TouchableOpacity>

            {aiSuggestions.length > 0 && (
              <ScrollView style={s.suggList} contentContainerStyle={{ paddingBottom: 20 }}>
                {aiSuggestions.map((sugg, i) => (
                  <TouchableOpacity
                    key={`${sugg.name || sugg.text || "row"}_${i}`}
                    style={s.suggItem}
                    onPress={() => addItem(sugg.name || sugg.text, sugg.category, { section: sugg.section })}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={s.suggItemTxt}>{sugg.name || sugg.text}</Text>
                      <Text style={s.suggMeta}>
                        {(sugg.category || "other")} {sugg.section ? `• ${sugg.section}` : ""} {sugg.reason ? `• ${sugg.reason}` : ""}
                      </Text>
                    </View>
                    <Text style={s.addSmall}>+ Add</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>

      <Modal visible={listOpen} transparent animationType="slide" onRequestClose={() => setListOpen(false)}>
        <View style={s.modalOverlay}>
          <View style={s.modalSheet}>
            <View style={s.modalHeader}>
              <Text style={s.modalTitle}>📝 Add a Written List</Text>
              <TouchableOpacity onPress={() => setListOpen(false)}>
                <Text style={s.modalClose}>✕</Text>
              </TouchableOpacity>
            </View>

            <Text style={s.modalHint}>Write one item per line. This is still the fastest way to dump a full list in.</Text>

            <TextInput
              style={[s.modalInput, { minHeight: 150 }]}
              placeholder={"Chicken breast\nGreek yoghurt\nBlueberries\nRice cakes"}
              placeholderTextColor={MUTED}
              value={listText}
              onChangeText={setListText}
              multiline
            />

            <View style={s.twoColRow}>
              <TouchableOpacity style={[s.modalGhostBtn, { flex: 1 }]} onPress={handlePhotoImport}>
                <Text style={s.modalGhostTxt}>📷 Add via Photo</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[s.modalBtn, { flex: 1 }, listLoading && s.disabled]} onPress={handleAddWrittenList} disabled={listLoading}>
                {listLoading ? <ActivityIndicator color="#fff" /> : <Text style={s.modalBtnTxt}>Add Items</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={!!altItem} transparent animationType="slide" onRequestClose={() => { setAltItem(null); setAltSearched(false); }}>
        <View style={s.modalOverlay}>
          <View style={[s.modalSheet, { paddingBottom: insets.bottom + 20 }]}>
            <View style={s.modalHeader}>
              <Text style={s.modalTitle}>↔ Alternatives</Text>
              <TouchableOpacity onPress={() => { setAltItem(null); setAltSearched(false); }}>
                <Text style={s.modalClose}>✕</Text>
              </TouchableOpacity>
            </View>

            <Text style={s.modalHint}>
              Substitutes for: <Text style={{ color: TEXT, fontWeight: "800" }}>{altItem?.text}</Text>
              {dietaryFilters.length > 0 ? `  (${dietaryFilters.join(", ")})` : ""}
            </Text>

            {altLoading ? (
              <ActivityIndicator color="#fff" style={{ paddingVertical: 24 }} />
            ) : (
              <ScrollView style={s.suggList} contentContainerStyle={{ paddingBottom: 20 }}>
                {altSearched && altResults.length === 0 && (
                  <Text style={s.empty}>No alternatives found for this item.</Text>
                )}
                {altResults.map((alt, i) => (
                  <TouchableOpacity
                    key={`${alt.name}_${i}`}
                    style={s.suggItem}
                    onPress={() => {
                      addItem(alt.name, alt.category, { section: alt.section });
                      setAltItem(null);
                      setAltSearched(false);
                    }}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={s.suggItemTxt}>{alt.name}</Text>
                      <Text style={s.suggMeta}>
                        {alt.category} {alt.section ? `• ${alt.section}` : ""} {alt.reason ? `• ${alt.reason}` : ""}
                      </Text>
                    </View>
                    <Text style={s.addSmall}>+ Add</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>

      <Modal visible={pricingOpen} transparent animationType="slide" onRequestClose={() => { setPricingOpen(false); setPricingError(""); }}>
        <View style={s.modalOverlay}>
          <View style={[s.modalSheet, { paddingBottom: insets.bottom + 20 }]}>
            <View style={s.modalHeader}>
              <Text style={s.modalTitle}>💸 Compare Prices</Text>
              <TouchableOpacity onPress={() => { setPricingOpen(false); setPricingError(""); }}>
                <Text style={s.modalClose}>✕</Text>
              </TouchableOpacity>
            </View>

            <Text style={s.modalHint}>Estimated NZ prices — PAK'nSAVE, Woolworths, New World + alternates. Tap Compare with your list open.</Text>

            {pricingLoading ? (
              <ActivityIndicator color="#fff" style={{ paddingVertical: 24 }} />
            ) : pricingError ? (
              <Text style={[s.empty, { color: RED, paddingVertical: 16 }]}>{pricingError}</Text>
            ) : (
              <ScrollView style={s.suggList} contentContainerStyle={{ paddingBottom: 20 }}>
                {groupedPrices.map((group) => (
                  <View key={group.item} style={s.compareCard}>
                    <Text style={s.compareTitle}>{group.item}</Text>
                    {group.rows.map((row) => (
                      <View key={`${group.item}_${row.store}_${row.price}`} style={s.compareRow}>
                        <View style={{ flex: 1, paddingRight: 12 }}>
                          <Text style={s.compareStore}>{row.store}</Text>
                          {!!row.note && <Text style={s.compareNote}>{row.note}</Text>}
                        </View>
                        <Text style={s.comparePrice}>{row.price || "-"}</Text>
                      </View>
                    ))}
                  </View>
                ))}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>

      {/* Share list picker */}
      <Modal visible={sharePickerOpen} transparent animationType="slide" onRequestClose={() => setSharePickerOpen(false)}>
        <TouchableOpacity style={s.modalOverlay} activeOpacity={1} onPress={() => setSharePickerOpen(false)} />
        <View style={[s.modalSheet, { paddingBottom: 32 }]}>
          <View style={s.modalHeader}>
            <Text style={s.modalTitle}>👥 Share Shopping List</Text>
            <TouchableOpacity onPress={() => setSharePickerOpen(false)}>
              <Text style={s.modalClose}>✕</Text>
            </TouchableOpacity>
          </View>
          <Text style={[s.modalHint, { marginBottom: 12 }]}>
            {shareContacts.length === 0 ? 'Add people in Settings first.' : 'Select who can view your list in real time.'}
          </Text>
          <ScrollView style={{ maxHeight: 260 }} contentContainerStyle={{ gap: 0 }}>
            {shareContacts.map((c) => {
              const on = shareSelected.includes(c.userId);
              const initials = String(c.displayName || c.email || '?').split(/[\s@._-]+/).filter(Boolean).slice(0,2).map(p=>p[0]).join('').toUpperCase() || '?';
              return (
                <TouchableOpacity
                  key={c.userId}
                  style={{ flexDirection:'row', alignItems:'center', gap:12, paddingVertical:12, borderBottomWidth:1, borderBottomColor:STROKE }}
                  onPress={() => setShareSelected(prev => on ? prev.filter(id=>id!==c.userId) : [...prev, c.userId])}
                  activeOpacity={0.75}
                >
                  <View style={{ width:40, height:40, borderRadius:20, backgroundColor: on ? 'rgba(96,165,250,0.2)' : CARD_2, alignItems:'center', justifyContent:'center' }}>
                    <Text style={{ color: on ? ACCENT : MUTED, fontSize:15, fontWeight:'900' }}>{initials}</Text>
                  </View>
                  <Text style={{ flex:1, color:TEXT, fontSize:15, fontWeight:'700' }}>{c.displayName || c.email}</Text>
                  {on && <Text style={{ color:ACCENT, fontSize:18, fontWeight:'900' }}>✓</Text>}
                </TouchableOpacity>
              );
            })}
          </ScrollView>
          <TouchableOpacity
            style={{ backgroundColor: shareSelected.length > 0 ? ACCENT : RED, borderRadius:14, padding:14, alignItems:'center', marginTop:16 }}
            onPress={handleSaveShare}
            disabled={shareSaving}
            activeOpacity={0.85}
          >
            {shareSaving
              ? <ActivityIndicator color="#fff" />
              : <Text style={{ color:'#fff', fontSize:15, fontWeight:'900' }}>
                  {shareSelected.length === 0 ? 'Stop sharing' : `Share with ${shareSelected.length} contact${shareSelected.length !== 1 ? 's' : ''}`}
                </Text>
            }
          </TouchableOpacity>
        </View>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: BG },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    paddingHorizontal: 16,
    paddingBottom: 8,
    gap: 10,
  },
  title: { color: TEXT, fontSize: 24, fontWeight: "900" },
  subtitle: { color: MUTED, fontSize: 13, marginTop: 4, fontWeight: "700" },
  headerBtns: { flexDirection: "row", gap: 8 },
  iconBtn: {
    backgroundColor: CARD,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: STROKE,
  },
  iconBtnTxt: { color: TEXT, fontWeight: "800", fontSize: 13 },
  addRow: {
    flexDirection: "row",
    paddingHorizontal: 16,
    paddingBottom: 8,
    gap: 8,
  },
  addInput: {
    flex: 1,
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: STROKE,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: TEXT,
    fontSize: 15,
  },
  addBtn: {
    backgroundColor: ACCENT,
    borderRadius: 12,
    paddingHorizontal: 16,
    justifyContent: "center",
    alignItems: "center",
    minWidth: 76,
  },
  addBtnTxt: { color: "#fff", fontSize: 15, fontWeight: "900" },

  suggestRow: { marginBottom: 4 },
  suggestRowContent: { paddingHorizontal: 16, gap: 8 },
  suggestChip: {
    backgroundColor: ACCENT_SOFT,
    borderWidth: 1,
    borderColor: ACCENT,
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  suggestChipTxt: { color: ACCENT, fontSize: 13, fontWeight: "800" },

  guessRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingBottom: 6,
    gap: 8,
  },
  guessLabel: { color: MUTED, fontSize: 12 },
  guessChip: {
    backgroundColor: CARD,
    borderWidth: 1,
    borderColor: STROKE,
    borderRadius: 20,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  guessChipTxt: { color: TEXT, fontSize: 12, fontWeight: "700" },

  heroCard: {
    marginHorizontal: 16,
    marginBottom: 8,
    backgroundColor: CARD,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: STROKE,
    paddingVertical: 10,
  },
  summaryRow: {
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 10,
    paddingBottom: 8,
  },
  summaryTile: {
    flex: 1,
    backgroundColor: CARD_2,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: STROKE,
    paddingVertical: 10,
    paddingHorizontal: 8,
    alignItems: "center",
  },
  summaryValue: { color: TEXT, fontWeight: "900", fontSize: 18 },
  summaryLabel: { color: MUTED, fontSize: 11, fontWeight: "700", marginTop: 3 },
  spendStrip: {
    marginHorizontal: 10,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: CARD_2,
    borderWidth: 1,
    borderColor: STROKE,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 10,
  },
  spendStripLabel: { color: MUTED, fontSize: 12, fontWeight: "800" },
  spendStripValue: { color: TEXT, fontSize: 13, fontWeight: "900", flexShrink: 1, textAlign: "right" },
  selectionStrip: {
    marginHorizontal: 10,
    marginBottom: 2,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: ACCENT_SOFT,
    borderWidth: 1,
    borderColor: "rgba(31,111,235,0.35)",
  },
  selectionStripText: { color: TEXT, fontSize: 12, fontWeight: "800" },
  routeWrap: { marginBottom: 4 },
  routeBar: { paddingHorizontal: 10, gap: 8, flexDirection: "row", alignItems: "center" },
  routeChip: {
    backgroundColor: CARD_2,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: STROKE,
  },
  routeChipActive: {
    borderColor: ACCENT,
    backgroundColor: ACCENT_SOFT,
  },
  routeChipTxt: { color: TEXT, fontSize: 12, fontWeight: "800" },
  controlsBar: {
    flexDirection: "row",
    flexWrap: "wrap",
    paddingHorizontal: 10,
    paddingBottom: 6,
    paddingTop: 4,
    gap: 8,
    alignItems: "center",
  },
  dropdownBtn: {
    flexGrow: 1,
    flexBasis: "45%",
    alignItems: "center",
    backgroundColor: CARD_2,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: STROKE,
    paddingVertical: 12,
    paddingHorizontal: 12,
  },
  dropdownBtnTxt: { color: TEXT, fontWeight: "800", fontSize: 13 },
  miniBtn: {
    flexGrow: 1,
    flexBasis: "45%",
    backgroundColor: CARD_2,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: STROKE,
    paddingVertical: 12,
    paddingHorizontal: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  miniBtnActive: {
    borderColor: ACCENT,
    backgroundColor: ACCENT_SOFT,
  },
  miniBtnTxt: { color: TEXT, fontWeight: "800", fontSize: 12 },

  sectionDropdown: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginHorizontal: 10,
    marginBottom: 6,
    backgroundColor: CARD_2,
    borderWidth: 1,
    borderColor: STROKE,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  sectionDropdownTxt: { color: TEXT, fontSize: 13, fontWeight: "700", flex: 1 },
  sectionDropdownArrow: { color: MUTED, fontSize: 12, marginLeft: 6 },

  quickAddWrap: { marginBottom: 6 },
  quickAddTitle: { color: MUTED, fontSize: 12, fontWeight: "800", paddingHorizontal: 16, marginBottom: 6 },
  chipBar: { marginBottom: 2 },
  chipBarContent: { paddingHorizontal: 10, gap: 8, alignItems: "center", flexDirection: "row" },
  chip: {
    backgroundColor: CARD_2,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: STROKE,
    flexShrink: 0,
  },
  chipActive: {
    borderColor: ACCENT,
    backgroundColor: ACCENT_SOFT,
  },
  chipTxt: { color: TEXT, fontSize: 12, fontWeight: "800" },

  bestBar: { marginTop: 2, marginBottom: 2 },
  bestBarContent: { paddingHorizontal: 10, gap: 8, flexDirection: "row" },
  bestCard: {
    width: 132,
    backgroundColor: ACCENT_SOFT,
    borderWidth: 1,
    borderColor: "rgba(31,111,235,0.35)",
    borderRadius: 14,
    padding: 10,
  },
  bestItem: { color: TEXT, fontWeight: "800", fontSize: 12 },
  bestStore: { color: MUTED, fontSize: 11, marginTop: 6, fontWeight: "700" },
  bestPrice: { color: "#fff", fontSize: 17, marginTop: 4, fontWeight: "900" },

  bulkWrap: { marginBottom: 8 },
  bulkBar: { paddingHorizontal: 16, gap: 8, flexDirection: "row", alignItems: "center" },
  bulkBtn: {
    backgroundColor: CARD_2,
    borderWidth: 1,
    borderColor: STROKE,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 12,
    alignItems: "center",
  },
  bulkBtnDanger: {
    borderColor: RED,
    backgroundColor: "rgba(239,68,68,0.10)",
  },
  bulkBtnTxt: { color: TEXT, fontWeight: "800", fontSize: 12, textAlign: "center" },

  listPad: { paddingHorizontal: 16, paddingBottom: 40 },
  empty: { color: MUTED, textAlign: "center", marginTop: 40, fontStyle: "italic" },

  sharedListCard:    { marginHorizontal: 0, marginTop: 8, backgroundColor: CARD, borderRadius: 14, borderWidth: 1, borderColor: 'rgba(96,165,250,0.2)', overflow: 'hidden' },
  sharedListHeader:  { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 12, gap: 8 },
  sharedListTitle:   { color: ACCENT, fontSize: 14, fontWeight: '800', flex: 1 },
  sharedListSub:     { color: MUTED, fontSize: 12, fontWeight: '600' },
  sharedListChevron: { color: MUTED, fontSize: 12, width: 16, textAlign: 'center' },
  sharedListItems:   { paddingHorizontal: 14, paddingBottom: 12, gap: 4 },
  sharedListItem:    { paddingVertical: 3 },
  sharedListItemText:{ color: TEXT, fontSize: 14, fontWeight: '600' },
  sharedListEmpty:   { color: MUTED, fontSize: 13, fontStyle: 'italic', paddingVertical: 4 },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 4,
    paddingTop: 10,
    paddingBottom: 6,
  },
  sectionHeaderText: { color: MUTED, fontSize: 12, fontWeight: "900", textTransform: "uppercase" },
  sectionHeaderCount: { color: ORANGE, fontSize: 12, fontWeight: "900" },
  item: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 8,
    paddingHorizontal: 10,
    marginBottom: 4,
    borderWidth: 1,
    borderColor: STROKE,
    borderRadius: 10,
    backgroundColor: CARD,
    gap: 8,
  },
  itemDone: { opacity: 0.58 },
  itemSelected: { borderColor: ACCENT, backgroundColor: ACCENT_SOFT },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: MUTED,
    justifyContent: "center",
    alignItems: "center",
  },
  checkboxDone: { backgroundColor: GREEN, borderColor: GREEN },
  checkboxSelected: { borderColor: ACCENT, backgroundColor: "rgba(31,111,235,0.20)" },
  checkmark: { color: "#fff", fontSize: 13, fontWeight: "900" },
  itemContent: { flex: 1 },
  itemRightCol: { flexDirection: "row", alignItems: "center", gap: 4 },
  itemActionsCol: { flexDirection: "row", alignItems: "center", gap: 0 },
  itemSectionInline: { color: MUTED, fontSize: 11, flexShrink: 1 },
  itemSectionAdd: { color: MUTED, fontSize: 13, opacity: 0.5 },
  itemTitleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  itemText: { color: TEXT, fontSize: 14, fontWeight: "700", flexShrink: 1 },
  qtyBadge: {
    backgroundColor: ACCENT_SOFT,
    borderWidth: 1,
    borderColor: "rgba(31,111,235,0.35)",
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  qtyBadgeTxt: { color: ACCENT, fontSize: 11, fontWeight: "900" },
  qtyStepper: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: CARD_2,
    borderWidth: 1,
    borderColor: STROKE,
    borderRadius: 999,
    paddingHorizontal: 4,
    paddingVertical: 2,
    gap: 6,
  },
  qtyStepBtn: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: BG,
  },
  qtyStepTxt: { color: TEXT, fontSize: 14, fontWeight: "900" },
  qtyStepValue: { color: TEXT, fontSize: 12, fontWeight: "900", minWidth: 16, textAlign: "center" },
  itemTextDone: { textDecorationLine: "line-through", color: MUTED },
  metaRow: { flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 1 },
  itemCat: { color: MUTED, fontSize: 11, textTransform: "capitalize", fontWeight: "600" },
  itemMeta: { color: ORANGE, fontSize: 11, fontWeight: "600" },
  removeBtn: { padding: 6 },
  removeText: { color: RED, fontSize: 16, fontWeight: "900" },
  altBtn: { padding: 6 },
  altText: { color: ORANGE, fontSize: 14, fontWeight: "900" },
  clearDoneBtn: { alignItems: "center", paddingVertical: 14, marginTop: 8 },
  clearDoneTxt: { color: MUTED, fontWeight: "800", fontSize: 13 },

  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.7)",
    justifyContent: "flex-end",
  },
  modalOverlayCenter: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.7)",
    justifyContent: "center",
    padding: 20,
  },
  modalSheet: {
    backgroundColor: CARD,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    maxHeight: "82%",
  },
  pickerCard: {
    backgroundColor: CARD,
    borderRadius: 20,
    padding: 18,
    borderWidth: 1,
    borderColor: STROKE,
  },
  pickerRow: {
    backgroundColor: CARD_2,
    borderWidth: 1,
    borderColor: STROKE,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 12,
    marginTop: 8,
  },
  pickerRowActive: {
    borderColor: ACCENT,
    backgroundColor: ACCENT_SOFT,
  },
  pickerRowTxt: { color: TEXT, fontWeight: "800", fontSize: 14 },

  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 16,
  },
  modalTitle: { color: TEXT, fontSize: 18, fontWeight: "900" },
  modalClose: { color: MUTED, fontSize: 20, fontWeight: "900", padding: 4 },
  modalHint: { color: MUTED, fontSize: 13, marginBottom: 12, lineHeight: 18 },
  modalInput: {
    backgroundColor: BG,
    borderWidth: 1,
    borderColor: STROKE,
    borderRadius: 12,
    padding: 12,
    color: TEXT,
    fontSize: 14,
    marginBottom: 12,
    textAlignVertical: "top",
  },
  modalBtn: {
    backgroundColor: ACCENT,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 12,
  },
  modalBtnTxt: { color: "#fff", fontWeight: "900", fontSize: 15 },
  modalGhostBtn: {
    backgroundColor: CARD_2,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: STROKE,
    marginBottom: 12,
  },
  modalGhostTxt: { color: TEXT, fontWeight: "900", fontSize: 15 },
  disabled: { opacity: 0.55 },
  twoColRow: { flexDirection: "row", gap: 10 },
  suggList: { maxHeight: 380 },
  suggItem: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: STROKE,
    gap: 12,
  },
  suggItemTxt: { color: TEXT, fontWeight: "800", fontSize: 14, flex: 1 },
  suggMeta: { color: MUTED, fontSize: 11, lineHeight: 17, marginTop: 4 },
  addSmall: { color: ACCENT, fontWeight: "900" },

  compareCard: {
    backgroundColor: CARD_2,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: STROKE,
    padding: 14,
    marginBottom: 10,
  },
  compareTitle: { color: TEXT, fontSize: 15, fontWeight: "900", marginBottom: 8 },
  compareRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: STROKE,
  },
  compareStore: { color: ORANGE, fontWeight: "800" },
  compareNote: { color: MUTED, fontSize: 11, marginTop: 4, lineHeight: 16 },
  comparePrice: { color: "#fff", fontWeight: "900", fontSize: 16 },
});
