import type { Metadata } from "next";
import Link from "next/link";
import { EventCard } from "@/components/event-card";
import { MonthCalendar, monthLabel, shiftMonth } from "@/components/month-calendar";
import { ButtonLink, cx, EmptyState } from "@/components/ui";
import { serverApi } from "@/server/api";
import { loadGroup } from "../../load-group";

type Params = Promise<{ slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { group } = await loadGroup((await params).slug);
  return { title: `Events · ${group.name}` };
}

export default async function GroupEventsPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Promise<{ when?: string; cursor?: string; view?: string; month?: string }>;
}) {
  const { slug } = await params;
  const sp = await searchParams;
  const calendar = sp.view === "calendar";
  const today = new Date().toLocaleDateString("en-CA");
  const month = sp.month && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : today.slice(0, 7);
  const when = sp.when === "past" ? "past" : "upcoming";
  const cursor = Number(sp.cursor) || 0;
  const { group, membership, permissions } = await loadGroup(slug);
  const base = `/g/${group.slug}/events`;

  if (!permissions.read) {
    return (
      <EmptyState title="This group is private">
        {membership?.status === "pending" ? "Your request is waiting for an admin." : "Join to see what the group has planned."}
      </EmptyState>
    );
  }

  const viewToggle = (
    <nav aria-label="How to show events" className="flex rounded-lg border border-line bg-surface p-0.5 text-sm">
      {(["list", "calendar"] as const).map((v) => (
        <Link
          key={v}
          href={v === "calendar" ? `${base}?view=calendar` : base}
          aria-current={(v === "calendar") === calendar ? "page" : undefined}
          className={cx("rounded-md px-3 py-1.5", (v === "calendar") === calendar ? "bg-surface-2 font-medium text-fg" : "text-muted hover:text-fg")}
        >
          {v === "list" ? "List" : "Calendar"}
        </Link>
      ))}
    </nav>
  );

  if (calendar) {
    const monthEvents = await (await serverApi()).event.month({ groupId: group.id, month });
    const monthHref = (m: string) => `${base}?view=calendar&month=${m}`;
    return (
      <div className="mx-auto max-w-5xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            {viewToggle}
            <nav aria-label="Month" className="flex items-center gap-1 text-sm">
              <Link href={monthHref(shiftMonth(month, -1))} className="rounded-md px-2 py-1.5 text-muted hover:bg-surface-2 hover:text-fg" aria-label="Previous month">
                ←
              </Link>
              <h2 className="min-w-36 text-center font-semibold">{monthLabel(month)}</h2>
              <Link href={monthHref(shiftMonth(month, 1))} className="rounded-md px-2 py-1.5 text-muted hover:bg-surface-2 hover:text-fg" aria-label="Next month">
                →
              </Link>
              {month !== today.slice(0, 7) ? (
                <Link href={monthHref(today.slice(0, 7))} className="ml-1 rounded-md px-2 py-1.5 text-muted hover:bg-surface-2 hover:text-fg">
                  Today
                </Link>
              ) : null}
            </nav>
          </div>
          {permissions.createEvent ? <ButtonLink href={`${base}/new`}>Plan an event</ButtonLink> : null}
        </div>
        <div className="overflow-x-auto">
          <div className="min-w-[42rem]">
            <MonthCalendar month={month} events={monthEvents} today={today} />
          </div>
        </div>
        {monthEvents.length === 0 ? <p className="text-center text-sm text-muted">Nothing on the calendar in {monthLabel(month)}.</p> : null}
      </div>
    );
  }

  const { events, nextCursor } = await (await serverApi()).event.list({ groupId: group.id, when, cursor });

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {viewToggle}
          <nav aria-label="Which events" className="flex rounded-lg border border-line bg-surface p-0.5 text-sm">
            {(["upcoming", "past"] as const).map((w) => (
              <Link
                key={w}
                href={w === "past" ? `${base}?when=past` : base}
                aria-current={when === w ? "page" : undefined}
                className={cx("rounded-md px-3 py-1.5", when === w ? "bg-surface-2 font-medium text-fg" : "text-muted hover:text-fg")}
              >
                {w === "upcoming" ? "Upcoming" : "Past"}
              </Link>
            ))}
          </nav>
        </div>
        {permissions.createEvent ? <ButtonLink href={`${base}/new`}>Plan an event</ButtonLink> : null}
      </div>

      {events.length === 0 ? (
        <EmptyState title={when === "upcoming" ? "Nothing planned yet" : cursor ? "No earlier events" : "No past events yet"}>
          {when === "upcoming"
            ? permissions.createEvent
              ? "Put the next meetup on the calendar."
              : "When someone plans a meetup, it shows up here."
            : "Events move here once they're over, so the group keeps its history."}
        </EmptyState>
      ) : (
        <div className="space-y-3">
          {events.map((e) => (
            <EventCard key={e.id} event={e} />
          ))}
        </div>
      )}

      {nextCursor !== null ? (
        <div className="text-center">
          <ButtonLink
            href={`${base}?${new URLSearchParams({ ...(when === "past" ? { when } : {}), cursor: String(nextCursor) })}`}
            variant="secondary"
          >
            {when === "past" ? "Earlier events" : "Later events"}
          </ButtonLink>
        </div>
      ) : null}
    </div>
  );
}
