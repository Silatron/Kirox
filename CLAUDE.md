# Kirox — Claude Code Guide

## Project Overview

Kirox is an AI-powered Personal Operating System built with React Native / Expo. It turns goals into plans, plans into actions, and actions into results — covering workout logging, nutrition tracking, AI coaching, a calendar planner, and todo/shopping lists.

- **Expo account:** `silatron`
- **Bundle ID:** `com.silatron.kirox`
- **Primary tester:** Steve (Android, Expo Go)

## Tech Stack

- Expo SDK ~54, React Native 0.81.5, React 19.1.0
- Expo Router v6 (file-based routing)
- Supabase (auth + data) — client in `lib/supabase.js`
- `newArchEnabled: true` — required by react-native-reanimated 4.x, do not disable
- TypeScript for layouts, hooks, and constants; JavaScript for most screens and business logic

## Architecture

```
app/
  _layout.tsx          # Root Stack — splash, fonts, auth→tabs flow
  index.tsx            # Session listener; redirects to /(tabs) on auth
  (tabs)/
    _layout.tsx        # Bottom tab bar (Dashboard, Workout, Nutrition, Calendar, Settings)
    index.tsx          # Dashboard
    workout.tsx
    nutrition.tsx
    calendar.tsx
    settings.tsx
  clock.tsx            # Full-screen clock (pushed from dashboard)
  todo.tsx             # Full-screen todo (pushed from dashboard)

components/            # All UI screens, stores, AI helpers
lib/                   # Core business logic, Supabase client, engines
constants/
  theme.ts             # AppColors, Fonts — source of truth for styling
```

## Theme

All new screens should use `AppColors` from `constants/theme.ts`:

- Background: `#050509`
- Card: `#091427`
- Accent (blue): `#60A5FA`
- Tab active tint: `#00ff9f`
- Text: `#EAF2FF`

Legacy JS screens carry their own inline colour values — migrate to `AppColors` over time, but don't refactor unless the screen is already being touched.

## Environment Variables

Supabase credentials are injected via `EXPO_PUBLIC_*` env vars (not committed). They must be set in `.env` or EAS secrets before building.

## Common Commands

```bash
npx expo start --clear        # Start dev server
npx expo run:ios              # Run on iOS simulator
npx expo run:android          # Run on Android device/emulator
npx expo-doctor               # Check project health
eas build --profile preview   # Internal distribution build
eas build --profile production --platform android
```

## EAS Build Profiles

- `development` — dev client, iOS simulator
- `preview` — internal distribution (Expo Go compatible for Steve)
- `production` — auto-increments version, store-ready

## Key Conventions

- Prefer editing existing files over creating new ones.
- Don't migrate legacy JS screens to TypeScript unless explicitly asked.
- Don't add comments or docstrings to code you didn't change.
- `newArchEnabled: true` must stay on — do not change it.
- Stores (workout, nutrition, todo, shopping) live in `components/` as plain JS modules.
- Business logic (progression, fatigue, AI coach) lives in `lib/`.
