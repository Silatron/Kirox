import AsyncStorage from '@react-native-async-storage/async-storage';

const CACHE_KEY = 'kirox_nearby_trails_v1';
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
// The main Overpass server is often busy, so fall back to public mirrors
const OVERPASS_URLS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];
const REQUEST_TIMEOUT_MS = 15_000;

function buildQuery(lat, lon) {
  const R = 8000; // 8 km radius for routes/tracks
  const PR = 4000; // 4 km for named paths
  return `[out:json][timeout:14];
(
  way["leisure"="track"](around:${R},${lat},${lon});
  way["leisure"="fitness_trail"](around:${R},${lat},${lon});
  relation["route"="running"](around:${R},${lat},${lon});
  way["route"="running"](around:${R},${lat},${lon});
  way["highway"="path"]["name"](around:${PR},${lat},${lon});
  way["highway"="cycleway"]["name"]["foot"="yes"](around:${PR},${lat},${lon});
  way["highway"="footway"]["name"](around:${PR / 2},${lat},${lon});
);
out center tags;`;
}

function classifyTrail(tags) {
  if (tags.leisure === 'track') return 'Athletics Track';
  if (tags.leisure === 'fitness_trail') return 'Fitness Trail';
  if (tags.route === 'running') return 'Running Route';
  if (tags.highway === 'cycleway') return 'Shared Path';
  if (tags.highway === 'path' || tags.highway === 'footway') return 'Trail';
  return 'Trail';
}

function normaliseTrail(el) {
  const tags = el.tags || {};
  const center = el.center || (el.lat != null ? { lat: el.lat, lon: el.lon } : null);
  if (!center || !center.lat || !center.lon) return null;

  const type = classifyTrail(tags);
  const name = tags.name || tags['name:en'] || type;
  const surface = tags.surface
    ? tags.surface.charAt(0).toUpperCase() + tags.surface.slice(1).replace(/_/g, ' ')
    : null;
  const distanceTag = tags.distance || tags['osm:distance'] || null;

  return {
    id: String(el.id),
    name,
    type,
    lat: center.lat,
    lon: center.lon,
    surface,
    distance: distanceTag,
    website: tags.website || tags.url || null,
  };
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function distanceToTrailKm(userLat, userLon, trailLat, trailLon) {
  return haversineKm(userLat, userLon, trailLat, trailLon);
}

export async function fetchNearbyTrails(lat, lon, forceRefresh = false) {
  if (!forceRefresh) {
    try {
      const raw = await AsyncStorage.getItem(CACHE_KEY);
      if (raw) {
        const cached = JSON.parse(raw);
        const age = Date.now() - (cached.fetchedAt || 0);
        const moved = haversineKm(cached.lat, cached.lon, lat, lon);
        if (age < CACHE_TTL_MS && moved < 2) {
          return cached.trails;
        }
      }
    } catch {}
  }

  const body = `data=${encodeURIComponent(buildQuery(lat, lon))}`;
  let data = null;
  let lastError = null;
  for (const url of OVERPASS_URLS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          'User-Agent': 'Kirox/1.0 (fitness app)',
        },
        body,
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Overpass ${res.status}`);
      data = await res.json();
      break;
    } catch (e) {
      lastError = e;
    } finally {
      clearTimeout(timer);
    }
  }

  if (!data) {
    // Better an older list than nothing
    try {
      const raw = await AsyncStorage.getItem(CACHE_KEY);
      const cached = raw ? JSON.parse(raw) : null;
      if (cached?.trails?.length && haversineKm(cached.lat, cached.lon, lat, lon) < 10) return cached.trails;
    } catch {}
    const err = new Error('trail_service_unavailable');
    err.cause = lastError;
    throw err;
  }

  const elements = Array.isArray(data?.elements) ? data.elements : [];

  const seen = new Set();
  const trails = elements
    .map(normaliseTrail)
    .filter(Boolean)
    .filter((t) => {
      // dedupe by name+type
      const key = `${t.name}|${t.type}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((t) => ({ ...t, _distKm: haversineKm(lat, lon, t.lat, t.lon) }))
    .sort((a, b) => {
      // Athletics tracks first, then by distance
      const rankA = a.type === 'Athletics Track' ? 0 : a.type === 'Running Route' ? 1 : 2;
      const rankB = b.type === 'Athletics Track' ? 0 : b.type === 'Running Route' ? 1 : 2;
      if (rankA !== rankB) return rankA - rankB;
      return a._distKm - b._distKm;
    })
    .slice(0, 25);

  try {
    await AsyncStorage.setItem(
      CACHE_KEY,
      JSON.stringify({ trails, lat, lon, fetchedAt: Date.now() })
    );
  } catch {}

  return trails;
}
