import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { UPLOAD_KEY_PATTERN, uploadOwner, userUploadPrefix } from "./storage";

// Ownership is read straight off the key, so these checks are what stop
// someone attaching another person's upload or pointing outside the folders.
describe("upload keys", () => {
  const key = "posts/user_123/0b6f1c2e-9d3a-4c1b-8f7e-2a5d6c7b8e9f.webp";

  it("reads the uploader from a valid key", () => {
    assert.equal(uploadOwner(key), "user_123");
    assert.equal(uploadOwner("avatars/u-1/abc.png"), "u-1");
    assert.equal(uploadOwner("banners/u1/abc.jpg"), "u1");
  });

  it("builds keys under the uploader's own prefix", () => {
    assert.ok(key.startsWith(userUploadPrefix("user_123", "post")));
    assert.equal(userUploadPrefix("u1", "avatar"), "avatars/u1/");
    assert.equal(userUploadPrefix("u1", "banner"), "banners/u1/");
  });

  it("rejects anything that isn't one of ours", () => {
    for (const bad of [
      "posts/../etc/passwd.png",
      "posts/user_123/../other/abc.webp",
      "posts/a/b/abc.webp",
      "../posts/u1/abc.webp",
      "/posts/u1/abc.webp",
      "secrets/u1/abc.webp",
      "posts/u1/abc.gif",
      "posts/u1/abc.webp.exe",
      "posts/u1/abc.WEBP",
      "posts//abc.webp",
      "posts/u1/.webp",
      "posts/u 1/abc.webp",
      "",
    ]) {
      assert.equal(uploadOwner(bad), null, bad);
      assert.equal(UPLOAD_KEY_PATTERN.test(bad), false, bad);
    }
  });
});
