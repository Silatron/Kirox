# Kirox AI Trainer Path Forward

## Product Goal

Kirox should behave like a practical personal trainer substitute: it recognises the user, knows the planned session, watches execution, records the workout, gives timely cues, adapts the plan, and remembers what it learned.

## Core Principle

Use deterministic systems for truth and safety. Use AI for perception, coaching language, summarisation, and personalisation.

## Phase 1: Reliable Single-User Coach

- Session brain controls lifecycle: idle, active set, rest, safety pause, complete.
- Phone camera and CCTV camera both feed the same session brain.
- Every camera observation includes confidence.
- Low-confidence observations do not auto-log.
- Safety flags pause the session and require user reset.
- Reps and weight are stored as confirmed, camera-estimated, planned, or unknown.
- Manual and voice fallback exist for unclear weight or reps.
- Post-session debrief explains what Kirox recorded, what was uncertain, and what it learned.

## Phase 2: Learning Loop

- Trainer memory stores exercise-level patterns: best loads, form scores, cues, corrections, safety flags, and camera reliability.
- AI Trainer chat uses trainer memory as high-priority context.
- Workout generator uses trainer memory to set better starting loads, regressions, substitutions, and coaching cues.
- Weekly review turns workout, nutrition, recovery, and trainer memory into plan adjustments.

## Phase 3: Voice-First Gym Flow

- Entry recognition: "Good morning Steve."
- Session announcement: "Today is Push, scheduled for 60 minutes."
- Wake phrase: "Kirox begin."
- In-session commands: start, stop, that was 30kg, add rep, skip, pain, finish.
- Kirox asks one short question when key data is missing.

## Phase 4: Gym-Scale Deployment

- Multiple cameras and camera zones.
- Member consent and identity management.
- Per-member plans, active sessions, and trainer memory.
- Admin screen for camera health, member recognition, and failed detection review.
- Audit trail showing what Kirox recorded, confidence, and evidence.

## Phase 5: PT-Grade Coaching Quality

- Progression rules are deterministic.
- Deload, fatigue, pain, and safety rules are deterministic.
- AI explains the reason and adjusts the plan.
- Kirox never pretends certainty: it labels unknown, estimated, and confirmed data.
- The user can correct Kirox, and corrections improve future sessions.

## Current Next Build

Implement the post-session debrief and learning summary:

- Completed sets.
- Unknown or user-confirmed loads.
- Best observed loads.
- Average form score.
- Repeated cues/corrections.
- Safety flags.
- Next-session recommendations.
