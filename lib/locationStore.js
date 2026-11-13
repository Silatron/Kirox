import * as Location from 'expo-location';
import { supabase } from './supabase';

async function myUserId() {
  const { data } = await supabase.auth.getUser();
  return data?.user?.id ?? null;
}

export const LOCATION_DURATIONS = [
  { label: '15 min',   minutes: 15 },
  { label: '30 min',   minutes: 30 },
  { label: '1 hour',   minutes: 60 },
  { label: '4 hours',  minutes: 240 },
  { label: '12 hours', minutes: 720 },
  { label: 'Permanent', minutes: null },
];

export async function shareMyLocation(contactIds, durationMinutes) {
  const uid = await myUserId();
  if (!uid) throw new Error('Not signed in');
  if (!contactIds?.length) throw new Error('Select at least one contact');

  const { status } = await Location.requestForegroundPermissionsAsync();
  if (status !== 'granted') throw new Error('Location permission denied. Enable it in Settings.');

  const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });

  const expiresAt = durationMinutes
    ? new Date(Date.now() + durationMinutes * 60 * 1000).toISOString()
    : null;

  const { error } = await supabase.from('location_shares').upsert({
    owner_id:    uid,
    latitude:    loc.coords.latitude,
    longitude:   loc.coords.longitude,
    accuracy:    loc.coords.accuracy ?? null,
    shared_with: contactIds,
    expires_at:  expiresAt,
    updated_at:  new Date().toISOString(),
  }, { onConflict: 'owner_id' });

  if (error) throw new Error(error.message);
  return { lat: loc.coords.latitude, lng: loc.coords.longitude, expiresAt };
}

export async function refreshMyLocation() {
  const uid = await myUserId();
  if (!uid) return;

  const { data: existing } = await supabase
    .from('location_shares')
    .select('shared_with, expires_at')
    .eq('owner_id', uid)
    .maybeSingle();
  if (!existing) return;

  // Don't refresh if already expired
  if (existing.expires_at && new Date(existing.expires_at) < new Date()) return;

  const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
  await supabase.from('location_shares').update({
    latitude:   loc.coords.latitude,
    longitude:  loc.coords.longitude,
    accuracy:   loc.coords.accuracy ?? null,
    updated_at: new Date().toISOString(),
  }).eq('owner_id', uid);
}

export async function stopSharingLocation() {
  const uid = await myUserId();
  if (!uid) return;
  await supabase.from('location_shares').delete().eq('owner_id', uid);
}

export async function loadMyLocationShare() {
  const uid = await myUserId();
  if (!uid) return null;
  const { data } = await supabase
    .from('location_shares')
    .select('*')
    .eq('owner_id', uid)
    .maybeSingle();
  if (!data) return null;
  // Return null if expired
  if (data.expires_at && new Date(data.expires_at) < new Date()) return null;
  return data;
}

export async function loadContactLocations() {
  const uid = await myUserId();
  if (!uid) return [];
  const { data, error } = await supabase
    .from('location_shares')
    .select('*')
    .contains('shared_with', [uid]);
  if (error) return [];
  // Filter out expired
  const now = new Date();
  return (data ?? []).filter(r => !r.expires_at || new Date(r.expires_at) > now);
}

export function formatLocationAge(updatedAt) {
  if (!updatedAt) return '';
  const diff = Date.now() - new Date(updatedAt).getTime();
  if (diff < 60000)     return 'just now';
  if (diff < 3600000)   return `${Math.floor(diff / 60000)}m ago`;
  if (diff < 86400000)  return `${Math.floor(diff / 3600000)}h ago`;
  return `${Math.floor(diff / 86400000)}d ago`;
}

export function formatExpiry(expiresAt) {
  if (!expiresAt) return 'Permanent';
  const diff = new Date(expiresAt).getTime() - Date.now();
  if (diff <= 0) return 'Expired';
  if (diff < 3600000)  return `${Math.ceil(diff / 60000)}m left`;
  if (diff < 86400000) return `${Math.ceil(diff / 3600000)}h left`;
  return `${Math.ceil(diff / 86400000)}d left`;
}
