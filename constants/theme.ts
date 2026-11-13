import { Platform } from 'react-native';

export type ThemeId = 'dark' | 'light' | 'vivid' | 'arni' | 'minions' | 'kombat' | 'matrix' | 'ocean' | 'barbie';

export type AppTheme = {
  id: ThemeId;
  name: string;
  emoji: string;
  statusBar: 'light' | 'dark';
  bg: string;
  card: string;
  cardInner: string;
  border: string;
  borderStrong: string;
  text: string;
  muted: string;
  subtle: string;
  accent: string;
  accentSoft: string;
  green: string;
  orange: string;
  cyan: string;
  purple: string;
  pink: string;
  red: string;
  tabActive: string;
  tabBar: string;
  tabBarBorder: string;
};

const dark: AppTheme = {
  id: 'dark',
  name: 'Dark',
  emoji: '🌑',
  statusBar: 'light',
  bg: '#050509',
  card: '#091427',
  cardInner: '#0D1A31',
  border: 'rgba(148,163,184,0.12)',
  borderStrong: 'rgba(59,130,246,0.18)',
  text: '#EAF2FF',
  muted: '#8EA0BD',
  subtle: '#64748B',
  accent: '#60A5FA',
  accentSoft: 'rgba(96,165,250,0.14)',
  green: '#22C55E',
  orange: '#FB923C',
  cyan: '#38BDF8',
  purple: '#A78BFA',
  pink: '#F472B6',
  red: '#EF4444',
  tabActive: '#00ff9f',
  tabBar: '#050509',
  tabBarBorder: '#1a2332',
};

const light: AppTheme = {
  id: 'light',
  name: 'Light',
  emoji: '☀️',
  statusBar: 'dark',
  bg: '#E6EBF5',
  card: '#FFFFFF',
  cardInner: '#EEF2FF',
  border: 'rgba(49,46,129,0.10)',
  borderStrong: 'rgba(79,70,229,0.28)',
  text: '#0C0A24',
  muted: '#4A4490',
  subtle: '#9F9BC8',
  accent: '#4F46E5',
  accentSoft: 'rgba(79,70,229,0.10)',
  green: '#059669',
  orange: '#D97706',
  cyan: '#0891B2',
  purple: '#7C3AED',
  pink: '#DB2777',
  red: '#DC2626',
  tabActive: '#4F46E5',
  tabBar: '#FFFFFF',
  tabBarBorder: '#DDD8FF',
};

const vivid: AppTheme = {
  id: 'vivid',
  name: 'Fire',
  emoji: '🔥',
  statusBar: 'light',
  bg: '#0C0C0C',
  card: '#181818',
  cardInner: '#242424',
  border: 'rgba(255,255,255,0.07)',
  borderStrong: 'rgba(251,146,60,0.40)',
  text: '#FAFAFA',
  muted: '#A3A3A3',
  subtle: '#525252',
  accent: '#FB923C',
  accentSoft: 'rgba(251,146,60,0.14)',
  green: '#4ADE80',
  orange: '#FDBA74',
  cyan: '#38BDF8',
  purple: '#C084FC',
  pink: '#F472B6',
  red: '#F87171',
  tabActive: '#FB923C',
  tabBar: '#0C0C0C',
  tabBarBorder: 'rgba(255,255,255,0.09)',
};

// ── Arni — iron gym gold, classic bodybuilding ────────────────────────────────
const arni: AppTheme = {
  id: 'arni',
  name: 'Arni',
  emoji: '💪',
  statusBar: 'light',
  bg: '#0D0A05',
  card: '#1C1608',
  cardInner: '#261E0C',
  border: 'rgba(212,160,23,0.14)',
  borderStrong: 'rgba(212,160,23,0.38)',
  text: '#F5EDD8',
  muted: '#A8906A',
  subtle: '#6B5C3A',
  accent: '#D4A017',
  accentSoft: 'rgba(212,160,23,0.16)',
  green: '#7CBF7C',
  orange: '#E0752A',
  cyan: '#5AAAD4',
  purple: '#A870D4',
  pink: '#D4608A',
  red: '#D44040',
  tabActive: '#D4A017',
  tabBar: '#0D0A05',
  tabBarBorder: 'rgba(212,160,23,0.20)',
};

// ── Minions — banana yellow on midnight blue ──────────────────────────────────
const minions: AppTheme = {
  id: 'minions',
  name: 'Minions',
  emoji: '🍌',
  statusBar: 'light',
  bg: '#181F38',
  card: '#232E52',
  cardInner: '#2C3A64',
  border: 'rgba(224,208,40,0.14)',
  borderStrong: 'rgba(224,208,40,0.38)',
  text: '#EEF2FF',
  muted: '#8EA8D8',
  subtle: '#4E6292',
  accent: '#E8D028',
  accentSoft: 'rgba(232,208,40,0.16)',
  green: '#44D870',
  orange: '#F09020',
  cyan: '#38C0E0',
  purple: '#B878EE',
  pink: '#E878C0',
  red: '#F04848',
  tabActive: '#E8D028',
  tabBar: '#181F38',
  tabBarBorder: 'rgba(224,208,40,0.16)',
};

// ── Kombat — pure black + stark blood red ────────────────────────────────────
const kombat: AppTheme = {
  id: 'kombat',
  name: 'Kombat',
  emoji: '🩸',
  statusBar: 'light',
  bg: '#080000',
  card: '#140000',
  cardInner: '#1E0000',
  border: 'rgba(220,0,0,0.18)',
  borderStrong: 'rgba(255,20,20,0.40)',
  text: '#FFE8E8',
  muted: '#CC2828',
  subtle: '#661414',
  accent: '#E81010',
  accentSoft: 'rgba(232,16,16,0.14)',
  green: '#44CC55',
  orange: '#DD6622',
  cyan: '#2299BB',
  purple: '#9944BB',
  pink: '#DD3377',
  red: '#FF2222',
  tabActive: '#E81010',
  tabBar: '#080000',
  tabBarBorder: 'rgba(200,0,0,0.22)',
};

// ── Matrix — terminal green on black ─────────────────────────────────────────
const matrix: AppTheme = {
  id: 'matrix',
  name: 'Matrix',
  emoji: '💊',
  statusBar: 'light',
  bg: '#000000',
  card: '#001400',
  cardInner: '#001C00',
  border: 'rgba(0,180,0,0.16)',
  borderStrong: 'rgba(0,210,0,0.36)',
  text: '#CCEEDD',
  muted: '#4A9A5A',
  subtle: '#245530',
  accent: '#00CC33',
  accentSoft: 'rgba(0,204,51,0.14)',
  green: '#00CC33',
  orange: '#88CC00',
  cyan: '#00CCAA',
  purple: '#44BB66',
  pink: '#66CC44',
  red: '#EE4400',
  tabActive: '#00CC33',
  tabBar: '#000000',
  tabBarBorder: 'rgba(0,180,0,0.18)',
};

// ── Ocean — deep sea teal and midnight ────────────────────────────────────────
const ocean: AppTheme = {
  id: 'ocean',
  name: 'Ocean',
  emoji: '🌊',
  statusBar: 'light',
  bg: '#020D18',
  card: '#071E30',
  cardInner: '#0C2A42',
  border: 'rgba(0,180,220,0.14)',
  borderStrong: 'rgba(0,200,240,0.38)',
  text: '#D4F0FF',
  muted: '#5A9AB5',
  subtle: '#2A5570',
  accent: '#00C8E8',
  accentSoft: 'rgba(0,200,232,0.14)',
  green: '#00E8A0',
  orange: '#FF9040',
  cyan: '#00D8F8',
  purple: '#8088FF',
  pink: '#FF70B8',
  red: '#FF5060',
  tabActive: '#00C8E8',
  tabBar: '#020D18',
  tabBarBorder: 'rgba(0,180,220,0.20)',
};

// ── Barbie — hot pink on pure dark ───────────────────────────────────────────
const barbie: AppTheme = {
  id: 'barbie',
  name: 'Barbie',
  emoji: '👛',
  statusBar: 'light',
  bg: '#0C0008',
  card: '#1A0014',
  cardInner: '#26001E',
  border: 'rgba(255,45,120,0.16)',
  borderStrong: 'rgba(255,45,120,0.40)',
  text: '#FFE8F6',
  muted: '#FF7AB8',
  subtle: '#882255',
  accent: '#FF2D78',
  accentSoft: 'rgba(255,45,120,0.14)',
  green: '#44EE88',
  orange: '#FF8844',
  cyan: '#FF66DD',
  purple: '#CC44FF',
  pink: '#FF2D78',
  red: '#FF3355',
  tabActive: '#FF2D78',
  tabBar: '#0C0008',
  tabBarBorder: 'rgba(255,45,120,0.20)',
};

export const themes: Record<ThemeId, AppTheme> = { dark, light, vivid, arni, minions, kombat, matrix, ocean, barbie };

/**
 * Legacy AppColors kept for backward compatibility with screens that haven't
 * migrated to the theme context yet. Always references the dark theme values.
 */
export const AppColors = {
  bg:           dark.bg,
  card:         dark.card,
  cardInner:    dark.cardInner,
  border:       dark.border,
  borderStrong: dark.borderStrong,
  text:         dark.text,
  muted:        dark.muted,
  subtle:       dark.subtle,
  accent:       dark.accent,
  accentSoft:   dark.accentSoft,
  green:        dark.green,
  orange:       dark.orange,
  cyan:         dark.cyan,
  purple:       dark.purple,
  pink:         dark.pink,
  tabActive:    dark.tabActive,
} as const;

export const Fonts = Platform.select({
  ios: {
    sans: 'system-ui',
    serif: 'ui-serif',
    rounded: 'ui-rounded',
    mono: 'ui-monospace',
  },
  default: {
    sans: 'normal',
    serif: 'serif',
    rounded: 'normal',
    mono: 'monospace',
  },
  web: {
    sans: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
    serif: "Georgia, 'Times New Roman', serif",
    rounded: "'SF Pro Rounded', 'Hiragino Maru Gothic ProN', Meiryo, 'MS PGothic', sans-serif",
    mono: "SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace",
  },
});

// Keep the old Colors export for Expo defaults
export const Colors = {
  light: { text: '#11181C', background: '#fff', tint: '#0a7ea4', icon: '#687076', tabIconDefault: '#687076', tabIconSelected: '#0a7ea4' },
  dark: { text: '#ECEDEE', background: '#151718', tint: '#fff', icon: '#9BA1A6', tabIconDefault: '#9BA1A6', tabIconSelected: '#fff' },
};
