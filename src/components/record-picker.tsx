import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { fieldRegistry, type SourceKey } from "../../shared/fields";
import { isRecordId, recordPickKey, recordPickerNouns, recordPickerSearchPath } from "../../shared/record-picker";
import { useAuth } from "../app/auth";
import { T, useCopy } from "../app/copy";
import { queryClient } from "../app/queryClient";
import { cardsApi, type CardRow } from "../services/layout";
import { Dropdown, type DropdownOption } from "./ui/Dropdown";

// A Fields organizer's record picker (shared/record-picker.ts).

const readPick = (key: string): string | null => {
  try {
    const stored = localStorage.getItem(key);
    return isRecordId(stored) ? stored : null;
  } catch {
    return null;
  }
};

// The viewer's pick for one organizer on one page, remembered on this device.
export function useRecordPick(pageKey: string, cardId: string): [string | null, (id: string) => void] {
  const userId = useAuth()?.user.id ?? "anonymous";
  const key = recordPickKey(userId, pageKey, cardId);
  const [pick, setPick] = useState(() => readPick(key));
  useEffect(() => setPick(readPick(key)), [key]);
  return [
    pick,
    (id: string) => {
      setPick(id);
      try {
        localStorage.setItem(key, id);
      } catch {
        // Storage full or blocked: the pick lasts until the page reloads.
      }
    },
  ];
}

// A record's name, as the picker and "Showing while you edit" say it.
export const recordName = (source: SourceKey, row: CardRow) => {
  const value = row[fieldRegistry[source].titleField];
  return typeof value === "string" && value.trim() ? value : "Untitled";
};

// "Showing [record ⌄]": a searchable list of the source's records, as the
// viewer may see them. `picked` is the record on show, once loaded.
export function RecordPicker({
  source,
  value,
  picked,
  onPick,
  label,
}: {
  source: SourceKey;
  value: string | null;
  picked: CardRow | null;
  onPick: (id: string) => void;
  // The inspector's Always the same one names it "Record".
  label?: ReactNode;
}) {
  const [typed, setTyped] = useState("");
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  // The search waits for a pause in typing.
  useEffect(() => {
    const timer = setTimeout(() => setText(typed), 250);
    return () => clearTimeout(timer);
  }, [typed]);
  const results = useQuery({
    queryKey: ["layout-card-pick", source, text],
    queryFn: () => cardsApi.rows(recordPickerSearchPath(source, text), false),
    enabled: open,
  }, queryClient);
  const options: DropdownOption[] = (results.data ?? [])
    .filter((row): row is CardRow & { id: string } => isRecordId(row.id))
    .map((row) => ({ value: row.id, label: recordName(source, row) }));
  if (value && picked && !options.some((option) => option.value === value))
    options.unshift({ value, label: recordName(source, picked) });
  const noun = recordPickerNouns[source] ?? "a record";
  const pickLabel = useCopy("layout.record-picker.pick", "Pick {record}", { record: noun });
  const choose = useCopy("layout.record-picker.placeholder", "Choose…");
  return (
    <div className="layout-record-picker">
      <span className="layout-record-picker__label">
        {label ?? <T id="layout.record-picker.showing">Showing</T>}
      </span>
      <Dropdown
        variant="field"
        searchable
        className="layout-record-picker__select"
        aria-label={pickLabel}
        placeholder={choose}
        value={value && options.some((option) => option.value === value) ? value : ""}
        options={options}
        onOpenChange={setOpen}
        onQueryChange={setTyped}
        onValueChange={(id) => id && onPick(id)}
      />
    </div>
  );
}

// What the organizer shows until a record is picked (or when the picked one
// is gone or no longer the viewer's to see).
export function PickRecordPrompt({ source }: { source: SourceKey }) {
  return (
    <p className="muted layout-record-picker__empty">
      <T id="layout.record-picker.empty" values={{ record: recordPickerNouns[source] ?? "a record" }}>{"Pick {record}"}</T>
    </p>
  );
}
