import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { changeEmailDelayMs, whatChanged } from "./event-changes";

describe("whatChanged", () => {
  const before = {
    startsAt: new Date("2026-07-04T19:00:00Z"),
    endsAt: new Date("2026-07-04T21:00:00Z"),
    location: "Laurelhurst Park",
    link: "",
  };

  it("is nothing when the time and place are the same", () => {
    // New Date objects for the same instants: compared by time, not identity.
    assert.equal(whatChanged(before, { ...before, startsAt: new Date(before.startsAt), endsAt: new Date(before.endsAt) }), null);
  });

  it("notices a new start or end, including adding or removing the end", () => {
    assert.equal(whatChanged(before, { ...before, startsAt: new Date("2026-07-04T19:30:00Z") }), "time");
    assert.equal(whatChanged(before, { ...before, endsAt: new Date("2026-07-04T22:00:00Z") }), "time");
    assert.equal(whatChanged(before, { ...before, endsAt: null }), "time");
    assert.equal(whatChanged({ ...before, endsAt: null }, { ...before, endsAt: null }), null);
  });

  it("notices a new location or link", () => {
    assert.equal(whatChanged(before, { ...before, location: "Mt Tabor" }), "place");
    assert.equal(whatChanged(before, { ...before, link: "https://meet.example/abc" }), "place");
  });

  it("is both when both change", () => {
    assert.equal(whatChanged(before, { ...before, location: "Mt Tabor", startsAt: new Date("2026-07-05T19:00:00Z") }), "both");
  });
});

describe("changeEmailDelayMs", () => {
  it("waits two minutes unless the environment says otherwise", () => {
    const saved = process.env.EVENT_CHANGE_EMAIL_DELAY_MS;
    try {
      delete process.env.EVENT_CHANGE_EMAIL_DELAY_MS;
      assert.equal(changeEmailDelayMs(), 120_000);
      process.env.EVENT_CHANGE_EMAIL_DELAY_MS = "0";
      assert.equal(changeEmailDelayMs(), 0);
    } finally {
      if (saved === undefined) delete process.env.EVENT_CHANGE_EMAIL_DELAY_MS;
      else process.env.EVENT_CHANGE_EMAIL_DELAY_MS = saved;
    }
  });
});
