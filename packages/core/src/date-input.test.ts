import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addDays } from "./events";
import { type DateGuess, formatDateInput, monthGrid, parseDateInput } from "./date-input";

// A Thursday. Dates typed without a year land on or after this.
const TODAY = "2026-12-17";

describe("parseDateInput", () => {
  const date = (d: string): DateGuess => ({ date: d });
  const either = (a: string, b: string): DateGuess => ({ choices: [a, b] });

  // One line per way of typing a date. Add a line when someone finds a new one.
  const cases: [typed: string, expected: DateGuess | null][] = [
    // Digits only
    ["122526", date("2026-12-25")],
    ["12252026", date("2026-12-25")],
    ["010127", date("2027-01-01")],
    ["1225", date("2026-12-25")],
    ["0103", date("2027-01-03")], // already past this year, so next year
    ["1217", date("2026-12-17")], // today counts
    ["1216", date("2027-12-16")],
    ["103", either("2027-01-03", "2027-10-03")], // 1/03 or 10/3
    ["125", either("2027-01-25", "2027-12-05")],
    ["011", date("2027-01-01")], // 0/11 isn't a date, so 01/1
    ["131", date("2027-01-31")], // 13/1 isn't a date
    ["12526", either("2026-01-25", "2026-12-05")],
    // With separators
    ["12/25/26", date("2026-12-25")],
    ["12-25-2026", date("2026-12-25")],
    ["12.25.26", date("2026-12-25")],
    ["12 25 26", date("2026-12-25")],
    ["1/3", date("2027-01-03")],
    ["1/3/27", date("2027-01-03")],
    ["12/20", date("2026-12-20")],
    ["2026-12-25", date("2026-12-25")],
    // Month names
    ["dec 25", date("2026-12-25")],
    ["Dec. 25", date("2026-12-25")],
    ["December 25th", date("2026-12-25")],
    ["25 dec", date("2026-12-25")],
    ["dec 25 2027", date("2027-12-25")],
    ["Sept 3", date("2027-09-03")],
    ["Fri, Dec 25, 2026", date("2026-12-25")], // what the field shows reads back
    // Words
    ["today", date(TODAY)],
    ["tomorrow", date("2026-12-18")],
    ["tmrw", date("2026-12-18")],
    ["sat", date("2026-12-19")],
    ["Monday", date("2026-12-21")],
    ["thu", date(TODAY)],
    // Leap days
    ["feb 29", date("2028-02-29")],
    ["2/29/27", null],
    // Not a date
    ["", null],
    ["12", null],
    ["13/1", null],
    ["2/30/27", null],
    ["1234567", null],
    ["123456789", null],
    ["000", null],
    ["abc", null],
    ["dec", null],
    ["dec 32", null],
    ["12/25/123", null],
  ];
  for (const [typed, expected] of cases) {
    it(`${JSON.stringify(typed)} → ${JSON.stringify(expected)}`, () => assert.deepEqual(parseDateInput(typed, TODAY), expected));
  }

  it("reads back everything it writes", () => {
    for (let i = -400; i < 800; i += 7) {
      const d = addDays(TODAY, i);
      assert.deepEqual(parseDateInput(formatDateInput(d), TODAY), { date: d });
    }
  });
});

describe("formatDateInput", () => {
  it("writes the weekday, month and year", () => {
    assert.equal(formatDateInput("2026-12-25"), "Fri, Dec 25, 2026");
    assert.equal(formatDateInput("2027-01-03"), "Sun, Jan 3, 2027");
  });
});

describe("monthGrid", () => {
  it("lays out a month in Sunday-first weeks", () => {
    const dec = monthGrid(2026, 12); // Dec 1, 2026 is a Tuesday
    assert.deepEqual(dec[0], [null, null, "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"]);
    assert.equal(dec.length, 5);
    assert.deepEqual(dec.at(-1), ["2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", null, null]);
    assert.equal(monthGrid(2027, 2).flat().filter(Boolean).length, 28);
    assert.equal(monthGrid(2028, 2).flat().filter(Boolean).length, 29);
  });
});
