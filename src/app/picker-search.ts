import { useState } from "react";
import { useDebounced } from "./paging";
import { useResource } from "./useResource";

// A list to pick from that asks the server as one types (a Dropdown's `found`):
// what it offers before anything is typed, and what was found for the text typed.

// The text to ask for, once typing pauses; an emptied box counts at once.
export function usePickerText() {
  const [typed, onQueryChange] = useState("");
  const settled = useDebounced(typed.trim());
  return { text: typed.trim() && settled, onQueryChange };
}

// The answers for one kind of record. `found` is there only once the text's own
// answer is, so a list never shows what was found for another text.
export function usePickerRows<T>(kind: string, text: string, load: (search: string | undefined) => Promise<{ rows: T[] }>, enabled = true) {
  const ask = (search: string) => async () => (await load(search || undefined)).rows;
  const first = useResource([kind, "picker", ""], ask(""), { reference: true, enabled });
  const found = useResource([kind, "picker", text], ask(text), { reference: true, enabled: enabled && Boolean(text) });
  return {
    first: first.data ?? [],
    // A failed answer found nothing, so a list of several kinds still shows the others.
    found: text ? found.data ?? (found.error ? [] : undefined) : undefined,
    // The first list has its answer, or won't get one.
    settled: enabled && !first.loading,
    error: (text && found.error) || first.error,
  };
}
