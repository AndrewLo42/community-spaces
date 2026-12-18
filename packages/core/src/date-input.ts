/**
 * Reading a date the way people type it into a date field. Month first (US).
 *
 * Digits only: 4 are MMDD, 6 are MMDDYY, 8 are MMDDYYYY. 3 or 5 digits can be
 * split two ways ("103" is 1/03 or 10/3), so both readings come back when both
 * are real dates and the person picks. A two-digit year is 20xx. With no year,
 * it's the next time that date comes round (today included).
 */
import { addDays } from "./events";

const pad = (n: number) => String(n).padStart(2, "0");

const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const WEEKDAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SHORT_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** A clear reading, or two that both fit (pick one), from `parseDateInput`. */
export type DateGuess = { date: string } | { choices: [string, string] };

/** Index of the name `word` starts (at least 3 letters: "dec", "sept", "thurs"), or -1. */
function nameIndex(names: string[], word: string): number {
  return word.length >= 3 ? names.findIndex((n) => n.startsWith(word)) : -1;
}

/** "YYYY-MM-DD" if it's a real calendar date. */
function isoDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return `${year}-${pad(month)}-${pad(day)}`;
}

/** The date in the given year (2 or 4 digits), or with none, the next one on or after `today`. */
function resolve(month: number, day: number, year: string | undefined, today: string): string | null {
  if (year !== undefined) return isoDate(year.length === 2 ? 2000 + Number(year) : Number(year), month, day);
  const thisYear = Number(today.slice(0, 4));
  // Up to four years on, for Feb 29.
  for (let y = thisYear; y <= thisYear + 4; y++) {
    const d = isoDate(y, month, day);
    if (d && d >= today) return d;
  }
  return null;
}

/** Both ways of splitting month and day (3 or 5 digits), keeping the ones that are real dates. */
function splits(md: string, year: string | undefined, today: string): DateGuess | null {
  const found = [
    resolve(Number(md.slice(0, 1)), Number(md.slice(1)), year, today),
    resolve(Number(md.slice(0, 2)), Number(md.slice(2)), year, today),
  ].filter((d): d is string => d !== null);
  if (found.length === 0) return null;
  if (found.length === 1 || found[0] === found[1]) return { date: found[0]! };
  return { choices: [found[0]!, found[1]!] };
}

/**
 * "122526", "12/25/26", "1/3", "Dec 25", "25 December 2026", "tomorrow", "sat"
 * → the date, two possible dates, or null. `today` is "YYYY-MM-DD".
 */
export function parseDateInput(text: string, today: string): DateGuess | null {
  const s = text
    .trim()
    .toLowerCase()
    .replace(/,/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\.$/, "");
  if (!s) return null;
  const one = (d: string | null): DateGuess | null => (d ? { date: d } : null);

  if (s === "today") return { date: today };
  if (["tomorrow", "tmr", "tmrw", "tom"].includes(s)) return { date: addDays(today, 1) };
  const weekday = nameIndex(WEEKDAY_NAMES, s);
  if (weekday >= 0) {
    const from = new Date(`${today}T12:00:00Z`).getUTCDay();
    return { date: addDays(today, (weekday - from + 7) % 7) };
  }

  // 2026-12-25
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) return one(isoDate(Number(m[1]), Number(m[2]), Number(m[3])));

  // 12/25, 12/25/26, 12-25-2026, 12.25.26, 12 25 26
  m = /^(\d{1,2})[/\-. ](\d{1,2})(?:[/\-. ](\d{2}|\d{4}))?$/.exec(s);
  if (m) return one(resolve(Number(m[1]), Number(m[2]), m[3], today));

  // Month names, with an optional weekday in front: "dec 25", "Fri Dec 25 2026", "25th december"
  const words = s.replace(/(\d)(st|nd|rd|th)\b/g, "$1").replace(/\./g, "").split(" ");
  if (words.length > 1 && nameIndex(WEEKDAY_NAMES, words[0]!) >= 0 && /[a-z]/.test(words[1]!)) words.shift();
  if (words.length === 2 || words.length === 3) {
    const [a, b, year] = words as [string, string, string | undefined];
    if (year === undefined || /^(\d{2}|\d{4})$/.test(year)) {
      if (/^\d{1,2}$/.test(b) && nameIndex(MONTH_NAMES, a) >= 0) return one(resolve(nameIndex(MONTH_NAMES, a) + 1, Number(b), year, today));
      if (/^\d{1,2}$/.test(a) && nameIndex(MONTH_NAMES, b) >= 0) return one(resolve(nameIndex(MONTH_NAMES, b) + 1, Number(a), year, today));
    }
    return null;
  }

  // Digits only
  if (!/^\d+$/.test(s)) return null;
  switch (s.length) {
    case 3:
      return splits(s, undefined, today);
    case 4:
      return one(resolve(Number(s.slice(0, 2)), Number(s.slice(2)), undefined, today));
    case 5:
      return splits(s.slice(0, 3), s.slice(3), today);
    case 6:
      return one(resolve(Number(s.slice(0, 2)), Number(s.slice(2, 4)), s.slice(4), today));
    case 8:
      return one(resolve(Number(s.slice(0, 2)), Number(s.slice(2, 4)), s.slice(4), today));
    default:
      return null;
  }
}

/** "YYYY-MM-DD" → "Fri, Dec 25, 2026". */
export function formatDateInput(date: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${SHORT_WEEKDAYS[weekday]}, ${SHORT_MONTHS[m - 1]} ${d}, ${y}`;
}

/** The weeks of a month for a calendar, Sunday first: "YYYY-MM-DD" or null for the blanks. */
export function monthGrid(year: number, month: number): (string | null)[][] {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: (string | null)[] = Array.from({ length: first }, () => null);
  for (let d = 1; d <= days; d++) cells.push(`${year}-${pad(month)}-${pad(d)}`);
  while (cells.length % 7) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}
