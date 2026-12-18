"use client";

import { formatTimeInput, parseTimeInput, timeOptions } from "@cs/core";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { cx, Input } from "./ui";

const COARSE = "(pointer: coarse)";

/** True on touch screens, where the phone's own time picker is easier than typing. */
function useCoarsePointer(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = matchMedia(COARSE);
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => matchMedia(COARSE).matches,
    () => false,
  );
}

interface TimeInputProps {
  /** "HH:MM" (24-hour), or "" for none. */
  value: string;
  /** Called with "HH:MM", or "" while the text is blank or can't be read. */
  onChange: (value: string) => void;
  required?: boolean;
  /** Minutes between suggestions. */
  step?: number;
}

/**
 * A time field. On touch screens it's the phone's own picker; elsewhere it's a
 * text field that reads times however they're typed ("9", "930p", "16:16"),
 * shows what it understood, and suggests times to pick from.
 */
export function TimeInput(props: TimeInputProps) {
  const touch = useCoarsePointer();
  if (touch) {
    return (
      <Input
        type="time"
        step={(props.step ?? 15) * 60}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        required={props.required}
      />
    );
  }
  return <TypedTime {...props} />;
}

function TypedTime({ value, onChange, required, step = 15 }: TimeInputProps) {
  const id = useId();
  const listId = `${id}-list`;
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const options = useMemo(() => timeOptions(step), [step]);

  const [text, setText] = useState(() => (value ? formatTimeInput(value) : ""));
  const [focused, setFocused] = useState(false);
  const [open, setOpen] = useState(false);
  /** The suggestion picked with the arrow keys, if any. */
  const [active, setActive] = useState<number | null>(null);

  // Follow changes made from outside (a reset, a different item), but not the
  // ones this field reported itself, so half-typed text isn't replaced.
  const [lastValue, setLastValue] = useState(value);
  if (value !== lastValue) {
    setLastValue(value);
    if ((parseTimeInput(text) ?? "") !== value) setText(value ? formatTimeInput(value) : "");
  }

  const parsed = parseTimeInput(text);
  const invalid = text.trim() !== "" && parsed === null;
  // The suggestion at or just after what's typed (or the current value, or 9 AM).
  const anchor = parsed ?? (value || "09:00");
  const nearest = Math.max(
    0,
    options.findIndex((t) => t >= anchor),
  );
  const highlighted = active ?? (parsed ? nearest : null);

  useEffect(() => {
    inputRef.current?.setCustomValidity(invalid ? "Type a time like 9am, 1:30pm or 16:00" : "");
  }, [invalid]);

  // Keep the highlighted suggestion (or the nearest one) in view, centred.
  const scrollTo = active ?? nearest;
  useEffect(() => {
    const list = listRef.current;
    const item = list?.querySelector<HTMLElement>(`[data-index="${scrollTo}"]`);
    if (!list || !item) return;
    list.scrollTop = item.offsetTop - list.clientHeight / 2 + item.offsetHeight / 2;
  }, [open, scrollTo]);

  function pick(time: string) {
    onChange(time);
    setText(formatTimeInput(time));
    setActive(null);
    setOpen(false);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      // The first press lands on the nearest suggestion; later ones move from there.
      const next = active === null ? nearest : active + (e.key === "ArrowDown" ? 1 : -1);
      setActive(Math.min(options.length - 1, Math.max(0, next)));
    } else if (e.key === "Enter" && open) {
      // Enter chooses; a second Enter (list closed) submits the form as usual.
      e.preventDefault();
      if (active !== null) pick(options[active]!);
      else {
        if (parsed) setText(formatTimeInput(parsed));
        setOpen(false);
      }
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation(); // close the list, not a dialog around it
      setOpen(false);
      setActive(null);
    }
  }

  const preview = focused && parsed && text.trim() !== formatTimeInput(parsed) ? formatTimeInput(parsed) : null;

  return (
    <div className="relative">
      <Input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={active !== null ? `${id}-${active}` : undefined}
        aria-invalid={invalid && !focused ? true : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder="9am, 1:30pm, 16:00"
        required={required}
        value={text}
        className={cx(preview && "pr-24", invalid && !focused && "border-danger")}
        onChange={(e) => {
          setText(e.target.value);
          setActive(null);
          setOpen(true);
          onChange(parseTimeInput(e.target.value) ?? "");
        }}
        onFocus={() => {
          setFocused(true);
          setOpen(true);
        }}
        onBlur={() => {
          setFocused(false);
          setOpen(false);
          setActive(null);
          if (parsed) setText(formatTimeInput(parsed));
        }}
        onKeyDown={onKeyDown}
      />
      {preview ? (
        <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted">
          {preview}
        </span>
      ) : null}
      {invalid && !focused ? (
        <span className="mt-1 block text-xs text-danger">Couldn&apos;t read that time. Try 9am, 1:30pm or 16:00.</span>
      ) : null}
      <ul
        ref={listRef}
        id={listId}
        role="listbox"
        hidden={!open}
        className="absolute inset-x-0 top-full z-20 mt-1 max-h-56 overflow-y-auto rounded-lg border border-line bg-surface py-1 shadow-lg"
      >
        {options.map((t, i) => (
          <li
            key={t}
            id={`${id}-${i}`}
            data-index={i}
            role="option"
            aria-selected={i === highlighted}
            className={cx("cursor-pointer px-3 py-1.5 text-sm", i === highlighted ? "bg-accent text-accent-fg" : "hover:bg-surface-2")}
            // mousedown, not click: keeps focus in the field so blur doesn't close the list first.
            onMouseDown={(e) => {
              e.preventDefault();
              pick(t);
            }}
          >
            {formatTimeInput(t)}
          </li>
        ))}
      </ul>
    </div>
  );
}
