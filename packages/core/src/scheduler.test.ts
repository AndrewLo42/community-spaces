import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatWeeklyHours, hoursWarning, parseDayHours, weekdayOf, type WeeklyHours } from "./hours";
import { planningDays, proposeTimes, type Candidate } from "./scheduler";

const h = (hh: number, mm = 0) => hh * 60 + mm;
// 2026-12-11 is a Friday; 12 Sat, 13 Sun, 14 Mon.
const museum: WeeklyHours = { mon: [], tue: [[h(10), h(18)]], wed: [[h(10), h(18)]], thu: [[h(10), h(21)]], fri: [[h(10), h(18)]], sat: [[h(10), h(18)]], sun: [[h(10), h(18)]] };

function candidate(c: Partial<Candidate> & { id: string }): Candidate {
  return { title: c.id, votes: 0, fixed: null, from: null, until: null, durationMinutes: null, timeOfDay: "any", hours: null, ...c };
}

describe("opening hours", () => {
  it("reads hours the way people type them", () => {
    assert.deepEqual(parseDayHours("10:00–18:00"), [[h(10), h(18)]]);
    assert.deepEqual(parseDayHours("9-12, 2pm-5pm"), [[h(9), h(12)], [h(14), h(17)]]);
    assert.deepEqual(parseDayHours("6 PM to 2 AM"), [[h(18), 1440]]);
    assert.deepEqual(parseDayHours("closed"), []);
    assert.deepEqual(parseDayHours(""), []);
    assert.equal(parseDayHours("whenever"), null);
  });

  it("knows the weekday of a date", () => {
    assert.equal(weekdayOf("2026-12-11"), "fri");
    assert.equal(weekdayOf("2026-12-14"), "mon");
  });

  it("summarizes a week in runs", () => {
    assert.equal(formatWeeklyHours(museum), "Mon closed · Tue–Wed 10 AM–6 PM · Thu 10 AM–9 PM · Fri–Sun 10 AM–6 PM");
  });

  it("warns when a time falls outside the hours", () => {
    assert.equal(hoursWarning(museum, "2026-12-14", h(11), h(12)), "Closed on Mondays");
    assert.equal(hoursWarning(museum, "2026-12-12", h(17), h(19)), "Open 10 AM–6 PM that day");
    assert.equal(hoursWarning(museum, "2026-12-12", h(11), h(13)), null);
    assert.equal(hoursWarning(null, "2026-12-12", h(3), h(4)), null);
  });
});

describe("scheduler", () => {
  const days = planningDays(["2026-12-11", "2026-12-12", "2026-12-13"], h(16), h(14));

  it("uses the event's own start and end on its first and last days", () => {
    assert.deepEqual(
      days.map((d) => [d.start, d.end]),
      [
        [h(16), h(22)],
        [h(8), h(22)],
        [h(8), h(14)],
      ],
    );
  });

  it("fits flexible ideas around what's scheduled, with a buffer", () => {
    const { proposals } = proposeTimes({
      days: [{ date: "2026-12-12", start: h(8), end: h(12) }],
      busy: [{ date: "2026-12-12", start: h(8), end: h(9), title: "Breakfast" }],
      candidates: [candidate({ id: "walk", durationMinutes: 60 })],
    });
    assert.deepEqual(proposals[0], { id: "walk", date: "2026-12-12", start: h(9, 15), end: h(10, 15), note: null });
  });

  it("keeps inside opening hours and avoids closed days", () => {
    const { proposals } = proposeTimes({
      days: planningDays(["2026-12-14"], h(8), h(22)).concat(planningDays(["2026-12-12"], h(8), h(22))),
      busy: [],
      candidates: [candidate({ id: "museum", hours: museum, durationMinutes: 180 })],
    });
    assert.equal(proposals[0]!.date, "2026-12-12");
    assert.ok(proposals[0]!.start >= h(10) && proposals[0]!.end <= h(18));
  });

  it("honors a time of day, and says so when it can't", () => {
    const { proposals } = proposeTimes({
      days: [{ date: "2026-12-12", start: h(8), end: h(22) }],
      busy: [{ date: "2026-12-12", start: h(17), end: h(22), title: "Dinner" }],
      candidates: [candidate({ id: "sunset", timeOfDay: "evening" }), candidate({ id: "coffee", timeOfDay: "morning", durationMinutes: 30 })],
    });
    const byId = Object.fromEntries(proposals.map((p) => [p.id, p]));
    assert.ok(byId.coffee!.start >= h(8) && byId.coffee!.end <= h(12) && byId.coffee!.note === null);
    assert.match(byId.sunset!.note ?? "", /Not in the evening/);
  });

  it("places the most-voted first when there's room for only one", () => {
    const { proposals, unplaced } = proposeTimes({
      days: [{ date: "2026-12-12", start: h(10), end: h(12) }],
      busy: [],
      candidates: [candidate({ id: "few", votes: 1, durationMinutes: 120 }), candidate({ id: "many", votes: 5, durationMinutes: 120 })],
    });
    assert.deepEqual(
      proposals.map((p) => p.id),
      ["many"],
    );
    assert.equal(unplaced[0]!.id, "few");
    assert.match(unplaced[0]!.reason, /No free 2h/);
  });

  it("spreads ideas across days", () => {
    const { proposals } = proposeTimes({
      days: [
        { date: "2026-12-12", start: h(8), end: h(22) },
        { date: "2026-12-13", start: h(8), end: h(22) },
      ],
      busy: [],
      candidates: [candidate({ id: "a", durationMinutes: 120 }), candidate({ id: "b", durationMinutes: 120 })],
    });
    assert.deepEqual(new Set(proposals.map((p) => p.date)).size, 2);
  });

  it("keeps a suggestion's own days and set time", () => {
    const { proposals, unplaced } = proposeTimes({
      days,
      busy: [{ date: "2026-12-12", start: h(13), end: h(15), title: "Kayaking" }],
      candidates: [
        candidate({ id: "sunday", from: "2026-12-13" }),
        candidate({ id: "set", fixed: { date: "2026-12-12", start: h(14), end: h(15) } }),
        candidate({ id: "closed", hours: museum, from: "2026-12-14" }),
      ],
    });
    const byId = Object.fromEntries(proposals.map((p) => [p.id, p]));
    assert.equal(byId.sunday!.date, "2026-12-13");
    assert.equal(byId.set!.start, h(14));
    assert.equal(byId.set!.note, "Overlaps Kayaking");
    assert.equal(unplaced[0]!.id, "closed");
  });
});

describe("costs", () => {
  it("formats money per currency", async () => {
    const { formatMoney } = await import("./scheduler");
    assert.equal(formatMoney(4000, "USD"), "$40");
    assert.equal(formatMoney(1250, "EUR"), "€12.50");
    assert.equal(formatMoney(300000, "JPY"), "¥3,000");
  });

  it("totals priced items per person, by currency", async () => {
    const { costSummary } = await import("./scheduler");
    assert.equal(costSummary([{ costCents: null, currency: "USD" }]), null);
    assert.deepEqual(
      costSummary([
        { costCents: 4000, currency: "USD" },
        { costCents: 4500, currency: "USD" },
        { costCents: 2000, currency: "EUR" },
        { costCents: null, currency: "USD" },
      ]),
      { label: "About $85 + €20 per person", priced: 3 },
    );
  });
});

describe("plan settings", () => {
  it("uses the organizer's buffer", async () => {
    const { proposeTimes } = await import("./scheduler");
    const { proposals } = proposeTimes({
      days: [{ date: "2026-12-12", start: h(8), end: h(12) }],
      busy: [{ date: "2026-12-12", start: h(8), end: h(9), title: "Breakfast" }],
      candidates: [candidate({ id: "walk" })],
      buffer: 45,
    });
    assert.equal(proposals[0]!.start, h(9, 45));
    const none = proposeTimes({
      days: [{ date: "2026-12-12", start: h(8), end: h(12) }],
      busy: [{ date: "2026-12-12", start: h(8), end: h(9), title: "Breakfast" }],
      candidates: [candidate({ id: "walk" })],
      buffer: 0,
    });
    assert.equal(none.proposals[0]!.start, h(9));
  });

  it("uses the organizer's day hours in the middle of a trip", async () => {
    const { planningDays } = await import("./scheduler");
    const days = planningDays(["2026-12-11", "2026-12-12", "2026-12-13"], h(16), h(14), { dayStart: h(10), dayEnd: h(18), buffer: 15, protectLunch: false });
    assert.deepEqual(days[1], { date: "2026-12-12", start: h(10), end: h(18) });
  });

  it("keeps lunch free, without a gap around it", async () => {
    const { proposeTimes } = await import("./scheduler");
    const { proposals } = proposeTimes({
      days: [{ date: "2026-12-12", start: h(11), end: h(15) }],
      busy: [],
      candidates: [candidate({ id: "long", durationMinutes: 120 }), candidate({ id: "short", durationMinutes: 90 })],
      protectLunch: true,
    });
    const byId = Object.fromEntries(proposals.map((p) => [p.id, p]));
    assert.ok(!proposals.some((p) => p.start < h(13, 30) && p.end > h(12, 30)), "nothing over lunch");
    assert.equal(byId.long, undefined);
    assert.deepEqual([byId.short!.start, byId.short!.end], [h(11), h(12, 30)], "right up to lunch, no gap needed");
  });

  it("doesn't add lunch when something's already scheduled then", async () => {
    const { lunchSlots } = await import("./scheduler");
    const days = [{ date: "2026-12-12", start: h(8), end: h(22) }];
    assert.equal(lunchSlots(days, [{ date: "2026-12-12", start: h(12), end: h(13), title: "Picnic" }]).length, 0);
    assert.equal(lunchSlots(days, []).length, 1);
    assert.equal(lunchSlots([{ date: "2026-12-12", start: h(16), end: h(22) }], []).length, 0);
  });
});
