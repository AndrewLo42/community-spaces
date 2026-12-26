import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { eq, inArray, postImages, posts, reports, uploads, type Db } from "@cs/db";
import { deleteRemovedPostPhotos } from "../lib/moderation";
import type { Storage } from "../storage";
import type { SessionUser } from "../trpc";
import { errorCode, Fixture, storageStub } from "./harness";

const f = new Fixture("photos");
let owner: SessionUser;
let member: SessionUser;
let other: SessionUser;
let groupId: string;

before(async () => {
  await f.checkLocal();
  [owner, member, other] = await f.users("owner", "member", "other");
  groupId = (await f.group(owner, { postPolicy: "members" })).id;
  await f.addMember(groupId, member);
  await f.addMember(groupId, other);
});
after(() => f.cleanup());

/** Storage that remembers which files it was told to delete, or fails every time. */
function recordingStorage(fails = false) {
  const deleted: string[] = [];
  const storage: Storage = {
    ...storageStub,
    deleteObjects: async (keys) => {
      if (fails) throw new Error("storage is down (expected in this test)");
      deleted.push(...keys);
    },
  };
  return { storage, deleted };
}

/** A post by `member` with this many photos, uploaded and claimed as the site would. */
async function postWithPhotos(count: number, body = "Hello") {
  const keys = Array.from({ length: count }, () => `posts/${member.id}/${randomUUID()}.webp`);
  await f.db.insert(uploads).values(keys.map((key) => ({ key, userId: member.id, purpose: "post", size: 1 })));
  const images = keys.map((key) => ({ key, width: 10, height: 10 }));
  const { id } = await f.caller(member).post.create({ groupId, body, images });
  return { id, keys };
}

const imagesOf = (postId: string, db: Db = f.db) => db.select().from(postImages).where(eq(postImages.postId, postId));
const uploadsFor = (keys: string[], db: Db = f.db) => db.select().from(uploads).where(inArray(uploads.key, keys));
const postRow = async (id: string) => (await f.db.select().from(posts).where(eq(posts.id, id)))[0]!;

describe("photos of a removed post", () => {
  it("are deleted when the author removes it, and the words stay on record", async () => {
    const post = await postWithPhotos(2);
    const kept = await postWithPhotos(1);
    const { storage, deleted } = recordingStorage();
    await f.caller(member, { storage }).post.remove({ postId: post.id });

    assert.deepEqual(deleted.sort(), post.keys.sort());
    assert.equal((await imagesOf(post.id)).length, 0);
    assert.equal((await uploadsFor(post.keys)).length, 0);
    const row = await postRow(post.id);
    assert.equal(row.status, "removed");
    assert.equal(row.body, "Hello");
    assert.equal((await imagesOf(kept.id)).length, 1, "another post's photo is untouched");
  });

  it("are deleted when a moderator removes it from a report", async () => {
    const post = await postWithPhotos(1);
    await f.db.insert(reports).values({ groupId, reporterId: other.id, targetType: "post", targetId: post.id, reason: "spam" });
    const { storage, deleted } = recordingStorage();
    await f.caller(owner, { storage }).manage.resolveReport({ groupId, targetType: "post", targetId: post.id, action: "remove" });
    assert.deepEqual(deleted, post.keys);
  });

  it("are deleted when a pending post is declined, but kept when it's approved", async () => {
    const declined = await postWithPhotos(1);
    const approved = await postWithPhotos(1);
    await f.db.update(posts).set({ status: "pending" }).where(inArray(posts.id, [declined.id, approved.id]));
    const { storage, deleted } = recordingStorage();
    const caller = f.caller(owner, { storage });
    await caller.post.review({ postId: approved.id, approve: true });
    assert.deepEqual(deleted, []);
    assert.equal((await postRow(approved.id)).status, "published");
    await caller.post.review({ postId: declined.id, approve: false });
    assert.deepEqual(deleted, declined.keys);
    assert.equal((await postRow(declined.id)).status, "removed");
  });

  it("stay put when someone isn't allowed to remove the post", async () => {
    const post = await postWithPhotos(1);
    const { storage, deleted } = recordingStorage();
    assert.equal(await errorCode(() => f.caller(other, { storage }).post.remove({ postId: post.id })), "FORBIDDEN");
    assert.deepEqual(deleted, []);
    assert.equal((await imagesOf(post.id)).length, 1);
  });

  it("wait for the cleanup job if storage is down, and the post is still removed", async () => {
    const post = await postWithPhotos(1);
    await f.caller(member, { storage: recordingStorage(true).storage }).post.remove({ postId: post.id });
    assert.equal((await postRow(post.id)).status, "removed");
    const [upload] = await uploadsFor(post.keys);
    assert.equal(upload!.attachedAt, null);
    assert.equal(upload!.createdAt.getTime(), 0, "old enough for the next cleanup");
  });

  it("are swept up for posts removed before this existed", async () => {
    const old = await postWithPhotos(1);
    const live = await postWithPhotos(1);
    const { storage, deleted } = recordingStorage();
    // The sweep covers every group, so it runs in a transaction that's undone: local dev posts keep their photos.
    const undo = new Error("undo");
    await f.db
      .transaction(async (tx) => {
        const db = tx as unknown as Db;
        await db.update(posts).set({ status: "removed" }).where(eq(posts.id, old.id));
        while ((await deleteRemovedPostPhotos(db, storage)) > 0);
        assert.ok(deleted.includes(old.keys[0]!));
        assert.ok(!deleted.includes(live.keys[0]!));
        assert.equal((await imagesOf(old.id, db)).length, 0);
        assert.equal((await imagesOf(live.id, db)).length, 1);
        throw undo;
      })
      .catch((e) => {
        if (e !== undo) throw e;
      });
  });
});
