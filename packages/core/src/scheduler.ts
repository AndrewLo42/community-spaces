// Proposes times for an event's open suggestions, around what's already on
// its schedule. It only suggests: the organizer reviews each proposal and
// adds what they like. Everything here is wall-clock minutes on dates in the
// event's own time zone.

import { fitsHours, openOn, type WeeklyHours } from "./hours";

export const TIMES_OF_DAY = ["any", "morning", "afternoon", "evening"] as const;
export type TimeOfDay = (typeof TIMES_OF_DAY)[number];
export const TIME_OF_DAY_LABELS: Record<TimeOfDay, string> = { any: "Any time", morning: "Morning", afternoon: "Afternoon", evening: "Evening" };

/** Currencies a cost can be in. */
export const CURRENCIES = ["USD", "CAD", "MXN", "EUR", "GBP", "AUD", "NZD", "JPY"] as const;
export type Currency = (typeof CURRENCIES)[number];

/** "$40", "€12.50", "¥3,000" for an amount in hundredths of the currency. */
export function formatMoney(cents: number, currency: string): string {
  // Whole amounts drop the cents ("$40"); others show both digits ("€12.50").
  const whole = cents % 100 === 0;
  const fmt = new Intl.NumberFormat("en-US", { style: "currency", currency, ...(whole ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}) });
  return fmt.format(cents / 100);
}

/** "About $85 per person" or "About $60 + €20 per person" for priced items; null when none are. */
export function costSummary(items: { costCents: number | null; currency: string }[]): { label: string; priced: number } | null {
  const totals = new Map<string, { cents: number; count: number }>();
  let priced = 0;
  for (const i of items) {
    if (i.costCents === null) continue;
    priced++;
    const t = totals.get(i.currency) ?? { cents: 0, count: 0 };
    totals.set(i.currency, { cents: t.cents + i.costCents, count: t.count + 1 });
  }
  if (priced === 0) return null;
  // The currency most things are priced in comes first.
  const parts = [...totals]
    .sort(([a, x], [b, y]) => y.count - x.count || a.localeCompare(b))
    .map(([currency, t]) => formatMoney(t.cents, currency));
  return { label: `About ${parts.join(" + ")} per person`, priced };
}

/** Lengths offered for "takes about", in minutes. */
export const DURATION_OPTIONS = [30, 45, 60, 90, 120, 180, 240, 360] as const;
export const DEFAULT_DURATION = 60;
/** Gap the scheduler leaves around everything, to get from one thing to the next. */
export const SCHEDULE_BUFFER = 15;
/** Days in the middle of a trip run from 8 AM to 10 PM. */
export const DAY_START = 8 * 60;
export const DAY_END = 22 * 60;

const TOD_WINDOWS: Record<Exclude<TimeOfDay, "any">, [number, number]> = {
  morning: [8 * 60, 12 * 60],
  afternoon: [12 * 60, 17 * 60],
  evening: [17 * 60, 24 * 60],
};

/** "1h 30m", "45m", "2h". */
export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}

export interface PlanningDay {
  date: string;
  /** When planning can start and end that day, in minutes. */
  start: number;
  end: number;
}

export interface BusySlot {
  date: string;
  start: number;
  end: number;
  title: string;
}

export interface Candidate {
  id: string;
  title: string;
  votes: number;
  /** A suggestion with a set time keeps it; the scheduler only checks it. */
  fixed: { date: string; start: number; end: number } | null;
  /** The days it could happen on; null = any of the event's days. */
  from: string | null;
  until: string | null;
  durationMinutes: number | null;
  timeOfDay: TimeOfDay;
  hours: WeeklyHours | null;
}

export interface Proposal {
  id: string;
  date: string;
  start: number;
  end: number;
  /** Something the organizer should know: moved out of its time of day, overlaps, closed. */
  note: string | null;
}

export interface Unplaced {
  id: string;
  reason: string;
}

/** The planning window of each day: the event's own start on its first day and end on its last. */
export function planningDays(days: string[], firstStart: number, lastEnd: number): PlanningDay[] {
  return days.map((date, i) => {
    const start = i === 0 ? firstStart : DAY_START;
    const end = i === days.length - 1 ? lastEnd : DAY_END;
    return { date, start: Math.min(start, end), end: Math.max(start, end) };
  });
}

/** The first start, in 15-minute steps, that leaves a buffer around everything already busy. */
function findSlot(busy: { start: number; end: number }[], from: number, to: number, duration: number): number | null {
  for (let s = Math.ceil(from / 15) * 15; s + duration <= to; s += 15) {
    if (busy.every((b) => s + duration + SCHEDULE_BUFFER <= b.start || s >= b.end + SCHEDULE_BUFFER)) return s;
  }
  return null;
}

/**
 * Proposes a time for each candidate. Set times are kept and checked; the
 * rest go into free gaps, most-voted first (then the ones with fewest
 * possible days, then the longest), inside opening hours where known, in
 * their preferred part of the day if there's room, on the least busy day.
 */
export function proposeTimes(input: { days: PlanningDay[]; busy: BusySlot[]; candidates: Candidate[] }): {
  proposals: Proposal[];
  unplaced: Unplaced[];
} {
  const { days } = input;
  const byDate = new Map(days.map((d) => [d.date, d]));
  const busy = new Map<string, BusySlot[]>(days.map((d) => [d.date, input.busy.filter((b) => b.date === d.date)]));
  const load = new Map(days.map((d) => [d.date, busy.get(d.date)!.reduce((n, b) => n + (b.end - b.start), 0)]));
  const proposals: Proposal[] = [];
  const unplaced: Unplaced[] = [];

  // Set times first: they aren't moved, so everything else fits around them.
  for (const c of input.candidates.filter((c) => c.fixed)) {
    const { date, start, end } = c.fixed!;
    if (!byDate.has(date)) {
      unplaced.push({ id: c.id, reason: "Its day isn't one of the event's days." });
      continue;
    }
    const clash = busy.get(date)!.find((b) => start < b.end && end > b.start);
    const closed = !fitsHours(c.hours, date, start, end);
    proposals.push({
      id: c.id,
      date,
      start,
      end,
      note: clash ? `Overlaps ${clash.title}` : closed ? "Listed as closed then" : null,
    });
    busy.get(date)!.push({ date, start, end, title: c.title });
    load.set(date, load.get(date)! + (end - start));
  }

  const allowed = (c: Candidate) => days.filter((d) => (!c.from || d.date >= c.from) && (!(c.until ?? c.from) || d.date <= (c.until ?? c.from)!));
  const openDays = (c: Candidate) => allowed(c).filter((d) => (openOn(c.hours, d.date) ?? [[0, 1440]]).length > 0);
  const flexible = input.candidates
    .filter((c) => !c.fixed)
    .sort(
      (a, b) =>
        b.votes - a.votes ||
        openDays(a).length - openDays(b).length ||
        (b.durationMinutes ?? DEFAULT_DURATION) - (a.durationMinutes ?? DEFAULT_DURATION),
    );

  for (const c of flexible) {
    const duration = c.durationMinutes ?? DEFAULT_DURATION;
    const candidates = allowed(c);
    if (candidates.length === 0) {
      unplaced.push({ id: c.id, reason: "Its days aren't in the event." });
      continue;
    }
    if (openDays(c).length === 0) {
      unplaced.push({ id: c.id, reason: "It's closed on every day it could happen." });
      continue;
    }

    const tryWindow = (tod: TimeOfDay) => {
      let best: { date: string; start: number } | null = null;
      for (const day of candidates) {
        const [ws, we] = tod === "any" ? [0, 1440] : TOD_WINDOWS[tod];
        for (const [o, cl] of openOn(c.hours, day.date) ?? [[0, 1440] as [number, number]]) {
          const s = findSlot(busy.get(day.date)!, Math.max(ws, day.start, o), Math.min(we, day.end, cl), duration);
          if (s === null) continue;
          const better =
            !best ||
            load.get(day.date)! < load.get(best.date)! ||
            (load.get(day.date) === load.get(best.date) && (day.date < best.date || (day.date === best.date && s < best.start)));
          if (better) best = { date: day.date, start: s };
        }
      }
      return best;
    };

    let pick = tryWindow(c.timeOfDay);
    let note: string | null = null;
    if (!pick && c.timeOfDay !== "any") {
      pick = tryWindow("any");
      if (pick) note = `Not in the ${c.timeOfDay}: no room then`;
    }
    if (!pick) {
      unplaced.push({
        id: c.id,
        reason: `No free ${formatDuration(duration)}${c.hours ? " while it's open" : ""}${candidates.length < days.length ? " on its days" : ""}.`,
      });
      continue;
    }
    proposals.push({ id: c.id, date: pick.date, start: pick.start, end: pick.start + duration, note });
    busy.get(pick.date)!.push({ date: pick.date, start: pick.start, end: pick.start + duration, title: c.title });
    load.set(pick.date, load.get(pick.date)! + duration);
  }

  proposals.sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start);
  return { proposals, unplaced };
}
