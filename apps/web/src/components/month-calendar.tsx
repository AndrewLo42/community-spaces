import { addDays } from "@cs/core";
import Link from "next/link";
import { cx } from "./ui";

export interface MonthEvent {
  id: string;
  title: string;
  days: string[];
  startTimeLabel: string;
  cancelled: boolean;
  ended: boolean;
  viewer: { rsvp: string | null };
}

const WEEKDAY_HEADINGS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Events shown in a day's cell before the rest fold into "+N more". */
const PER_DAY = 3;

/** "2026-12" → "December 2026". */
export function monthLabel(month: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", year: "numeric" }).format(new Date(`${month}-01T12:00:00Z`));
}

/** The month before or after "2026-12". */
export function shiftMonth(month: string, by: number) {
  const d = new Date(`${month}-01T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + by);
  return d.toISOString().slice(0, 7);
}

/**
 * A month grid, Sunday first. Each event shows on every day it touches; a
 * trip's later days are marked as continuing. Days outside the month are
 * dimmed, and today is ringed.
 */
export function MonthCalendar({ month, events, today }: { month: string; events: MonthEvent[]; today: string }) {
  const first = `${month}-01`;
  const lead = new Date(`${first}T12:00:00Z`).getUTCDay();
  const start = addDays(first, -lead);
  const daysInMonth = Number(addDays(shiftMonth(month, 1) + "-01", -1).slice(8));
  const weeks = Math.ceil((lead + daysInMonth) / 7);
  const cells = Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i));
  const byDay = new Map<string, { event: MonthEvent; continued: boolean }[]>();
  for (const event of events) {
    event.days.forEach((day, i) => {
      const list = byDay.get(day) ?? [];
      list.push({ event, continued: i > 0 });
      byDay.set(day, list);
    });
  }

  return (
    <div className="overflow-hidden rounded-lg border border-line bg-surface">
      <div className="grid grid-cols-7 border-b border-line text-center text-xs font-medium text-muted">
        {WEEKDAY_HEADINGS.map((d) => (
          <div key={d} className="py-2">
            {d}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {cells.map((day, i) => {
          const inMonth = day.startsWith(month);
          const list = byDay.get(day) ?? [];
          return (
            <div
              key={day}
              className={cx("min-h-24 space-y-1 border-line p-1.5 text-xs", i % 7 !== 0 && "border-l", i >= 7 && "border-t", !inMonth && "bg-bg/60")}
            >
              <div className="flex justify-end">
                <span
                  className={cx(
                    "flex h-6 w-6 items-center justify-center rounded-full tabular-nums",
                    day === today ? "bg-accent font-semibold text-accent-fg" : inMonth ? "text-fg" : "text-muted/60",
                  )}
                  aria-label={day === today ? "Today" : undefined}
                >
                  {Number(day.slice(8))}
                </span>
              </div>
              <ul className="space-y-1">
                {list.slice(0, PER_DAY).map(({ event, continued }) => (
                  <li key={event.id}>
                    <Link
                      href={`/e/${event.id}`}
                      title={`${event.title}${continued ? " (continued)" : ` · ${event.startTimeLabel}`}`}
                      className={cx(
                        "block truncate rounded px-1.5 py-0.5 leading-snug hover:opacity-80",
                        event.cancelled
                          ? "bg-line/40 text-muted line-through"
                          : event.viewer.rsvp === "going"
                            ? "bg-accent text-accent-fg"
                            : "bg-accent/15 text-fg",
                        event.ended && !event.cancelled && "opacity-60",
                      )}
                    >
                      {continued ? <span aria-hidden="true">↳ </span> : <span className="tabular-nums">{event.startTimeLabel} </span>}
                      {event.title}
                    </Link>
                  </li>
                ))}
              </ul>
              {list.length > PER_DAY ? <p className="px-1.5 text-muted">+{list.length - PER_DAY} more</p> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
