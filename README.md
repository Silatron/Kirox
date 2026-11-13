# Kirox — AI-powered Personal Operating System

> Goals → Plans → Actions → Results

## Product Focus

Kirox core loop is:

Plan the week -> train live -> log what actually happened -> adapt the next plan.

The app is structured as one product with separated modules:

- Planner (week plan, calendar, nutrition, recovery, goals, adaptation)
- Live Coach (active workout execution, set tracking, cues, load/reps capture, debrief)
- Training Memory (stores outcomes and feeds adaptation)
- Gym Mode (optional advanced kiosk/CCTV/member workflows)

Gym Mode is intentionally optional so solo users are not forced through commercial gym setup.

## Coach Brain

Kirox now includes a dedicated Coach Brain foundation layer:

- Persistent athlete snapshot (goals, readiness, sleep, streak, active session, weight trend)
- Persistent conversation memory (recent athlete topics and coach guidance)
- Shared context injection into AI surfaces (dashboard, trainer, planner, workout)

This keeps responses grounded in long-term athlete history rather than only the latest prompt.

## Current Structure (Post Clean Expo Router Migration)

**Architecture:**
- **Expo Router v4+** for file-based routing (Stack for auth + Tabs for main app)
- Dark neon theme (background `#050509`, accent `#00ff9f`)
- TypeScript where applicable (layouts, hooks, utils); core screens in JS with business logic in `/lib`
- Supabase for auth and data
- Zustand-like stores in components for workout, nutrition, todos, etc.
- Consolidated components (duplicates from `constants/components/` removed)
- Haptic feedback on tabs

**Key Files:**
- `app/_layout.tsx` - Root Stack (handles Splash, fonts, auth → tabs flow)
- `app/index.tsx` - Auth flow with session listener; redirects to `/(tabs)` on successful auth
- `app/(tabs)/_layout.tsx` - Bottom Tabs with Ionicons + custom HapticTab
- `app/(tabs)/index.tsx` - Dashboard (migrated from DashboardScreen.js)
- `app/(tabs)/workout.tsx`, `nutrition.tsx`, `calendar.tsx`, `settings.tsx` - Tab screens
- `components/AuthScreen.js` - Full featured sign in/up/forgot with Supabase
- `components/` - All UI, stores, AI helpers, screens
- `lib/` - Core business logic, Supabase client, AI engines, progression, cloud sync

**Flow:**
1. App loads → `app/index.tsx` checks Supabase session.
2. No session → Shows `AuthScreen`.
3. Auth succeeds (sign in or sign up) → Auto-redirects to tabs via `<Redirect href="/(tabs)" />`.
4. Tabs provide access to Dashboard, Workout, Nutrition, Calendar, Settings.
5. All original functionality preserved (AI coach, workout logging, nutrition tracking, notifications, etc.).

**Verification:**
- `npx expo-doctor`: All checks passed.
- No remaining React Navigation conflicts in routing (haptic-tab adapted).
- Lint issues addressed for auth and dashboard (unescaped entities).
- App launches cleanly to auth → tabs.
- Remaining lint warnings are non-blocking (mostly in legacy screens; not addressed per YAGNI).

**Setup:**
```bash
cd kirox
npm install
npx expo start --clear
```

**Next Steps (if any):** Test full end-to-end flows on device/simulator (auth, workout start, AI chat, data persistence). Migration complete.

---

*Original README content archived in plan; this reflects the clean post-migration state as of 2026-04-11.*

*Migration completed following clean-expo-router-migration.md plan Tasks 1-6.*