// lib/missedSessions.js
// When a planned session is missed, Kirox rearranges the rest of the week the
// way a PT would, instead of acting like nothing happened:
//   • Today is free → do the missed session today.
//   • Today has its own session but a free day is coming → move the missed one there.
//   • No spare day left → add the missed session's main lifts to today (2 sets each).
//   • Missed too many to fit → let them go, don't cram, start fresh next week.
// Pure: planCatchUp() decides; the dashboard shows it and starts the session.

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const ORDER = [1, 2, 3, 4, 5, 6, 0]; // Monday-first week
const MERGE_LIFTS = 2;
const MERGE_SETS = 2;

function localKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function weekStartKey(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return localKey(d);
}

function dateForWeekday(weekStart, weekday) {
  const d = new Date(`${weekStart}T12:00:00`);
  d.setDate(d.getDate() + ORDER.indexOf(weekday));
  return localKey(d);
}

function entryDay(entry) {
  if (entry?.dateKey) return String(entry.dateKey).slice(0, 10);
  const when = entry?.finishedAt || entry?.startedAt;
  return when ? localKey(new Date(when)) : null;
}

function norm(v) {
  return String(v || "").trim().toLowerCase();
}

function isWorkingExercise(ex) {
  return !/warm|mobility|cool|activation/.test(String(ex?.phase || "main").toLowerCase());
}

function workingSets(session) {
  return (session?.exercises || []).filter(isWorkingExercise).reduce((n, ex) => n + (Array.isArray(ex.sets) ? ex.sets.length : 0), 0);
}

/**
 * This week's planned sessions with whether each was done (on any day this week).
 * Returns { weekStart, today, items: [{ session, dateKey, done, past, isToday }] }.
 */
export function weekStatus(plan, log = [], now = new Date()) {
  const weekStart = weekStartKey(now);
  const today = localKey(new Date(now));
  const sessions = (plan?.sessions || [])
    .filter((s) => Number.isFinite(Number(s?.weekday)))
    .map((s) => ({ session: s, dateKey: dateForWeekday(weekStart, Number(s.weekday)) }))
    .sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1));

  const pool = (Array.isArray(log) ? log : [])
    .map((e) => ({ e, day: entryDay(e) }))
    .filter((x) => x.day && x.day >= weekStart && x.day <= today);
  const used = new Set();
  const take = (pred) => {
    const i = pool.findIndex((x, idx) => !used.has(idx) && pred(x.e));
    if (i >= 0) used.add(i);
    return i >= 0;
  };

  // Match by session id first, then by name, so two "Push" days each need their own log
  const items = sessions.map(({ session, dateKey }) => ({ session, dateKey, done: false }));
  items.forEach((it) => { it.done = take((e) => e?.session?.id && e.session.id === it.session.id); });
  items.forEach((it) => {
    if (!it.done) it.done = take((e) => norm(e?.session?.label || e?.title) === norm(it.session.label));
  });
  return {
    weekStart,
    today,
    trainedToday: pool.some((x) => x.day === today),
    items: items.map((it) => ({ ...it, past: it.dateKey < today, isToday: it.dateKey === today })),
  };
}

function mergedSession(base, missed) {
  const extra = (missed.exercises || [])
    .filter(isWorkingExercise)
    .filter((ex) => !(base.exercises || []).some((b) => norm(b.name) === norm(ex.name)))
    .slice(0, MERGE_LIFTS)
    .map((ex) => ({ ...ex, sets: (ex.sets || []).slice(0, MERGE_SETS), coachNote: `Catch-up from ${missed.label}: ${MERGE_SETS} solid sets.` }));
  return {
    session: { ...base, label: `${base.label} + ${missed.label} catch-up`, exercises: [...(base.exercises || []), ...extra] },
    added: extra.map((ex) => ex.name),
  };
}

/**
 * What to do about missed sessions this week. Pure. Returns null when nothing's missed, else
 * { kind, key, missed: [labels], message, primary: { label, session } | null }.
 * kind: "do_today" | "move" | "merge" | "let_go"
 */
export function planCatchUp(plan, log = [], now = new Date()) {
  if (!plan?.sessions?.length || !Array.isArray(log) || !log.length) return null;
  if (plan?.autoCoach?.deload && plan.autoCoach.deload.weekStart === weekStartKey(now)) return null;
  const status = weekStatus(plan, log, now);
  const planStart = plan.createdAt ? localKey(new Date(plan.createdAt)) : null;
  const missedItems = status.items.filter((it) => it.past && !it.done && (!planStart || it.dateKey >= planStart));
  if (!missedItems.length) return null;

  const todayItem = status.items.find((it) => it.isToday);
  // Free today if nothing's planned, or today's session was already done earlier in the week
  const todayFree = !todayItem || (todayItem.done && !status.trainedToday);
  const plannedDays = new Set(status.items.map((it) => it.dateKey));
  const freeDaysLater = [];
  for (let i = 1; i <= 6; i += 1) {
    const d = new Date(`${status.today}T12:00:00`);
    d.setDate(d.getDate() + i);
    const key = localKey(d);
    if (weekStartKey(d) !== status.weekStart) break;
    if (!plannedDays.has(key)) freeDaysLater.push({ key, weekday: d.getDay() });
  }
  const remaining = status.items.filter((it) => !it.past && !it.done).length;

  // The missed session that matters most: the biggest one
  const top = [...missedItems].sort((a, b) => workingSets(b.session) - workingSets(a.session))[0];
  const missedLabels = missedItems.map((it) => it.session.label);
  const when = `${top.session.label} on ${DAY_NAMES[Number(top.session.weekday)]}`;
  const key = `${status.weekStart}:${missedItems.map((it) => it.session.id || it.session.label).join(",")}`;

  if (missedItems.length >= 3 || (missedItems.length === 2 && freeDaysLater.length + (todayFree ? 1 : 0) < 2 && remaining >= 1)) {
    return {
      kind: "let_go",
      key,
      missed: missedLabels,
      message: `You've missed ${missedItems.length} sessions this week (${missedLabels.join(", ")}). Don't try to cram them in: that just piles up fatigue. Do ${remaining ? "the sessions you've got left" : "something light if you feel like it"} and start fresh on Monday.`,
      primary: null,
    };
  }

  if (todayFree && !status.trainedToday) {
    return {
      kind: "do_today",
      key,
      missed: missedLabels,
      message: `You missed ${when}. Today's a free day, so this is the perfect time to get it done.`,
      primary: { label: `Start ${top.session.label}`, session: top.session },
    };
  }

  // Not the day right before a session that works the same thing, so it isn't done tired
  const later = freeDaysLater.find((f) => {
    const next = status.items.find((it) => it.dateKey > f.key && !it.done);
    return !next || norm(next.session.label) !== norm(top.session.label);
  }) || freeDaysLater[0];
  if (later) {
    return {
      kind: "move",
      key,
      missed: missedLabels,
      message: `You missed ${when}. ${todayItem && !todayItem.done ? `Do today's ${todayItem.session.label} as planned, then do ${top.session.label}` : "Fit it in"} on ${DAY_NAMES[later.weekday]}, your next free day.`,
      primary: null,
      moveTo: later.key,
    };
  }

  if (todayItem && !todayItem.done) {
    const merged = mergedSession(todayItem.session, top.session);
    if (merged.added.length) {
      return {
        kind: "merge",
        key,
        missed: missedLabels,
        message: `You missed ${when} and there's no spare day left this week. Add its main lifts (${merged.added.join(", ")}) to today's ${todayItem.session.label}, ${MERGE_SETS} sets each. About 15 extra minutes, and the week stays on track.`,
        primary: { label: "Start combined session", session: merged.session },
        secondary: { label: `Just ${todayItem.session.label}`, session: todayItem.session },
      };
    }
  }

  return {
    kind: "let_go",
    key,
    missed: missedLabels,
    message: `You missed ${when}. There's no good spot left this week, so let it go. One missed session changes nothing long-term; next week is back to normal.`,
    primary: null,
  };
}

export default { weekStatus, planCatchUp };
