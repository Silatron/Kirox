import * as ImagePicker from "expo-image-picker";
import * as Location from "expo-location";
import * as Speech from "expo-speech";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    ActivityIndicator,
    Alert,
    Linking,
    Modal,
    Platform,
    RefreshControl,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    Vibration,
    View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import AskKirox from "./AskKirox";
import { scanMachineDisplay } from "./aiHelper";
import "./cardio/cardioBackground";
import {
    clearBackgroundRoute,
    readAndClearBackgroundRoute,
    readBackgroundRoute,
    requestCardioLocationPermissions,
    startCardioBackgroundTracking,
    stopCardioBackgroundTracking,
} from "./cardio/cardioBackground";
import {
    clearActiveSession,
    loadActiveSession,
    loadCardioLog,
    loadCardioPrefs,
    saveActiveSession,
    saveCardioLog,
    saveCardioPrefs,
} from "./cardio/cardioStorage";
import { ACCENT, AMBER, BG, CARD, CARD_2, CYAN, GREEN, MUTED, PURPLE, RED, STROKE, TEXT } from "./cardio/cardioTheme";
import { useTheme } from "../contexts/ThemeContext";
import { getCardioLevel, getLevelColor, getLevelEmoji } from "../lib/strengthStandards";
import { loadPlanSetup } from "./workoutStore";
import { distanceToTrailKm, fetchNearbyTrails } from "../lib/trailsStore";
import RunCoachCard from "./cardio/RunCoachCard";
import { feedbackForLatestRun, loadRunCoach, normaliseRuns } from "../lib/runCoach";
import {
    ACTIVITY_TYPES,
    DEFAULT_DASHBOARD_GOALS,
    DEFAULT_INTERVALS,
    DEFAULT_PREFS,
    buildActivitySummary,
    buildBestEfforts,
    buildCoachInsight,
    buildProgressSeries,
    buildStreak,
    buildWeekSummary,
    calculateRouteDistance,
    calculateRouteElevationGain,
    cleanText,
    computeAvgSpeed,
    dedupeByTimestamp,
    dedupeRoutePoints,
    distKm,
    estimateCal,
    formatDist,
    formatDuration,
    formatPace,
    formatSpeed,
    formatSplit500,
    friendlyDate,
    getAverageMetric,
    getCurrentMetric,
    getGpsTrackingConfig,
    getPaceColor,
    getPaceZone,
    haversine,
    makeId,
    normaliseDashboardGoals,
    normaliseIntervals,
    normalisePrefs,
    num,
    resolveActivity
} from "./cardio/cardioUtils";

let _MapView = null;
let _Polyline = null;
let _Marker = null;
function lazyLoadMaps() {
  if (!_MapView) {
    try {
      const maps = require("react-native-maps");
      _MapView = maps.default;
      _Polyline = maps.Polyline;
      _Marker = maps.Marker;
    } catch {
      _MapView = null;
      _Polyline = null;
      _Marker = null;
    }
  }
  return { MapView: _MapView, Polyline: _Polyline, Marker: _Marker };
}

function SafeMapView({ style, region, coordinates, pointerEvents = "auto", liteMode = false, showUserLocation = false, emptyText = "Map unavailable", styles }) {
  const { MapView: MV, Polyline: PL, Marker: MK } = lazyLoadMaps();
  const usable = Array.isArray(coordinates) ? coordinates.filter((p) => p?.latitude && p?.longitude) : [];
  if (!MV) {
    return (
      <View style={[style, styles.mapFallback]}>
        <Text style={styles.mapFallbackText}>{emptyText}</Text>
      </View>
    );
  }
  return (
    <MV
      style={style}
      region={region}
      pointerEvents={pointerEvents}
      liteMode={liteMode}
      scrollEnabled={false}
      rotateEnabled={false}
      pitchEnabled={false}
      toolbarEnabled={false}
      showsUserLocation={showUserLocation}
      followsUserLocation={showUserLocation}
      showsMyLocationButton={false}
    >
      {usable.length >= 2 ? <PL coordinates={usable} strokeColor={ACCENT} strokeWidth={4} /> : null}
      {usable.length === 1 && MK ? <MK coordinate={usable[0]} /> : null}
    </MV>
  );
}

const AUTO_PAUSE_THRESHOLD_MPS = 0.55; // ~2 km/h — below this → auto-pause candidate
const AUTO_PAUSE_READINGS = 5;          // consecutive slow GPS readings before pausing

function buildColoredSegments(route) {
  if (!Array.isArray(route) || route.length < 3) return [];
  const SEG = 6;
  const segments = [];
  for (let i = 0; i < route.length - 1; i += SEG) {
    const end = Math.min(i + SEG, route.length - 1);
    const slice = route.slice(i, end + 1);
    if (slice.length < 2) continue;
    const speeds = slice.map((p) => p.speed || 0).filter((s) => s > 0.1);
    const avg = speeds.length ? speeds.reduce((a, b) => a + b, 0) / speeds.length : 0;
    segments.push({
      coordinates: slice.map((p) => ({ latitude: p.latitude, longitude: p.longitude })),
      color: getPaceColor(avg),
    });
  }
  return segments;
}

function LiveMapView({ style, route, currentCoord, styles }) {
  const mapRef = useRef(null);
  const { MapView: MV, Polyline: PL } = lazyLoadMaps();

  const initialRegionRef = useRef(
    currentCoord?.latitude
      ? { latitude: currentCoord.latitude, longitude: currentCoord.longitude, latitudeDelta: 0.004, longitudeDelta: 0.004 }
      : { latitude: -39.6383, longitude: 176.8498, latitudeDelta: 0.05, longitudeDelta: 0.05 }
  );

  useEffect(() => {
    if (!mapRef.current || !currentCoord?.latitude) return;
    try {
      mapRef.current.animateToRegion(
        { latitude: currentCoord.latitude, longitude: currentCoord.longitude, latitudeDelta: 0.004, longitudeDelta: 0.004 },
        500
      );
    } catch {}
  }, [currentCoord?.latitude, currentCoord?.longitude]);

  if (!MV) {
    return (
      <View style={[style, styles.mapFallback]}>
        <Text style={styles.mapFallbackText}>Map unavailable</Text>
      </View>
    );
  }

  const usable = Array.isArray(route) ? route.filter((p) => p?.latitude && p?.longitude) : [];
  const segments = buildColoredSegments(usable);

  return (
    <MV
      ref={mapRef}
      style={style}
      initialRegion={initialRegionRef.current}
      scrollEnabled
      zoomEnabled
      showsUserLocation
      showsMyLocationButton={false}
      mapType="standard"
      pitchEnabled={false}
      toolbarEnabled={false}
    >
      {segments.length > 0
        ? segments.map((seg, i) => (
            <PL key={i} coordinates={seg.coordinates} strokeColor={seg.color} strokeWidth={4} lineCap="round" lineJoin="round" />
          ))
        : usable.length >= 2
        ? <PL coordinates={usable.map((p) => ({ latitude: p.latitude, longitude: p.longitude }))} strokeColor={ACCENT} strokeWidth={4} lineCap="round" lineJoin="round" />
        : null}
    </MV>
  );
}

function getRegionFromRoute(route) {
  const usable = (route || []).filter((p) => p?.latitude && p?.longitude);
  if (!usable.length) {
    return {
      latitude: -39.6383,
      longitude: 176.8498,
      latitudeDelta: 0.05,
      longitudeDelta: 0.05,
    };
  }
  const lats = usable.map((p) => p.latitude);
  const lngs = usable.map((p) => p.longitude);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  return {
    latitude: (minLat + maxLat) / 2,
    longitude: (minLng + maxLng) / 2,
    latitudeDelta: Math.max(0.01, (maxLat - minLat) * 1.6),
    longitudeDelta: Math.max(0.01, (maxLng - minLng) * 1.6),
  };
}

function compareToPrevious(session, history) {
  if (!session) return null;
  const previous = history.find((item) => item.id !== session.id && item.activityId === session.activityId);
  if (!previous) return null;
  const sessionPace = session.distanceM > 0 ? session.durationS / Math.max(1, session.distanceM / 1000) : null;
  const previousPace = previous.distanceM > 0 ? previous.durationS / Math.max(1, previous.distanceM / 1000) : null;
  return {
    previous,
    distanceDelta: Number(session.distanceM || 0) - Number(previous.distanceM || 0),
    timeDelta: Number(session.durationS || 0) - Number(previous.durationS || 0),
    paceDelta: sessionPace && previousPace ? sessionPace - previousPace : null,
  };
}

function describeGpsSignal({ isGPS, hasFix, accuracy, status, staleSec = 0, backgroundTracking = false }) {
  if (!isGPS) return null;
  if (!hasFix || status === "searching") {
    return {
      color: AMBER,
      title: "Searching for GPS",
      body: "Move into open sky and let the signal settle before judging pace or distance.",
    };
  }
  if (status === "stale") {
    return {
      color: RED,
      title: "GPS paused",
      body: `No clean update for ${Math.max(1, staleSec)}s. Keep moving in open space and it should reconnect.`,
    };
  }
  if (status === "weak") {
    return {
      color: AMBER,
      title: "GPS weak",
      body: `Tracking is running, but accuracy is about ${Math.round(accuracy || 0)}m so pace may jump a little.`,
    };
  }
  return {
    color: GREEN,
    title: backgroundTracking ? "GPS locked • background on" : "GPS locked",
    body: `Accuracy ${Math.round(accuracy || 0)}m. Distance and pace are tracking live.`,
  };
}

function useSpeechQueue() {
  const queueRef = useRef([]);
  const speakingRef = useRef(false);

  const processQueue = useCallback(() => {
    if (speakingRef.current) return;
    const next = queueRef.current.shift();
    if (!next) return;
    speakingRef.current = true;
    try {
      Speech.speak(next, {
        language: "en-NZ",
        pitch: 1,
        rate: 0.96,
        onDone: () => {
          speakingRef.current = false;
          processQueue();
        },
        onStopped: () => {
          speakingRef.current = false;
          processQueue();
        },
        onError: () => {
          speakingRef.current = false;
          processQueue();
        },
      });
    } catch {
      speakingRef.current = false;
    }
  }, []);

  const enqueue = useCallback((text) => {
    if (!text) return;
    queueRef.current.push(text);
    processQueue();
  }, [processQueue]);

  useEffect(() => () => {
    try {
      Speech.stop();
    } catch {
      // ignore
    }
  }, []);

  return enqueue;
}

function ActivityChip({ item, selected, onPress, styles }) {
  return (
    <TouchableOpacity style={[styles.activityChip, selected && styles.activityChipOn]} onPress={onPress} activeOpacity={0.9}>
      <View style={styles.activityChipTopRow}>
        <Text style={[styles.activityChipCode, selected && styles.activityChipCodeOn]}>{item.short}</Text>
        {selected ? <View style={styles.activityChipDot} /> : null}
      </View>
      <Text style={[styles.activityChipLabel, selected && styles.activityChipLabelOn]} numberOfLines={1}>{item.label}</Text>
    </TouchableOpacity>
  );
}

function MetricTile({ label, value, unit, color, styles }) {
  return (
    <View style={styles.metricTile}>
      <Text style={[styles.metricValue, { color }]}>{value}</Text>
      {!!unit && <Text style={styles.metricUnit}>{unit}</Text>}
      <Text style={styles.metricLabel}>{label}</Text>
    </View>
  );
}

function buildLiveMetricTiles({ activity, isGPS, intervalConfig, intervalState, cuePrefs, avgSpeed, curSpeed, elapsed, elevGain, distanceM, splits }) {
  const tiles = [];
  if (cuePrefs.displayAverageMetric) {
    tiles.push({
      label: "Average",
      value: isGPS ? getAverageMetric(activity, avgSpeed, elapsed, 0) : intervalConfig.enabled ? `${intervalState.round}/${intervalConfig.rounds}` : "Machine",
      unit: "",
      color: ACCENT,
    });
  }
  if (cuePrefs.displayCurrentMetric) {
    tiles.push({
      label: "Current",
      value: isGPS ? getCurrentMetric(activity, curSpeed || avgSpeed) : intervalConfig.enabled && intervalState.phase !== "complete" ? formatDuration(intervalState.remainingSec) : intervalState.phase === "complete" ? "DONE" : "--:--",
      unit: "",
      color: CYAN,
    });
  }
  if (cuePrefs.displayElevation) {
    tiles.push({ label: "Elevation", value: `+${Math.round(elevGain)}`, unit: "m", color: GREEN });
  }
  if (cuePrefs.displayCalories) {
    tiles.push({ label: "Calories", value: String(estimateCal(activity.id, distanceM, elapsed, 75, 0)), unit: "kcal", color: AMBER });
  }
  if (cuePrefs.displaySplitTable) {
    tiles.push({ label: "Splits", value: String(splits.length), unit: "total", color: PURPLE });
  }
  return tiles;
}

function buildSummaryMetricCards({ session, activity, summary, intervals, cuePrefs }) {
  const cards = [
    { label: "Duration", value: formatDuration(session.durationS || 0), color: TEXT },
  ];
  if (cuePrefs.displayAverageMetric) {
    cards.push({ label: "Average", value: summary.avgMetric, color: ACCENT });
  }
  if (cuePrefs.displayElevation) {
    cards.push({ label: "Elevation", value: `+${session.elevationGainM || 0}m`, color: GREEN });
  }
  if (cuePrefs.displayCalories) {
    cards.push({
      label: "Calories",
      value: String(session.calories || estimateCal(session.activityId, session.distanceM, session.durationS, 75, session.floors)),
      color: AMBER,
    });
  }
  if (intervals.enabled) cards.push({ label: "Rounds", value: String(intervals.rounds), color: PURPLE });
  if (session.hrBpm) cards.push({ label: "Heart rate", value: String(session.hrBpm), color: RED });
  return cards;
}

function WeeklyOverviewCard({ week, weeklyGoalMinutes, weeklyGoalOutdoorKm, weeklyGoalSessions, streakDays, styles }) {
  const minuteProgress = weeklyGoalMinutes > 0 ? Math.min(1, week.totals.time / (weeklyGoalMinutes * 60)) : 0;
  const outdoorProgress = weeklyGoalOutdoorKm > 0 ? Math.min(1, week.totals.outdoorDistance / (weeklyGoalOutdoorKm * 1000)) : 0;
  const sessionProgress = weeklyGoalSessions > 0 ? Math.min(1, week.totals.sessions / weeklyGoalSessions) : 0;
  const maxDistance = Math.max(1, ...week.days.map((d) => d.distance || 0));

  return (
    <View style={styles.sectionCard}>
      <View style={styles.sectionRowHeader}>
        <Text style={styles.sectionTitle}>Weekly goals</Text>
        <Text style={styles.sectionTiny}>{streakDays || 0} day streak</Text>
      </View>

      <View style={styles.goalRow}>
        <View style={styles.goalLineBlock}>
          <View style={styles.goalLineHeader}>
            <Text style={styles.goalLineLabel}>Cardio minutes</Text>
            <Text style={styles.goalLineValue}>{Math.round(week.totals.time / 60)} / {weeklyGoalMinutes}</Text>
          </View>
          <View style={styles.goalBarTrack}><View style={[styles.goalBarFill, { width: `${Math.max(6, minuteProgress * 100)}%` }]} /></View>
        </View>

        <View style={styles.goalLineBlock}>
          <View style={styles.goalLineHeader}>
            <Text style={styles.goalLineLabel}>Outdoor distance</Text>
            <Text style={styles.goalLineValue}>{distKm(week.totals.outdoorDistance)} / {weeklyGoalOutdoorKm.toFixed(0)} km</Text>
          </View>
          <View style={styles.goalBarTrack}><View style={[styles.goalBarFillAlt, { width: `${Math.max(6, outdoorProgress * 100)}%` }]} /></View>
        </View>
      </View>

      <View style={styles.goalMetaRow}>
        <View style={styles.goalMetaCard}>
          <Text style={styles.goalMetaValue}>{week.totals.sessions}</Text>
          <Text style={styles.goalMetaLabel}>sessions</Text>
        </View>
        <View style={styles.goalMetaCard}>
          <Text style={styles.goalMetaValue}>{weeklyGoalSessions}</Text>
          <Text style={styles.goalMetaLabel}>goal</Text>
        </View>
        <View style={styles.goalMetaCardLast}>
          <Text style={styles.goalMetaValue}>{Math.round(sessionProgress * 100)}%</Text>
          <Text style={styles.goalMetaLabel}>done</Text>
        </View>
      </View>

      <View style={styles.weekBarsWrap}>
        {week.days.map((day) => {
          const height = day.distance > 0 ? Math.max(10, (day.distance / maxDistance) * 58) : 8;
          return (
            <View key={day.key} style={styles.weekBarCol}>
              <View style={styles.weekBarTrack}>
                <View style={[styles.weekBarFill, { height }, day.isToday && styles.weekBarFillToday, day.entries.length === 0 && styles.weekBarFillRest]} />
              </View>
              <Text style={[styles.weekBarLabel, day.isToday && styles.weekBarLabelToday]}>{day.label}</Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

function ProgressChart({ series, mode, onChangeMode, styles }) {
  const max = Math.max(1, ...series.map((item) => item.value || 0));
  const tabs = [
    { key: "time", label: "Time" },
    { key: "distance", label: "Distance" },
    { key: "sessions", label: "Sessions" },
  ];

  return (
    <View style={styles.sectionCard}>
      <View style={styles.sectionRowHeader}>
        <Text style={styles.sectionTitle}>Trend</Text>
        <View style={styles.chartTabsWrap}>
          {tabs.map((tab) => {
            const active = tab.key === mode;
            return (
              <TouchableOpacity key={tab.key} style={[styles.chartTab, active && styles.chartTabOn]} onPress={() => onChangeMode(tab.key)}>
                <Text style={[styles.chartTabText, active && styles.chartTabTextOn]}>{tab.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
      <View style={styles.chartWrap}>
        {series.map((item) => {
          const height = Math.max(8, ((item.value || 0) / max) * 120);
          return (
            <View key={item.label} style={styles.chartCol}>
              <Text style={styles.chartValue}>{item.formatted}</Text>
              <View style={[styles.chartBar, { height }]} />
              <Text style={styles.chartLabel}>{item.label}</Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

function LastSessionSpotlight({ session, history, onOpen, styles }) {
  if (!session) return null;
  const activity = resolveActivity(session.activityId);
  const compare = compareToPrevious(session, history);
  const region = getRegionFromRoute(session.route || []);
  return (
    <View style={styles.sectionCard}>
      <View style={styles.sectionRowHeader}>
        <Text style={styles.sectionTitle}>Last session</Text>
        <Text style={styles.sectionTiny}>{friendlyDate(session.startedAt)}</Text>
      </View>
      <View style={styles.lastSessionTop}>
        <View style={styles.lastSessionBadge}><Text style={styles.lastSessionBadgeText}>{activity.short}</Text></View>
        <View style={{ flex: 1 }}>
          <Text style={styles.lastSessionTitle}>{activity.label}</Text>
          <Text style={styles.lastSessionMeta}>{distKm(session.distanceM || 0)} km • {formatDuration(session.durationS || 0)} • {getAverageMetric(activity, session.avgSpeedMps || 0, session.durationS || 0, session.floors || 0)}</Text>
        </View>
      </View>
      <SafeMapView style={styles.spotlightMap} region={region} coordinates={session.route} pointerEvents="none" liteMode emptyText="No route captured for this session" styles={styles} />
      {compare ? (
        <View style={styles.compareCard}>
          <Text style={styles.compareText}>
            Compared with your previous {activity.label.toLowerCase()}, distance {compare.distanceDelta >= 0 ? "up" : "down"} {distKm(Math.abs(compare.distanceDelta || 0))} km{compare.paceDelta != null ? ` and pace ${compare.paceDelta < 0 ? "faster" : "slower"} by ${formatDuration(Math.abs(compare.paceDelta || 0))}/km` : ""}.
          </Text>
        </View>
      ) : null}
      <TouchableOpacity style={styles.secondaryWideBtn} onPress={onOpen}>
        <Text style={styles.secondaryWideBtnText}>View full details</Text>
      </TouchableOpacity>
    </View>
  );
}

function BestEffortsRow({ efforts, styles }) {
  return (
    <View style={styles.sectionCard}>
      <View style={styles.sectionRowHeader}>
        <Text style={styles.sectionTitle}>Best efforts</Text>
        <Text style={styles.sectionTiny}>Auto-updating</Text>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingRight: 4 }}>
        {efforts.map((effort) => (
          <View key={effort.label} style={styles.effortCard}>
            <Text style={styles.effortLabel}>{effort.label}</Text>
            <Text style={styles.effortValue}>{effort.value}</Text>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

function HistoryCard({ entry, onPress, styles }) {
  const summary = buildActivitySummary(entry);
  return (
    <TouchableOpacity style={styles.historyCard} onPress={onPress} activeOpacity={0.88}>
      <View style={styles.historyLeft}>
        <View style={styles.historyBadge}><Text style={styles.historyBadgeText}>{summary.short}</Text></View>
        <View style={{ flex: 1 }}>
          <Text style={styles.historyTitle}>{summary.label}</Text>
          <Text style={styles.historyDate}>{friendlyDate(entry.startedAt)}</Text>
        </View>
      </View>
      <View style={styles.historyRight}>
        <Text style={styles.historyValue}>{summary.quantityShort}</Text>
        <Text style={styles.historyMeta}>{formatDuration(entry.durationS || 0)} • {summary.avgMetric}</Text>
      </View>
    </TouchableOpacity>
  );
}

function CoachInsightCard({ text, onOpenAI, styles }) {
  return (
    <View style={styles.sectionCard}>
      <View style={styles.sectionRowHeader}>
        <Text style={styles.sectionTitle}>Coach insight</Text>
        <Text style={styles.sectionTiny}>Kirox AI</Text>
      </View>
      <Text style={styles.coachText}>{text}</Text>
      <TouchableOpacity style={styles.secondaryWideBtn} onPress={onOpenAI}>
        <Text style={styles.secondaryWideBtnText}>Ask Kirox AI</Text>
      </TouchableOpacity>
    </View>
  );
}

function CueCard({ cue, latest = false, styles }) {
  return (
    <View style={[styles.cueCard, latest && styles.cueCardLatest, cue.color ? { borderColor: `${cue.color}66` } : null]}>
      <View style={styles.cueCardHead}>
        <Text style={[styles.cueCardTag, cue.color ? { color: cue.color } : null]}>{cue.tag || "Cue"}</Text>
        <Text style={styles.cueCardTime}>{cue.timeLabel || ""}</Text>
      </View>
      <Text style={styles.cueCardTitle}>{cue.title}</Text>
      <Text style={styles.cueCardBody}>{cue.body}</Text>
    </View>
  );
}

function ToggleRow({ label, value, onPress, hint, styles }) {
  return (
    <TouchableOpacity style={styles.toggleRow} onPress={onPress} activeOpacity={0.88}>
      <View style={styles.toggleTextWrap}>
        <Text style={styles.toggleLabel}>{label}</Text>
        {!!hint && <Text style={styles.toggleHint}>{hint}</Text>}
      </View>
      <View style={[styles.togglePill, value && styles.togglePillOn]}>
        <View style={[styles.toggleKnob, value && styles.toggleKnobOn]} />
      </View>
    </TouchableOpacity>
  );
}

function OptionRow({ title, options, value, onChange, styles }) {
  return (
    <View style={styles.optionBlock}>
      <Text style={styles.optionTitle}>{title}</Text>
      <View style={styles.optionWrap}>
        {options.map((opt) => {
          const active = value === opt.value;
          return (
            <TouchableOpacity key={`${title}_${opt.value}`} style={[styles.optionChip, active && styles.optionChipOn]} onPress={() => onChange(opt.value)}>
              <Text style={[styles.optionChipText, active && styles.optionChipTextOn]}>{opt.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

function SetupModal({ visible, prefs, intervals, dashboardGoals, onClose, onSave, styles }) {
  const [draftPrefs, setDraftPrefs] = useState(normalisePrefs(prefs));
  const [draftIntervals, setDraftIntervals] = useState(normaliseIntervals(intervals));
  const [draftGoals, setDraftGoals] = useState(normaliseDashboardGoals(dashboardGoals));

  useEffect(() => {
    if (visible) {
      setDraftPrefs(normalisePrefs(prefs));
      setDraftIntervals(normaliseIntervals(intervals));
      setDraftGoals(normaliseDashboardGoals(dashboardGoals));
    }
  }, [visible, prefs, intervals, dashboardGoals]);

  const togglePref = (key) => setDraftPrefs((prev) => ({ ...prev, [key]: !prev[key] }));

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.modalOverlayCenter}>
        <View style={styles.settingsCard}>
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 22, paddingBottom: 12 }}>
            <Text style={styles.settingsTitle}>Cardio setup</Text>
            <Text style={styles.settingsSub}>Tune live cues and set the weekly targets you actually want Kirox to track.</Text>

            <Text style={styles.settingsSectionTitle}>Weekly targets</Text>
            <View style={styles.goalInputsRow}>
              <View style={styles.goalInputWrap}>
                <Text style={styles.goalInputLabel}>Minutes</Text>
                <TextInput style={styles.goalInput} value={String(draftGoals.weeklyGoalMinutes)} onChangeText={(v) => setDraftGoals((prev) => ({ ...prev, weeklyGoalMinutes: num(v, prev.weeklyGoalMinutes) }))} keyboardType="numeric" placeholder="90" placeholderTextColor={MUTED} />
              </View>
              <View style={styles.goalInputWrap}>
                <Text style={styles.goalInputLabel}>Outdoor km</Text>
                <TextInput style={styles.goalInput} value={String(draftGoals.weeklyGoalOutdoorKm)} onChangeText={(v) => setDraftGoals((prev) => ({ ...prev, weeklyGoalOutdoorKm: num(v, prev.weeklyGoalOutdoorKm) }))} keyboardType="numeric" placeholder="12" placeholderTextColor={MUTED} />
              </View>
              <View style={styles.goalInputWrap}>
                <Text style={styles.goalInputLabel}>Sessions</Text>
                <TextInput style={styles.goalInput} value={String(draftGoals.weeklyGoalSessions)} onChangeText={(v) => setDraftGoals((prev) => ({ ...prev, weeklyGoalSessions: num(v, prev.weeklyGoalSessions) }))} keyboardType="numeric" placeholder="3" placeholderTextColor={MUTED} />
              </View>
            </View>

            <Text style={styles.settingsSectionTitle}>Live cues</Text>
            <OptionRow styles={styles} title="Distance cue" value={draftPrefs.distanceCueMeters} onChange={(v) => setDraftPrefs((prev) => ({ ...prev, distanceCueMeters: v }))} options={[{ value: 0, label: "Off" }, { value: 250, label: "250m" }, { value: 500, label: "500m" }, { value: 1000, label: "1km" }, { value: 2000, label: "2km" }]} />
            <OptionRow styles={styles} title="Time cue" value={draftPrefs.timeCueSeconds} onChange={(v) => setDraftPrefs((prev) => ({ ...prev, timeCueSeconds: v }))} options={[{ value: 0, label: "Off" }, { value: 300, label: "5 min" }, { value: 600, label: "10 min" }, { value: 900, label: "15 min" }]} />

            <ToggleRow styles={styles} label="Audio cues" hint="Speak checkpoints and interval changes out loud" value={draftPrefs.audioCues} onPress={() => togglePref("audioCues")} />
            <ToggleRow styles={styles} label="Vibrate on cue" hint="Different pulse patterns for checkpoints and intervals" value={draftPrefs.vibrateOnCue} onPress={() => togglePref("vibrateOnCue")} />
            <ToggleRow styles={styles} label="Show cue feed" hint="Keep recent cue cards visible during a session" value={draftPrefs.showCueFeed} onPress={() => togglePref("showCueFeed")} />
            <ToggleRow styles={styles} label="Include average metric in cues" hint="Read out average pace, speed, or split during checkpoints" value={draftPrefs.includeAverageMetric} onPress={() => togglePref("includeAverageMetric")} />
            <ToggleRow styles={styles} label="Include current metric in cues" hint="Read out your live pace, speed, or split during checkpoints" value={draftPrefs.includeCurrentMetric} onPress={() => togglePref("includeCurrentMetric")} />
            <ToggleRow styles={styles} label="Include calories in cues" hint="Call out estimated calories in cue cards" value={draftPrefs.includeCalories} onPress={() => togglePref("includeCalories")} />

            <Text style={styles.settingsSectionTitle}>Track on screen</Text>
            <Text style={styles.settingsSectionHint}>Distance stays pinned at the top. Pick the extra things you want Kirox to show and keep in the session summary.</Text>
            <ToggleRow styles={styles} label="Live map" hint="Show your route or current location while training" value={draftPrefs.displayLiveMap} onPress={() => togglePref("displayLiveMap")} />
            <ToggleRow styles={styles} label="Average pace / speed" hint="Keep your average pace or speed visible in the stat tiles" value={draftPrefs.displayAverageMetric} onPress={() => togglePref("displayAverageMetric")} />
            <ToggleRow styles={styles} label="Current pace / speed" hint="Show your live pace or speed as a stat tile" value={draftPrefs.displayCurrentMetric} onPress={() => togglePref("displayCurrentMetric")} />
            <ToggleRow styles={styles} label="Split times" hint="Show split count and full split table when cues are enabled" value={draftPrefs.displaySplitTable} onPress={() => togglePref("displaySplitTable")} />
            <ToggleRow styles={styles} label="Elevation" hint="Track and display climbing during outdoor sessions" value={draftPrefs.displayElevation} onPress={() => togglePref("displayElevation")} />
            <ToggleRow styles={styles} label="Calories" hint="Show estimated energy burn in the stat tiles and summary" value={draftPrefs.displayCalories} onPress={() => togglePref("displayCalories")} />

            <Text style={styles.settingsSectionTitle}>Intervals</Text>
            <ToggleRow styles={styles} label="Enable interval mode" hint="Simple work/rest blocks for treadmill, rower, or outdoor repeats" value={draftIntervals.enabled} onPress={() => setDraftIntervals((prev) => ({ ...prev, enabled: !prev.enabled }))} />

            {draftIntervals.enabled ? (
              <>
                <OptionRow styles={styles} title="Rounds" value={draftIntervals.rounds} onChange={(v) => setDraftIntervals((prev) => ({ ...prev, rounds: v }))} options={[{ value: 4, label: "4" }, { value: 6, label: "6" }, { value: 8, label: "8" }, { value: 10, label: "10" }, { value: 12, label: "12" }]} />
                <OptionRow styles={styles} title="Work" value={draftIntervals.workSec} onChange={(v) => setDraftIntervals((prev) => ({ ...prev, workSec: v }))} options={[{ value: 30, label: "30s" }, { value: 45, label: "45s" }, { value: 60, label: "60s" }, { value: 90, label: "90s" }, { value: 120, label: "120s" }]} />
                <OptionRow styles={styles} title="Rest" value={draftIntervals.restSec} onChange={(v) => setDraftIntervals((prev) => ({ ...prev, restSec: v }))} options={[{ value: 0, label: "0s" }, { value: 15, label: "15s" }, { value: 30, label: "30s" }, { value: 45, label: "45s" }, { value: 60, label: "60s" }, { value: 90, label: "90s" }]} />
              </>
            ) : null}
          </ScrollView>

          <View style={styles.settingsActionRow}>
            <TouchableOpacity style={styles.modalGhostBtn} onPress={onClose}><Text style={styles.modalGhostBtnText}>Cancel</Text></TouchableOpacity>
            <TouchableOpacity style={styles.modalPrimaryBtn} onPress={() => onSave(normalisePrefs(draftPrefs), normaliseIntervals(draftIntervals), normaliseDashboardGoals(draftGoals))}><Text style={styles.modalPrimaryBtnText}>Save</Text></TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function IndoorFinishSheet({ visible, activity, elapsed, hrInput, onClose, onSave, styles }) {
  const [distanceKm, setDistanceKm] = useState("");
  const [distanceM, setDistanceM] = useState("");
  const [floors, setFloors] = useState("");
  const [calories, setCalories] = useState("");
  const [incline, setIncline] = useState("");
  const [level, setLevel] = useState("");
  const [notes, setNotes] = useState("");
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState("");

  useEffect(() => {
    if (visible) {
      setDistanceKm("");
      setDistanceM("");
      setFloors("");
      setCalories("");
      setIncline("");
      setLevel("");
      setNotes("");
      setScanError("");
    }
  }, [visible, activity?.id]);

  const derivedDistanceM = activity.id === "treadmill" || activity.id === "other"
    ? Math.max(0, num(distanceKm) * 1000)
    : activity.id === "rower" || activity.id === "skierg"
    ? Math.max(0, num(distanceM))
    : 0;

  const derivedAvgSpeed = computeAvgSpeed(derivedDistanceM, elapsed);

  const handleScanDisplay = async () => {
    try {
      setScanError("");
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        setScanError("Camera permission required to scan display.");
        return;
      }
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: "images",
        quality: 0.85,
        base64: true,
      });
      if (result.canceled || !result.assets?.[0]?.base64) return;
      setScanning(true);
      const asset = result.assets[0];
      const mimeType = asset.mimeType || "image/jpeg";
      const data = await scanMachineDisplay({ base64: asset.base64, mimeType, activityId: activity.id });
      if (data.distanceKm) setDistanceKm(data.distanceKm);
      if (data.distanceM) setDistanceM(data.distanceM);
      if (data.calories) setCalories(data.calories);
      if (data.floors) setFloors(data.floors);
      if (data.incline) setIncline(data.incline);
      if (data.level) setLevel(data.level);
      if (data.notes) setNotes(data.notes);
    } catch (e) {
      setScanError("Could not read display. Enter manually.");
    } finally {
      setScanning(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalOverlayCenter}>
        <ScrollView style={styles.finishCard} showsVerticalScrollIndicator={false}>
          <Text style={styles.settingsTitle}>Enter machine results</Text>
          <Text style={styles.settingsSub}>Finish the timer, then enter the machine console numbers.</Text>

          <View style={styles.settingsMiniCardInline}>
            <Text style={styles.settingsMiniTitle}>Session time</Text>
            <Text style={styles.settingsMiniBody}>{formatDuration(elapsed)}</Text>
          </View>

          <TouchableOpacity style={styles.scanDisplayBtn} onPress={handleScanDisplay} disabled={scanning}>
            {scanning
              ? <ActivityIndicator color={ACCENT} size="small" />
              : <Text style={styles.scanDisplayBtnText}>📷  Scan machine display</Text>}
          </TouchableOpacity>
          {scanError ? <Text style={styles.scanErrorText}>{scanError}</Text> : null}

          {(activity.id === "treadmill" || activity.id === "other") && <TextInput style={styles.formInput} value={distanceKm} onChangeText={setDistanceKm} keyboardType="decimal-pad" placeholder="Distance (km)" placeholderTextColor={MUTED} />}
          {(activity.id === "rower" || activity.id === "skierg") && <TextInput style={styles.formInput} value={distanceM} onChangeText={setDistanceM} keyboardType="numeric" placeholder="Distance (m)" placeholderTextColor={MUTED} />}
          {activity.id === "stair" && (
            <>
              <TextInput style={styles.formInput} value={floors} onChangeText={setFloors} keyboardType="numeric" placeholder="Floors" placeholderTextColor={MUTED} />
              <TextInput style={styles.formInput} value={level} onChangeText={setLevel} placeholder="Level / resistance" placeholderTextColor={MUTED} />
            </>
          )}
          {activity.id === "treadmill" && <TextInput style={styles.formInput} value={incline} onChangeText={setIncline} keyboardType="decimal-pad" placeholder="Incline (optional)" placeholderTextColor={MUTED} />}
          <TextInput style={styles.formInput} value={calories} onChangeText={setCalories} keyboardType="numeric" placeholder="Calories (optional)" placeholderTextColor={MUTED} />

          {derivedDistanceM > 0 ? (
            <View style={styles.settingsMiniCardInline}>
              <Text style={styles.settingsMiniTitle}>Derived average</Text>
              <Text style={styles.settingsMiniBody}>{activity.display === "split500" ? `${formatSplit500(derivedAvgSpeed)}/500m` : activity.display === "speed" ? `${formatSpeed(derivedAvgSpeed)} km/h` : `${formatPace(derivedAvgSpeed)}/km`}</Text>
            </View>
          ) : null}

          <TextInput style={[styles.formInput, styles.formInputLarge]} value={notes} onChangeText={setNotes} multiline placeholder="Notes (optional)" placeholderTextColor={MUTED} />

          <View style={styles.settingsActionRow}>
            <TouchableOpacity style={styles.modalGhostBtn} onPress={onClose}><Text style={styles.modalGhostBtnText}>Cancel</Text></TouchableOpacity>
            <TouchableOpacity
              style={styles.modalPrimaryBtn}
              onPress={() => onSave({
                durationS: elapsed,
                distanceM: derivedDistanceM,
                floors: Math.max(0, Math.round(num(floors))),
                calories: Math.max(0, Math.round(num(calories))),
                incline: cleanText(incline),
                level: cleanText(level),
                notes: cleanText(notes),
                hrBpm: hrInput ? parseInt(hrInput, 10) : null,
              })}
            >
              <Text style={styles.modalPrimaryBtnText}>Save session</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

function ResumePromptModal({ visible, activity, elapsed, distanceM, onResume, onDiscard, onClose, styles }) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.modalOverlayCenter}>
        <View style={styles.resumeModalCard}>
          <Text style={styles.settingsTitle}>Active session found</Text>
          <Text style={styles.settingsSub}>It looks like a {resolveActivity(activity).label.toLowerCase()} session was still active.</Text>
          <View style={styles.resumeSummaryRow}>
            <View style={styles.resumeSummaryTile}><Text style={styles.resumeSummaryValue}>{formatDuration(elapsed)}</Text><Text style={styles.resumeSummaryLabel}>elapsed</Text></View>
            <View style={styles.resumeSummaryTile}><Text style={styles.resumeSummaryValue}>{distKm(distanceM)}</Text><Text style={styles.resumeSummaryLabel}>km</Text></View>
          </View>
          <View style={styles.settingsActionRow}>
            <TouchableOpacity style={styles.modalGhostBtn} onPress={onDiscard}><Text style={styles.modalGhostBtnText}>Discard</Text></TouchableOpacity>
            <TouchableOpacity style={styles.modalPrimaryBtn} onPress={onResume}><Text style={styles.modalPrimaryBtnText}>Resume</Text></TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function OutdoorFinishSheet({ visible, stats, activity, onClose, onSave, styles }) {
  const [notes, setNotes] = useState("");
  useEffect(() => { if (visible) setNotes(""); }, [visible]);
  if (!stats) return null;
  const act = activity || {};
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalOverlayCenter}>
        <View style={styles.finishCard}>
          <Text style={styles.settingsTitle}>Save {act.label || "activity"}</Text>
          <Text style={styles.settingsSub}>Review your session and add notes before saving.</Text>
          <View style={styles.resumeSummaryRow}>
            <View style={styles.resumeSummaryTile}>
              <Text style={styles.resumeSummaryValue}>{formatDist(stats.distanceM || 0)}</Text>
              <Text style={styles.resumeSummaryLabel}>Distance</Text>
            </View>
            <View style={styles.resumeSummaryTile}>
              <Text style={styles.resumeSummaryValue}>{formatDuration(stats.durationS || 0)}</Text>
              <Text style={styles.resumeSummaryLabel}>Time</Text>
            </View>
            <View style={[styles.resumeSummaryTile, { marginRight: 0 }]}>
              <Text style={[styles.resumeSummaryValue, { fontSize: 14 }]}>
                {stats.avgSpeedMps > 0
                  ? act.display === "speed"
                    ? `${formatSpeed(stats.avgSpeedMps)} km/h`
                    : `${formatPace(stats.avgSpeedMps)}/km`
                  : "--"}
              </Text>
              <Text style={styles.resumeSummaryLabel}>{act.display === "speed" ? "Avg speed" : "Avg pace"}</Text>
            </View>
          </View>
          {(stats.elevationGainM || 0) > 0 && (
            <View style={[styles.settingsMiniCardInline, { marginBottom: 12 }]}>
              <Text style={styles.settingsMiniTitle}>Elevation gain</Text>
              <Text style={styles.settingsMiniBody}>+{stats.elevationGainM}m</Text>
            </View>
          )}
          <TextInput
            style={[styles.formInput, styles.formInputLarge]}
            value={notes}
            onChangeText={setNotes}
            multiline
            placeholder="Notes (optional)…"
            placeholderTextColor={MUTED}
          />
          <View style={styles.settingsActionRow}>
            <TouchableOpacity style={styles.modalGhostBtn} onPress={onClose}>
              <Text style={styles.modalGhostBtnText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.modalPrimaryBtn} onPress={() => onSave(notes)}>
              <Text style={styles.modalPrimaryBtnText}>Save</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function PaceChartRow({ splits, activity, styles }) {
  if (!Array.isArray(splits) || splits.length < 2) return null;
  if (activity.display !== "pace" && activity.display !== "speed") return null;
  const maxSpeed = Math.max(...splits.map((s) => s.avgSpeedMps || 0));
  if (!maxSpeed) return null;
  return (
    <View style={styles.sectionCard}>
      <View style={styles.sectionRowHeader}>
        <Text style={styles.sectionTitle}>{activity.display === "speed" ? "Speed by km" : "Pace by km"}</Text>
        <Text style={styles.sectionTiny}>{splits.length} splits</Text>
      </View>
      <View style={styles.paceChartWrap}>
        {splits.map((sp, i) => {
          const pct = maxSpeed > 0 ? Math.max(0.08, (sp.avgSpeedMps || 0) / maxSpeed) : 0.08;
          const color = getPaceColor(sp.avgSpeedMps || 0);
          const label = activity.display === "speed" ? formatSpeed(sp.avgSpeedMps) : formatPace(sp.avgSpeedMps);
          return (
            <View key={i} style={styles.paceChartCol}>
              <Text style={[styles.paceChartVal, { color }]}>{label}</Text>
              <View style={styles.paceChartBarTrack}>
                <View style={[styles.paceChartBar, { height: `${Math.round(pct * 100)}%`, backgroundColor: color }]} />
              </View>
              <Text style={styles.paceChartLabel}>{distKm(sp.markMeters)}</Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

function ActiveSession({ activity, prefs, intervals, dashboardGoals, resumeData, onSavePrefs, onFinish, onDiscard, styles }) {
  const gpsConfig = useMemo(() => getGpsTrackingConfig(activity.id), [activity.id]);

  const isGPS = activity.mode === "gps";
  const enqueueSpeech = useSpeechQueue();
  const sessionStartMsRef = useRef(resumeData?.startedAtMs || Date.now());
  const pausedAccumMsRef = useRef(resumeData?.pausedAccumMs || 0);
  const pauseStartMsRef = useRef(resumeData?.pauseStartMs || null);
  const pausedRef = useRef(Boolean(resumeData?.isPaused));
  const timerRef = useRef(null);
  const gpsRef = useRef(null);
  const lastCoordsRef = useRef(resumeData?.lastCoords || null);
  const lastGpsUpdateAtRef = useRef(resumeData?.lastCoords?.timestamp || null);
  const lastAltRef = useRef(resumeData?.lastAlt ?? null);
  const elapsedRef = useRef(resumeData?.elapsed || 0);
  const speedBufRef = useRef([]);
  const altBufRef = useRef([]);
  const lastPersistSecondRef = useRef(-1);
  const backgroundTrackingRef = useRef(Boolean(resumeData?.backgroundTracking));
  const lastDistanceMarkRef = useRef(resumeData?.lastDistanceMark || 0);
  const lastTimeMarkRef = useRef(resumeData?.lastTimeMark || 0);
  const nextDistanceCueRef = useRef(0);
  const nextTimeCueRef = useRef(0);
  const intervalStateRef = useRef(null);
  const snapshotRef = useRef({});

  const [elapsed, setElapsed] = useState(resumeData?.elapsed || 0);
  const [distanceM, setDistanceM] = useState(resumeData?.distanceM || 0);
  const [curSpeed, setCurSpeed] = useState(resumeData?.curSpeed || 0);
  const [avgSpeed, setAvgSpeed] = useState(resumeData?.avgSpeed || 0);
  const [elevGain, setElevGain] = useState(resumeData?.elevGain || 0);
  const [paused, setPaused] = useState(Boolean(resumeData?.isPaused));
  const [hrInput, setHrInput] = useState(resumeData?.hrInput || "");
  const [splits, setSplits] = useState(Array.isArray(resumeData?.splits) ? resumeData.splits : []);
  const [route, setRoute] = useState(Array.isArray(resumeData?.route) ? resumeData.route : []);
  const [gpsStatus, setGpsStatus] = useState(isGPS ? (resumeData?.lastCoords ? "locked" : "searching") : "idle");
  const [gpsAccuracy, setGpsAccuracy] = useState(Number(resumeData?.lastCoords?.accuracy || 0));
  const [gpsHasFix, setGpsHasFix] = useState(Boolean(resumeData?.lastCoords?.latitude && resumeData?.lastCoords?.longitude));
  const [autoPaused, setAutoPaused] = useState(false);
  const [currentCoord, setCurrentCoord] = useState(resumeData?.lastCoords || null);
  const [showOutdoorFinish, setShowOutdoorFinish] = useState(false);
  const [outdoorFinishStats, setOutdoorFinishStats] = useState(null);
  const slowReadingsRef = useRef(0);
  const autoPausedRef = useRef(false);

  const [showSetup, setShowSetup] = useState(false);
  const [showFinishSheet, setShowFinishSheet] = useState(false);
  const [cuePrefs, setCuePrefs] = useState(normalisePrefs(resumeData?.cuePrefs || prefs));
  const [intervalConfig, setIntervalConfig] = useState(normaliseIntervals(resumeData?.intervalConfig || intervals));
  const [cueFeed, setCueFeed] = useState(Array.isArray(resumeData?.cueFeed) ? resumeData.cueFeed : []);
  const [latestCue, setLatestCue] = useState(null);
  const [intervalState, setIntervalState] = useState(resumeData?.intervalState || {
    phase: "work",
    round: 1,
    remainingSec: normaliseIntervals(resumeData?.intervalConfig || intervals).workSec,
    completed: false,
  });

  intervalStateRef.current = intervalState;
  snapshotRef.current = { distanceM, curSpeed, avgSpeed, elevGain, hrInput, splits, route, cuePrefs, intervalConfig, cueFeed, intervalState };

  useEffect(() => {
    const distanceInterval = Number(cuePrefs.distanceCueMeters || 0);
    if (distanceInterval) {
      const completed = Math.floor((resumeData?.distanceM || 0) / distanceInterval);
      lastDistanceMarkRef.current = resumeData?.lastDistanceMark ?? completed * distanceInterval;
      nextDistanceCueRef.current = lastDistanceMarkRef.current + distanceInterval;
    } else {
      lastDistanceMarkRef.current = 0;
      nextDistanceCueRef.current = 0;
    }
    const timeInterval = Number(cuePrefs.timeCueSeconds || 0);
    if (timeInterval) {
      const completed = Math.floor((resumeData?.elapsed || 0) / timeInterval);
      lastTimeMarkRef.current = resumeData?.lastTimeMark ?? completed * timeInterval;
      nextTimeCueRef.current = lastTimeMarkRef.current + timeInterval;
    } else {
      lastTimeMarkRef.current = 0;
      nextTimeCueRef.current = 0;
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!resumeData?.backgroundTracking || !isGPS) return;
    let mounted = true;
    (async () => {
      const bgRoute = await readBackgroundRoute();
      if (!mounted || !bgRoute.length) return;
      const combined = [...(resumeData.route || []), ...bgRoute]
        .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
      const merged = dedupeRoutePoints(dedupeByTimestamp(combined), gpsConfig.dedupeGap);
      setRoute(merged);
      setDistanceM((prev) => Math.max(prev, calculateRouteDistance(merged, { maxAccuracy: gpsConfig.maxAccuracy, minStep: gpsConfig.minStep, maxStep: gpsConfig.maxStep })));
      setElevGain((prev) => Math.max(prev, calculateRouteElevationGain(merged)));
      if (merged.length) {
        const latest = merged[merged.length - 1];
        lastGpsUpdateAtRef.current = latest?.timestamp || Date.now();
        setGpsHasFix(true);
        setGpsAccuracy(Number(latest?.accuracy || 0));
        setGpsStatus(Number(latest?.accuracy || 0) > gpsConfig.maxAccuracy * 0.75 ? "weak" : "locked");
      }
    })();
    return () => {
      mounted = false;
    };
  }, [gpsConfig.dedupeGap, gpsConfig.maxAccuracy, gpsConfig.maxStep, gpsConfig.minStep, isGPS, resumeData]);

  const vibrateForCue = useCallback((cue) => {
    if (!cuePrefs.vibrateOnCue) return;
    if (cue.vibrationPattern) {
      Vibration.vibrate(cue.vibrationPattern);
      return;
    }
    if (cue.tag === "Interval") {
      Vibration.vibrate([0, 240, 90, 240]);
    } else if (cue.tag === "Split") {
      Vibration.vibrate(180);
    } else {
      Vibration.vibrate(70);
    }
  }, [cuePrefs.vibrateOnCue]);

  const pushCue = useCallback((cue) => {
    const nextCue = { id: makeId("cue"), timeLabel: formatDuration(elapsedRef.current), ...cue };
    vibrateForCue(nextCue);
    if (cuePrefs.audioCues) enqueueSpeech(cue.voice || cue.title);
    setLatestCue(nextCue);
    setCueFeed((prev) => [nextCue, ...prev].slice(0, 8));
  }, [cuePrefs.audioCues, enqueueSpeech, vibrateForCue]);

  const persistSnapshot = useCallback((override = {}) => {
    const snap = snapshotRef.current;
    saveActiveSession({
      type: "cardio",
      activityId: activity.id,
      startedAtMs: sessionStartMsRef.current,
      pausedAccumMs: pausedAccumMsRef.current,
      pauseStartMs: pauseStartMsRef.current,
      isPaused: pausedRef.current,
      elapsed: elapsedRef.current,
      distanceM: snap.distanceM,
      curSpeed: snap.curSpeed,
      avgSpeed: snap.avgSpeed,
      elevGain: snap.elevGain,
      hrInput: snap.hrInput,
      splits: snap.splits,
      route: snap.route,
      cuePrefs: snap.cuePrefs,
      intervalConfig: snap.intervalConfig,
      cueFeed: snap.cueFeed,
      intervalState: snap.intervalState,
      lastCoords: lastCoordsRef.current,
      lastAlt: lastAltRef.current,
      lastDistanceMark: lastDistanceMarkRef.current,
      lastTimeMark: lastTimeMarkRef.current,
      backgroundTracking: backgroundTrackingRef.current,
      ...override,
    });
  }, [activity.id, isGPS, resumeData?.backgroundTracking]);

  const maybeTimeCues = useCallback((nextElapsed) => {
    const interval = Number(cuePrefs.timeCueSeconds || 0);
    if (!interval) return;
    while (nextTimeCueRef.current > 0 && nextElapsed >= nextTimeCueRef.current) {
      const checkpoint = nextTimeCueRef.current;
      const checkpointSpeed = computeAvgSpeed(snapshotRef.current.distanceM, checkpoint);
      const body = isGPS
        ? [
            snapshotRef.current.distanceM > 0 ? formatDist(snapshotRef.current.distanceM) : "",
            cuePrefs.includeAverageMetric ? `Avg ${getAverageMetric(activity, checkpointSpeed, checkpoint, 0)}` : "",
            cuePrefs.includeCurrentMetric ? `Now ${getCurrentMetric(activity, snapshotRef.current.curSpeed || checkpointSpeed)}` : "",
            cuePrefs.includeCalories ? `${estimateCal(activity.id, snapshotRef.current.distanceM, checkpoint, 75, 0)} kcal` : "",
          ].filter(Boolean).join(" • ")
        : [
            `Time ${formatDuration(checkpoint)}`,
            cuePrefs.includeCalories ? `${estimateCal(activity.id, 0, checkpoint, 75, 0)} kcal` : "",
          ].filter(Boolean).join(" • ");

      pushCue({
        tag: "Checkpoint",
        color: CYAN,
        title: `${Math.round(checkpoint / 60)} minute checkpoint`,
        body,
        voice: `${Math.round(checkpoint / 60)} minute checkpoint`,
      });
      nextTimeCueRef.current += interval;
      lastTimeMarkRef.current = checkpoint;
    }
  }, [activity, cuePrefs, isGPS, pushCue]);

  const maybeDistanceCues = useCallback((nextDistance, currentSpeed) => {
    const interval = Number(cuePrefs.distanceCueMeters || 0);
    if (!interval || !isGPS) return;
    while (nextDistanceCueRef.current > 0 && nextDistance >= nextDistanceCueRef.current) {
      const checkpoint = nextDistanceCueRef.current;
      const segmentDistance = checkpoint - lastDistanceMarkRef.current;
      const segmentDuration = Math.max(1, elapsedRef.current - lastTimeMarkRef.current);
      const splitSpeed = segmentDistance / segmentDuration;
      setSplits((prev) => [...prev, { markMeters: checkpoint, segmentDurationS: segmentDuration, avgSpeedMps: splitSpeed }]);
      pushCue({
        tag: "Split",
        color: ACCENT,
        title: `Split ${distKm(checkpoint)} km`,
        body: [
          getAverageMetric(activity, splitSpeed, segmentDuration, 0),
          cuePrefs.includeCalories ? `${estimateCal(activity.id, checkpoint, elapsedRef.current, 75, 0)} kcal` : "",
        ].filter(Boolean).join(" • "),
        voice: `${distKm(checkpoint)} kilometre split. ${getAverageMetric(activity, splitSpeed, segmentDuration, 0)}`,
      });
      lastDistanceMarkRef.current = checkpoint;
      lastTimeMarkRef.current = elapsedRef.current;
      nextDistanceCueRef.current += interval;
    }
  }, [activity, cuePrefs.distanceCueMeters, cuePrefs.includeCalories, isGPS, pushCue]);

  useEffect(() => {
    timerRef.current = setInterval(() => {
      if (pausedRef.current) return;
      const now = Date.now();
      const nextElapsed = Math.max(0, Math.round((now - sessionStartMsRef.current - pausedAccumMsRef.current) / 1000));
      elapsedRef.current = nextElapsed;
      setElapsed(nextElapsed);
      maybeTimeCues(nextElapsed);
      if (nextElapsed % 10 === 0 && nextElapsed !== lastPersistSecondRef.current) {
        lastPersistSecondRef.current = nextElapsed;
        persistSnapshot({ elapsed: nextElapsed });
      }

      if (intervalConfig.enabled && !intervalStateRef.current.completed) {
        const current = intervalStateRef.current;
        const nextRemaining = current.remainingSec - 1;
        if (nextRemaining > 0) {
          setIntervalState((prev) => ({ ...prev, remainingSec: nextRemaining }));
        } else if (current.phase === "work") {
          if (intervalConfig.restSec > 0) {
            pushCue({ tag: "Interval", color: AMBER, title: `Rest ${current.round}/${intervalConfig.rounds}`, body: `Work block complete. Rest for ${intervalConfig.restSec}s.`, voice: `Rest ${intervalConfig.restSec} seconds` });
            setIntervalState({ phase: "rest", round: current.round, remainingSec: intervalConfig.restSec, completed: false });
          } else if (current.round >= intervalConfig.rounds) {
            pushCue({ tag: "Interval", color: GREEN, title: "Intervals complete", body: "All work rounds completed.", voice: "Intervals complete" });
            setIntervalState({ phase: "complete", round: current.round, remainingSec: 0, completed: true });
          } else {
            pushCue({ tag: "Interval", color: GREEN, title: `Work ${current.round + 1}/${intervalConfig.rounds}`, body: "Next work block started.", voice: `Round ${current.round + 1}` });
            setIntervalState({ phase: "work", round: current.round + 1, remainingSec: intervalConfig.workSec, completed: false });
          }
        } else if (current.round >= intervalConfig.rounds) {
          pushCue({ tag: "Interval", color: GREEN, title: "Intervals complete", body: "All rounds completed.", voice: "Intervals complete" });
          setIntervalState({ phase: "complete", round: current.round, remainingSec: 0, completed: true });
        } else {
          pushCue({ tag: "Interval", color: GREEN, title: `Work ${current.round + 1}/${intervalConfig.rounds}`, body: "Rest over. Go again.", voice: `Round ${current.round + 1}` });
          setIntervalState({ phase: "work", round: current.round + 1, remainingSec: intervalConfig.workSec, completed: false });
        }
      }
    }, 1000);

    return () => clearInterval(timerRef.current);
  }, [intervalConfig, maybeTimeCues, persistSnapshot, pushCue]);

  useEffect(() => {
    if (!isGPS) return undefined;
    const id = setInterval(() => {
      if (pausedRef.current) return;
      if (!lastGpsUpdateAtRef.current) {
        setGpsStatus("searching");
        return;
      }
      const ageMs = Date.now() - lastGpsUpdateAtRef.current;
      if (ageMs > gpsConfig.staleAfterMs) {
        setGpsStatus((prev) => (prev === "locked" || prev === "weak" ? "stale" : prev));
      }
    }, 2000);
    return () => clearInterval(id);
  }, [gpsConfig.staleAfterMs, isGPS]);

  useEffect(() => {
    if (!isGPS) return undefined;
    let mounted = true;
    (async () => {
      try {
        gpsRef.current = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.BestForNavigation,
            distanceInterval: 3,
            timeInterval: 2000,
          },
          (loc) => {
            if (!mounted) return;
            // Manual pause skips entirely; auto-pause still receives updates for auto-resume detection
            if (pausedRef.current && !autoPausedRef.current) return;
            const c = loc.coords;
            const accuracy = Number(c.accuracy || 0);
            setGpsAccuracy(accuracy || 0);

            if (accuracy && accuracy > gpsConfig.maxAccuracy) {
              setGpsStatus(accuracy > gpsConfig.maxAccuracy + 15 ? "searching" : "weak");
              if (!autoPausedRef.current) return;
            }

            let rawSpeed = Math.max(0, c.speed || 0);
            const previousPoint = lastCoordsRef.current;
            if ((!rawSpeed || rawSpeed < 0.1) && previousPoint?.latitude && previousPoint?.longitude && previousPoint?.timestamp) {
              const travelled = haversine(previousPoint, { latitude: c.latitude, longitude: c.longitude });
              const deltaSec = Math.max(1, (loc.timestamp - previousPoint.timestamp) / 1000);
              const derivedSpeed = travelled / deltaSec;
              if (derivedSpeed > 0 && derivedSpeed <= gpsConfig.maxDerivedSpeed) {
                rawSpeed = derivedSpeed;
              }
            }

            // ── Auto-pause / auto-resume ─────────────────────────────────────
            if (!pausedRef.current) {
              if (rawSpeed < AUTO_PAUSE_THRESHOLD_MPS) {
                slowReadingsRef.current += 1;
                if (slowReadingsRef.current >= AUTO_PAUSE_READINGS) {
                  autoPausedRef.current = true;
                  pausedRef.current = true;
                  pauseStartMsRef.current = Date.now();
                  setAutoPaused(true);
                  setPaused(true);
                  slowReadingsRef.current = 0;
                  lastGpsUpdateAtRef.current = loc.timestamp || Date.now();
                  return; // don't accumulate a stopped point
                }
              } else {
                slowReadingsRef.current = 0;
              }
            } else if (autoPausedRef.current) {
              if (rawSpeed >= AUTO_PAUSE_THRESHOLD_MPS) {
                // Auto-resume — accumulate the pause time and continue
                if (pauseStartMsRef.current) {
                  pausedAccumMsRef.current += Date.now() - pauseStartMsRef.current;
                }
                pauseStartMsRef.current = null;
                pausedRef.current = false;
                setPaused(false);
                autoPausedRef.current = false;
                setAutoPaused(false);
                slowReadingsRef.current = 0;
                // fall through to normal processing
              } else {
                return; // still stopped
              }
            }

            // Exponential moving average for speed — responds in ~4 readings (α=0.3)
            // instead of a 30-sample window (~60 s lag).
            const prevEma = speedBufRef.current.length > 0
              ? speedBufRef.current[speedBufRef.current.length - 1]
              : rawSpeed;
            const ema = rawSpeed > 0 ? 0.3 * rawSpeed + 0.7 * prevEma : 0;
            speedBufRef.current.push(ema);
            if (speedBufRef.current.length > 8) speedBufRef.current.shift();
            const smoothed = ema;
            setCurSpeed(ema);

            // Smooth altitude over last 4 readings to suppress GPS altitude noise
            // (raw GPS altitude can jump ±5-10 m between fixes).
            if (c.altitude != null) {
              altBufRef.current.push(c.altitude);
              if (altBufRef.current.length > 4) altBufRef.current.shift();
              const smoothedAlt = altBufRef.current.reduce((a, b) => a + b, 0) / altBufRef.current.length;
              if (lastAltRef.current != null && smoothedAlt > lastAltRef.current + 1.5) {
                setElevGain((prev) => prev + (smoothedAlt - lastAltRef.current));
              }
              lastAltRef.current = smoothedAlt;
            }

            const point = {
              latitude: c.latitude,
              longitude: c.longitude,
              altitude: c.altitude,
              speed: rawSpeed,
              accuracy,
              timestamp: loc.timestamp,
            };

            lastCoordsRef.current = point;
            setCurrentCoord(point);
            lastGpsUpdateAtRef.current = loc.timestamp || Date.now();
            setGpsHasFix(true);
            setGpsStatus(accuracy > gpsConfig.maxAccuracy * 0.75 ? "weak" : "locked");

            setRoute((prev) => {
              const nextRoute = dedupeRoutePoints([...prev, point], gpsConfig.dedupeGap);
              const nextDistance = calculateRouteDistance(nextRoute, {
                maxAccuracy: gpsConfig.maxAccuracy,
                minStep: gpsConfig.minStep,
                maxStep: gpsConfig.maxStep,
              });
              setDistanceM((prevDistance) => {
                const resolved = Math.max(prevDistance, nextDistance);
                maybeDistanceCues(resolved, smoothed);
                return resolved;
              });
              return nextRoute;
            });
          }
        );
      } catch (e) {
        console.log("Cardio GPS watch error", e?.message || e);
      }
    })();

    return () => {
      mounted = false;
      gpsRef.current?.remove?.();
    };
  }, [gpsConfig.dedupeGap, gpsConfig.maxAccuracy, gpsConfig.maxDerivedSpeed, gpsConfig.maxStep, gpsConfig.minStep, isGPS, maybeDistanceCues]);

  useEffect(() => {
    setAvgSpeed(computeAvgSpeed(distanceM, elapsed));
  }, [distanceM, elapsed]);

  const togglePause = () => {
    pausedRef.current = !pausedRef.current;
    setPaused(pausedRef.current);
    if (pausedRef.current) {
      pauseStartMsRef.current = Date.now();
    } else if (pauseStartMsRef.current) {
      pausedAccumMsRef.current += Date.now() - pauseStartMsRef.current;
      pauseStartMsRef.current = null;
    }
    persistSnapshot({ isPaused: pausedRef.current, pauseStartMs: pauseStartMsRef.current, pausedAccumMs: pausedAccumMsRef.current });
  };

  const finaliseOutdoor = async (notes = "") => {
    gpsRef.current?.remove?.();
    clearInterval(timerRef.current);
    await stopCardioBackgroundTracking();
    const bgRoute = await readAndClearBackgroundRoute();
    // On Android the background task and foreground watcher both receive the same
    // GPS fixes, so sort by timestamp then dedup by time-bucket before deduping
    // by distance to prevent double-counting.
    const combined = [...(snapshotRef.current.route || []), ...bgRoute]
      .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
    const finalRoute = dedupeRoutePoints(dedupeByTimestamp(combined), gpsConfig.dedupeGap);
    const routeDistance = calculateRouteDistance(finalRoute, { maxAccuracy: gpsConfig.maxAccuracy, minStep: gpsConfig.minStep, maxStep: gpsConfig.maxStep });
    const routeElevation = calculateRouteElevationGain(finalRoute);
    await clearActiveSession();
    onFinish({
      activityId: activity.id,
      startedAt: new Date(sessionStartMsRef.current).toISOString(),
      route: finalRoute,
      distanceM: Math.max(snapshotRef.current.distanceM || 0, routeDistance || 0),
      durationS: elapsedRef.current,
      avgSpeedMps: computeAvgSpeed(Math.max(snapshotRef.current.distanceM || 0, routeDistance || 0), elapsedRef.current),
      elevationGainM: Math.max(Math.round(snapshotRef.current.elevGain || 0), routeElevation || 0),
      splits: snapshotRef.current.splits,
      floors: 0,
      hrBpm: snapshotRef.current.hrInput ? parseInt(snapshotRef.current.hrInput, 10) : null,
      cuePrefs: snapshotRef.current.cuePrefs,
      cueFeed: snapshotRef.current.cueFeed,
      intervals: snapshotRef.current.intervalConfig,
      calories: estimateCal(activity.id, Math.max(snapshotRef.current.distanceM || 0, routeDistance || 0), elapsedRef.current, 75, 0),
      incline: "",
      level: "",
      notes: cleanText(notes),
    });
  };

  const handleFinishPress = () => {
    if (!isGPS) {
      setShowFinishSheet(true);
      return;
    }
    // Pre-compute stats preview for the outdoor finish sheet
    const snapRoute = snapshotRef.current.route || [];
    const routeDist = calculateRouteDistance(snapRoute, { maxAccuracy: gpsConfig.maxAccuracy, minStep: gpsConfig.minStep, maxStep: gpsConfig.maxStep });
    const routeElev = calculateRouteElevationGain(snapRoute);
    const finalDist = Math.max(snapshotRef.current.distanceM || 0, routeDist || 0);
    setOutdoorFinishStats({
      distanceM: finalDist,
      durationS: elapsedRef.current,
      avgSpeedMps: computeAvgSpeed(finalDist, elapsedRef.current),
      elevationGainM: Math.max(Math.round(snapshotRef.current.elevGain || 0), routeElev || 0),
    });
    setShowOutdoorFinish(true);
  };

  const handleSaveOutdoorFinish = async (notes) => {
    setShowOutdoorFinish(false);
    await finaliseOutdoor(notes);
  };

  const confirmDiscard = () => {
    Alert.alert("Leave session?", "What would you like to do?", [
      { text: "Keep going", style: "cancel" },
      {
        text: "Save & Exit",
        onPress: () => handleFinishPress(),
      },
      {
        text: "Discard",
        style: "destructive",
        onPress: async () => {
          gpsRef.current?.remove?.();
          clearInterval(timerRef.current);
          await stopCardioBackgroundTracking();
          await clearBackgroundRoute();
          await clearActiveSession();
          onDiscard();
        },
      },
    ]);
  };

  const paceZone = isGPS && activity.display === "pace" ? getPaceZone(curSpeed || avgSpeed) : null;
  const gpsSignal = describeGpsSignal({
    isGPS,
    hasFix: gpsHasFix,
    accuracy: gpsAccuracy,
    status: gpsStatus,
    staleSec: lastGpsUpdateAtRef.current ? Math.round((Date.now() - lastGpsUpdateAtRef.current) / 1000) : 0,
    backgroundTracking: backgroundTrackingRef.current,
  });

  return (
    <SafeAreaView style={styles.activeRoot}>
      <View style={styles.activeHeader}>
        <TouchableOpacity onPress={confirmDiscard} style={styles.ghostBtn}><Text style={styles.ghostBtnText}>Close</Text></TouchableOpacity>
        <View style={styles.activeHeaderCenter}>
          <View style={styles.headerBadge}><Text style={styles.headerBadgeText}>{activity.short}</Text></View>
          <Text style={styles.activeLabel}>{activity.label}</Text>
        </View>
        <TouchableOpacity style={styles.hrChip} onPress={() => setShowSetup(true)}><Text style={styles.hrChipText}>Setup</Text></TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.activeScroll}>
        {paceZone ? (
          <View style={styles.zoneBanner}>
            <View style={styles.zoneDot} />
            <Text style={styles.zoneLabel}>{paceZone.name} effort</Text>
          </View>
        ) : null}

        {gpsSignal ? (
          <View style={[styles.gpsBanner, { borderColor: gpsSignal.color + "44" }]}>
            <View style={[styles.gpsDot, { backgroundColor: gpsSignal.color }]} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.gpsTitle, { color: gpsSignal.color }]}>{gpsSignal.title}</Text>
              <Text style={styles.gpsBody}>{gpsSignal.body}</Text>
            </View>
          </View>
        ) : null}

        {intervalConfig.enabled ? (
          <View style={styles.intervalHero}>
            <View style={styles.intervalRow}>
              <Text style={styles.intervalTag}>INTERVALS</Text>
              <Text style={styles.intervalPhase}>{intervalState.phase === "complete" ? "COMPLETE" : `${intervalState.phase.toUpperCase()} ${intervalState.round}/${intervalConfig.rounds}`}</Text>
            </View>
            <Text style={[styles.intervalCountdown, intervalState.phase === "rest" && { color: AMBER }, intervalState.phase === "complete" && { color: GREEN }]}>{intervalState.phase === "complete" ? "DONE" : formatDuration(intervalState.remainingSec)}</Text>
            <Text style={styles.intervalMeta}>Work {formatDuration(intervalConfig.workSec)} • Rest {formatDuration(intervalConfig.restSec)}</Text>
          </View>
        ) : null}

        {latestCue ? <CueCard cue={latestCue} latest styles={styles} /> : null}

        <View style={styles.clockWrap}>
          <Text style={[styles.clockText, paused && { color: AMBER }]}>{formatDuration(elapsed)}</Text>
          {autoPaused
            ? <Text style={styles.pausedBadge}>AUTO PAUSED · Move to resume</Text>
            : paused
            ? <Text style={styles.pausedBadge}>PAUSED</Text>
            : null}
        </View>

        <View style={styles.primaryPair}>
          <View style={styles.primaryHalf}>
            <Text style={styles.primaryVal}>{isGPS ? distKm(distanceM) : formatDuration(elapsed)}</Text>
            <Text style={styles.primaryUnit}>{isGPS ? "km" : ""}</Text>
            <Text style={styles.primaryLabel}>{isGPS ? "Distance" : "Elapsed"}</Text>
          </View>
          <View style={styles.primaryDivider} />
          <View style={styles.primaryHalf}>
            <Text style={styles.primaryVal}>{isGPS ? getCurrentMetric(activity, curSpeed || avgSpeed) : intervalConfig.enabled && intervalState.phase !== "complete" ? formatDuration(intervalState.remainingSec) : intervalState.phase === "complete" ? "DONE" : "--:--"}</Text>
            <Text style={styles.primaryLabel}>{isGPS ? "Current" : intervalConfig.enabled ? `${intervalState.phase.toUpperCase()} ${intervalState.round}/${intervalConfig.rounds}` : "Machine"}</Text>
          </View>
        </View>

        {cuePrefs.displayLiveMap && isGPS ? (
          <LiveMapView
            style={styles.liveMap}
            route={route}
            currentCoord={currentCoord}
            styles={styles}
          />
        ) : null}

        {buildLiveMetricTiles({ activity, isGPS, intervalConfig, intervalState, cuePrefs, avgSpeed, curSpeed, elapsed, elevGain, distanceM, splits }).length ? (
          <View style={styles.metricGrid}>
            {buildLiveMetricTiles({ activity, isGPS, intervalConfig, intervalState, cuePrefs, avgSpeed, curSpeed, elapsed, elevGain, distanceM, splits }).map((tile) => (
              <MetricTile key={tile.label} label={tile.label} value={tile.value} unit={tile.unit} color={tile.color} styles={styles} />
            ))}
          </View>
        ) : null}

        {cuePrefs.showCueFeed && cueFeed.length > 0 ? (
          <View style={styles.feedCard}>
            <Text style={styles.feedTitle}>Recent cues</Text>
            {cueFeed.map((cue) => <CueCard key={cue.id} cue={cue} styles={styles} />)}
          </View>
        ) : null}

        {cuePrefs.displaySplitTable && splits.length > 0 ? (
          <View style={styles.splitsCard}>
            <Text style={styles.splitsTitle}>Splits</Text>
            {[...splits].reverse().map((sp, idx) => (
              <View key={`${sp.markMeters}_${idx}`} style={styles.splitRow}>
                <Text style={styles.splitKm}>{distKm(sp.markMeters)} km</Text>
                <Text style={styles.splitTime}>{formatDuration(sp.segmentDurationS)}</Text>
                <Text style={styles.splitPace}>{activity.display === "speed" ? `${formatSpeed(sp.avgSpeedMps)} km/h` : activity.display === "split500" ? `${formatSplit500(sp.avgSpeedMps)}/500m` : `${formatPace(sp.avgSpeedMps)}/km`}</Text>
              </View>
            ))}
          </View>
        ) : null}

        <View style={styles.hrBlock}>
          <Text style={styles.hrLabel}>Heart rate</Text>
          <TextInput style={styles.hrInput} value={hrInput} onChangeText={setHrInput} keyboardType="numeric" placeholder="e.g. 152" placeholderTextColor={MUTED} maxLength={3} />
        </View>

        <View style={{ height: 120 }} />
      </ScrollView>

      <View style={styles.controls}>
        <TouchableOpacity style={styles.ctrlSecondary} onPress={confirmDiscard}><Text style={styles.ctrlSecondaryText}>Discard</Text></TouchableOpacity>
        <TouchableOpacity style={[styles.ctrlPause, paused && styles.ctrlResume]} onPress={togglePause}><Text style={styles.ctrlPauseText}>{paused ? "Resume" : "Pause"}</Text></TouchableOpacity>
        <TouchableOpacity style={styles.ctrlFinish} onPress={handleFinishPress}><Text style={styles.ctrlFinishText}>Finish</Text></TouchableOpacity>
      </View>

      <SetupModal
        visible={showSetup}
        prefs={cuePrefs}
        intervals={intervalConfig}
        dashboardGoals={dashboardGoals}
        onClose={() => setShowSetup(false)}
        onSave={async (nextPrefs, nextIntervals, nextGoals) => {
          const saved = await saveCardioPrefs(nextPrefs, nextIntervals, nextGoals);
          setCuePrefs(saved.prefs);
          setIntervalConfig(saved.intervals);
          onSavePrefs(saved.prefs, saved.intervals, saved.dashboardGoals);
          setShowSetup(false);
        }}
        styles={styles}
      />

      <OutdoorFinishSheet
        visible={showOutdoorFinish}
        stats={outdoorFinishStats}
        activity={activity}
        onClose={() => setShowOutdoorFinish(false)}
        onSave={handleSaveOutdoorFinish}
        styles={styles}
      />

      <IndoorFinishSheet
        visible={showFinishSheet}
        activity={activity}
        elapsed={elapsed}
        hrInput={hrInput}
        onClose={() => setShowFinishSheet(false)}
        styles={styles}
        onSave={async (stats) => {
          clearInterval(timerRef.current);
          await clearActiveSession();
          onFinish({
            activityId: activity.id,
            startedAt: new Date(sessionStartMsRef.current).toISOString(),
            route: [],
            distanceM: stats.distanceM,
            durationS: stats.durationS,
            avgSpeedMps: computeAvgSpeed(stats.distanceM, stats.durationS),
            elevationGainM: 0,
            splits: [],
            floors: stats.floors,
            hrBpm: stats.hrBpm,
            cuePrefs,
            cueFeed,
            intervals: intervalConfig,
            calories: Number(stats.calories || 0) || estimateCal(activity.id, stats.distanceM, stats.durationS, 75, stats.floors),
            incline: stats.incline,
            level: stats.level,
            notes: stats.notes,
          });
          setShowFinishSheet(false);
        }}
      />
    </SafeAreaView>
  );
}

function SessionSummary({ session, history, onDone, styles }) {
  const activity = resolveActivity(session.activityId);
  const summary = buildActivitySummary(session);
  const compare = compareToPrevious(session, history);
  const paceZone = activity.display === "pace" ? getPaceZone(session.avgSpeedMps) : null;
  const cuePrefs = normalisePrefs(session.cuePrefs);
  const intervals = normaliseIntervals(session.intervals);
  const [coachLine, setCoachLine] = useState("");

  // Run coach: how this run went against what was planned for it
  useEffect(() => {
    let alive = true;
    loadRunCoach()
      .then((state) => {
        if (!alive || !state?.current) return;
        const line = feedbackForLatestRun(state.current, normaliseRuns([session, ...(history || [])]));
        if (line) setCoachLine(line);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [session, history]);

  return (
    <SafeAreaView style={styles.root}>
      <ScrollView contentContainerStyle={styles.summaryScroll}>
        <View style={styles.summaryHeader}>
          <View style={styles.summaryBadge}><Text style={styles.summaryBadgeText}>{activity.short}</Text></View>
          <Text style={styles.summaryTitle}>{activity.label}</Text>
          <Text style={styles.summaryDate}>{friendlyDate(session.startedAt)}</Text>
        </View>

        <SafeMapView style={styles.summaryMap} region={getRegionFromRoute(session.route)} coordinates={session.route} liteMode emptyText="No route captured for this session" styles={styles} />

        <View style={styles.summaryHero}>
          <Text style={styles.summaryHeroValue}>{activity.id === "stair" ? String(session.floors || 0) : distKm(session.distanceM || 0)}</Text>
          <Text style={styles.summaryHeroUnit}>{activity.id === "stair" ? "floors" : "km"}</Text>
        </View>

        <View style={styles.summaryGrid}>
          {buildSummaryMetricCards({ session, activity, summary, intervals, cuePrefs }).map((card) => (
            <View key={card.label} style={styles.summaryCell}>
              <Text style={[styles.summaryCellValue, { color: card.color }]}>{card.value}</Text>
              <Text style={styles.summaryCellLabel}>{card.label}</Text>
            </View>
          ))}
        </View>

        {coachLine ? (
          <View style={styles.settingsMiniCardInline}>
            <Text style={styles.settingsMiniTitle}>Run coach</Text>
            <Text style={styles.settingsMiniBody}>{coachLine}</Text>
          </View>
        ) : null}

        {compare ? (
          <View style={styles.compareCard}>
            <Text style={styles.compareText}>Compared with your previous {activity.label.toLowerCase()}, distance {compare.distanceDelta >= 0 ? "up" : "down"} {distKm(Math.abs(compare.distanceDelta || 0))} km and time {compare.timeDelta <= 0 ? "better" : "slower"} by {formatDuration(Math.abs(compare.timeDelta || 0))}.</Text>
          </View>
        ) : null}

        {!!session.notes && <View style={styles.settingsMiniCardInline}><Text style={styles.settingsMiniTitle}>Notes</Text><Text style={styles.settingsMiniBody}>{session.notes}</Text></View>}
        {!!session.incline && <View style={styles.settingsMiniCardInline}><Text style={styles.settingsMiniTitle}>Incline</Text><Text style={styles.settingsMiniBody}>{session.incline}</Text></View>}
        {!!session.level && <View style={styles.settingsMiniCardInline}><Text style={styles.settingsMiniTitle}>Level / resistance</Text><Text style={styles.settingsMiniBody}>{session.level}</Text></View>}
        <View style={styles.settingsMiniCardInline}><Text style={styles.settingsMiniTitle}>Setup used</Text><Text style={styles.settingsMiniBody}>Distance {cuePrefs.distanceCueMeters ? `${cuePrefs.distanceCueMeters}m` : "Off"} • Time {cuePrefs.timeCueSeconds ? `${cuePrefs.timeCueSeconds / 60} min` : "Off"} • Intervals {intervals.enabled ? `${intervals.rounds} rounds` : "Off"}</Text></View>
        {paceZone ? <View style={styles.zoneBanner}><View style={styles.zoneDot} /><Text style={styles.zoneLabel}>Avg effort: {paceZone.name}</Text></View> : null}

        {cuePrefs.displaySplitTable && Array.isArray(session.splits) && session.splits.length > 0 ? (
          <View style={styles.splitsCard}>
            <Text style={styles.splitsTitle}>Splits</Text>
            {session.splits.map((sp, idx) => (
              <View key={`${sp.markMeters}_${idx}`} style={styles.splitRow}>
                <Text style={styles.splitKm}>{distKm(sp.markMeters)} km</Text>
                <Text style={styles.splitTime}>{formatDuration(sp.segmentDurationS)}</Text>
                <Text style={styles.splitPace}>{activity.display === "speed" ? `${formatSpeed(sp.avgSpeedMps)} km/h` : activity.display === "split500" ? `${formatSplit500(sp.avgSpeedMps)}/500m` : `${formatPace(sp.avgSpeedMps)}/km`}</Text>
              </View>
            ))}
          </View>
        ) : null}

        <PaceChartRow splits={session.splits} activity={activity} styles={styles} />

        {Array.isArray(session.cueFeed) && session.cueFeed.length > 0 ? (
          <View style={styles.feedCard}>
            <Text style={styles.feedTitle}>Session cues</Text>
            {session.cueFeed.map((cue) => <CueCard key={cue.id} cue={cue} styles={styles} />)}
          </View>
        ) : null}

        <TouchableOpacity style={styles.doneBtn} onPress={onDone}><Text style={styles.doneBtnText}>Done</Text></TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

function NearbyTrailsCard({ styles }) {
  const [status, setStatus] = useState("idle"); // idle | loading | loaded | error
  const [trails, setTrails] = useState([]);
  const [userCoord, setUserCoord] = useState(null);
  const [errorMsg, setErrorMsg] = useState("");

  const load = async (forceRefresh = false) => {
    setStatus("loading");
    setErrorMsg("");
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== "granted") {
        setErrorMsg("Location permission is needed to find nearby trails.");
        setStatus("error");
        return;
      }
      if (!(await Location.hasServicesEnabledAsync().catch(() => true))) {
        setErrorMsg("Location is turned off on your phone. Turn it on, then try again.");
        setStatus("error");
        return;
      }
      // A recent fix is plenty to find trails, and avoids waiting on GPS
      let pos = await Location.getLastKnownPositionAsync({ maxAge: 10 * 60 * 1000 }).catch(() => null);
      if (!pos) {
        pos = await Promise.race([
          Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
          new Promise((resolve) => setTimeout(() => resolve(null), 15000)),
        ]).catch(() => null);
      }
      if (!pos?.coords) {
        setErrorMsg("Couldn't get your location. Step outside or check location is on, then try again.");
        setStatus("error");
        return;
      }
      const { latitude, longitude } = pos.coords;
      setUserCoord({ latitude, longitude });
      const results = await fetchNearbyTrails(latitude, longitude, forceRefresh);
      setTrails(results);
      setStatus("loaded");
    } catch (e) {
      setErrorMsg(e?.message === "trail_service_unavailable"
        ? "The trail map service is busy right now. Try again in a minute."
        : "Could not load trails. Check your internet connection and try again.");
      setStatus("error");
    }
  };

  const handleNavigate = (trail) => {
    const name = encodeURIComponent(trail.name);
    const url = Platform.select({
      ios: `maps://maps.apple.com/?q=${name}&ll=${trail.lat},${trail.lon}`,
      android: `geo:${trail.lat},${trail.lon}?q=${name}`,
      default: `https://maps.google.com/?q=${trail.lat},${trail.lon}`,
    });
    Linking.openURL(url).catch(() =>
      Linking.openURL(`https://maps.google.com/?q=${trail.lat},${trail.lon}`)
    );
  };

  const typeColor = (type) => {
    if (type === "Athletics Track") return ACCENT;
    if (type === "Running Route") return GREEN;
    if (type === "Fitness Trail") return GREEN;
    if (type === "Shared Path") return CYAN;
    return PURPLE;
  };

  return (
    <View style={styles.sectionCard}>
      <View style={styles.sectionRowHeader}>
        <Text style={styles.sectionTitle}>Nearby trails</Text>
        {status === "loaded" && (
          <TouchableOpacity onPress={() => load(true)} activeOpacity={0.7}>
            <Text style={[styles.sectionTiny, { color: ACCENT }]}>Refresh ↻</Text>
          </TouchableOpacity>
        )}
      </View>

      {status === "idle" && (
        <TouchableOpacity
          style={styles.startOutdoorBtn}
          onPress={() => load()}
          activeOpacity={0.9}
        >
          <Text style={styles.startOutdoorText}>Find trails near me</Text>
        </TouchableOpacity>
      )}

      {status === "loading" && (
        <View style={{ alignItems: "center", paddingVertical: 24 }}>
          <ActivityIndicator color={ACCENT} size="large" />
          <Text style={[styles.loadingText, { marginTop: 12 }]}>Searching nearby…</Text>
        </View>
      )}

      {status === "error" && (
        <View>
          <Text style={{ color: RED, fontSize: 13, lineHeight: 18, marginBottom: 14 }}>{errorMsg}</Text>
          <TouchableOpacity style={styles.secondaryWideBtn} onPress={() => load()} activeOpacity={0.85}>
            <Text style={styles.secondaryWideBtnText}>Try again</Text>
          </TouchableOpacity>
        </View>
      )}

      {status === "loaded" && trails.length === 0 && (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>No trails found nearby</Text>
          <Text style={styles.emptyHint}>
            No running tracks or named trails were found within 8 km. Coverage depends on OpenStreetMap data for your area.
          </Text>
        </View>
      )}

      {status === "loaded" && trails.length > 0 && (
        <>
          {trails.slice(0, 10).map((trail) => {
            const distKmVal = userCoord
              ? distanceToTrailKm(userCoord.latitude, userCoord.longitude, trail.lat, trail.lon)
              : null;
            const color = typeColor(trail.type);
            const distLabel = distKmVal != null
              ? distKmVal < 1
                ? `${Math.round(distKmVal * 1000)} m`
                : `${distKmVal.toFixed(1)} km`
              : null;
            return (
              <View key={trail.id} style={[styles.trailRow, { borderColor: STROKE }]}>
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 5 }}>
                    <View style={[styles.trailBadge, { backgroundColor: color + "22", borderColor: color + "55" }]}>
                      <Text style={[styles.trailBadgeText, { color }]}>
                        {trail.type === "Athletics Track" ? "TRACK"
                          : trail.type === "Running Route" ? "ROUTE"
                          : trail.type === "Fitness Trail" ? "FITNESS"
                          : trail.type === "Shared Path" ? "PATH"
                          : "TRAIL"}
                      </Text>
                    </View>
                    {distLabel && (
                      <Text style={styles.trailDist}>{distLabel} away</Text>
                    )}
                  </View>
                  <Text style={styles.trailName} numberOfLines={2}>{trail.name}</Text>
                  {trail.surface && (
                    <Text style={styles.trailSurface}>
                      {trail.surface}{trail.distance ? ` · ${trail.distance}` : ""}
                    </Text>
                  )}
                </View>
                <TouchableOpacity
                  style={[styles.trailNavBtn, { backgroundColor: color + "18", borderColor: color + "55" }]}
                  onPress={() => handleNavigate(trail)}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.trailNavBtnText, { color }]}>Navigate</Text>
                </TouchableOpacity>
              </View>
            );
          })}
          <Text style={styles.trailAttrib}>Map data © OpenStreetMap contributors</Text>
        </>
      )}
    </View>
  );
}

export default function CardioTrackingScreen({ onExit }) {
  const [screen, setScreen] = useState("dashboard");

  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [userSex, setUserSex] = useState("male");
  const [prefs, setPrefs] = useState(DEFAULT_PREFS);
  const [intervals, setIntervals] = useState(DEFAULT_INTERVALS);
  const [dashboardGoals, setDashboardGoals] = useState(DEFAULT_DASHBOARD_GOALS);
  const [showSetup, setShowSetup] = useState(false);
  const [justFinished, setJustFinished] = useState(null);
  const [resumeData, setResumeData] = useState(null);
  const [detailSession, setDetailSession] = useState(null);
  const [showAI, setShowAI] = useState(false);
  const [showResumePrompt, setShowResumePrompt] = useState(false);
  const [chartMode, setChartMode] = useState("time");
  const [selectedOutdoorId, setSelectedOutdoorId] = useState("run");
  const [selectedIndoorId, setSelectedIndoorId] = useState("treadmill");

  const { theme } = useTheme();
  // Shadow the module-level constants with theme-aware values
  const BG = theme.bg, CARD = theme.card, CARD_2 = theme.cardInner, STROKE = theme.border;
  const TEXT = theme.text, MUTED = theme.muted, ACCENT = theme.accent;
  // Create theme-aware styles
  const styles = useMemo(() => makeCardioStyles(theme), [theme]);

  const loadAll = useCallback(async () => {
    setRefreshing(true);
    try {
      const [log, savedPrefs, activeSession, planSetup] = await Promise.all([loadCardioLog(), loadCardioPrefs(), loadActiveSession(), loadPlanSetup()]);
      const setupSex = String(planSetup?.sex || "").toLowerCase();
      if (setupSex === "female") setUserSex("female");
      const sorted = [...log].sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());
      setHistory(sorted);
      setPrefs(savedPrefs.prefs);
      setIntervals(savedPrefs.intervals);
      setDashboardGoals(savedPrefs.dashboardGoals || DEFAULT_DASHBOARD_GOALS);
      setResumeData(activeSession);
      if (activeSession?.activityId) {
        const activeActivity = resolveActivity(activeSession.activityId);
        if (activeActivity.mode === "gps") setSelectedOutdoorId(activeActivity.id);
        else setSelectedIndoorId(activeActivity.id);
        setShowResumePrompt(true);
      }
    } catch (e) {
      console.log("Cardio load error", e?.message || e);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const week = useMemo(() => buildWeekSummary(history), [history]);
  const efforts = useMemo(() => buildBestEfforts(history), [history]);
  const trend = useMemo(() => buildProgressSeries(history, 6, chartMode), [history, chartMode]);
  const streakDays = useMemo(() => buildStreak(history), [history]);
  const coachInsight = useMemo(() => buildCoachInsight(history, week), [history, week]);
  const lastSession = history[0] || null;
  const aiSummary = useMemo(() => {
    if (!history.length) return "No cardio sessions logged yet.";
    return `Cardio dashboard: ${week.totals.sessions} sessions this week, ${formatDuration(week.totals.time)} this week, ${distKm(week.totals.outdoorDistance)} outdoor km this week, ${history.length} total sessions.`;
  }, [history, week]);

  const weeklyGoalMinutes = Number(dashboardGoals.weeklyGoalMinutes || DEFAULT_DASHBOARD_GOALS.weeklyGoalMinutes);
  const weeklyGoalOutdoorKm = Number(dashboardGoals.weeklyGoalOutdoorKm || DEFAULT_DASHBOARD_GOALS.weeklyGoalOutdoorKm);
  const weeklyGoalSessions = Number(dashboardGoals.weeklyGoalSessions || DEFAULT_DASHBOARD_GOALS.weeklyGoalSessions);

  const heroStatus = resumeData
    ? `Active ${resolveActivity(resumeData.activityId).label.toLowerCase()} session ready to resume`
    : lastSession
    ? `Last: ${resolveActivity(lastSession.activityId).label} • ${friendlyDate(lastSession.startedAt)}`
    : "No cardio logged yet";

  const selectedOutdoor = resolveActivity(selectedOutdoorId);
  const selectedIndoor = resolveActivity(selectedIndoorId);

  const discardActiveSession = useCallback(async () => {
    await stopCardioBackgroundTracking();
    await clearBackgroundRoute();
    await clearActiveSession();
    setResumeData(null);
    setShowResumePrompt(false);
  }, []);

  const startSession = async (mode, activityId = null) => {
    if (resumeData) {
      Alert.alert("Active session detected", "Resume the current session or discard it before starting a new one.");
      setShowResumePrompt(true);
      return;
    }

    const selected = activityId ? resolveActivity(activityId) : mode === "gps" ? selectedOutdoor : selectedIndoor;
    try {
      let backgroundTracking = false;
      if (selected.mode === "gps") {
        const perm = await requestCardioLocationPermissions();
        if (!perm.ok) {
          Alert.alert("Location needed", "Kirox needs location permission to start an outdoor session.");
          return;
        }
        if (perm.background) {
          try {
            await startCardioBackgroundTracking();
            backgroundTracking = true;
          } catch (e) {
            console.log("Background cardio start failed", e?.message || e);
          }
        }
      }

      const session = {
        type: "cardio",
        activityId: selected.id,
        startedAtMs: Date.now(),
        pausedAccumMs: 0,
        elapsed: 0,
        distanceM: 0,
        curSpeed: 0,
        avgSpeed: 0,
        elevGain: 0,
        hrInput: "",
        splits: [],
        route: [],
        cuePrefs: prefs,
        intervalConfig: intervals,
        cueFeed: [],
        intervalState: { phase: "work", round: 1, remainingSec: intervals.workSec, completed: false },
        lastCoords: null,
        lastAlt: null,
        lastDistanceMark: 0,
        lastTimeMark: 0,
        backgroundTracking,
      };
      await saveActiveSession(session);
      setResumeData(session);
      setScreen("active");
    } catch (e) {
      console.log("Cardio start error", e?.message || e);
      Alert.alert("Could not start session", "Something went wrong starting cardio.");
    }
  };

  const handleFinish = useCallback(async (stats) => {
    const entry = {
      id: makeId("cardio"),
      activityId: stats.activityId,
      startedAt: stats.startedAt,
      route: stats.route || [],
      distanceM: Number(stats.distanceM || 0),
      floors: Number(stats.floors || 0),
      durationS: Number(stats.durationS || 0),
      avgSpeedMps: Number(stats.avgSpeedMps || 0),
      elevationGainM: Number(stats.elevationGainM || 0),
      splits: Array.isArray(stats.splits) ? stats.splits : [],
      hrBpm: stats.hrBpm || null,
      cuePrefs: normalisePrefs(stats.cuePrefs),
      cueFeed: Array.isArray(stats.cueFeed) ? stats.cueFeed : [],
      intervals: normaliseIntervals(stats.intervals),
      calories: Number(stats.calories || 0),
      notes: cleanText(stats.notes),
      incline: cleanText(stats.incline),
      level: cleanText(stats.level),
    };
    try {
      const updated = [entry, ...history];
      await saveCardioLog(updated);
      setHistory(updated);
      setJustFinished(entry);
      setResumeData(null);
      await clearActiveSession();
      setScreen("summary");
    } catch (e) {
      console.log("Cardio finish save error", e);
      Alert.alert("Save failed", "Could not save your session. Please try again.");
    }
  }, [history]);

  if (screen === "active" && resumeData) {
    return (
      <ActiveSession
        activity={resolveActivity(resumeData.activityId)}
        prefs={prefs}
        intervals={intervals}
        dashboardGoals={dashboardGoals}
        resumeData={resumeData}
        onSavePrefs={(nextPrefs, nextIntervals, nextGoals) => {
          setPrefs(nextPrefs);
          setIntervals(nextIntervals);
          if (nextGoals) setDashboardGoals(nextGoals);
        }}
        onFinish={handleFinish}
        onDiscard={() => {
          setResumeData(null);
          setScreen("dashboard");
        }}
        styles={styles}
      />
    );
  }

  if (screen === "summary" && justFinished) {
    return <SessionSummary session={justFinished} history={history.filter((x) => x.id !== justFinished.id)} onDone={() => { setJustFinished(null); setScreen("dashboard"); }} styles={styles} />;
  }

  if (screen === "details" && detailSession) {
    return <SessionSummary session={detailSession} history={history.filter((x) => x.id !== detailSession.id)} onDone={() => { setDetailSession(null); setScreen("dashboard"); }} styles={styles} />;
  }

  return (
    <SafeAreaView style={styles.root}>
      <ScrollView contentContainerStyle={{ paddingBottom: 36 }} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={loadAll} tintColor={ACCENT} />}>
        <View style={styles.dashHeader}>
          {typeof onExit === "function" && (
            <TouchableOpacity style={styles.dashBackBtn} onPress={onExit}>
              <Text style={styles.dashBackText}>‹ Back</Text>
            </TouchableOpacity>
          )}
          <View style={{ flex: 1, paddingRight: 12 }}>
            <Text style={styles.homeTitle}>Cardio</Text>
            <Text style={styles.homeSub}>{heroStatus}</Text>
          </View>
          <TouchableOpacity style={styles.aiBtn} onPress={() => setShowAI(true)}>
            <Text style={styles.aiBtnK}>K</Text>
            <Text style={styles.aiBtnText}>Kirox AI</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.heroDashboardCard}>
          <View style={styles.heroDashboardRow}>
            <TouchableOpacity style={styles.startOutdoorBtn} onPress={() => startSession("gps")}>
              <Text style={styles.startOutdoorText}>Start {selectedOutdoor.label}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.startIndoorBtn} onPress={() => startSession("machine")}>
              <Text style={styles.startIndoorText}>Start {selectedIndoor.label}</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.selectorBlock}>
            <Text style={styles.selectorTitle}>Outdoor mode</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingRight: 4 }}>
              {ACTIVITY_TYPES.filter((item) => item.mode === "gps").map((item) => (
                <ActivityChip key={item.id} item={item} selected={selectedOutdoor.id === item.id} onPress={() => setSelectedOutdoorId(item.id)} styles={styles} />
              ))}
            </ScrollView>
          </View>

          <View style={styles.selectorBlock}>
            <Text style={styles.selectorTitle}>Indoor mode</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingRight: 4 }}>
              {ACTIVITY_TYPES.filter((item) => item.mode === "machine").map((item) => (
                <ActivityChip key={item.id} item={item} selected={selectedIndoor.id === item.id} onPress={() => setSelectedIndoorId(item.id)} styles={styles} />
              ))}
            </ScrollView>
          </View>

          <View style={styles.headerButtonRow}>
            <TouchableOpacity style={styles.smallGhostBtn} onPress={() => setShowSetup(true)}><Text style={styles.smallGhostBtnText}>Setup</Text></TouchableOpacity>
          </View>
        </View>

        <WeeklyOverviewCard week={week} weeklyGoalMinutes={weeklyGoalMinutes} weeklyGoalOutdoorKm={weeklyGoalOutdoorKm} weeklyGoalSessions={weeklyGoalSessions} streakDays={streakDays} styles={styles} />
        <ProgressChart series={trend} mode={chartMode} onChangeMode={setChartMode} styles={styles} />
        <LastSessionSpotlight session={lastSession} history={history.slice(1)} onOpen={() => { if (lastSession) { setDetailSession(lastSession); setScreen("details"); } }} styles={styles} />
        <BestEffortsRow efforts={efforts} styles={styles} />
        <RunCoachCard styles={styles} history={history} onStartRun={() => startSession("gps", "run")} />

        <NearbyTrailsCard styles={styles} />

        {(() => {
          const gpsRuns = history.filter((item) => {
            const act = resolveActivity(item.activityId);
            return (act.mode === "gps" || item.activityId === "treadmill") && Number(item.distanceM || 0) > 0 && Number(item.durationS || 0) > 0;
          });
          const sex = userSex;

          const RACE_DISTANCES = [
            { key: "5k",            label: "5k",          minM: 5000 },
            { key: "10k",           label: "10k",         minM: 10000 },
            { key: "half marathon", label: "Half",        minM: 21097 },
            { key: "marathon",      label: "Marathon",    minM: 42195 },
          ];

          const benchmarks = RACE_DISTANCES.map(({ key, label, minM }) => {
            const eligible = gpsRuns.filter((item) => Number(item.distanceM) >= minM);
            if (!eligible.length) return null;
            const best = eligible.reduce((b, item) => {
              const pace = Number(item.durationS) / Number(item.distanceM);
              return !b || pace < b.pace ? { pace, item } : b;
            }, null);
            if (!best) return null;
            const equiv = Math.round(best.pace * minM);
            const level = getCardioLevel(key, equiv, sex);
            if (!level) return null;
            return { label, equiv, level };
          }).filter(Boolean);

          if (!benchmarks.length) return null;

          return (
            <View style={[styles.sectionCard, { gap: 10 }]}>
              <View style={styles.sectionRowHeader}>
                <Text style={styles.sectionTitle}>Race benchmarks</Text>
                <Text style={styles.sectionTiny}>vs global standards</Text>
              </View>
              {benchmarks.map(({ label, equiv, level }) => {
                const lvlColor = getLevelColor(level.level);
                const emoji = getLevelEmoji(level.level);
                return (
                  <View key={label} style={{ borderWidth: 1, borderColor: lvlColor + "33", borderRadius: 12, padding: 12, backgroundColor: lvlColor + "08" }}>
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                        <Text style={{ fontSize: 14 }}>{emoji}</Text>
                        <Text style={{ color: TEXT, fontWeight: "900", fontSize: 14 }}>{label}</Text>
                      </View>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                        <Text style={{ color: TEXT, fontWeight: "700", fontSize: 13 }}>{level.formattedTime}</Text>
                        <View style={{ backgroundColor: lvlColor + "22", borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3, borderWidth: 1, borderColor: lvlColor + "55" }}>
                          <Text style={{ color: lvlColor, fontWeight: "900", fontSize: 11 }}>{level.level}</Text>
                        </View>
                      </View>
                    </View>
                    <View style={{ flexDirection: "row", gap: 2, marginBottom: 4 }}>
                      {level.levels.map((lv, li) => {
                        const isReached = level.levelIndex >= li;
                        const c = getLevelColor(lv);
                        return <View key={lv} style={{ flex: 1, height: 5, borderRadius: 2, backgroundColor: isReached ? c : c + "28" }} />;
                      })}
                    </View>
                    {level.nextLevel && level.secondsToNextLevel > 0 && (
                      <Text style={{ color: MUTED, fontSize: 11, fontWeight: "700" }}>
                        Beat your best by {formatDuration(level.secondsToNextLevel)} to reach {level.nextLevel}
                        {level.nextLevelTime ? ` (${level.nextLevelTime})` : ""}
                      </Text>
                    )}
                    {level.worldRecord && (
                      <Text style={{ color: MUTED, fontSize: 10, marginTop: 3 }}>Ref: {level.worldRecord}</Text>
                    )}
                  </View>
                );
              })}
            </View>
          );
        })()}

        <View style={styles.sectionCard}>
          <View style={styles.sectionRowHeader}>
            <Text style={styles.sectionTitle}>Recent sessions</Text>
            <Text style={styles.sectionTiny}>{history.length} total</Text>
          </View>
          {history.length ? history.slice(0, 10).map((entry) => (
            <HistoryCard key={entry.id} entry={entry} onPress={() => { setDetailSession(entry); setScreen("details"); }} styles={styles} />
          )) : (
            <View style={styles.emptyCard}><Text style={styles.emptyTitle}>No sessions logged yet</Text><Text style={styles.emptyHint}>Start with a run, walk, ride, or machine session and Kirox will build your cardio history here.</Text></View>
          )}
        </View>

        <CoachInsightCard text={coachInsight} onOpenAI={() => setShowAI(true)} styles={styles} />

        {loading ? <View style={styles.loadingCard}><ActivityIndicator color={ACCENT} /><Text style={styles.loadingText}>Loading cardio dashboard…</Text></View> : null}
      </ScrollView>

      <SetupModal
        visible={showSetup}
        prefs={prefs}
        intervals={intervals}
        dashboardGoals={dashboardGoals}
        onClose={() => setShowSetup(false)}
        onSave={async (nextPrefs, nextIntervals, nextGoals) => {
          const saved = await saveCardioPrefs(nextPrefs, nextIntervals, nextGoals);
          setPrefs(saved.prefs);
          setIntervals(saved.intervals);
          setDashboardGoals(saved.dashboardGoals);
          setShowSetup(false);
        }}
        styles={styles}
      />

      <ResumePromptModal
        visible={showResumePrompt && !!resumeData}
        activity={resumeData?.activityId}
        elapsed={resumeData?.elapsed || 0}
        distanceM={resumeData?.distanceM || 0}
        onResume={() => {
          setShowResumePrompt(false);
          setScreen("active");
        }}
        onDiscard={discardActiveSession}
        onClose={() => setShowResumePrompt(false)}
        styles={styles}
      />

      <Modal visible={showAI} animationType="slide" onRequestClose={() => setShowAI(false)}>
        <View style={{ flex: 1, backgroundColor: BG }}>
          <View style={styles.aiModalHeader}>
            <Text style={styles.aiModalTitle}>Kirox AI</Text>
            <TouchableOpacity onPress={() => setShowAI(false)} style={{ padding: 8 }}><Text style={{ color: MUTED, fontWeight: "700" }}>✕ Close</Text></TouchableOpacity>
          </View>
          <AskKirox context="cardio" appSummary={aiSummary} triggerLabel="Kirox AI" inline />
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function makeCardioStyles(theme) {
  const { bg: BG, card: CARD, cardInner: CARD_2, border: STROKE, text: TEXT, muted: MUTED, accent: ACCENT } = theme;
  return StyleSheet.create({
  root: { flex: 1, backgroundColor: BG },
  dashHeader: { flexDirection: "row", alignItems: "flex-start", paddingHorizontal: 18, paddingTop: 14, paddingBottom: 10, gap: 12 },
  dashBackBtn: { paddingTop: 6, paddingRight: 4 },
  dashBackText: { color: ACCENT, fontSize: 17, fontWeight: "700" },
  scanDisplayBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", backgroundColor: "rgba(96,165,250,0.10)", borderWidth: 1, borderColor: "rgba(96,165,250,0.35)", borderRadius: 12, paddingVertical: 12, marginBottom: 14 },
  scanDisplayBtnText: { color: ACCENT, fontSize: 14, fontWeight: "700" },
  scanErrorText: { color: RED, fontSize: 13, marginBottom: 8, textAlign: "center" },
  homeTitle: { color: TEXT, fontSize: 30, fontWeight: "900" },
  homeSub: { color: MUTED, fontSize: 13, marginTop: 4, lineHeight: 18 },
  aiBtn: { flexDirection: "row", alignItems: "center", backgroundColor: "#0F2040", borderWidth: 1, borderColor: "rgba(96,165,250,0.3)", paddingHorizontal: 10, paddingVertical: 9, borderRadius: 12 },
  aiBtnK: { color: ACCENT, fontSize: 13, fontWeight: "900", backgroundColor: "rgba(96,165,250,0.15)", width: 20, height: 20, borderRadius: 5, textAlign: "center", lineHeight: 20, marginRight: 6 },
  aiBtnText: { color: TEXT, fontSize: 12, fontWeight: "800" },
  heroDashboardCard: { marginHorizontal: 18, marginTop: 8, backgroundColor: CARD, borderRadius: 24, borderWidth: 1, borderColor: STROKE, padding: 18 },
  heroDashboardRow: { flexDirection: "row" },
  startOutdoorBtn: { flex: 1, backgroundColor: GREEN, borderRadius: 18, paddingVertical: 16, alignItems: "center", marginRight: 10 },
  startOutdoorText: { color: "#032213", fontWeight: "900", fontSize: 16 },
  startIndoorBtn: { flex: 1, backgroundColor: CARD_2, borderRadius: 18, paddingVertical: 16, alignItems: "center", borderWidth: 1, borderColor: STROKE },
  startIndoorText: { color: TEXT, fontWeight: "900", fontSize: 16 },
  selectorBlock: { marginTop: 14 },
  selectorTitle: { color: MUTED, fontSize: 11, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 8 },
  headerButtonRow: { flexDirection: "row", marginTop: 14 },
  smallGhostBtn: { backgroundColor: CARD_2, borderWidth: 1, borderColor: STROKE, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, marginRight: 8 },
  smallGhostBtnText: { color: TEXT, fontSize: 12, fontWeight: "800" },
  sectionCard: { marginHorizontal: 18, marginTop: 16, backgroundColor: CARD, borderRadius: 22, borderWidth: 1, borderColor: STROKE, padding: 16 },
  sectionRowHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 12 },
  sectionTitle: { color: TEXT, fontSize: 16, fontWeight: "900" },
  sectionTiny: { color: MUTED, fontSize: 11, fontWeight: "700" },
  goalLead: { color: TEXT, fontSize: 15, fontWeight: "800", marginBottom: 10 },
  goalBarTrack: { height: 12, borderRadius: 999, backgroundColor: CARD_2, borderWidth: 1, borderColor: STROKE, overflow: "hidden" },
  goalBarFill: { height: "100%", backgroundColor: ACCENT, borderRadius: 999 },
  goalBarFillAlt: { height: "100%", backgroundColor: CYAN, borderRadius: 999 },
  goalRow: { marginTop: 2 },
  goalLineBlock: { marginBottom: 12 },
  goalLineHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 6 },
  goalLineLabel: { color: MUTED, fontSize: 12, fontWeight: "800" },
  goalLineValue: { color: TEXT, fontSize: 12, fontWeight: "900" },
  goalMetaRow: { flexDirection: "row", marginTop: 14 },
  goalMetaCard: { flex: 1, backgroundColor: CARD_2, borderWidth: 1, borderColor: STROKE, borderRadius: 16, paddingVertical: 14, paddingHorizontal: 10, alignItems: "center", marginRight: 8 },
  goalMetaCardLast: { flex: 1, backgroundColor: CARD_2, borderWidth: 1, borderColor: STROKE, borderRadius: 16, paddingVertical: 14, paddingHorizontal: 10, alignItems: "center" },
  goalMetaValue: { color: TEXT, fontSize: 16, fontWeight: "900", textAlign: "center" },
  goalMetaLabel: { color: MUTED, fontSize: 11, fontWeight: "700", marginTop: 4, textAlign: "center" },
  weekBarsWrap: { flexDirection: "row", justifyContent: "space-between", marginTop: 14 },
  weekBarCol: { flex: 1, alignItems: "center", marginRight: 8 },
  weekBarTrack: { width: "100%", height: 64, backgroundColor: CARD_2, borderRadius: 14, borderWidth: 1, borderColor: STROKE, justifyContent: "flex-end", padding: 6 },
  weekBarFill: { width: "100%", backgroundColor: GREEN, borderRadius: 10 },
  weekBarFillToday: { backgroundColor: ACCENT },
  weekBarFillRest: { backgroundColor: STROKE, opacity: 0.5 },
  weekBarLabel: { color: MUTED, fontSize: 11, fontWeight: "800", marginTop: 8 },
  weekBarLabelToday: { color: ACCENT },
  chartTabsWrap: { flexDirection: "row" },
  chartTab: { backgroundColor: CARD_2, borderWidth: 1, borderColor: STROKE, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6, marginLeft: 6 },
  chartTabOn: { backgroundColor: "rgba(96,165,250,0.14)", borderColor: ACCENT },
  chartTabText: { color: MUTED, fontSize: 11, fontWeight: "800" },
  chartTabTextOn: { color: ACCENT },
  chartWrap: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", height: 170, paddingTop: 12 },
  chartCol: { flex: 1, alignItems: "center" },
  chartValue: { color: MUTED, fontSize: 10, marginBottom: 8 },
  chartBar: { width: 24, backgroundColor: ACCENT, borderRadius: 10 },
  chartLabel: { color: MUTED, fontSize: 10, marginTop: 8, textAlign: "center" },
  effortCard: { width: 116, backgroundColor: CARD_2, borderWidth: 1, borderColor: STROKE, borderRadius: 16, padding: 12, marginRight: 8 },
  effortLabel: { color: MUTED, fontSize: 11, fontWeight: "700", marginBottom: 8 },
  effortValue: { color: TEXT, fontSize: 17, fontWeight: "900" },
  lastSessionTop: { flexDirection: "row", alignItems: "center", marginBottom: 12 },
  lastSessionBadge: { backgroundColor: BG, borderWidth: 1, borderColor: STROKE, borderRadius: 16, paddingHorizontal: 10, paddingVertical: 10, minWidth: 56, alignItems: "center", marginRight: 12 },
  lastSessionBadgeText: { color: ACCENT, fontSize: 11, fontWeight: "900", letterSpacing: 0.7 },
  lastSessionTitle: { color: TEXT, fontSize: 16, fontWeight: "900" },
  lastSessionMeta: { color: MUTED, fontSize: 12, marginTop: 4, lineHeight: 17 },
  spotlightMap: { height: 170, borderRadius: 18, overflow: "hidden", marginBottom: 12 },
  compareCard: { backgroundColor: CARD_2, borderWidth: 1, borderColor: STROKE, borderRadius: 16, padding: 12, marginBottom: 12 },
  compareText: { color: MUTED, fontSize: 12, lineHeight: 18 },
  secondaryWideBtn: { backgroundColor: CARD_2, borderWidth: 1, borderColor: STROKE, borderRadius: 14, paddingVertical: 14, alignItems: "center" },
  secondaryWideBtnText: { color: TEXT, fontWeight: "800", fontSize: 14 },
  historyCard: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", backgroundColor: CARD_2, marginBottom: 10, borderRadius: 18, borderWidth: 1, borderColor: STROKE, padding: 14 },
  historyLeft: { flexDirection: "row", alignItems: "center", flex: 1 },
  historyBadge: { backgroundColor: BG, borderWidth: 1, borderColor: STROKE, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 10, minWidth: 58, alignItems: "center", marginRight: 12 },
  historyBadgeText: { color: ACCENT, fontSize: 11, fontWeight: "900", letterSpacing: 0.7 },
  historyTitle: { color: TEXT, fontWeight: "800", fontSize: 14 },
  historyDate: { color: MUTED, fontSize: 12, marginTop: 2 },
  historyRight: { alignItems: "flex-end", paddingLeft: 10 },
  historyValue: { color: TEXT, fontWeight: "900", fontSize: 17 },
  historyMeta: { color: MUTED, fontSize: 12, marginTop: 2, textAlign: "right" },
  coachText: { color: MUTED, fontSize: 13, lineHeight: 19, marginBottom: 12 },
  emptyCard: { backgroundColor: CARD_2, borderRadius: 18, borderWidth: 1, borderColor: STROKE, padding: 22, alignItems: "center" },
  emptyTitle: { color: TEXT, fontWeight: "900", fontSize: 18, marginBottom: 8, textAlign: "center" },
  emptyHint: { color: MUTED, fontSize: 14, textAlign: "center", lineHeight: 20 },
  loadingCard: { marginHorizontal: 18, marginTop: 16, backgroundColor: CARD, borderRadius: 22, borderWidth: 1, borderColor: STROKE, padding: 24, alignItems: "center" },
  loadingText: { color: MUTED, marginTop: 12, fontSize: 13, fontWeight: "700" },
  aiModalHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 20, paddingTop: 56, paddingBottom: 16, borderBottomWidth: 1, borderBottomColor: STROKE, backgroundColor: BG },
  aiModalTitle: { color: TEXT, fontSize: 18, fontWeight: "900" },
  activityChip: { backgroundColor: CARD_2, borderWidth: 1, borderColor: STROKE, borderRadius: 16, paddingVertical: 10, paddingHorizontal: 12, marginRight: 8, width: 96, minHeight: 74, justifyContent: "space-between" },
  activityChipOn: { backgroundColor: "rgba(96,165,250,0.16)", borderColor: ACCENT, shadowColor: ACCENT, shadowOpacity: 0.12, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 2 },
  activityChipTopRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 10 },
  activityChipCode: { color: MUTED, fontSize: 11, fontWeight: "900", letterSpacing: 0.9 },
  activityChipCodeOn: { color: ACCENT },
  activityChipDot: { width: 8, height: 8, borderRadius: 99, backgroundColor: ACCENT },
  activityChipLabel: { color: TEXT, fontSize: 14, fontWeight: "800" },
  activityChipLabelOn: { color: "#FFFFFF" },
  activeRoot: { flex: 1, backgroundColor: BG },
  activeHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: STROKE },
  activeHeaderCenter: { alignItems: "center", justifyContent: "center", flex: 1 },
  headerBadge: { backgroundColor: BG, borderWidth: 1, borderColor: STROKE, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6, marginBottom: 6 },
  headerBadgeText: { color: ACCENT, fontWeight: "900", fontSize: 11, letterSpacing: 0.8 },
  activeLabel: { color: TEXT, fontWeight: "800", fontSize: 15 },
  ghostBtn: { paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, backgroundColor: CARD_2, borderWidth: 1, borderColor: STROKE },
  ghostBtnText: { color: MUTED, fontWeight: "800", fontSize: 12 },
  hrChip: { backgroundColor: "rgba(96,165,250,0.14)", borderWidth: 1, borderColor: "rgba(96,165,250,0.26)", paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12 },
  hrChipText: { color: ACCENT, fontWeight: "800", fontSize: 12 },
  activeScroll: { paddingHorizontal: 16, paddingTop: 16 },
  zoneBanner: { flexDirection: "row", alignItems: "center", borderRadius: 12, borderWidth: 1, borderColor: "rgba(96,165,250,0.3)", backgroundColor: "rgba(96,165,250,0.12)", paddingHorizontal: 12, paddingVertical: 8, marginBottom: 16 },
  zoneDot: { width: 8, height: 8, borderRadius: 8, marginRight: 8, backgroundColor: ACCENT },
  zoneLabel: { fontWeight: "800", fontSize: 13, color: TEXT },
  gpsBanner: { flexDirection: "row", alignItems: "flex-start", gap: 10, backgroundColor: CARD, borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 14 },
  gpsDot: { width: 10, height: 10, borderRadius: 99, marginTop: 4 },
  gpsTitle: { fontSize: 12, fontWeight: "900", marginBottom: 4 },
  gpsBody: { color: TEXT, fontSize: 12, lineHeight: 17 },
  intervalHero: { backgroundColor: CARD, borderRadius: 18, borderWidth: 1, borderColor: STROKE, padding: 16, marginBottom: 14 },
  intervalRow: { flexDirection: "row", justifyContent: "space-between", marginBottom: 10 },
  intervalTag: { color: PURPLE, fontSize: 11, fontWeight: "900", letterSpacing: 0.6 },
  intervalPhase: { color: TEXT, fontSize: 12, fontWeight: "800" },
  intervalCountdown: { color: TEXT, fontSize: 36, fontWeight: "300" },
  intervalMeta: { color: MUTED, fontSize: 12, marginTop: 4 },
  cueCard: { backgroundColor: CARD, borderRadius: 16, borderWidth: 1, borderColor: STROKE, padding: 14, marginBottom: 10 },
  cueCardLatest: { backgroundColor: CARD_2 },
  cueCardHead: { flexDirection: "row", justifyContent: "space-between", marginBottom: 8 },
  cueCardTag: { color: ACCENT, fontSize: 11, fontWeight: "900", letterSpacing: 0.6, textTransform: "uppercase" },
  cueCardTime: { color: MUTED, fontSize: 11, fontWeight: "700" },
  cueCardTitle: { color: TEXT, fontSize: 15, fontWeight: "900", marginBottom: 6 },
  cueCardBody: { color: MUTED, fontSize: 13, lineHeight: 18 },
  clockWrap: { alignItems: "center", marginBottom: 14 },
  clockText: { color: TEXT, fontSize: 56, fontWeight: "300" },
  pausedBadge: { color: AMBER, fontSize: 12, fontWeight: "900", letterSpacing: 1.1, marginTop: 6 },
  primaryPair: { flexDirection: "row", backgroundColor: CARD, borderRadius: 22, borderWidth: 1, borderColor: STROKE, marginBottom: 14, overflow: "hidden" },
  primaryHalf: { flex: 1, alignItems: "center", paddingVertical: 20, paddingHorizontal: 10 },
  primaryDivider: { width: 1, backgroundColor: STROKE, marginVertical: 16 },
  primaryVal: { color: TEXT, fontSize: 30, fontWeight: "300", textAlign: "center" },
  primaryUnit: { color: MUTED, fontSize: 14, fontWeight: "700", marginTop: 2 },
  primaryLabel: { color: MUTED, fontSize: 12, marginTop: 4, textAlign: "center" },
  liveMap: { height: 220, borderRadius: 20, overflow: "hidden", marginBottom: 14 },
  metricGrid: { flexDirection: "row", flexWrap: "wrap", marginBottom: 14 },
  metricTile: { flex: 1, minWidth: 150, backgroundColor: CARD, borderRadius: 16, borderWidth: 1, borderColor: STROKE, padding: 14, alignItems: "center", marginRight: 8, marginBottom: 8 },
  metricValue: { fontSize: 22, fontWeight: "800" },
  metricUnit: { color: MUTED, fontSize: 12, marginTop: 2 },
  metricLabel: { color: MUTED, fontSize: 11, marginTop: 5, textAlign: "center" },
  feedCard: { backgroundColor: CARD, borderRadius: 18, borderWidth: 1, borderColor: STROKE, padding: 14, marginBottom: 14 },
  feedTitle: { color: TEXT, fontWeight: "800", fontSize: 14, marginBottom: 10 },
  splitsCard: { backgroundColor: CARD, borderRadius: 18, borderWidth: 1, borderColor: STROKE, padding: 14, marginBottom: 12 },
  splitsTitle: { color: TEXT, fontWeight: "800", fontSize: 14, marginBottom: 10 },
  splitRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: STROKE },
  splitKm: { color: MUTED, fontWeight: "700", fontSize: 13, width: 72 },
  splitTime: { color: TEXT, fontWeight: "800", fontSize: 13, flex: 1, textAlign: "center" },
  splitPace: { color: ACCENT, fontWeight: "800", fontSize: 13, width: 110, textAlign: "right" },
  hrBlock: { backgroundColor: CARD, borderRadius: 18, borderWidth: 1, borderColor: STROKE, padding: 14, marginBottom: 14 },
  hrLabel: { color: TEXT, fontSize: 14, fontWeight: "800", marginBottom: 10 },
  hrInput: { backgroundColor: BG, borderWidth: 1, borderColor: STROKE, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, color: TEXT, fontSize: 16, fontWeight: "700" },
  controls: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 14, borderTopWidth: 1, borderTopColor: STROKE, backgroundColor: CARD },
  ctrlSecondary: { paddingVertical: 14, paddingHorizontal: 14, borderRadius: 14, borderWidth: 1, borderColor: STROKE, backgroundColor: CARD_2 },
  ctrlSecondaryText: { color: MUTED, fontWeight: "700", fontSize: 13 },
  ctrlPause: { flex: 1, backgroundColor: CARD_2, borderWidth: 1, borderColor: STROKE, borderRadius: 14, paddingVertical: 14, alignItems: "center", marginHorizontal: 10 },
  ctrlResume: { borderColor: GREEN, backgroundColor: "rgba(34,197,94,0.12)" },
  ctrlPauseText: { color: TEXT, fontWeight: "900", fontSize: 15 },
  ctrlFinish: { backgroundColor: GREEN, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 22 },
  ctrlFinishText: { color: "#032213", fontWeight: "900", fontSize: 15 },
  modalOverlayCenter: { flex: 1, backgroundColor: "rgba(0,0,0,0.82)", justifyContent: "center", padding: 24 },
  settingsCard: { backgroundColor: CARD, borderRadius: 24, borderWidth: 1, borderColor: STROKE, maxHeight: "90%", overflow: "hidden" },
  finishCard: { backgroundColor: CARD, borderRadius: 24, borderWidth: 1, borderColor: STROKE, padding: 22, maxHeight: "90%" },
  resumeModalCard: { backgroundColor: CARD, borderRadius: 24, borderWidth: 1, borderColor: STROKE, padding: 22 },
  settingsTitle: { color: TEXT, fontWeight: "900", fontSize: 22, marginBottom: 6 },
  settingsSectionTitle: { color: TEXT, fontSize: 15, fontWeight: "900", marginTop: 8, marginBottom: 10 },
  settingsSectionHint: { color: MUTED, fontSize: 12, lineHeight: 17, marginBottom: 10 },
  goalInputsRow: { flexDirection: "row", marginBottom: 10 },
  goalInputWrap: { flex: 1, marginRight: 8 },
  goalInputLabel: { color: MUTED, fontSize: 11, fontWeight: "800", marginBottom: 6 },
  goalInput: { backgroundColor: BG, borderWidth: 1, borderColor: STROKE, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 12, color: TEXT, fontSize: 15, fontWeight: "800" },
  mapFallback: { backgroundColor: CARD_2, borderWidth: 1, borderColor: STROKE, borderRadius: 18, justifyContent: "center", alignItems: "center" },
  mapFallbackText: { color: MUTED, fontSize: 13, fontWeight: "700" },
  settingsSub: { color: MUTED, fontSize: 13, lineHeight: 18, marginBottom: 16 },
  optionBlock: { marginBottom: 14 },
  optionTitle: { color: TEXT, fontSize: 14, fontWeight: "800", marginBottom: 10 },
  optionWrap: { flexDirection: "row", flexWrap: "wrap" },
  optionChip: { backgroundColor: CARD_2, borderWidth: 1, borderColor: STROKE, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, marginRight: 8, marginBottom: 8 },
  optionChipOn: { backgroundColor: "rgba(96,165,250,0.14)", borderColor: ACCENT },
  optionChipText: { color: MUTED, fontSize: 12, fontWeight: "800" },
  optionChipTextOn: { color: ACCENT },
  toggleRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", backgroundColor: CARD_2, borderWidth: 1, borderColor: STROKE, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 14, marginBottom: 10 },
  toggleTextWrap: { flex: 1, paddingRight: 10 },
  toggleLabel: { color: TEXT, fontSize: 14, fontWeight: "800", marginBottom: 4 },
  toggleHint: { color: MUTED, fontSize: 12, lineHeight: 16 },
  togglePill: { width: 52, height: 30, borderRadius: 999, backgroundColor: BG, borderWidth: 1, borderColor: STROKE, justifyContent: "center", paddingHorizontal: 3 },
  togglePillOn: { backgroundColor: "rgba(34,197,94,0.18)", borderColor: GREEN },
  toggleKnob: { width: 22, height: 22, borderRadius: 22, backgroundColor: MUTED },
  toggleKnobOn: { backgroundColor: GREEN, alignSelf: "flex-end" },
  settingsActionRow: { flexDirection: "row", paddingHorizontal: 22, paddingVertical: 14, borderTopWidth: 1, borderTopColor: STROKE },
  modalGhostBtn: { flex: 1, backgroundColor: CARD_2, borderWidth: 1, borderColor: STROKE, borderRadius: 14, paddingVertical: 14, alignItems: "center", marginRight: 10 },
  modalGhostBtnText: { color: MUTED, fontWeight: "800", fontSize: 14 },
  modalPrimaryBtn: { flex: 1, backgroundColor: ACCENT, borderRadius: 14, paddingVertical: 14, alignItems: "center" },
  modalPrimaryBtnText: { color: "#FFFFFF", fontWeight: "900", fontSize: 14 },
  formInput: { backgroundColor: BG, borderWidth: 1, borderColor: STROKE, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 14, color: TEXT, fontSize: 15, fontWeight: "700", marginBottom: 12 },
  formInputLarge: { minHeight: 90, textAlignVertical: "top" },
  summaryScroll: { padding: 20, paddingBottom: 60 },
  summaryHeader: { alignItems: "center", marginBottom: 16 },
  summaryBadge: { backgroundColor: BG, borderWidth: 1, borderColor: STROKE, borderRadius: 20, paddingHorizontal: 16, paddingVertical: 14, marginBottom: 12 },
  summaryBadgeText: { color: ACCENT, fontWeight: "900", fontSize: 18, letterSpacing: 1 },
  summaryTitle: { color: TEXT, fontWeight: "900", fontSize: 24 },
  summaryDate: { color: MUTED, fontSize: 14, marginTop: 4 },
  summaryMap: { height: 240, borderRadius: 20, overflow: "hidden", marginBottom: 16 },
  summaryHero: { alignItems: "center", marginBottom: 24 },
  summaryHeroValue: { color: TEXT, fontSize: 70, fontWeight: "300" },
  summaryHeroUnit: { color: MUTED, fontSize: 16, fontWeight: "700" },
  summaryGrid: { flexDirection: "row", flexWrap: "wrap", marginBottom: 20 },
  summaryCell: { minWidth: 150, flex: 1, backgroundColor: CARD, borderRadius: 16, borderWidth: 1, borderColor: STROKE, padding: 16, alignItems: "center", marginRight: 10, marginBottom: 10 },
  summaryCellValue: { color: TEXT, fontSize: 22, fontWeight: "900", textAlign: "center" },
  summaryCellLabel: { color: MUTED, fontSize: 12, marginTop: 4 },
  doneBtn: { backgroundColor: ACCENT, borderRadius: 14, paddingVertical: 16, alignItems: "center", marginTop: 16 },
  doneBtnText: { color: "#FFFFFF", fontWeight: "900", fontSize: 16 },
  settingsMiniCardInline: { backgroundColor: CARD_2, borderWidth: 1, borderColor: STROKE, borderRadius: 16, padding: 14, marginBottom: 12 },
  settingsMiniTitle: { color: MUTED, fontSize: 11, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.7, marginBottom: 6 },
  settingsMiniBody: { color: TEXT, fontSize: 15, fontWeight: "700", lineHeight: 20 },
  resumeSummaryRow: { flexDirection: "row", marginBottom: 6 },
  resumeSummaryTile: { flex: 1, backgroundColor: CARD_2, borderWidth: 1, borderColor: STROKE, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 10, alignItems: "center", marginRight: 8 },
  resumeSummaryValue: { color: TEXT, fontSize: 18, fontWeight: "900" },
  resumeSummaryLabel: { color: MUTED, fontSize: 11, fontWeight: "700", marginTop: 4 },
  // Nearby trails
  trailRow:        { flexDirection: "row", alignItems: "center", paddingVertical: 14, paddingHorizontal: 4, borderBottomWidth: 1, gap: 12 },
  trailBadge:      { borderRadius: 8, borderWidth: 1, paddingHorizontal: 7, paddingVertical: 3 },
  trailBadgeText:  { fontSize: 10, fontWeight: "900", letterSpacing: 0.5 },
  trailDist:       { color: MUTED, fontSize: 12, fontWeight: "700" },
  trailName:       { color: TEXT, fontSize: 14, fontWeight: "800", lineHeight: 19 },
  trailSurface:    { color: MUTED, fontSize: 11, marginTop: 3 },
  trailNavBtn:     { borderRadius: 10, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8 },
  trailNavBtnText: { fontSize: 12, fontWeight: "900" },
  trailAttrib:     { color: MUTED, fontSize: 10, textAlign: "center", marginTop: 10, opacity: 0.6 },
  // Pace chart
  paceChartWrap:    { flexDirection: "row", alignItems: "flex-end", height: 120, gap: 4 },
  paceChartCol:     { flex: 1, alignItems: "center" },
  paceChartBarTrack:{ flex: 1, width: "100%", justifyContent: "flex-end", marginVertical: 4 },
  paceChartBar:     { width: "100%", borderRadius: 4 },
  paceChartVal:     { fontSize: 9, fontWeight: "800", textAlign: "center", marginBottom: 2 },
  paceChartLabel:   { color: MUTED, fontSize: 9, fontWeight: "700", textAlign: "center" },
  });
}
