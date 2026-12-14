import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq, memberships, notifications } from "@cs/db";
import type { SessionUser } from "../trpc";
import { errorCode, eventForm, Fixture, type Role } from "./harness";

const f = new Fixture("group");
type Person = Role | "pending" | "banned" | "outsider";
const people = {} as Record<Person, SessionUser>;
let groupId: string;

before(async () => {
  await f.checkLocal();
  for (const key of ["owner", "admin", "moderator", "member", "pending", "banned", "outsider"] as const) {
    people[key] = await f.user(key);
  }
  groupId = (await f.group(people.owner, { visibility: "private", joinPolicy: "request", eventPolicy: "admins" })).id;
  await f.addMember(groupId, people.admin, "admin");
  await f.addMember(groupId, people.moderator, "moderator");
  await f.addMember(groupId, people.member);
  await f.addMember(groupId, people.pending, "member", "pending");
  await f.addMember(groupId, people.banned, "member", "banned");
});
after(() => f.cleanup());

/** Who gets past requireGroupAction for this call, in rank order. */
async function allowed(call: (u: SessionUser) => Promise<unknown>) {
  const ok: string[] = [];
  for (const [name, user] of Object.entries(people)) {
    const result = await call(user).then(
      () => "ok",
      (e: { code?: string }) => e.code,
    );
    if (result === "ok") ok.push(name);
    else assert.ok(result === "FORBIDDEN" || result === "NOT_FOUND", `${name}: unexpected ${result}`);
  }
  return ok;
}

describe("requireGroupAction", () => {
  it("opens the manage page (group:manage) to moderators and up", async () => {
    assert.deepEqual(await allowed((u) => f.caller(u).manage.overview({ groupId })), ["owner", "admin", "moderator"]);
  });

  it("lets moderators and up review join requests (member:review)", async () => {
    assert.deepEqual(await allowed((u) => f.caller(u).manage.requests({ groupId })), ["owner", "admin", "moderator"]);
  });

  it("keeps group settings (group:editSettings) for admins and the owner", async () => {
    const settings = { groupId, name: "Renamed group", visibility: "private" as const, joinPolicy: "request" as const, eventPolicy: "admins" as const };
    assert.deepEqual(await allowed((u) => f.caller(u).manage.updateSettings(settings)), ["owner", "admin"]);
  });

  it("follows the group's event policy (event:create)", async () => {
    const create = (u: SessionUser) => f.caller(u).event.create({ groupId, ...eventForm(10) });
    assert.deepEqual(await allowed(create), ["owner", "admin"]);

    await f.caller(people.owner).manage.updateSettings({ groupId, name: "Test group", visibility: "private", joinPolicy: "request", eventPolicy: "members" });
    assert.deepEqual(await allowed(create), ["owner", "admin", "moderator", "member"]);
  });

  it("follows the group's invite policy (invite:create)", async () => {
    assert.deepEqual(await allowed((u) => f.caller(u).invite.mine({ groupId })), ["owner", "admin"]);
    await f.caller(people.owner).manage.updateSettings({ groupId, name: "Test group", visibility: "private", joinPolicy: "request", invitePolicy: "members" });
    assert.deepEqual(await allowed((u) => f.caller(u).invite.mine({ groupId })), ["owner", "admin", "moderator", "member"]);
  });

  it("hands the group over (group:delete) only from the owner", async () => {
    const transfer = (u: SessionUser) => f.caller(u).manage.transferOwnership({ groupId, userId: people.member.id });
    for (const u of [people.admin, people.moderator, people.member]) assert.equal(await errorCode(() => transfer(u)), "FORBIDDEN");
  });

  it("needs a signed-in user", async () => {
    assert.equal(await errorCode(() => f.caller(null).manage.overview({ groupId })), "UNAUTHORIZED");
  });
});

describe("joining", () => {
  it("files a request in a request-to-join group and tells the moderators", async () => {
    const result = await f.caller(people.outsider).group.join({ groupId, message: "Hi!" });
    assert.equal(result.status, "pending");
    const [m] = await f.db
      .select()
      .from(memberships)
      .where(and(eq(memberships.groupId, groupId), eq(memberships.userId, people.outsider.id)));
    assert.equal(m!.status, "pending");

    const notified = await f.db
      .select({ userId: notifications.userId })
      .from(notifications)
      .where(eq(notifications.groupKey, `modqueue:${groupId}`));
    assert.deepEqual(notified.map((n) => n.userId).sort(), [people.owner.id, people.admin.id, people.moderator.id].sort());

    // Approval makes them a member who can then read the group.
    await f.caller(people.moderator).manage.reviewRequest({ groupId, userId: people.outsider.id, approve: true });
    const { membership } = await f.caller(people.outsider).group.bySlug({
      slug: (await f.caller(people.owner).manage.overview({ groupId })).group.slug,
    });
    assert.equal(membership?.status, "active");
  });
});
