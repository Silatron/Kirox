import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import { supabase } from './supabase';
import { loadCloudState, saveCloudState } from './cloudState';

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL;

const PROFILE_KEY = 'kirox_profile_v1';
const BUCKET = 'kirox-media';

// ── Profile meta ──────────────────────────────────────────────────────────────

export async function loadProfile() {
  try {
    const data = await loadCloudState(PROFILE_KEY);
    return data ?? { name: '', bio: '', avatarUrl: null, coverUrl: null };
  } catch { return { name: '', bio: '', avatarUrl: null, coverUrl: null }; }
}

export async function saveProfile(profile) {
  await saveCloudState(PROFILE_KEY, profile);
  // Keep the profiles table up-to-date so other users can discover this account
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      await supabase.from('profiles').upsert({
        user_id:      user.id,
        email:        user.email ?? '',
        profile_json: profile,
        updated_at:   new Date().toISOString(),
      }, { onConflict: 'user_id' });
    }
  } catch { /* non-fatal — local save already succeeded */ }
}

// ── Image picking ─────────────────────────────────────────────────────────────

export async function pickImage(allowsVideo = false, aspect = null) {
  const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (status !== 'granted') throw new Error('Media library permission denied.');

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: allowsVideo
      ? ImagePicker.MediaTypeOptions.All
      : ImagePicker.MediaTypeOptions.Images,
    allowsEditing: !!aspect,
    aspect: aspect ?? undefined,
    quality: 0.85,
  });

  if (result.canceled) return null;
  return result.assets[0];
}

export async function pickMultipleMedia(limit = 10) {
  const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (status !== 'granted') throw new Error('Media library permission denied.');

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ImagePicker.MediaTypeOptions.All,
    allowsMultipleSelection: true,
    selectionLimit: limit,
    quality: 0.85,
  });

  if (result.canceled) return null;
  return result.assets;
}

// ── Storage upload ────────────────────────────────────────────────────────────

async function uploadToStorage(uri, path, contentType = 'image/jpeg') {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Not signed in.');

  const fileName = path.split('/').pop() ?? 'upload';
  const endpoint = `${SUPABASE_URL}/storage/v1/object/${BUCKET}/${path}`;
  const token = session.access_token;

  // Remove any existing file first so we always do a clean INSERT
  await fetch(endpoint, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  }).catch(() => {});

  // Use XHR — React Native's fetch API doesn't handle { uri, name, type }
  // FormData blobs correctly, but XHR does (same as Supabase JS SDK internals)
  await new Promise((resolve, reject) => {
    const formData = new FormData();
    formData.append('file', { uri, name: fileName, type: contentType });

    const xhr = new XMLHttpRequest();
    xhr.open('POST', endpoint);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve(null);
      else reject(new Error(`Upload failed (${xhr.status}): ${xhr.responseText}`));
    };
    xhr.onerror = () => reject(new Error('Network error during upload'));
    xhr.send(formData);
  });

  const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
  return `${data.publicUrl}?t=${Date.now()}`;
}

export async function uploadAvatar(uri, userId) {
  return uploadToStorage(uri, `${userId}/avatar.jpg`);
}

export async function uploadCover(uri, userId) {
  return uploadToStorage(uri, `${userId}/cover.jpg`);
}

async function uploadPostMedia(uri, userId, mediaType) {
  const ext = mediaType === 'video' ? 'mp4' : 'jpg';
  const path = `${userId}/${Date.now()}.${ext}`;
  const contentType = mediaType === 'video' ? 'video/mp4' : 'image/jpeg';
  const url = await uploadToStorage(uri, path, contentType);
  return { publicUrl: url, storagePath: path };
}

// ── Posts CRUD ────────────────────────────────────────────────────────────────

export async function getPostLocation() {
  try {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') return null;
    const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    const [place] = await Location.reverseGeocodeAsync(loc.coords);
    if (!place) return null;
    const parts = [place.city || place.district, place.region, place.country].filter(Boolean);
    return { lat: loc.coords.latitude, lng: loc.coords.longitude, label: parts.join(', ') };
  } catch { return null; }
}

export async function createPost({ uri, mediaType = 'photo', category = 'general', caption = '', visibility = 'private', location = null, storyGroupId = null, storyOrder = 0 }) {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not signed in.');

  const { publicUrl, storagePath } = await uploadPostMedia(uri, user.id, mediaType);

  const baseRow = { user_id: user.id, media_url: publicUrl, media_type: mediaType, category, caption, visibility };
  const fullRow = {
    ...baseRow,
    location_label:  location?.label  ?? null,
    location_lat:    location?.lat    ?? null,
    location_lng:    location?.lng    ?? null,
    posted_at:       new Date().toISOString(),
    story_group_id:  storyGroupId,
    story_order:     storyOrder,
  };

  let result = await supabase.from('user_posts').insert(fullRow).select().single();

  // Graceful fallback if optional columns don't exist yet
  if (result.error && /location_label|posted_at|story_group/i.test(result.error.message)) {
    result = await supabase.from('user_posts').insert(baseRow).select().single();
  }

  if (result.error) {
    await supabase.storage.from(BUCKET).remove([storagePath]);
    throw new Error(result.error.message);
  }
  return result.data;
}

export async function createStory({ assets, category = 'general', caption = '', visibility = 'private', location = null }) {
  const storyGroupId = `story_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const results = [];
  for (let i = 0; i < assets.length; i++) {
    const asset = assets[i];
    const post = await createPost({
      uri: asset.uri,
      mediaType: asset.type === 'video' ? 'video' : 'photo',
      category,
      caption: i === 0 ? caption : '',
      visibility,
      location,
      storyGroupId,
      storyOrder: i,
    });
    results.push(post);
  }
  return results;
}

export async function loadMyPosts() {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  const { data } = await supabase
    .from('user_posts')
    .select('*')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false });
  return data || [];
}

export async function loadUserPosts(userId) {
  const { data } = await supabase
    .from('user_posts')
    .select('*')
    .eq('user_id', userId)
    .in('visibility', ['friends', 'public'])
    .order('created_at', { ascending: false });
  return data || [];
}

export async function updatePostVisibility(postId, visibility) {
  const { error } = await supabase.from('user_posts').update({ visibility }).eq('id', postId);
  if (error) throw new Error(error.message);
}

export async function loadFeedPosts(limit = 60) {
  const { data: posts } = await supabase
    .from('user_posts')
    .select('*')
    .in('visibility', ['public', 'friends'])
    .order('created_at', { ascending: false })
    .limit(limit);

  if (!posts?.length) return [];

  const userIds = [...new Set(posts.map(p => p.user_id))];
  const { data: profiles } = await supabase
    .from('profiles')
    .select('user_id, email, profile_json')
    .in('user_id', userIds);

  const profileMap = {};
  (profiles || []).forEach(p => { profileMap[p.user_id] = p; });

  return posts.map(post => {
    const prof = profileMap[post.user_id] || {};
    return {
      ...post,
      user_email: prof.email || '',
      user_display_name: prof.profile_json?.name || prof.profile_json?.displayName || prof.email || '',
    };
  });
}

export async function createTextPost({ category = 'general', caption = '', visibility = 'public' } = {}) {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not signed in.');
  const row = { user_id: user.id, media_url: '', media_type: 'text', category, caption: String(caption).trim(), visibility };
  let result = await supabase.from('user_posts').insert({ ...row, posted_at: new Date().toISOString() }).select().single();
  if (result.error) result = await supabase.from('user_posts').insert(row).select().single();
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

export async function deletePost(post) {
  const url = post.media_url || '';
  const match = url.match(/kirox-media\/(.+)$/);
  if (match) await supabase.storage.from(BUCKET).remove([match[1]]);
  const { error } = await supabase.from('user_posts').delete().eq('id', post.id);
  if (error) throw new Error(error.message);
}

// ── Constants ─────────────────────────────────────────────────────────────────

export const VISIBILITY_META = {
  private: { icon: '🔒', label: 'Only me',  color: '#94a3b8', next: 'friends' },
  friends: { icon: '👥', label: 'Friends',  color: '#60A5FA', next: 'public'  },
  public:  { icon: '🌐', label: 'Everyone', color: '#34d399', next: 'private' },
};

export const CATEGORIES = [
  { id: 'all',        label: 'All',        icon: '⚡' },
  { id: 'training',   label: 'Training',   icon: '🏋' },
  { id: 'progress',   label: 'Progress',   icon: '📈' },
  { id: 'advice',     label: 'Advice',     icon: '💡' },
  { id: 'plan',       label: 'Plans',      icon: '📋' },
  { id: 'discussion', label: 'Discussion', icon: '💬' },
  { id: 'nutrition',  label: 'Nutrition',  icon: '🥗' },
  { id: 'general',    label: 'Moments',    icon: '📸' },
];
