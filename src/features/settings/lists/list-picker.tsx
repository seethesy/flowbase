import { ChevronDown } from "lucide-react";
import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { FloatingPopover } from "../../../app/live-edit/floating-popover";
import { T, useCopy } from "../../../app/copy";
import { useBusinessSettings } from "../../../services/settings";
import { useSkillCatalog } from "../../../services/skills";
import { ListChip } from "./list-chip";
import { listName, searchLists, sectionOf, type ListChoice, type ListSection } from "./list-registry";

const SectionName = ({ section }: { section: ListSection }) =>
  <T id={`settings.list-sections.${section.id}`}>{section.name}</T>;

// Company settings › Setup › Lists' picker: the chosen list as a chip with its section
// beside it. Pressed, it opens a panel with a search box and every list as a
// chip with its number of values, under its section. The search box keeps
// focus: the arrow keys move between the chips, Enter chooses, Escape closes.
export function ListPicker({ value, onChange, labelId }: {
  value: ListChoice;
  onChange: (list: ListChoice) => void;
  // The element naming the field ("List").
  labelId: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const settings = useBusinessSettings();
  const skills = useSkillCatalog();
  const id = useId();
  const sections = open ? searchLists(query) : [];
  const shown = sections.flatMap((section) => section.lists);
  const [active, setActive] = useState<ListChoice | null>(null);
  const searchLabel = useCopy("settings.list-picker.search", "Search Lists");
  const count = (list: ListChoice) =>
    (list === "skills" ? skills.data?.skills : settings.lists[list])?.filter((each) => !each.archived).length;
  const optionId = (list: ListChoice) => `${id}-${list}`;
  // The chip the arrow keys left, or the first one a search still shows.
  const current = active && shown.includes(active) ? active : query.trim() ? shown[0] ?? null : null;
  useEffect(() => {
    if (current) document.getElementById(`${id}-${current}`)?.scrollIntoView?.({ block: "nearest" });
  }, [current, id]);
  const show = () => { setQuery(""); setActive(value); setOpen(true); };
  const close = () => setOpen(false);
  const choose = (list: ListChoice) => { close(); onChange(list); };
  const move = (event: KeyboardEvent, step: 1 | -1) => {
    event.preventDefault();
    if (!shown.length) return;
    const from = current ? shown.indexOf(current) : step > 0 ? -1 : 0;
    setActive(shown[(from + step + shown.length) % shown.length]);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") move(event, 1);
    else if (event.key === "ArrowUp") move(event, -1);
    // Left and right move between chips until something is typed; then they move the cursor.
    else if (event.key === "ArrowRight" && !query) move(event, 1);
    else if (event.key === "ArrowLeft" && !query) move(event, -1);
    else if (event.key === "Enter") {
      event.preventDefault();
      if (current) choose(current);
    } else if (event.key === "Tab") {
      // Nothing else in the panel takes focus: Tab goes back to the field.
      event.preventDefault();
      close();
    }
  };
  return (
    <span className="list-picker">
      <button type="button" className="list-picker__field" aria-haspopup="dialog" aria-expanded={open}
        aria-labelledby={`${labelId} ${id}-value`} onClick={() => (open ? close() : show())}>
        <span id={`${id}-value`} className="list-picker__value">
          <ListChip list={value} /> <span className="list-picker__section">· <SectionName section={sectionOf(value)} /></span>
        </span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <FloatingPopover className="list-picker__panel" label={searchLabel} onClose={close}>
          <input className="list-picker__search" data-autofocus type="text" role="combobox" aria-label={searchLabel}
            placeholder={searchLabel} data-copy-id="settings.list-picker.search" value={query}
            aria-expanded="true" aria-controls={`${id}-lists`} aria-autocomplete="list"
            aria-activedescendant={current ? optionId(current) : undefined}
            onChange={(event) => { setQuery(event.target.value); setActive(null); }} onKeyDown={onKeyDown} />
          <div id={`${id}-lists`} className="list-picker__sections" role="listbox" aria-label={searchLabel}>
            {sections.map(({ section, lists }) => (
              <div key={section.id} role="group" aria-labelledby={`${id}-section-${section.id}`}>
                <p id={`${id}-section-${section.id}`} className="list-picker__heading"><SectionName section={section} /></p>
                <div className="list-picker__chips">
                  {lists.map((list) => (
                    <div key={list} id={optionId(list)} role="option" aria-selected={list === value}
                      aria-label={count(list) === undefined ? listName(list) : `${listName(list)}, ${count(list)} ${count(list) === 1 ? "value" : "values"}`}
                      className={`list-picker__option${list === current ? " is-active" : ""}`}
                      onMouseDown={(event) => event.preventDefault()} onMouseEnter={() => setActive(list)} onClick={() => choose(list)}>
                      <ListChip list={list} count={count(list)} chosen={list === value} />
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
          {!shown.length && <p className="list-picker__none" role="status"><T id="settings.list-picker.none">No list matches</T></p>}
        </FloatingPopover>
      )}
    </span>
  );
}
