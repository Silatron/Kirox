// components/ui/KIcon.js
// One icon set for the whole app. Pass an Ionicons name, or one of the emoji the
// older screens used — it's mapped to a clean line icon so screens can switch over
// without rewriting their data. Unknown emoji fall back to the emoji itself.

import { Ionicons } from "@expo/vector-icons";
import { Text, View } from "react-native";

const EMOJI_TO_ICON = {
  "📋": "list-outline",
  "🔔": "notifications-outline",
  "📅": "calendar-outline",
  "🗓️": "calendar-outline",
  "🏋": "barbell-outline",
  "🏋️": "barbell-outline",
  "💪": "barbell-outline",
  "🏃": "walk-outline",
  "🚴": "bicycle-outline",
  "🎙": "mic-outline",
  "🎙️": "mic-outline",
  "🔥": "flame-outline",
  "⚠️": "alert-circle-outline",
  "✓": "checkmark",
  "✅": "checkmark-circle-outline",
  "🎯": "flag-outline",
  "💰": "wallet-outline",
  "❤️": "heart-outline",
  "🩺": "medkit-outline",
  "🧠": "sparkles-outline",
  "🤖": "sparkles-outline",
  "✨": "sparkles-outline",
  "🍽": "restaurant-outline",
  "🍽️": "restaurant-outline",
  "🥗": "nutrition-outline",
  "💧": "water-outline",
  "😴": "moon-outline",
  "🌙": "moon-outline",
  "☀️": "sunny-outline",
  "🛒": "cart-outline",
  "📈": "trending-up-outline",
  "📊": "stats-chart-outline",
  "📷": "camera-outline",
  "📸": "camera-outline",
  "⚖️": "scale-outline",
  "⏰": "alarm-outline",
  "⏱": "timer-outline",
  "⏱️": "timer-outline",
  "🏆": "trophy-outline",
  "📝": "create-outline",
  "📚": "book-outline",
  "💼": "briefcase-outline",
  "🏠": "home-outline",
  "👨‍👩‍👧": "people-outline",
  "👪": "people-outline",
  "🧭": "compass-outline",
  "⚙️": "settings-outline",
  "🔧": "construct-outline",
  "🗑": "trash-outline",
  "🗑️": "trash-outline",
};

export function iconNameFor(nameOrEmoji) {
  const key = String(nameOrEmoji || "").trim();
  if (EMOJI_TO_ICON[key]) return EMOJI_TO_ICON[key];
  // Already an Ionicons name ("calendar-outline")
  if (/^[a-z0-9-]+$/.test(key) && Ionicons.glyphMap?.[key] != null) return key;
  return null;
}

/**
 * <KIcon name="calendar-outline" size={18} color="#fff" />
 * <KIcon name="📋" ... />                       // mapped to list-outline
 * badge: draws the icon in a soft round tile of `color` (for cards and rows)
 */
export default function KIcon({ name, size = 18, color = "#EAF2FF", badge = false, badgeSize, style }) {
  const icon = iconNameFor(name);
  const glyph = icon ? (
    <Ionicons name={icon} size={size} color={color} />
  ) : (
    <Text style={{ fontSize: size, color }}>{name}</Text>
  );
  if (!badge) return style ? <View style={style}>{glyph}</View> : glyph;
  const box = badgeSize || Math.round(size * 2.1);
  return (
    <View
      style={[
        {
          width: box,
          height: box,
          borderRadius: Math.round(box * 0.32),
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: `${color}1F`,
          borderWidth: 1,
          borderColor: `${color}33`,
        },
        style,
      ]}
    >
      {glyph}
    </View>
  );
}
