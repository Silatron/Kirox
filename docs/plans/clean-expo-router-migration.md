# Clean Expo Router Migration for Kirox - Implementation Plan

> **For Hermes:** Use the subagent-driven-development skill to implement this plan task-by-task with two-stage review (spec compliance first, then code quality).

**Goal:** Convert Kirox to a clean, modern Expo Router + TypeScript structure. Completely remove conflicting old React Navigation code, consolidate duplicated components, make the app build and run with a working tab-based UI, while preserving all business logic (workout, nutrition, AI coach, Supabase auth, etc.).

**Architecture:**
- Use Expo Router for file-based routing + Stack + Tabs where appropriate.
- Keep the dark neon theme (`#050509` background, `#00ff9f` accents).
- Move all screens into `app/(tabs)/` for bottom tab navigation.
- Consolidate duplicated JS components from `components/` and `constants/components/` into clean `app/` and `components/` structure (prefer TypeScript where reasonable).
- Keep `lib/` business logic, stores, Supabase, AI engines intact.
- Remove `MainNavigator.tsx`, old `App.js` references, and any React Navigation imports.
- Ensure the app launches to Auth → Dashboard flow.

**Tech Stack:** Expo Router (v4+), React Native, TypeScript (where possible), Supabase, Expo Vector Icons, existing stores/engines.

**Rules:** 
- Bite-sized tasks only.
- TDD-style where tests exist (or create simple verification).
- Frequent commits with clear messages.
- YAGNI — do not add new features.
- DRY — remove all duplication between `components/` and `constants/components/`.

---

### Task 1: Clean project structure and remove conflicts

**Objective:** Delete or move conflicting old files, update package.json if needed, ensure clean starting point.

**Files:**
- Modify: `package.json`
- Delete: `App.js`, `MainNavigator.tsx`
- Move/Clean: Remove duplicate files in `constants/components/`

**Steps:**
1. Update `package.json` to ensure Expo Router dependencies are present and remove unused React Navigation ones if present.
2. Delete `App.js` and `MainNavigator.tsx`.
3. Remove all files in `constants/components/` that duplicate `components/`.
4. Commit: "chore: clean conflicting navigation files and duplicates"

Run after: `cd ~/kirox && npm install && git status`

---

### Task 2: Create proper Expo Router tab layout

**Objective:** Set up `_layout.tsx` with bottom tabs using Expo Router conventions (no React Navigation).

**Files:**
- Create: `app/_layout.tsx` (full tab layout with icons)
- Create: `app/(tabs)/_layout.tsx`
- Modify: `app/index.tsx` → redirect to tabs after auth

**Verification:** Run `npx expo start --clear` and confirm no navigation errors on launch.

---

### Task 3: Migrate Dashboard as first tab

**Objective:** Convert `DashboardScreen.js` to work as `app/(tabs)/index.tsx` with proper imports and dark theme.

**Files:**
- Create/Modify: `app/(tabs)/index.tsx` (use DashboardScreen logic)
- Update imports to remove old navigation.

**Steps:** Follow TDD — check it renders without errors.

---

### Task 4: Migrate remaining tabs (Workout, Nutrition, Calendar, Settings)

**Objective:** Create route files for each tab and ensure they load the existing screen components cleanly.

**Files:**
- `app/(tabs)/workout.tsx`
- `app/(tabs)/nutrition.tsx`
- `app/(tabs)/calendar.tsx`
- `app/(tabs)/settings.tsx`

Each should wrap the corresponding component with proper props/context.

---

### Task 5: Consolidate components and fix imports

**Objective:** Remove all duplication. Make sure every screen imports from the canonical `components/` location. Fix broken imports across the app.

**Files:** Update all screens that import from wrong locations. Delete `constants/components/` entirely once clean.

---

### Task 6: Polish auth flow and final verification

**Objective:** Ensure AuthScreen flows correctly into tabs. Fix any remaining TypeScript/JS errors. Update README with current structure.

**Verification commands:**
```bash
cd ~/kirox
npm run build   # or npx expo doctor
npx expo start --clear
```

**Final commit:** "feat: complete clean Expo Router migration with consolidated structure"

---

**After all tasks:** Run full verification, test on simulator if possible, and provide a summary of what was changed.

Plan created on 2026-04-11. Ready for execution.