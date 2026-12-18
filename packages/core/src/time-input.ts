/**
 * Reading a time the way people type it into a time field.
 *
 * Without am/pm, times are 24-hour: "9" is 9 AM and "16" is 4 PM. With digits
 * only, the last two are minutes once there are three or four: "930" is 9:30,
 * "1616" is 16:16. "24:00" is midnight.
 */

const pad = (n: number) => String(n).padStart(2, "0");

/** "9", "9a", "930p", "9:30 pm", "16:16", "1616", "noon" → "HH:MM" (24-hour), or null if it can't be read. */
export function parseTimeInput(text: string): string | null {
  const s = text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/([ap])\.?m\.?$/, "$1m");
  if (!s) return null;
  if (s === "noon") return "12:00";
  if (s === "midnight") return "00:00";

  const m = /^(\d{1,4})(?:[:.h](\d{2}))?(a|am|p|pm)?$/.exec(s);
  if (!m) return null;
  const digits = m[1]!;
  let hour: number;
  let minute: number;
  if (m[2] !== undefined) {
    if (digits.length > 2) return null;
    hour = Number(digits);
    minute = Number(m[2]);
  } else if (digits.length <= 2) {
    hour = Number(digits);
    minute = 0;
  } else {
    hour = Number(digits.slice(0, -2));
    minute = Number(digits.slice(-2));
  }
  if (minute > 59) return null;

  const meridiem = m[3]?.[0];
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    if (meridiem === "p" && hour < 12) hour += 12;
    if (meridiem === "a" && hour === 12) hour = 0;
  } else if (hour === 24 && minute === 0) {
    hour = 0;
  } else if (hour > 23) {
    return null;
  }
  return `${pad(hour)}:${pad(minute)}`;
}

/** "HH:MM" → "9:00 AM", "12:30 PM", "12:00 AM". */
export function formatTimeInput(hhmm: string): string {
  const [h = 0, m = 0] = hhmm.split(":").map(Number);
  return `${h % 12 || 12}:${pad(m)} ${h < 12 ? "AM" : "PM"}`;
}

/** Every `stepMinutes` through the day, as "HH:MM": the suggestions under a time field. */
export function timeOptions(stepMinutes = 15): string[] {
  const out: string[] = [];
  for (let t = 0; t < 1440; t += stepMinutes) out.push(`${pad(Math.floor(t / 60))}:${pad(t % 60)}`);
  return out;
}
