import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { eventDateBadge, eventDays, eventEnd, formatEventWhen, formatTimeRange, scheduleWindow, utcToZonedTime, withinScheduleWindow, zonedTimeToUtc } from "./events";
import { eventFieldsInput } from "./validation";

const LA = "America/Los_Angeles";
const now = new Date("2026-10-30T12:00:00Z");

describe("event times", () => {
  it("turns a wall-clock time in a zone into the right instant, across DST", () => {
    // PDT (UTC-7) before Nov 1 2026, PST (UTC-8) after.
    assert.equal(zonedTimeToUtc("2026-10-31", "09:30", LA)?.toISOString(), "2026-10-31T16:30:00.000Z");
    assert.equal(zonedTimeToUtc("2026-11-07", "09:30", LA)?.toISOString(), "2026-11-07T17:30:00.000Z");
    assert.equal(zonedTimeToUtc("2026-11-07", "09:30", "America/New_York")?.toISOString(), "2026-11-07T14:30:00.000Z");
    assert.equal(zonedTimeToUtc("2026-11-07", "9:30", LA), null);
    assert.equal(zonedTimeToUtc("2026-11-07", "09:30", "Mars/Olympus"), null);
  });

  it("round-trips back to the form's date and time", () => {
    for (const [date, time] of [["2026-10-31", "23:45"], ["2026-11-07", "00:15"], ["2027-03-14", "12:00"]] as const) {
      assert.deepEqual(utcToZonedTime(zonedTimeToUtc(date, time, LA)!, LA), { date, time });
    }
  });

  it("formats in the event's zone", () => {
    const startsAt = zonedTimeToUtc("2026-11-07", "09:30", LA)!;
    const endsAt = zonedTimeToUtc("2026-11-07", "11:00", LA)!;
    assert.equal(formatEventWhen({ startsAt, endsAt, timeZone: LA }, now), "Sat, Nov 7 · 9:30 – 11:00 AM PST");
    assert.equal(formatEventWhen({ startsAt, endsAt: null, timeZone: LA }, now), "Sat, Nov 7 · 9:30 AM PST");
    const late = zonedTimeToUtc("2026-11-08", "01:00", LA)!;
    const evening = zonedTimeToUtc("2026-11-07", "21:30", LA)!;
    assert.equal(
      formatEventWhen({ startsAt: evening, endsAt: late, timeZone: LA }, now),
      "Sat, Nov 7, 9:30 PM – Sun, Nov 8, 1:00 AM PST",
    );
    const nextYear = zonedTimeToUtc("2027-01-09", "10:00", LA)!;
    assert.equal(formatEventWhen({ startsAt: nextYear, endsAt: null, timeZone: LA }, now), "Sat, Jan 9, 2027 · 10:00 AM PST");
    // Late evening in LA is already the next day in UTC; the badge stays local.
    assert.deepEqual(eventDateBadge({ startsAt: evening, timeZone: LA }), { month: "NOV", day: "7" });
  });

  it("events without an end are over three hours after they start", () => {
    const startsAt = new Date("2026-11-07T17:00:00Z");
    assert.equal(eventEnd({ startsAt, endsAt: null }).toISOString(), "2026-11-07T20:00:00.000Z");
  });
});

describe("multi-day events", () => {
  const base = { title: "Coast trip", date: "2026-12-04", startTime: "09:00", timeZone: LA };

  it("runs to the end time on the last day", () => {
    const e = eventFieldsInput.parse({ ...base, endDate: "2026-12-06", endTime: "16:00" });
    assert.equal(utcToZonedTime(e.endsAt!, LA).date, "2026-12-06");
    assert.equal(utcToZonedTime(e.endsAt!, LA).time, "16:00");
  });

  it("runs to the end of the last day without an end time", () => {
    const e = eventFieldsInput.parse({ ...base, endDate: "2026-12-06" });
    assert.equal(utcToZonedTime(e.endsAt!, LA).time, "23:59");
  });

  it("refuses a last day before the first, or longer than 30 days", () => {
    assert.equal(eventFieldsInput.safeParse({ ...base, endDate: "2026-12-03" }).success, false);
    assert.equal(eventFieldsInput.safeParse({ ...base, endDate: "2027-01-10" }).success, false);
  });

  it("keeps an end before the start as past midnight on one day", () => {
    const e = eventFieldsInput.parse({ ...base, startTime: "21:00", endTime: "01:00" });
    assert.equal(utcToZonedTime(e.endsAt!, LA).date, "2026-12-05");
  });

  it("lists every day it touches, in its zone", () => {
    const trip = eventFieldsInput.parse({ ...base, endDate: "2026-12-06" });
    assert.deepEqual(eventDays({ ...trip, timeZone: LA }), ["2026-12-04", "2026-12-05", "2026-12-06"]);
    const evening = eventFieldsInput.parse({ ...base, startTime: "18:00", endTime: "22:00" });
    assert.deepEqual(eventDays({ ...evening, timeZone: LA }), ["2026-12-04"]);
    const midnight = eventFieldsInput.parse({ ...base, startTime: "20:00", endTime: "00:00" });
    assert.deepEqual(eventDays({ ...midnight, timeZone: LA }), ["2026-12-04"]);
  });

  it("formats a schedule time range in the zone", () => {
    const start = zonedTimeToUtc("2026-12-04", "09:30", LA)!;
    const end = zonedTimeToUtc("2026-12-04", "11:00", LA)!;
    assert.equal(formatTimeRange(start, end, LA), "9:30 – 11:00 AM");
    assert.equal(formatTimeRange(start, null, LA), "9:30 AM");
  });
});

describe("schedule window", () => {
  const at = (date: string, time: string) => zonedTimeToUtc(date, time, LA)!;
  const trip = { startsAt: at("2026-12-04", "16:00"), endsAt: at("2026-12-06", "14:00"), timeZone: LA };
  const evening = { startsAt: at("2026-12-04", "19:00"), endsAt: null, timeZone: LA };

  it("runs from start to end, or to midnight without an end", () => {
    assert.equal(scheduleWindow(trip).end.getTime(), trip.endsAt.getTime());
    assert.equal(scheduleWindow(evening).end.getTime(), at("2026-12-05", "00:00").getTime());
    assert.deepEqual(eventDays(evening), ["2026-12-04"]);
    assert.deepEqual(eventDays({ ...evening, startsAt: at("2026-12-04", "23:00") }), ["2026-12-04"]);
  });

  it("keeps items inside it", () => {
    assert.ok(withinScheduleWindow(trip, at("2026-12-04", "16:00"), at("2026-12-04", "18:00")));
    assert.ok(!withinScheduleWindow(trip, at("2026-12-04", "15:00"), null), "before it starts");
    assert.ok(withinScheduleWindow(trip, at("2026-12-06", "13:00"), at("2026-12-06", "14:00")));
    assert.ok(!withinScheduleWindow(trip, at("2026-12-06", "13:00"), at("2026-12-06", "15:00")), "runs past the end");
    assert.ok(!withinScheduleWindow(trip, at("2026-12-06", "14:00"), null), "starts at the end");
    assert.ok(withinScheduleWindow(evening, at("2026-12-04", "22:00"), at("2026-12-05", "00:00")), "until midnight");
    assert.ok(!withinScheduleWindow(evening, at("2026-12-04", "23:00"), at("2026-12-05", "01:00")), "past midnight");
  });
});
