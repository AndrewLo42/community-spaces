import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatTimeInput, parseTimeInput, timeOptions } from "./time-input";

describe("parseTimeInput", () => {
  // One line per way of typing a time. Add a line when someone finds a new one.
  const cases: [typed: string, expected: string | null][] = [
    // Hour only: 24-hour without am/pm
    ["9", "09:00"],
    ["09", "09:00"],
    ["0", "00:00"],
    ["12", "12:00"],
    ["16", "16:00"],
    ["23", "23:00"],
    // am / pm, however it's written
    ["9a", "09:00"],
    ["9am", "09:00"],
    ["9 AM", "09:00"],
    ["9 a.m.", "09:00"],
    ["9p", "21:00"],
    ["9 pm", "21:00"],
    ["12am", "00:00"],
    ["12pm", "12:00"],
    ["12:30 am", "00:30"],
    // Digits only: the last two are minutes
    ["930", "09:30"],
    ["930p", "21:30"],
    ["0930", "09:30"],
    ["1616", "16:16"],
    ["1200", "12:00"],
    ["2400", "00:00"],
    ["9 30", "09:30"],
    // With a separator
    ["9:30", "09:30"],
    ["16:16", "16:16"],
    ["9.30", "09:30"],
    ["18h00", "18:00"],
    ["9:30pm", "21:30"],
    ["24:00", "00:00"],
    ["00:00", "00:00"],
    // Words
    ["noon", "12:00"],
    ["Midnight", "00:00"],
    // Not a time
    ["", null],
    ["   ", null],
    ["25", null],
    ["24:30", null],
    ["960", null],
    ["9:60", null],
    ["9:3", null],
    ["13pm", null],
    ["0am", null],
    ["12345", null],
    ["123:45", null],
    ["nine", null],
    ["9:30:00", null],
  ];
  for (const [typed, expected] of cases) {
    it(`${JSON.stringify(typed)} → ${expected}`, () => assert.equal(parseTimeInput(typed), expected));
  }
});

describe("formatTimeInput", () => {
  it("writes 12-hour times with minutes", () => {
    assert.equal(formatTimeInput("09:00"), "9:00 AM");
    assert.equal(formatTimeInput("16:16"), "4:16 PM");
    assert.equal(formatTimeInput("12:00"), "12:00 PM");
    assert.equal(formatTimeInput("00:00"), "12:00 AM");
    assert.equal(formatTimeInput("00:30"), "12:30 AM");
  });

  it("reads back what it writes", () => {
    for (const t of timeOptions(5)) assert.equal(parseTimeInput(formatTimeInput(t)), t);
  });
});

describe("timeOptions", () => {
  it("covers the day in steps", () => {
    const quarter = timeOptions();
    assert.equal(quarter.length, 96);
    assert.equal(quarter[0], "00:00");
    assert.equal(quarter[37], "09:15");
    assert.equal(quarter.at(-1), "23:45");
    assert.equal(timeOptions(30).length, 48);
  });
});
