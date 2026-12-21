"use client";

import type { ScheduleView } from "@cs/api";
import {
  BUFFER_OPTIONS,
  CURRENCIES,
  ITEM_KIND_LABELS,
  ITEM_KINDS,
  LUNCH,
  type ItemKind,
  formatClock,
  dayHoursText,
  DURATION_OPTIONS,
  formatDuration,
  hoursWarning,
  parseDayHours,
  TIME_OF_DAY_LABELS,
  TIMES_OF_DAY,
  WEEKDAY_LABELS,
  WEEKDAYS,
  type Currency,
  type TimeOfDay,
  type Weekday,
  type WeeklyHours,
} from "@cs/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { errorMessage, fieldErrors } from "@/lib/errors";
import { mapHref } from "@/lib/map";
import { useTRPC } from "@/trpc/client";
import { TimeInput } from "./time-input";
import { Button, Field, Input, Select, Textarea, cx } from "./ui";

type Item = ScheduleView["suggestions"][number];
type ItemValues = {
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  location: string;
  link: string;
  notes: string;
  untilDate: string;
  durationMinutes: string;
  timeOfDay: TimeOfDay;
  hoursText: Record<Weekday, string>;
  allDay: boolean;
  kind: ItemKind;
  /** Per person, as typed: "40", "12.50"; blank when free or unknown. */
  cost: string;
  currency: Currency;
};
const noHours = Object.fromEntries(WEEKDAYS.map((d) => [d, ""])) as Record<Weekday, string>;

/** The hours editor's text as stored hours: null if every day is blank; once one is filled in, blank days are closed. */
function readHours(text: Record<Weekday, string>): { hours: WeeklyHours | null; error: string | null } {
  if (WEEKDAYS.every((d) => !text[d].trim())) return { hours: null, error: null };
  const hours = {} as WeeklyHours;
  for (const d of WEEKDAYS) {
    const parsed = parseDayHours(text[d]);
    if (!parsed) return { hours: null, error: `Couldn't read the ${WEEKDAY_LABELS[d]} hours. Try something like 10:00–18:00, or "closed".` };
    hours[d] = parsed;
  }
  return { hours, error: null };
}
const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
type FormMode =
  | { kind: "add" }
  | { kind: "suggest" }
  | { kind: "edit"; item: Item }
  | { kind: "accept"; item: Item }
  | { kind: "editSuggestion"; item: Item };

const votes = (n: number) => `${n} ${n === 1 ? "vote" : "votes"}`;

/**
 * What happens when, inside an event: one list for an evening, a day at a
 * time for a trip. Whoever manages the event edits it and decides on
 * suggestions; members and people coming suggest things and vote on them.
 */
export function EventSchedule({ eventId, schedule, timeZoneLabel }: { eventId: string; schedule: ScheduleView; timeZoneLabel: string }) {
  const [form, setForm] = useState<FormMode | null>(null);
  const [view, setView] = useState<View>("list");
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Remember the last view picked, across events.
  useEffect(() => {
    const saved = localStorage.getItem("schedule-view");
    if (saved === "calendar" || saved === "type") setView(saved);
  }, []);
  const pickView = (v: View) => {
    setView(v);
    localStorage.setItem("schedule-view", v);
  };
  const { days, outside, suggestions, declined, canEdit, canSuggest } = schedule;
  const total = days.reduce((n, d) => n + d.items.length, 0) + outside.length;
  const multiDay = days.length > 1;
  if (total === 0 && suggestions.length === 0 && !canEdit && !canSuggest) return null;

  const close = () => setForm(null);
  const editingId = form && "item" in form ? form.item.id : null;
  const formFor = (item: Item) =>
    editingId === item.id && form ? (
      <li key={item.id} className="p-2">
        <ItemForm eventId={eventId} days={days} windowLabel={schedule.windowLabel} mode={form} onDone={close} />
      </li>
    ) : null;
  const row = (item: Item) => formFor(item) ?? <ItemRow key={item.id} item={item} canEdit={canEdit} onEdit={() => setForm({ kind: "edit", item })} />;

  return (
    <section aria-labelledby="schedule-title" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="schedule-title" className="text-xs font-medium uppercase tracking-wide text-muted">
          Schedule{total ? ` · ${total}` : ""}
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          {total || suggestions.length ? <p className="text-xs text-muted">Times are {timeZoneLabel}</p> : null}
          {total ? <ViewToggle view={view} onChange={pickView} /> : null}
        </div>
      </div>
      <SummaryLine schedule={schedule} onSettings={canEdit ? () => setSettingsOpen((o) => !o) : undefined} />
      {settingsOpen && canEdit ? <PlanSettingsForm eventId={eventId} settings={schedule.settings} multiDay={multiDay} onDone={() => setSettingsOpen(false)} /> : null}

      {total === 0 ? (
        <p className="rounded-lg border border-dashed border-line px-4 py-3 text-sm text-muted">
          {canEdit
            ? multiDay
              ? "Lay out each day: travel, meals, activities. Everyone coming sees it here, under one RSVP."
              : "Add the running order: when people arrive, what happens when. Everyone coming sees it here."
            : canSuggest
              ? "Nothing's on the schedule yet. Got an idea? Suggest it, and the organizer decides what goes on."
              : "Nothing's on the schedule yet."}
        </p>
      ) : null}

      {schedule.placesHidden ? <p className="text-xs text-muted">The organizer shares the places with people who are coming.</p> : null}

      {total && view === "calendar" ? (
        <ScheduleCalendar
          days={days}
          onOpen={
            canEdit
              ? (item) => {
                  pickView("list");
                  setForm({ kind: "edit", item });
                }
              : undefined
          }
        />
      ) : null}

      {total && view === "list"
        ? days.map((day) =>
            day.items.length === 0 && !multiDay ? null : (
              <div key={day.date} className="space-y-1.5">
                {multiDay ? (
                  <h3 className="flex flex-wrap items-baseline justify-between gap-2 text-sm font-semibold">
                    {day.label}
                    <span className="text-xs font-normal text-muted">{formatDuration(freeTime(day).free)} free</span>
                  </h3>
                ) : null}
                {day.items.length ? (
                  <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
                    {day.items
                      .filter((i) => i.allDay)
                      .map(row)}
                    {freeTime(day).rows.map((r) =>
                      r.kind === "item" ? (
                        row(r.item)
                      ) : r.kind === "lunch" ? (
                        <LunchRow key="lunch" />
                      ) : (
                        <FreeRow key={`free-${r.start}`} start={r.start} end={r.end} />
                      ),
                    )}
                  </ul>
                ) : (
                  <p className="text-sm text-muted">Nothing planned yet.</p>
                )}
              </div>
            ),
          )
        : null}

      {total && view === "type"
        ? ITEM_KINDS.map((k) => {
            const items = days.flatMap((d) => d.items.filter((i) => i.kind === k).map((i) => ({ ...i, dayLabel: d.label })));
            return items.length ? (
              <div key={k} className="space-y-1.5">
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                  <KindDot kind={k} />
                  {KIND_GROUPS[k]} · {items.length}
                </h3>
                <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
                  {items.map((i) => formFor(i) ?? <ItemRow key={i.id} item={i} dayLabel={i.dayLabel} canEdit={canEdit} onEdit={() => setForm({ kind: "edit", item: i })} />)}
                </ul>
              </div>
            ) : null;
          })
        : null}

      {outside.length ? (
        <div className="space-y-1.5">
          <h3 className="text-sm font-semibold text-danger">Outside the event's times</h3>
          <p className="text-xs text-muted">The event's times changed, so these no longer fit. Move them inside {schedule.windowLabel}, or remove them.</p>
          <ul className="divide-y divide-line rounded-lg border border-danger/40 bg-surface">{outside.map(row)}</ul>
        </div>
      ) : null}

      {form?.kind === "add" || form?.kind === "suggest" ? (
        <ItemForm eventId={eventId} days={days} windowLabel={schedule.windowLabel} mode={form} onDone={close} />
      ) : canEdit ? (
        <Button variant="secondary" onClick={() => setForm({ kind: "add" })}>
          Add to schedule
        </Button>
      ) : canSuggest ? (
        <Button variant="secondary" onClick={() => setForm({ kind: "suggest" })}>
          Suggest something
        </Button>
      ) : null}

      {suggestions.length ? (
        <div className="space-y-2 pt-2">
          <div className="space-y-0.5">
            <h3 id="suggestions" className="scroll-mt-4 text-sm font-semibold">
              Suggestions · {suggestions.length}
            </h3>
            <p className="text-xs text-muted">
              {canEdit
                ? "Votes show what people want. Add one to the schedule to settle its time, or decline it."
                : canSuggest
                  ? "Vote for the ones you'd go to. The organizer decides what goes on the schedule."
                  : "The organizer decides what goes on the schedule."}
            </p>
          </div>
          {canEdit ? <ProposedTimes eventId={eventId} count={suggestions.length} /> : null}
          <ul className="space-y-2">
            {suggestions.map(
              (s) =>
                formFor(s) ?? (
                  <SuggestionCard
                    key={s.id}
                    item={s}
                    canEdit={canEdit}
                    canVote={canSuggest}
                    onAccept={() => setForm({ kind: "accept", item: s })}
                    onEdit={() => setForm({ kind: "editSuggestion", item: s })}
                  />
                ),
            )}
          </ul>
        </div>
      ) : null}

      {declined.length ? (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted">Declined · {declined.length}</summary>
          <ul className="mt-2 divide-y divide-line rounded-lg border border-line bg-surface">
            {declined.map((d) => (
              <DeclinedRow key={d.id} item={d} />
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

/** Place, link and notes, as every kind of item shows them. */
function ItemDetails({ item }: { item: Item }) {
  const map = mapHref(item.location);
  return (
    <>
      {item.location || item.link ? (
        <p className="flex flex-wrap gap-x-3 text-muted">
          {item.location ? (
            map ? (
              <a href={map} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                {item.location}
              </a>
            ) : (
              <span>{item.location}</span>
            )
          ) : null}
          {item.link ? (
            <a href={item.link} target="_blank" rel="noreferrer nofollow" className="truncate text-accent hover:underline">
              {item.link.replace(/^https?:\/\//, "")}
            </a>
          ) : null}
        </p>
      ) : null}
      {item.notes ? <p className="whitespace-pre-line text-muted">{item.notes}</p> : null}
      {item.costLabel ? <p className="text-xs font-medium text-muted">{item.costLabel}</p> : null}
      {item.hoursLabel ? <p className="text-xs text-muted">Hours: {item.hoursLabel}</p> : null}
      {item.hoursWarning ? <p className="text-xs font-medium text-danger">{item.hoursWarning}</p> : null}
    </>
  );
}

/** "Remove" that asks once before it acts. */
function ConfirmButton({ label, confirmLabel, pending, onConfirm }: { label: string; confirmLabel: string; pending: boolean; onConfirm: () => void }) {
  const [confirming, setConfirming] = useState(false);
  return confirming ? (
    <>
      <Button variant="secondary" disabled={pending} onClick={onConfirm}>
        {confirmLabel}
      </Button>
      <Button variant="ghost" onClick={() => setConfirming(false)}>
        Keep
      </Button>
    </>
  ) : (
    <Button variant="ghost" onClick={() => setConfirming(true)}>
      {label}
    </Button>
  );
}

function ItemRow({ item, canEdit, onEdit, dayLabel }: { item: Item; canEdit: boolean; onEdit: () => void; dayLabel?: string }) {
  const trpc = useTRPC();
  const router = useRouter();
  const remove = useMutation(trpc.schedule.remove.mutationOptions({ onSuccess: () => router.refresh() }));
  const unschedule = useMutation(trpc.schedule.unschedule.mutationOptions({ onSuccess: () => router.refresh() }));
  const error = remove.error ?? unschedule.error;

  return (
    <li className="grid gap-x-4 gap-y-1 px-4 py-2 text-sm sm:grid-cols-[9rem_minmax(0,1fr)_auto] sm:items-center">
      <span className="tabular-nums text-muted">
        {dayLabel ? <span className="block text-xs">{dayLabel}</span> : null}
        {item.timeLabel}
      </span>
      <div className="min-w-0 space-y-0.5 py-1">
        <p className="flex flex-wrap items-center gap-2 font-medium">
          {item.title}
          {item.kind !== "activity" && !dayLabel ? <KindTag kind={item.kind} /> : null}
        </p>
        <ItemDetails item={item} />
        {item.overlaps.length ? <p className="text-xs font-medium text-danger">Overlaps {item.overlaps.join(", ")}</p> : null}
        {error ? <p className="text-danger">{errorMessage(error)}</p> : null}
      </div>
      {canEdit ? (
        <div className="flex flex-wrap items-center gap-1">
          <Button variant="ghost" onClick={onEdit}>
            Edit
          </Button>
          <Button
            variant="ghost"
            disabled={unschedule.isPending}
            onClick={() => unschedule.mutate({ itemId: item.id })}
            title="Take it off the schedule and back into the suggestions"
          >
            Back to suggestions
          </Button>
          <ConfirmButton label="Remove" confirmLabel="Remove" pending={remove.isPending} onConfirm={() => remove.mutate({ itemId: item.id })} />
        </div>
      ) : null}
    </li>
  );
}

function SuggestionCard({
  item,
  canEdit,
  canVote,
  onAccept,
  onEdit,
}: {
  item: Item;
  canEdit: boolean;
  canVote: boolean;
  onAccept: () => void;
  onEdit: () => void;
}) {
  const trpc = useTRPC();
  const router = useRouter();
  const refresh = { onSuccess: () => router.refresh() };
  const vote = useMutation(trpc.schedule.vote.mutationOptions(refresh));
  const decline = useMutation(trpc.schedule.decline.mutationOptions(refresh));
  const withdraw = useMutation(trpc.schedule.remove.mutationOptions(refresh));
  const error = vote.error ?? decline.error ?? withdraw.error;
  // Show the vote as cast right away; the refresh brings the real count.
  const voted = vote.isPending ? vote.variables.on : item.voted;
  const count = item.voteCount + (voted === item.voted ? 0 : voted ? 1 : -1);

  return (
    <li className="flex gap-3 rounded-lg border border-line bg-surface p-3 text-sm">
      {canVote ? (
        <button
          type="button"
          aria-pressed={voted}
          aria-label={`${voted ? "Remove your vote for" : "Vote for"} ${item.title}`}
          disabled={vote.isPending}
          onClick={() => vote.mutate({ itemId: item.id, on: !voted })}
          className={cx(
            "flex h-14 w-12 shrink-0 flex-col items-center justify-center rounded-lg border text-xs font-medium transition-colors",
            voted ? "border-accent bg-accent text-accent-fg" : "border-line hover:border-accent",
          )}
        >
          <span aria-hidden="true">▲</span>
          <span className="tabular-nums">{count}</span>
        </button>
      ) : (
        <span className="flex h-14 w-12 shrink-0 flex-col items-center justify-center rounded-lg border border-line text-xs text-muted">
          <span className="tabular-nums font-medium text-fg">{count}</span>
          <span>{count === 1 ? "vote" : "votes"}</span>
        </span>
      )}
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <p className="font-medium">{item.title}</p>
          {item.kind !== "activity" ? <KindTag kind={item.kind} /> : null}
          <span className="text-muted">{item.timeLabel}</span>
        </div>
        <ItemDetails item={item} />
        <p className="text-xs text-muted">
          {item.suggestedBy ? <>Suggested by {item.suggestedBy.name}</> : "Suggested"}
          {canVote ? null : <> · {votes(count)}</>}
        </p>
        {error ? <p className="text-danger">{errorMessage(error)}</p> : null}
        {canEdit || item.canWithdraw ? (
          <div className="flex flex-wrap gap-1 pt-1">
            {canEdit ? (
              <>
                <Button onClick={onAccept}>Add to schedule</Button>
                <Button variant="ghost" disabled={decline.isPending} onClick={() => decline.mutate({ itemId: item.id })}>
                  Decline
                </Button>
              </>
            ) : null}
            {item.canWithdraw && !canEdit ? (
              <>
                <Button variant="ghost" onClick={onEdit}>
                  Edit
                </Button>
                <ConfirmButton label="Withdraw" confirmLabel="Withdraw it" pending={withdraw.isPending} onConfirm={() => withdraw.mutate({ itemId: item.id })} />
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}

function DeclinedRow({ item }: { item: Item }) {
  const trpc = useTRPC();
  const router = useRouter();
  const restore = useMutation(trpc.schedule.restore.mutationOptions({ onSuccess: () => router.refresh() }));
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
      <span>
        {item.title} <span className="text-muted">· {item.timeLabel}</span>
        {item.suggestedBy ? <span className="text-muted"> · {item.suggestedBy.name}</span> : null}
      </span>
      <Button variant="ghost" disabled={restore.isPending} onClick={() => restore.mutate({ itemId: item.id })}>
        Bring back
      </Button>
      {restore.error ? <p className="w-full text-danger">{errorMessage(restore.error)}</p> : null}
    </li>
  );
}

const FORM_TEXT = {
  add: { submit: "Add", pending: "Adding…" },
  edit: { submit: "Save", pending: "Saving…" },
  accept: { submit: "Add to schedule", pending: "Adding…" },
  suggest: { submit: "Suggest it", pending: "Sending…" },
  editSuggestion: { submit: "Save", pending: "Saving…" },
} as const;

function ItemForm({
  eventId,
  days,
  windowLabel,
  mode,
  onDone,
}: {
  eventId: string;
  days: ScheduleView["days"];
  /** When the event is on; times have to fall inside it. */
  windowLabel: string;
  mode: FormMode;
  onDone: () => void;
}) {
  const trpc = useTRPC();
  const router = useRouter();
  const opts = {
    onSuccess: () => {
      onDone();
      router.refresh();
    },
  };
  const add = useMutation(trpc.schedule.add.mutationOptions(opts));
  const update = useMutation(trpc.schedule.update.mutationOptions(opts));
  const accept = useMutation(trpc.schedule.accept.mutationOptions(opts));
  const suggest = useMutation(trpc.schedule.suggest.mutationOptions(opts));
  const editSuggestion = useMutation(trpc.schedule.editSuggestion.mutationOptions(opts));
  const mutation = { add, edit: update, accept, suggest, editSuggestion }[mode.kind];
  const errors = fieldErrors(mutation.error);
  const suggesting = mode.kind === "suggest" || mode.kind === "editSuggestion";
  const item = "item" in mode ? mode.item : null;
  const [hoursError, setHoursError] = useState<string | null>(null);

  const [values, setValues] = useState<ItemValues>(() => {
    const hoursText = item?.hours ? (Object.fromEntries(WEEKDAYS.map((d) => [d, dayHoursText(item.hours![d])])) as Record<Weekday, string>) : noHours;
    return item
      ? {
          title: item.title,
          date: item.date,
          allDay: item.allDay,
          kind: item.kind,
          startTime: item.startTime,
          endTime: item.endTime,
          location: item.location,
          link: item.link,
          notes: item.notes,
          untilDate: item.untilDate,
          durationMinutes: item.durationMinutes ? String(item.durationMinutes) : "",
          timeOfDay: item.timeOfDay,
          hoursText,
          cost: item.costCents === null ? "" : String(item.costCents / 100),
          currency: item.currency as Currency,
        }
      : {
          title: "",
          date: suggesting || days.length > 1 ? "" : (days[0]?.date ?? ""),
          allDay: false,
          kind: "activity",
          startTime: "",
          endTime: "",
          location: "",
          link: "",
          notes: "",
          untilDate: "",
          durationMinutes: "",
          timeOfDay: "any",
          hoursText,
          cost: "",
          currency: "USD",
        };
  });
  const set = (key: "title" | "date" | "startTime" | "endTime" | "location" | "link" | "notes" | "untilDate" | "durationMinutes" | "cost") =>
    (e: { target: { value: string } }) => setValues((v) => ({ ...v, [key]: e.target.value }));
  const dayKnown = days.some((d) => d.date === values.date);
  // A suggestion can leave the day open; anything on the schedule needs one of the event's days.
  const showDay = suggesting || days.length > 1 || !dayKnown;
  const flexible = suggesting && !values.startTime;
  // Only things on the schedule can be all day; a suggestion without a time is already flexible.
  const allDay = !suggesting && values.allDay;
  const laterDays = days.filter((d) => values.date && d.date > values.date);

  // Heads-up when the chosen time is outside the place's hours.
  const { hours } = readHours(values.hoursText);
  const start = values.startTime && !allDay ? toMinutes(values.startTime) : null;
  const end = values.endTime && start !== null && toMinutes(values.endTime) > start ? toMinutes(values.endTime) : start !== null ? start + 60 : null;
  const closedWarning = hours && dayKnown && start !== null && end !== null ? hoursWarning(hours, values.date, start, end) : null;

  function submit() {
    const read = readHours(values.hoursText);
    setHoursError(read.error);
    if (read.error) return;
    const base = {
      title: values.title,
      date: values.date,
      allDay,
      startTime: allDay ? "" : values.startTime,
      endTime: allDay ? "" : values.endTime,
      location: values.location,
      link: values.link,
      notes: values.notes,
      hours: read.hours,
      kind: values.kind,
      costCents: values.cost.trim() ? Math.round(Number(values.cost) * 100) : null,
      currency: values.currency,
    };
    if (mode.kind === "add") add.mutate({ eventId, ...base });
    else if (mode.kind === "edit") update.mutate({ itemId: mode.item.id, ...base });
    else if (mode.kind === "accept") accept.mutate({ itemId: mode.item.id, ...base });
    else {
      const suggestion = {
        ...base,
        untilDate: flexible && values.untilDate > values.date ? values.untilDate : "",
        durationMinutes: flexible && values.durationMinutes ? Number(values.durationMinutes) : null,
        timeOfDay: flexible ? values.timeOfDay : ("any" as const),
      };
      if (mode.kind === "editSuggestion") editSuggestion.mutate({ itemId: mode.item.id, ...suggestion });
      else suggest.mutate({ eventId, ...suggestion });
    }
  }

  return (
    <form
      className="space-y-4 rounded-lg border border-line bg-surface p-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {mode.kind === "accept" ? (
        <p className="text-sm text-muted">Settle when it happens. You can tidy up the name and details too.</p>
      ) : suggesting ? (
        <p className="text-sm text-muted">
          The organizer sees it, everyone can vote on it, and the organizer decides what goes on the schedule. Leave the time blank if it could
          happen whenever there's room.
        </p>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_12rem]">
        <Field label={suggesting ? "Your idea" : "What"} error={errors.title}>
          <Input value={values.title} onChange={set("title")} placeholder="Dinner, Hike to the falls, Doors open…" required maxLength={120} autoFocus />
        </Field>
        <Field label="Type" error={errors.kind}>
          <Select value={values.kind} onChange={(e) => setValues((v) => ({ ...v, kind: e.target.value as ItemKind }))}>
            {ITEM_KINDS.map((k) => (
              <option key={k} value={k}>
                {ITEM_KIND_LABELS[k]}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <div className={cx("grid gap-4", allDay ? "sm:grid-cols-2" : showDay ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
        {showDay ? (
          <Field label={suggesting ? (flexible && days.length > 1 ? "From (optional)" : "Day (optional)") : "Day"} error={errors.date}>
            <Select value={dayKnown ? values.date : ""} onChange={set("date")} required={!suggesting}>
              <option value="">{suggesting ? "Any day" : "Pick a day"}</option>
              {days.map((d) => (
                <option key={d.date} value={d.date}>
                  {d.label}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        {allDay ? null : (
          <>
            <Field label={suggesting ? "Starts (optional)" : "Starts"} error={errors.startTime}>
              <TimeInput value={values.startTime} onChange={(startTime) => setValues((v) => ({ ...v, startTime }))} required={!suggesting} />
            </Field>
            <Field label="Ends (optional)" error={errors.endTime}>
              <TimeInput value={values.endTime} onChange={(endTime) => setValues((v) => ({ ...v, endTime }))} />
            </Field>
          </>
        )}
      </div>
      {suggesting ? null : (
        <label className="-mt-2 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={values.allDay} onChange={(e) => setValues((v) => ({ ...v, allDay: e.target.checked }))} />
          All day, like a beach day or a check-out
        </label>
      )}
      {!flexible && !allDay ? <p className="-mt-2 text-xs text-muted">Times have to fall while the event is on: {windowLabel}.</p> : null}
      {closedWarning ? <p className="-mt-2 text-xs font-medium text-danger">Heads up: {closedWarning}.</p> : null}

      {flexible ? (
        <div className="grid gap-4 sm:grid-cols-3">
          {laterDays.length ? (
            <Field label="Until (optional)" hint="If it could happen on any of these days." error={errors.untilDate}>
              <Select value={values.untilDate} onChange={set("untilDate")}>
                <option value="">Just that day</option>
                {laterDays.map((d) => (
                  <option key={d.date} value={d.date}>
                    {d.label}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          <Field label="Takes about" error={errors.durationMinutes}>
            <Select value={values.durationMinutes} onChange={set("durationMinutes")}>
              <option value="">Not sure</option>
              {DURATION_OPTIONS.map((m) => (
                <option key={m} value={m}>
                  {formatDuration(m)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Best time" error={errors.timeOfDay}>
            <Select value={values.timeOfDay} onChange={(e) => setValues((v) => ({ ...v, timeOfDay: e.target.value as TimeOfDay }))}>
              {TIMES_OF_DAY.map((t) => (
                <option key={t} value={t}>
                  {TIME_OF_DAY_LABELS[t]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Where (optional)" error={errors.location}>
          <Input value={values.location} onChange={set("location")} maxLength={200} />
        </Field>
        <Field label="Link (optional)" hint="Tickets, a menu, a map." error={errors.link}>
          <Input type="url" value={values.link} onChange={set("link")} placeholder="https://" maxLength={500} />
        </Field>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-4 sm:w-1/2">
        <Field label="Cost per person (optional)" hint="0 if it's free." error={errors.costCents}>
          <Input type="number" inputMode="decimal" min={0} step="0.01" value={values.cost} onChange={set("cost")} placeholder="40" />
        </Field>
        <Field label="Currency" error={errors.currency}>
          <Select value={values.currency} onChange={(e) => setValues((v) => ({ ...v, currency: e.target.value as Currency }))}>
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label={suggesting ? "Why it's worth it (optional)" : "Notes (optional)"} error={errors.notes}>
        <Textarea
          value={values.notes}
          onChange={set("notes")}
          placeholder={suggesting ? "What makes it good, what it costs, booking tips…" : "What to bring, who's driving, booking details…"}
          maxLength={1000}
        />
      </Field>
      <HoursEditor value={values.hoursText} onChange={(hoursText) => setValues((v) => ({ ...v, hoursText }))} error={hoursError} />
      {mutation.error && !Object.keys(errors).length ? <p className="text-sm text-danger">{errorMessage(mutation.error)}</p> : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button pending={mutation.isPending} type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? FORM_TEXT[mode.kind].pending : FORM_TEXT[mode.kind].submit}
        </Button>
      </div>
    </form>
  );
}

/** Opening hours, one line per weekday, tucked away until someone needs them. */
function HoursEditor({ value, onChange, error }: { value: Record<Weekday, string>; onChange: (v: Record<Weekday, string>) => void; error: string | null }) {
  const filled = WEEKDAYS.filter((d) => value[d].trim()).length;
  return (
    <details className="rounded-lg border border-line px-3 py-2 text-sm" open={filled > 0 || error !== null}>
      <summary className="cursor-pointer font-medium">
        Opening hours (optional){filled ? <span className="font-normal text-muted"> · added</span> : null}
      </summary>
      <p className="mt-2 text-xs text-muted">
        For a museum, market or restaurant, so times can be planned while it's open. Write each day like 10:00–18:00 or 9–12, 14–17. Leave
        them all blank if you don't know; once one day is filled in, blank days count as closed.
      </p>
      <div className="mt-3 grid grid-cols-[3rem_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
        {WEEKDAYS.map((d) => (
          <label key={d} className="contents">
            <span className="text-muted">{WEEKDAY_LABELS[d]}</span>
            <Input value={value[d]} onChange={(e) => onChange({ ...value, [d]: e.target.value })} placeholder="10:00–18:00 or closed" maxLength={60} />
          </label>
        ))}
      </div>
      {error ? <p className="mt-2 text-xs text-danger">{error}</p> : null}
    </details>
  );
}

/**
 * The scheduler's proposals for the open suggestions: most-voted first,
 * around the schedule, inside opening hours. Nothing changes until the
 * organizer adds them, one at a time or all at once.
 */
function ProposedTimes({ eventId, count }: { eventId: string; count: number }) {
  const trpc = useTRPC();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const proposals = useQuery({ ...trpc.schedule.proposeTimes.queryOptions({ eventId }), enabled: open });
  const accept = useMutation(
    trpc.schedule.acceptProposals.mutationOptions({
      onSuccess: () => {
        void queryClient.invalidateQueries(trpc.schedule.proposeTimes.queryFilter({ eventId }));
        router.refresh();
      },
    }),
  );

  if (!open) {
    return (
      <Button variant="secondary" onClick={() => setOpen(true)}>
        Find times for {count === 1 ? "it" : `these ${count}`}
      </Button>
    );
  }

  const data = proposals.data;
  const take = (items: NonNullable<typeof data>["proposals"]) =>
    accept.mutate({ eventId, items: items.map(({ itemId, date, startTime, endTime }) => ({ itemId, date, startTime, endTime })) });

  return (
    <div className="space-y-3 rounded-lg border border-accent/40 bg-accent/5 p-4 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="font-semibold">Proposed times</h4>
        <Button variant="ghost" onClick={() => setOpen(false)}>
          Close
        </Button>
      </div>
      <p className="text-xs text-muted">
        Fitted around the schedule, most-voted first, in each idea's best part of the day and inside opening hours where known, with 15 minutes
        between things. Nothing changes until you add them.
      </p>
      {proposals.isPending ? <p className="text-muted">Working it out…</p> : null}
      {proposals.error ? <p className="text-danger">{errorMessage(proposals.error)}</p> : null}
      {data && data.proposals.length === 0 && data.unplaced.length === 0 ? <p className="text-muted">No open suggestions left.</p> : null}
      {data?.proposals.length ? (
        <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
          {data.proposals.map((p) => (
            <li key={p.itemId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <div className="min-w-0">
                <p className="font-medium">{p.title}</p>
                <p className="text-muted">{p.label}</p>
                {p.note ? <p className="text-xs font-medium text-danger">{p.note}</p> : null}
              </div>
              <Button variant="secondary" disabled={accept.isPending} onClick={() => take([p])}>
                Add
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {data?.unplaced.length ? (
        <div className="space-y-1">
          <p className="font-medium">Couldn't fit</p>
          <ul className="space-y-1 text-muted">
            {data.unplaced.map((u) => (
              <li key={u.itemId}>
                <span className="text-fg">{u.title}</span>: {u.reason}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {accept.error ? <p className="text-danger">{errorMessage(accept.error)}</p> : null}
      {data && data.proposals.length > 1 ? (
        <Button pending={accept.isPending} disabled={accept.isPending} onClick={() => take(data.proposals)}>
          {accept.isPending ? "Adding…" : `Add all ${data.proposals.length}`}
        </Button>
      ) : null}
    </div>
  );
}

/** "By day", "By type" or "Calendar", for the schedule. */
function ViewToggle({ view, onChange }: { view: View; onChange: (v: View) => void }) {
  return (
    <div role="group" aria-label="Schedule view" className="flex rounded-lg border border-line bg-surface p-0.5 text-xs">
      {(["list", "type", "calendar"] as const).map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={view === v}
          onClick={() => onChange(v)}
          className={cx("rounded-md px-2.5 py-1", view === v ? "bg-surface-2 font-medium text-fg" : "text-muted hover:text-fg")}
        >
          {v === "list" ? "By day" : v === "type" ? "By type" : "Calendar"}
        </button>
      ))}
    </div>
  );
}

const HOUR_HEIGHT = 48; // px per hour in the calendar

/** An item's start and end in minutes on its day; no end means an hour, and past midnight stops at midnight. */
function itemMinutes(item: Item): [number, number] {
  const start = toMinutes(item.startTime);
  let end = item.endTime ? toMinutes(item.endTime) : start + 60;
  if (end <= start) end = 1440;
  return [start, Math.min(Math.max(end, start + 15), 1440)];
}

/**
 * Side-by-side lanes for items that overlap on one day: each item gets a lane
 * and the number of lanes in its cluster of overlapping items.
 */
function layOut(items: Item[]) {
  const sorted = items.map((item) => ({ item, span: itemMinutes(item) })).sort((a, b) => a.span[0] - b.span[0] || b.span[1] - a.span[1]);
  const placed: { item: Item; span: [number, number]; lane: number; lanes: number }[] = [];
  let cluster: typeof placed = [];
  let clusterEnd = -1;
  const close = () => {
    const lanes = Math.max(1, ...cluster.map((c) => c.lane + 1));
    for (const c of cluster) c.lanes = lanes;
    cluster = [];
  };
  for (const { item, span } of sorted) {
    if (span[0] >= clusterEnd) close();
    const busy = new Set(cluster.filter((c) => c.span[1] > span[0]).map((c) => c.lane));
    let lane = 0;
    while (busy.has(lane)) lane++;
    const entry = { item, span, lane, lanes: 1 };
    cluster.push(entry);
    placed.push(entry);
    clusterEnd = Math.max(clusterEnd, span[1]);
  }
  close();
  return placed;
}

/**
 * The schedule as a week-style grid: a column per day, hours down the side,
 * each item a block at its time. Hours outside the event are shaded.
 */
function ScheduleCalendar({ days, onOpen }: { days: ScheduleView["days"]; onOpen?: (item: Item) => void }) {
  const spans = days.flatMap((d) => d.items.filter((i) => !i.allDay).map(itemMinutes));
  const hasAllDay = days.some((d) => d.items.some((i) => i.allDay));
  const first = Math.floor(Math.min(8 * 60, ...spans.map((s) => s[0])) / 60) * 60;
  const last = Math.min(1440, Math.ceil(Math.max(22 * 60, ...spans.map((s) => s[1])) / 60) * 60);
  const hours = Array.from({ length: (last - first) / 60 }, (_, i) => first + i * 60);
  const y = (m: number) => ((m - first) / 60) * HOUR_HEIGHT;
  const height = y(last);

  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-surface">
      <div className="grid min-w-full" style={{ gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(8.5rem, 1fr))` }}>
        <div className="sticky left-0 z-10 border-b border-line bg-surface" />
        {days.map((d) => (
          <div key={d.date} className="border-b border-l border-line px-2 py-2 text-center text-xs font-semibold">
            {d.label}
          </div>
        ))}
        {hasAllDay ? (
          <>
            <div className="sticky left-0 z-10 flex items-center justify-end border-b border-line bg-surface pr-2 text-[11px] text-muted">All day</div>
            {days.map((d) => (
              <ul key={d.date} aria-label={`${d.label}, all day`} className="space-y-1 border-b border-l border-line p-1">
                {d.items
                  .filter((i) => i.allDay)
                  .map((item) => (
                    <li key={item.id} className={cx("truncate rounded border-l-2 px-1.5 py-0.5 text-[11px] font-medium", KIND_BLOCK[item.kind])}>
                      {onOpen ? (
                        <button type="button" onClick={() => onOpen(item)} className="w-full truncate text-left" title={`Edit ${item.title}`}>
                          {item.title}
                        </button>
                      ) : (
                        item.title
                      )}
                    </li>
                  ))}
              </ul>
            ))}
          </>
        ) : null}

        <div className="sticky left-0 z-10 bg-surface" style={{ height }} aria-hidden="true">
          {hours.map((h) => (
            <span key={h} className="absolute right-2 -translate-y-1/2 text-[11px] text-muted" style={{ top: y(h) }}>
              {h === first ? "" : formatClock(h)}
            </span>
          ))}
        </div>

        {days.map((d) => (
          <div key={d.date} className="relative border-l border-line" style={{ height }}>
            {hours.map((h) => (
              <div key={h} className="absolute inset-x-0 border-t border-line/60" style={{ top: y(h) }} aria-hidden="true" />
            ))}
            {d.lunch ? (
              <div
                className="absolute inset-x-1 rounded border border-dashed border-line text-center text-[10px] leading-tight text-muted"
                style={{ top: y(LUNCH[0]) + 1, height: y(LUNCH[1]) - y(LUNCH[0]) - 2 }}
              >
                Lunch
              </div>
            ) : null}
            {d.start > first ? (
              <div className="absolute inset-x-0 top-0 bg-line/30" style={{ height: y(Math.min(d.start, last)) }} title="Before the event starts" />
            ) : null}
            {d.end < last ? (
              <div className="absolute inset-x-0 bottom-0 bg-line/30" style={{ top: y(Math.max(d.end, first)) }} title="After the event ends" />
            ) : null}
            <ul aria-label={d.label}>
              {layOut(d.items.filter((i) => !i.allDay)).map(({ item, span, lane, lanes }) => {
                const style = {
                  top: y(span[0]) + 1,
                  height: Math.max(y(span[1]) - y(span[0]) - 2, 22),
                  left: `calc(${(lane / lanes) * 100}% + 2px)`,
                  width: `calc(${100 / lanes}% - 4px)`,
                };
                const body = (
                  <>
                    <span className="block truncate font-medium">{item.title}</span>
                    <span className="block truncate text-muted">{item.timeLabel}</span>
                    {item.overlaps.length ? <span className="block truncate font-medium text-danger">Overlaps {item.overlaps.join(", ")}</span> : null}
                    {item.location ? <span className="block truncate text-muted">{item.location}</span> : null}
                  </>
                );
                const className = cx(
                  "absolute overflow-hidden rounded-md border-l-2 px-1.5 py-1 text-left text-[11px] leading-tight",
                  item.overlaps.length ? "border-danger bg-danger/15" : KIND_BLOCK[item.kind],
                );
                return (
                  <li key={item.id} style={style} className={className}>
                    {onOpen ? (
                      <button type="button" onClick={() => onOpen(item)} className="block h-full w-full text-left" title={`Edit ${item.title}`}>
                        {body}
                      </button>
                    ) : (
                      body
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * A day's timed items in order, with the gaps of an hour or more between
 * them, the lunch hour if it's kept free, and how much free time the day has,
 * over its planning window (the event's start and end, the planning hours
 * in between).
 */
function freeTime(day: ScheduleView["days"][number]) {
  const lo = day.planStart;
  const hi = day.planEnd;
  const spans: { kind: "item" | "lunch"; item?: Item; span: [number, number] }[] = [
    ...day.items.filter((i) => !i.allDay).map((item) => ({ kind: "item" as const, item, span: itemMinutes(item) })),
    ...(day.lunch ? [{ kind: "lunch" as const, span: LUNCH }] : []),
  ].sort((a, b) => a.span[0] - b.span[0]);
  const rows: ({ kind: "item"; item: Item } | { kind: "lunch" } | { kind: "free"; start: number; end: number })[] = [];
  let cursor = lo;
  let free = 0;
  for (const s of spans) {
    if (s.span[0] - cursor >= 60) rows.push({ kind: "free", start: cursor, end: s.span[0] });
    if (s.span[0] > cursor) free += Math.max(0, Math.min(s.span[0], hi) - Math.min(cursor, hi));
    rows.push(s.kind === "item" ? { kind: "item", item: s.item! } : { kind: "lunch" });
    cursor = Math.max(cursor, s.span[1]);
  }
  if (hi - cursor >= 60) rows.push({ kind: "free", start: cursor, end: hi });
  if (hi > cursor) free += hi - cursor;
  return { rows, free: Math.max(free, 0) };
}

/** "Free · 2h 30m" between things on the schedule. */
function FreeRow({ start, end }: { start: number; end: number }) {
  return (
    <li className="grid gap-x-4 px-4 py-1.5 text-xs text-muted sm:grid-cols-[9rem_minmax(0,1fr)]">
      <span className="tabular-nums">
        {formatClock(start)} – {formatClock(end)}
      </span>
      <span>Free · {formatDuration(end - start)}</span>
    </li>
  );
}

type View = "list" | "type" | "calendar";

const KIND_GROUPS: Record<ItemKind, string> = { activity: "Activities", travel: "Travel and bookings", meal: "Meals" };
/** Calendar block colors by type. */
const KIND_BLOCK: Record<ItemKind, string> = {
  activity: "border-accent bg-accent/15",
  travel: "border-travel bg-travel/15",
  meal: "border-meal bg-meal/15",
};
const KIND_TEXT: Record<ItemKind, string> = { activity: "text-accent", travel: "text-travel", meal: "text-meal" };
const KIND_DOT: Record<ItemKind, string> = { activity: "bg-accent", travel: "bg-travel", meal: "bg-meal" };

function KindDot({ kind }: { kind: ItemKind }) {
  return <span aria-hidden="true" className={cx("inline-block h-2 w-2 rounded-full", KIND_DOT[kind])} />;
}

/** "Travel" or "Meal" beside an item's name; activities, the usual kind, go unlabeled. */
function KindTag({ kind }: { kind: ItemKind }) {
  return (
    <span className={cx("inline-flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide", KIND_TEXT[kind])}>
      <KindDot kind={kind} />
      {kind === "travel" ? "Travel" : ITEM_KIND_LABELS[kind]}
    </span>
  );
}

/** The 12:30–1:30 hour the organizer keeps free. */
function LunchRow() {
  return (
    <li className="grid gap-x-4 px-4 py-1.5 text-xs text-muted sm:grid-cols-[9rem_minmax(0,1fr)]">
      <span className="tabular-nums">
        {formatClock(LUNCH[0])} – {formatClock(LUNCH[1])}
      </span>
      <span>Lunch, kept free</span>
    </li>
  );
}

/**
 * The schedule at a glance: what it costs, clashes, suggestions waiting, how
 * many of them would fit, and how planning is set up (which the organizer
 * can change).
 */
function SummaryLine({ schedule, onSettings }: { schedule: ScheduleView; onSettings?: () => void }) {
  const { cost, overlapCount, suggestions, fits, settings, days } = schedule;
  const pill = "rounded-full px-2.5 py-0.5 text-xs font-medium";
  const planning = [
    days.length > 1 ? `${days.length} days, ${formatClock(settings.dayStart)}–${formatClock(settings.dayEnd)}` : null,
    settings.buffer ? `${formatDuration(settings.buffer)} between things` : "no gaps between things",
    settings.protectLunch ? "lunch kept free" : null,
  ]
    .filter(Boolean)
    .join(" · ");
  if (!cost && !overlapCount && !suggestions.length && !onSettings) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {cost ? (
        <span className={cx(pill, "bg-accent/15 text-fg")} title={`For the ${cost.priced} items on the schedule with a cost`}>
          {cost.label}
        </span>
      ) : null}
      {overlapCount ? <span className={cx(pill, "bg-danger/15 text-danger")}>{overlapCount} overlap</span> : null}
      {suggestions.length ? (
        <a href="#suggestions" className={cx(pill, "bg-surface-2 text-fg hover:underline")}>
          {suggestions.length} {suggestions.length === 1 ? "suggestion" : "suggestions"} waiting
        </a>
      ) : null}
      {fits ? (
        <span className={cx(pill, fits.placed === fits.total ? "bg-accent/15 text-fg" : "bg-surface-2 text-muted")}>
          {fits.placed} of {fits.total} would fit
        </span>
      ) : null}
      {onSettings ? (
        <button type="button" onClick={onSettings} className={cx(pill, "bg-surface-2 text-muted hover:text-fg")}>
          {planning} · Change
        </button>
      ) : null}
    </div>
  );
}

/** Times as the settings form shows them: 480 → "08:00". */
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** The organizer's planning settings: a full day's hours, the gap between things, lunch. */
function PlanSettingsForm({
  eventId,
  settings,
  multiDay,
  onDone,
}: {
  eventId: string;
  settings: ScheduleView["settings"];
  multiDay: boolean;
  onDone: () => void;
}) {
  const trpc = useTRPC();
  const router = useRouter();
  const [values, setValues] = useState({
    dayStart: hhmm(settings.dayStart),
    dayEnd: hhmm(settings.dayEnd === 1440 ? 1439 : settings.dayEnd),
    buffer: settings.buffer,
    protectLunch: settings.protectLunch,
  });
  const save = useMutation(
    trpc.schedule.setSettings.mutationOptions({
      onSuccess: () => {
        onDone();
        router.refresh();
      },
    }),
  );
  const errors = fieldErrors(save.error);

  return (
    <form
      className="space-y-4 rounded-lg border border-line bg-surface p-4 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({
          eventId,
          dayStart: toMinutes(values.dayStart),
          dayEnd: toMinutes(values.dayEnd),
          buffer: values.buffer,
          protectLunch: values.protectLunch,
        });
      }}
    >
      <div>
        <p className="font-medium">Planning settings</p>
        <p className="text-xs text-muted">
          Used for proposed times and free time.{" "}
          {multiDay ? "The first and last days follow the event's own start and end; these hours are for the days in between." : null}
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        {multiDay ? (
          <>
            <Field label="Days start" error={errors.dayStart}>
              <TimeInput value={values.dayStart} onChange={(dayStart) => setValues((v) => ({ ...v, dayStart }))} required />
            </Field>
            <Field label="Days end" error={errors.dayEnd}>
              <TimeInput value={values.dayEnd} onChange={(dayEnd) => setValues((v) => ({ ...v, dayEnd }))} required />
            </Field>
          </>
        ) : null}
        <Field label="Between things" error={errors.buffer}>
          <Select value={values.buffer} onChange={(e) => setValues((v) => ({ ...v, buffer: Number(e.target.value) }))}>
            {BUFFER_OPTIONS.map((b) => (
              <option key={b} value={b}>
                {b === 0 ? "No gap" : formatDuration(b)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={values.protectLunch} onChange={(e) => setValues((v) => ({ ...v, protectLunch: e.target.checked }))} />
        Keep lunch free, 12:30–1:30, on days with room for it
      </label>
      {save.error && !Object.keys(errors).length ? <p className="text-danger">{errorMessage(save.error)}</p> : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button pending={save.isPending} type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save"}
        </Button>
      </div>
    </form>
  );
}
