import { Check, Star, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
import { useResource } from "../../app/useResource";
import { T, useCopy } from "../../app/copy";
import { FloatingPopover } from "../../app/live-edit/floating-popover";
import { initials } from "../../components/record-display";
import { ErrorText, RecordBubble } from "../../components/shared";
import { staffApi } from "../../services/staff";
import { leadsApi } from "../../services/leads";
import type { SalespersonRef } from "../../../shared/core-records";
import "./salespeople-picker.css";

export function SalespersonName({ id, name, empty }: { id: string | null; name?: string | null; empty?: ReactNode }) {
  const people = useResource(["staff", "directory"], staffApi.list, { reference: true, enabled: Boolean(id && !name) });
  const resolved = name || people.data?.find((person) => person.id === id)?.name;
  // A known salesperson is a person bubble to their staff page.
  if (resolved && id) return <span className="event-salesperson-name"><RecordBubble kind="person" id={id}>{resolved}</RecordBubble></span>;
  return <span className="event-salesperson-name">
    {resolved && <span className="avatar" aria-hidden="true">{initials(resolved)}</span>}
    {resolved || (id ? <T id="events.salesperson.unknown">Unknown user</T> : empty ?? <T id="events.salesperson.unassigned">Unassigned</T>)}
  </span>;
}

// How many salespeople show by name before "+N".
export const SHOWN_SALESPEOPLE = 2;

// An event's salespeople as person bubbles, the first two by name and
// the rest as "+N" with every further name on hover. `empty` shows when there
// are none (default "Unassigned"; null shows nothing).
export function SalespeopleNames({ people, empty, oneLine = false }: {
  people: readonly SalespersonRef[] | null | undefined;
  empty?: ReactNode | null;
  oneLine?: boolean;
}) {
  const list = people ?? [];
  if (!list.length) return empty === null ? null : <span className="event-salesperson-name">{empty ?? <T id="events.salesperson.unassigned">Unassigned</T>}</span>;
  const shown = list.slice(0, SHOWN_SALESPEOPLE);
  const rest = list.slice(SHOWN_SALESPEOPLE);
  return (
    <span className={`event-salesperson-name salespeople-names${oneLine ? " salespeople-names--one-line" : ""}`}>
      {shown.map((person) => <RecordBubble key={person.id} kind="person" id={person.id} oneLine={oneLine}>{person.name}</RecordBubble>)}
      {rest.length > 0 && (
        <span className="salespeople-more" title={rest.map((person) => person.name).join(", ")} aria-label={rest.map((person) => person.name).join(", ")}>
          +{rest.length}
        </span>
      )}
    </span>
  );
}

// The salespeople's names, for a plain-text cell, a sort key or a search.
export const salespeopleText = (people: readonly SalespersonRef[] | null | undefined) =>
  (people ?? []).map((person) => person.name).join(", ");

type Person = { id: string; name: string };

// The next element Tab would reach from `from` (Shift: the one before), not
// counting anything inside the popover.
function nextTabStop(from: HTMLElement, back: boolean, inside: HTMLElement | null) {
  const stops = [...document.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
    .filter((element) => !inside?.contains(element) && element.offsetParent !== null);
  const at = stops.indexOf(from);
  return stops[at + (back ? -1 : 1)] ?? null;
}

// The Salespeople picker (list), used in the event page's
// Edit, New event, New lead and the Operations page's lead section (the lead
// tables' selection has its own panel, lead-selection.tsx). The box holds the chosen people as bubbles, the first marked
// Lead, each with a remove ×; a bubble can be dragged in front of another, or
// made lead with its star. Typing in the box searches the eligible people
// (active Admin, Sales Manager, Salesperson and Marketing accounts, custom
// roles included) and opens them under it with a check on each
// chosen one. Keys: ↑↓ move, Enter toggles, Backspace in an empty search
// removes the last bubble, Escape closes.
export function SalespeoplePicker({ value, onChange, disabled = false, label = "Salespeople", className, autoFocus = false }: {
  value: readonly string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
  label?: string;
  className?: string;
  autoFocus?: boolean;
}) {
  const owners = useResource(["lead-owners"], leadsApi.owners, { reference: true });
  // Someone chosen who is no longer eligible (left, changed role) is still named.
  const needsNames = value.some((id) => !owners.data?.some((person) => person.id === id));
  const staff = useResource(["staff", "directory"], staffApi.list, { reference: true, enabled: Boolean(owners.data) && needsNames });
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(-1);
  const [dragging, setDragging] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const placeholder = useCopy("events.salespeople.search", value.length ? "Add a person…" : "Search salespeople…");
  const unknown = useCopy("events.salesperson.unknown", "Unknown user");
  const leadLabel = useCopy("events.salespeople.lead", "Lead");

  const nameOf = (id: string) =>
    owners.data?.find((person) => person.id === id)?.name ?? staff.data?.find((person) => person.id === id)?.name ?? unknown;
  const chosen: Person[] = value.map((id) => ({ id, name: nameOf(id) }));
  const typed = query.trim().toLowerCase();
  const options: Person[] = useMemo(() => {
    const all = owners.data ?? [];
    return typed ? all.filter((person) => person.name.toLowerCase().includes(typed)) : all;
  }, [owners.data, typed]);
  useEffect(() => { setActive(open ? 0 : -1); }, [typed, open]);
  const optionId = (index: number) => `${listId}-${index}`;
  useEffect(() => {
    if (open && active >= 0) document.getElementById(optionId(active))?.scrollIntoView?.({ block: "nearest" });
  });

  const close = () => { setOpen(false); setQuery(""); };
  const toggle = (id: string) => {
    onChange(value.includes(id) ? value.filter((each) => each !== id) : [...value, id]);
    setQuery("");
    input.current?.focus();
  };
  const remove = (id: string) => { onChange(value.filter((each) => each !== id)); input.current?.focus(); };
  const makeLead = (id: string) => { onChange([id, ...value.filter((each) => each !== id)]); input.current?.focus(); };
  const moveBefore = (id: string, before: string | null) => {
    if (id === before) return;
    const rest = value.filter((each) => each !== id);
    const at = before === null ? rest.length : rest.indexOf(before);
    onChange([...rest.slice(0, at), id, ...rest.slice(at)]);
  };
  // Esc closes only the list. A dialog around the picker (New lead, New event)
  // listens for Esc in the capture phase on the document, so the list takes
  // it first, on the window (as Dropdown does).
  useEffect(() => {
    if (!open) return;
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setQuery("");
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [open]);
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) { setOpen(true); return; }
      if (!options.length) return;
      setActive((current) => (current + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
    } else if (event.key === "Enter") {
      if (!open) { event.preventDefault(); setOpen(true); return; }
      if (active >= 0 && options[active]) { event.preventDefault(); toggle(options[active].id); }
    } else if (event.key === "Backspace" && query === "" && value.length) {
      event.preventDefault();
      onChange(value.slice(0, -1));
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === "Tab") {
      // Tab leaves the box as it would without the popover.
      if (open) {
        const next = nextTabStop(event.currentTarget, event.shiftKey, document.querySelector(".salespeople-popover"));
        close();
        if (next) { event.preventDefault(); next.focus(); }
      }
    }
  };
  const onDrop = (event: DragEvent, before: string | null) => {
    event.preventDefault();
    const id = dragging ?? event.dataTransfer.getData("text/plain");
    if (id && value.includes(id)) moveBefore(id, before);
    setDragging(null);
  };
  return (
    <span className={["salespeople-picker", disabled ? "is-disabled" : "", className ?? ""].filter(Boolean).join(" ")}>
      <div className="salespeople-box" role="group" aria-label={label} data-open={open || undefined}
        onClick={(event) => { if (!disabled && event.target === event.currentTarget) { input.current?.focus(); setOpen(true); } }}
        onDragOver={(event) => { if (dragging) event.preventDefault(); }}
        onDrop={(event) => onDrop(event, null)}>
        {chosen.map((person, index) => (
          <span key={person.id} className={`salespeople-bubble${index === 0 ? " is-lead" : ""}${dragging === person.id ? " is-dragging" : ""}`}
            data-person-id={person.id} draggable={!disabled}
            onDragStart={(event) => { setDragging(person.id); event.dataTransfer.setData("text/plain", person.id); event.dataTransfer.effectAllowed = "move"; }}
            onDragEnd={() => setDragging(null)}
            onDragOver={(event) => { if (dragging && dragging !== person.id) { event.preventDefault(); event.stopPropagation(); } }}
            onDrop={(event) => { event.stopPropagation(); onDrop(event, person.id); }}>
            <span className="avatar" aria-hidden="true">{initials(person.name)}</span>
            <span className="salespeople-bubble__name">{person.name}</span>
            {index === 0
              ? <span className="salespeople-bubble__lead">{leadLabel}</span>
              : !disabled && (
                <button type="button" className="salespeople-bubble__star" aria-label={`Make ${person.name} lead`} title={`Make ${person.name} the lead salesperson`}
                  onClick={() => makeLead(person.id)}><Star size={12} aria-hidden="true" /></button>
              )}
            {!disabled && (
              <button type="button" className="salespeople-bubble__remove" aria-label={`Remove ${person.name}`} onClick={() => remove(person.id)}>
                <X size={12} aria-hidden="true" />
              </button>
            )}
          </span>
        ))}
        <input ref={input} className="salespeople-search" role="combobox" aria-label={label} aria-expanded={open} aria-haspopup="listbox"
          aria-controls={open ? listId : undefined} aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
          aria-autocomplete="list" autoComplete="off" disabled={disabled} autoFocus={autoFocus}
          placeholder={placeholder} value={query} size={Math.max(8, placeholder.length)}
          onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
          onChange={(event) => { setQuery(event.target.value); setOpen(true); }} onKeyDown={onKeyDown} />
      </div>
      <ErrorText message={owners.error} />
      {open && !disabled && (
        <FloatingPopover className="salespeople-popover" label={label} focus="keep" onClose={close}
          onClick={(event) => event.stopPropagation()}>
          <div className="salespeople-list" id={listId} role="listbox" aria-label={label} aria-multiselectable="true">
            {options.map((person, index) => {
              const picked = value.includes(person.id);
              return (
                <div key={person.id} id={optionId(index)} role="option" aria-selected={picked} data-value={person.id}
                  className={`salespeople-option${picked ? " is-picked" : ""}${active === index ? " is-active" : ""}`}
                  onMouseDown={(event) => event.preventDefault()} onMouseEnter={() => setActive(index)} onClick={() => toggle(person.id)}>
                  <span className="salespeople-option__check" aria-hidden="true">{picked && <Check size={14} />}</span>
                  <span className="avatar" aria-hidden="true">{initials(person.name)}</span>
                  <span className="salespeople-option__name">{person.name}</span>
                  {picked && value[0] === person.id && <span className="salespeople-bubble__lead">{leadLabel}</span>}
                </div>
              );
            })}
            {!options.length && <p className="salespeople-none">{owners.data?.length
              ? <T id="events.salespeople.no-match">No one by that name.</T>
              : <T id="events.salespeople.none">No one can be a salesperson yet.</T>}</p>}
          </div>
          <div className="salespeople-foot">
            <span><T id="events.salespeople.keys">↑↓ move · Enter toggles · Backspace removes the last · drag or ★ to change the lead</T></span>
          </div>
        </FloatingPopover>
      )}
    </span>
  );
}
