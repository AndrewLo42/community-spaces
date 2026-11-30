import {
  addScheduleItemInput,
  canManageEvent,
  eventDays,
  formatDayLabel,
  formatTimeRange,
  MAX_SCHEDULE_ITEMS,
  updateScheduleItemInput,
  utcToZonedTime,
  zonedTimeToUtc,
  type ScheduleItemFields,
} from "@cs/core";
import { and, asc, count, eq, scheduleItems, type Db, type events } from "@cs/db";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { isComing, loadEventAccess } from "../lib/event-access";
import { protectedProcedure, publicProcedure, router } from "../trpc";

type EventRow = typeof events.$inferSelect;

/** The form's day and wall-clock times as instants in the event's zone. An end before the start runs past midnight. */
function itemTimes(event: EventRow, fields: ScheduleItemFields) {
  const days = eventDays(event);
  if (!days.includes(fields.date)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Pick one of the event's days" });
  }
  const startsAt = zonedTimeToUtc(fields.date, fields.startTime, event.timeZone);
  if (!startsAt) throw new TRPCError({ code: "BAD_REQUEST", message: "Pick a time" });
  let endsAt = fields.endTime ? zonedTimeToUtc(fields.date, fields.endTime, event.timeZone) : null;
  if (endsAt && endsAt <= startsAt) endsAt = new Date(endsAt.getTime() + 24 * 3_600_000);
  return { startsAt, endsAt };
}

/** Whoever manages the event edits its schedule, while it's still on. */
async function loadForEditing(db: Db, eventId: string, userId: string) {
  const access = await loadEventAccess(db, eventId, userId);
  if (access.guest || access.event.cancelledAt || !canManageEvent(access.permissionContext, access.event)) {
    throw new TRPCError({ code: "FORBIDDEN" });
  }
  return access.event;
}

async function loadItem(db: Db, itemId: string) {
  const [item] = await db.select().from(scheduleItems).where(eq(scheduleItems.id, itemId));
  if (!item) throw new TRPCError({ code: "NOT_FOUND" });
  return item;
}

export const scheduleRouter = router({
  /**
   * An event's schedule by day. Anyone who can see the event sees it; guests
   * whose shared page hides the address don't get the places either, until
   * they RSVP.
   */
  list: publicProcedure.input(z.object({ eventId: z.string(), share: z.string().max(64).optional() })).query(async ({ ctx, input }) => {
    const userId = ctx.user?.id ?? null;
    const { event, guest, permissionContext } = await loadEventAccess(ctx.db, input.eventId, userId, input.share);
    const hidePlaces = guest && !event.shareLocation && !(userId && (await isComing(ctx.db, event.id, userId)));
    const rows = await ctx.db
      .select()
      .from(scheduleItems)
      .where(eq(scheduleItems.eventId, event.id))
      .orderBy(asc(scheduleItems.startsAt), asc(scheduleItems.createdAt));

    const items = rows.map((r) => {
      const start = utcToZonedTime(r.startsAt, event.timeZone);
      return {
        id: r.id,
        title: r.title,
        startsAt: r.startsAt,
        endsAt: r.endsAt,
        date: start.date,
        startTime: start.time,
        endTime: r.endsAt ? utcToZonedTime(r.endsAt, event.timeZone).time : "",
        timeLabel: formatTimeRange(r.startsAt, r.endsAt, event.timeZone),
        location: hidePlaces ? "" : r.location,
        link: hidePlaces ? "" : r.link,
        notes: r.notes,
      };
    });
    const days = eventDays(event);
    return {
      days: days.map((date) => ({ date, label: formatDayLabel(date), items: items.filter((i) => i.date === date) })),
      /** Items left outside after the event's dates moved, so they can be fixed or removed. */
      outside: items.filter((i) => !days.includes(i.date)),
      canEdit: !guest && !event.cancelledAt && canManageEvent(permissionContext, event),
      placesHidden: hidePlaces && rows.some((r) => r.location || r.link),
    };
  }),

  add: protectedProcedure.input(addScheduleItemInput).mutation(async ({ ctx, input }) => {
    const { eventId, ...fields } = input;
    const event = await loadForEditing(ctx.db, eventId, ctx.user.id);
    const [{ n }] = (await ctx.db.select({ n: count() }).from(scheduleItems).where(eq(scheduleItems.eventId, eventId))) as [{ n: number }];
    if (n >= MAX_SCHEDULE_ITEMS) {
      throw new TRPCError({ code: "BAD_REQUEST", message: `A schedule can have up to ${MAX_SCHEDULE_ITEMS} items` });
    }
    const [item] = await ctx.db
      .insert(scheduleItems)
      .values({
        eventId,
        title: fields.title,
        location: fields.location,
        link: fields.link,
        notes: fields.notes,
        ...itemTimes(event, fields),
        createdById: ctx.user.id,
      })
      .returning({ id: scheduleItems.id });
    return item!;
  }),

  update: protectedProcedure.input(updateScheduleItemInput).mutation(async ({ ctx, input }) => {
    const { itemId, ...fields } = input;
    const item = await loadItem(ctx.db, itemId);
    const event = await loadForEditing(ctx.db, item.eventId, ctx.user.id);
    await ctx.db
      .update(scheduleItems)
      .set({ title: fields.title, location: fields.location, link: fields.link, notes: fields.notes, ...itemTimes(event, fields) })
      .where(eq(scheduleItems.id, itemId));
    return { id: itemId };
  }),

  remove: protectedProcedure.input(z.object({ itemId: z.string() })).mutation(async ({ ctx, input }) => {
    const item = await loadItem(ctx.db, input.itemId);
    await loadForEditing(ctx.db, item.eventId, ctx.user.id);
    await ctx.db.delete(scheduleItems).where(and(eq(scheduleItems.id, item.id), eq(scheduleItems.eventId, item.eventId)));
    return { id: item.id };
  }),
});
