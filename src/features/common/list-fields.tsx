import { Dropdown } from "../../components/ui/Dropdown";
import type { ReactNode } from "react";
import { listOptions, type ListKey } from "../../../shared/settings";
import { useBusinessSettings } from "../../services/settings";
import { RoundCheck } from "../../components/ui/round-check";
import { T } from "../../app/copy";

// Form controls fed by the configurable lists. Only active values can be
// picked; a record's archived (or pre-list) value stays selected and is marked.
export function ListSelect({
  list,
  value,
  onChange,
  empty = "—",
  label,
  leaveOut,
}: {
  list: ListKey;
  value: string;
  onChange: (value: string) => void;
  empty?: string;
  label?: string;
  // Values this form never offers (a proposal's event can't take Internal).
  leaveOut?: (label: string) => boolean;
}) {
  const settings = useBusinessSettings();
  return (
    <Dropdown
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">{empty}</option>
      {listOptions(settings.lists[list], value).filter((option) => option.label === value || !leaveOut?.(option.label)).map((option) => (
        <option key={option.label} value={option.label}>
          {option.archived ? `${option.label} (archived)` : option.label}
        </option>
      ))}
    </Dropdown>
  );
}

// Suggestions for a free-text field (dress code, inventory category): the list's
// active values, offered but not enforced.
export function ListSuggestions({ id, list }: { id: string; list: ListKey }) {
  const settings = useBusinessSettings();
  return (
    <datalist id={id}>
      {listOptions(settings.lists[list]).map((option) => (
        <option key={option.label} value={option.label} />
      ))}
    </datalist>
  );
}

// Every label a list has had, archived included: for filters over saved records.
export function useListLabels(list: ListKey | null): string[] {
  const settings = useBusinessSettings();
  return list ? (settings.lists[list] ?? []).map((value) => value.label) : [];
}

// Shows a saved value the way a record displays it: its label, marked "(archived)"
// once the value has been archived in Company settings. An active value with the same label
// wins, so re-adding an archived value clears the mark.
export function useArchivedMarks(list: ListKey): (label: string) => string {
  const settings = useBusinessSettings();
  const values = settings.lists[list] ?? [];
  const active = new Set(values.filter((value) => !value.archived).map((value) => value.label));
  const archived = new Set(values.filter((value) => value.archived).map((value) => value.label));
  return (label) => (archived.has(label) && !active.has(label) ? `${label} (archived)` : label);
}

// Several values from one list, as checkboxes (a staff member's positions).
export function ListCheckboxes({
  list,
  values,
  onChange,
  legend,
}: {
  list: ListKey;
  values: string[];
  onChange: (values: string[]) => void;
  legend: ReactNode;
}) {
  const settings = useBusinessSettings();
  return (
    <fieldset className="list-checkboxes">
      <legend>{legend}</legend>
      {listOptions(settings.lists[list], values).map((option) => (
        <label key={option.label}>
          <RoundCheck
            checked={values.includes(option.label)}
            onChange={(e) =>
              onChange(
                e.target.checked
                  ? [...values, option.label]
                  : values.filter((value) => value !== option.label),
              )
            }
          />
          {option.archived ? <T id="list-fields.list-checkboxes.archived" values={{ label: option.label }}>{"{label} (archived)"}</T> : option.label}
        </label>
      ))}
    </fieldset>
  );
}
