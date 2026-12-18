"use client";

import { formatDateInput, monthGrid, parseDateInput } from "@cs/core";
import { useEffect, useId, useRef, useState } from "react";
import { cx, Input } from "./ui";
import { useCoarsePointer } from "./use-coarse-pointer";

interface DateInputProps {
  /** "YYYY-MM-DD", or "" for none. */
  value: string;
  /** Called with "YYYY-MM-DD", or "" while the text is blank or can't be read. */
  onChange: (value: string) => void;
  required?: boolean;
  /** Earliest date allowed, "YYYY-MM-DD". */
  min?: string;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const shortDate = (d: string) => formatDateInput(d).replace(/^\w+, /, ""); // "Dec 25, 2026"
const localToday = () => new Date().toLocaleDateString("en-CA");

/**
 * A date field. On touch screens it's the phone's own picker; elsewhere it's a
 * text field that reads dates however they're typed ("122526", "12/25", "dec 25",
 * "sat"), shows what it understood, asks when digits could mean two dates, and
 * has a calendar to pick from.
 */
export function DateInput(props: DateInputProps) {
  const touch = useCoarsePointer();
  if (touch) {
    return (
      <Input type="date" value={props.value} min={props.min} required={props.required} onChange={(e) => props.onChange(e.target.value)} />
    );
  }
  return <TypedDate {...props} />;
}

function TypedDate({ value, onChange, required, min }: DateInputProps) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(() => (value ? formatDateInput(value) : ""));
  const [focused, setFocused] = useState(false);
  const [open, setOpen] = useState(false);

  const today = localToday();
  const guess = parseDateInput(text, today);
  const parsed = guess && "date" in guess ? guess.date : null;
  const choices = guess && "choices" in guess ? guess.choices : null;

  // Follow changes made from outside (the end date following the start), but
  // never while someone is typing here: a blank end date falls back to the
  // start date, which would otherwise replace half-typed text.
  const [lastValue, setLastValue] = useState(value);
  if (value !== lastValue) {
    setLastValue(value);
    if (!focused && (parsed ?? "") !== value) setText(value ? formatDateInput(value) : "");
  }

  // The month the calendar shows: follows what's typed until the arrows move it.
  const anchor = parsed ?? (value || (min && min > today ? min : today));
  const [view, setView] = useState(anchor.slice(0, 7));
  const [lastAnchor, setLastAnchor] = useState(anchor);
  if (anchor !== lastAnchor) {
    setLastAnchor(anchor);
    setView(anchor.slice(0, 7));
  }
  const [viewYear, viewMonth] = view.split("-").map(Number) as [number, number];
  const moveView = (by: number) => {
    const d = new Date(Date.UTC(viewYear, viewMonth - 1 + by, 1));
    setView(d.toISOString().slice(0, 7));
  };

  const tooEarly = parsed !== null && min !== undefined && parsed < min;
  const problem = !text.trim()
    ? null
    : choices
      ? "Which date did you mean?"
      : !parsed
        ? "Couldn't read that date. Try 12/25, 122526 or Dec 25."
        : tooEarly
          ? `Pick ${shortDate(min!)} or later.`
          : null;

  useEffect(() => {
    inputRef.current?.setCustomValidity(problem ?? "");
  }, [problem]);

  function pick(date: string) {
    onChange(date);
    setText(formatDateInput(date));
    setOpen(false);
  }

  const preview = focused && parsed && !tooEarly && text.trim() !== formatDateInput(parsed) ? formatDateInput(parsed) : null;
  const selected = parsed ?? value;
  // Keep focus in the field when clicking the calendar or a choice.
  const keepFocus = (e: React.MouseEvent) => e.preventDefault();

  return (
    <div>
      <div className="relative">
        <Input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={`${id}-calendar`}
          aria-invalid={problem && !focused && !choices ? true : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder="12/25, 122526, Dec 25"
          required={required}
          value={text}
          className={cx(preview && "pr-40", problem && !focused && !choices && "border-danger")}
          onChange={(e) => {
            const next = e.target.value;
            setText(next);
            setOpen(true);
            const g = parseDateInput(next, today);
            onChange(g && "date" in g ? g.date : "");
          }}
          onFocus={() => {
            setFocused(true);
            setOpen(true);
          }}
          onClick={() => setOpen(true)}
          onBlur={() => {
            setFocused(false);
            setOpen(false);
            if (parsed) setText(formatDateInput(parsed));
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && open) {
              // Enter tidies the text and closes the calendar; a second Enter submits.
              e.preventDefault();
              if (parsed) setText(formatDateInput(parsed));
              setOpen(false);
            } else if (e.key === "Escape" && open) {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
            }
          }}
        />
        {preview ? (
          <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted">
            {preview}
          </span>
        ) : null}

        <div
          id={`${id}-calendar`}
          role="dialog"
          aria-label="Calendar"
          hidden={!open}
          onMouseDown={keepFocus}
          className="absolute left-0 top-full mt-1 z-20 w-72 rounded-lg border border-line bg-surface p-3 shadow-lg"
        >
          {choices ? <Choices choices={choices} onPick={pick} className="mb-3 border-b border-line pb-3" /> : null}
          <div className="mb-2 flex items-center justify-between">
            <button type="button" aria-label="Previous month" className="rounded-md px-2 py-1 text-muted hover:bg-surface-2 hover:text-fg" onClick={() => moveView(-1)}>
              ‹
            </button>
            <span className="text-sm font-medium">
              {MONTHS[viewMonth - 1]} {viewYear}
            </span>
            <button type="button" aria-label="Next month" className="rounded-md px-2 py-1 text-muted hover:bg-surface-2 hover:text-fg" onClick={() => moveView(1)}>
              ›
            </button>
          </div>
          <div className="grid grid-cols-7 text-center text-xs text-muted">
            {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => (
              <span key={i} className="py-1">
                {d}
              </span>
            ))}
          </div>
          {monthGrid(viewYear, viewMonth).map((week, w) => (
            <div key={w} className="grid grid-cols-7 text-center text-sm">
              {week.map((d, i) =>
                d ? (
                  <button
                    key={d}
                    type="button"
                    disabled={min !== undefined && d < min}
                    aria-label={formatDateInput(d)}
                    aria-pressed={d === selected}
                    className={cx(
                      "m-0.5 rounded-md py-1 tabular-nums disabled:text-muted/40",
                      d === selected ? "bg-accent text-accent-fg" : "hover:bg-surface-2",
                      d === today && d !== selected && "font-semibold text-accent",
                    )}
                    onClick={() => pick(d)}
                  >
                    {Number(d.slice(8))}
                  </button>
                ) : (
                  <span key={i} />
                ),
              )}
            </div>
          ))}
        </div>
      </div>

      {choices && !open ? (
        <Choices choices={choices} onPick={pick} className="mt-1.5" />
      ) : problem && !focused ? (
        <span className="mt-1 block text-xs text-danger">{problem}</span>
      ) : null}
    </div>
  );
}

/** "Did you mean Jan 3, 2027 or Oct 3, 2027?" for digits that fit two dates. */
function Choices({ choices, onPick, className }: { choices: [string, string]; onPick: (date: string) => void; className?: string }) {
  return (
    <span className={cx("flex flex-wrap items-center gap-2 text-xs", className)}>
      <span className="text-muted">Did you mean</span>
      {choices.map((d, i) => (
        <span key={d} className="contents">
          {i ? <span className="text-muted">or</span> : null}
          <button
            type="button"
            className="rounded-md border border-line bg-surface px-2 py-1 font-medium hover:bg-surface-2"
            // Keep focus in the field until the click picks the date.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(d)}
          >
            {shortDate(d)}
          </button>
        </span>
      ))}
    </span>
  );
}
