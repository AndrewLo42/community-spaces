import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { and, eq, eventChangeEmails, events, inArray, notifications, users } from "@cs/db";
import type { SessionUser } from "../trpc";
import { errorCode, eventForm, Fixture } from "./harness";

const f = new Fixture("event");
let organizer: SessionUser, mod: SessionUser, alice: SessionUser, bob: SessionUser, outsider: SessionUser, banned: SessionUser;
let privateGroup: string, publicGroup: string;

before(async () => {
  await f.checkLocal();
  [organizer, mod, alice, bob, outsider, banned] = await f.users("Organizer", "Mod", "Alice", "Bob", "Outsider", "Banned");
  privateGroup = (await f.group(organizer, { visibility: "private", joinPolicy: "request" })).id;
  publicGroup = (await f.group(organizer)).id;
  for (const g of [privateGroup, publicGroup]) {
    await f.addMember(g, mod, "moderator");
    await f.addMember(g, alice);
    await f.addMember(g, bob);
  }
  await f.addMember(publicGroup, banned, "member", "banned");
});
after(() => f.cleanup());

beforeEach(async () => {
  const everyone = [organizer, mod, alice, bob, outsider, banned].map((u) => u.id);
  await f.db.delete(notifications).where(inArray(notifications.userId, everyone));
  await f.db.update(users).set({ mutedNotifications: [] }).where(inArray(users.id, everyone));
  f.host.sent.length = 0;
  f.host.queued.length = 0;
});

const create = (groupId: string, overrides: Record<string, unknown> = {}) =>
  f.caller(organizer).event.create({ groupId, ...eventForm(10, overrides) }).then((e) => e.id);
const counts = async (eventId: string) => {
  const e = await f.caller(organizer).event.byId({ eventId });
  return { going: e.goingCount, maybe: e.maybeCount };
};
const rsvp = (u: SessionUser, eventId: string, status: "going" | "maybe" | "not_going", share?: string) =>
  f.caller(u).event.rsvp({ eventId, status, share });
const notices = (u: SessionUser, eventId: string, type: string) =>
  f.db
    .select()
    .from(notifications)
    .where(and(eq(notifications.userId, u.id), eq(notifications.eventId, eventId), eq(notifications.type, type as never)));

describe("creating events", () => {
  it("marks the organizer as going", async () => {
    const id = await create(privateGroup);
    assert.deepEqual(await counts(id), { going: 1, maybe: 0 });
    assert.equal((await f.caller(organizer).event.byId({ eventId: id })).viewer.rsvp, "going");
  });

  it("refuses a time that's already passed", async () => {
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    assert.equal(await errorCode(() => f.caller(organizer).event.create({ groupId: privateGroup, ...eventForm(0, { date: yesterday }) })), "BAD_REQUEST");
  });

  it("lets the organizer and moderators change it, not other members", async () => {
    const id = await create(privateGroup);
    assert.equal(await errorCode(() => f.caller(alice).event.update({ eventId: id, ...eventForm(10, { title: "Mine now" }) })), "FORBIDDEN");
    await f.caller(mod).event.update({ eventId: id, ...eventForm(10, { title: "Fixed by a mod" }) });
    assert.equal((await f.caller(alice).event.byId({ eventId: id })).title, "Fixed by a mod");
    assert.equal(await errorCode(() => f.caller(alice).event.cancel({ eventId: id })), "FORBIDDEN");
  });
});

describe("RSVPs", () => {
  it("keeps the going and maybe counts in step with answers", async () => {
    const id = await create(privateGroup);
    await rsvp(alice, id, "going");
    await rsvp(bob, id, "maybe");
    assert.deepEqual(await counts(id), { going: 2, maybe: 1 });
    await rsvp(alice, id, "maybe");
    assert.deepEqual(await counts(id), { going: 1, maybe: 2 });
    await rsvp(alice, id, "maybe");
    assert.deepEqual(await counts(id), { going: 1, maybe: 2 }, "the same answer twice changes nothing");
    await rsvp(bob, id, "not_going");
    await rsvp(alice, id, "not_going");
    assert.deepEqual(await counts(id), { going: 1, maybe: 0 });
  });

  it("tells the organizer who's coming in one notice, unless they turned it off", async () => {
    const id = await create(privateGroup);
    await rsvp(alice, id, "going");
    await rsvp(bob, id, "maybe");
    await rsvp(alice, id, "maybe"); // going → maybe isn't news
    const [notice] = await notices(organizer, id, "event_rsvp");
    assert.deepEqual(notice!.actorIds, [alice.id, bob.id]);

    await f.db.delete(notifications).where(eq(notifications.userId, organizer.id));
    await f.caller(organizer).notification.setNotificationSetting({ setting: "rsvps", enabled: false });
    await rsvp(alice, id, "going");
    assert.equal((await notices(organizer, id, "event_rsvp")).length, 0);
  });

  it("keeps outsiders of a private group out unless they hold the share link", async () => {
    const id = await create(privateGroup);
    assert.equal(await errorCode(() => rsvp(outsider, id, "going")), "NOT_FOUND");
    const { code } = await f.caller(organizer).event.setSharing({ eventId: id, enabled: true, showLocation: true });
    assert.equal(await errorCode(() => rsvp(outsider, id, "going", "wrong-code")), "NOT_FOUND");
    await rsvp(outsider, id, "going", code!);
    // Once coming, they can open it without the link.
    const asGuest = await f.caller(outsider).event.byId({ eventId: id });
    assert.equal(asGuest.guest, true);
    assert.equal(asGuest.viewer.rsvp, "going");
  });

  it("lets anyone come to a public group's event, except people the group banned", async () => {
    const id = await create(publicGroup);
    await rsvp(outsider, id, "maybe");
    assert.equal(await errorCode(() => rsvp(banned, id, "going")), "FORBIDDEN");
    assert.deepEqual(await counts(id), { going: 1, maybe: 1 });
  });

  it("refuses answers once an event is cancelled or over", async () => {
    const cancelled = await create(privateGroup);
    await f.caller(organizer).event.cancel({ eventId: cancelled });
    assert.equal(await errorCode(() => rsvp(alice, cancelled, "going")), "FORBIDDEN");

    const past = await create(privateGroup);
    await f.db
      .update(events)
      .set({ startsAt: new Date(Date.now() - 5 * 3_600_000), endsAt: new Date(Date.now() - 3_600_000) })
      .where(eq(events.id, past));
    assert.equal(await errorCode(() => rsvp(alice, past, "going")), "FORBIDDEN");
  });
});

describe("capacity", () => {
  it("stops new going answers when full, never maybes, and frees spots", async () => {
    const id = await create(privateGroup, { capacity: 2 }); // the organizer takes one
    await rsvp(alice, id, "going");
    assert.equal(await errorCode(() => rsvp(bob, id, "going")), "CONFLICT");
    await rsvp(bob, id, "maybe");
    const view = await f.caller(bob).event.byId({ eventId: id });
    assert.equal(view.spotsLeft, 0);
    assert.equal(view.viewer.canRsvp.going, false);
    assert.equal(view.viewer.canRsvp.maybe, true);

    await rsvp(alice, id, "going"); // keeping your own spot is fine when full
    await rsvp(alice, id, "not_going");
    await rsvp(bob, id, "going");
    assert.deepEqual(await counts(id), { going: 2, maybe: 0 });
  });

  it("gives the last spot to one of two people answering at once", async () => {
    const id = await create(privateGroup, { capacity: 2 });
    const results = await Promise.allSettled([rsvp(alice, id, "going"), rsvp(bob, id, "going")]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.deepEqual(await counts(id), { going: 2, maybe: 0 });
  });

  it("never bumps anyone when lowered", async () => {
    const id = await create(privateGroup, { capacity: 5 });
    await rsvp(alice, id, "going");
    await rsvp(bob, id, "going");
    await f.caller(organizer).event.update({ eventId: id, ...eventForm(10, { capacity: 1 }) });
    assert.deepEqual(await counts(id), { going: 3, maybe: 0 });
    assert.equal(await errorCode(() => rsvp(mod, id, "going")), "CONFLICT");
  });
});

describe("telling attendees about changes", () => {
  const withMailer = (u: SessionUser) => f.caller(u, { withMailer: true });

  async function comingEvent() {
    const id = await create(privateGroup, { location: "Park" });
    await rsvp(alice, id, "going");
    await rsvp(bob, id, "maybe");
    return id;
  }

  it("turns a few edits in a row into one notice and one email about where things ended up", async () => {
    const id = await comingEvent();
    await withMailer(organizer).event.update({ eventId: id, ...eventForm(10, { startTime: "11:00", endTime: "13:00", location: "Park" }) });
    await withMailer(organizer).event.update({ eventId: id, ...eventForm(10, { startTime: "11:00", endTime: "13:00", location: "Library" }) });

    const inApp = await notices(alice, id, "event_changed");
    assert.equal(inApp.length, 1, "one unread notice, updated in place");
    assert.equal(inApp[0]!.data?.changed, "both", "it says the time and the place both changed");
    assert.equal((await notices(organizer, id, "event_changed")).length, 0, "not for whoever made the change");

    assert.equal(f.host.queued.length, 2);
    await f.host.flush();
    assert.equal(f.host.sent.length, 1, "the earlier wait gives way to the later one");
    const [email] = f.host.sent;
    assert.deepEqual(email!.change, { kind: "changed", changed: "both" });
    assert.equal(email!.location, "Library");
    assert.deepEqual(email!.recipients.map((r) => r.id).sort(), [alice.id, bob.id].sort());
    assert.equal((await f.db.select().from(eventChangeEmails).where(eq(eventChangeEmails.eventId, id))).length, 0, "sent once, then forgotten");
  });

  it("sends nothing when the change is undone before the email goes", async () => {
    const id = await comingEvent();
    await withMailer(organizer).event.update({ eventId: id, ...eventForm(10, { startTime: "15:00", endTime: "16:00", location: "Park" }) });
    await withMailer(organizer).event.update({ eventId: id, ...eventForm(10, { location: "Park" }) });
    await f.host.flush();
    assert.equal(f.host.sent.length, 0);
  });

  it("stays quiet about a reworded description", async () => {
    const id = await comingEvent();
    await withMailer(organizer).event.update({ eventId: id, ...eventForm(10, { location: "Park", description: "Bring snacks" }) });
    assert.equal(f.host.queued.length, 0);
    assert.equal((await notices(alice, id, "event_changed")).length, 0);
  });

  it("emails a cancellation right away, replacing a change email still waiting", async () => {
    const id = await comingEvent();
    await withMailer(organizer).event.update({ eventId: id, ...eventForm(10, { startTime: "11:00", endTime: "13:00", location: "Park" }) });
    await withMailer(organizer).event.cancel({ eventId: id });
    await f.host.flush();

    assert.equal(f.host.sent.length, 1);
    assert.deepEqual(f.host.sent[0]!.change, { kind: "cancelled" });
    assert.equal((await notices(bob, id, "event_cancelled")).length, 1);
    assert.equal(await errorCode(() => f.caller(organizer).event.update({ eventId: id, ...eventForm(12) })), "FORBIDDEN", "cancelled events stay as they were");
  });
});
