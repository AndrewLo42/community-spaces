import { eventIcs, googleCalendarUrl, icsFilename } from "@cs/core";
import { TRPCError } from "@trpc/server";
import { serverApi } from "@/server/api";

/**
 * The event as a calendar file (with its schedule items as entries of their
 * own), or with ?to=google a redirect to Google Calendar's form, which takes
 * one event, so the schedule goes in its details. Goes through the same access check as the event page, so
 * events in private groups stay private.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let event;
  let schedule;
  try {
    const share = new URL(req.url).searchParams.get("s") ?? undefined;
    const api = await serverApi();
    [event, schedule] = await Promise.all([api.event.byId({ eventId: id, share }), api.schedule.list({ eventId: id, share })]);
  } catch (e) {
    if (e instanceof TRPCError && (e.code === "NOT_FOUND" || e.code === "FORBIDDEN")) return new Response("Not found", { status: 404 });
    throw e;
  }

  const url = new URL(req.url);
  const base = (process.env.BETTER_AUTH_URL || url.origin).replace(/\/$/, "");
  const pageUrl = `${base}/e/${event.id}${event.guest && event.sharing?.code ? `?s=${event.sharing.code}` : ""}`;

  const withSchedule = {
    ...event,
    schedule: schedule.days.flatMap((d) => d.items).flatMap((i) => (i.startsAt ? [{ ...i, startsAt: i.startsAt }] : [])),
  };
  if (url.searchParams.get("to") === "google") return Response.redirect(googleCalendarUrl(withSchedule, pageUrl), 302);

  return new Response(eventIcs(withSchedule, { pageUrl, host: new URL(base).hostname }), {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="${icsFilename(event.title)}"`,
      // Events in private groups shouldn't sit in shared caches.
      "Cache-Control": "private, no-store",
    },
  });
}
