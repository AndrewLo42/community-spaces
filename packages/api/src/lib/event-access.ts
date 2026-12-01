import { can } from "@cs/core";
import { and, eq, eventRsvps, events, inArray, type Db } from "@cs/db";
import { TRPCError } from "@trpc/server";
import { loadGroupAccess } from "./access";

/**
 * Loads an event with its group's access context, or throws NOT_FOUND.
 *
 * Members (and anyone, for public groups) read it as usual. Someone outside a
 * private or secret group sees it as a guest if they hold the event's share
 * code or already said they're going or maybe. Banned members never do.
 * `canGuestRsvp` is whether someone who isn't a member may RSVP: guests, and
 * anyone at a public group's event.
 */
export async function loadEventAccess(db: Db, eventId: string, userId: string | null, shareCode?: string) {
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  const access = event ? await loadGroupAccess(db, { id: event.groupId }, userId) : null;
  if (!event || !access) throw new TRPCError({ code: "NOT_FOUND" });
  const status = access.membership?.status;
  const outsider = status !== "active" && status !== "banned";
  if (can(access.permissionContext, "group:read")) {
    return { event, ...access, guest: false, canGuestRsvp: outsider && access.group.visibility === "public" };
  }
  if (status === "banned") throw new TRPCError({ code: "NOT_FOUND" });
  const shared = shareCode !== undefined && event.shareCode !== null && shareCode === event.shareCode;
  if (!shared && !(userId && (await isComing(db, event.id, userId)))) throw new TRPCError({ code: "NOT_FOUND" });
  return { event, ...access, guest: true, canGuestRsvp: true };
}

export async function isComing(db: Db, eventId: string, userId: string) {
  const [row] = await db
    .select({ status: eventRsvps.status })
    .from(eventRsvps)
    .where(and(eq(eventRsvps.eventId, eventId), eq(eventRsvps.userId, userId), inArray(eventRsvps.status, ["going", "maybe"])));
  return row !== undefined;
}

