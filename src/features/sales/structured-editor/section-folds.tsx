import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { scrollMotion } from "../../../app/motion";
import { usePermissions } from "../../../app/permissions";
import { cardFoldKey } from "../../../components/shared/card-fold";
import "./section-folds.css";

// On a phone the document editors' sections fold to their names, and one is
// open at a time. A section opens from its name and from its chip
// (editor-chrome.tsx), and an error in a folded section opens it too, beside the
// one being worked in. Folded content stays on the page, unseen, so nothing
// typed is lost. The section last opened is kept on the person's device, for
// each editor. Outside a SectionFolds (wider screens, the template builder) the
// sections don't fold.
type Folds = {
  open: readonly string[];
  // Opens the section that is `id` or holds it (a custom section), and folds the rest.
  show: (id: string) => void;
  toggle: (id: string) => void;
  openForError: (id: string) => void;
};
const SectionFoldsContext = createContext<Folds | null>(null);

function readOpen(key: string | null): string | null {
  try {
    return key ? window.localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}
function writeOpen(key: string | null, id: string) {
  try {
    if (key) window.localStorage.setItem(key, id);
  } catch {
    // Private windows and blocked storage: folding still works for the visit.
  }
}

// The section on the page that is, or holds, an element.
export const sectionOf = (id: string) => document.getElementById(id)?.closest<HTMLElement>("[data-fold-section]") ?? null;

// Brings a section's top to the top of the screen, under the row of chips.
export function bringUnderChips(target: HTMLElement) {
  const bar = document.querySelector<HTMLElement>(".doc-phone-chips");
  target.style.scrollMarginTop = `${(bar?.offsetHeight ?? 0) + 8}px`;
  target.scrollIntoView?.({ block: "start", behavior: scrollMotion() });
}

// `sections` are the ids of every section on the page, in order. The first one
// with a chip is open until the person opens another.
export function SectionFolds({ page, sections, chips, children }: {
  page: string;
  sections: readonly string[];
  chips: readonly { id: string }[];
  children: ReactNode;
}) {
  const userId = usePermissions().actor?.userId ?? null;
  const key = userId ? cardFoldKey(userId, page, "open-section") : null;
  const [open, setOpen] = useState<readonly string[]>(() => {
    const kept = readOpen(key);
    // Kept empty: the person folded them all.
    if (kept === "") return [];
    if (kept && sections.includes(kept)) return [kept];
    const first = chips.find((chip) => sections.includes(chip.id))?.id ?? sections[0];
    return first ? [first] : [];
  });
  const show = useCallback((id: string) => {
    const section = sectionOf(id)?.id ?? id;
    // Drawn at once, so what comes next (scrolling to it) measures the page as it is.
    flushSync(() => setOpen([section]));
    writeOpen(key, section);
  }, [key]);
  const openForError = useCallback((id: string) => setOpen((current) => (current.includes(id) ? current : [...current, id])), []);
  const folds = useMemo<Folds>(() => ({
    open,
    show,
    openForError,
    toggle: (id) => {
      if (open.includes(id)) {
        setOpen(open.filter((one) => one !== id));
        writeOpen(key, "");
        return;
      }
      show(id);
      const section = sectionOf(id);
      if (section) bringUnderChips(section);
    },
  }), [open, show, openForError, key]);
  return <SectionFoldsContext.Provider value={folds}>{children}</SectionFoldsContext.Provider>;
}

export const useSectionFolds = () => useContext(SectionFoldsContext);

// One section's fold; null where sections don't fold.
export function useSectionFold(id: string) {
  const folds = useContext(SectionFoldsContext);
  const openForError = folds?.openForError;
  const onError = useCallback(() => openForError?.(id), [openForError, id]);
  return folds && { open: folds.open.includes(id), toggle: () => folds.toggle(id), onError };
}

// A section's `onError`, for errors shown above the sections: the section the
// error comes from opens.
export function useSectionError(id: string, onError: (message: string) => void) {
  const openForError = useContext(SectionFoldsContext)?.openForError;
  return useCallback((message: string) => {
    if (message) openForError?.(id);
    onError(message);
  }, [openForError, id, onError]);
}
