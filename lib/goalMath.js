// lib/goalMath.js
// Number handling and pace maths for goals — money parsing, "am I on pace?",
// and what a finance goal needs per week/month. Pure JS.

const DAY = 86400000;
const DAYS_PER_MONTH = 30.44;

/** "$10,000", "10k", "1.5m", "10 000", "NZD 2,500.50" → number; "" / junk → null. */
export function parseAmount(value) {
  if (value == null) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  let text = String(value).trim().toLowerCase().replace(/nzd|aud|usd|\$|\s/g, "");
  if (!text) return null;
  let mult = 1;
  if (/k$/.test(text)) { mult = 1000; text = text.slice(0, -1); }
  else if (/m$/.test(text)) { mult = 1000000; text = text.slice(0, -1); }
  // Commas are thousands separators unless it's a single comma with 1–2 decimals ("12,5")
  if (/^-?\d+,\d{1,2}$/.test(text)) text = text.replace(",", ".");
  else text = text.replace(/,/g, "");
  const x = Number(text);
  return Number.isFinite(x) ? Math.round(x * mult * 100) / 100 : null;
}

export function formatMoney(value) {
  const x = Number(value);
  if (!Number.isFinite(x)) return "$0";
  const abs = Math.abs(x);
  const text = abs >= 100 ? Math.round(abs).toLocaleString("en-NZ") : abs.toFixed(abs % 1 ? 2 : 0);
  return `${x < 0 ? "-" : ""}$${text}`;
}

function toDate(value) {
  if (!value) return null;
  const s = String(value);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T12:00:00`) : new Date(s);
  return Number.isFinite(d.getTime()) ? d : null;
}

function localKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Time-based pace: progress so far vs how far through the timeline we are.
 * Returns { expectedPercent, gap, status: "ahead" | "on_track" | "behind" | null }.
 */
export function goalPace({ createdAt, targetDate, percent, now = new Date() }) {
  const start = toDate(createdAt);
  const end = toDate(targetDate);
  if (!start || !end || end <= start) return { expectedPercent: null, gap: null, status: null };
  const fraction = Math.max(0, Math.min(1, (now - start) / (end - start)));
  const expectedPercent = Math.round(fraction * 100);
  const gap = Math.round((Number(percent) || 0) - expectedPercent);
  // Too early to judge in the first tenth of the timeline
  if (fraction < 0.1) return { expectedPercent, gap, status: null };
  const status = gap >= 10 ? "ahead" : gap <= -10 ? "behind" : "on_track";
  return { expectedPercent, gap, status };
}

/** Least-squares change per day from [{ date, amount }]. */
function ratePerDay(points) {
  if (points.length < 2) return null;
  const xs = points.map((p) => p.t / DAY);
  const ys = points.map((p) => p.amount);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0;
  let den = 0;
  xs.forEach((x, i) => { num += (x - mx) * (ys[i] - my); den += (x - mx) ** 2; });
  return den > 0 ? num / den : null;
}

/**
 * What a money goal needs. Works for saving (target above start) and paying
 * down debt (target below start).
 * Returns { direction, start, current, target, remaining, daysLeft, perWeek, perMonth,
 *           ratePerMonth, projectedDate, onPace, lastUpdated, daysSinceUpdate }.
 */
export function financePlan(goal, now = new Date()) {
  const m = goal?.metrics || {};
  const history = (Array.isArray(m.history) ? m.history : [])
    .map((h) => ({ d: toDate(h?.date), amount: parseAmount(h?.amount) }))
    .filter((h) => h.d && h.amount != null)
    .sort((a, b) => a.d - b.d);
  const target = parseAmount(m.targetAmount);
  const current = parseAmount(m.currentAmount) ?? (history.length ? history[history.length - 1].amount : null);
  if (target == null || current == null) return null;
  const start = parseAmount(m.startAmount) ?? (history.length ? history[0].amount : 0);
  const direction = target >= start ? "save" : "pay_down";
  const remaining = Math.max(0, direction === "save" ? target - current : current - target);

  const end = toDate(goal?.targetDate);
  const daysLeft = end ? Math.ceil((end - now) / DAY) : null;
  const perWeek = daysLeft && daysLeft > 0 ? remaining / (daysLeft / 7) : null;
  const perMonth = daysLeft && daysLeft > 0 ? remaining / (daysLeft / DAYS_PER_MONTH) : null;

  // Actual rate from the last 90 days of balance updates (needs 2+ updates over 14+ days)
  const recent = history.filter((h) => now - h.d <= 90 * DAY).map((h) => ({ t: h.d.getTime(), amount: h.amount }));
  let ratePerMonth = null;
  let projectedDate = null;
  if (recent.length >= 2 && recent[recent.length - 1].t - recent[0].t >= 14 * DAY) {
    const perDay = ratePerDay(recent);
    if (perDay != null) {
      const towardGoal = direction === "save" ? perDay : -perDay;
      ratePerMonth = Math.round(towardGoal * DAYS_PER_MONTH);
      if (remaining === 0) projectedDate = localKey(now);
      else if (towardGoal > 0) {
        const d = new Date(now.getTime() + (remaining / towardGoal) * DAY);
        projectedDate = localKey(d);
      }
    }
  }
  const onPace = remaining === 0
    ? true
    : ratePerMonth != null && perMonth != null
      ? ratePerMonth >= perMonth * 0.95
      : null;

  const last = history.length ? history[history.length - 1].d : toDate(goal?.updatedAt);
  const daysSinceUpdate = last ? Math.floor((now - last) / DAY) : null;
  return {
    direction,
    start,
    current,
    target,
    remaining: Math.round(remaining * 100) / 100,
    daysLeft,
    perWeek: perWeek != null ? Math.ceil(perWeek) : null,
    perMonth: perMonth != null ? Math.ceil(perMonth) : null,
    ratePerMonth,
    projectedDate,
    onPace,
    lastUpdated: last ? localKey(last) : null,
    daysSinceUpdate,
  };
}

/** Add a balance reading to a goal's metrics (one per day; pure). */
export function withBalanceUpdate(metrics = {}, amount, now = new Date()) {
  const value = parseAmount(amount);
  if (value == null) return metrics;
  const date = localKey(now);
  const history = (Array.isArray(metrics.history) ? metrics.history : []).filter((h) => h?.date !== date);
  return {
    ...metrics,
    currentAmount: value,
    history: [...history, { date, amount: value }].sort((a, b) => String(a.date).localeCompare(String(b.date))).slice(-120),
  };
}

/** One-line summary for cards and the coach. */
export function describeFinancePlan(fp) {
  if (!fp) return "";
  if (fp.remaining === 0) return fp.direction === "save" ? "Target reached." : "Paid off.";
  const verb = fp.direction === "save" ? "to go" : "left to pay";
  const parts = [`${formatMoney(fp.remaining)} ${verb}`];
  if (fp.perWeek != null) parts.push(`${formatMoney(fp.perWeek)}/week (${formatMoney(fp.perMonth)}/month) to hit your date`);
  else if (fp.daysLeft != null && fp.daysLeft <= 0) parts.push("target date has passed");
  if (fp.ratePerMonth != null) {
    parts.push(fp.ratePerMonth > 0 ? `you're averaging ${formatMoney(fp.ratePerMonth)}/month` : "no progress in recent updates");
  }
  if (fp.projectedDate) parts.push(`at this rate you'll finish ${fp.projectedDate}`);
  return parts.join(" · ");
}

export default { parseAmount, formatMoney, goalPace, financePlan, withBalanceUpdate, describeFinancePlan };
