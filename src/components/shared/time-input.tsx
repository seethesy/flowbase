import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type ComponentProps, type FocusEvent, type KeyboardEvent } from "react";
import { X } from "lucide-react";
import { T } from "../../app/copy";
import { badTimePart, joinTime, minuteSuggestions, parseTimeText, splitTime, type TimeParts } from "../../../shared/time";
import { useBusinessSettings } from "../../services/settings";

type TimeProps = Omit<ComponentProps<"input">, "type" | "value" | "onChange" | "onBlur"> & {
  value?: string | null;
  onChange?: (event: ChangeEvent<HTMLInputElement>) => void;
  // Runs when focus leaves the whole time (hour, minute and AM/PM), not each box.
  onBlur?: () => void;
  // One compact group (narrower boxes, a small × inside the group to
  // clear it, shown whenever the time has a value, even a required one).
  compact?: boolean;
  // Minutes between the suggested times, for a field with a step of its own;
  // the business's interval otherwise.
  interval?: number;
  // `disabled` only while the value saves: Clear keeps its place, so nothing
  // moves under a finger that is pressing something else.
  saving?: boolean;
};

const HOURS = Array.from({ length: 12 }, (_, index) => String(index + 1));

// A time with a missing or wrong part blocks Save. Returns true
// (and focuses the first missing part, showing its message) when root holds one.
export function focusInvalidTime(root: ParentNode = document): boolean {
  const time = root.querySelector<HTMLElement>('.time-input[data-invalid="true"]');
  if (!time) return false;
  time.dispatchEvent(new CustomEvent("time-input-check"));
  time.querySelector<HTMLElement>("[data-missing]")?.focus();
  return true;
}

// Every form (most skip the browser's own validation) stops at an incomplete
// time before its own submit handler runs.
if (typeof document !== "undefined" && !(globalThis as { __timeInputGuard?: boolean }).__timeInputGuard) {
  (globalThis as { __timeInputGuard?: boolean }).__timeInputGuard = true;
  document.addEventListener("submit", (event) => {
    if (event.target instanceof HTMLFormElement && focusInvalidTime(event.target)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
}

function emit(onChange: TimeProps["onChange"], value: string) {
  onChange?.({ target: { value }, currentTarget: { value } } as ChangeEvent<HTMLInputElement>);
}

// An hour box (1-12, a short list), a colon, a minute box (any
// minute 00-59; suggests the business's interval) and an AM | PM
// toggle. Typing works without the mouse: "7", Tab, "30", Tab, "P" ("A" or
// "P" picks AM or PM from any part). Pasting "7:30 PM" into the hour box fills
// all three. The parent still receives the stored HH:mm value; a time with a
// missing or wrong part keeps its last good value, says what is missing and
// blocks Save (focusInvalidTime). An empty time shows "--" and clears it.
export function TimeInput({ value = "", onChange, onBlur, onKeyDown, "aria-label": label = "Time", disabled, required, className, id, compact = false, interval: step, saving = false }: TimeProps) {
  const [parts, setParts] = useState<TimeParts>(() => splitTime(value));
  const [checked, setChecked] = useState(false);
  const within = useRef(false);
  const root = useRef<HTMLSpanElement>(null);
  const businessInterval = useBusinessSettings().defaults.timeIntervalMinutes;
  const interval = step ?? businessInterval;
  const minutes = useMemo(() => minuteSuggestions(interval), [interval]);
  const listId = useId();
  // A new value from outside (a reset, another field's change) shows unless
  // the person is typing here.
  useEffect(() => {
    if (!within.current) {
      setParts(splitTime(value));
      setChecked(false);
    }
  }, [value]);
  useEffect(() => {
    const element = root.current;
    const check = () => setChecked(true);
    element?.addEventListener("time-input-check", check);
    return () => element?.removeEventListener("time-input-check", check);
  }, []);

  const joined = joinTime(parts);
  const bad = badTimePart(parts);
  const missing = joined !== null ? null
    : bad ?? (!parts.hour.trim() ? "hour" : !parts.minute.trim() ? "minute" : "period");
  const showError = Boolean(missing) && (checked || bad !== null);

  const update = (next: TimeParts) => {
    setParts(next);
    const stored = joinTime(next);
    if (stored !== null && stored !== (value ?? "")) emit(onChange, stored);
  };
  const keys = (event: KeyboardEvent<HTMLElement>) => {
    const key = event.key.toLowerCase();
    if (!event.ctrlKey && !event.metaKey && !event.altKey && (key === "a" || key === "p")) {
      event.preventDefault();
      update({ ...parts, period: key === "a" ? "AM" : "PM" });
    }
    onKeyDown?.(event as KeyboardEvent<HTMLInputElement>);
  };
  const hourChange = (text: string) => {
    // A whole time typed or pasted into the hour box ("7:30 PM", "730pm").
    if (/[:\sapm]/i.test(text.trim()) && /\d/.test(text)) {
      const parsed = parseTimeText(text);
      if (parsed) return update(splitTime(parsed));
    }
    update({ ...parts, hour: text.replace(/\D/g, "").slice(0, 2) });
  };
  const leave = (event: FocusEvent<HTMLSpanElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    within.current = false;
    if (missing && joined !== "") setChecked(true);
    onBlur?.();
  };
  const isMissing = (part: string) => (missing === part ? "true" : undefined);

  return <span ref={root} className={`time-input${compact ? " time-input--compact" : ""} ${className ?? ""}`} role="group" aria-label={label}
    data-invalid={missing ? "true" : undefined}
    onFocus={() => { within.current = true; }} onBlur={leave}>
    <input id={id} className="time-input__hour" type="text" inputMode="numeric" autoComplete="off" list={`${listId}-hours`}
      aria-label={`${label} Hour`} placeholder="--" value={parts.hour} disabled={disabled} required={required}
      aria-invalid={(showError && missing === "hour") || undefined} data-missing={isMissing("hour")}
      onChange={(event) => hourChange(event.target.value)} onKeyDown={keys} />
    <span className="time-input__colon" aria-hidden="true">:</span>
    <input className="time-input__minute" type="text" inputMode="numeric" autoComplete="off" list={`${listId}-minutes`}
      aria-label={`${label} Minute`} placeholder="--" value={parts.minute} disabled={disabled} required={required}
      aria-invalid={(showError && missing === "minute") || undefined} data-missing={isMissing("minute")}
      onChange={(event) => update({ ...parts, minute: event.target.value.replace(/\D/g, "").slice(0, 2) })} onKeyDown={keys}
      // A one-digit minute is padded on leaving the box: 5 → 05.
      onBlur={() => { if (/^\d$/.test(parts.minute)) setParts({ ...parts, minute: parts.minute.padStart(2, "0") }); }} />
    <span className="time-input__period" role="group" aria-label={`${label} AM or PM`} data-joined="">
      {(["AM", "PM"] as const).map((period) => <button key={period} type="button" disabled={disabled}
        aria-pressed={parts.period === period} data-missing={period === "AM" ? isMissing("period") : undefined}
        onClick={() => update({ ...parts, period })} onKeyDown={keys}>{period}</button>)}
    </span>
    {(compact || !required) && joined !== "" && (!disabled || saving) && <button type="button" className="time-input__clear" disabled={disabled}
      aria-label={`Clear ${label}`} onClick={() => update({ hour: "", minute: "", period: "" })}>
      {compact ? <X size={14} aria-hidden /> : <T id="shared.time-input.clear">Clear</T>}
    </button>}
    {/* The × keeps its place while the time is empty, so nothing moves as it is typed. */}
    {compact && (joined === "" || (disabled && !saving)) && <span className="time-input__clear" aria-hidden="true" />}
    <datalist id={`${listId}-hours`}>{HOURS.map((hour) => <option key={hour} value={hour} />)}</datalist>
    <datalist id={`${listId}-minutes`} data-interval={interval}>{minutes.map((minute) => <option key={minute} value={minute} />)}</datalist>
    {showError && <small className="time-input__error" role="alert">
      {bad === "hour" ? <T id="shared.time-input.hour-range">Use an hour from 1 to 12</T>
        : bad === "minute" ? <T id="shared.time-input.minute-range">Use a minute from 00 to 59</T>
        : <T id="shared.time-input.pick-all-parts">Pick the hour, minute and AM or PM</T>}
    </small>}
  </span>;
}

export function DateTimeInput({ value = "", onChange, "aria-label": label = "Date and time", ...rest }: TimeProps) {
  const [date, time = ""] = (value ?? "").split("T");
  return <span className="date-time-input">
    <input type="date" aria-label={`${label} Date`} value={date ?? ""} disabled={rest.disabled}
      onChange={(e) => emit(onChange, e.target.value ? `${e.target.value}T${time || "00:00"}` : "")} />
    <TimeInput {...rest} aria-label={`${label} Time`} value={time} onChange={(e) => emit(onChange, date ? `${date}T${e.target.value}` : "")} />
  </span>;
}
