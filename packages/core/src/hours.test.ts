import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  dayHoursText,
  fitsHours,
  formatClock,
  formatWeeklyHours,
  hoursWarning,
  MAX_INTERVALS_PER_DAY,
  parseClock,
  parseDayHours,
  weekdayOf,
  WEEKDAYS,
  type WeeklyHours,
} from "./hours";

const every = (intervals: [number, number][]): WeeklyHours =>
  Object.fromEntries(WEEKDAYS.map((d) => [d, intervals])) as WeeklyHours;

describe("parseClock", () => {
  it("reads the ways people write a time", () => {
    assert.equal(parseClock("10"), 600);
    assert.equal(parseClock("10:30"), 630);
    assert.equal(parseClock("10.30"), 630);
    assert.equal(parseClock("18h00"), 1080);
    assert.equal(parseClock("10am"), 600);
    assert.equal(parseClock("6 PM"), 1080);
    assert.equal(parseClock(" 7p "), 1140);
  });

  it("handles noon, midnight and 24:00", () => {
    assert.equal(parseClock("12am"), 0);
    assert.equal(parseClock("12pm"), 720);
    assert.equal(parseClock("0"), 0);
    assert.equal(parseClock("24"), 1440);
    assert.equal(parseClock("24:00"), 1440);
  });

  it("rejects times that don't exist", () => {
    for (const bad of ["24:30", "25", "9:75", "13pm", "0am", "noon", "", "9:5", "10:30:00"]) {
      assert.equal(parseClock(bad), null, bad);
    }
  });
});

describe("parseDayHours", () => {
  it("reads one or more open stretches, sorted", () => {
    assert.deepEqual(parseDayHours("10:00–18:00"), [[600, 1080]]);
    assert.deepEqual(parseDayHours("9–12, 2pm–5pm"), [[540, 720], [840, 1020]]);
    assert.deepEqual(parseDayHours("14-17; 9-12"), [[540, 720], [840, 1020]]);
    assert.deepEqual(parseDayHours("9-12 and 13-17"), [[540, 720], [780, 1020]]);
    assert.deepEqual(parseDayHours("10 to 6pm"), [[600, 1080]]);
  });

  it("treats blank and 'closed' as closed", () => {
    assert.deepEqual(parseDayHours(""), []);
    assert.deepEqual(parseDayHours("  "), []);
    assert.deepEqual(parseDayHours("Closed"), []);
  });

  it("runs a close at or before the open to midnight", () => {
    assert.deepEqual(parseDayHours("18:00-02:00"), [[1080, 1440]]);
    assert.deepEqual(parseDayHours("9-9"), [[540, 1440]]);
  });

  it("returns null for anything it can't read", () => {
    assert.equal(parseDayHours("whenever"), null);
    assert.equal(parseDayHours("9am"), null);
    assert.equal(parseDayHours("9-25"), null);
    const tooMany = Array.from({ length: MAX_INTERVALS_PER_DAY + 1 }, (_, i) => `${i + 1}-${i + 1}:30`).join(", ");
    assert.equal(parseDayHours(tooMany), null);
  });
});

describe("formatting hours", () => {
  it("writes short clock times", () => {
    assert.equal(formatClock(0), "12 AM");
    assert.equal(formatClock(540), "9 AM");
    assert.equal(formatClock(720), "12 PM");
    assert.equal(formatClock(1050), "5:30 PM");
    assert.equal(formatClock(1440), "midnight");
  });

  it("writes a day back in a form that parses to the same hours", () => {
    const day: [number, number][] = [[600, 1080], [1140, 1440]];
    assert.equal(dayHoursText(day), "10:00–18:00, 19:00–24:00");
    assert.deepEqual(parseDayHours(dayHoursText(day)), day);
    assert.equal(dayHoursText([]), "closed");
    assert.deepEqual(parseDayHours(dayHoursText([])), []);
  });

  it("groups runs of days with the same hours", () => {
    assert.equal(formatWeeklyHours(every([[600, 1080]])), "Every day 10 AM–6 PM");
    assert.equal(formatWeeklyHours(every([])), "Closed every day");
    assert.equal(formatWeeklyHours({ ...every([[600, 1080]]), mon: [] }), "Mon closed · Tue–Sun 10 AM–6 PM");
    assert.equal(
      formatWeeklyHours({ ...every([[540, 1020]]), sat: [[600, 1440]], sun: [] }),
      "Mon–Fri 9 AM–5 PM · Sat 10 AM–midnight · Sun closed",
    );
  });
});

describe("checking a time against hours", () => {
  // 2026-12-14 is a Monday.
  const hours: WeeklyHours = { ...every([[540, 720], [780, 1020]]), mon: [] };

  it("knows the weekday of a date", () => {
    assert.equal(weekdayOf("2026-12-14"), "mon");
    assert.equal(weekdayOf("2026-12-20"), "sun");
    assert.equal(weekdayOf("2027-01-01"), "fri");
  });

  it("fits only inside one open stretch", () => {
    assert.equal(fitsHours(hours, "2026-12-15", 540, 720), true);
    assert.equal(fitsHours(hours, "2026-12-15", 600, 660), true);
    assert.equal(fitsHours(hours, "2026-12-15", 700, 800), false, "spans the midday break");
    assert.equal(fitsHours(hours, "2026-12-15", 480, 600), false, "starts before opening");
    assert.equal(fitsHours(hours, "2026-12-14", 600, 660), false, "closed Mondays");
  });

  it("treats unknown hours as always open", () => {
    assert.equal(fitsHours(null, "2026-12-14", 0, 1440), true);
    assert.equal(hoursWarning(null, "2026-12-14", 0, 1440), null);
  });

  it("says why a time doesn't work", () => {
    assert.equal(hoursWarning(hours, "2026-12-14", 600, 660), "Closed on Mondays");
    assert.equal(hoursWarning(hours, "2026-12-15", 700, 800), "Open 9 AM–12 PM, 1 PM–5 PM that day");
    assert.equal(hoursWarning(hours, "2026-12-15", 600, 660), null);
  });
});
