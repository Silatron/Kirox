import React, { useMemo } from "react";
import { View, Text, StyleSheet } from "react-native";
import Svg, { Circle, Rect, Ellipse, Path, G, Defs, RadialGradient, Stop } from "react-native-svg";
import { useTheme } from "../contexts/ThemeContext";

// Map from workout group names to canonical muscle keys
const GROUP_TO_KEY = {
  "Chest": "chest",
  "Back": "back",
  "Shoulders": "shoulders",
  "Biceps": "biceps",
  "Triceps": "triceps",
  "Core": "core",
  "Legs - Quads": "quads",
  "Legs - Hamstrings": "hamstrings",
  "Legs - Glutes": "glutes",
  "Legs - Calves": "calves",
  "Conditioning": "conditioning",
  "Isometric / Rehab": "core",
};

const MUSCLE_COLORS = {
  chest:      "#3b82f6",
  back:       "#10b981",
  shoulders:  "#f59e0b",
  biceps:     "#ec4899",
  triceps:    "#f43f5e",
  core:       "#06b6d4",
  quads:      "#8b5cf6",
  hamstrings: "#7c3aed",
  glutes:     "#a78bfa",
  calves:     "#c4b5fd",
  conditioning: "#ef4444",
};

const BODY_FILL  = "#0d1e35";   // inactive muscle — dark navy
const OUTLINE    = "#1e3a5f";   // silhouette outline stroke
const SKIN       = "#1a2f4a";   // head/neck fill

function setIntensityOpacity(sets) {
  if (!sets || sets === 0) return null;
  if (sets <= 2) return 0.55;
  if (sets <= 5) return 0.75;
  if (sets <= 9) return 0.90;
  return 1;
}

function muscleFill(key, muscleData) {
  const sets = muscleData[key] || 0;
  const opacity = setIntensityOpacity(sets);
  if (!opacity) return BODY_FILL;
  const hex = MUSCLE_COLORS[key] || "#60a5fa";
  return hex;
}

function muscleOpacity(key, muscleData) {
  const sets = muscleData[key] || 0;
  return setIntensityOpacity(sets) || 1;
}

// ─── Front View ───────────────────────────────────────────────────────────────
function FrontBody({ muscleData, sex }) {
  const isFemale = sex === "female";
  const hipW  = isFemale ? 24 : 19;   // half-hip width from centre
  const shoulderW = isFemale ? 20 : 24; // half-shoulder from centre

  function m(key) { return muscleFill(key, muscleData); }
  function o(key) { return muscleOpacity(key, muscleData); }

  const CX = 60; // centreline

  return (
    <Svg width={120} height={264} viewBox="0 0 120 264">
      {/* ── Silhouette outline path ── */}
      <Path
        d={`
          M ${CX} 6
          a 14 14 0 1 1 0.01 0 Z
          M ${CX - 7} 32 L ${CX + 7} 32
          C ${CX + 7} 38 ${CX + shoulderW + 12} 42 ${CX + shoulderW + 12} 56
          L ${CX + shoulderW + 12} 90
          C ${CX + shoulderW + 12} 92 ${CX + shoulderW + 4} 94 ${CX + shoulderW + 4} 120
          C ${CX + hipW + 2} 122 ${CX + hipW + 4} 132 ${CX + hipW + 2} 138
          L ${CX + hipW - 2} 186
          C ${CX + hipW - 4} 200 ${CX + hipW - 6} 220 ${CX + hipW - 6} 242
          L ${CX - 4} 242
          L ${CX - 4} 190
          L ${CX + 4} 190
          L ${CX + 4} 242
          L ${CX - (hipW - 6)} 242
          C ${CX - (hipW - 6)} 220 ${CX - (hipW - 4)} 200 ${CX - (hipW - 2)} 186
          L ${CX - (hipW - 2)} 138
          C ${CX - (hipW + 2)} 132 ${CX - (hipW + 4)} 122 ${CX - (hipW + 2)} 120
          C ${CX - (shoulderW + 4)} 94 ${CX - (shoulderW + 12)} 92 ${CX - (shoulderW + 12)} 90
          L ${CX - (shoulderW + 12)} 56
          C ${CX - (shoulderW + 12)} 42 ${CX - 7} 38 ${CX - 7} 32
          Z
        `}
        fill={BODY_FILL}
        stroke={OUTLINE}
        strokeWidth={1}
      />

      {/* ── Head ── */}
      <Circle cx={CX} cy={18} r={14} fill={SKIN} stroke={OUTLINE} strokeWidth={0.8} />

      {/* ── Neck ── */}
      <Rect x={CX - 5} y={31} width={10} height={12} rx={3} fill={SKIN} />

      {/* ── Shoulders (deltoids) ── */}
      <Ellipse cx={CX - shoulderW - 2} cy={56} rx={12} ry={9}
        fill={m("shoulders")} opacity={o("shoulders")} stroke={OUTLINE} strokeWidth={0.5} />
      <Ellipse cx={CX + shoulderW + 2} cy={56} rx={12} ry={9}
        fill={m("shoulders")} opacity={o("shoulders")} stroke={OUTLINE} strokeWidth={0.5} />

      {/* ── Chest (pecs) ── */}
      <Rect x={CX - 18} y={42} width={15} height={26} rx={5}
        fill={m("chest")} opacity={o("chest")} stroke={OUTLINE} strokeWidth={0.5} />
      <Rect x={CX + 3} y={42} width={15} height={26} rx={5}
        fill={m("chest")} opacity={o("chest")} stroke={OUTLINE} strokeWidth={0.5} />

      {/* ── Biceps (upper arms front) ── */}
      <Rect x={CX - (shoulderW + 12)} y={62} width={12} height={28} rx={6}
        fill={m("biceps")} opacity={o("biceps")} stroke={OUTLINE} strokeWidth={0.5} />
      <Rect x={CX + shoulderW} y={62} width={12} height={28} rx={6}
        fill={m("biceps")} opacity={o("biceps")} stroke={OUTLINE} strokeWidth={0.5} />

      {/* ── Forearms ── */}
      <Rect x={CX - (shoulderW + 11)} y={92} width={10} height={26} rx={5}
        fill={BODY_FILL} stroke={OUTLINE} strokeWidth={0.5} />
      <Rect x={CX + shoulderW + 1} y={92} width={10} height={26} rx={5}
        fill={BODY_FILL} stroke={OUTLINE} strokeWidth={0.5} />

      {/* ── Core / Abs ── */}
      <Rect x={CX - 15} y={68} width={30} height={48} rx={5}
        fill={m("core")} opacity={o("core")} stroke={OUTLINE} strokeWidth={0.5} />
      {/* Abs grid lines */}
      {(muscleData["core"] || 0) > 0 && [80, 90, 100].map(y => (
        <Path key={y} d={`M ${CX - 13} ${y} L ${CX + 13} ${y}`}
          stroke={OUTLINE} strokeWidth={0.6} opacity={0.5} />
      ))}
      {(muscleData["core"] || 0) > 0 && (
        <Path d={`M ${CX} 68 L ${CX} 116`}
          stroke={OUTLINE} strokeWidth={0.6} opacity={0.5} />
      )}

      {/* ── Hip / pelvis ── */}
      <Rect x={CX - hipW} y={116} width={hipW * 2} height={18} rx={7}
        fill={BODY_FILL} stroke={OUTLINE} strokeWidth={0.5} />

      {/* ── Quads ── */}
      <Rect x={CX - hipW + 1} y={134} width={hipW - 4} height={50} rx={8}
        fill={m("quads")} opacity={o("quads")} stroke={OUTLINE} strokeWidth={0.5} />
      <Rect x={CX + 3} y={134} width={hipW - 4} height={50} rx={8}
        fill={m("quads")} opacity={o("quads")} stroke={OUTLINE} strokeWidth={0.5} />

      {/* ── Calves (front) ── */}
      <Rect x={CX - hipW + 3} y={188} width={hipW - 8} height={46} rx={7}
        fill={m("calves")} opacity={o("calves")} stroke={OUTLINE} strokeWidth={0.5} />
      <Rect x={CX + 5} y={188} width={hipW - 8} height={46} rx={7}
        fill={m("calves")} opacity={o("calves")} stroke={OUTLINE} strokeWidth={0.5} />

      {/* ── Feet ── */}
      <Rect x={CX - hipW + 2} y={234} width={hipW - 4} height={8} rx={3}
        fill={SKIN} stroke={OUTLINE} strokeWidth={0.5} />
      <Rect x={CX + 4} y={234} width={hipW - 4} height={8} rx={3}
        fill={SKIN} stroke={OUTLINE} strokeWidth={0.5} />
    </Svg>
  );
}

// ─── Back View ────────────────────────────────────────────────────────────────
function BackBody({ muscleData, sex }) {
  const isFemale = sex === "female";
  const hipW  = isFemale ? 24 : 19;
  const shoulderW = isFemale ? 20 : 24;

  function m(key) { return muscleFill(key, muscleData); }
  function o(key) { return muscleOpacity(key, muscleData); }

  const CX = 60;

  return (
    <Svg width={120} height={264} viewBox="0 0 120 264">
      {/* ── Silhouette (same outline, mirrored feel) ── */}
      <Path
        d={`
          M ${CX} 6
          a 14 14 0 1 1 0.01 0 Z
          M ${CX - 7} 32 L ${CX + 7} 32
          C ${CX + 7} 38 ${CX + shoulderW + 12} 42 ${CX + shoulderW + 12} 56
          L ${CX + shoulderW + 12} 90
          C ${CX + shoulderW + 12} 92 ${CX + shoulderW + 4} 94 ${CX + shoulderW + 4} 120
          C ${CX + hipW + 2} 122 ${CX + hipW + 4} 132 ${CX + hipW + 2} 138
          L ${CX + hipW - 2} 186
          C ${CX + hipW - 4} 200 ${CX + hipW - 6} 220 ${CX + hipW - 6} 242
          L ${CX - 4} 242
          L ${CX - 4} 190
          L ${CX + 4} 190
          L ${CX + 4} 242
          L ${CX - (hipW - 6)} 242
          C ${CX - (hipW - 6)} 220 ${CX - (hipW - 4)} 200 ${CX - (hipW - 2)} 186
          L ${CX - (hipW - 2)} 138
          C ${CX - (hipW + 2)} 132 ${CX - (hipW + 4)} 122 ${CX - (hipW + 2)} 120
          C ${CX - (shoulderW + 4)} 94 ${CX - (shoulderW + 12)} 92 ${CX - (shoulderW + 12)} 90
          L ${CX - (shoulderW + 12)} 56
          C ${CX - (shoulderW + 12)} 42 ${CX - 7} 38 ${CX - 7} 32
          Z
        `}
        fill={BODY_FILL}
        stroke={OUTLINE}
        strokeWidth={1}
      />

      {/* ── Head (back of head - no face features) ── */}
      <Circle cx={CX} cy={18} r={14} fill={SKIN} stroke={OUTLINE} strokeWidth={0.8} />

      {/* ── Neck ── */}
      <Rect x={CX - 5} y={31} width={10} height={12} rx={3} fill={SKIN} />

      {/* ── Shoulders (rear deltoids) ── */}
      <Ellipse cx={CX - shoulderW - 2} cy={56} rx={12} ry={9}
        fill={m("shoulders")} opacity={o("shoulders")} stroke={OUTLINE} strokeWidth={0.5} />
      <Ellipse cx={CX + shoulderW + 2} cy={56} rx={12} ry={9}
        fill={m("shoulders")} opacity={o("shoulders")} stroke={OUTLINE} strokeWidth={0.5} />

      {/* ── Traps ── */}
      <Path d={`M ${CX - 14} 35 Q ${CX - shoulderW - 2} 44 ${CX - shoulderW + 2} 52
               L ${CX + shoulderW - 2} 52 Q ${CX + shoulderW + 2} 44 ${CX + 14} 35 Z`}
        fill={m("back")} opacity={o("back")} stroke={OUTLINE} strokeWidth={0.5} />

      {/* ── Lats / upper back ── */}
      <Path d={`M ${CX - 20} 48 L ${CX - 20} 90 Q ${CX - 16} 116 ${CX - 15} 116
               L ${CX + 15} 116 Q ${CX + 16} 116 ${CX + 20} 90
               L ${CX + 20} 48 Q ${CX} 62 ${CX - 20} 48 Z`}
        fill={m("back")} opacity={o("back")} stroke={OUTLINE} strokeWidth={0.5} />

      {/* ── Spine line ── */}
      {(muscleData["back"] || 0) > 0 && (
        <Path d={`M ${CX} 42 L ${CX} 116`}
          stroke={OUTLINE} strokeWidth={0.8} opacity={0.4} />
      )}

      {/* ── Triceps (back of upper arms) ── */}
      <Rect x={CX - (shoulderW + 12)} y={62} width={12} height={28} rx={6}
        fill={m("triceps")} opacity={o("triceps")} stroke={OUTLINE} strokeWidth={0.5} />
      <Rect x={CX + shoulderW} y={62} width={12} height={28} rx={6}
        fill={m("triceps")} opacity={o("triceps")} stroke={OUTLINE} strokeWidth={0.5} />

      {/* ── Forearms (back) ── */}
      <Rect x={CX - (shoulderW + 11)} y={92} width={10} height={26} rx={5}
        fill={BODY_FILL} stroke={OUTLINE} strokeWidth={0.5} />
      <Rect x={CX + shoulderW + 1} y={92} width={10} height={26} rx={5}
        fill={BODY_FILL} stroke={OUTLINE} strokeWidth={0.5} />

      {/* ── Glutes ── */}
      <Ellipse cx={CX - hipW / 2 + 1} cy={134} rx={hipW / 2 - 1} ry={14}
        fill={m("glutes")} opacity={o("glutes")} stroke={OUTLINE} strokeWidth={0.5} />
      <Ellipse cx={CX + hipW / 2 - 1} cy={134} rx={hipW / 2 - 1} ry={14}
        fill={m("glutes")} opacity={o("glutes")} stroke={OUTLINE} strokeWidth={0.5} />

      {/* ── Hamstrings ── */}
      <Rect x={CX - hipW + 1} y={148} width={hipW - 4} height={40} rx={8}
        fill={m("hamstrings")} opacity={o("hamstrings")} stroke={OUTLINE} strokeWidth={0.5} />
      <Rect x={CX + 3} y={148} width={hipW - 4} height={40} rx={8}
        fill={m("hamstrings")} opacity={o("hamstrings")} stroke={OUTLINE} strokeWidth={0.5} />

      {/* ── Calves (back) ── */}
      <Rect x={CX - hipW + 3} y={192} width={hipW - 8} height={42} rx={7}
        fill={m("calves")} opacity={o("calves")} stroke={OUTLINE} strokeWidth={0.5} />
      <Rect x={CX + 5} y={192} width={hipW - 8} height={42} rx={7}
        fill={m("calves")} opacity={o("calves")} stroke={OUTLINE} strokeWidth={0.5} />

      {/* ── Feet ── */}
      <Rect x={CX - hipW + 2} y={234} width={hipW - 4} height={8} rx={3}
        fill={SKIN} stroke={OUTLINE} strokeWidth={0.5} />
      <Rect x={CX + 4} y={234} width={hipW - 4} height={8} rx={3}
        fill={SKIN} stroke={OUTLINE} strokeWidth={0.5} />
    </Svg>
  );
}

// ─── Legend entry ─────────────────────────────────────────────────────────────
function LegendItem({ label, color, sets }) {
  const { theme } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: theme.cardInner, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 5, borderWidth: 1, borderColor: theme.border }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
      <Text style={{ color: theme.text, fontSize: 11, fontWeight: "700" }}>{label}</Text>
      <Text style={{ color: theme.muted, fontSize: 10, fontWeight: "800" }}>{sets}s</Text>
    </View>
  );
}

// ─── Main export ──────────────────────────────────────────────────────────────
export default function MuscleMapSvg({ muscleGroupSets = {}, sex = "male" }) {
  const { theme } = useTheme();
  const st = useMemo(() => StyleSheet.create({
    container: { alignItems: "center", paddingVertical: 8 },
    figures: { flexDirection: "row", gap: 8, marginBottom: 12 },
    figureWrap: { alignItems: "center" },
    viewLabel: { color: theme.muted, fontSize: 9, fontWeight: "900", letterSpacing: 1.5, textTransform: "uppercase", marginTop: 4 },
    legend: { flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "center", paddingHorizontal: 8 },
    emptyNote: { color: theme.muted, fontSize: 13, fontWeight: "600", textAlign: "center", marginTop: 8 },
    totalNote: { color: theme.muted, fontSize: 11, marginTop: 10, textAlign: "center" },
  }), [theme]);

  // Convert group names → canonical keys
  const muscleData = {};
  Object.entries(muscleGroupSets).forEach(([group, sets]) => {
    const key = GROUP_TO_KEY[group];
    if (key) muscleData[key] = (muscleData[key] || 0) + sets;
  });

  const trainedGroups = Object.entries(muscleGroupSets)
    .filter(([, sets]) => sets > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8);

  const totalSets = trainedGroups.reduce((s, [, n]) => s + n, 0);

  return (
    <View style={st.container}>
      <View style={st.figures}>
        <View style={st.figureWrap}>
          <FrontBody muscleData={muscleData} sex={sex} />
          <Text style={st.viewLabel}>FRONT</Text>
        </View>
        <View style={st.figureWrap}>
          <BackBody muscleData={muscleData} sex={sex} />
          <Text style={st.viewLabel}>BACK</Text>
        </View>
      </View>

      {trainedGroups.length > 0 ? (
        <View style={st.legend}>
          {trainedGroups.map(([group, sets]) => {
            const key = GROUP_TO_KEY[group] || "core";
            return (
              <LegendItem
                key={group}
                label={group.replace("Legs - ", "")}
                color={MUSCLE_COLORS[key] || "#60a5fa"}
                sets={sets}
              />
            );
          })}
        </View>
      ) : (
        <Text style={st.emptyNote}>No workouts logged this week yet.</Text>
      )}

      {totalSets > 0 && (
        <Text style={st.totalNote}>{totalSets} sets across {trainedGroups.length} muscle group{trainedGroups.length !== 1 ? "s" : ""} this week</Text>
      )}
    </View>
  );
}
