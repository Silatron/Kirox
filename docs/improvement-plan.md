# Kirox Project — Comprehensive Improvement Plan
**Date:** April 11, 2026  
**Author:** Claude (via Hermes review)  
**Current State:** Post-Expo Router migration with significant legacy debt

## Executive Summary

The project has a solid modern foundation (Expo Router, EAS builds, Supabase auth, distinctive neon dark theme). However, it is carrying substantial technical debt from the previous monolithic `KiroxMainApp.js` architecture. The Dashboard remains a 600+ line god component, most business logic lives in large untyped JavaScript files, and state management is fragmented across multiple AsyncStorage-based stores.

**Overall Quality:** 6.5/10

**Primary Goals:**
1. Improve maintainability and developer experience
2. Enable faster feature development for Steve
3. Reduce bugs and improve performance
4. Fully leverage TypeScript and modern React Native patterns

---

## Prioritized Roadmap

### Phase 1 — High Priority (1–3 days)

**1.1 Break Up the Monolithic Dashboard (Highest Priority)**
- Extract `app/(tabs)/index.tsx` into multiple focused components:
  - `components/dashboard/SnapshotCard.tsx`
  - `components/dashboard/WeatherCard.tsx`
  - `components/dashboard/QuickActions.tsx`
  - `components/dashboard/TodoList.tsx`
  - `components/dashboard/WeeklyProgress.tsx`
- Move inline styles to use `useThemeColor()` and shared styled components
- Add proper loading states and error boundaries

**1.2 Centralize State Management**
- Replace the multiple legacy stores (`nutritionStore.js`, `workoutStore.js`, `todoStore.js`, etc.) with a single Zustand store (`stores/useKiroxStore.ts`)
- Add proper TypeScript interfaces
- Migrate critical data to Supabase tables with realtime subscriptions where appropriate

**1.3 Navigation Cleanup**
- Replace all remaining `alert()` navigation placeholders with proper `expo-router` navigation (`useRouter`, `router.push`)
- Standardize tab navigation patterns

### Phase 2 — Medium Priority (1 week)

**2.1 Full TypeScript Conversion**
- Convert all major `.js` files to `.tsx`
- Generate and use Supabase types (`supabase/types.ts`)
- Add strict TypeScript configuration

**2.2 Theme System Consolidation**
- Fully utilize and expand `constants/theme.ts`
- Create `ThemeProvider` if needed
- Ensure 100% usage of `useThemeColor()` and `Themed*` components

**2.3 Performance & Architecture Improvements**
- Add React Query / TanStack Query for data fetching and caching
- Extract shared utilities (`lib/utils/`)
- Implement memoization and `React.memo` on list items
- Add FlashList for long scrolling lists

### Phase 3 — Long-term / Polish

- Comprehensive error boundaries and user feedback
- Unit and integration tests (especially for stores and dashboard logic)
- Strict ESLint + Prettier configuration
- Documentation for new architecture
- Automated testing in CI/CD

---

## Specific File Targets

**Files to Refactor First:**
- `app/(tabs)/index.tsx` (Dashboard — main target)
- `components/` (legacy JS files — prioritize largest ones)
- All `*Store.js` files in components/lib
- `constants/theme.ts` (expand and enforce)

**New Files to Create:**
- `stores/useKiroxStore.ts`
- `types/` directory with interfaces
- `components/dashboard/*` (modular components)
- `components/ui/` (reusable primitives)
- `lib/utils/` (shared helpers)
- `docs/architecture.md`

---

## Acceptance Criteria for Phase 1

- Dashboard is under 200 lines and composed of clean sub-components
- All state lives in one typed Zustand store (no more direct AsyncStorage in components)
- No more `alert()` for navigation
- All new code is fully TypeScript compliant
- Theme is consistently applied via hooks
- App still builds and functions identically on Android

---

## Recommendations for Hermes Usage

- Use `writing-plans` skill before starting any major refactor
- Use `test-driven-development` + `systematic-debugging` for complex changes
- Load the `kirox-project` skill at the start of every session
- After each major improvement, update this improvement plan

---

**Next Action:**  
Begin **Phase 1.1** — Breaking up the Dashboard component.

Would you like to proceed with implementing the first refactor now?

**Last Updated:** April 11, 2026
**Status:** Approved and ready for execution