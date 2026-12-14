import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { z } from "zod";
import { MAX_POLL_OPTIONS } from "./constants";
import {
  addScheduleItemInput,
  createPollInput,
  createPostInput,
  eventFieldsInput,
  groupSettingsInput,
  scheduleSettingsInput,
  slugify,
  slugSchema,
  suggestScheduleItemInput,
  weeklyHoursSchema,
} from "./validation";

/** The paths and messages of every issue, or [] when the input is valid. */
function issues(schema: z.ZodType, input: unknown): string[] {
  const result = schema.safeParse(input);
  return result.success ? [] : result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
}

describe("group slugs", () => {
  it("makes a URL-safe slug from a name", () => {
    assert.equal(slugify("Portland Trail Runners"), "portland-trail-runners");
    assert.equal(slugify("  Café & Crêpes!! "), "cafe-crepes");
    assert.equal(slugify("---"), "");
  });

  it("caps the length without leaving a trailing dash", () => {
    const slug = slugify(`${"a".repeat(47)} b`);
    assert.equal(slug, "a".repeat(47));
    assert.ok(slugSchema.safeParse(slugify("x".repeat(100))).success);
  });

  it("accepts only lowercase words joined by single dashes", () => {
    assert.ok(slugSchema.safeParse("book-club-2").success);
    for (const bad of ["Book-Club", "book--club", "-book", "book_club", "ab"]) {
      assert.equal(slugSchema.safeParse(bad).success, false, bad);
    }
  });
});

describe("group settings", () => {
  it("only lets secret groups be joined by invite", () => {
    assert.deepEqual(issues(groupSettingsInput, { name: "Quiet club", visibility: "hidden", joinPolicy: "open" }), [
      "joinPolicy: Secret groups can only be joined by invite",
    ]);
    assert.deepEqual(issues(groupSettingsInput, { name: "Quiet club", visibility: "hidden", joinPolicy: "invite" }), []);
  });

  it("stores hashtags in one spelling, without repeats", () => {
    const g = groupSettingsInput.parse({ name: "Runners", tags: ["#Trail Running", "trail-running", "5K"] });
    assert.deepEqual(g.tags, ["trail-running", "5k"]);
  });
});

describe("posts", () => {
  it("needs words or a photo", () => {
    assert.deepEqual(issues(createPostInput, { groupId: "g", body: "   " }), ["body: Write something or add a photo"]);
    assert.deepEqual(issues(createPostInput, { groupId: "g", images: [{ key: "k", width: 10, height: 10 }] }), []);
  });
});

describe("event fields", () => {
  const base = { title: "Picnic", date: "2026-07-04", startTime: "12:00", timeZone: "America/Los_Angeles" };

  it("only takes http and https links", () => {
    assert.deepEqual(issues(eventFieldsInput, { ...base, link: "https://example.com/tickets" }), []);
    assert.deepEqual(issues(eventFieldsInput, { ...base, link: "javascript:alert(1)" }), ["link: Start the link with https://"]);
  });

  it("refuses an unknown time zone", () => {
    assert.deepEqual(issues(eventFieldsInput, { ...base, timeZone: "Mars/Olympus" }), ["timeZone: Unknown time zone"]);
  });

  it("leaves the end empty when there's no end time", () => {
    assert.equal(eventFieldsInput.parse(base).endsAt, null);
  });
});

describe("opening hours", () => {
  const closed = { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] };

  it("needs closing after opening", () => {
    assert.ok(weeklyHoursSchema.safeParse({ ...closed, mon: [[600, 1080]] }).success);
    assert.equal(weeklyHoursSchema.safeParse({ ...closed, mon: [[1080, 600]] }).success, false);
    assert.equal(weeklyHoursSchema.safeParse({ ...closed, mon: [[600, 1500]] }).success, false);
  });

  it("allows unknown hours", () => {
    assert.equal(weeklyHoursSchema.parse(undefined), null);
  });
});

describe("schedule items", () => {
  const item = { eventId: "e", title: "Kayaking", date: "2026-07-04" };

  it("need a start time unless they're all day", () => {
    assert.deepEqual(issues(addScheduleItemInput, item), ["startTime: Pick a time, or make it all day"]);
    assert.deepEqual(issues(addScheduleItemInput, { ...item, allDay: true }), []);
    assert.deepEqual(issues(addScheduleItemInput, { ...item, startTime: "10:00" }), []);
  });

  it("default to an activity in US dollars", () => {
    const parsed = addScheduleItemInput.parse({ ...item, allDay: true });
    assert.equal(parsed.kind, "activity");
    assert.equal(parsed.currency, "USD");
  });
});

describe("suggestions", () => {
  const idea = { eventId: "e", title: "Night market" };

  it("can leave the day and time open", () => {
    assert.deepEqual(issues(suggestScheduleItemInput, idea), []);
    assert.deepEqual(issues(suggestScheduleItemInput, { ...idea, date: "2026-07-04" }), []);
  });

  it("need a day for a time, and a start for an end", () => {
    assert.deepEqual(issues(suggestScheduleItemInput, { ...idea, startTime: "19:00" }), ["date: Pick a day for that time"]);
    assert.deepEqual(issues(suggestScheduleItemInput, { ...idea, date: "2026-07-04", endTime: "21:00" }), [
      "startTime: Add a start time too",
    ]);
  });

  it("need the last possible day on or after the first", () => {
    assert.deepEqual(issues(suggestScheduleItemInput, { ...idea, date: "2026-07-04", untilDate: "2026-07-06" }), []);
    assert.deepEqual(issues(suggestScheduleItemInput, { ...idea, date: "2026-07-04", untilDate: "2026-07-04" }), []);
    assert.deepEqual(issues(suggestScheduleItemInput, { ...idea, date: "2026-07-04", untilDate: "2026-07-03" }), [
      "untilDate: Pick a day after the first",
    ]);
    assert.deepEqual(issues(suggestScheduleItemInput, { ...idea, untilDate: "2026-07-06" }), ["untilDate: Pick a day after the first"]);
  });
});

describe("planning settings", () => {
  const settings = { eventId: "e", dayStart: 540, dayEnd: 1260, buffer: 15, protectLunch: true };

  it("need a day at least an hour long", () => {
    assert.deepEqual(issues(scheduleSettingsInput, settings), []);
    assert.deepEqual(issues(scheduleSettingsInput, { ...settings, dayEnd: 599 }), [
      "dayEnd: The day has to end at least an hour after it starts",
    ]);
  });

  it("only take the offered gaps", () => {
    assert.equal(scheduleSettingsInput.safeParse({ ...settings, buffer: 20 }).success, false);
  });
});

describe("polls", () => {
  const poll = { groupId: "g", question: "Where next?" };

  it("drops blank choices", () => {
    assert.deepEqual(createPollInput.parse({ ...poll, options: ["Coast", "", "  ", "Mountains"] }).options, ["Coast", "Mountains"]);
  });

  it("needs enough different choices, ignoring case", () => {
    assert.equal(createPollInput.safeParse({ ...poll, options: ["Coast", ""] }).success, false);
    assert.equal(createPollInput.safeParse({ ...poll, options: ["Coast", "coast"] }).success, false);
    const tooMany = Array.from({ length: MAX_POLL_OPTIONS + 1 }, (_, i) => `Option ${i}`);
    assert.equal(createPollInput.safeParse({ ...poll, options: tooMany }).success, false);
  });

  it("only closes after one of the offered lengths", () => {
    const options = ["Coast", "Mountains"];
    assert.ok(createPollInput.safeParse({ ...poll, options, closesInDays: 7 }).success);
    assert.equal(createPollInput.safeParse({ ...poll, options, closesInDays: 2 }).success, false);
  });
});
