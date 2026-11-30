// Opening hours for places on an event's schedule: a museum, a market, a
// restaurant. Kept as minutes after midnight per weekday, in the event's own
// time zone, so "10:00–18:00" means local opening time wherever it's read.

export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** Open intervals per weekday, [open, close] in minutes; close 1440 is midnight. [] means closed that day. */
export type WeeklyHours = Record<Weekday, [number, number][]>;

export const WEEKDAY_LABELS: Record<Weekday, string> = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };
const WEEKDAY_NAMES: Record<Weekday, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

/** Up to this many open stretches a day, like "9–12, 14–17". */
export const MAX_INTERVALS_PER_DAY = 3;

/** The weekday of "2026-12-12". */
export function weekdayOf(date: string): Weekday {
  const js = new Date(`${date}T12:00:00Z`).getUTCDay(); // 0 = Sunday
  return WEEKDAYS[(js + 6) % 7]!;
}

/** "10", "10:30", "10.30", "10am", "6 PM", "18h00" → minutes after midnight, or null. */
export function parseClock(text: string): number | null {
  const m = /^(\d{1,2})(?:[:.h](\d{2}))?\s*(am|pm|a|p)?$/i.exec(text.trim());
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const ap = (m[3] ?? "").toLowerCase();
  if (ap && (h < 1 || h > 12)) return null;
  if (ap.startsWith("p") && h < 12) h += 12;
  if (ap.startsWith("a") && h === 12) h = 0;
  if (h > 24 || min > 59 || (h === 24 && min > 0)) return null;
  return h * 60 + min;
}

/**
 * One day's hours as someone types them: "10:00–18:00", "9–12, 2pm–5pm",
 * "closed", or blank. A close at or before the open runs to midnight.
 * Returns null if it can't be read.
 */
export function parseDayHours(text: string): [number, number][] | null {
  const s = text.trim();
  if (!s || /^closed$/i.test(s)) return [];
  const out: [number, number][] = [];
  for (const part of s.split(/[,;&]|\band\b/i)) {
    if (!part.trim()) continue;
    const m = /^\s*(.+?)\s*(?:-|–|—|to)\s*(.+?)\s*$/i.exec(part);
    if (!m) return null;
    const open = parseClock(m[1]!);
    let close = parseClock(m[2]!);
    if (open === null || close === null) return null;
    if (close <= open) close = 1440;
    out.push([open, close]);
  }
  if (out.length > MAX_INTERVALS_PER_DAY) return null;
  return out.sort((a, b) => a[0] - b[0]);
}

/** "9:00 AM" style, short: "9 AM", "5:30 PM", "midnight". */
export function formatClock(minutes: number): string {
  if (minutes === 1440 || minutes === 0) return minutes === 0 ? "12 AM" : "midnight";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const h12 = h % 12 || 12;
  return `${h12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
}

/** One day's hours for a form field: "10:00–18:00, 19:00–22:00", or "closed". */
export function dayHoursText(intervals: [number, number][]): string {
  const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  return intervals.length ? intervals.map(([o, c]) => `${hhmm(o)}–${hhmm(c === 1440 ? 1440 : c)}`).join(", ") : "closed";
}

function intervalsLabel(intervals: [number, number][]): string {
  return intervals.length ? intervals.map(([o, c]) => `${formatClock(o)}–${formatClock(c)}`).join(", ") : "closed";
}

/** "Mon closed · Tue–Sun 10 AM–6 PM": runs of days with the same hours share one entry. */
export function formatWeeklyHours(hours: WeeklyHours): string {
  const runs: { label: string; days: Weekday[] }[] = [];
  for (const day of WEEKDAYS) {
    const label = intervalsLabel(hours[day]);
    const last = runs[runs.length - 1];
    if (last && last.label === label) last.days.push(day);
    else runs.push({ label, days: [day] });
  }
  if (runs.length === 1) return runs[0]!.label === "closed" ? "Closed every day" : `Every day ${runs[0]!.label}`;
  return runs
    .map((r) => `${WEEKDAY_LABELS[r.days[0]!]}${r.days.length > 1 ? `–${WEEKDAY_LABELS[r.days[r.days.length - 1]!]}` : ""} ${r.label}`)
    .join(" · ");
}

/** The open intervals on a date, or null when the hours aren't known. */
export function openOn(hours: WeeklyHours | null, date: string): [number, number][] | null {
  return hours ? hours[weekdayOf(date)] : null;
}

/** Whether start–end on a date sits inside opening hours. Unknown hours always fit. */
export function fitsHours(hours: WeeklyHours | null, date: string, start: number, end: number): boolean {
  const open = openOn(hours, date);
  return open === null || open.some(([o, c]) => start >= o && end <= c);
}

/**
 * Why a time doesn't work for a place, or null if it does: "Closed on Mondays"
 * or "Open 10 AM–6 PM that day".
 */
export function hoursWarning(hours: WeeklyHours | null, date: string, start: number, end: number): string | null {
  const open = openOn(hours, date);
  if (open === null || fitsHours(hours, date, start, end)) return null;
  if (open.length === 0) return `Closed on ${WEEKDAY_NAMES[weekdayOf(date)]}s`;
  return `Open ${intervalsLabel(open)} that day`;
}
