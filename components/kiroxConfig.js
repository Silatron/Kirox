import Constants from "expo-constants";

function pickFirstString(values = []) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }
  return "";
}

function safeObjectKeys(obj) {
  return obj && typeof obj === "object" ? Object.keys(obj) : [];
}

const expoExtra = Constants?.expoConfig?.extra || {};
const manifestExtra = Constants?.manifest?.extra || {};
const manifest2Extra =
  Constants?.manifest2?.extra?.expoClient?.extra ||
  Constants?.manifest2?.extra ||
  {};

const processEnv =
  typeof process !== "undefined" && process?.env ? process.env : {};

const KEY_SOURCES = [
  ["expo.extra.geminiKey", expoExtra?.geminiKey],
  ["expo.extra.GEMINI_API_KEY", expoExtra?.GEMINI_API_KEY],
  ["manifest.extra.geminiKey", manifestExtra?.geminiKey],
  ["manifest.extra.GEMINI_API_KEY", manifestExtra?.GEMINI_API_KEY],
  ["manifest2.extra.geminiKey", manifest2Extra?.geminiKey],
  ["manifest2.extra.GEMINI_API_KEY", manifest2Extra?.GEMINI_API_KEY],
  ["process.env.EXPO_PUBLIC_GEMINI_API_KEY", processEnv?.EXPO_PUBLIC_GEMINI_API_KEY],
  ["process.env.GEMINI_API_KEY", processEnv?.GEMINI_API_KEY],
];

function getResolvedKeyEntry() {
  return (
    KEY_SOURCES.find(
      ([, value]) => typeof value === "string" && value.trim()
    ) || null
  );
}

export const GEMINI_API_KEY = (() => {
  const hit = getResolvedKeyEntry();
  return hit ? String(hit[1]).trim() : "";
})();

export function hasGeminiKey() {
  return GEMINI_API_KEY.length > 0;
}

export function getGeminiKeySource() {
  const hit = getResolvedKeyEntry();
  return hit ? hit[0] : "";
}

export function getGeminiDebugInfo() {
  return {
    hasKey: hasGeminiKey(),
    keySource: getGeminiKeySource(),
    availableSources: KEY_SOURCES.filter(
      ([, value]) => typeof value === "string" && value.trim()
    ).map(([path]) => path),
    expoExtraKeys: safeObjectKeys(expoExtra),
    manifestExtraKeys: safeObjectKeys(manifestExtra),
    manifest2ExtraKeys: safeObjectKeys(manifest2Extra),
  };
}

if (!GEMINI_API_KEY) {
  console.warn(
    "Gemini API key not found. Expected app.json / app.config extra or EXPO_PUBLIC_GEMINI_API_KEY."
  );
}

/*
  Important reality check:
  Any Gemini key shipped inside an Expo / React Native client bundle can be extracted.
  This helper improves discovery, fallback resolution, and debugging only.
  A true secret requires a backend or proxy layer.
*/