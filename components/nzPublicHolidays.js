// components/nzPublicHolidays.js
// NZ public holidays – rule based, future safe

function easterSunday(year) {
  const f = Math.floor;
  const a = year % 19;
  const b = f(year / 100);
  const c = year % 100;
  const d = f(b / 4);
  const e = b % 4;
  const g = f((8 * b + 13) / 25);
  const h = (19 * a + b - d - g + 15) % 30;
  const j = f(c / 4);
  const k = c % 4;
  const m = f((a + 11 * h) / 319);
  const r = (2 * e + 2 * j - k - h + m + 32) % 7;
  const n = f((h - m + r + 90) / 25);
  const p = (h - m + r + n + 19) % 32;
  return new Date(year, n - 1, p);
}

function observed(date) {
  const d = new Date(date);
  const day = d.getDay();
  if (day === 6) d.setDate(d.getDate() + 2);
  if (day === 0) d.setDate(d.getDate() + 1);
  return d;
}

function key(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function getNZPublicHolidays(year) {
  const h = {};

  const add = (date, name, observe = false) => {
    const d = observe ? observed(date) : date;
    h[key(d)] = name;
  };

  add(new Date(year, 0, 1), "New Year’s Day", true);
  add(new Date(year, 0, 2), "Day after New Year’s Day", true);

  add(new Date(year, 1, 6), "Waitangi Day");

  const easter = easterSunday(year);
  add(new Date(easter.getFullYear(), easter.getMonth(), easter.getDate() - 2), "Good Friday");
  add(new Date(easter.getFullYear(), easter.getMonth(), easter.getDate() + 1), "Easter Monday");

  add(new Date(year, 3, 25), "ANZAC Day");
  add(new Date(year, 5, 1 + ((1 - new Date(year, 5, 1).getDay() + 7) % 7)), "King’s Birthday");
  add(new Date(year, 9, 4 + ((1 - new Date(year, 9, 1).getDay() + 7) % 7)), "Labour Day");

  add(new Date(year, 11, 25), "Christmas Day", true);
  add(new Date(year, 11, 26), "Boxing Day", true);

  return h;
}

// ✅ Planner imports THIS constant
export const NZ_PUBLIC_HOLIDAYS = {
  ...getNZPublicHolidays(new Date().getFullYear()),
  ...getNZPublicHolidays(new Date().getFullYear() + 1),
};
