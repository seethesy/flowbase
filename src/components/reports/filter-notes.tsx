import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";

// A page's filters and the reports on it that can't use one of them. The report
// says so (its `ignores`), and the page writes it beside the control: "Event
// Type does not apply to Cash Flow." The choice stays for the other reports.
export type ReportFilter = "period" | "event_type";
export type FilterNote = { id: string; report: ReactNode; ignores: readonly ReportFilter[] };

type Notes = { notes: readonly FilterNote[]; add: (note: FilterNote) => () => void };
const NotesContext = createContext<Notes | null>(null);

export function FilterNotes({ children }: { children: ReactNode }) {
  const [notes, setNotes] = useState<readonly FilterNote[]>([]);
  const add = useCallback((note: FilterNote) => {
    setNotes((now) => [...now.filter(({ id }) => id !== note.id), note]);
    return () => setNotes((now) => now.filter(({ id }) => id !== note.id));
  }, []);
  const value = useMemo(() => ({ notes, add }), [notes, add]);
  return <NotesContext.Provider value={value}>{children}</NotesContext.Provider>;
}

const none: readonly FilterNote[] = [];
export const useFilterNotes = () => useContext(NotesContext)?.notes ?? none;

// Off a page with filters there is nothing to say.
export function useIgnoredFilters(report: ReactNode, ignores: readonly ReportFilter[]) {
  const add = useContext(NotesContext)?.add;
  const id = useId();
  const name = useRef(report);
  name.current = report;
  const which = ignores.join(",");
  useEffect(() => {
    if (!add || !which) return;
    return add({ id, report: name.current, ignores: which.split(",") as ReportFilter[] });
  }, [add, id, which]);
}
