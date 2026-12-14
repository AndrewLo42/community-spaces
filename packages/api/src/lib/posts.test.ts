import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { afterCursor, encodeCursor, FEED_PAGE_SIZE, paginate } from "./posts";

const row = (i: number) => ({ id: `p${String(i).padStart(3, "0")}`, createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 1000 - i)) });

describe("feed cursors", () => {
  it("encodes the time and id", () => {
    assert.equal(encodeCursor(row(1)), "2026-01-01T00:16:39.000Z|p001");
  });

  it("ignores cursors it can't read instead of failing", () => {
    for (const bad of [undefined, "", "garbage", "not-a-date|p1", "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z|"]) {
      assert.equal(afterCursor(bad), undefined, String(bad));
    }
  });

  it("filters after a valid cursor", () => {
    assert.notEqual(afterCursor(encodeCursor(row(1))), undefined);
  });
});

describe("paginate", () => {
  it("gives no cursor when everything fits", () => {
    const rows = Array.from({ length: FEED_PAGE_SIZE }, (_, i) => row(i));
    const { page, nextCursor } = paginate(rows);
    assert.equal(page.length, FEED_PAGE_SIZE);
    assert.equal(nextCursor, null);
  });

  it("drops the extra row and points the cursor at the last one shown", () => {
    const rows = Array.from({ length: FEED_PAGE_SIZE + 1 }, (_, i) => row(i));
    const { page, nextCursor } = paginate(rows);
    assert.equal(page.length, FEED_PAGE_SIZE);
    assert.equal(nextCursor, encodeCursor(rows[FEED_PAGE_SIZE - 1]!));
  });

  it("handles an empty page", () => {
    assert.deepEqual(paginate([]), { page: [], nextCursor: null });
  });
});
