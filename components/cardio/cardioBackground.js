import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";

export const CARDIO_BG_TASK = "KIROX_CARDIO_BG_LOCATION";
export const BG_ROUTE_POINTS_KEY = "KIROX_CARDIO_BG_ROUTE_POINTS";

function normalisePoint(loc) {
  return {
    latitude: loc.coords.latitude,
    longitude: loc.coords.longitude,
    speed: Math.max(0, loc.coords.speed || 0),
    altitude: loc.coords.altitude,
    accuracy: Number(loc.coords.accuracy || 0),
    timestamp: loc.timestamp,
  };
}

if (typeof TaskManager.isTaskDefined === "function" && !TaskManager.isTaskDefined(CARDIO_BG_TASK)) {
  TaskManager.defineTask(CARDIO_BG_TASK, async ({ data, error }) => {
    if (error || !data?.locations?.length) return;
    try {
      const raw = await AsyncStorage.getItem(BG_ROUTE_POINTS_KEY);
      const existing = raw ? JSON.parse(raw) : [];
      const next = data.locations.map(normalisePoint);
      await AsyncStorage.setItem(BG_ROUTE_POINTS_KEY, JSON.stringify([...existing, ...next]));
    } catch {
      // ignore background storage failures
    }
  });
}

export async function requestCardioLocationPermissions() {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== "granted") return { ok: false, reason: "foreground", background: false };
  let background = false;
  try {
    const bg = await Location.requestBackgroundPermissionsAsync();
    background = bg.status === "granted";
  } catch {
    background = false;
  }
  return { ok: true, reason: null, background };
}

export async function startCardioBackgroundTracking() {
  const started = await Location.hasStartedLocationUpdatesAsync(CARDIO_BG_TASK);
  if (started) return;
  await AsyncStorage.setItem(BG_ROUTE_POINTS_KEY, JSON.stringify([]));
  await Location.startLocationUpdatesAsync(CARDIO_BG_TASK, {
    accuracy: Location.Accuracy.BestForNavigation,
    timeInterval: 2000,
    distanceInterval: 2,
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: true,
    activityType: Location.ActivityType.Fitness,
    mayShowUserSettingsDialog: true,
    foregroundService: {
      notificationTitle: "Kirox — recording your session",
      notificationBody: "GPS active. Your route is being tracked.",
      notificationColor: "#60A5FA",
    },
  });
}

export async function stopCardioBackgroundTracking() {
  const started = await Location.hasStartedLocationUpdatesAsync(CARDIO_BG_TASK);
  if (started) {
    await Location.stopLocationUpdatesAsync(CARDIO_BG_TASK);
  }
}

export async function readBackgroundRoute() {
  try {
    const raw = await AsyncStorage.getItem(BG_ROUTE_POINTS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export async function clearBackgroundRoute() {
  try {
    await AsyncStorage.removeItem(BG_ROUTE_POINTS_KEY);
  } catch {
    // ignore
  }
}

export async function readAndClearBackgroundRoute() {
  try {
    const raw = await AsyncStorage.getItem(BG_ROUTE_POINTS_KEY);
    await AsyncStorage.removeItem(BG_ROUTE_POINTS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}
