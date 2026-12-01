import {
  acceptProposalsInput,
  addScheduleItemInput,
  canManageEvent,
  costSummary,
  formatDuration,
  formatMoney,
  formatWeeklyHours,
  hoursWarning,
  lunchSlots,
  planningDays,
  proposeTimes,
  scheduleSettingsInput,
  type PlanSettings,
  TIME_OF_DAY_LABELS,
  type BusySlot,
  type Candidate,
  eventDays,
  eventEnd,
  addDays,
  formatEventWhen,
  scheduleWindow,
  withinScheduleWindow,
  formatDayLabel,
  formatTimeRange,
  MAX_OPEN_SUGGESTIONS,
  DEFAULT_DURATION,
  MAX_SCHEDULE_ITEMS,
  suggestScheduleItemInput,
  editSuggestionInput,
  updateScheduleItemInput,
  utcToZonedTime,
  zonedTimeToUtc,
  type ScheduleItemFields,
} from "@cs/core";
import { and, asc, count, desc, eq, inArray, ne, scheduleItems, scheduleVotes, sql, users, type Db, events } from "@cs/db";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { audienceIds } from "../lib/announcements";
import { isComing, loadEventAccess } from "../lib/event-access";
import { notify } from "../lib/notify";
import { protectedProcedure, publicProcedure, router } from "../trpc";

type EventRow = typeof events.$inferSelect;
type ItemRow = typeof scheduleItems.$inferSelect;

/** A day and wall-clock times as instants in the event's zone. An end before the start runs past midnight. */
function toInstants(event: EventRow, date: string, startTime: string, endTime: string) {
  if (!eventDays(event).includes(date)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Pick one of the event's days" });
  }
  const startsAt = zonedTimeToUtc(date, startTime, event.timeZone);
  if (!startsAt) throw new TRPCError({ code: "BAD_REQUEST", message: "Pick a time" });
  let endsAt = endTime ? zonedTimeToUtc(date, endTime, event.timeZone) : null;
  if (endsAt && endsAt <= startsAt) endsAt = new Date(endsAt.getTime() + 24 * 3_600_000);
  if (!withinScheduleWindow(event, startsAt, endsAt)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `Pick a time while the event is on: ${windowLabel(event)}` });
  }
  return { startsAt, endsAt };
}

/** "Fri, Dec 11, 4:00 PM – Sun, Dec 13, 2:00 PM PST": when schedule times can be, midnight standing in for a missing end. */
function windowLabel(event: EventRow) {
  const { start, end } = scheduleWindow(event);
  const startDay = utcToZonedTime(start, event.timeZone).date;
  const endAt = utcToZonedTime(end, event.timeZone);
  // Running to midnight reads better as "7:00 PM – midnight" than as 12:00 AM the next day.
  if (endAt.time === "00:00" && endAt.date === addDays(startDay, 1)) {
    return formatEventWhen({ startsAt: start, endsAt: null, timeZone: event.timeZone }).replace(/ (\S+)$/, " – midnight $1");
  }
  return formatEventWhen({ startsAt: start, endsAt: end, timeZone: event.timeZone });
}
/** An item's times from the form: midnight to midnight for an all-day one, otherwise inside the event's window. */
function itemTimes(event: EventRow, f: ScheduleItemFields) {
  if (!f.allDay) return { ...toInstants(event, f.date, f.startTime, f.endTime), allDay: false };
  if (!eventDays(event).includes(f.date)) throw new TRPCError({ code: "BAD_REQUEST", message: "Pick one of the event's days" });
  return {
    startsAt: zonedTimeToUtc(f.date, "00:00", event.timeZone)!,
    endsAt: zonedTimeToUtc(addDays(f.date, 1), "00:00", event.timeZone)!,
    allDay: true,
  };
}

/** A set time as wall-clock minutes on its day, in the event's zone; an end past midnight stops at midnight. */
function wallMinutes(event: EventRow, startsAt: Date, endsAt: Date | null) {
  const start = utcToZonedTime(startsAt, event.timeZone);
  const startMin = toMinutes(start.time);
  if (!endsAt) return { date: start.date, start: startMin, end: Math.min(startMin + DEFAULT_DURATION, 1440) };
  const end = utcToZonedTime(endsAt, event.timeZone);
  return { date: start.date, start: startMin, end: end.date === start.date ? toMinutes(end.time) : 1440 };
}
const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const toTime = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** "Sat, Dec 12 – Sun, Dec 13 · about 1h 30m · Afternoon", for a suggestion without a set time. */
function flexibleLabel(r: ItemRow) {
  const days = r.day ? (r.untilDay && r.untilDay !== r.day ? `${formatDayLabel(r.day)} – ${formatDayLabel(r.untilDay)}` : formatDayLabel(r.day)) : "Any day";
  return [days, r.durationMinutes ? `about ${formatDuration(r.durationMinutes)}` : null, r.timeOfDay !== "any" ? TIME_OF_DAY_LABELS[r.timeOfDay] : null]
    .filter(Boolean)
    .join(" · ");
}

/** An event's planning settings. */
function planSettings(event: EventRow): PlanSettings {
  return { dayStart: event.planDayStart, dayEnd: event.planDayEnd, buffer: event.planBuffer, protectLunch: event.planProtectLunch };
}

/** Each day's planning window, in minutes: the event's start and end on its first and last days, the settings' hours between. */
function eventPlanningDays(event: EventRow) {
  const dates = eventDays(event);
  const first = utcToZonedTime(event.startsAt, event.timeZone);
  const last = utcToZonedTime(scheduleWindow(event).end, event.timeZone);
  const lastEnd = last.date === dates[dates.length - 1] ? toMinutes(last.time) : 1440;
  return planningDays(dates, toMinutes(first.time), lastEnd, planSettings(event));
}

/** Timed scheduled items as busy slots for the scheduler; all-day ones are background. */
function busySlots(event: EventRow, rows: ItemRow[]): BusySlot[] {
  return rows
    .filter((r) => r.status === "scheduled" && r.startsAt && !r.allDay)
    .map((r) => ({ ...wallMinutes(event, r.startsAt!, r.endsAt), title: r.title }));
}

/** The scheduler's proposals for the open suggestions, with the event's own settings. */
function planProposals(event: EventRow, rows: ItemRow[]) {
  const settings = planSettings(event);
  const suggestions = rows.filter((r) => r.status === "suggested");
  const candidates: Candidate[] = suggestions.map((r) => ({
    id: r.id,
    title: r.title,
    votes: r.voteCount,
    fixed: r.startsAt ? wallMinutes(event, r.startsAt, r.endsAt) : null,
    from: r.day,
    until: r.untilDay,
    durationMinutes: r.durationMinutes,
    timeOfDay: r.timeOfDay,
    hours: r.hours,
  }));
  const result = proposeTimes({
    days: eventPlanningDays(event),
    busy: busySlots(event, rows),
    candidates,
    buffer: settings.buffer,
    protectLunch: settings.protectLunch,
  });
  return { ...result, suggestions };
}

/**
 * Who can do what with an event's schedule. Whoever manages the event edits
 * it and decides on suggestions; members and anyone coming (guests included)
 * suggest and vote, until it's over or called off.
 */
async function scheduleAccess(db: Db, eventId: string, userId: string | null, share?: string) {
  const access = await loadEventAccess(db, eventId, userId, share);
  const { event, guest, permissionContext } = access;
  const open = !event.cancelledAt && eventEnd(event) > new Date();
  const coming = userId ? await isComing(db, event.id, userId) : false;
  const member = permissionContext.membership?.status === "active";
  return {
    ...access,
    coming,
    canEdit: !guest && !event.cancelledAt && canManageEvent(permissionContext, event),
    canSuggest: open && userId !== null && (member || coming),
  };
}

async function loadForEditing(db: Db, eventId: string, userId: string) {
  const access = await scheduleAccess(db, eventId, userId);
  if (!access.canEdit) throw new TRPCError({ code: "FORBIDDEN" });
  return access.event;
}

async function loadItem(db: Db, itemId: string) {
  const [item] = await db.select().from(scheduleItems).where(eq(scheduleItems.id, itemId));
  if (!item) throw new TRPCError({ code: "NOT_FOUND" });
  return item;
}

/** Loads a suggestion for the organizer to decide on. */
async function loadSuggestionForDeciding(db: Db, itemId: string, userId: string, statuses: ItemRow["status"][]) {
  const item = await loadItem(db, itemId);
  const event = await loadForEditing(db, item.eventId, userId);
  if (!statuses.includes(item.status)) throw new TRPCError({ code: "BAD_REQUEST", message: "That was already decided" });
  return { item, event };
}

async function countItems(db: Db, eventId: string) {
  const [row] = await db
    .select({ n: count() })
    .from(scheduleItems)
    .where(and(eq(scheduleItems.eventId, eventId), ne(scheduleItems.status, "declined")));
  if ((row?.n ?? 0) >= MAX_SCHEDULE_ITEMS) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `A schedule can have up to ${MAX_SCHEDULE_ITEMS} items, suggestions included` });
  }
}

/**
 * Tells everyone coming that the schedule changed: one unread notice per
 * event, however many edits. People who just heard their own suggestion was
 * added (`alreadyTold`) don't get a second notice for it. In the app only; reminders and the event page
 * carry the details. Nothing once the event is over or called off.
 */
async function tellScheduleChanged(db: Db, event: EventRow, actorId: string, alreadyTold: (string | null)[] = []) {
  if (event.cancelledAt || eventEnd(event) <= new Date()) return;
  const attendees = (await audienceIds(db, { eventId: event.id }, actorId)).filter((id) => !alreadyTold.includes(id));
  await notify(db, attendees, {
    type: "schedule_changed",
    groupKey: `schedule_changed:${event.id}`,
    groupId: event.groupId,
    eventId: event.id,
    actorId,
    data: { title: event.title },
  });
}

export const scheduleRouter = router({
  /**
   * An event's schedule by day, plus open suggestions, most backed first.
   * Guests whose shared page hides the address don't get places until they
   * RSVP, and never see who suggested what (they don't see who's coming either).
   */
  list: publicProcedure.input(z.object({ eventId: z.string(), share: z.string().max(64).optional() })).query(async ({ ctx, input }) => {
    const userId = ctx.user?.id ?? null;
    const { event, guest, coming, canEdit, canSuggest } = await scheduleAccess(ctx.db, input.eventId, userId, input.share);
    const hidePlaces = guest && !event.shareLocation && !coming;
    const rows = await ctx.db
      .select({ item: scheduleItems, by: { id: users.id, name: users.name } })
      .from(scheduleItems)
      .leftJoin(users, eq(users.id, scheduleItems.createdById))
      .where(eq(scheduleItems.eventId, event.id))
      .orderBy(asc(scheduleItems.startsAt), desc(scheduleItems.voteCount), asc(scheduleItems.createdAt));
    const voted = new Set(
      userId && rows.some((r) => r.item.status === "suggested")
        ? (
            await ctx.db
              .select({ itemId: scheduleVotes.itemId })
              .from(scheduleVotes)
              .innerJoin(scheduleItems, eq(scheduleItems.id, scheduleVotes.itemId))
              .where(and(eq(scheduleItems.eventId, event.id), eq(scheduleVotes.userId, userId)))
          ).map((v) => v.itemId)
        : [],
    );

    const view = ({ item: r, by }: (typeof rows)[number]) => {
      const start = r.startsAt ? utcToZonedTime(r.startsAt, event.timeZone) : null;
      const date = start?.date ?? r.day ?? "";
      const wall = r.startsAt && !r.allDay ? wallMinutes(event, r.startsAt, r.endsAt) : null;
      return {
        id: r.id,
        status: r.status,
        kind: r.kind,
        title: r.title,
        startsAt: r.startsAt,
        endsAt: r.endsAt,
        date,
        allDay: r.allDay,
        startTime: r.allDay ? "" : (start?.time ?? ""),
        endTime: r.endsAt && !r.allDay ? utcToZonedTime(r.endsAt, event.timeZone).time : "",
        /** "9:30 – 11:00 AM", "Sat, Dec 12, 10:00 AM" for a suggestion, or "Any time". */
        timeLabel: r.allDay
          ? r.status === "scheduled"
            ? "All day"
            : `${formatDayLabel(date)}, all day`
          : r.startsAt
          ? r.status === "scheduled"
            ? formatTimeRange(r.startsAt, r.endsAt, event.timeZone)
            : `${formatDayLabel(date)}, ${formatTimeRange(r.startsAt, r.endsAt, event.timeZone)}`
          : flexibleLabel(r),
        untilDate: r.untilDay ?? "",
        durationMinutes: r.durationMinutes,
        timeOfDay: r.timeOfDay,
        hours: r.hours,
        /** "Mon closed · Tue–Sun 10 AM–6 PM", when the place's hours are known. */
        hoursLabel: r.hours ? formatWeeklyHours(r.hours) : null,
        /** When a set time falls outside the place's hours. */
        hoursWarning: r.hours && wall ? hoursWarning(r.hours, wall.date, wall.start, wall.end) : null,
        costCents: r.costCents,
        currency: r.currency,
        /** "$40 per person", or "Free". */
        costLabel: r.costCents === null ? null : r.costCents === 0 ? "Free" : `${formatMoney(r.costCents, r.currency)} per person`,
        location: hidePlaces ? "" : r.location,
        link: hidePlaces ? "" : r.link,
        notes: r.notes,
        suggestedBy: guest || !by ? null : by,
        voteCount: r.voteCount,
        voted: voted.has(r.id),
        /** Whoever suggested it can take it back while it's open. */
        canWithdraw: r.status === "suggested" && userId !== null && r.createdById === userId,
        /** Other scheduled items this one overlaps, filled in below. */
        overlaps: [] as string[],
      };
    };

    const scheduled = rows.filter((r) => r.item.status === "scheduled").map(view);
    const days = eventDays(event);
    const inside = scheduled.filter((i) =>
      i.allDay ? days.includes(i.date) : i.startsAt !== null && withinScheduleWindow(event, i.startsAt, i.endsAt),
    );
    // Timed items that clash with each other; all-day ones are background and don't count.
    const timed = inside.filter((i) => !i.allDay && i.startsAt);
    for (const a of timed) {
      const aEnd = a.endsAt ?? new Date(a.startsAt!.getTime() + DEFAULT_DURATION * 60_000);
      a.overlaps = timed
        .filter((b) => b !== a && b.startsAt! < aEnd && (b.endsAt ?? new Date(b.startsAt!.getTime() + DEFAULT_DURATION * 60_000)) > a.startsAt!)
        .map((b) => b.title);
    }
    const planning = eventPlanningDays(event);
    const settings = planSettings(event);
    const lunchDays = new Set(
      settings.protectLunch ? lunchSlots(planning, busySlots(event, rows.map((r) => r.item))).map((l) => l.date) : [],
    );
    // For the organizer's summary: how many open suggestions the scheduler could fit right now.
    const fit = canEdit && rows.some((r) => r.item.status === "suggested") ? planProposals(event, rows.map((r) => r.item)) : null;
    const window = scheduleWindow(event);
    const windowStart = utcToZonedTime(window.start, event.timeZone);
    const windowEnd = utcToZonedTime(window.end, event.timeZone);
    return {
      days: days.map((date, i) => ({
        date,
        label: formatDayLabel(date),
        /** The planning window for free time and the calendar: the settings' hours, the event's own ends. */
        planStart: planning[i]!.start,
        planEnd: planning[i]!.end,
        /** Whether 12:30–1:30 is being kept free that day. */
        lunch: lunchDays.has(date),
        /** When the event is on that day, in minutes: its start on the first day, its end on the last. */
        start: i === 0 ? toMinutes(windowStart.time) : 0,
        end: i === days.length - 1 && windowEnd.date === date ? toMinutes(windowEnd.time) : 1440,
        items: inside.filter((it) => it.date === date),
      })),
      /** Items left outside after the event's times moved, so they can be fixed or removed. */
      outside: scheduled.filter((i) => !inside.includes(i)),
      /** When schedule times can be, for the forms. */
      windowLabel: windowLabel(event),
      suggestions: rows
        .filter((r) => r.item.status === "suggested")
        .map(view)
        .sort((a, b) => b.voteCount - a.voteCount),
      /** Declined suggestions, for the organizer to bring back if they change their mind. */
      declined: canEdit ? rows.filter((r) => r.item.status === "declined").map(view) : [],
      settings,
      /** Open suggestions the scheduler could place, out of all of them (organizer only). */
      fits: fit ? { placed: fit.proposals.length, total: fit.suggestions.length } : null,
      /** How many scheduled items clash with another. */
      overlapCount: timed.filter((i) => i.overlaps.length > 0).length,
      canEdit,
      canSuggest,
      placesHidden: hidePlaces && rows.some((r) => r.item.location || r.item.link),
      /** What the scheduled items with a cost add up to, per person. */
      cost: costSummary(rows.filter((r) => r.item.status === "scheduled").map((r) => r.item)),
    };
  }),

  /** The organizer puts something straight on the schedule. */
  add: protectedProcedure.input(addScheduleItemInput).mutation(async ({ ctx, input }) => {
    const { eventId, ...fields } = input;
    const event = await loadForEditing(ctx.db, eventId, ctx.user.id);
    await countItems(ctx.db, eventId);
    const [item] = await ctx.db
      .insert(scheduleItems)
      .values({
        eventId,
        title: fields.title,
        kind: fields.kind,
        hours: fields.hours,
        costCents: fields.costCents,
        currency: fields.currency,
        location: fields.location,
        link: fields.link,
        notes: fields.notes,
        ...itemTimes(event, fields),
        createdById: ctx.user.id,
      })
      .returning({ id: scheduleItems.id });
    await tellScheduleChanged(ctx.db, event, ctx.user.id);
    return item!;
  }),

  /** Changes something on the schedule. */
  update: protectedProcedure.input(updateScheduleItemInput).mutation(async ({ ctx, input }) => {
    const { itemId, ...fields } = input;
    const item = await loadItem(ctx.db, itemId);
    const event = await loadForEditing(ctx.db, item.eventId, ctx.user.id);
    if (item.status !== "scheduled") throw new TRPCError({ code: "BAD_REQUEST", message: "Add it to the schedule first" });
    await ctx.db
      .update(scheduleItems)
      .set({
        title: fields.title,
        kind: fields.kind,
        hours: fields.hours,
        costCents: fields.costCents,
        currency: fields.currency,
        location: fields.location,
        link: fields.link,
        notes: fields.notes,
        ...itemTimes(event, fields),
      })
      .where(eq(scheduleItems.id, itemId));
    await tellScheduleChanged(ctx.db, event, ctx.user.id);
    return { id: itemId };
  }),

  /** Takes something off: the organizer, anything; whoever suggested something, their open suggestion. */
  remove: protectedProcedure.input(z.object({ itemId: z.string() })).mutation(async ({ ctx, input }) => {
    const item = await loadItem(ctx.db, input.itemId);
    const ownSuggestion = item.status === "suggested" && item.createdById === ctx.user.id;
    if (ownSuggestion) {
      await scheduleAccess(ctx.db, item.eventId, ctx.user.id);
      await ctx.db.delete(scheduleItems).where(eq(scheduleItems.id, item.id));
    } else {
      const event = await loadForEditing(ctx.db, item.eventId, ctx.user.id);
      await ctx.db.delete(scheduleItems).where(eq(scheduleItems.id, item.id));
      if (item.status === "scheduled") await tellScheduleChanged(ctx.db, event, ctx.user.id);
    }
    return { id: item.id };
  }),

  /** Someone suggests something for the schedule; the organizer hears about it. */
  suggest: protectedProcedure.input(suggestScheduleItemInput).mutation(async ({ ctx, input }) => {
    const { event, canSuggest } = await scheduleAccess(ctx.db, input.eventId, ctx.user.id);
    if (!canSuggest) throw new TRPCError({ code: "FORBIDDEN" });
    for (const day of [input.date, input.untilDate]) {
      if (day && !eventDays(event).includes(day)) throw new TRPCError({ code: "BAD_REQUEST", message: "Pick one of the event's days" });
    }
    const [mine] = await ctx.db
      .select({ n: count() })
      .from(scheduleItems)
      .where(and(eq(scheduleItems.eventId, event.id), eq(scheduleItems.createdById, ctx.user.id), eq(scheduleItems.status, "suggested")));
    if ((mine?.n ?? 0) >= MAX_OPEN_SUGGESTIONS) {
      throw new TRPCError({ code: "BAD_REQUEST", message: `You can have ${MAX_OPEN_SUGGESTIONS} open suggestions at a time` });
    }
    await countItems(ctx.db, event.id);
    const times = input.date && input.startTime ? toInstants(event, input.date, input.startTime, input.endTime) : { startsAt: null, endsAt: null };
    const [item] = await ctx.db
      .insert(scheduleItems)
      .values({
        eventId: event.id,
        status: "suggested",
        title: input.title,
        day: input.date || null,
        // A set time pins it; otherwise it's flexible across its days.
        untilDay: times.startsAt ? null : input.untilDate || null,
        durationMinutes: times.startsAt ? null : input.durationMinutes,
        timeOfDay: times.startsAt ? "any" : input.timeOfDay,
        kind: input.kind,
        hours: input.hours,
        costCents: input.costCents,
        currency: input.currency,
        ...times,
        location: input.location,
        link: input.link,
        notes: input.notes,
        createdById: ctx.user.id,
      })
      .returning({ id: scheduleItems.id });
    if (event.createdById) {
      await notify(ctx.db, [event.createdById], {
        type: "schedule_suggestion",
        groupKey: `schedule_suggestion:${event.id}`,
        groupId: event.groupId,
        eventId: event.id,
        actorId: ctx.user.id,
        data: { title: event.title, item: input.title },
      });
    }
    return item!;
  }),

  /** Backs a suggestion, or takes the vote back. One each. */
  vote: protectedProcedure.input(z.object({ itemId: z.string(), on: z.boolean() })).mutation(async ({ ctx, input }) => {
    const item = await loadItem(ctx.db, input.itemId);
    const { canSuggest } = await scheduleAccess(ctx.db, item.eventId, ctx.user.id);
    if (!canSuggest) throw new TRPCError({ code: "FORBIDDEN" });
    if (item.status !== "suggested") throw new TRPCError({ code: "BAD_REQUEST", message: "Voting on this is over" });
    await ctx.db.transaction(async (tx) => {
      if (input.on) await tx.insert(scheduleVotes).values({ itemId: item.id, userId: ctx.user.id }).onConflictDoNothing();
      else await tx.delete(scheduleVotes).where(and(eq(scheduleVotes.itemId, item.id), eq(scheduleVotes.userId, ctx.user.id)));
      await tx
        .update(scheduleItems)
        .set({ voteCount: sql`(select count(*) from ${scheduleVotes} where ${scheduleVotes.itemId} = ${item.id})` })
        .where(eq(scheduleItems.id, item.id));
    });
    const [after] = await ctx.db.select({ voteCount: scheduleItems.voteCount }).from(scheduleItems).where(eq(scheduleItems.id, item.id));
    return { voteCount: after?.voteCount ?? 0 };
  }),

  /** The organizer puts a suggestion on the schedule, settling its time (and tidying it up if needed). */
  accept: protectedProcedure.input(updateScheduleItemInput).mutation(async ({ ctx, input }) => {
    const { itemId, ...fields } = input;
    const { item, event } = await loadSuggestionForDeciding(ctx.db, itemId, ctx.user.id, ["suggested"]);
    await ctx.db
      .update(scheduleItems)
      .set({
        status: "scheduled",
        title: fields.title,
        kind: fields.kind,
        hours: fields.hours,
        costCents: fields.costCents,
        currency: fields.currency,
        untilDay: null,
        location: fields.location,
        link: fields.link,
        notes: fields.notes,
        day: null,
        ...itemTimes(event, fields),
      })
      .where(eq(scheduleItems.id, itemId));
    if (item.createdById) {
      await notify(ctx.db, [item.createdById], {
        type: "schedule_added",
        groupKey: `schedule_added:${item.id}`,
        groupId: event.groupId,
        eventId: event.id,
        actorId: ctx.user.id,
        data: { title: event.title, item: fields.title },
      });
    }
    await tellScheduleChanged(ctx.db, event, ctx.user.id, [item.createdById]);
    return { id: itemId };
  }),

  /** Whoever suggested something changes it, while it's still a suggestion. Votes stay. */
  editSuggestion: protectedProcedure.input(editSuggestionInput).mutation(async ({ ctx, input }) => {
    const item = await loadItem(ctx.db, input.itemId);
    if (item.status !== "suggested" || item.createdById !== ctx.user.id) throw new TRPCError({ code: "FORBIDDEN" });
    const { event, canSuggest } = await scheduleAccess(ctx.db, item.eventId, ctx.user.id);
    if (!canSuggest) throw new TRPCError({ code: "FORBIDDEN" });
    for (const day of [input.date, input.untilDate]) {
      if (day && !eventDays(event).includes(day)) throw new TRPCError({ code: "BAD_REQUEST", message: "Pick one of the event's days" });
    }
    const times = input.date && input.startTime ? toInstants(event, input.date, input.startTime, input.endTime) : { startsAt: null, endsAt: null };
    await ctx.db
      .update(scheduleItems)
      .set({
        title: input.title,
        day: input.date || null,
        untilDay: times.startsAt ? null : input.untilDate || null,
        durationMinutes: times.startsAt ? null : input.durationMinutes,
        timeOfDay: times.startsAt ? "any" : input.timeOfDay,
        kind: input.kind,
        hours: input.hours,
        costCents: input.costCents,
        currency: input.currency,
        location: input.location,
        link: input.link,
        notes: input.notes,
        ...times,
      })
      .where(and(eq(scheduleItems.id, item.id), eq(scheduleItems.status, "suggested")));
    return { id: item.id };
  }),

  /**
   * Takes something off the schedule and back into the suggestions, keeping
   * its day and time as what it asks for, so it can be voted on or moved.
   */
  unschedule: protectedProcedure.input(z.object({ itemId: z.string() })).mutation(async ({ ctx, input }) => {
    const item = await loadItem(ctx.db, input.itemId);
    const event = await loadForEditing(ctx.db, item.eventId, ctx.user.id);
    if (item.status !== "scheduled") throw new TRPCError({ code: "BAD_REQUEST", message: "It isn't on the schedule" });
    const day = item.startsAt ? utcToZonedTime(item.startsAt, event.timeZone).date : null;
    await ctx.db
      .update(scheduleItems)
      .set(
        item.allDay
          ? { status: "suggested", day, startsAt: null, endsAt: null, allDay: false }
          : { status: "suggested", day },
      )
      .where(eq(scheduleItems.id, item.id));
    await tellScheduleChanged(ctx.db, event, ctx.user.id);
    return { id: item.id };
  }),

  /** The organizer's planning settings: a full day's hours, the gap between things, and lunch. */
  setSettings: protectedProcedure.input(scheduleSettingsInput).mutation(async ({ ctx, input }) => {
    const event = await loadForEditing(ctx.db, input.eventId, ctx.user.id);
    await ctx.db
      .update(events)
      .set({ planDayStart: input.dayStart, planDayEnd: input.dayEnd, planBuffer: input.buffer, planProtectLunch: input.protectLunch })
      .where(eq(events.id, event.id));
    return { id: event.id };
  }),

  /** Not this time. Declined suggestions stay where the organizer can bring them back. */
  decline: protectedProcedure.input(z.object({ itemId: z.string() })).mutation(async ({ ctx, input }) => {
    await loadSuggestionForDeciding(ctx.db, input.itemId, ctx.user.id, ["suggested"]);
    await ctx.db.update(scheduleItems).set({ status: "declined" }).where(eq(scheduleItems.id, input.itemId));
    return { id: input.itemId };
  }),

  restore: protectedProcedure.input(z.object({ itemId: z.string() })).mutation(async ({ ctx, input }) => {
    const { item } = await loadSuggestionForDeciding(ctx.db, input.itemId, ctx.user.id, ["declined"]);
    await countItems(ctx.db, item.eventId);
    await ctx.db.update(scheduleItems).set({ status: "suggested" }).where(eq(scheduleItems.id, input.itemId));
    return { id: input.itemId };
  }),
  /**
   * Proposed times for the open suggestions, around what's already on the
   * schedule. Nothing changes until the organizer adds them.
   */
  proposeTimes: protectedProcedure.input(z.object({ eventId: z.string() })).query(async ({ ctx, input }) => {
    const event = await loadForEditing(ctx.db, input.eventId, ctx.user.id);
    const rows = await ctx.db
      .select()
      .from(scheduleItems)
      .where(and(eq(scheduleItems.eventId, event.id), ne(scheduleItems.status, "declined")));
    const { proposals, unplaced, suggestions } = planProposals(event, rows);
    const title = new Map(suggestions.map((r) => [r.id, r.title]));
    return {
      proposals: proposals.map((p) => {
        const startsAt = zonedTimeToUtc(p.date, toTime(p.start), event.timeZone)!;
        const endsAt = zonedTimeToUtc(p.date, toTime(p.end), event.timeZone);
        return {
          itemId: p.id,
          title: title.get(p.id) ?? "",
          date: p.date,
          startTime: toTime(p.start),
          endTime: toTime(p.end),
          label: `${formatDayLabel(p.date)}, ${formatTimeRange(startsAt, endsAt && endsAt > startsAt ? endsAt : null, event.timeZone)}`,
          note: p.note,
        };
      }),
      unplaced: unplaced.map((u) => ({ itemId: u.id, title: title.get(u.id) ?? "", reason: u.reason })),
    };
  }),

  /** The organizer takes proposed times for several suggestions at once. */
  acceptProposals: protectedProcedure.input(acceptProposalsInput).mutation(async ({ ctx, input }) => {
    const event = await loadForEditing(ctx.db, input.eventId, ctx.user.id);
    const ids = input.items.map((i) => i.itemId);
    const rows = await ctx.db
      .select()
      .from(scheduleItems)
      .where(and(eq(scheduleItems.eventId, event.id), eq(scheduleItems.status, "suggested"), inArray(scheduleItems.id, ids)));
    const byId = new Map(rows.map((r) => [r.id, r]));
    const added: string[] = [];
    for (const it of input.items) {
      const row = byId.get(it.itemId);
      if (!row) continue; // decided or withdrawn meanwhile
      await ctx.db
        .update(scheduleItems)
        .set({ status: "scheduled", day: null, untilDay: null, allDay: false, ...toInstants(event, it.date, it.startTime, it.endTime) })
        .where(and(eq(scheduleItems.id, row.id), eq(scheduleItems.status, "suggested")));
      added.push(row.id);
      if (row.createdById) {
        await notify(ctx.db, [row.createdById], {
          type: "schedule_added",
          groupKey: `schedule_added:${row.id}`,
          groupId: event.groupId,
          eventId: event.id,
          actorId: ctx.user.id,
          data: { title: event.title, item: row.title },
        });
      }
    }
    if (added.length) await tellScheduleChanged(ctx.db, event, ctx.user.id, added.map((id) => byId.get(id)!.createdById));
    return { added: added.length };
  }),
});
