import { ChevronDown, UserPlus } from "lucide-react";
import { useEffect, useId, useMemo, useState, type KeyboardEvent } from "react";
import { groupPeople, type AvailabilityData, type WorkState } from "../../../shared/availability";
import { roleWindow, type SchedulePerson } from "../../../shared/schedule";
import { T, useCopy } from "../../app/copy";
import { FloatingPopover } from "../../app/live-edit/floating-popover";
import { filterSkillIds, matchesSkillFilter, skillFilterValue } from "../../../shared/skills";
import { initials } from "../../components/record-display";
import { Dropdown } from "../../components/ui/Dropdown";
import { useSkillCatalog } from "../../services/skills";
import { SkillChip, skillFilterOptions, useAnyLabel } from "./skills";
import "./person-picker.css";

// The staffing sheet's Person box. A click opens a small popover
// under it (above it near the bottom of the screen) with a search box and the
// people as bubbles: green Available, amber Part of the day (with their free
// hours) and red Unavailable for the role's date and time (rules).
// Without availability (on the event page's Staffing card, for whoever may not
// see other people's) everyone is one plain group. A name nobody has is kept as typed ("Use "…" as typed"), as before.

// What a pick saves: a staff member, or the typed text ("" removes the person).
export type PersonChoice = { assigneeId: string; name: string } | { person: string };

export type PickerPerson = SchedulePerson & { state: WorkState | "plain"; hint: string; free: string };

// The people in their groups' order (Available, Part of the day, Unavailable,
// by name in each); without availability, everyone by name.
export function pickerPeople(people: SchedulePerson[], availability: AvailabilityData | undefined, date: string, time: string): PickerPerson[] {
  if (!availability) {
    return [...people].sort((a, b) => a.name.localeCompare(b.name)).map((person) => ({ ...person, state: "plain", hint: "", free: "" }));
  }
  return groupPeople(people, availability, date, roleWindow(time));
}

// Typing narrows the people to names holding the text anywhere.
export function narrowPeople<P extends { name: string }>(people: P[], query: string) {
  const text = query.trim().toLowerCase();
  return text ? people.filter((person) => person.name.toLowerCase().includes(text)) : people;
}

const groupOrder = ["available", "part", "off", "plain"] as const;

// The next element Tab would reach from `from` (Shift: the one before), not
// counting anything inside the popover.
function nextTabStop(from: HTMLElement, back: boolean, inside: HTMLElement | null) {
  const stops = [...document.querySelectorAll<HTMLElement>(
    "a[href], button:not([disabled]), input:not([disabled]):not([type='hidden']), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex='-1'])",
  )].filter((element) => !inside?.contains(element) && element.getClientRects().length > 0);
  const at = stops.indexOf(from);
  return at < 0 ? null : stops[at + (back ? -1 : 1)] ?? null;
}

export function PersonPicker({ value, people, availability, date, time = "", label = "Person", placeholder, placeholderId, className, bubble = false, position, currentId, onPick }: {
  // The person shown in the box: the user's name, or the typed name.
  value: string;
  // The role's position, whose suggested skills the Skill filter
  // starts with, and the person already on it, whom the filter never hides.
  position?: string;
  currentId?: string | null;
  people: SchedulePerson[];
  availability?: AvailabilityData;
  date: string;
  time?: string;
  label?: string;
  placeholder: string;
  placeholderId: string;
  className?: string;
  // Drawn as a person bubble (initials and name), dashed while empty.
  bubble?: boolean;
  onPick: (choice: PersonChoice) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(-1);
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const listId = useId();
  const searchLabel = useCopy("person-picker.search", "Search people");
  const addSkillLabel = useCopy("person-picker.skills.add", "Skill");
  const groupLabels: Record<(typeof groupOrder)[number], string> = {
    available: useCopy("staffing-sheet.people.available", "Available"),
    part: useCopy("staffing-sheet.people.part", "Part of the day"),
    off: useCopy("staffing-sheet.people.unavailable", "Unavailable"),
    plain: useCopy("person-picker.people", "People"),
  };
  const all = useMemo(() => (open ? pickerPeople(people, availability, date, time) : []), [open, people, availability, date, time]);
  // The Skill filter. It opens with the position's suggested skills
  // until the user changes it; people with any chosen skill stay, in their
  // availability groups.
  const catalog = useSkillCatalog({ enabled: open });
  const [skillFilter, setSkillFilter] = useState<string[] | null>(null);
  const suggested = position ? (catalog.data?.positionSkills[position] ?? []).map(skillFilterValue) : [];
  const filter = skillFilter ?? suggested;
  const wanted = filterSkillIds(filter, catalog.data?.skills ?? []);
  const skillNames = new Map((catalog.data?.skills ?? []).map((skill) => [skill.id, skill.name]));
  const categoryNames = new Map((catalog.data?.categories ?? []).map((category) => [category.id, category.name]));
  const anyLabel = useAnyLabel();
  const filterLabel = (each: string) => each.startsWith("category:")
    ? anyLabel(categoryNames.get(each.slice(9)) ?? "")
    : skillNames.get(each.slice(6)) ?? "";
  const skilled = all.filter((person) => person.id === currentId || matchesSkillFilter(person.skills ?? [], wanted, filter.length > 0));
  const shown = narrowPeople(skilled, query);
  const typed = query.trim();
  // "Use as typed" when the text names nobody exactly.
  const offerTyped = typed !== "" && !all.some((person) => person.name.toLowerCase() === typed.toLowerCase());
  const count = shown.length + (offerTyped ? 1 : 0);
  // The first match is highlighted as soon as something is typed.
  useEffect(() => { setActive(typed ? 0 : -1); }, [typed]);
  const optionId = (index: number) => `${listId}-${index}`;
  useEffect(() => {
    if (open && active >= 0) document.getElementById(optionId(active))?.scrollIntoView?.({ block: "nearest" });
  });
  const close = () => { setOpen(false); setQuery(""); setSkillFilter(null); };
  const pick = (choice: PersonChoice) => { close(); onPick(choice); };
  const pickAt = (index: number) => {
    if (index < shown.length) pick({ assigneeId: shown[index].id, name: shown[index].name });
    else pick({ person: typed });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const move = (step: number) => {
      event.preventDefault();
      if (count) setActive((current) => (current < 0 ? (step > 0 ? 0 : count - 1) : (current + step + count) % count));
    };
    if (event.key === "ArrowDown") move(1);
    else if (event.key === "ArrowUp") move(-1);
    // Left and right move between bubbles until something is typed; then they move the cursor.
    else if (event.key === "ArrowRight" && !query) move(1);
    else if (event.key === "ArrowLeft" && !query) move(-1);
    else if (event.key === "Enter") {
      event.preventDefault();
      if (active >= 0 && active < count) pickAt(active);
      else if (typed) pick({ person: typed });
      else close();
    } else if (event.key === "Tab") {
      // Tab leaves the picker for the next box, with no change.
      event.preventDefault();
      const next = trigger && nextTabStop(trigger, event.shiftKey, event.currentTarget.closest(".person-picker-popover"));
      (next ?? trigger)?.focus();
      close();
    }
  };
  let index = -1;
  return (
    <span className={["person-picker", bubble && "person-picker--bubble", className].filter(Boolean).join(" ")}>
      <button ref={setTrigger} type="button" className="person-picker-trigger" data-empty={value ? undefined : ""} role="combobox" aria-label={label}
        aria-haspopup="dialog" aria-expanded={open} title={value || undefined}
        onClick={() => (open ? close() : setOpen(true))}>
        {bubble && (value ? <span className="avatar" data-initials={initials(value)} aria-hidden="true" /> : <UserPlus size={13} aria-hidden="true" />)}
        {value
          ? <span className="person-picker-value">{value}</span>
          : <span className="person-picker-empty" data-copy-id={placeholderId}>{placeholder}</span>}
        {!bubble && <ChevronDown size={14} aria-hidden="true" />}
      </button>
      {open && (
        <FloatingPopover className="person-picker-popover" label={label} onClose={close}>
          <input className="person-picker-search" aria-label={searchLabel} data-autofocus value={query} role="combobox"
            aria-expanded="true" aria-controls={listId} aria-autocomplete="list"
            aria-activedescendant={active >= 0 && active < count ? optionId(active) : undefined}
            onChange={(event) => setQuery(event.target.value)} onKeyDown={onKeyDown} />
          <div className="person-picker-skills" role="group" aria-label="Skill filter">
            {filter.map((each) => (
              <SkillChip key={each} skill={{ name: filterLabel(each) }} removeLabel={`Remove ${filterLabel(each)} from the filter`}
                onRemove={() => setSkillFilter(filter.filter((other) => other !== each))} />
            ))}
            <Dropdown variant="filter" searchable aria-label="Filter by skill" value="" placeholder={addSkillLabel} summary={addSkillLabel}
              options={skillFilterOptions(catalog.data, anyLabel).filter((option) => !filter.includes(option.value))}
              onValueChange={(next) => next && setSkillFilter([...filter, next])} />
            {filter.length > 0 && (
              <button type="button" className="link-button" aria-label="Clear skill filter" onClick={() => setSkillFilter([])}>
                <T id="person-picker.skills.clear">Clear</T>
              </button>
            )}
          </div>
          <div className="person-picker-list" id={listId} role="listbox" aria-label={label}>
            {groupOrder.map((state) => {
              const members = shown.filter((person) => person.state === state);
              if (!members.length) return null;
              return (
                <div key={state} role="group" aria-label={groupLabels[state]} className="person-picker-group" data-state={state}>
                  {state !== "plain" && <p className="person-picker-heading" aria-hidden="true">{groupLabels[state]}</p>}
                  <div className="person-picker-bubbles">
                    {members.map((person) => {
                      index += 1;
                      const at = index;
                      return (
                        <div key={person.id} id={optionId(at)} role="option" aria-selected={active === at}
                          className={`person-picker-bubble is-${person.state}${active === at ? " is-active" : ""}`}
                          title={person.hint || undefined} onMouseDown={(event) => event.preventDefault()}
                          onMouseEnter={() => setActive(at)} onClick={() => pickAt(at)}>
                          {person.name}
                          {person.state === "part" && person.free && <small>{person.free}</small>}
                          {(person.skills ?? []).filter((skillId) => wanted.has(skillId)).map((skillId) => (
                            <span key={skillId} className="skill-chip">{skillNames.get(skillId)}</span>
                          ))}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            {offerTyped && (
              <div id={optionId(shown.length)} role="option" aria-selected={active === shown.length}
                className={`person-picker-typed${active === shown.length ? " is-active" : ""}`}
                onMouseDown={(event) => event.preventDefault()} onMouseEnter={() => setActive(shown.length)}
                onClick={() => pickAt(shown.length)}>
                <T id="person-picker.use-typed" values={{ text: typed }}>{"Use “{text}” as typed"}</T>
              </div>
            )}
            {!count && <p className="person-picker-none">{filter.length > 0 && all.length > 0
              ? <T id="person-picker.skills.none">No one has these skills.</T>
              : <T id="person-picker.none">No staff yet.</T>}</p>}
          </div>
          <div className="person-picker-foot">
            <span><T id="person-picker.keys">↑↓ move · Enter picks · Esc closes</T></span>
            {value && (
              <button type="button" className="link-button person-picker-clear" onClick={() => pick({ person: "" })}>
                <T id="person-picker.clear">Clear</T>
              </button>
            )}
          </div>
        </FloatingPopover>
      )}
    </span>
  );
}
