import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  CATEGORIES,
  VISIBILITY_META,
  createPost,
  createStory,
  deletePost,
  getPostLocation,
  loadMyPosts,
  loadProfile,
  pickImage,
  pickMultipleMedia,
  saveProfile,
  updatePostVisibility,
  uploadAvatar,
  uploadCover,
} from '../lib/profileStore';
import { getCurrentUserId } from '../lib/threadsStore';

const { width: W } = Dimensions.get('window');
const COVER_H  = 260;
const AVATAR_D = 100;
const GRID_GAP = 2;
const THUMB    = Math.floor((W - GRID_GAP * 2) / 3);

const BG     = '#050509';
const CARD   = '#0d1117';
const BORDER = 'rgba(255,255,255,0.07)';
const TEXT   = '#e2e8f0';
const MUTED  = '#64748b';
const ACCENT = '#60A5FA';

const GRAD_PAIRS: [string, string][] = [
  ['#6366f1', '#a78bfa'],
  ['#0ea5e9', '#818cf8'],
  ['#f59e0b', '#ef4444'],
  ['#10b981', '#0ea5e9'],
  ['#ec4899', '#8b5cf6'],
];

function avatarGrad(str: string): [string, string] {
  let n = 0;
  for (let i = 0; i < str.length; i++) n += str.charCodeAt(i);
  return GRAD_PAIRS[n % GRAD_PAIRS.length];
}
function initials(str: string) {
  const p = String(str || '?').trim().split(/[\s@._-]+/).filter(Boolean);
  return p.length >= 2 ? (p[0][0] + p[1][0]).toUpperCase() : String(str || '?').slice(0, 2).toUpperCase();
}
function timeAgo(iso: string) {
  if (!iso) return '';
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}
function fmtDate(iso: string) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) +
    ' · ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

const VIS_GLOW: Record<string, string> = {
  private: '#64748b',
  friends: '#60A5FA',
  public:  '#34d399',
};

export default function ProfileScreen() {
  const router = useRouter();

  const [profile, setProfile]   = useState<any>({ name: '', bio: '', avatarUrl: null, coverUrl: null });
  const [posts, setPosts]       = useState<any[]>([]);
  const [myId, setMyId]         = useState<string | null>(null);
  const [loading, setLoading]   = useState(true);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [coverBusy, setCoverBusy]   = useState(false);

  const [viewMode, setViewMode]   = useState<'grid' | 'feed'>('grid');
  const [activeTab, setActiveTab] = useState('all');
  const [viewerIndex, setViewerIndex] = useState(-1);

  const [editVisible, setEditVisible] = useState(false);
  const [draftName, setDraftName]     = useState('');
  const [draftBio, setDraftBio]       = useState('');

  const [addVisible, setAddVisible]       = useState(false);
  const [addMode, setAddMode]             = useState<'post'|'story'>('post');
  const [pickedAsset, setPickedAsset]     = useState<any>(null);
  const [storyAssets, setStoryAssets]     = useState<any[]>([]);
  const [newCaption, setNewCaption]       = useState('');
  const [newCategory, setNewCategory]     = useState('training');
  const [newVis, setNewVis]               = useState<'private'|'friends'|'public'>('private');
  const [newLocation, setNewLocation]     = useState<any>(null);
  const [uploading, setUploading]         = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [p, myPosts, uid] = await Promise.all([loadProfile(), loadMyPosts(), getCurrentUserId()]);
      setProfile(p); setPosts(myPosts); setMyId(uid);
    } catch {}
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleChangeAvatar = async () => {
    try {
      const asset = await pickImage(false, [1, 1]);
      if (!asset || !myId) return;
      setAvatarBusy(true);
      const url = await uploadAvatar(asset.uri, myId);
      const updated = { ...profile, avatarUrl: url };
      await saveProfile(updated); setProfile(updated);
    } catch (e: any) { Alert.alert('Upload failed', e?.message); }
    finally { setAvatarBusy(false); }
  };

  const handleChangeCover = async () => {
    try {
      const asset = await pickImage(false, [16, 9]);
      if (!asset || !myId) return;
      setCoverBusy(true);
      const url = await uploadCover(asset.uri, myId);
      const updated = { ...profile, coverUrl: url };
      await saveProfile(updated); setProfile(updated);
    } catch (e: any) { Alert.alert('Upload failed', e?.message); }
    finally { setCoverBusy(false); }
  };

  const handleSaveProfile = async () => {
    const updated = { ...profile, name: draftName.trim(), bio: draftBio.trim() };
    await saveProfile(updated); setProfile(updated); setEditVisible(false);
  };

  const openAddSheet = (category = 'training') => {
    setPickedAsset(null); setStoryAssets([]); setNewCaption('');
    setNewCategory(category); setNewVis('private'); setNewLocation(null);
    setAddMode('post'); setUploadProgress(0);
    setAddVisible(true);
    getPostLocation().then(loc => setNewLocation(loc));
  };

  const handlePickSingle = async () => {
    try {
      const asset = await pickImage(true);
      if (!asset) return;
      setPickedAsset(asset);
    } catch (e: any) { Alert.alert('Permission needed', e?.message); }
  };

  const handlePickStory = async () => {
    try {
      const assets = await pickMultipleMedia(10);
      if (!assets || assets.length === 0) return;
      setStoryAssets(assets);
    } catch (e: any) { Alert.alert('Permission needed', e?.message); }
  };

  const handleCreate = async () => {
    if (uploading) return;
    if (addMode === 'post' && !pickedAsset) return;
    if (addMode === 'story' && storyAssets.length === 0) return;
    setUploading(true);
    setUploadProgress(0);
    try {
      if (addMode === 'post') {
        await createPost({
          uri: pickedAsset.uri,
          mediaType: pickedAsset.type === 'video' ? 'video' : 'photo',
          category: newCategory,
          caption: newCaption.trim(),
          visibility: newVis,
          location: newLocation,
        });
      } else {
        const storyGroupId = `story_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        for (let i = 0; i < storyAssets.length; i++) {
          setUploadProgress(Math.round(((i) / storyAssets.length) * 100));
          await createPost({
            uri: storyAssets[i].uri,
            mediaType: storyAssets[i].type === 'video' ? 'video' : 'photo',
            category: newCategory,
            caption: i === 0 ? newCaption.trim() : '',
            visibility: newVis,
            location: newLocation,
            storyGroupId,
            storyOrder: i,
          });
        }
        setUploadProgress(100);
      }
      setAddVisible(false); setPickedAsset(null); setStoryAssets([]); await load();
    } catch (e: any) {
      Alert.alert('Upload failed', e?.message || 'Check kirox-media bucket exists in Supabase Storage.');
    }
    finally { setUploading(false); setUploadProgress(0); }
  };

  const handleToggleVis = async (post: any) => {
    const next = VISIBILITY_META[post.visibility as keyof typeof VISIBILITY_META]?.next || 'private';
    try {
      await updatePostVisibility(post.id, next);
      setPosts(prev => prev.map(p => p.id === post.id ? { ...p, visibility: next } : p));
    } catch {}
  };

  const handleDelete = (post: any) => {
    Alert.alert('Delete post?', 'This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: async () => {
        try {
          await deletePost(post);
          setPosts(prev => prev.filter(p => p.id !== post.id));
          setViewerIndex(-1);
        } catch (e: any) { Alert.alert('Error', e?.message); }
      }},
    ]);
  };

  const displayName = profile.name || 'My Profile';
  const grad = avatarGrad(displayName);
  const filtered = activeTab === 'all' ? posts : posts.filter((p: any) => p.category === activeTab);

  // Deduplicate story groups for the grid
  const gridItems: any[] = (() => {
    const seen = new Set<string>();
    const items: any[] = [];
    for (const post of filtered) {
      if (post.story_group_id) {
        if (!seen.has(post.story_group_id)) {
          seen.add(post.story_group_id);
          const group = filtered
            .filter((p: any) => p.story_group_id === post.story_group_id)
            .sort((a: any, b: any) => (a.story_order ?? 0) - (b.story_order ?? 0));
          items.push({ _story: true, id: post.story_group_id, posts: group });
        }
      } else {
        items.push(post);
      }
    }
    return items;
  })();

  const viewerPost = viewerIndex >= 0 && viewerIndex < filtered.length ? filtered[viewerIndex] : null;

  return (
    <View style={s.screen}>
      <StatusBar barStyle="light-content" />

      <ScrollView showsVerticalScrollIndicator={false} bounces stickyHeaderIndices={[2]}>

        {/* ── Cover ── */}
        <TouchableOpacity activeOpacity={0.9} onPress={handleChangeCover} style={s.coverWrap}>
          {profile.coverUrl
            ? <Image source={{ uri: profile.coverUrl }} style={StyleSheet.absoluteFill} contentFit="cover" />
            : <LinearGradient colors={['#1a0a2e', '#0d1f3c', '#091427', BG]} locations={[0, 0.35, 0.7, 1]} style={StyleSheet.absoluteFill} />
          }
          <LinearGradient colors={['rgba(5,5,9,0)', 'rgba(5,5,9,0.5)', BG]} locations={[0.4, 0.82, 1]} style={StyleSheet.absoluteFill} />
          <SafeAreaView edges={['top']} style={s.navRow}>
            <TouchableOpacity style={s.navBtn} onPress={() => router.back()}>
              <Text style={s.navBtnText}>‹</Text>
            </TouchableOpacity>
            {coverBusy
              ? <ActivityIndicator color="#fff" size="small" />
              : <Text style={s.coverHint}>tap to change cover</Text>
            }
            <View style={{ width: 40 }} />
          </SafeAreaView>
        </TouchableOpacity>

        {/* ── Identity (centred) ── */}
        <View style={s.identity}>
          {/* Avatar centred, overlapping cover bottom */}
          <TouchableOpacity style={s.avatarWrap} onPress={handleChangeAvatar} activeOpacity={0.88}>
            <LinearGradient colors={['#818cf8', '#60A5FA', '#34d399']} style={s.avatarRing} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>
              <View style={s.avatarInner}>
                {profile.avatarUrl
                  ? <Image source={{ uri: profile.avatarUrl }} style={s.avatarImg} contentFit="cover" />
                  : <LinearGradient colors={grad} style={s.avatarGrad} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>
                      <Text style={s.avatarInitials}>{initials(displayName)}</Text>
                    </LinearGradient>
                }
              </View>
            </LinearGradient>
            {avatarBusy && <View style={s.avatarLoader}><ActivityIndicator color="#fff" size="small" /></View>}
            <LinearGradient colors={['#818cf8', '#60A5FA']} style={s.avatarPip}>
              <Text style={s.avatarPipText}>✎</Text>
            </LinearGradient>
          </TouchableOpacity>

          <Text style={s.displayName}>{displayName}</Text>
          {!!profile.bio && <Text style={s.bioText}>{profile.bio}</Text>}

          {/* Action buttons */}
          <View style={s.actionRow}>
            <TouchableOpacity
              style={s.actionBtn}
              onPress={() => { setDraftName(profile.name); setDraftBio(profile.bio); setEditVisible(true); }}
              activeOpacity={0.85}
            >
              <Text style={s.actionBtnText}>Edit Profile</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[s.actionBtn, s.actionBtnFilled]}
              onPress={() => openAddSheet(activeTab === 'all' ? 'training' : activeTab)}
              activeOpacity={0.85}
            >
              <Text style={[s.actionBtnText, { color: '#fff' }]}>+ Add</Text>
            </TouchableOpacity>
          </View>

          {/* Stats */}
          <View style={s.statsRow}>
            {[
              { label: 'Posts',   value: posts.length,                                       color: TEXT },
              { label: 'Public',  value: posts.filter(p => p.visibility === 'public').length,  color: '#34d399' },
              { label: 'Friends', value: posts.filter(p => p.visibility === 'friends').length, color: ACCENT },
              { label: 'Private', value: posts.filter(p => p.visibility === 'private').length, color: MUTED },
            ].map((item, i, arr) => (
              <View key={i} style={[s.stat, i < arr.length - 1 && s.statDivider]}>
                <Text style={[s.statVal, { color: item.color }]}>{item.value}</Text>
                <Text style={s.statLbl}>{item.label}</Text>
              </View>
            ))}
          </View>
        </View>

        {/* ── Sticky tab bar + view toggle ── */}
        <View style={s.tabBar}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tabBarInner} style={{ flex: 1 }}>
            {CATEGORIES.map(cat => {
              const on = activeTab === cat.id;
              const count = cat.id === 'all' ? posts.length : posts.filter((p: any) => p.category === cat.id).length;
              return (
                <TouchableOpacity key={cat.id} style={[s.tabItem, on && s.tabItemOn]} onPress={() => setActiveTab(cat.id)} activeOpacity={0.75}>
                  <Text style={s.tabItemIcon}>{cat.icon}</Text>
                  <Text style={[s.tabItemLabel, on && s.tabItemLabelOn]}>{cat.label}</Text>
                  {count > 0 && (
                    <View style={[s.tabItemBadge, on && { backgroundColor: ACCENT }]}>
                      <Text style={s.tabItemBadgeText}>{count}</Text>
                    </View>
                  )}
                  {on && <View style={s.tabIndicator} />}
                </TouchableOpacity>
              );
            })}
          </ScrollView>
          <View style={s.viewToggle}>
            <TouchableOpacity style={[s.viewBtn, viewMode === 'grid' && s.viewBtnOn]} onPress={() => setViewMode('grid')}>
              <Text style={[s.viewBtnIcon, viewMode === 'grid' && { color: ACCENT }]}>⊞</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[s.viewBtn, viewMode === 'feed' && s.viewBtnOn]} onPress={() => setViewMode('feed')}>
              <Text style={[s.viewBtnIcon, viewMode === 'feed' && { color: ACCENT }]}>☰</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* ── Content ── */}
        {loading ? (
          <View style={s.loader}><ActivityIndicator color={ACCENT} size="large" /></View>
        ) : filtered.length === 0 ? (
          <TouchableOpacity
            style={s.empty}
            onPress={() => openAddSheet(activeTab === 'all' ? 'training' : activeTab)}
            activeOpacity={0.85}
          >
            <LinearGradient colors={['#818cf8', '#60A5FA']} style={s.emptyIconWrap} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>
              <Text style={s.emptyIconText}>{CATEGORIES.find(c => c.id === activeTab)?.icon ?? '📸'}</Text>
            </LinearGradient>
            <Text style={s.emptyTitle}>Nothing here yet</Text>
            <Text style={s.emptySub}>
              Tap to add your first{activeTab !== 'all' ? ` ${CATEGORIES.find(c => c.id === activeTab)?.label?.toLowerCase()}` : ''} post
            </Text>
            <LinearGradient colors={['#818cf8', '#60A5FA']} style={s.emptyBtn} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }}>
              <Text style={s.emptyBtnText}>+ Add post</Text>
            </LinearGradient>
          </TouchableOpacity>

        ) : viewMode === 'grid' ? (
          // ── Grid view (Instagram-style tight grid) ──
          <View style={s.grid}>
            {gridItems.map((item: any, idx: number) => {
              const isTall = idx % 7 === 0;
              if (item._story) {
                const firstPost = item.posts[0];
                return (
                  <TouchableOpacity
                    key={item.id}
                    style={[s.gridThumb, isTall && s.gridThumbTall]}
                    onPress={() => setViewerIndex(filtered.indexOf(firstPost))}
                    activeOpacity={0.9}
                  >
                    <Image source={{ uri: firstPost.media_url }} style={StyleSheet.absoluteFill} contentFit="cover" />
                    <LinearGradient colors={['transparent', 'rgba(0,0,0,0.75)']} style={s.gridFade} />
                    <View style={s.gridStoryBadge}>
                      <Text style={s.gridStoryText}>🎞 {item.posts.length}</Text>
                    </View>
                    <View style={s.gridMeta}>
                      {!!firstPost.location_label && (
                        <Text style={s.gridLoc} numberOfLines={1}>📍 {firstPost.location_label}</Text>
                      )}
                      <Text style={s.gridDate}>{timeAgo(firstPost.posted_at || firstPost.created_at)}</Text>
                    </View>
                  </TouchableOpacity>
                );
              }
              const post = item;
              const vis = VISIBILITY_META[post.visibility as keyof typeof VISIBILITY_META] ?? VISIBILITY_META.private;
              const glowColor = VIS_GLOW[post.visibility] ?? MUTED;
              return (
                <TouchableOpacity
                  key={post.id}
                  style={[s.gridThumb, isTall && s.gridThumbTall]}
                  onPress={() => setViewerIndex(filtered.indexOf(post))}
                  onLongPress={() => handleDelete(post)}
                  activeOpacity={0.9}
                >
                  <Image source={{ uri: post.media_url }} style={StyleSheet.absoluteFill} contentFit="cover" />
                  <LinearGradient colors={['transparent', 'rgba(0,0,0,0.75)']} style={s.gridFade} />
                  {post.media_type === 'video' && (
                    <View style={s.gridPlayBadge}><Text style={s.gridPlayText}>▶</Text></View>
                  )}
                  <View style={[s.gridVisBadge, { borderColor: glowColor + '60' }]}>
                    <Text style={{ fontSize: 10 }}>{vis.icon}</Text>
                  </View>
                  <View style={s.gridMeta}>
                    {!!post.location_label && (
                      <Text style={s.gridLoc} numberOfLines={1}>📍 {post.location_label}</Text>
                    )}
                    <Text style={s.gridDate}>{timeAgo(post.posted_at || post.created_at)}</Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>

        ) : (
          // ── Feed view (TikTok/Facebook card style) ──
          <View style={s.feed}>
            {filtered.map((post: any, idx: number) => {
              const vis = VISIBILITY_META[post.visibility as keyof typeof VISIBILITY_META] ?? VISIBILITY_META.private;
              const glowColor = VIS_GLOW[post.visibility] ?? MUTED;
              const cat = CATEGORIES.find(c => c.id === post.category);
              return (
                <View key={post.id} style={s.feedCard}>
                  {/* Card header */}
                  <View style={s.feedCardHeader}>
                    <View style={s.feedCatBadge}>
                      <Text style={s.feedCatIcon}>{cat?.icon ?? '📸'}</Text>
                      <Text style={s.feedCatLabel}>{cat?.label ?? 'Post'}</Text>
                    </View>
                    <Text style={s.feedTimeAgo}>{timeAgo(post.posted_at || post.created_at)}</Text>
                    <TouchableOpacity
                      style={[s.feedVisBadge, { borderColor: glowColor + '70', backgroundColor: glowColor + '15' }]}
                      onPress={() => handleToggleVis(post)}
                    >
                      <Text style={{ fontSize: 14 }}>{vis.icon}</Text>
                      <Text style={[s.feedVisLabel, { color: glowColor }]}>{vis.label}</Text>
                    </TouchableOpacity>
                  </View>

                  {/* Media */}
                  <TouchableOpacity style={s.feedMedia} onPress={() => setViewerIndex(idx)} activeOpacity={0.96}>
                    <Image source={{ uri: post.media_url }} style={s.feedImg} contentFit="cover" />
                    {post.media_type === 'video' && (
                      <View style={s.feedPlayBtn}>
                        <View style={s.feedPlayCircle}>
                          <Text style={s.feedPlayText}>▶</Text>
                        </View>
                      </View>
                    )}
                    <LinearGradient colors={['transparent', 'rgba(0,0,0,0.72)']} style={s.feedImgOverlay} />
                    <View style={s.feedImgMeta}>
                      {!!post.location_label && (
                        <View style={s.feedLocRow}>
                          <Text style={s.feedLocPin}>📍</Text>
                          <Text style={s.feedLocText}>{post.location_label}</Text>
                        </View>
                      )}
                      <Text style={s.feedDateText}>{fmtDate(post.posted_at || post.created_at)}</Text>
                    </View>
                  </TouchableOpacity>

                  {/* Caption + actions */}
                  {!!post.caption && <Text style={s.feedCaption}>{post.caption}</Text>}
                  <View style={s.feedActions}>
                    <Text style={s.feedActionHint}>Tap to view full screen</Text>
                    <TouchableOpacity style={s.feedDeleteBtn} onPress={() => handleDelete(post)}>
                      <Text style={s.feedDeleteText}>🗑 Delete</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
          </View>
        )}

        <View style={{ height: 120 }} />
      </ScrollView>

      {/* ── Full-screen viewer ── */}
      <Modal visible={viewerPost !== null} transparent animationType="fade" statusBarTranslucent>
        <View style={s.viewer}>
          <SafeAreaView edges={['top']} style={s.viewerNav}>
            <TouchableOpacity style={s.viewerNavBtn} onPress={() => setViewerIndex(-1)}>
              <Text style={s.viewerNavBtnText}>✕</Text>
            </TouchableOpacity>
            <Text style={s.viewerCounter}>{viewerIndex + 1} / {filtered.length}</Text>
            <TouchableOpacity style={[s.viewerNavBtn, s.viewerNavBtnDanger]} onPress={() => viewerPost && handleDelete(viewerPost)}>
              <Text style={s.viewerNavBtnText}>🗑</Text>
            </TouchableOpacity>
          </SafeAreaView>

          {viewerPost && (
            <>
              <Image source={{ uri: viewerPost.media_url }} style={s.viewerImage} contentFit="contain" />

              <LinearGradient colors={['transparent', 'rgba(0,0,0,0.92)']} style={s.viewerMetaGrad} />
              <View style={s.viewerMeta}>
                {(() => {
                  const vis = VISIBILITY_META[viewerPost.visibility as keyof typeof VISIBILITY_META] ?? VISIBILITY_META.private;
                  const gc = VIS_GLOW[viewerPost.visibility] ?? MUTED;
                  return (
                    <TouchableOpacity
                      style={[s.viewerVisChip, { borderColor: gc + '70', backgroundColor: gc + '18' }]}
                      onPress={() => handleToggleVis(viewerPost)}
                    >
                      <Text style={{ fontSize: 16 }}>{vis.icon}</Text>
                      <Text style={[s.viewerVisLabel, { color: gc }]}>{vis.label} — tap to change</Text>
                    </TouchableOpacity>
                  );
                })()}
                {!!viewerPost.location_label && (
                  <View style={s.viewerLocRow}>
                    <Text style={s.viewerLocPin}>📍</Text>
                    <Text style={s.viewerLocText}>{viewerPost.location_label}</Text>
                  </View>
                )}
                <Text style={s.viewerDate}>{fmtDate(viewerPost.posted_at || viewerPost.created_at)}</Text>
                {!!viewerPost.caption && <Text style={s.viewerCaption}>{viewerPost.caption}</Text>}
              </View>

              {/* Prev / Next arrows */}
              <View style={s.viewerArrows}>
                <TouchableOpacity
                  style={[s.viewerArrowBtn, viewerIndex === 0 && s.viewerArrowDisabled]}
                  onPress={() => setViewerIndex(i => Math.max(0, i - 1))}
                  disabled={viewerIndex === 0}
                >
                  <Text style={s.viewerArrowText}>‹</Text>
                </TouchableOpacity>
                <View style={{ flex: 1 }} />
                <TouchableOpacity
                  style={[s.viewerArrowBtn, viewerIndex === filtered.length - 1 && s.viewerArrowDisabled]}
                  onPress={() => setViewerIndex(i => Math.min(filtered.length - 1, i + 1))}
                  disabled={viewerIndex === filtered.length - 1}
                >
                  <Text style={s.viewerArrowText}>›</Text>
                </TouchableOpacity>
              </View>
            </>
          )}
        </View>
      </Modal>

      {/* ── Edit profile sheet ── */}
      <Modal visible={editVisible} transparent animationType="slide">
        <KeyboardAvoidingView style={s.overlay} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <TouchableOpacity style={{ flex: 1 }} activeOpacity={1} onPress={() => setEditVisible(false)} />
          <View style={s.sheet}>
            <View style={s.sheetPill} />
            <Text style={s.sheetTitle}>Edit Profile</Text>
            <Text style={s.fieldLbl}>Name</Text>
            <TextInput style={s.inp} value={draftName} onChangeText={setDraftName} placeholder="Your name" placeholderTextColor="#475569" maxLength={40} />
            <Text style={s.fieldLbl}>Bio</Text>
            <TextInput style={[s.inp, { height: 80, textAlignVertical: 'top' }]} value={draftBio} onChangeText={setDraftBio} placeholder="Short bio…" placeholderTextColor="#475569" multiline maxLength={160} />
            <TouchableOpacity style={s.sheetBtn} onPress={handleSaveProfile}>
              <LinearGradient colors={['#818cf8', '#60A5FA']} style={s.sheetBtnGrad} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }}>
                <Text style={s.sheetBtnText}>Save</Text>
              </LinearGradient>
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ── Add post sheet ── */}
      <Modal visible={addVisible} transparent animationType="slide">
        <KeyboardAvoidingView style={s.overlay} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <TouchableOpacity style={{ flex: 1 }} activeOpacity={1} onPress={() => { if (!uploading) { setAddVisible(false); setPickedAsset(null); setStoryAssets([]); }}} />
          <View style={s.sheet}>
            <View style={s.sheetPill} />

            {/* Mode toggle */}
            <View style={s.modeToggle}>
              <TouchableOpacity style={[s.modeBtn, addMode === 'post' && s.modeBtnOn]} onPress={() => { setAddMode('post'); setStoryAssets([]); }}>
                <Text style={[s.modeBtnText, addMode === 'post' && s.modeBtnTextOn]}>📸  Post</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[s.modeBtn, addMode === 'story' && s.modeBtnOn]} onPress={() => { setAddMode('story'); setPickedAsset(null); }}>
                <Text style={[s.modeBtnText, addMode === 'story' && s.modeBtnTextOn]}>🎞  Story</Text>
              </TouchableOpacity>
            </View>

            {/* Media area */}
            {addMode === 'post' ? (
              pickedAsset ? (
                <TouchableOpacity onPress={handlePickSingle} activeOpacity={0.9}>
                  <Image source={{ uri: pickedAsset.uri }} style={s.preview} contentFit="cover" />
                </TouchableOpacity>
              ) : (
                <TouchableOpacity style={s.pickArea} onPress={handlePickSingle} activeOpacity={0.8}>
                  <Text style={s.pickAreaIcon}>📷</Text>
                  <Text style={s.pickAreaText}>Pick photo or video</Text>
                </TouchableOpacity>
              )
            ) : (
              storyAssets.length > 0 ? (
                <View style={{ marginBottom: 12 }}>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 4, paddingBottom: 4 }}>
                    {storyAssets.map((asset: any, i: number) => (
                      <View key={i} style={s.storyPreviewItem}>
                        <Image source={{ uri: asset.uri }} style={s.storyPreviewThumb} contentFit="cover" />
                        {asset.type === 'video' && (
                          <View style={s.storyPreviewPlay}><Text style={{ color: '#fff', fontSize: 12 }}>▶</Text></View>
                        )}
                      </View>
                    ))}
                    <TouchableOpacity style={s.storyPreviewAdd} onPress={handlePickStory} activeOpacity={0.8}>
                      <Text style={{ color: ACCENT, fontSize: 24, fontWeight: '300' }}>+</Text>
                    </TouchableOpacity>
                  </ScrollView>
                  <Text style={s.storyCountText}>{storyAssets.length} item{storyAssets.length !== 1 ? 's' : ''} selected</Text>
                </View>
              ) : (
                <TouchableOpacity style={s.pickArea} onPress={handlePickStory} activeOpacity={0.8}>
                  <Text style={s.pickAreaIcon}>🎞</Text>
                  <Text style={s.pickAreaText}>Pick photos & videos</Text>
                  <Text style={s.pickAreaSub}>Select up to 10 — saved as a day's story</Text>
                </TouchableOpacity>
              )
            )}

            <Text style={s.fieldLbl}>Category</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 16 }}>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {CATEGORIES.slice(1).map(cat => {
                  const on = newCategory === cat.id;
                  return (
                    <TouchableOpacity key={cat.id} onPress={() => setNewCategory(cat.id)} activeOpacity={0.8}>
                      {on
                        ? <LinearGradient colors={['#818cf8', '#60A5FA']} style={s.catChipOn} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }}>
                            <Text style={s.catChipTextOn}>{cat.icon} {cat.label}</Text>
                          </LinearGradient>
                        : <View style={s.catChip}><Text style={s.catChipText}>{cat.icon} {cat.label}</Text></View>
                      }
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>

            <Text style={s.fieldLbl}>Visibility</Text>
            <View style={s.visRow}>
              {(['private', 'friends', 'public'] as const).map(v => {
                const meta = VISIBILITY_META[v];
                const on = newVis === v;
                const gc = VIS_GLOW[v];
                return (
                  <TouchableOpacity key={v} style={[s.visChip, on && { borderColor: gc, backgroundColor: gc + '18' }]} onPress={() => setNewVis(v)}>
                    <Text style={s.visIcon}>{meta.icon}</Text>
                    <Text style={[s.visLabel, on && { color: gc }]}>{meta.label}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <View style={s.locBadge}>
              <Text style={s.locPin}>📍</Text>
              <Text style={[s.locText, !newLocation && { color: '#475569' }]}>
                {newLocation ? newLocation.label : 'Getting location…'}
              </Text>
            </View>

            <TextInput
              style={s.inp}
              value={newCaption}
              onChangeText={setNewCaption}
              placeholder="Caption… (optional)"
              placeholderTextColor="#475569"
              maxLength={300}
            />

            {uploading && uploadProgress > 0 && (
              <View style={s.progressBar}>
                <View style={[s.progressFill, { width: `${uploadProgress}%` as any }]} />
              </View>
            )}

            <TouchableOpacity style={[s.sheetBtn, uploading && { opacity: 0.5 }]} onPress={handleCreate} disabled={uploading}>
              <LinearGradient
                colors={uploading ? ['#334155', '#334155'] : ['#818cf8', '#60A5FA']}
                style={s.sheetBtnGrad}
                start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }}
              >
                {uploading
                  ? <ActivityIndicator color="#fff" />
                  : <Text style={s.sheetBtnText}>
                      {addMode === 'story' && storyAssets.length > 0
                        ? `Post ${storyAssets.length} as Story`
                        : 'Post'}
                    </Text>
                }
              </LinearGradient>
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: BG },

  // Cover
  coverWrap:    { height: COVER_H, position: 'relative' },
  navRow:       { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 6 },
  navBtn:       { width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' },
  navBtnText:   { color: '#fff', fontSize: 26, fontWeight: '400', lineHeight: 28 },
  coverHint:    { color: 'rgba(255,255,255,0.30)', fontSize: 10, fontWeight: '600' },

  // Identity — everything centred
  identity:       { alignItems: 'center', marginTop: -(AVATAR_D / 2 + 6), paddingBottom: 6, paddingHorizontal: 20 },
  avatarWrap:     { marginBottom: 14, position: 'relative' },
  avatarRing:     { width: AVATAR_D + 8, height: AVATAR_D + 8, borderRadius: (AVATAR_D + 8) / 2, alignItems: 'center', justifyContent: 'center', shadowColor: '#818cf8', shadowOpacity: 0.55, shadowRadius: 20, shadowOffset: { width: 0, height: 0 }, elevation: 14 },
  avatarInner:    { width: AVATAR_D, height: AVATAR_D, borderRadius: AVATAR_D / 2, overflow: 'hidden', borderWidth: 3, borderColor: BG },
  avatarImg:      { width: AVATAR_D, height: AVATAR_D },
  avatarGrad:     { width: AVATAR_D, height: AVATAR_D, alignItems: 'center', justifyContent: 'center' },
  avatarInitials: { color: '#fff', fontSize: 28, fontWeight: '900', letterSpacing: -0.5 },
  avatarLoader:   { ...StyleSheet.absoluteFillObject, borderRadius: (AVATAR_D + 8) / 2, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' },
  avatarPip:      { position: 'absolute', bottom: 2, right: 2, width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: BG, alignItems: 'center', justifyContent: 'center' },
  avatarPipText:  { color: '#fff', fontSize: 11 },

  displayName:  { color: TEXT, fontSize: 24, fontWeight: '900', letterSpacing: -0.5, marginBottom: 6, textAlign: 'center' },
  bioText:      { color: MUTED, fontSize: 14, lineHeight: 20, marginBottom: 0, textAlign: 'center', paddingHorizontal: 16 },

  // Action buttons row (Edit Profile + Add)
  actionRow:        { flexDirection: 'row', gap: 10, marginTop: 18, marginBottom: 20 },
  actionBtn:        { flex: 1, paddingVertical: 11, borderRadius: 999, borderWidth: 1.5, borderColor: BORDER, alignItems: 'center', backgroundColor: CARD },
  actionBtnFilled:  { backgroundColor: ACCENT, borderColor: ACCENT },
  actionBtnText:    { color: TEXT, fontSize: 14, fontWeight: '800', letterSpacing: 0.2 },

  statsRow:     { flexDirection: 'row', backgroundColor: CARD, borderRadius: 18, borderWidth: 1, borderColor: BORDER, width: '100%' as any },
  stat:         { flex: 1, paddingVertical: 14, alignItems: 'center' },
  statDivider:  { borderRightWidth: 1, borderRightColor: BORDER },
  statVal:      { fontSize: 20, fontWeight: '900', lineHeight: 22 },
  statLbl:      { color: MUTED, fontSize: 10, fontWeight: '700', marginTop: 3, letterSpacing: 0.3 },

  // Tab bar (sticky) — underline indicator style
  tabBar:           { flexDirection: 'row', alignItems: 'stretch', backgroundColor: BG, borderBottomWidth: 1, borderBottomColor: BORDER },
  tabBarInner:      { paddingHorizontal: 6, gap: 0, flexDirection: 'row', alignItems: 'stretch' },
  tabItem:          { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 13, paddingVertical: 12, position: 'relative' },
  tabItemOn:        {},
  tabItemIcon:      { fontSize: 14 },
  tabItemLabel:     { color: MUTED, fontSize: 13, fontWeight: '700' },
  tabItemLabelOn:   { color: TEXT },
  tabItemBadge:     { backgroundColor: MUTED + 'cc', borderRadius: 8, minWidth: 16, height: 16, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  tabItemBadgeText: { color: '#fff', fontSize: 9, fontWeight: '900' },
  tabIndicator:     { position: 'absolute', bottom: 0, left: 8, right: 8, height: 2, borderRadius: 2, backgroundColor: ACCENT },
  viewToggle:       { flexDirection: 'row', marginRight: 6, gap: 2, alignItems: 'center' },
  viewBtn:          { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  viewBtnOn:        { backgroundColor: CARD },
  viewBtnIcon:      { color: MUTED, fontSize: 17 },

  // Grid story badge
  gridStoryBadge: { position: 'absolute', top: 6, left: 6, backgroundColor: 'rgba(0,0,0,0.65)', borderRadius: 7, paddingHorizontal: 7, paddingVertical: 3 },
  gridStoryText:  { color: '#fff', fontSize: 10, fontWeight: '700' },

  // Grid
  grid:           { flexDirection: 'row', flexWrap: 'wrap', gap: GRID_GAP, padding: GRID_GAP },
  gridThumb:      { width: THUMB, height: THUMB, overflow: 'hidden', backgroundColor: CARD, position: 'relative', borderRadius: 6 },
  gridThumbTall:  { height: THUMB * 2 + GRID_GAP },
  gridFade:       { position: 'absolute', left: 0, right: 0, bottom: 0, height: THUMB * 0.55 },
  gridPlayBadge:  { position: 'absolute', top: 6, left: 6, backgroundColor: 'rgba(0,0,0,0.65)', borderRadius: 7, paddingHorizontal: 6, paddingVertical: 3 },
  gridPlayText:   { color: '#fff', fontSize: 10 },
  gridVisBadge:   { position: 'absolute', top: 6, right: 6, borderRadius: 7, borderWidth: 1, backgroundColor: 'rgba(0,0,0,0.65)', paddingHorizontal: 5, paddingVertical: 2 },
  gridMeta:       { position: 'absolute', bottom: 0, left: 0, right: 0, paddingHorizontal: 6, paddingBottom: 5, gap: 1 },
  gridLoc:        { color: 'rgba(255,255,255,0.78)', fontSize: 9, fontWeight: '700' },
  gridDate:       { color: 'rgba(255,255,255,0.42)', fontSize: 9, fontWeight: '600' },

  // Feed
  feed:           { paddingTop: 12 },
  feedCard:       { backgroundColor: CARD, marginBottom: 12, marginHorizontal: 12, borderRadius: 20, overflow: 'hidden', borderWidth: 1, borderColor: BORDER },
  feedCardHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 12 },
  feedCatBadge:   { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: 'rgba(255,255,255,0.06)', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
  feedCatIcon:    { fontSize: 14 },
  feedCatLabel:   { color: TEXT, fontSize: 12, fontWeight: '700' },
  feedTimeAgo:    { color: MUTED, fontSize: 12, flex: 1 },
  feedVisBadge:   { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 10, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 4 },
  feedVisLabel:   { fontSize: 11, fontWeight: '700' },
  feedMedia:      { position: 'relative' },
  feedImg:        { width: '100%', aspectRatio: 4 / 3 },
  feedPlayBtn:    { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  feedPlayCircle: { width: 60, height: 60, borderRadius: 30, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: 'rgba(255,255,255,0.3)' },
  feedPlayText:   { color: '#fff', fontSize: 22, marginLeft: 4 },
  feedImgOverlay: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 90 },
  feedImgMeta:    { position: 'absolute', bottom: 0, left: 0, right: 0, paddingHorizontal: 14, paddingBottom: 10, gap: 3 },
  feedLocRow:     { flexDirection: 'row', alignItems: 'center', gap: 4 },
  feedLocPin:     { fontSize: 11 },
  feedLocText:    { color: 'rgba(255,255,255,0.82)', fontSize: 11, fontWeight: '700' },
  feedDateText:   { color: 'rgba(255,255,255,0.48)', fontSize: 10, fontWeight: '600' },
  feedCaption:    { color: TEXT, fontSize: 14, lineHeight: 21, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 4 },
  feedActions:    { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingBottom: 12, paddingTop: 8 },
  feedActionHint: { color: MUTED, fontSize: 11, flex: 1 },
  feedDeleteBtn:  { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: 'rgba(239,68,68,0.1)', borderWidth: 1, borderColor: 'rgba(239,68,68,0.25)' },
  feedDeleteText: { color: '#ef4444', fontSize: 12, fontWeight: '700' },

  // Full-screen viewer
  viewer:              { flex: 1, backgroundColor: '#000' },
  viewerNav:           { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 6, zIndex: 10 },
  viewerNavBtn:        { width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.1)', alignItems: 'center', justifyContent: 'center' },
  viewerNavBtnDanger:  { backgroundColor: 'rgba(239,68,68,0.15)' },
  viewerNavBtnText:    { color: '#fff', fontSize: 18, fontWeight: '600' },
  viewerCounter:       { color: 'rgba(255,255,255,0.5)', fontSize: 14, fontWeight: '700' },
  viewerImage:         { flex: 1, width: W },
  viewerMetaGrad:      { position: 'absolute', bottom: 0, left: 0, right: 0, height: 220 },
  viewerMeta:          { position: 'absolute', bottom: 0, left: 0, right: 0, padding: 24, gap: 8 },
  viewerVisChip:       { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', borderRadius: 10, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 5 },
  viewerVisLabel:      { fontSize: 13, fontWeight: '700' },
  viewerLocRow:        { flexDirection: 'row', alignItems: 'center', gap: 6 },
  viewerLocPin:        { fontSize: 14 },
  viewerLocText:       { color: 'rgba(255,255,255,0.85)', fontSize: 14, fontWeight: '700' },
  viewerDate:          { color: 'rgba(255,255,255,0.45)', fontSize: 12, fontWeight: '600' },
  viewerCaption:       { color: TEXT, fontSize: 15, lineHeight: 22 },
  viewerArrows:        { position: 'absolute', top: '50%', left: 0, right: 0, flexDirection: 'row', paddingHorizontal: 10, transform: [{ translateY: -24 }] },
  viewerArrowBtn:      { width: 48, height: 48, borderRadius: 24, backgroundColor: 'rgba(255,255,255,0.13)', alignItems: 'center', justifyContent: 'center' },
  viewerArrowDisabled: { opacity: 0.2 },
  viewerArrowText:     { color: '#fff', fontSize: 30, fontWeight: '300', lineHeight: 36 },

  // States
  loader:       { paddingTop: 80, alignItems: 'center' },
  empty:        { alignItems: 'center', paddingTop: 60, gap: 12, paddingHorizontal: 40 },
  emptyIconWrap:{ width: 80, height: 80, borderRadius: 40, alignItems: 'center', justifyContent: 'center' },
  emptyIconText:{ fontSize: 38 },
  emptyTitle:   { color: TEXT, fontSize: 20, fontWeight: '900' },
  emptySub:     { color: MUTED, fontSize: 14, textAlign: 'center', lineHeight: 20 },
  emptyBtn:     { marginTop: 8, borderRadius: 999, paddingHorizontal: 24, paddingVertical: 12 },
  emptyBtnText: { color: '#fff', fontSize: 15, fontWeight: '900' },

  // Sheets
  overlay:      { flex: 1, backgroundColor: 'rgba(0,0,0,0.72)', justifyContent: 'flex-end' },
  sheet:        { backgroundColor: '#0d1117', borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 22, paddingBottom: Platform.OS === 'ios' ? 40 : 26, borderTopWidth: 1, borderColor: BORDER },
  sheetPill:    { width: 40, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.15)', alignSelf: 'center', marginBottom: 18 },
  sheetTitle:   { color: TEXT, fontSize: 20, fontWeight: '900', marginBottom: 18, letterSpacing: -0.3 },
  fieldLbl:     { color: MUTED, fontSize: 11, fontWeight: '900', textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: 8 },
  inp:          { backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1, borderColor: BORDER, borderRadius: 14, color: TEXT, paddingHorizontal: 16, paddingVertical: 12, fontSize: 15, marginBottom: 16 },
  sheetBtn:     { borderRadius: 16, overflow: 'hidden', marginTop: 4 },
  sheetBtnGrad: { paddingVertical: 16, alignItems: 'center', justifyContent: 'center' },
  sheetBtnText: { color: '#fff', fontSize: 16, fontWeight: '900', letterSpacing: 0.3 },
  preview:      { width: '100%', height: 180, borderRadius: 16, marginBottom: 16 },

  // Add sheet mode toggle
  modeToggle:        { flexDirection: 'row', backgroundColor: 'rgba(255,255,255,0.05)', borderRadius: 12, marginBottom: 16, padding: 3 },
  modeBtn:           { flex: 1, paddingVertical: 10, borderRadius: 10, alignItems: 'center' },
  modeBtnOn:         { backgroundColor: CARD, borderWidth: 1, borderColor: BORDER },
  modeBtnText:       { color: MUTED, fontSize: 14, fontWeight: '700' },
  modeBtnTextOn:     { color: TEXT },

  // Pick area
  pickArea:          { borderWidth: 1, borderColor: BORDER, borderRadius: 16, alignItems: 'center', paddingVertical: 28, marginBottom: 16, gap: 6, backgroundColor: 'rgba(255,255,255,0.03)' },
  pickAreaIcon:      { fontSize: 28 },
  pickAreaText:      { color: TEXT, fontSize: 15, fontWeight: '700' },
  pickAreaSub:       { color: MUTED, fontSize: 12, textAlign: 'center', paddingHorizontal: 24 },

  // Story preview strip
  storyPreviewItem:  { width: 72, height: 72, borderRadius: 12, overflow: 'hidden', backgroundColor: CARD, position: 'relative' },
  storyPreviewThumb: { width: 72, height: 72 },
  storyPreviewPlay:  { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.4)' },
  storyPreviewAdd:   { width: 72, height: 72, borderRadius: 12, borderWidth: 1, borderColor: ACCENT + '60', alignItems: 'center', justifyContent: 'center' },
  storyCountText:    { color: MUTED, fontSize: 12, fontWeight: '600', paddingHorizontal: 4 },

  // Progress bar
  progressBar:       { height: 4, backgroundColor: 'rgba(255,255,255,0.08)', borderRadius: 2, marginBottom: 12, overflow: 'hidden' },
  progressFill:      { height: '100%' as any, backgroundColor: ACCENT, borderRadius: 2 },

  catChip:       { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 999, borderWidth: 1, borderColor: BORDER, backgroundColor: CARD },
  catChipText:   { color: MUTED, fontSize: 13, fontWeight: '700' },
  catChipOn:     { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 999 },
  catChipTextOn: { color: '#fff', fontSize: 13, fontWeight: '700' },

  visRow:   { flexDirection: 'row', gap: 8, marginBottom: 16 },
  visChip:  { flex: 1, alignItems: 'center', paddingVertical: 12, borderRadius: 14, borderWidth: 1, borderColor: BORDER, backgroundColor: CARD, gap: 4 },
  visIcon:  { fontSize: 20 },
  visLabel: { color: MUTED, fontSize: 11, fontWeight: '800' },

  locBadge: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1, borderColor: BORDER, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, marginBottom: 12 },
  locPin:   { fontSize: 14 },
  locText:  { color: TEXT, fontSize: 13, fontWeight: '600', flex: 1 },
});
