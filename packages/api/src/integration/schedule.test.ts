import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq, inArray, notifications, scheduleItems } from "@cs/db";
import type { SessionUser } from "../trpc";
import { addDays, dayAhead, errorCode, eventForm, Fixture } from "./harness";

const f = new Fixture("sched");
// organizer: owns the group and plans the event. mod: a moderator. member: a
// member who's coming. bystander: a member who isn't. guest: from outside the
// private group, coming through a shared link. stranger: outside, no link.
let organizer: SessionUser, mod: SessionUser, member: SessionUser, bystander: SessionUser, guest: SessionUser, stranger: SessionUser;
let groupId: string;
let eventId: string;
let share: string;

// The event runs from 10:00 on D to 18:00 on D2, in New York.
const D = dayAhead(10);
const D2 = addDays(D, 1);

const item = (title: string, date: string, startTime: string, endTime = "") => ({ eventId, title, date, startTime, endTime });

async function newEvent(overrides: Record<string, unknown> = {}) {
  const e = await f.caller(organizer).event.create({ groupId, ...eventForm(10, { endDate: D2, endTime: "18:00", ...overrides }) });
  return e.id;
}

async function noticesOf(userId: string, type: string) {
  return f.db
    .select()
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.eventId, eventId), eq(notifications.type, type as never)));
}
const clearNotices = (...us: SessionUser[]) => f.db.delete(notifications).where(inArray(notifications.userId, us.map((u) => u.id)));

before(async () => {
  await f.checkLocal();
  [organizer, mod, member, bystander, guest, stranger] = await f.users("Organizer", "Mod", "Member", "Bystander", "Guest", "Stranger");
  groupId = (await f.group(organizer, { visibility: "private", joinPolicy: "request" })).id;
  await f.addMember(groupId, mod, "moderator");
  await f.addMember(groupId, member);
  await f.addMember(groupId, bystander);

  eventId = await newEvent();
  share = (await f.caller(organizer).event.setSharing({ eventId, enabled: true, showLocation: false })).code!;
  await f.caller(member).event.rsvp({ eventId, status: "going" });
  await f.caller(guest).event.rsvp({ eventId, status: "going", share });
});
after(() => f.cleanup());

describe("who can do what", () => {
  it("lets whoever manages the event edit it, and members and anyone coming suggest", async () => {
    const view = async (u: SessionUser | null, s?: string) => {
      const l = await f.caller(u).schedule.list({ eventId, share: s });
      return { canEdit: l.canEdit, canSuggest: l.canSuggest };
    };
    assert.deepEqual(await view(organizer), { canEdit: true, canSuggest: true });
    assert.deepEqual(await view(mod), { canEdit: true, canSuggest: true });
    assert.deepEqual(await view(member), { canEdit: false, canSuggest: true });
    assert.deepEqual(await view(bystander), { canEdit: false, canSuggest: true });
    assert.deepEqual(await view(guest), { canEdit: false, canSuggest: true });
    assert.deepEqual(await view(null, share), { canEdit: false, canSuggest: false });
    assert.equal(await errorCode(() => view(stranger)), "NOT_FOUND");
  });

  it("puts things on the schedule only for the organizer and moderators", async () => {
    await f.caller(organizer).schedule.add(item("Breakfast", D2, "09:00", "10:00"));
    await f.caller(mod).schedule.add(item("Walk", D2, "11:00", "12:00"));
    assert.equal(await errorCode(() => f.caller(member).schedule.add(item("Nope", D2, "13:00"))), "FORBIDDEN");
    assert.equal(await errorCode(() => f.caller(guest).schedule.add(item("Nope", D2, "13:00"))), "FORBIDDEN");
    assert.equal(await errorCode(() => f.caller(stranger).schedule.add(item("Nope", D2, "13:00"))), "NOT_FOUND");
  });

  it("hides who suggested what, and the places, from a guest who isn't coming", async () => {
    const suggestion = await f.caller(member).schedule.suggest({ ...item("Museum", D, "14:00", "15:00"), location: "1 Main St" });
    const asMember = await f.caller(bystander).schedule.list({ eventId });
    const mine = asMember.suggestions.find((s) => s.id === suggestion.id)!;
    assert.equal(mine.suggestedBy?.id, member.id);
    assert.equal(mine.location, "1 Main St");

    const asGuest = await f.caller(guest).schedule.list({ eventId });
    assert.equal(asGuest.suggestions.find((s) => s.id === suggestion.id)!.suggestedBy, null);
    assert.equal(asGuest.suggestions.find((s) => s.id === suggestion.id)!.location, "1 Main St", "coming, so places show");

    const signedOut = await f.caller(null).schedule.list({ eventId, share });
    assert.equal(signedOut.suggestions.find((s) => s.id === suggestion.id)!.location, "");
    assert.equal(signedOut.placesHidden, true);
    await f.caller(member).schedule.remove({ itemId: suggestion.id });
  });
});

describe("times stay inside the event", () => {
  const add = (title: string, date: string, start: string, end = "") => f.caller(organizer).schedule.add(item(title, date, start, end));

  it("refuses a time before the event starts or after it ends", async () => {
    assert.equal(await errorCode(() => add("Too early", D, "09:00", "09:30")), "BAD_REQUEST");
    assert.equal(await errorCode(() => add("Runs over", D2, "17:00", "19:00")), "BAD_REQUEST");
    assert.equal(await errorCode(() => add("Starts after", D2, "18:30")), "BAD_REQUEST");
  });

  it("refuses a day that isn't one of the event's", async () => {
    assert.equal(await errorCode(() => add("Wrong day", addDays(D2, 1), "12:00")), "BAD_REQUEST");
    assert.equal(await errorCode(() => f.caller(organizer).schedule.add({ eventId, title: "Wrong day", date: addDays(D, -1), allDay: true })), "BAD_REQUEST");
  });

  it("takes the first and last minutes, and an end before the start as past midnight", async () => {
    await add("Opening", D, "10:00", "10:30");
    await add("Closing", D2, "17:30", "18:00");
    const late = await add("Late show", D, "22:00", "01:00");
    const [row] = await f.db.select().from(scheduleItems).where(eq(scheduleItems.id, late.id));
    assert.equal(row!.endsAt!.getTime() - row!.startsAt!.getTime(), 3 * 3_600_000);
  });

  it("makes an all-day item midnight to midnight", async () => {
    const day = await f.caller(organizer).schedule.add({ eventId, title: "Beach day", date: D2, allDay: true });
    const list = await f.caller(organizer).schedule.list({ eventId });
    const found = list.days.find((d) => d.date === D2)!.items.find((i) => i.id === day.id)!;
    assert.equal(found.allDay, true);
    assert.equal(found.timeLabel, "All day");
  });

  it("refuses moving an item outside, and leaves it where it was", async () => {
    const it = await add("Lunch", D, "12:00", "13:00");
    const err = await errorCode(() => f.caller(organizer).schedule.update({ itemId: it.id, title: "Lunch", date: D, startTime: "08:00", endTime: "09:00" }));
    assert.equal(err, "BAD_REQUEST");
    const list = await f.caller(organizer).schedule.list({ eventId });
    assert.equal(list.days[0]!.items.find((i) => i.id === it.id)!.startTime, "12:00");
  });

  it("holds suggestions with a set time to the same window", async () => {
    assert.equal(await errorCode(() => f.caller(member).schedule.suggest(item("Too early", D, "07:00"))), "BAD_REQUEST");
    assert.equal(await errorCode(() => f.caller(member).schedule.suggest({ eventId, title: "Wrong day", date: addDays(D2, 2) })), "BAD_REQUEST");
  });
});

describe("suggestions, votes and accepting", () => {
  let suggestionId: string;

  it("lets a member suggest, and tells the organizer", async () => {
    await clearNotices(organizer);
    suggestionId = (await f.caller(member).schedule.suggest({ eventId, title: "Picnic", date: D2, durationMinutes: 60, timeOfDay: "afternoon" })).id;
    await f.caller(guest).schedule.suggest({ eventId, title: "Karaoke" });
    const [notice] = await noticesOf(organizer.id, "schedule_suggestion");
    assert.ok(notice, "the organizer heard");
    assert.equal(notice!.actorIds.length, 2, "both suggestions in one notice");
    assert.equal(await errorCode(() => f.caller(stranger).schedule.suggest({ eventId, title: "Nope" })), "NOT_FOUND");
  });

  it("counts one vote per person, and takes it back", async () => {
    const vote = (u: SessionUser, on: boolean) => f.caller(u).schedule.vote({ itemId: suggestionId, on });
    assert.equal((await vote(member, true)).voteCount, 1);
    assert.equal((await vote(member, true)).voteCount, 1, "voting twice counts once");
    assert.equal((await vote(guest, true)).voteCount, 2);
    assert.equal((await vote(bystander, true)).voteCount, 3);
    assert.equal((await vote(bystander, false)).voteCount, 2);
    assert.equal(await errorCode(() => vote(stranger, true)), "NOT_FOUND");

    const list = await f.caller(guest).schedule.list({ eventId });
    const s = list.suggestions.find((x) => x.id === suggestionId)!;
    assert.equal(s.voteCount, 2);
    assert.equal(s.voted, true);
  });

  it("lets only the organizer accept, and only inside the event", async () => {
    const accept = (u: SessionUser, start: string, end: string) =>
      f.caller(u).schedule.accept({ itemId: suggestionId, title: "Picnic", date: D2, startTime: start, endTime: end });
    assert.equal(await errorCode(() => accept(member, "13:00", "14:00")), "FORBIDDEN");
    assert.equal(await errorCode(() => accept(organizer, "18:00", "19:00")), "BAD_REQUEST");
    const [still] = await f.db.select().from(scheduleItems).where(eq(scheduleItems.id, suggestionId));
    assert.equal(still!.status, "suggested");

    await clearNotices(member, guest, bystander);
    await accept(organizer, "13:00", "14:00");
    const [row] = await f.db.select().from(scheduleItems).where(eq(scheduleItems.id, suggestionId));
    assert.equal(row!.status, "scheduled");
    assert.equal(row!.day, null);
    assert.equal(row!.voteCount, 2, "votes stay");

    assert.equal((await noticesOf(member.id, "schedule_added")).length, 1, "the suggester hears it was added");
    assert.equal((await noticesOf(member.id, "schedule_changed")).length, 0, "and doesn't hear it twice");
    assert.equal((await noticesOf(guest.id, "schedule_changed")).length, 1, "others coming hear the schedule changed");
    assert.equal((await noticesOf(bystander.id, "schedule_changed")).length, 0, "members not coming don't");

    assert.equal(await errorCode(() => accept(organizer, "13:00", "14:00")), "BAD_REQUEST", "already decided");
    assert.equal(await errorCode(() => f.caller(member).schedule.vote({ itemId: suggestionId, on: false })), "BAD_REQUEST");
  });

  it("declines and restores, for the organizer only", async () => {
    const s = await f.caller(guest).schedule.suggest({ eventId, title: "Bowling" });
    assert.equal(await errorCode(() => f.caller(member).schedule.decline({ itemId: s.id })), "FORBIDDEN");
    await f.caller(organizer).schedule.decline({ itemId: s.id });
    assert.ok((await f.caller(organizer).schedule.list({ eventId })).declined.some((d) => d.id === s.id));
    assert.deepEqual((await f.caller(member).schedule.list({ eventId })).declined, [], "only the organizer sees declined ones");
    assert.equal(await errorCode(() => f.caller(organizer).schedule.decline({ itemId: s.id })), "BAD_REQUEST");

    await f.caller(organizer).schedule.restore({ itemId: s.id });
    assert.ok((await f.caller(organizer).schedule.list({ eventId })).suggestions.some((x) => x.id === s.id));
  });

  it("lets people take back their own suggestion, not anything else", async () => {
    const s = await f.caller(bystander).schedule.suggest({ eventId, title: "Mini golf" });
    assert.equal(await errorCode(() => f.caller(member).schedule.remove({ itemId: s.id })), "FORBIDDEN");
    await f.caller(bystander).schedule.remove({ itemId: s.id });
    assert.equal(await errorCode(() => f.caller(member).schedule.remove({ itemId: suggestionId })), "FORBIDDEN", "scheduled items are the organizer's");
  });

  it("caps open suggestions per person", async () => {
    const mine = await f.db.select().from(scheduleItems).where(and(eq(scheduleItems.eventId, eventId), eq(scheduleItems.createdById, mod.id)));
    assert.equal(mine.filter((r) => r.status === "suggested").length, 0);
    for (let i = 0; i < 10; i++) await f.caller(mod).schedule.suggest({ eventId, title: `Idea ${i}` });
    assert.equal(await errorCode(() => f.caller(mod).schedule.suggest({ eventId, title: "One too many" })), "BAD_REQUEST");
  });
});

describe("setSettings", () => {
  const settings = { dayStart: 9 * 60, dayEnd: 20 * 60, buffer: 30, protectLunch: true };

  it("is for whoever manages the event", async () => {
    assert.equal(await errorCode(() => f.caller(member).schedule.setSettings({ eventId, ...settings })), "FORBIDDEN");
    assert.equal(await errorCode(() => f.caller(guest).schedule.setSettings({ eventId, ...settings })), "FORBIDDEN");
    await f.caller(organizer).schedule.setSettings({ eventId, ...settings });
    const list = await f.caller(member).schedule.list({ eventId });
    assert.deepEqual(list.settings, { dayStart: 540, dayEnd: 1200, buffer: 30, protectLunch: true });
  });

  it("refuses a day shorter than an hour, or a gap that isn't offered", async () => {
    assert.equal(await errorCode(() => f.caller(organizer).schedule.setSettings({ eventId, ...settings, dayEnd: 9 * 60 + 30 })), "BAD_REQUEST");
    assert.equal(await errorCode(() => f.caller(organizer).schedule.setSettings({ eventId, ...settings, buffer: 20 })), "BAD_REQUEST");
  });
});

describe("a cancelled event", () => {
  it("can't be edited or suggested to", async () => {
    const cancelled = await newEvent({ title: "Called off" });
    await f.caller(organizer).event.cancel({ eventId: cancelled });
    const list = await f.caller(organizer).schedule.list({ eventId: cancelled });
    assert.deepEqual({ canEdit: list.canEdit, canSuggest: list.canSuggest }, { canEdit: false, canSuggest: false });
    assert.equal(await errorCode(() => f.caller(organizer).schedule.add({ eventId: cancelled, title: "x", date: D, startTime: "11:00" })), "FORBIDDEN");
    assert.equal(await errorCode(() => f.caller(member).schedule.suggest({ eventId: cancelled, title: "x" })), "FORBIDDEN");
    assert.equal(
      await errorCode(() => f.caller(organizer).schedule.setSettings({ eventId: cancelled, dayStart: 480, dayEnd: 1320, buffer: 15, protectLunch: false })),
      "FORBIDDEN",
    );
  });
});
