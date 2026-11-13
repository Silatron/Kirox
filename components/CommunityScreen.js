import AsyncStorage from "@react-native-async-storage/async-storage";
import * as ImagePicker from "expo-image-picker";
import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTheme } from "../contexts/ThemeContext";
import {
  CATEGORIES,
  VISIBILITY_META,
  createPost,
  createTextPost,
  deletePost,
  loadFeedPosts,
  loadMyPosts,
  loadProfile,
} from "../lib/profileStore";
import { supabase } from "../lib/supabase";

// ── Constants ─────────────────────────────────────────────────────────────────

const FORUM_REPLIES_KEY = "kirox_forum_replies_v1";
const LIKES_KEY = "kirox_post_likes_v1";
const FEED_CATS = CATEGORIES.filter(c => c.id !== "all");
const TABS = ["Feed", "Forum", "Profile"];
const SCREEN_W = Dimensions.get("window").width;
const GRID_GAP = 2;
const GRID_CELL = (SCREEN_W - GRID_GAP * 2) / 3;

// Deterministic avatar palette
const AV_PALETTE = ["#60A5FA","#34d399","#f472b6","#fb923c","#a78bfa","#22d3ee","#fbbf24","#fb7185"];

function hashStr(s) {
  let h = 0;
  for (let i = 0; i < (s || "").length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

function avatarColor(id) { return AV_PALETTE[hashStr(id || "") % AV_PALETTE.length]; }

function catThemeKey(id) {
  return { training: "accent", progress: "green", advice: "orange", plan: "purple",
           discussion: "cyan", nutrition: "green", general: "muted", all: "accent" }[id] || "accent";
}
function catColor(id, theme) { return theme[catThemeKey(id)] || theme.accent; }

function uid() { return `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`; }

function fmtAge(iso) {
  if (!iso) return "";
  const d = Date.now() - new Date(iso).getTime();
  if (d < 60000)     return "just now";
  if (d < 3600000)   return `${Math.floor(d / 60000)}m`;
  if (d < 86400000)  return `${Math.floor(d / 3600000)}h`;
  if (d < 604800000) return `${Math.floor(d / 86400000)}d`;
  return new Date(iso).toLocaleDateString([], { month: "short", day: "numeric" });
}

function catMeta(id) {
  return CATEGORIES.find(c => c.id === id) || { label: id || "post", icon: "📌" };
}
function displayName(post, myId) {
  if (post.user_id === myId) return "You";
  return post.user_display_name || emailToName(post.user_email) || "Kirox User";
}
function emailToName(email) {
  if (!email) return "";
  return email.split("@")[0].replace(/[._-]/g, " ").replace(/\b\w/g, c => c.toUpperCase());
}
function initials(name) {
  const p = String(name || "U").trim().split(/\s+/);
  return p.length >= 2 ? (p[0][0] + p[1][0]).toUpperCase() : String(name || "U").slice(0, 2).toUpperCase();
}

// ── AsyncStorage helpers ──────────────────────────────────────────────────────

async function getReplies(tid) {
  try { const r = await AsyncStorage.getItem(FORUM_REPLIES_KEY); return (r ? JSON.parse(r) : {})[tid] || []; }
  catch { return []; }
}
async function saveReply(tid, reply) {
  try {
    const r = await AsyncStorage.getItem(FORUM_REPLIES_KEY);
    const all = r ? JSON.parse(r) : {};
    all[tid] = [...(all[tid] || []), reply];
    await AsyncStorage.setItem(FORUM_REPLIES_KEY, JSON.stringify(all));
  } catch {}
}
async function getReplyCount(tid) {
  try { const r = await AsyncStorage.getItem(FORUM_REPLIES_KEY); return ((r ? JSON.parse(r) : {})[tid] || []).length; }
  catch { return 0; }
}
async function isLikedStore(pid) {
  try { const r = await AsyncStorage.getItem(LIKES_KEY); return !!(r ? JSON.parse(r) : {})[pid]; }
  catch { return false; }
}
async function toggleLikeStore(pid) {
  try {
    const r = await AsyncStorage.getItem(LIKES_KEY);
    const all = r ? JSON.parse(r) : {};
    const was = !!all[pid];
    if (was) delete all[pid]; else all[pid] = true;
    await AsyncStorage.setItem(LIKES_KEY, JSON.stringify(all));
    return !was;
  } catch { return false; }
}

// ── Avatar ────────────────────────────────────────────────────────────────────

function Avatar({ userId, name, size = 44 }) {
  const ac = avatarColor(userId);
  const r = size / 2;
  const bw = Math.max(1.5, size * 0.05);
  return (
    <View style={{ width: size, height: size, borderRadius: r, borderWidth: bw, borderColor: ac + "90", padding: Math.max(1, Math.floor(size * 0.04)) }}>
      <View style={{ flex: 1, borderRadius: r - bw, backgroundColor: ac + "22", alignItems: "center", justifyContent: "center" }}>
        <Text style={{ color: ac, fontWeight: "900", fontSize: size * 0.35 }}>{initials(name)}</Text>
      </View>
    </View>
  );
}

// ── Quick compose bar ─────────────────────────────────────────────────────────

function QuickCompose({ userId, name, theme, onPost, onPhoto, onWorkout, onDiscuss }) {
  const { card: CARD, border: BORDER, text: TEXT, muted: MUTED, accent: PRIMARY, orange: AMBER, cyan: CYAN } = theme;
  return (
    <View style={{ marginHorizontal: 14, marginBottom: 4, backgroundColor: CARD, borderRadius: 18, borderWidth: 1, borderColor: BORDER, overflow: "hidden" }}>
      <TouchableOpacity
        onPress={onPost}
        style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 12, gap: 12 }}
        activeOpacity={0.7}
      >
        <Avatar userId={userId} name={name} size={40} />
        <View style={{ flex: 1, backgroundColor: BORDER + "40", borderRadius: 22, paddingHorizontal: 14, paddingVertical: 10 }}>
          <Text style={{ color: MUTED, fontSize: 14.5 }}>What's on your mind?</Text>
        </View>
      </TouchableOpacity>
      <View style={{ flexDirection: "row", borderTopWidth: 1, borderTopColor: BORDER }}>
        {[
          { label: "Photo",    icon: "📷", onPress: onPhoto,   color: PRIMARY },
          { label: "Workout",  icon: "💪", onPress: onWorkout, color: AMBER },
          { label: "Discuss",  icon: "💬", onPress: onDiscuss, color: CYAN },
        ].map(({ label, icon, onPress, color }, i) => (
          <TouchableOpacity
            key={label}
            onPress={onPress}
            style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", paddingVertical: 10, gap: 6, borderRightWidth: i < 2 ? 1 : 0, borderRightColor: BORDER }}
          >
            <Text style={{ fontSize: 15 }}>{icon}</Text>
            <Text style={{ color: color, fontWeight: "700", fontSize: 13 }}>{label}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}

// ── Post card ─────────────────────────────────────────────────────────────────

function PostCard({ post, myId, theme, onDelete, onComment }) {
  const { card: CARD, border: BORDER, text: TEXT, muted: MUTED } = theme;
  const [liked, setLiked] = useState(false);
  const [likeCount, setLikeCount] = useState(0);
  const cat = catMeta(post.category);
  const cc = catColor(post.category, theme);
  const name = displayName(post, myId);
  const isMe = post.user_id === myId;
  const hasPhoto = post.media_type === "photo" && !!post.media_url;

  useEffect(() => { isLikedStore(post.id).then(setLiked); }, [post.id]);

  const handleLike = async () => {
    const next = await toggleLikeStore(post.id);
    setLiked(next);
    setLikeCount(p => next ? p + 1 : Math.max(0, p - 1));
  };

  return (
    <View style={{ backgroundColor: CARD, borderRadius: 20, borderWidth: 1, borderColor: BORDER, marginBottom: 12, overflow: "hidden" }}>

      {/* ── Header ── */}
      <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingTop: 14, paddingBottom: 10, gap: 10 }}>
        <Avatar userId={post.user_id} name={name} size={46} />
        <View style={{ flex: 1 }}>
          <Text style={{ color: TEXT, fontWeight: "800", fontSize: 15, letterSpacing: -0.3 }}>{name}</Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 }}>
            <Text style={{ color: MUTED, fontSize: 11 }}>{fmtAge(post.created_at || post.posted_at)}</Text>
            <View style={{ width: 3, height: 3, borderRadius: 1.5, backgroundColor: MUTED + "60" }} />
            <View style={{ backgroundColor: cc + "20", borderRadius: 10, paddingHorizontal: 7, paddingVertical: 2 }}>
              <Text style={{ color: cc, fontSize: 10, fontWeight: "900" }}>{cat.icon} {cat.label}</Text>
            </View>
          </View>
        </View>
        {isMe && !!onDelete && (
          <TouchableOpacity onPress={() => onDelete(post)} hitSlop={{ top: 10, right: 10, bottom: 10, left: 10 }}>
            <Text style={{ color: MUTED, fontSize: 22, letterSpacing: 2 }}>···</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* ── Caption ── */}
      {!!post.caption && (
        <Text style={{ color: TEXT, fontSize: 15, lineHeight: 23, letterSpacing: -0.1, paddingHorizontal: 14, paddingBottom: hasPhoto ? 10 : 0 }}>
          {post.caption}
        </Text>
      )}

      {/* ── Photo ── */}
      {hasPhoto && (
        <Image source={{ uri: post.media_url }} style={{ width: "100%", aspectRatio: 1.55 }} resizeMode="cover" />
      )}

      {/* ── Workout badge ── */}
      {post.media_type === "workout" && (
        <View style={{ paddingHorizontal: 14, paddingTop: 4, paddingBottom: 2 }}>
          <View style={{ backgroundColor: theme.orange + "18", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text style={{ fontSize: 15 }}>💪</Text>
            <Text style={{ color: theme.orange, fontWeight: "800", fontSize: 12 }}>Workout session logged</Text>
          </View>
        </View>
      )}

      {/* ── Location ── */}
      {!!post.location_label && (
        <Text style={{ color: MUTED, fontSize: 11, fontWeight: "600", paddingHorizontal: 14, paddingTop: 6 }}>📍 {post.location_label}</Text>
      )}

      {/* ── Like count strip ── */}
      {likeCount > 0 && (
        <View style={{ paddingHorizontal: 14, paddingTop: 8 }}>
          <Text style={{ color: MUTED, fontSize: 12, fontWeight: "700" }}>
            {likeCount} {likeCount === 1 ? "like" : "likes"}
          </Text>
        </View>
      )}

      {/* ── Action bar ── */}
      <View style={{ flexDirection: "row", borderTopWidth: 1, borderTopColor: BORDER, marginTop: 10 }}>
        {[
          { label: liked ? "Liked" : "Like", icon: liked ? "❤️" : "🤍", onPress: handleLike, active: liked, color: theme.pink },
          { label: "Comment", icon: "💬", onPress: onComment, active: false, color: MUTED },
          { label: "Share",   icon: "↗️",  onPress: () => {},  active: false, color: MUTED },
        ].map(({ label, icon, onPress, active, color }, i) => (
          <TouchableOpacity
            key={label}
            onPress={onPress}
            style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", paddingVertical: 11, gap: 6, borderRightWidth: i < 2 ? 1 : 0, borderRightColor: BORDER }}
          >
            <Text style={{ fontSize: 17 }}>{icon}</Text>
            <Text style={{ color: active ? color : MUTED, fontWeight: active ? "800" : "600", fontSize: 13 }}>{label}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}

// ── Topic detail ──────────────────────────────────────────────────────────────

function TopicDetail({ topic, myId, theme, onBack }) {
  const { bg: BG, card: CARD, border: BORDER, text: TEXT, muted: MUTED, accent: PRIMARY } = theme;
  const [replies, setReplies] = useState([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [myEmail, setMyEmail] = useState("");

  useEffect(() => {
    getReplies(topic.id).then(setReplies);
    supabase.auth.getUser().then(({ data }) => setMyEmail(data?.user?.email || ""));
  }, [topic.id]);

  const submit = async () => {
    if (!draft.trim() || busy) return;
    setBusy(true);
    const reply = { id: uid(), text: draft.trim(), userEmail: myEmail, userId: myId, ts: new Date().toISOString() };
    await saveReply(topic.id, reply);
    setReplies(prev => [...prev, reply]);
    setDraft("");
    setBusy(false);
  };

  const name = displayName(topic, myId);
  const cat = catMeta(topic.category);
  const cc = catColor(topic.category, theme);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: BG }} edges={["top"]}>
      <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: BORDER, gap: 10 }}>
        <TouchableOpacity
          onPress={onBack}
          style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: CARD, borderWidth: 1, borderColor: BORDER, alignItems: "center", justifyContent: "center" }}
        >
          <Text style={{ color: TEXT, fontSize: 20, marginLeft: -2 }}>‹</Text>
        </TouchableOpacity>
        <Text style={{ flex: 1, color: TEXT, fontSize: 16, fontWeight: "900", letterSpacing: -0.4 }} numberOfLines={1}>
          Discussion
        </Text>
        <View style={{ backgroundColor: cc + "22", borderRadius: 12, paddingHorizontal: 10, paddingVertical: 5 }}>
          <Text style={{ color: cc, fontSize: 11, fontWeight: "900" }}>{cat.icon} {cat.label}</Text>
        </View>
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={80}>
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">

          {/* Original post */}
          <View style={{ backgroundColor: CARD, borderRadius: 20, borderTopWidth: 1, borderRightWidth: 1, borderBottomWidth: 1, borderLeftWidth: 4, borderTopColor: BORDER, borderRightColor: BORDER, borderBottomColor: BORDER, borderLeftColor: cc, padding: 16, marginBottom: 22 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 12 }}>
              <Avatar userId={topic.user_id} name={name} size={42} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: TEXT, fontWeight: "800", fontSize: 14.5 }}>{name}</Text>
                <Text style={{ color: MUTED, fontSize: 11, marginTop: 2 }}>{fmtAge(topic.created_at)}</Text>
              </View>
            </View>
            <Text style={{ color: TEXT, fontSize: 15.5, lineHeight: 24, fontWeight: "500", letterSpacing: -0.1 }}>{topic.caption}</Text>
          </View>

          {/* Reply divider */}
          {replies.length > 0 && (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 16 }}>
              <Text style={{ color: MUTED, fontSize: 11, fontWeight: "900", textTransform: "uppercase", letterSpacing: 1 }}>
                {replies.length} {replies.length === 1 ? "Reply" : "Replies"}
              </Text>
              <View style={{ flex: 1, height: 1, backgroundColor: BORDER }} />
            </View>
          )}

          {/* Replies */}
          {replies.map(r => {
            const rName = emailToName(r.userEmail) || "Kirox User";
            const isMyReply = r.userId === myId;
            return (
              <View key={r.id} style={{ flexDirection: "row", gap: 10, marginBottom: 14, alignItems: "flex-start" }}>
                <Avatar userId={r.userId || r.userEmail} name={rName} size={36} />
                <View style={{ flex: 1, backgroundColor: CARD, borderRadius: 16, borderWidth: 1, borderColor: BORDER, padding: 12 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 5 }}>
                    <Text style={{ color: TEXT, fontWeight: "800", fontSize: 13, flex: 1 }}>
                      {isMyReply ? "You" : rName}
                    </Text>
                    <Text style={{ color: MUTED, fontSize: 11 }}>{fmtAge(r.ts)}</Text>
                  </View>
                  <Text style={{ color: TEXT, fontSize: 14, lineHeight: 21 }}>{r.text}</Text>
                </View>
              </View>
            );
          })}

          {replies.length === 0 && (
            <View style={{ alignItems: "center", paddingVertical: 36, gap: 10 }}>
              <Text style={{ fontSize: 36 }}>💬</Text>
              <Text style={{ color: MUTED, fontSize: 14, fontWeight: "700" }}>Be the first to reply</Text>
            </View>
          )}
        </ScrollView>

        {/* Reply bar */}
        <View style={{ flexDirection: "row", gap: 10, padding: 12, borderTopWidth: 1, borderTopColor: BORDER, backgroundColor: BG, alignItems: "flex-end" }}>
          <TextInput
            style={{ flex: 1, backgroundColor: CARD, borderRadius: 22, borderWidth: 1, borderColor: BORDER, color: TEXT, paddingHorizontal: 16, paddingVertical: 11, fontSize: 14, maxHeight: 100, lineHeight: 20 }}
            placeholder="Write a reply…"
            placeholderTextColor={MUTED}
            value={draft}
            onChangeText={setDraft}
            multiline
          />
          <TouchableOpacity
            style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: draft.trim() && !busy ? PRIMARY : BORDER, alignItems: "center", justifyContent: "center" }}
            onPress={submit}
            disabled={!draft.trim() || busy}
          >
            {busy ? <ActivityIndicator size="small" color="#fff" /> : <Text style={{ color: "#fff", fontSize: 20, marginTop: -1 }}>↑</Text>}
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

// ── Create post modal ─────────────────────────────────────────────────────────

function CreatePostModal({ visible, defaultCategory = "training", onClose, onPosted, theme }) {
  const { bg: BG, card: CARD, border: BORDER, text: TEXT, muted: MUTED, accent: PRIMARY } = theme;
  const [category, setCategory] = useState(defaultCategory);
  const [caption, setCaption] = useState("");
  const [visibility, setVisibility] = useState("public");
  const [photo, setPhoto] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (visible) { setCategory(defaultCategory); setCaption(""); setPhoto(null); setBusy(false); }
  }, [visible, defaultCategory]);

  const pickPhoto = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== "granted") return;
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 0.85 });
    if (!res.canceled) setPhoto(res.assets[0]);
  };

  const submit = async () => {
    if (!caption.trim() || busy) return;
    setBusy(true);
    try {
      if (photo) {
        await createPost({ uri: photo.uri, mediaType: "photo", category, caption: caption.trim(), visibility });
      } else {
        await createTextPost({ category, caption: caption.trim(), visibility });
      }
      onPosted();
    } catch (e) {
      Alert.alert("Couldn't post", e?.message || "Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const visMeta = VISIBILITY_META[visibility] || VISIBILITY_META.public;
  const visOpts = ["private", "friends", "public"];
  const cc = catColor(category, theme);
  const canPost = caption.trim().length > 0;

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: BG }}>
        {/* Handle */}
        <View style={{ alignItems: "center", paddingTop: 10, paddingBottom: 4 }}>
          <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: BORDER }} />
        </View>

        {/* Header */}
        <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 18, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: BORDER }}>
          <TouchableOpacity onPress={onClose} hitSlop={{ top: 8, right: 8, bottom: 8, left: 8 }}>
            <Text style={{ color: MUTED, fontWeight: "600", fontSize: 15 }}>Cancel</Text>
          </TouchableOpacity>
          <Text style={{ flex: 1, color: TEXT, fontSize: 17, fontWeight: "900", textAlign: "center", letterSpacing: -0.4 }}>Create Post</Text>
          <TouchableOpacity
            style={{ backgroundColor: canPost ? PRIMARY : BORDER, borderRadius: 20, paddingHorizontal: 18, paddingVertical: 8 }}
            onPress={submit}
            disabled={!canPost || busy}
          >
            <Text style={{ color: canPost ? "#fff" : MUTED, fontWeight: "900", fontSize: 14 }}>
              {busy ? "Posting…" : "Post"}
            </Text>
          </TouchableOpacity>
        </View>

        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <ScrollView contentContainerStyle={{ padding: 18, gap: 16 }} keyboardShouldPersistTaps="handled">

            {/* Category chips */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {FEED_CATS.map(cat => {
                const sel = category === cat.id;
                const c = catColor(cat.id, theme);
                return (
                  <TouchableOpacity
                    key={cat.id}
                    style={{ paddingHorizontal: 14, paddingVertical: 9, borderRadius: 20, borderWidth: 1.5, borderColor: sel ? c : BORDER, backgroundColor: sel ? c + "22" : CARD }}
                    onPress={() => setCategory(cat.id)}
                  >
                    <Text style={{ color: sel ? c : MUTED, fontWeight: "800", fontSize: 13 }}>{cat.icon} {cat.label}</Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            {/* Text area */}
            <View style={{ backgroundColor: CARD, borderRadius: 18, borderWidth: 1.5, borderColor: cc + "60", overflow: "hidden" }}>
              <TextInput
                style={{ color: TEXT, fontSize: 16, padding: 16, minHeight: 150, textAlignVertical: "top", lineHeight: 25 }}
                placeholder={
                  category === "discussion" ? "Start a discussion — ask a question or kick off a debate…" :
                  category === "advice"     ? "Share a tip or technique you've learned…" :
                  category === "plan"       ? "Share a training plan or programming idea…" :
                  category === "progress"   ? "Show your progress — numbers, photos, milestones…" :
                  category === "nutrition"  ? "What did you eat? Share your nutrition insights…" :
                  "Share your training session or experience…"
                }
                placeholderTextColor={MUTED + "99"}
                value={caption}
                onChangeText={setCaption}
                multiline
                autoFocus
              />
              {caption.length > 200 && (
                <Text style={{ color: caption.length > 500 ? theme.red : MUTED, fontSize: 11, paddingHorizontal: 16, paddingBottom: 10, textAlign: "right" }}>
                  {caption.length} / 500
                </Text>
              )}
            </View>

            {/* Photo picker / preview */}
            {photo ? (
              <View>
                <Image source={{ uri: photo.uri }} style={{ width: "100%", aspectRatio: 1.6, borderRadius: 16 }} resizeMode="cover" />
                <TouchableOpacity
                  style={{ position: "absolute", top: 10, right: 10, backgroundColor: "rgba(0,0,0,0.72)", borderRadius: 16, width: 32, height: 32, alignItems: "center", justifyContent: "center" }}
                  onPress={() => setPhoto(null)}
                >
                  <Text style={{ color: "#fff", fontSize: 14, fontWeight: "900" }}>✕</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity
                style={{ borderRadius: 16, borderWidth: 1.5, borderColor: BORDER, borderStyle: "dashed", paddingVertical: 28, alignItems: "center", gap: 8 }}
                onPress={pickPhoto}
              >
                <Text style={{ fontSize: 30 }}>🖼️</Text>
                <Text style={{ color: MUTED, fontWeight: "700", fontSize: 13 }}>Add a photo (optional)</Text>
              </TouchableOpacity>
            )}

            {/* Visibility */}
            <TouchableOpacity
              style={{ flexDirection: "row", alignItems: "center", gap: 14, backgroundColor: CARD, borderRadius: 16, borderWidth: 1, borderColor: BORDER, paddingHorizontal: 16, paddingVertical: 14 }}
              onPress={() => setVisibility(visOpts[(visOpts.indexOf(visibility) + 1) % visOpts.length])}
            >
              <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: visMeta.color + "22", alignItems: "center", justifyContent: "center" }}>
                <Text style={{ fontSize: 18 }}>{visMeta.icon}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: visMeta.color, fontWeight: "800", fontSize: 15 }}>{visMeta.label}</Text>
                <Text style={{ color: MUTED, fontSize: 12, marginTop: 1 }}>Tap to change who can see this</Text>
              </View>
              <Text style={{ color: MUTED, fontSize: 20 }}>›</Text>
            </TouchableOpacity>
          </ScrollView>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

// ── Profile post grid ─────────────────────────────────────────────────────────

function ProfileGrid({ posts, myId, theme, onDelete }) {
  const photos = posts.filter(p => p.media_type === "photo" && !!p.media_url);
  const others = posts.filter(p => p.media_type !== "photo" || !p.media_url);
  const { border: BORDER, muted: MUTED, card: CARD, text: TEXT } = theme;

  if (posts.length === 0) return null;

  return (
    <View>
      {/* Photo grid */}
      {photos.length > 0 && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: GRID_GAP }}>
          {photos.map((p, i) => (
            <View key={p.id} style={{ width: GRID_CELL, height: GRID_CELL }}>
              <Image source={{ uri: p.media_url }} style={{ width: "100%", height: "100%" }} resizeMode="cover" />
            </View>
          ))}
        </View>
      )}
      {/* Text / other posts */}
      {others.length > 0 && (
        <View style={{ paddingHorizontal: 14, paddingTop: photos.length > 0 ? 12 : 0, gap: 10 }}>
          {photos.length > 0 && (
            <Text style={{ color: MUTED, fontSize: 11, fontWeight: "900", textTransform: "uppercase", letterSpacing: 1, marginBottom: 2 }}>
              Posts
            </Text>
          )}
          {others.map(post => (
            <PostCard key={post.id} post={post} myId={myId} theme={theme} onDelete={onDelete} onComment={() => {}} />
          ))}
        </View>
      )}
    </View>
  );
}

// ── Main screen ───────────────────────────────────────────────────────────────

export default function CommunityScreen({ onClose, onSettings, onEditProfile }) {
  const { theme } = useTheme();
  const { bg: BG, card: CARD, cardInner: CARD2, border: BORDER, text: TEXT, muted: MUTED, subtle: SUBTLE, accent: PRIMARY, green: GREEN } = theme;

  const [activeTab, setActiveTab] = useState("Feed");
  const [feedFilter, setFeedFilter] = useState("all");
  const [forumSort, setForumSort] = useState("new"); // "new" | "hot"
  const [feed, setFeed] = useState([]);
  const [myPosts, setMyPosts] = useState([]);
  const [myFilterCat, setMyFilterCat] = useState("all");
  const [profile, setProfile] = useState(null);
  const [myId, setMyId] = useState(null);
  const [myEmail, setMyEmail] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [replyCountMap, setReplyCountMap] = useState({});
  const [createOpen, setCreateOpen] = useState(false);
  const [defaultCat, setDefaultCat] = useState("training");
  const [activeTopic, setActiveTopic] = useState(null);

  const loadData = useCallback(async (isRefresh = false) => {
    if (!isRefresh) setLoading(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      setMyId(user?.id || null);
      setMyEmail(user?.email || "");
      const [feedData, mine, prof] = await Promise.all([loadFeedPosts(60), loadMyPosts(), loadProfile()]);
      setFeed(feedData);
      setMyPosts(mine);
      setProfile(prof);
      const counts = {};
      await Promise.all(feedData.filter(p => p.category === "discussion").map(async t => {
        counts[t.id] = await getReplyCount(t.id);
      }));
      setReplyCountMap(counts);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  const handleDelete = (post) => {
    Alert.alert("Delete post?", "This cannot be undone.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: async () => {
        try { await deletePost(post); await loadData(); }
        catch (e) { Alert.alert("Could not delete", e?.message); }
      }},
    ]);
  };

  const openCreate = (cat) => { setDefaultCat(cat || "training"); setCreateOpen(true); };

  const filteredFeed = feedFilter === "all" ? feed : feed.filter(p => p.category === feedFilter);

  const forumTopics = [...feed.filter(p => p.category === "discussion")].sort((a, b) => {
    if (forumSort === "hot") return (replyCountMap[b.id] || 0) - (replyCountMap[a.id] || 0);
    return new Date(b.created_at) - new Date(a.created_at);
  });

  const myDisplayName = profile?.name || emailToName(myEmail) || "Kirox User";
  const myAvatarColor = avatarColor(myId || "");

  // Categories user has actually posted in
  const myActiveCats = FEED_CATS.filter(c => myPosts.some(p => p.category === c.id));
  const myFilteredPosts = myFilterCat === "all" ? myPosts : myPosts.filter(p => p.category === myFilterCat);

  if (activeTopic) {
    return <TopicDetail topic={activeTopic} myId={myId} theme={theme} onBack={() => setActiveTopic(null)} />;
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: BG }} edges={["top"]}>

      {/* ── HEADER ── */}
      <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 18, paddingTop: 8, paddingBottom: 12, gap: 10 }}>
        {!!onClose && (
          <TouchableOpacity
            onPress={onClose}
            style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: CARD, borderWidth: 1, borderColor: BORDER, alignItems: "center", justifyContent: "center" }}
          >
            <Text style={{ color: TEXT, fontSize: 18 }}>✕</Text>
          </TouchableOpacity>
        )}
        <View style={{ flex: 1 }}>
          <Text style={{ color: TEXT, fontSize: 23, fontWeight: "900", letterSpacing: -0.8 }}>Community</Text>
          <Text style={{ color: MUTED, fontSize: 12, fontWeight: "600" }}>Kirox Fitness Hub</Text>
        </View>
        {!!onSettings && (
          <TouchableOpacity
            onPress={onSettings}
            style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: CARD, borderWidth: 1, borderColor: BORDER, alignItems: "center", justifyContent: "center" }}
          >
            <Text style={{ fontSize: 17 }}>⚙️</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity
          style={{ backgroundColor: PRIMARY, borderRadius: 24, paddingHorizontal: 18, paddingVertical: 10 }}
          onPress={() => openCreate("training")}
        >
          <Text style={{ color: "#fff", fontWeight: "900", fontSize: 14 }}>+ Post</Text>
        </TouchableOpacity>
      </View>

      {/* ── TAB BAR ── */}
      <View style={{ flexDirection: "row", borderBottomWidth: 1, borderBottomColor: BORDER }}>
        {TABS.map(tab => {
          const active = activeTab === tab;
          return (
            <TouchableOpacity
              key={tab}
              style={{ flex: 1, paddingVertical: 13, alignItems: "center", borderBottomWidth: 2.5, borderBottomColor: active ? PRIMARY : "transparent" }}
              onPress={() => setActiveTab(tab)}
            >
              <Text style={{ color: active ? PRIMARY : MUTED, fontWeight: active ? "900" : "600", fontSize: 14 }}>
                {tab}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {loading ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 14 }}>
          <ActivityIndicator size="large" color={PRIMARY} />
          <Text style={{ color: MUTED, fontWeight: "700", fontSize: 14 }}>Loading…</Text>
        </View>
      ) : (
        <>
          {/* ══════════════════════════════════════════════════════════════════ */}
          {/* FEED                                                              */}
          {/* ══════════════════════════════════════════════════════════════════ */}
          {activeTab === "Feed" && (
            <ScrollView
              refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); loadData(true); }} tintColor={PRIMARY} />}
              contentContainerStyle={{ paddingTop: 14, paddingBottom: 50 }}
            >
              {/* What's on your mind */}
              <QuickCompose
                userId={myId}
                name={myDisplayName}
                theme={theme}
                onPost={() => openCreate("general")}
                onPhoto={() => openCreate("progress")}
                onWorkout={() => openCreate("training")}
                onDiscuss={() => openCreate("discussion")}
              />

              {/* Category filter pills */}
              <ScrollView
                horizontal showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ paddingHorizontal: 14, paddingVertical: 10, gap: 8 }}
              >
                {CATEGORIES.map(cat => {
                  const sel = feedFilter === cat.id;
                  const c = catColor(cat.id, theme);
                  return (
                    <TouchableOpacity
                      key={cat.id}
                      style={{ paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20, borderWidth: 1.5, borderColor: sel ? c : BORDER, backgroundColor: sel ? c + "20" : CARD }}
                      onPress={() => setFeedFilter(cat.id)}
                    >
                      <Text style={{ color: sel ? c : MUTED, fontWeight: "700", fontSize: 12.5 }}>
                        {cat.icon} {cat.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>

              {/* Post list */}
              <View style={{ paddingHorizontal: 14 }}>
                {filteredFeed.length === 0 ? (
                  <View style={{ alignItems: "center", paddingTop: 60, gap: 14 }}>
                    <View style={{ width: 90, height: 90, borderRadius: 45, backgroundColor: CARD, borderWidth: 1, borderColor: BORDER, alignItems: "center", justifyContent: "center" }}>
                      <Text style={{ fontSize: 42 }}>📣</Text>
                    </View>
                    <Text style={{ color: TEXT, fontSize: 19, fontWeight: "900", textAlign: "center", letterSpacing: -0.5 }}>Nothing here yet</Text>
                    <Text style={{ color: MUTED, fontSize: 14, textAlign: "center", lineHeight: 21, maxWidth: 260 }}>
                      Be the first to share something with the community.
                    </Text>
                    <TouchableOpacity
                      style={{ backgroundColor: PRIMARY, borderRadius: 22, paddingHorizontal: 24, paddingVertical: 12, marginTop: 4 }}
                      onPress={() => openCreate("training")}
                    >
                      <Text style={{ color: "#fff", fontWeight: "900", fontSize: 14 }}>Create First Post</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  filteredFeed.map(post => (
                    <PostCard
                      key={post.id}
                      post={post}
                      myId={myId}
                      theme={theme}
                      onDelete={handleDelete}
                      onComment={() => {
                        if (post.category === "discussion") setActiveTopic(post);
                      }}
                    />
                  ))
                )}
              </View>
            </ScrollView>
          )}

          {/* ══════════════════════════════════════════════════════════════════ */}
          {/* FORUM                                                             */}
          {/* ══════════════════════════════════════════════════════════════════ */}
          {activeTab === "Forum" && (
            <ScrollView
              refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); loadData(true); }} tintColor={PRIMARY} />}
              contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 50 }}
            >
              {/* Start discussion CTA */}
              <TouchableOpacity
                style={{ backgroundColor: PRIMARY + "14", borderRadius: 20, borderWidth: 1.5, borderColor: PRIMARY + "44", padding: 16, flexDirection: "row", alignItems: "center", gap: 14 }}
                onPress={() => openCreate("discussion")}
              >
                <View style={{ width: 50, height: 50, borderRadius: 25, backgroundColor: PRIMARY + "22", alignItems: "center", justifyContent: "center" }}>
                  <Text style={{ fontSize: 26 }}>💬</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: PRIMARY, fontWeight: "900", fontSize: 16, letterSpacing: -0.3 }}>Start a Discussion</Text>
                  <Text style={{ color: MUTED, fontSize: 12.5, marginTop: 3, lineHeight: 18 }}>Ask a question or kick off a community debate</Text>
                </View>
                <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: PRIMARY + "22", alignItems: "center", justifyContent: "center" }}>
                  <Text style={{ color: PRIMARY, fontSize: 18 }}>›</Text>
                </View>
              </TouchableOpacity>

              {/* Quick post tiles */}
              <View style={{ flexDirection: "row", gap: 10 }}>
                {[
                  { id: "advice", label: "Share Advice", icon: "💡", desc: "Tips & techniques" },
                  { id: "plan",   label: "Share a Plan", icon: "📋", desc: "Programs & templates" },
                ].map(({ id, label, icon, desc }) => {
                  const c = catColor(id, theme);
                  return (
                    <TouchableOpacity
                      key={id}
                      style={{ flex: 1, backgroundColor: CARD, borderRadius: 18, borderTopWidth: 3, borderRightWidth: 1, borderBottomWidth: 1, borderLeftWidth: 1, borderTopColor: c, borderRightColor: BORDER, borderBottomColor: BORDER, borderLeftColor: BORDER, padding: 16, gap: 6 }}
                      onPress={() => openCreate(id)}
                    >
                      <Text style={{ fontSize: 26 }}>{icon}</Text>
                      <Text style={{ color: TEXT, fontWeight: "800", fontSize: 13, marginTop: 2 }}>{label}</Text>
                      <Text style={{ color: c, fontSize: 11, fontWeight: "700" }}>{desc}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* Hot / New sort toggle + divider */}
              {forumTopics.length > 0 && (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                  <Text style={{ color: MUTED, fontSize: 11, fontWeight: "900", textTransform: "uppercase", letterSpacing: 1 }}>
                    Discussions
                  </Text>
                  <View style={{ flex: 1, height: 1, backgroundColor: BORDER }} />
                  <View style={{ flexDirection: "row", backgroundColor: CARD2, borderRadius: 12, overflow: "hidden", borderWidth: 1, borderColor: BORDER }}>
                    {[{ id: "new", label: "New" }, { id: "hot", label: "🔥 Hot" }].map(s => (
                      <TouchableOpacity
                        key={s.id}
                        onPress={() => setForumSort(s.id)}
                        style={{ paddingHorizontal: 12, paddingVertical: 6, backgroundColor: forumSort === s.id ? PRIMARY + "22" : "transparent" }}
                      >
                        <Text style={{ color: forumSort === s.id ? PRIMARY : MUTED, fontWeight: "800", fontSize: 12 }}>{s.label}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              )}

              {/* Thread list */}
              {forumTopics.length === 0 ? (
                <View style={{ alignItems: "center", paddingVertical: 44, gap: 12 }}>
                  <Text style={{ fontSize: 44 }}>🗣️</Text>
                  <Text style={{ color: MUTED, fontSize: 14, fontWeight: "700", textAlign: "center" }}>No discussions yet — start one above</Text>
                </View>
              ) : (
                forumTopics.map(topic => {
                  const replyCount = replyCountMap[topic.id] || 0;
                  const name = displayName(topic, myId);
                  const cc = catColor(topic.category, theme);
                  return (
                    <TouchableOpacity
                      key={topic.id}
                      style={{ backgroundColor: CARD, borderRadius: 18, borderTopWidth: 1, borderRightWidth: 1, borderBottomWidth: 1, borderLeftWidth: 4, borderTopColor: BORDER, borderRightColor: BORDER, borderBottomColor: BORDER, borderLeftColor: cc, overflow: "hidden" }}
                      activeOpacity={0.75}
                      onPress={() => setActiveTopic(topic)}
                    >
                      <View style={{ padding: 16, gap: 10 }}>
                        <Text style={{ color: TEXT, fontSize: 15, fontWeight: "700", lineHeight: 22, letterSpacing: -0.2 }} numberOfLines={3}>
                          {topic.caption}
                        </Text>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                          <Avatar userId={topic.user_id} name={name} size={24} />
                          <Text style={{ color: MUTED, fontSize: 12, flex: 1 }}>{name} · {fmtAge(topic.created_at)}</Text>
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: CARD2, borderRadius: 10, paddingHorizontal: 9, paddingVertical: 4 }}>
                            <Text style={{ fontSize: 12 }}>💬</Text>
                            <Text style={{ color: MUTED, fontSize: 12, fontWeight: "700" }}>{replyCount}</Text>
                          </View>
                        </View>
                      </View>
                      {/* Footer bar */}
                      <View style={{ flexDirection: "row", borderTopWidth: 1, borderTopColor: BORDER, paddingHorizontal: 16, paddingVertical: 10 }}>
                        <Text style={{ color: cc, fontWeight: "800", fontSize: 12, flex: 1 }}>
                          {catMeta(topic.category).icon} {catMeta(topic.category).label}
                        </Text>
                        <Text style={{ color: PRIMARY, fontWeight: "800", fontSize: 12 }}>Read discussion →</Text>
                      </View>
                    </TouchableOpacity>
                  );
                })
              )}
            </ScrollView>
          )}

          {/* ══════════════════════════════════════════════════════════════════ */}
          {/* PROFILE                                                           */}
          {/* ══════════════════════════════════════════════════════════════════ */}
          {activeTab === "Profile" && (
            <ScrollView
              refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); loadData(true); }} tintColor={PRIMARY} />}
              contentContainerStyle={{ paddingBottom: 60 }}
            >
              {/* Cover banner */}
              <View style={{ height: 180, backgroundColor: CARD, overflow: "hidden" }}>
                {profile?.coverUrl ? (
                  <Image source={{ uri: profile.coverUrl }} style={{ width: "100%", height: "100%" }} resizeMode="cover" />
                ) : (
                  <>
                    <View style={{ position: "absolute", top: -60, right: -50, width: 220, height: 220, borderRadius: 110, backgroundColor: myAvatarColor + "20" }} />
                    <View style={{ position: "absolute", bottom: -50, left: -30, width: 180, height: 180, borderRadius: 90, backgroundColor: GREEN + "14" }} />
                    <View style={{ position: "absolute", top: 30, left: "40%", width: 100, height: 100, borderRadius: 50, backgroundColor: PRIMARY + "10" }} />
                    <View style={{ position: "absolute", bottom: 10, right: "30%", width: 60, height: 60, borderRadius: 30, backgroundColor: myAvatarColor + "15" }} />
                  </>
                )}
              </View>

              {/* Avatar row — overlaps cover */}
              <View style={{ paddingHorizontal: 18, flexDirection: "row", alignItems: "flex-end", marginTop: -44, marginBottom: 12 }}>
                {/* Avatar with BG ring so it "cuts out" from cover */}
                <View style={{ width: 88, height: 88, borderRadius: 44, borderWidth: 4, borderColor: BG, backgroundColor: BG }}>
                  <View style={{ width: "100%", height: "100%", borderRadius: 44, borderWidth: 2.5, borderColor: myAvatarColor + "90", padding: 3 }}>
                    <View style={{ flex: 1, borderRadius: 40, backgroundColor: myAvatarColor + "22", alignItems: "center", justifyContent: "center" }}>
                      <Text style={{ color: myAvatarColor, fontSize: 32, fontWeight: "900" }}>{initials(myDisplayName)}</Text>
                    </View>
                  </View>
                </View>
                <View style={{ flex: 1 }} />
                {/* Edit Profile / Settings */}
                {!!(onEditProfile || onSettings) && (
                  <TouchableOpacity
                    onPress={onEditProfile ?? onSettings}
                    style={{ paddingHorizontal: 18, paddingVertical: 9, borderRadius: 20, borderWidth: 1.5, borderColor: BORDER, backgroundColor: CARD }}
                  >
                    <Text style={{ color: TEXT, fontWeight: "700", fontSize: 13 }}>Edit Profile</Text>
                  </TouchableOpacity>
                )}
              </View>

              {/* Name + handle + bio */}
              <View style={{ paddingHorizontal: 18, gap: 4 }}>
                <Text style={{ color: TEXT, fontSize: 22, fontWeight: "900", letterSpacing: -0.6 }}>{myDisplayName}</Text>
                {!!myEmail && (
                  <Text style={{ color: MUTED, fontSize: 13 }}>@{myEmail.split("@")[0]}</Text>
                )}
                {!!profile?.bio && (
                  <Text style={{ color: TEXT, opacity: 0.85, fontSize: 14, lineHeight: 21, marginTop: 6 }}>{profile.bio}</Text>
                )}
              </View>

              {/* Stats row */}
              <View style={{ flexDirection: "row", marginTop: 18, borderTopWidth: 1, borderBottomWidth: 1, borderColor: BORDER }}>
                {[
                  { label: "Posts",       value: myPosts.length },
                  { label: "Workouts",    value: myPosts.filter(p => p.category === "training").length },
                  { label: "Discussions", value: myPosts.filter(p => p.category === "discussion").length },
                ].map(({ label, value }, i) => (
                  <View key={label} style={{ flex: 1, paddingVertical: 16, alignItems: "center", borderRightWidth: i < 2 ? 1 : 0, borderRightColor: BORDER }}>
                    <Text style={{ color: TEXT, fontSize: 24, fontWeight: "900", letterSpacing: -0.5 }}>{value}</Text>
                    <Text style={{ color: MUTED, fontSize: 11, fontWeight: "700", marginTop: 3 }}>{label}</Text>
                  </View>
                ))}
              </View>

              {/* Category highlights — only categories with posts */}
              {myActiveCats.length > 0 && (
                <ScrollView
                  horizontal showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ paddingHorizontal: 16, paddingVertical: 14, gap: 10 }}
                >
                  <TouchableOpacity
                    style={{ alignItems: "center", gap: 5 }}
                    onPress={() => setMyFilterCat("all")}
                  >
                    <View style={{ width: 56, height: 56, borderRadius: 28, borderWidth: 2.5, borderColor: myFilterCat === "all" ? PRIMARY : BORDER, backgroundColor: CARD, alignItems: "center", justifyContent: "center" }}>
                      <Text style={{ fontSize: 24 }}>⚡</Text>
                    </View>
                    <Text style={{ color: myFilterCat === "all" ? PRIMARY : MUTED, fontSize: 10, fontWeight: "800" }}>All</Text>
                  </TouchableOpacity>
                  {myActiveCats.map(cat => {
                    const c = catColor(cat.id, theme);
                    const count = myPosts.filter(p => p.category === cat.id).length;
                    const sel = myFilterCat === cat.id;
                    return (
                      <TouchableOpacity
                        key={cat.id}
                        style={{ alignItems: "center", gap: 5 }}
                        onPress={() => setMyFilterCat(sel ? "all" : cat.id)}
                      >
                        <View style={{ width: 56, height: 56, borderRadius: 28, borderWidth: 2.5, borderColor: sel ? c : BORDER, backgroundColor: sel ? c + "18" : CARD, alignItems: "center", justifyContent: "center" }}>
                          <Text style={{ fontSize: 24 }}>{cat.icon}</Text>
                        </View>
                        <Text style={{ color: sel ? c : MUTED, fontSize: 10, fontWeight: "800" }}>{cat.label}</Text>
                        <View style={{ position: "absolute", top: 0, right: -2, backgroundColor: c, borderRadius: 8, minWidth: 16, height: 16, alignItems: "center", justifyContent: "center", paddingHorizontal: 3 }}>
                          <Text style={{ color: "#fff", fontSize: 9, fontWeight: "900" }}>{count}</Text>
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              )}

              {/* Posts — grid for photos, list for text */}
              {myFilteredPosts.length === 0 ? (
                <View style={{ alignItems: "center", paddingVertical: 50, gap: 14 }}>
                  <Text style={{ fontSize: 48 }}>📝</Text>
                  <Text style={{ color: TEXT, fontSize: 17, fontWeight: "900", textAlign: "center", letterSpacing: -0.4 }}>
                    {myFilterCat === "all" ? "No posts yet" : `No ${catMeta(myFilterCat).label} posts`}
                  </Text>
                  <Text style={{ color: MUTED, fontSize: 14, textAlign: "center", lineHeight: 21, maxWidth: 260 }}>
                    Share a workout, tip, or progress update with the community.
                  </Text>
                  <TouchableOpacity
                    style={{ backgroundColor: PRIMARY, borderRadius: 22, paddingHorizontal: 24, paddingVertical: 12 }}
                    onPress={() => openCreate(myFilterCat === "all" ? "training" : myFilterCat)}
                  >
                    <Text style={{ color: "#fff", fontWeight: "900", fontSize: 14 }}>Create Post</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <ProfileGrid posts={myFilteredPosts} myId={myId} theme={theme} onDelete={handleDelete} />
              )}
            </ScrollView>
          )}
        </>
      )}

      <CreatePostModal
        visible={createOpen}
        defaultCategory={defaultCat}
        onClose={() => setCreateOpen(false)}
        onPosted={async () => { setCreateOpen(false); await loadData(); }}
        theme={theme}
      />
    </SafeAreaView>
  );
}
