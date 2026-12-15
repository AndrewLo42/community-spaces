import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { and, eq, notifications, sql, users } from "@cs/db";
import type { SessionUser } from "../trpc";
import { notify, notifyModQueue } from "../lib/notify";
import { errorCode, eventForm, Fixture } from "./harness";

const f = new Fixture("notif");
let owner: SessionUser, maria: SessionUser, dev: SessionUser, june: SessionUser;
let groupId: string;

before(async () => {
  await f.checkLocal();
  [owner, maria, dev, june] = await f.users("Owner", "Maria", "Dev", "June");
  groupId = (await f.group(owner)).id;
  await f.addMember(groupId, maria);
  await f.addMember(groupId, dev);
});
after(() => f.cleanup());

const rowsFor = (userId: string) =>
  f.db.select().from(notifications).where(eq(notifications.userId, userId)).orderBy(notifications.createdAt);

// Each test starts with empty inboxes and every kind turned on.
beforeEach(async () => {
  for (const u of [owner, maria, dev, june]) {
    await f.db.delete(notifications).where(eq(notifications.userId, u.id));
    await f.db.update(users).set({ mutedNotifications: [] }).where(eq(users.id, u.id));
  }
});

const commentOn = (key: string, actorId: string | null) =>
  ({ type: "comment", groupKey: key, groupId, actorId, data: { n: actorId ?? "app" } }) as const;

describe("notify", () => {
  it("coalesces events with the same key into one unread row, counting each person once", async () => {
    await notify(f.db, [owner.id], commentOn("comment:a", maria.id));
    await notify(f.db, [owner.id], commentOn("comment:a", dev.id));
    await notify(f.db, [owner.id], commentOn("comment:a", maria.id));

    const rows = await rowsFor(owner.id);
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0]!.actorIds, [maria.id, dev.id]);
    assert.equal(rows[0]!.actorId, maria.id, "the latest actor is shown");

    const list = await f.caller(owner).notification.list({});
    assert.equal(list.notifications.length, 1);
    assert.equal(list.notifications[0]!.actorCount, 2);
    assert.equal(list.notifications[0]!.actorName, "Maria");
  });

  it("keeps different keys apart", async () => {
    await notify(f.db, [owner.id], commentOn("comment:a", maria.id));
    await notify(f.db, [owner.id], commentOn("comment:b", maria.id));
    assert.equal((await rowsFor(owner.id)).length, 2);
  });

  it("starts a fresh row once the earlier one is read", async () => {
    await notify(f.db, [owner.id], commentOn("comment:a", maria.id));
    await f.caller(owner).notification.markAllRead();
    await notify(f.db, [owner.id], commentOn("comment:a", dev.id));

    const rows = await rowsFor(owner.id);
    assert.equal(rows.length, 2);
    assert.ok(rows[0]!.readAt);
    assert.equal(rows[1]!.readAt, null);
    assert.deepEqual(rows[1]!.actorIds, [dev.id]);
  });

  it("never tells the actor about their own action, and dedupes recipients", async () => {
    await notify(f.db, [maria.id, owner.id, owner.id], commentOn("comment:a", maria.id));
    assert.equal((await rowsFor(maria.id)).length, 0);
    assert.equal((await rowsFor(owner.id)).length, 1);
  });

  it("records app messages with no actor", async () => {
    await notify(f.db, [owner.id], { type: "event_reminder", groupKey: "reminder:x", groupId, actorId: null });
    await notify(f.db, [owner.id], { type: "event_reminder", groupKey: "reminder:x", groupId, actorId: null });
    const rows = await rowsFor(owner.id);
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0]!.actorIds, []);
  });

  it("skips people who muted that kind, but not kinds that can't be muted", async () => {
    await f.caller(owner).notification.setNotificationSetting({ setting: "comments", enabled: false });
    await notify(f.db, [owner.id, dev.id], commentOn("comment:a", maria.id));
    assert.equal((await rowsFor(owner.id)).length, 0, "muted");
    assert.equal((await rowsFor(dev.id)).length, 1, "others still hear");

    await notify(f.db, [owner.id], { type: "event_cancelled", groupKey: "event_cancelled:x", groupId, actorId: maria.id });
    assert.equal((await rowsFor(owner.id)).length, 1, "cancellations always come through");
  });

  it("notifies moderators and up about the review queue, in one row per group", async () => {
    const mod = await f.user("Mod");
    await f.addMember(groupId, mod, "moderator");
    await notifyModQueue(f.db, groupId, june.id);
    await notifyModQueue(f.db, groupId, dev.id);

    const modRows = await rowsFor(mod.id);
    assert.equal(modRows.length, 1);
    assert.equal(modRows[0]!.groupKey, `modqueue:${groupId}`);
    assert.equal(modRows[0]!.actorIds.length, 2);
    assert.equal((await rowsFor(owner.id)).length, 1, "the owner works the queue too");
    assert.equal((await rowsFor(maria.id)).length, 0, "plain members don't");
  });
});

describe("notification settings", () => {
  it("mutes once however many times it's turned off, and turns back on", async () => {
    const me = f.caller(owner).notification;
    await me.setNotificationSetting({ setting: "rsvps", enabled: false });
    await me.setNotificationSetting({ setting: "rsvps", enabled: false });
    await me.setNotificationSetting({ setting: "polls", enabled: false });
    assert.deepEqual((await me.preferences()).mutedNotifications, ["rsvps", "polls"]);

    await me.setNotificationSetting({ setting: "rsvps", enabled: true });
    assert.deepEqual((await me.preferences()).mutedNotifications, ["polls"]);
  });

  it("changes only the caller's own settings", async () => {
    await f.caller(owner).notification.setNotificationSetting({ setting: "schedule", enabled: false });
    assert.deepEqual((await f.caller(maria).notification.preferences()).mutedNotifications, []);
  });

  it("needs a signed-in user", async () => {
    assert.equal(await errorCode(() => f.caller(null).notification.unreadCount()), "UNAUTHORIZED");
  });
});

describe("reading notifications", () => {
  const backdate = async (userId: string, when: Date) => {
    // A raw update, so drizzle's onUpdate can't move updatedAt while we set it.
    await f.db.execute(sql`update notifications set updated_at = ${when.toISOString()}::timestamptz where user_id = ${userId}`);
  };
  const longAgo = new Date("2026-01-02T03:04:05.000Z");

  it("counts only the caller's unread notifications", async () => {
    await notify(f.db, [owner.id], commentOn("comment:a", maria.id));
    await notify(f.db, [owner.id], commentOn("comment:b", maria.id));
    await notify(f.db, [dev.id], commentOn("comment:a", maria.id));
    assert.equal(await f.caller(owner).notification.unreadCount(), 2);

    const [first] = await rowsFor(owner.id);
    await f.caller(owner).notification.markRead({ ids: [first!.id] });
    assert.equal(await f.caller(owner).notification.unreadCount(), 1);
    assert.equal(await f.caller(dev).notification.unreadCount(), 1);
  });

  // Regression: marking read used to reset updatedAt to the moment it was read,
  // which reordered the list and showed the wrong activity time.
  it("markRead keeps when the activity happened", async () => {
    await notify(f.db, [owner.id], commentOn("comment:a", maria.id));
    await backdate(owner.id, longAgo);
    const [row] = await rowsFor(owner.id);
    await f.caller(owner).notification.markRead({ ids: [row!.id] });

    const [read] = await rowsFor(owner.id);
    assert.ok(read!.readAt, "it's read");
    assert.equal(read!.updatedAt.toISOString(), longAgo.toISOString());
  });

  it("markAllRead and markSeen keep it too", async () => {
    await notify(f.db, [owner.id], commentOn("comment:a", maria.id));
    await backdate(owner.id, longAgo);
    await f.caller(owner).notification.markAllRead();
    assert.equal((await rowsFor(owner.id))[0]!.updatedAt.toISOString(), longAgo.toISOString());

    const event = await f.caller(owner).event.create({ groupId, ...eventForm(10) });
    await notify(f.db, [maria.id], { type: "event_rsvp", groupKey: `event_rsvp:${event.id}`, groupId, eventId: event.id, actorId: dev.id });
    await backdate(maria.id, longAgo);
    const seen = await f.caller(maria).notification.markSeen({ eventId: event.id });
    assert.equal(seen.updated, 1);
    const [row] = await rowsFor(maria.id);
    assert.ok(row!.readAt);
    assert.equal(row!.updatedAt.toISOString(), longAgo.toISOString());
  });

  it("can't mark someone else's notifications read", async () => {
    await notify(f.db, [dev.id], commentOn("comment:a", maria.id));
    const [theirs] = await rowsFor(dev.id);
    await f.caller(owner).notification.markRead({ ids: [theirs!.id] });
    await f.caller(owner).notification.markAllRead();
    const [after] = await rowsFor(dev.id);
    assert.equal(after!.readAt, null);
  });

  it("markSeen clears only notifications about that event", async () => {
    const caller = f.caller(owner);
    const a = await caller.event.create({ groupId, ...eventForm(10, { title: "Event A" }) });
    const b = await caller.event.create({ groupId, ...eventForm(11, { title: "Event B" }) });
    for (const e of [a, b]) {
      await notify(f.db, [maria.id], { type: "event_rsvp", groupKey: `event_rsvp:${e.id}`, groupId, eventId: e.id, actorId: dev.id });
    }
    await f.caller(maria).notification.markSeen({ eventId: a.id });
    const unread = await f.db
      .select({ eventId: notifications.eventId })
      .from(notifications)
      .where(and(eq(notifications.userId, maria.id), sql`${notifications.readAt} is null`));
    assert.deepEqual(unread, [{ eventId: b.id }]);
  });

  it("lists newest activity first and filters by tab", async () => {
    await notify(f.db, [owner.id], commentOn("comment:old", maria.id));
    await backdate(owner.id, longAgo);
    await notify(f.db, [owner.id], commentOn("comment:new", maria.id));
    const event = await f.caller(maria).event.create({ groupId, ...eventForm(10) });
    await notify(f.db, [owner.id], { type: "event_changed", groupKey: `event_changed:${event.id}`, groupId, eventId: event.id, actorId: maria.id });

    const me = f.caller(owner).notification;
    const all = await me.list({});
    assert.equal(all.notifications.length, 3);
    assert.equal(all.notifications.at(-1)!.updatedAt.toISOString(), longAgo.toISOString(), "oldest last");

    assert.deepEqual((await me.list({ filter: "events" })).notifications.map((n) => n.type), ["event_changed"]);
    assert.equal((await me.list({ filter: "posts" })).notifications.length, 2);
    await me.markAllRead();
    assert.equal((await me.list({ filter: "unread" })).notifications.length, 0);
  });
});
