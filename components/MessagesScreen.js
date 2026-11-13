import AsyncStorage from "@react-native-async-storage/async-storage";
import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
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
import { ACCESS_LEVELS, acceptFriendRequest, addContact, declineFriendRequest, loadContacts, loadPendingRequests, removeContact, sendFriendRequest, updateContactAccess, updateContactIcon, updateContactName } from "../lib/contactsStore";
import { LOCATION_DURATIONS, formatExpiry, formatLocationAge, loadContactLocations, loadMyLocationShare, shareMyLocation, stopSharingLocation } from "../lib/locationStore";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTheme } from "../contexts/ThemeContext";
import { buildAIContext } from "../lib/buildAIContext";
import {
  addThreadMessage,
  createThread,
  deleteThread,
  getCurrentUserEmail,
  getCurrentUserId,
  getDMMessages,
  getDMThreads,
  getOrCreateDMThread,
  getThreadMessages,
  getThreads,
  getUserProfile,
  markMessagesRead,
  searchUserByEmail,
  sendDMMessage,
  subscribeToDMThread,
} from "../lib/threadsStore";
import { askCoach } from "./aiHelper";
import KiroxAvatar from "./KiroxAvatar";

const REACTIONS_KEY = "kirox_msg_reactions_v1";
const LAST_SEEN_KEY  = "kirox_thread_last_seen_v1";

const KIROX_SUGGESTIONS = [
  { name: "Workout",   icon: "💪" },
  { name: "Nutrition", icon: "🥗" },
  { name: "Recovery",  icon: "😴" },
  { name: "Goals",     icon: "🎯" },
  { name: "General",   icon: "💬" },
];

const CONTACT_ICONS = [
  "😀","😎","🤩","🥳","😇","🤗","🤔","😏",
  "🦁","🐯","🐻","🦊","🐺","🐸","🐼","🦋",
  "💪","🏃","🚴","🏋","⚽","🏀","🎯","🏆",
  "🔥","⚡","🌟","💫","🎉","🎸","🎮","🚀",
  "🍎","🥑","🥦","🍕","☕","🍺","🎂","🍓",
];

function fmtTime(iso) {
  if (!iso) return "";
  try {
    const d    = new Date(iso);
    const diff = Date.now() - d.getTime();
    if (diff < 86400000)  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    if (diff < 604800000) return d.toLocaleDateString([], { weekday: "short" });
    return d.toLocaleDateString([], { month: "short", day: "numeric" });
  } catch { return ""; }
}

function fmtMsgTime(iso) {
  if (!iso) return "";
  try { return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); }
  catch { return ""; }
}

function initials(str) {
  const s = String(str || "?");
  const parts = s.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return s.slice(0, 2).toUpperCase();
}

export default function MessagesScreen() {
  const { theme } = useTheme();
  const {
    bg: BG, card: CARD, cardInner: CARD_INNER, border: BORDER,
    text: TEXT, muted: MUTED, subtle: SUBTLE,
    accent: ACCENT, green: GREEN, red: RED,
  } = theme;

  // ── View state ─────────────────────────────────────────────────────────────
  const [view, setView]             = useState("list");
  // Kirox AI threads
  const [kiroxThreads, setKiroxThreads] = useState([]);
  // DM threads
  const [dmThreads, setDMThreads]   = useState([]);
  // Active thread
  const [active, setActive]         = useState(null);   // { ...thread, threadType: "kirox"|"dm" }
  const [messages, setMessages]     = useState([]);
  const [draft, setDraft]           = useState("");
  const [busy, setBusy]             = useState(false);
  const [loading, setLoading]       = useState(false);
  const [reactions, setReactions]   = useState({});
  const [lastSeen, setLastSeen]     = useState({});

  // New conversation modal
  const [showNew, setShowNew]       = useState(false);
  const [newType, setNewType]       = useState("kirox"); // "kirox" | "dm"
  const [newName, setNewName]       = useState("");
  const [dmEmail, setDmEmail]       = useState("");
  const [dmSearching, setDmSearching] = useState(false);
  const [dmError, setDmError]       = useState("");

  // Current user
  const [myId, setMyId]             = useState(null);
  const [myEmail, setMyEmail]       = useState(null);

  // Contacts
  const [contacts, setContacts]     = useState([]);
  const [pendingRequests, setPendingRequests] = useState([]);
  // accessPickerFor: { user_id, email, displayName } — the found user awaiting access level choice
  const [accessPickerFor, setAccessPickerFor] = useState(null);
  const [selectedAccess, setSelectedAccess]   = useState("full");

  // Contact management sheet
  const [contactSheet, setContactSheet]     = useState(null); // contact object
  const [editName, setEditName]             = useState("");
  const [editAccess, setEditAccess]         = useState("full");
  const [editIcon, setEditIcon]             = useState("");
  const [showIconPicker, setShowIconPicker] = useState(false);
  const [nameSaving, setNameSaving]         = useState(false);
  // Location sharing
  const [myLocShare, setMyLocShare]         = useState(null);   // my current share record
  const [contactLocs, setContactLocs]       = useState([]);     // locations shared with me
  const [locDuration, setLocDuration]       = useState(60);     // minutes, null = permanent
  const [locLoading, setLocLoading]         = useState(false);

  // Other user profile cache  { [userId]: { email, displayName } }
  const [profileCache, setProfileCache] = useState({});


  const scrollRef    = useRef(null);
  const realtimeSub  = useRef(null);

  // ── Styles ─────────────────────────────────────────────────────────────────
  const styles = useMemo(() => StyleSheet.create({
    container:      { flex: 1, backgroundColor: BG },

    listHeader:     { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: BORDER },
    listTitleWrap:  { flex: 1, marginLeft: 12 },
    listTitle:      { color: TEXT, fontSize: 22, fontWeight: "900", letterSpacing: -0.5 },
    listSub:        { color: MUTED, fontSize: 12, marginTop: 1 },
    newBtn:         { width: 36, height: 36, borderRadius: 18, backgroundColor: ACCENT, alignItems: "center", justifyContent: "center" },
    newBtnText:     { color: "#fff", fontSize: 24, fontWeight: "300", lineHeight: 36, marginTop: -1 },
    listContent:    { paddingBottom: 60 },

    sectionLabel:   { color: MUTED, fontSize: 11, fontWeight: "900", letterSpacing: 0.8, textTransform: "uppercase", paddingHorizontal: 16, paddingTop: 16, paddingBottom: 6 },

    // New conversation modal
    modalOverlay:   { flex: 1, backgroundColor: "rgba(0,0,0,0.6)", justifyContent: "flex-end" },
    modalSheet:     { backgroundColor: CARD, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: Platform.OS === "ios" ? 36 : 24 },
    modalTitle:     { color: TEXT, fontSize: 17, fontWeight: "900", marginBottom: 14 },
    typeTabs:       { flexDirection: "row", gap: 10, marginBottom: 16 },
    typeTab:        { flex: 1, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: BORDER, backgroundColor: CARD_INNER, alignItems: "center" },
    typeTabOn:      { backgroundColor: ACCENT, borderColor: ACCENT },
    typeTabText:    { color: MUTED, fontSize: 13, fontWeight: "800" },
    typeTabTextOn:  { color: "#fff" },
    suggestionRow:  { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 12 },
    suggestionChip: { backgroundColor: CARD_INNER, borderWidth: 1, borderColor: BORDER, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8 },
    suggestionText: { color: TEXT, fontSize: 13, fontWeight: "700" },
    newRow:         { flexDirection: "row", gap: 8 },
    newInput:       { flex: 1, backgroundColor: CARD_INNER, borderWidth: 1, borderColor: BORDER, borderRadius: 12, color: TEXT, paddingHorizontal: 14, paddingVertical: 10, fontSize: 14 },
    newCreateBtn:   { backgroundColor: ACCENT, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 10, justifyContent: "center" },
    newCreateText:  { color: "#fff", fontSize: 14, fontWeight: "900" },
    disabled:       { opacity: 0.4 },
    errorText:      { color: RED, fontSize: 12, marginTop: 6, fontWeight: "700" },

    // Thread list items
    emptyList:      { alignItems: "center", paddingTop: 60, paddingHorizontal: 32, gap: 14 },
    emptyTitle:     { color: TEXT, fontSize: 22, fontWeight: "900" },
    emptySub:       { color: MUTED, fontSize: 14, textAlign: "center", lineHeight: 21 },

    threadCard:     { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: BORDER },
    threadCardIcon: { width: 50, height: 50, borderRadius: 25, backgroundColor: CARD_INNER, borderWidth: 1, borderColor: BORDER, alignItems: "center", justifyContent: "center" },
    threadCardEmoji:{ fontSize: 24 },
    avatarInitials: { color: TEXT, fontSize: 18, fontWeight: "900" },
    threadCardMid:  { flex: 1, marginHorizontal: 12 },
    threadCardName: { color: TEXT, fontSize: 15, fontWeight: "800", marginBottom: 2 },
    threadCardPrev: { color: MUTED, fontSize: 13, lineHeight: 18 },
    threadCardRight:{ alignItems: "flex-end", gap: 5 },
    threadCardTime: { color: SUBTLE, fontSize: 12 },
    unreadDot:      { width: 10, height: 10, borderRadius: 5, backgroundColor: ACCENT },

    // Thread view
    threadHeader:   { flexDirection: "row", alignItems: "center", paddingHorizontal: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: BORDER, gap: 6 },
    backBtn:        { paddingHorizontal: 8, paddingVertical: 6 },
    backBtnText:    { color: ACCENT, fontSize: 22, fontWeight: "600" },
    headerIcon:     { fontSize: 20 },
    headerTitle:    { flex: 1, color: TEXT, fontSize: 17, fontWeight: "900", marginLeft: 4 },
    headerSub:      { color: MUTED, fontSize: 11, marginLeft: 4 },
    deleteBtn:      { paddingHorizontal: 10, paddingVertical: 6 },
    deleteBtnText:  { fontSize: 18 },

    msgList:        { paddingHorizontal: 12, paddingVertical: 16, gap: 4 },
    bubbleRow:      { flexDirection: "row", alignItems: "flex-end", marginBottom: 4 },
    bubbleRowUser:  { justifyContent: "flex-end" },
    bubbleRowOther: { justifyContent: "flex-start", gap: 8 },
    bubble:         { borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10, maxWidth: "76%" },
    bubbleUser:     { backgroundColor: ACCENT, borderBottomRightRadius: 4 },
    bubbleOther:    { backgroundColor: CARD, borderWidth: 1, borderColor: BORDER, borderBottomLeftRadius: 4 },
    bubbleText:     { fontSize: 14, lineHeight: 20 },
    bubbleTextUser: { color: "#fff" },
    bubbleTextOther:{ color: TEXT },
    bubbleTime:     { color: SUBTLE, fontSize: 11, marginTop: 3, marginHorizontal: 4 },
    bubbleTimeUser: { textAlign: "right" },

    reactRow:       { flexDirection: "row", gap: 6, marginTop: 3, marginLeft: 4 },
    reactBtn:       { flexDirection: "row", alignItems: "center", backgroundColor: CARD_INNER, borderWidth: 1, borderColor: BORDER, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
    reactUp:        { borderColor: GREEN, backgroundColor: "rgba(34,197,94,0.12)" },
    reactDown:      { borderColor: RED, backgroundColor: RED + "1F" },
    reactEmoji:     { fontSize: 12 },

    typingRow:      { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 2, paddingLeft: 4, marginBottom: 6 },
    typingBubble:   { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: CARD, borderWidth: 1, borderColor: BORDER, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10 },
    typingText:     { color: ACCENT, fontSize: 13, fontStyle: "italic" },

    emptyChat:      { alignItems: "center", paddingTop: 60, paddingHorizontal: 24, gap: 14 },
    emptyChatTitle: { color: TEXT, fontSize: 18, fontWeight: "900" },
    emptyChatSub:   { color: MUTED, fontSize: 13, textAlign: "center", lineHeight: 19 },

    inputBar:       { flexDirection: "row", alignItems: "flex-end", paddingHorizontal: 12, paddingTop: 8, paddingBottom: 10, borderTopWidth: 1, borderTopColor: BORDER, gap: 8, backgroundColor: BG },
    input:          { flex: 1, backgroundColor: CARD_INNER, borderWidth: 1, borderColor: BORDER, borderRadius: 22, color: TEXT, paddingHorizontal: 16, paddingVertical: 10, maxHeight: 110, fontSize: 14 },
    sendBtn:        { width: 42, height: 42, borderRadius: 21, backgroundColor: ACCENT, alignItems: "center", justifyContent: "center" },
    sendBtnOff:     { opacity: 0.38 },
    sendBtnText:    { color: "#fff", fontSize: 20, fontWeight: "700", marginTop: -1 },

    dmBadge:        { backgroundColor: ACCENT + "22", borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2, alignSelf: "flex-start", marginTop: 3 },
    dmBadgeText:    { color: ACCENT, fontSize: 10, fontWeight: "900", letterSpacing: 0.5 },

    // Contacts strip
    contactsStrip:  { paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: BORDER },
    contactsRow:    { flexDirection: "row", alignItems: "center", gap: 14 },
    contactAvatar:  { alignItems: "center", gap: 4 },
    contactCircle:  { width: 52, height: 52, borderRadius: 26, backgroundColor: CARD_INNER, borderWidth: 1, borderColor: BORDER, alignItems: "center", justifyContent: "center" },
    contactInitials:{ color: TEXT, fontSize: 18, fontWeight: "900" },
    contactEmoji:   { fontSize: 26 },
    contactName:    { color: MUTED, fontSize: 10, fontWeight: "700", maxWidth: 56, textAlign: "center" },
    addContactCircle:{ width: 52, height: 52, borderRadius: 26, backgroundColor: ACCENT + "18", borderWidth: 1, borderColor: ACCENT + "44", alignItems: "center", justifyContent: "center" },
    addContactPlus: { color: ACCENT, fontSize: 26, fontWeight: "300", lineHeight: 30 },

    // Contact management sheet
    sheetOverlay:   { flex: 1, backgroundColor: "rgba(0,0,0,0.6)", justifyContent: "flex-end" },
    sheet:          { backgroundColor: CARD, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 20, paddingBottom: Platform.OS === "ios" ? 44 : 24, paddingTop: 14, maxHeight: "88%" },
    sheetHandle:    { width: 40, height: 4, borderRadius: 2, backgroundColor: BORDER, alignSelf: "center", marginBottom: 20 },
    sheetAvatar:         { width: 80, height: 80, borderRadius: 40, backgroundColor: CARD_INNER, borderWidth: 2, borderColor: BORDER, alignItems: "center", justifyContent: "center", alignSelf: "center", marginBottom: 10 },
    sheetAvatarText:     { color: TEXT, fontSize: 28, fontWeight: "900" },
    sheetAvatarEmoji:    { fontSize: 40 },
    sheetAvatarEditBadge:{ position: "absolute", bottom: 0, right: 0, width: 24, height: 24, borderRadius: 12, backgroundColor: ACCENT, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: CARD },
    sheetAvatarEditIcon: { fontSize: 10 },
    iconPickerWrap:  { marginBottom: 16 },
    iconPickerGrid:  { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    iconCell:        { width: 44, height: 44, borderRadius: 12, backgroundColor: CARD_INNER, borderWidth: 1, borderColor: BORDER, alignItems: "center", justifyContent: "center" },
    iconCellOn:      { borderColor: ACCENT, backgroundColor: ACCENT + "22" },
    iconCellText:    { fontSize: 24 },
    iconCellClear:   { backgroundColor: CARD_INNER, borderColor: RED + "66" },
    iconCellClearText: { fontSize: 16, fontWeight: "900", color: RED },
    sheetEmail:     { color: MUTED, fontSize: 12, textAlign: "center", marginBottom: 20 },
    sheetSectionLabel: { color: MUTED, fontSize: 11, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 8, marginTop: 16 },
    nameRow:        { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 4 },
    nameInput:      { flex: 1, backgroundColor: CARD_INNER, borderWidth: 1.5, borderColor: BORDER, borderRadius: 12, color: TEXT, fontSize: 15, fontWeight: "700", paddingHorizontal: 14, paddingVertical: 11 },
    nameSaveBtn:    { backgroundColor: ACCENT, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 11, justifyContent: "center" },
    nameSaveBtnText:{ color: "#fff", fontSize: 14, fontWeight: "900" },
    accessRow:      { gap: 8 },
    csChip:         { flexDirection: "row", alignItems: "center", borderRadius: 14, borderWidth: 1, borderColor: BORDER, backgroundColor: CARD_INNER, paddingHorizontal: 14, paddingVertical: 12, gap: 12 },
    csChipOn:       { borderColor: ACCENT, backgroundColor: ACCENT + "18" },
    accessIcon:     { fontSize: 18, width: 24, textAlign: "center" },
    accessChipLeft: { flex: 1 },
    accessChipLabel:{ color: TEXT, fontSize: 14, fontWeight: "800" },
    accessChipDesc: { color: MUTED, fontSize: 12, marginTop: 1 },
    accessDot:      { width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: BORDER },
    accessDotOn:    { borderColor: ACCENT, backgroundColor: ACCENT },
    locRow:         { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    locChip:        { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 999, borderWidth: 1.5, borderColor: BORDER, backgroundColor: CARD_INNER },
    locChipOn:      { borderColor: ACCENT, backgroundColor: ACCENT + "20" },
    locChipText:    { color: MUTED, fontSize: 12, fontWeight: "800" },
    locChipTextOn:  { color: ACCENT },
    locShareBtn:    { backgroundColor: ACCENT, borderRadius: 14, paddingVertical: 13, alignItems: "center", marginTop: 12 },
    locStopBtn:     { borderWidth: 1.5, borderColor: RED, borderRadius: 14, paddingVertical: 13, alignItems: "center", marginTop: 8 },
    locShareBtnText:{ color: "#fff", fontSize: 14, fontWeight: "900" },
    locStopBtnText: { color: RED, fontSize: 14, fontWeight: "900" },
    locActiveBadge: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: GREEN + "18", borderWidth: 1, borderColor: GREEN + "55", borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8, marginTop: 10 },
    locActiveDot:   { width: 8, height: 8, borderRadius: 4, backgroundColor: GREEN },
    locActiveText:  { color: GREEN, fontSize: 12, fontWeight: "800", flex: 1 },
    contactLocCard: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: CARD_INNER, borderRadius: 12, borderWidth: 1, borderColor: BORDER, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 6 },
    contactLocName: { color: TEXT, fontSize: 14, fontWeight: "800", flex: 1 },
    contactLocMeta: { color: MUTED, fontSize: 11, marginTop: 1 },
    sheetMsgBtn:    { borderWidth: 1.5, borderColor: ACCENT, borderRadius: 14, paddingVertical: 13, alignItems: "center", marginTop: 16 },
    sheetMsgBtnText:{ color: ACCENT, fontSize: 14, fontWeight: "900" },
    sheetRemoveBtn: { alignItems: "center", paddingVertical: 14, marginTop: 4 },
    sheetRemoveText:{ color: RED, fontSize: 14, fontWeight: "700" },

    // Pending requests
    pendingSection: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 4, borderBottomWidth: 1, borderBottomColor: BORDER },
    pendingLabel:   { color: "#F59E0B", fontSize: 11, fontWeight: "900", letterSpacing: 0.8, textTransform: "uppercase", marginBottom: 8 },
    pendingCard:    { flexDirection: "row", alignItems: "center", backgroundColor: CARD_INNER, borderRadius: 12, borderWidth: 1, borderColor: "#F59E0B" + "44", padding: 10, marginBottom: 8, gap: 10 },
    pendingInfo:    { flex: 1 },
    pendingName:    { color: TEXT, fontSize: 14, fontWeight: "800" },
    pendingEmail:   { color: MUTED, fontSize: 12, marginTop: 1 },
    pendingAccess:  { color: "#F59E0B", fontSize: 11, fontWeight: "700", marginTop: 2 },
    pendingBtns:    { flexDirection: "row", gap: 6 },
    acceptBtn:      { backgroundColor: GREEN + "22", borderWidth: 1, borderColor: GREEN, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 7, alignItems: "center" },
    acceptBtnText:  { color: GREEN, fontSize: 13, fontWeight: "900" },
    declineBtn:     { backgroundColor: RED + "18", borderWidth: 1, borderColor: RED, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 7, alignItems: "center" },
    declineBtnText: { color: RED, fontSize: 13, fontWeight: "900" },

    // Access level picker
    accessPickerWrap:{ marginTop: 4 },
    accessFoundUser: { color: TEXT, fontSize: 15, fontWeight: "800", marginBottom: 4 },
    accessFoundEmail:{ color: MUTED, fontSize: 12, marginBottom: 14 },
    accessLevelRow: { gap: 8, marginBottom: 14 },
    accessChip:     { flexDirection: "row", alignItems: "center", borderRadius: 12, borderWidth: 1, borderColor: BORDER, backgroundColor: CARD_INNER, padding: 12, gap: 10 },
    accessChipOn:   { borderColor: ACCENT, backgroundColor: ACCENT + "18" },
    accessChipDot:  { width: 16, height: 16, borderRadius: 8, borderWidth: 2, borderColor: BORDER, alignItems: "center", justifyContent: "center" },
    accessChipDotOn:{ borderColor: ACCENT, backgroundColor: ACCENT },
    sendReqBtn:     { backgroundColor: ACCENT, borderRadius: 12, paddingVertical: 13, alignItems: "center", marginTop: 4 },
    sendReqBtnText: { color: "#fff", fontSize: 15, fontWeight: "900" },
    backToSearchBtn:{ marginTop: 10, alignItems: "center" },
    backToSearchText:{ color: MUTED, fontSize: 13, fontWeight: "700" },
  }), [theme]);

  // ── Load current user ──────────────────────────────────────────────────────
  useEffect(() => {
    getCurrentUserId().then(setMyId);
    getCurrentUserEmail().then(setMyEmail);
  }, []);

  // ── Load all threads ───────────────────────────────────────────────────────
  const loadAll = useCallback(async () => {
    setLoading(true);
    markMessagesRead();
    try {
      const [kirox, dm, savedContacts, pending] = await Promise.all([
        getThreads(),
        myId ? getDMThreads(myId) : Promise.resolve([]),
        loadContacts(),
        loadPendingRequests(),
      ]);
      setKiroxThreads(kirox);
      setDMThreads(dm);
      setContacts(savedContacts);
      setPendingRequests(pending);

      // Pre-fetch profiles for DM participants we haven't cached yet
      if (myId && dm.length > 0) {
        const toFetch = [];
        dm.forEach(t => {
          const otherId = t.participant_ids.find(id => id !== myId);
          if (otherId && !profileCache[otherId]) toFetch.push(otherId);
        });
        if (toFetch.length > 0) {
          const profiles = await Promise.all(toFetch.map(id => getUserProfile(id)));
          const next = { ...profileCache };
          toFetch.forEach((id, i) => { next[id] = profiles[i]; });
          setProfileCache(next);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [myId]);

  useFocusEffect(useCallback(() => {
    loadAll();
    AsyncStorage.getItem(REACTIONS_KEY).then(r => r && setReactions(JSON.parse(r))).catch(() => {});
    AsyncStorage.getItem(LAST_SEEN_KEY).then(r => r && setLastSeen(JSON.parse(r))).catch(() => {});
  }, [loadAll]));

  // ── Realtime subscription for active DM thread ─────────────────────────────
  useEffect(() => {
    if (realtimeSub.current) {
      realtimeSub.current.unsubscribe();
      realtimeSub.current = null;
    }
    if (!active || active.threadType !== "dm") return;

    realtimeSub.current = subscribeToDMThread(active.id, (newMsg) => {
      // Avoid duplicates: only add if not from myself (handleSendDM already added it optimistically)
      setMessages(prev => {
        if (prev.some(m => m.id === newMsg.id)) return prev;
        return [...prev, newMsg];
      });
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    });

    return () => {
      if (realtimeSub.current) {
        realtimeSub.current.unsubscribe();
        realtimeSub.current = null;
      }
    };
  }, [active?.id]);

  // ── Open thread ────────────────────────────────────────────────────────────
  const openKiroxThread = async (thread) => {
    setActive({ ...thread, threadType: "kirox" });
    const msgs = await getThreadMessages(thread.id);
    setMessages(msgs);
    setView("thread");
    markSeen(thread.id);
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: false }), 80);
  };

  const openDMThread = async (thread) => {
    setActive({ ...thread, threadType: "dm" });
    const msgs = await getDMMessages(thread.id);
    setMessages(msgs);
    setView("thread");
    markSeen(thread.id);
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: false }), 80);
  };

  const markSeen = (threadId) => {
    const next = { ...lastSeen, [threadId]: new Date().toISOString() };
    setLastSeen(next);
    AsyncStorage.setItem(LAST_SEEN_KEY, JSON.stringify(next)).catch(() => {});
  };

  const backToList = () => {
    setView("list");
    setDraft("");
    loadAll();
  };

  // ── Send messages ──────────────────────────────────────────────────────────
  const handleSendKirox = async () => {
    const text = draft.trim();
    if (!text || busy || !active) return;
    setBusy(true);
    setDraft("");
    try {
      await addThreadMessage(active.id, { role: "user", text });
      const updated = await getThreadMessages(active.id);
      setMessages(updated);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50);

      let reply = "";
      try {
        const ctx = await buildAIContext("dashboard");
        reply = await askCoach(
          updated.slice(-8).map(m => ({ role: m.role, text: m.text })),
          "dashboard",
          `Thread: "${active.name}". ${ctx || ""}`
        );
      } catch {
        reply = `I can help with ${active.name}. Ask me anything.`;
      }

      await addThreadMessage(active.id, { role: "assistant", text: reply });
      const final = await getThreadMessages(active.id);
      setMessages(final);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50);
    } finally {
      setBusy(false);
    }
  };

  const handleSendDM = async () => {
    const text = draft.trim();
    if (!text || busy || !active || !myId) return;
    setBusy(true);
    setDraft("");
    try {
      const sent = await sendDMMessage(active.id, myId, text);
      // Optimistic update — Realtime will also fire but deduplicated
      setMessages(prev => [...prev, sent]);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50);
    } catch (e) {
      Alert.alert("Send failed", e?.message || "Could not send message.");
    } finally {
      setBusy(false);
    }
  };

  const handleSend = () => {
    if (active?.threadType === "dm") return handleSendDM();
    return handleSendKirox();
  };

  // ── Delete thread ──────────────────────────────────────────────────────────
  const handleDelete = (thread) => {
    Alert.alert(
      "Delete conversation?",
      `"${thread.name || "This conversation"}" will be removed.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete", style: "destructive",
          onPress: async () => {
            if (active?.id === thread.id) setView("list");
            if (thread.threadType === "kirox") {
              await deleteThread(thread.id);
            }
            // DM threads: only delete locally (don't remove from Supabase so the other person keeps it)
            loadAll();
          },
        },
      ]
    );
  };

  // ── Create new conversation ────────────────────────────────────────────────
  const handleCreateKirox = async (name, icon = "💬") => {
    if (!name.trim()) return;
    const created = await createThread(name.trim(), icon);
    setNewName("");
    setShowNew(false);
    await loadAll();
    openKiroxThread(created);
  };

  const handleStartDM = async () => {
    const email = dmEmail.trim().toLowerCase();
    if (!email) return;
    setDmError("");
    setDmSearching(true);
    try {
      if (email === myEmail?.toLowerCase()) {
        setDmError("That's your own account.");
        return;
      }
      const found = await searchUserByEmail(email);
      if (!found) {
        setDmError("No Kirox account found for that email.");
        return;
      }

      // Ensure profile cached
      let profile = profileCache[found.user_id];
      if (!profile) {
        profile = await getUserProfile(found.user_id);
        setProfileCache(prev => ({ ...prev, [found.user_id]: profile }));
      }

      // Show access level picker before sending request
      setAccessPickerFor({
        user_id:     found.user_id,
        email:       found.email,
        displayName: profile?.displayName || found.email,
      });
      setSelectedAccess("full");
    } catch (e) {
      setDmError(e?.message || "Something went wrong.");
    } finally {
      setDmSearching(false);
    }
  };

  const handleSendFriendRequest = async () => {
    if (!accessPickerFor) return;
    try {
      await sendFriendRequest({
        toUserId:  accessPickerFor.user_id,
        toEmail:   accessPickerFor.email,
        accessLevel: selectedAccess,
        fromName:  myEmail?.split("@")[0] || "",
        fromEmail: myEmail || "",
      });
      setAccessPickerFor(null);
      setDmEmail("");
      setShowNew(false);
      Alert.alert("Request sent!", `Friend request sent to ${accessPickerFor.displayName || accessPickerFor.email}.`);
    } catch (e) {
      Alert.alert("Error", e?.message || "Could not send friend request.");
    }
  };

  const handleAcceptRequest = async (request) => {
    try {
      const updatedContacts = await acceptFriendRequest(request);
      setContacts(updatedContacts);
      setPendingRequests(prev => prev.filter(r => r.id !== request.id));
    } catch (e) {
      Alert.alert("Error", e?.message || "Could not accept request.");
    }
  };

  const handleDeclineRequest = async (request) => {
    try {
      await declineFriendRequest(request.id);
      setPendingRequests(prev => prev.filter(r => r.id !== request.id));
    } catch (e) {
      Alert.alert("Error", "Could not decline request.");
    }
  };

  // ── Contact management sheet ───────────────────────────────────────────────
  const openContactSheet = async (contact) => {
    setContactSheet(contact);
    setEditName(contact.displayName || contact.email || "");
    setEditAccess(contact.accessLevel || "full");
    setEditIcon(contact.icon || "");
    setShowIconPicker(false);
    setMyLocShare(null);
    setContactLocs([]);
    setLocDuration(60);
    const [myShare, theirLocs] = await Promise.all([
      loadMyLocationShare().catch(() => null),
      loadContactLocations().catch(() => []),
    ]);
    setMyLocShare(myShare);
    setContactLocs(theirLocs);
    if (myShare) setLocDuration(null);
  };

  const handleSaveContactName = async () => {
    if (!contactSheet || !editName.trim()) return;
    setNameSaving(true);
    try {
      const next = await updateContactName(contactSheet.userId, editName.trim());
      setContacts(next);
      setContactSheet(prev => ({ ...prev, displayName: editName.trim() }));
    } catch (e) {
      Alert.alert("Error", e?.message || "Could not save name.");
    } finally {
      setNameSaving(false);
    }
  };

  const handleSaveContactIcon = async (emoji) => {
    if (!contactSheet) return;
    setEditIcon(emoji);
    setShowIconPicker(false);
    try {
      const next = await updateContactIcon(contactSheet.userId, emoji);
      setContacts(next);
      setContactSheet(prev => ({ ...prev, icon: emoji }));
    } catch {}
  };

  const handleChangeAccess = async (level) => {
    if (!contactSheet) return;
    setEditAccess(level);
    try {
      const next = await updateContactAccess(contactSheet.userId, level);
      setContacts(next);
      setContactSheet(prev => ({ ...prev, accessLevel: level }));
    } catch (e) {
      Alert.alert("Error", e?.message || "Could not update access.");
    }
  };

  const handleShareLocation = async () => {
    if (!contactSheet) return;
    setLocLoading(true);
    try {
      await shareMyLocation([contactSheet.userId], locDuration);
      const myShare = await loadMyLocationShare();
      setMyLocShare(myShare);
    } catch (e) {
      Alert.alert("Location", e?.message || "Could not share location.");
    } finally {
      setLocLoading(false);
    }
  };

  const handleStopLocation = async () => {
    setLocLoading(true);
    try {
      await stopSharingLocation();
      setMyLocShare(null);
    } catch (e) {
      Alert.alert("Error", e?.message || "Could not stop sharing.");
    } finally {
      setLocLoading(false);
    }
  };

  const openContactDM = async (contact) => {
    try {
      const thread = await getOrCreateDMThread(myId, contact.userId);
      if (!profileCache[contact.userId]) {
        setProfileCache(prev => ({ ...prev, [contact.userId]: { email: contact.email, displayName: contact.displayName } }));
      }
      await loadAll();
      openDMThread({ ...thread, threadType: "dm" });
    } catch (e) {
      Alert.alert("Error", e?.message || "Could not open conversation.");
    }
  };

  const handleRemoveContact = (contact) => {
    Alert.alert(
      "Remove contact?",
      `Remove ${contact.displayName || contact.email} from your contacts?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove", style: "destructive",
          onPress: async () => {
            const next = await removeContact(contact.userId);
            setContacts(next);
          },
        },
      ]
    );
  };

  // ── Reactions ──────────────────────────────────────────────────────────────
  const handleReact = (msgId, reaction) => {
    setReactions(prev => {
      const next = { ...prev };
      if (next[msgId] === reaction) delete next[msgId];
      else next[msgId] = reaction;
      AsyncStorage.setItem(REACTIONS_KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
  };

  // ── Unread detection ───────────────────────────────────────────────────────
  const hasUnread = useMemo(() => {
    const result = {};
    kiroxThreads.forEach(t => {
      const seen = lastSeen[t.id];
      if (t.lastAt && t.lastRole === "assistant" && (!seen || t.lastAt > seen)) {
        result[t.id] = true;
      }
    });
    dmThreads.forEach(t => {
      const seen = lastSeen[t.id];
      const lastAt = t.lastMsg?.created_at;
      const lastSender = t.lastMsg?.sender_id;
      if (lastAt && lastSender && lastSender !== myId && (!seen || lastAt > seen)) {
        result[t.id] = true;
      }
    });
    return result;
  }, [kiroxThreads, dmThreads, lastSeen, myId]);

  // ── Sorted combined list ───────────────────────────────────────────────────
  const allSortedThreads = useMemo(() => {
    const kirox = kiroxThreads.map(t => ({ ...t, threadType: "kirox" }));
    const dm = dmThreads.map(t => ({ ...t, threadType: "dm" }));
    return [...kirox, ...dm].sort((a, b) => {
      const ta = a.lastAt || a.updated_at || a.createdAt || "";
      const tb = b.lastAt || b.updated_at || b.createdAt || "";
      return tb.localeCompare(ta);
    });
  }, [kiroxThreads, dmThreads]);

  // ── Helpers for DM display ─────────────────────────────────────────────────
  const getOtherUserId = (thread) =>
    thread.participant_ids?.find(id => id !== myId) ?? null;

  const getThreadDisplayName = (thread) => {
    if (thread.threadType === "kirox") return thread.name;
    const otherId = getOtherUserId(thread);
    if (!otherId) return "Direct message";
    const profile = profileCache[otherId];
    return profile?.displayName || profile?.email || "Loading…";
  };

  const getThreadPreview = (thread) => {
    if (thread.threadType === "kirox") {
      return thread.lastText || "No messages yet";
    }
    const last = thread.lastMsg;
    if (!last) return "No messages yet";
    const mine = last.sender_id === myId;
    return (mine ? "You: " : "") + String(last.text || "").slice(0, 80);
  };

  const getThreadTime = (thread) => {
    if (thread.threadType === "kirox") return fmtTime(thread.lastAt);
    return fmtTime(thread.lastMsg?.created_at || thread.updated_at);
  };

  // ── Render ─────────────────────────────────────────────────────────────────

  if (view === "thread" && active) {
    const isDM = active.threadType === "dm";
    const otherId = isDM ? getOtherUserId(active) : null;
    const otherProfile = otherId ? profileCache[otherId] : null;
    const threadName = isDM
      ? (otherProfile?.displayName || otherProfile?.email || "Direct message")
      : active.name;
    const threadSub = isDM
      ? (otherProfile?.email || "")
      : null;

    return (
      <SafeAreaView style={styles.container} edges={["top"]}>
        <View style={styles.threadHeader}>
          <TouchableOpacity style={styles.backBtn} onPress={backToList}>
            <Text style={styles.backBtnText}>‹</Text>
          </TouchableOpacity>
          {isDM ? (
            <View style={[styles.threadCardIcon, { marginRight: 0 }]}>
              <Text style={styles.avatarInitials}>{initials(threadName)}</Text>
            </View>
          ) : (
            <KiroxAvatar size={36} expression="idle" />
          )}
          <View style={{ flex: 1, marginLeft: 8 }}>
            <Text style={styles.headerTitle} numberOfLines={1}>{threadName}</Text>
            {threadSub ? <Text style={styles.headerSub}>{threadSub}</Text> : null}
          </View>
          <TouchableOpacity style={styles.deleteBtn} onPress={() => handleDelete({ ...active })}>
            <Text style={styles.deleteBtnText}>🗑</Text>
          </TouchableOpacity>
        </View>

        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === "ios" ? "padding" : "padding"}
          keyboardVerticalOffset={Platform.OS === "android" ? 25 : 0}
        >
          <ScrollView
            ref={scrollRef}
            contentContainerStyle={styles.msgList}
            keyboardShouldPersistTaps="handled"
            onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
          >
            {messages.length === 0 ? (
              <View style={styles.emptyChat}>
                {isDM
                  ? <Text style={styles.emptyChatTitle}>👋</Text>
                  : <Text style={styles.emptyChatTitle}>🤖</Text>
                }
                <Text style={styles.emptyChatSub}>
                  {isDM
                    ? `Start a conversation with ${threadName}`
                    : `Ask Kirox anything about ${active.name}`
                  }
                </Text>
              </View>
            ) : (
              messages.map((msg, i) => {
                const isMe = isDM ? msg.sender_id === myId : msg.role === "user";
                const msgId = msg.id;
                return (
                  <View key={msgId || i}>
                    <View style={[styles.bubbleRow, isMe ? styles.bubbleRowUser : styles.bubbleRowOther]}>
                      {!isMe && !isDM && (
                        <KiroxAvatar size={28} expression="idle" />
                      )}
                      {!isMe && isDM && (
                        <View style={[styles.threadCardIcon, { width: 28, height: 28, borderRadius: 14 }]}>
                          <Text style={{ color: TEXT, fontSize: 12, fontWeight: "900" }}>{initials(threadName)}</Text>
                        </View>
                      )}
                      <View style={[styles.bubble, isMe ? styles.bubbleUser : styles.bubbleOther]}>
                        <Text style={[styles.bubbleText, isMe ? styles.bubbleTextUser : styles.bubbleTextOther]}>
                          {msg.text}
                        </Text>
                        <Text style={[styles.bubbleTime, isMe && styles.bubbleTimeUser]}>
                          {fmtMsgTime(msg.createdAt || msg.created_at)}
                        </Text>
                      </View>
                    </View>
                    {!isMe && (
                      <View style={styles.reactRow}>
                        {["👍", "👎"].map(emoji => (
                          <TouchableOpacity
                            key={emoji}
                            style={[styles.reactBtn, reactions[msgId] === emoji && (emoji === "👍" ? styles.reactUp : styles.reactDown)]}
                            onPress={() => handleReact(msgId, emoji)}
                          >
                            <Text style={styles.reactEmoji}>{emoji}</Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                    )}
                  </View>
                );
              })
            )}
            {busy && !isDM && (
              <View style={styles.typingRow}>
                <KiroxAvatar size={28} expression="idle" speaking />
                <View style={styles.typingBubble}>
                  <ActivityIndicator size="small" color={ACCENT} />
                  <Text style={styles.typingText}>Kirox is thinking…</Text>
                </View>
              </View>
            )}
          </ScrollView>

          <View style={styles.inputBar}>
            <TextInput
              style={styles.input}
              value={draft}
              onChangeText={setDraft}
              placeholder={isDM ? "Message…" : "Ask Kirox…"}
              placeholderTextColor={MUTED}
              multiline
              maxLength={600}
              returnKeyType="send"
              blurOnSubmit={false}
              onFocus={() => setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 200)}
              onSubmitEditing={() => { if (draft.trim() && !busy) handleSend(); }}
            />
            <TouchableOpacity
              style={[styles.sendBtn, (!draft.trim() || busy) && styles.sendBtnOff]}
              onPress={handleSend}
              disabled={!draft.trim() || busy}
            >
              {busy ? (
                <ActivityIndicator color="#fff" size="small" />
              ) : (
                <Text style={styles.sendBtnText}>➤</Text>
              )}
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  // ── List view ──────────────────────────────────────────────────────────────
  const isEmpty = allSortedThreads.length === 0;

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      {/* Header */}
      <View style={styles.listHeader}>
        <KiroxAvatar size={40} expression="idle" />
        <View style={styles.listTitleWrap}>
          <Text style={styles.listTitle}>Messages</Text>
          <Text style={styles.listSub}>Kirox AI + friends on Kirox</Text>
        </View>
        <TouchableOpacity style={styles.newBtn} onPress={() => { setShowNew(true); setNewType("kirox"); setDmEmail(""); setDmError(""); setAccessPickerFor(null); }}>
          <Text style={styles.newBtnText}>+</Text>
        </TouchableOpacity>
      </View>

      {/* Pending friend requests */}
      {pendingRequests.length > 0 && (
        <View style={styles.pendingSection}>
          <Text style={styles.pendingLabel}>Friend requests ({pendingRequests.length})</Text>
          {pendingRequests.map(req => (
            <View key={req.id} style={styles.pendingCard}>
              <View style={styles.pendingInfo}>
                <Text style={styles.pendingName}>{req.from_name || req.from_email || "Kirox user"}</Text>
                {!!req.from_email && <Text style={styles.pendingEmail}>{req.from_email}</Text>}
                <Text style={styles.pendingAccess}>
                  {ACCESS_LEVELS.find(a => a.id === req.access_level)?.label || "Full access"} requested
                </Text>
              </View>
              <View style={styles.pendingBtns}>
                <TouchableOpacity style={styles.acceptBtn} onPress={() => handleAcceptRequest(req)}>
                  <Text style={styles.acceptBtnText}>✓</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.declineBtn} onPress={() => handleDeclineRequest(req)}>
                  <Text style={styles.declineBtnText}>✕</Text>
                </TouchableOpacity>
              </View>
            </View>
          ))}
        </View>
      )}

      {/* Contacts strip */}
      <View style={styles.contactsStrip}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View style={styles.contactsRow}>
            {/* Add contact button */}
            <TouchableOpacity
              style={styles.contactAvatar}
              onPress={() => { setShowNew(true); setNewType("dm"); setDmEmail(""); setDmError(""); setAccessPickerFor(null); }}
              activeOpacity={0.75}
            >
              <View style={styles.addContactCircle}>
                <Text style={styles.addContactPlus}>+</Text>
              </View>
              <Text style={styles.contactName}>Add</Text>
            </TouchableOpacity>
            {contacts.map(contact => (
              <TouchableOpacity
                key={contact.userId}
                style={styles.contactAvatar}
                onPress={() => openContactDM(contact)}
                onLongPress={() => openContactSheet(contact)}
                activeOpacity={0.75}
              >
                <View style={styles.contactCircle}>
                  {contact.icon
                    ? <Text style={styles.contactEmoji}>{contact.icon}</Text>
                    : <Text style={styles.contactInitials}>{initials(contact.displayName || contact.email)}</Text>
                  }
                </View>
                <Text style={styles.contactName} numberOfLines={1}>
                  {(contact.displayName || contact.email || "").split(/[@\s]/)[0]}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </ScrollView>
      </View>

      {loading ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <ActivityIndicator color={ACCENT} />
        </View>
      ) : isEmpty ? (
        <View style={styles.emptyList}>
          <Text style={styles.emptyTitle}>No messages yet</Text>
          <Text style={styles.emptySub}>Tap + to start a Kirox AI chat or add a friend to message them.</Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.listContent}>
          {allSortedThreads.map(thread => {
            const isKirox = thread.threadType === "kirox";
            const name = getThreadDisplayName(thread);
            const preview = getThreadPreview(thread);
            const time = getThreadTime(thread);
            const unread = hasUnread[thread.id];

            return (
              <TouchableOpacity
                key={thread.id}
                style={styles.threadCard}
                onPress={() => isKirox ? openKiroxThread(thread) : openDMThread(thread)}
                onLongPress={() => handleDelete(thread)}
                activeOpacity={0.75}
              >
                {/* Avatar */}
                <View style={styles.threadCardIcon}>
                  {isKirox
                    ? <Text style={styles.threadCardEmoji}>{thread.icon || "💬"}</Text>
                    : <Text style={styles.avatarInitials}>{initials(name)}</Text>
                  }
                </View>

                <View style={styles.threadCardMid}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <Text style={styles.threadCardName} numberOfLines={1}>{name}</Text>
                    {!isKirox && (
                      <View style={styles.dmBadge}><Text style={styles.dmBadgeText}>DM</Text></View>
                    )}
                  </View>
                  <Text style={styles.threadCardPrev} numberOfLines={1}>{preview}</Text>
                </View>

                <View style={styles.threadCardRight}>
                  <Text style={styles.threadCardTime}>{time}</Text>
                  {unread && <View style={styles.unreadDot} />}
                </View>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      )}

      {/* Contact management sheet */}
      <Modal visible={!!contactSheet} transparent animationType="slide" onRequestClose={() => setContactSheet(null)}>
        <TouchableOpacity style={styles.sheetOverlay} activeOpacity={1} onPress={() => setContactSheet(null)}>
          <TouchableOpacity activeOpacity={1} onPress={() => {}}>
            <ScrollView style={styles.sheet} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <View style={styles.sheetHandle} />

              {/* Avatar — tap to change icon */}
              <TouchableOpacity
                style={styles.sheetAvatar}
                onPress={() => setShowIconPicker(v => !v)}
                activeOpacity={0.75}
              >
                {editIcon
                  ? <Text style={styles.sheetAvatarEmoji}>{editIcon}</Text>
                  : <Text style={styles.sheetAvatarText}>{initials(contactSheet?.displayName || contactSheet?.email)}</Text>
                }
                <View style={styles.sheetAvatarEditBadge}>
                  <Text style={styles.sheetAvatarEditIcon}>✏️</Text>
                </View>
              </TouchableOpacity>
              <Text style={styles.sheetEmail}>{contactSheet?.email}</Text>

              {/* Emoji icon picker */}
              {showIconPicker && (
                <View style={styles.iconPickerWrap}>
                  <View style={styles.iconPickerGrid}>
                    {editIcon ? (
                      <TouchableOpacity
                        style={[styles.iconCell, styles.iconCellClear]}
                        onPress={() => handleSaveContactIcon("")}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.iconCellClearText}>✕</Text>
                      </TouchableOpacity>
                    ) : null}
                    {CONTACT_ICONS.map(emoji => (
                      <TouchableOpacity
                        key={emoji}
                        style={[styles.iconCell, editIcon === emoji && styles.iconCellOn]}
                        onPress={() => handleSaveContactIcon(emoji)}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.iconCellText}>{emoji}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              )}

              {/* Display name */}
              <Text style={styles.sheetSectionLabel}>Display name</Text>
              <View style={styles.nameRow}>
                <TextInput
                  style={styles.nameInput}
                  value={editName}
                  onChangeText={setEditName}
                  placeholder="Their name"
                  placeholderTextColor={MUTED}
                  returnKeyType="done"
                  onSubmitEditing={handleSaveContactName}
                />
                <TouchableOpacity style={styles.nameSaveBtn} onPress={handleSaveContactName} disabled={nameSaving}>
                  {nameSaving
                    ? <ActivityIndicator color="#fff" size="small" />
                    : <Text style={styles.nameSaveBtnText}>Save</Text>
                  }
                </TouchableOpacity>
              </View>

              {/* Access level */}
              <Text style={styles.sheetSectionLabel}>What they can see</Text>
              <View style={styles.accessRow}>
                {ACCESS_LEVELS.map(level => (
                  <TouchableOpacity
                    key={level.id}
                    style={[styles.csChip, editAccess === level.id && styles.csChipOn]}
                    onPress={() => handleChangeAccess(level.id)}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.accessIcon}>{level.icon}</Text>
                    <View style={styles.accessChipLeft}>
                      <Text style={styles.accessChipLabel}>{level.label}</Text>
                      <Text style={styles.accessChipDesc}>{level.desc}</Text>
                    </View>
                    <View style={[styles.accessDot, editAccess === level.id && styles.accessDotOn]} />
                  </TouchableOpacity>
                ))}
              </View>

              {/* Location sharing */}
              <Text style={styles.sheetSectionLabel}>Share my location</Text>
              {myLocShare ? (
                <>
                  <View style={styles.locActiveBadge}>
                    <View style={styles.locActiveDot} />
                    <Text style={styles.locActiveText}>
                      Sharing • {formatExpiry(myLocShare.expires_at)} • Updated {formatLocationAge(myLocShare.updated_at)}
                    </Text>
                  </View>
                  <TouchableOpacity style={styles.locStopBtn} onPress={handleStopLocation} disabled={locLoading}>
                    {locLoading
                      ? <ActivityIndicator color={RED} size="small" />
                      : <Text style={styles.locStopBtnText}>Stop sharing</Text>
                    }
                  </TouchableOpacity>
                </>
              ) : (
                <>
                  <View style={styles.locRow}>
                    {LOCATION_DURATIONS.map(d => (
                      <TouchableOpacity
                        key={String(d.minutes)}
                        style={[styles.locChip, locDuration === d.minutes && styles.locChipOn]}
                        onPress={() => setLocDuration(d.minutes)}
                      >
                        <Text style={[styles.locChipText, locDuration === d.minutes && styles.locChipTextOn]}>{d.label}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                  <TouchableOpacity style={styles.locShareBtn} onPress={handleShareLocation} disabled={locLoading}>
                    {locLoading
                      ? <ActivityIndicator color="#fff" size="small" />
                      : <Text style={styles.locShareBtnText}>Share my location</Text>
                    }
                  </TouchableOpacity>
                </>
              )}

              {/* Contacts sharing their location with me */}
              {contactLocs.filter(l => l.owner_id === contactSheet?.userId).map(loc => (
                <View key={loc.id} style={styles.contactLocCard}>
                  <Text style={{ fontSize: 20 }}>📍</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.contactLocName}>{contactSheet?.displayName || contactSheet?.email}</Text>
                    <Text style={styles.contactLocMeta}>
                      {formatExpiry(loc.expires_at)} • Updated {formatLocationAge(loc.updated_at)}
                    </Text>
                  </View>
                </View>
              ))}

              {/* Message button */}
              <TouchableOpacity
                style={styles.sheetMsgBtn}
                onPress={() => { setContactSheet(null); openContactDM(contactSheet); }}
              >
                <Text style={styles.sheetMsgBtnText}>Message</Text>
              </TouchableOpacity>

              {/* Remove contact */}
              <TouchableOpacity
                style={styles.sheetRemoveBtn}
                onPress={() => {
                  setContactSheet(null);
                  handleRemoveContact(contactSheet);
                }}
              >
                <Text style={styles.sheetRemoveText}>Remove contact</Text>
              </TouchableOpacity>

              <View style={{ height: 20 }} />
            </ScrollView>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      {/* New conversation modal */}
      {showNew && (
        <TouchableOpacity style={styles.modalOverlay} activeOpacity={1} onPress={() => { setShowNew(false); setAccessPickerFor(null); }}>
          <TouchableOpacity activeOpacity={1} onPress={() => {}}>
            <KeyboardAvoidingView
              behavior={Platform.OS === "ios" ? "padding" : "height"}
              style={styles.modalSheet}
            >
              <Text style={styles.modalTitle}>New conversation</Text>

              {/* Type selector */}
              <View style={styles.typeTabs}>
                <TouchableOpacity
                  style={[styles.typeTab, newType === "kirox" && styles.typeTabOn]}
                  onPress={() => setNewType("kirox")}
                >
                  <Text style={[styles.typeTabText, newType === "kirox" && styles.typeTabTextOn]}>🤖 Ask Kirox</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.typeTab, newType === "dm" && styles.typeTabOn]}
                  onPress={() => setNewType("dm")}
                >
                  <Text style={[styles.typeTabText, newType === "dm" && styles.typeTabTextOn]}>👥 Message friend</Text>
                </TouchableOpacity>
              </View>

              {newType === "kirox" ? (
                <>
                  <View style={styles.suggestionRow}>
                    {KIROX_SUGGESTIONS.map(s => (
                      <TouchableOpacity key={s.name} style={styles.suggestionChip} onPress={() => handleCreateKirox(s.name, s.icon)}>
                        <Text style={styles.suggestionText}>{s.icon} {s.name}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                  <View style={styles.newRow}>
                    <TextInput
                      style={styles.newInput}
                      placeholder="Custom topic…"
                      placeholderTextColor={MUTED}
                      value={newName}
                      onChangeText={setNewName}
                      onSubmitEditing={() => handleCreateKirox(newName)}
                      returnKeyType="go"
                    />
                    <TouchableOpacity
                      style={[styles.newCreateBtn, !newName.trim() && styles.disabled]}
                      onPress={() => handleCreateKirox(newName)}
                      disabled={!newName.trim()}
                    >
                      <Text style={styles.newCreateText}>Start</Text>
                    </TouchableOpacity>
                  </View>
                </>
              ) : accessPickerFor ? (
                <View style={styles.accessPickerWrap}>
                  <Text style={styles.accessFoundUser}>{accessPickerFor.displayName}</Text>
                  <Text style={styles.accessFoundEmail}>{accessPickerFor.email}</Text>
                  <View style={styles.accessLevelRow}>
                    {ACCESS_LEVELS.map(level => (
                      <TouchableOpacity
                        key={level.id}
                        style={[styles.accessChip, selectedAccess === level.id && styles.accessChipOn]}
                        onPress={() => setSelectedAccess(level.id)}
                        activeOpacity={0.8}
                      >
                        <View style={styles.accessChipLeft}>
                          <Text style={styles.accessChipLabel}>{level.label}</Text>
                          <Text style={styles.accessChipDesc}>{level.desc}</Text>
                        </View>
                        <View style={[styles.accessChipDot, selectedAccess === level.id && styles.accessChipDotOn]} />
                      </TouchableOpacity>
                    ))}
                  </View>
                  <TouchableOpacity style={styles.sendReqBtn} onPress={handleSendFriendRequest}>
                    <Text style={styles.sendReqBtnText}>Send friend request</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.backToSearchBtn} onPress={() => setAccessPickerFor(null)}>
                    <Text style={styles.backToSearchText}>Back</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <>
                  <Text style={{ color: MUTED, fontSize: 13, marginBottom: 10, lineHeight: 19 }}>
                    Enter the email address of someone who has a Kirox account.
                  </Text>
                  <View style={styles.newRow}>
                    <TextInput
                      style={styles.newInput}
                      placeholder="their@email.com"
                      placeholderTextColor={MUTED}
                      value={dmEmail}
                      onChangeText={(t) => { setDmEmail(t); setDmError(""); }}
                      autoCapitalize="none"
                      keyboardType="email-address"
                      onSubmitEditing={handleStartDM}
                      returnKeyType="go"
                    />
                    <TouchableOpacity
                      style={[styles.newCreateBtn, (!dmEmail.trim() || dmSearching) && styles.disabled]}
                      onPress={handleStartDM}
                      disabled={!dmEmail.trim() || dmSearching}
                    >
                      {dmSearching
                        ? <ActivityIndicator color="#fff" size="small" />
                        : <Text style={styles.newCreateText}>Go</Text>
                      }
                    </TouchableOpacity>
                  </View>
                  {!!dmError && <Text style={styles.errorText}>{dmError}</Text>}
                </>
              )}
            </KeyboardAvoidingView>
          </TouchableOpacity>
        </TouchableOpacity>
      )}

    </SafeAreaView>
  );
}
