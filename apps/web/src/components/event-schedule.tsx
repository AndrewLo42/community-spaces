"use client";

import type { ScheduleView } from "@cs/api";
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { errorMessage, fieldErrors } from "@/lib/errors";
import { mapHref } from "@/lib/map";
import { useTRPC } from "@/trpc/client";
import { Button, Field, Input, Select, Textarea, cx } from "./ui";

type Item = ScheduleView["outside"][number];
type ItemValues = { title: string; date: string; startTime: string; endTime: string; location: string; link: string; notes: string };

/**
 * What happens when, inside an event: one list for an evening, a day at a
 * time for a trip. Whoever manages the event adds and edits it here.
 */
export function EventSchedule({ eventId, schedule, timeZoneLabel }: { eventId: string; schedule: ScheduleView; timeZoneLabel: string }) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const { days, outside, canEdit } = schedule;
  const total = days.reduce((n, d) => n + d.items.length, 0) + outside.length;
  const multiDay = days.length > 1;
  if (total === 0 && !canEdit) return null;

  const row = (item: Item) =>
    editing === item.id ? (
      <li key={item.id}>
        <ItemForm eventId={eventId} days={days} item={item} onDone={() => setEditing(null)} />
      </li>
    ) : (
      <ItemRow key={item.id} item={item} canEdit={canEdit} onEdit={() => setEditing(item.id)} />
    );

  return (
    <section aria-labelledby="schedule-title" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="schedule-title" className="text-xs font-medium uppercase tracking-wide text-muted">
          Schedule{total ? ` · ${total}` : ""}
        </h2>
        {total ? <p className="text-xs text-muted">Times are {timeZoneLabel}</p> : null}
      </div>

      {total === 0 ? (
        <p className="rounded-lg border border-dashed border-line px-4 py-3 text-sm text-muted">
          {multiDay
            ? "Lay out each day: travel, meals, activities. Everyone coming sees it here, under one RSVP."
            : "Add the running order: when people arrive, what happens when. Everyone coming sees it here."}
        </p>
      ) : null}

      {schedule.placesHidden ? (
        <p className="text-xs text-muted">The organizer shares the places with people who are coming.</p>
      ) : null}

      {days.map((day) =>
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
      )}

      {outside.length ? (
        <div className="space-y-1.5">
          <h3 className="text-sm font-semibold text-danger">Outside the event's dates</h3>
          <p className="text-xs text-muted">The event moved. Move these to one of its days, or remove them.</p>
          <ul className="divide-y divide-line rounded-lg border border-danger/40 bg-surface">{outside.map(row)}</ul>
        </div>
      ) : null}

      {canEdit ? (
        adding ? (
          <ItemForm eventId={eventId} days={days} onDone={() => setAdding(false)} />
        ) : (
          <Button variant="secondary" onClick={() => setAdding(true)}>
            Add to schedule
          </Button>
        )
      ) : null}
    </section>
  );
}

function ItemRow({ item, canEdit, onEdit }: { item: Item; canEdit: boolean; onEdit: () => void }) {
  const trpc = useTRPC();
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const remove = useMutation(trpc.schedule.remove.mutationOptions({ onSuccess: () => router.refresh() }));
  const map = mapHref(item.location);

  return (
    <li className="grid gap-x-4 gap-y-1 px-4 py-3 text-sm sm:grid-cols-[9rem_minmax(0,1fr)_auto]">
      <span className="tabular-nums text-muted">{item.timeLabel}</span>
      <div className="min-w-0 space-y-0.5">
        <p className="font-medium">{item.title}</p>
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
        {remove.error ? <p className="text-danger">{errorMessage(remove.error)}</p> : null}
      </div>
      {canEdit ? (
        <div className="flex items-start gap-1">
          {confirming ? (
            <>
              <Button variant="secondary" disabled={remove.isPending} onClick={() => remove.mutate({ itemId: item.id })}>
                Remove
              </Button>
              <Button variant="ghost" onClick={() => setConfirming(false)}>
                Keep
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" onClick={onEdit}>
                Edit
              </Button>
              <Button variant="ghost" onClick={() => setConfirming(true)}>
                Remove
              </Button>
            </>
          )}
        </div>
      ) : null}
    </li>
  );
}

function ItemForm({
  eventId,
  days,
  item,
  onDone,
}: {
  eventId: string;
  days: ScheduleView["days"];
  item?: Item;
  onDone: () => void;
}) {
  const trpc = useTRPC();
  const router = useRouter();
  const onSuccess = () => {
    onDone();
    router.refresh();
  };
  const add = useMutation(trpc.schedule.add.mutationOptions({ onSuccess }));
  const update = useMutation(trpc.schedule.update.mutationOptions({ onSuccess }));
  const mutation = item ? update : add;
  const errors = fieldErrors(mutation.error);
  const [values, setValues] = useState<ItemValues>(
    item
      ? { title: item.title, date: item.date, startTime: item.startTime, endTime: item.endTime, location: item.location, link: item.link, notes: item.notes }
      : { title: "", date: days[0]?.date ?? "", startTime: "", endTime: "", location: "", link: "", notes: "" },
  );
  const set = (key: keyof ItemValues) => (e: { target: { value: string } }) => setValues((v) => ({ ...v, [key]: e.target.value }));
  // An item left outside the event's dates gets moved onto one of them.
  const dayKnown = days.some((d) => d.date === values.date);

  return (
    <form
      className="space-y-4 rounded-lg border border-line bg-surface p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (item) update.mutate({ itemId: item.id, ...values });
        else add.mutate({ eventId, ...values });
      }}
    >
      <Field label="What" error={errors.title}>
        <Input value={values.title} onChange={set("title")} placeholder="Dinner, Hike to the falls, Doors open…" required maxLength={120} autoFocus />
      </Field>
      <div className={cx("grid gap-4", days.length > 1 ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
        {days.length > 1 || !dayKnown ? (
          <Field label="Day" error={errors.date}>
            <Select value={dayKnown ? values.date : ""} onChange={set("date")} required>
              {dayKnown ? null : <option value="">Pick a day</option>}
              {days.map((d) => (
                <option key={d.date} value={d.date}>
                  {d.label}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        <Field label="Starts" error={errors.startTime}>
          <Input type="time" value={values.startTime} onChange={set("startTime")} required />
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
      <Field label="Notes (optional)" error={errors.notes}>
        <Textarea value={values.notes} onChange={set("notes")} placeholder="What to bring, who's driving, booking details…" maxLength={1000} />
      </Field>
      {mutation.error && !Object.keys(errors).length ? <p className="text-sm text-danger">{errorMessage(mutation.error)}</p> : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Saving…" : item ? "Save" : "Add"}
        </Button>
      </div>
    </form>
  );
}
