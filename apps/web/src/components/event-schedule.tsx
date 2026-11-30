"use client";

import type { ScheduleView } from "@cs/api";
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { errorMessage, fieldErrors } from "@/lib/errors";
import { mapHref } from "@/lib/map";
import { useTRPC } from "@/trpc/client";
import { Button, Field, Input, Select, Textarea, cx } from "./ui";

type Item = ScheduleView["suggestions"][number];
type ItemValues = { title: string; date: string; startTime: string; endTime: string; location: string; link: string; notes: string };
type FormMode = { kind: "add" } | { kind: "suggest" } | { kind: "edit"; item: Item } | { kind: "accept"; item: Item };

const votes = (n: number) => `${n} ${n === 1 ? "vote" : "votes"}`;

/**
 * What happens when, inside an event: one list for an evening, a day at a
 * time for a trip. Whoever manages the event edits it and decides on
 * suggestions; members and people coming suggest things and vote on them.
 */
export function EventSchedule({ eventId, schedule, timeZoneLabel }: { eventId: string; schedule: ScheduleView; timeZoneLabel: string }) {
  const [form, setForm] = useState<FormMode | null>(null);
  const { days, outside, suggestions, declined, canEdit, canSuggest } = schedule;
  const total = days.reduce((n, d) => n + d.items.length, 0) + outside.length;
  const multiDay = days.length > 1;
  if (total === 0 && suggestions.length === 0 && !canEdit && !canSuggest) return null;

  const close = () => setForm(null);
  const editingId = form && (form.kind === "edit" || form.kind === "accept") ? form.item.id : null;
  const formFor = (item: Item) =>
    editingId === item.id && form ? (
      <li key={item.id} className="p-2">
        <ItemForm eventId={eventId} days={days} mode={form} onDone={close} />
      </li>
    ) : null;
  const row = (item: Item) => formFor(item) ?? <ItemRow key={item.id} item={item} canEdit={canEdit} onEdit={() => setForm({ kind: "edit", item })} />;

  return (
    <section aria-labelledby="schedule-title" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="schedule-title" className="text-xs font-medium uppercase tracking-wide text-muted">
          Schedule{total ? ` · ${total}` : ""}
        </h2>
        {total || suggestions.length ? <p className="text-xs text-muted">Times are {timeZoneLabel}</p> : null}
      </div>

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

      {total
        ? days.map((day) =>
            day.items.length === 0 && !multiDay ? null : (
              <div key={day.date} className="space-y-1.5">
                {multiDay ? <h3 className="text-sm font-semibold">{day.label}</h3> : null}
                {day.items.length ? (
                  <ul className="divide-y divide-line rounded-lg border border-line bg-surface">{day.items.map(row)}</ul>
                ) : (
                  <p className="text-sm text-muted">Nothing planned yet.</p>
                )}
              </div>
            ),
          )
        : null}

      {outside.length ? (
        <div className="space-y-1.5">
          <h3 className="text-sm font-semibold text-danger">Outside the event's dates</h3>
          <p className="text-xs text-muted">The event moved. Move these to one of its days, or remove them.</p>
          <ul className="divide-y divide-line rounded-lg border border-danger/40 bg-surface">{outside.map(row)}</ul>
        </div>
      ) : null}

      {form?.kind === "add" || form?.kind === "suggest" ? (
        <ItemForm eventId={eventId} days={days} mode={form} onDone={close} />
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
            <h3 className="text-sm font-semibold">Suggestions · {suggestions.length}</h3>
            <p className="text-xs text-muted">
              {canEdit
                ? "Votes show what people want. Add one to the schedule to settle its time, or decline it."
                : canSuggest
                  ? "Vote for the ones you'd go to. The organizer decides what goes on the schedule."
                  : "The organizer decides what goes on the schedule."}
            </p>
          </div>
          <ul className="space-y-2">
            {suggestions.map(
              (s) =>
                formFor(s) ?? (
                  <SuggestionCard key={s.id} item={s} canEdit={canEdit} canVote={canSuggest} onAccept={() => setForm({ kind: "accept", item: s })} />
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

function ItemRow({ item, canEdit, onEdit }: { item: Item; canEdit: boolean; onEdit: () => void }) {
  const trpc = useTRPC();
  const router = useRouter();
  const remove = useMutation(trpc.schedule.remove.mutationOptions({ onSuccess: () => router.refresh() }));

  return (
    <li className="grid gap-x-4 gap-y-1 px-4 py-3 text-sm sm:grid-cols-[9rem_minmax(0,1fr)_auto]">
      <span className="tabular-nums text-muted">{item.timeLabel}</span>
      <div className="min-w-0 space-y-0.5">
        <p className="font-medium">{item.title}</p>
        <ItemDetails item={item} />
        {remove.error ? <p className="text-danger">{errorMessage(remove.error)}</p> : null}
      </div>
      {canEdit ? (
        <div className="flex items-start gap-1">
          <Button variant="ghost" onClick={onEdit}>
            Edit
          </Button>
          <ConfirmButton label="Remove" confirmLabel="Remove" pending={remove.isPending} onConfirm={() => remove.mutate({ itemId: item.id })} />
        </div>
      ) : null}
    </li>
  );
}

function SuggestionCard({ item, canEdit, canVote, onAccept }: { item: Item; canEdit: boolean; canVote: boolean; onAccept: () => void }) {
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
              <ConfirmButton label="Withdraw" confirmLabel="Withdraw it" pending={withdraw.isPending} onConfirm={() => withdraw.mutate({ itemId: item.id })} />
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
} as const;

function ItemForm({ eventId, days, mode, onDone }: { eventId: string; days: ScheduleView["days"]; mode: FormMode; onDone: () => void }) {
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
  const mutation = { add, edit: update, accept, suggest }[mode.kind];
  const errors = fieldErrors(mutation.error);
  const suggesting = mode.kind === "suggest";
  const item = mode.kind === "edit" || mode.kind === "accept" ? mode.item : null;

  const [values, setValues] = useState<ItemValues>(
    item
      ? { title: item.title, date: item.date, startTime: item.startTime, endTime: item.endTime, location: item.location, link: item.link, notes: item.notes }
      : { title: "", date: suggesting || days.length > 1 ? "" : (days[0]?.date ?? ""), startTime: "", endTime: "", location: "", link: "", notes: "" },
  );
  const set = (key: keyof ItemValues) => (e: { target: { value: string } }) => setValues((v) => ({ ...v, [key]: e.target.value }));
  const dayKnown = days.some((d) => d.date === values.date);
  // A suggestion can leave the day open; anything on the schedule needs one of the event's days.
  const showDay = suggesting || days.length > 1 || !dayKnown;

  function submit() {
    if (mode.kind === "add") add.mutate({ eventId, ...values });
    else if (mode.kind === "suggest") suggest.mutate({ eventId, ...values });
    else if (mode.kind === "edit") update.mutate({ itemId: mode.item.id, ...values });
    else accept.mutate({ itemId: mode.item.id, ...values });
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
        <p className="text-sm text-muted">The organizer sees it, everyone can vote on it, and the organizer decides what goes on the schedule.</p>
      ) : null}
      <Field label={suggesting ? "Your idea" : "What"} error={errors.title}>
        <Input value={values.title} onChange={set("title")} placeholder="Dinner, Hike to the falls, Doors open…" required maxLength={120} autoFocus />
      </Field>
      <div className={cx("grid gap-4", showDay ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
        {showDay ? (
          <Field label={suggesting ? "Day (optional)" : "Day"} error={errors.date}>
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
        <Field label={suggesting ? "Starts (optional)" : "Starts"} error={errors.startTime}>
          <Input type="time" value={values.startTime} onChange={set("startTime")} required={!suggesting} />
        </Field>
        <Field label="Ends (optional)" error={errors.endTime}>
          <Input type="time" value={values.endTime} onChange={set("endTime")} />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Where (optional)" error={errors.location}>
          <Input value={values.location} onChange={set("location")} maxLength={200} />
        </Field>
        <Field label="Link (optional)" hint="Tickets, a menu, a map." error={errors.link}>
          <Input type="url" value={values.link} onChange={set("link")} placeholder="https://" maxLength={500} />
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
      {mutation.error && !Object.keys(errors).length ? <p className="text-sm text-danger">{errorMessage(mutation.error)}</p> : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? FORM_TEXT[mode.kind].pending : FORM_TEXT[mode.kind].submit}
        </Button>
      </div>
    </form>
  );
}
