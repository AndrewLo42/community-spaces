import { comments, eq, inArray, postImages, posts, uploads, type Db } from "@cs/db";
import type { Storage } from "../storage";
import { bumpCommentCount, threadOf } from "./threads";
import { discardUploads } from "./uploads";

// Removal is a soft delete: the words disappear for everyone but stay in the
// database for moderators' records and so reports keep their context. Photos are
// deleted for real, because anyone with a photo's address can open it.

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Unlinks the photos from these posts and marks the files as unused, so the
 * cleanup cron deletes any that the caller doesn't get to. Returns their keys.
 */
async function detachPhotos(tx: Tx, postIds: string[]): Promise<string[]> {
  const images = await tx.delete(postImages).where(inArray(postImages.postId, postIds)).returning({ key: postImages.storageKey });
  const keys = images.map((i) => i.key);
  if (keys.length > 0) {
    await tx.update(uploads).set({ attachedAt: null, createdAt: new Date(0) }).where(inArray(uploads.key, keys));
  }
  return keys;
}

export async function removePost(db: Db, storage: Storage, postId: string) {
  const keys = await db.transaction(async (tx) => {
    await tx.update(posts).set({ status: "removed" }).where(eq(posts.id, postId));
    return detachPhotos(tx, [postId]);
  });
  await discardUploads(db, storage, keys);
}

/**
 * Deletes photos still linked to removed posts: those removed before removal
 * deleted photos. Returns how many it handled; call again until it's 0.
 */
export async function deleteRemovedPostPhotos(db: Db, storage: Storage, limit = 500) {
  const removed = await db
    .selectDistinct({ id: posts.id })
    .from(posts)
    .innerJoin(postImages, eq(postImages.postId, posts.id))
    .where(eq(posts.status, "removed"))
    .limit(limit);
  if (removed.length === 0) return 0;
  const keys = await db.transaction((tx) =>
    detachPhotos(
      tx,
      removed.map((p) => p.id),
    ),
  );
  await discardUploads(db, storage, keys);
  return keys.length;
}

export async function removeComment(
  db: Db,
  comment: { id: string; postId: string | null; eventId: string | null; status: string },
) {
  if (comment.status === "removed") return;
  await db.transaction(async (tx) => {
    await tx.update(comments).set({ status: "removed" }).where(eq(comments.id, comment.id));
    await bumpCommentCount(tx, threadOf(comment), -1);
  });
}
