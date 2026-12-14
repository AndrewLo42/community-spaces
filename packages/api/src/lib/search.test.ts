import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { containsPattern, prefixPattern } from "./search";

describe("search patterns", () => {
  it("wraps plain text", () => {
    assert.equal(containsPattern("book club"), "%book club%");
    assert.equal(prefixPattern("run"), "run%");
  });

  it("escapes LIKE wildcards so they match literally", () => {
    assert.equal(containsPattern("50%"), "%50\\%%");
    assert.equal(containsPattern("a_b"), "%a\\_b%");
    assert.equal(prefixPattern("%"), "\\%%");
  });

  it("escapes backslashes first, so an escape can't be smuggled in", () => {
    assert.equal(containsPattern("\\"), "%\\\\%");
    assert.equal(containsPattern("\\%"), "%\\\\\\%%");
  });
});
