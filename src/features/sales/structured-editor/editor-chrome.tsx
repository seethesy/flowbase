import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronRight, GripVertical, MoreHorizontal, Plus } from "lucide-react";
import { EDIT_LOCK_RENEW_SECONDS, type ProposalEditLock } from "../../../../shared/proposals";
import type { CustomSection } from "../../../../shared/structured-document";
import { formatCents } from "../../../../shared/proposal-pricing";
import { formatBusinessDateTime } from "../../../../shared/time";
import { T } from "../../../app/copy";
import { usePageTitle } from "../../../app/live-edit/page-title";
import { Button, ConfirmationDialog, DetailDrawer, ErrorText } from "../../../components/shared";
import { ErrorFoldContext } from "../../../components/shared/error-text";
import { bringUnderChips, sectionOf, useSectionFold, useSectionFolds } from "./section-folds";
import "../../../components/shared/fold-group.css";
import "./editor-chrome.css";

// The document editors' shared frame. The proposal editor
// and the BEO editor use the same toolbar, colour key, Sections rail and
// one-editor-at-a-time lock, so the two look and work alike. They
// also share the look of what is inside: soft cards with a kind bar, state
// chips, compact rows and tables (editor-chrome.css).

// --- Toolbar -------------------------------------------------------------------------

// `badges` sit beside the crumbs (the BEO's "Built from Proposal v2" and
// status); `stacked` puts the actions on their own line under them. `view` is the
// switch between the editor's two views.
export function EditorToolbar({ crumbs, badges, view, state, actions, stacked = false }: {
  crumbs: ReactNode;
  badges?: ReactNode;
  view?: ReactNode;
  state: ReactNode;
  actions: ReactNode;
  stacked?: boolean;
}) {
  const status = <span className="structured-editor-state" role="status">{state}</span>;
  if (stacked)
    return (
      <div className="structured-editor-head structured-editor-head--stacked">
        <div className="structured-editor-head-line">{crumbs}{badges}</div>
        <div className="structured-editor-head-line">
          {view}
          <div className="structured-editor-actions">{actions}</div>
          {status}
        </div>
      </div>
    );
  return (
    <div className="structured-editor-head">
      {crumbs}
      {badges}
      {view}
      {status}
      <div className="structured-editor-actions">{actions}</div>
    </div>
  );
}

// --- Colour key ----------------------------------------------------------------------

export type ColorKeyEntry = { kind: string; label: ReactNode };

// Small chips, one per kind, in the kind's colour.
export function ColorKey({ entries }: { entries: ColorKeyEntry[] }) {
  return (
    <ul className="structured-key" aria-label="Colour Key">
      {entries.map(({ kind, label }) => (
        <li key={kind} className={`pill doc-chip structured-kind-${kind}`}>
          <span className={`structured-key-swatch structured-kind-${kind}`} aria-hidden />{label}
        </li>
      ))}
    </ul>
  );
}

// --- Cards, chips and rows ----------------------------------------------------

// A section of the document: a soft card with its kind as a bar on the left
// edge, the name at the top left and its state chips (or totals) at the top right.
// Inside a SectionFolds (the editors on a phone) its name opens and folds it.
export function EditorCard({ id, kind, label, title, aside, className, children }: {
  id: string;
  kind: string;
  label: string;
  title: ReactNode;
  aside?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  const fold = useSectionFold(id);
  const body = useId();
  if (fold)
    return (
      <section id={id} data-fold-section="" className={`doc-card structured-kind-${kind}${className ? ` ${className}` : ""}${fold.open ? "" : " is-folded"}`} aria-label={label}>
        <div className="doc-card-head">
          <h3 className="doc-card-fold">
            <button type="button" className="fold-group__toggle" aria-expanded={fold.open} aria-controls={body} onClick={fold.toggle}>
              <ChevronRight size={16} aria-hidden="true" className={fold.open ? "is-open" : undefined} />
              <span className="fold-group__title">{title}</span>
            </button>
          </h3>
          {aside && <div className="doc-card-aside" hidden={!fold.open}>{aside}</div>}
        </div>
        <div id={body} className="doc-card-body" hidden={!fold.open}>
          <ErrorFoldContext.Provider value={fold.onError}>{children}</ErrorFoldContext.Provider>
        </div>
      </section>
    );
  return (
    <section id={id} className={`doc-card structured-kind-${kind}${className ? ` ${className}` : ""}`} aria-label={label}>
      <div className="doc-card-head">
        <h3>{title}</h3>
        {aside && <div className="doc-card-aside">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

// A state chip: tinted in a kind's colour, or a tone (neutral, warning).
export function Chip({ kind, tone, icon, title, children }: {
  kind?: string;
  tone?: "neutral" | "warning";
  icon?: ReactNode;
  title?: string;
  children: ReactNode;
}) {
  const classes = ["pill", "doc-chip", kind && `structured-kind-${kind}`, tone && `doc-chip--${tone}`].filter(Boolean).join(" ");
  return <span className={classes} title={title}>{icon}{children}</span>;
}

const move = <Item,>(list: Item[], index: number, by: number) => {
  const next = [...list];
  const [item] = next.splice(index, 1);
  next.splice(index + by, 0, item);
  return next;
};

// Rows moved by their handle: dragged onto another row, or the handle focused
// and moved with Up and Down (it stays focused, so the keys can keep moving it).
export function useReorder<Item>(items: Item[], editable: boolean, onMove: (next: Item[]) => void) {
  const from = useRef<number | null>(null);
  const handles = useRef<(HTMLButtonElement | null)[]>([]);
  const [over, setOver] = useState<number | null>(null);
  const moveTo = (index: number, to: number) => {
    if (!editable || index === to || to < 0 || to >= items.length) return;
    onMove(move(items, index, to - index));
    requestAnimationFrame(() => handles.current[to]?.focus());
  };
  const finish = () => { from.current = null; setOver(null); };
  return {
    // Spread on the row: it takes the drop.
    row: (index: number) => ({
      "data-drop-target": over === index || undefined,
      onDragOver: (event: DragEvent) => { if (from.current === null) return; event.preventDefault(); setOver(index); },
      onDragLeave: () => setOver((current) => (current === index ? null : current)),
      onDrop: (event: DragEvent) => {
        event.preventDefault();
        const start = from.current;
        finish();
        if (start !== null) moveTo(start, index);
      },
    }),
    // The handle at the row's start.
    handle: (index: number, name: string) => (
      <button type="button" className="doc-handle" draggable={editable} disabled={!editable} aria-label={`Move ${name}`}
        ref={(element) => { handles.current[index] = element; }}
        onDragStart={(event) => {
          from.current = index;
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", name);
          const row = event.currentTarget.closest("li");
          if (row) event.dataTransfer.setDragImage(row, 12, 12);
        }}
        onDragEnd={finish}
        onKeyDown={(event) => {
          if (event.key === "ArrowUp") { event.preventDefault(); moveTo(index, index - 1); }
          else if (event.key === "ArrowDown") { event.preventDefault(); moveTo(index, index + 1); }
        }}>
        <GripVertical size={14} aria-hidden />
      </button>
    ),
  };
}

// Whether an element is at least `min` px wide (the proposal editor's summary
// rail, Company settings › Company › Templates' columns and preview). Pass the element from a
// callback ref, so it is watched once it mounts. Layout px: live edit lays the
// page out at the width staff see and draws it scaled, so the page keeps its
// layout while an Admin edits.
export function useWiderThan(element: HTMLElement | null, min: number) {
  const [wide, setWide] = useState(false);
  // Measured before the browser paints, so a wide page never shows its narrow
  // layout first.
  useLayoutEffect(() => {
    if (!element || typeof ResizeObserver === "undefined") return;
    const check = () => setWide(element.offsetWidth >= min);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element, min]);
  return wide;
}

// --- Sections rail -------------------------------------------------------------------

export type RailItem = {
  id: string;
  href: string;
  label: ReactNode;
  kind: string;
  // A short note beside the name, e.g. "Overridden".
  note?: ReactNode;
  // The custom sections are listed under this item.
  custom?: boolean;
};

// Template sections keep their order; custom sections are dragged, or focused
// and moved with Alt+Up / Alt+Down.
export function SectionsRail({ items, sections, editable, onSections, footer }: {
  items: RailItem[];
  sections: CustomSection[];
  editable: boolean;
  onSections: (sections: CustomSection[]) => void;
  footer?: ReactNode;
}) {
  const dragFrom = useRef<number | null>(null);
  const rows = useRef<(HTMLLIElement | null)[]>([]);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const moveTo = (from: number, to: number) => {
    if (!editable || from === to || to < 0 || to >= sections.length) return;
    onSections(move(sections, from, to - from));
    // Keep the moved section focused, so the keys can keep moving it.
    requestAnimationFrame(() => rows.current[to]?.focus());
  };
  return (
    <nav className="structured-editor-rail" aria-label="Sections">
      <h3><T id="structured-editor.rail.title">Sections</T></h3>
      {editable && sections.length > 1 && (
        <p className="muted structured-rail-hint"><T id="structured-editor.rail.reorder-hint">Drag a custom section, or focus it and press Alt+Up or Alt+Down, to move it.</T></p>
      )}
      <ol>
        {items.map((item) => (
          <li key={item.id} className={`structured-rail-item structured-kind-${item.kind}`}>
            <a href={item.href}>{item.label}</a>
            {item.note && <small className="structured-rail-note">{item.note}</small>}
            {item.custom && sections.length > 0 && (
              <ol className="structured-rail-custom">
                {sections.map((section, index) => (
                  <li key={section.id} ref={(element) => { rows.current[index] = element; }} tabIndex={editable ? 0 : undefined}
                    draggable={editable} className={dragOver === index ? "structured-rail-drop" : undefined}
                    onKeyDown={(event) => {
                      if (event.target !== event.currentTarget || !event.altKey) return;
                      if (event.key === "ArrowUp") { event.preventDefault(); moveTo(index, index - 1); }
                      else if (event.key === "ArrowDown") { event.preventDefault(); moveTo(index, index + 1); }
                    }}
                    onDragStart={(event) => { dragFrom.current = index; event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", section.id); }}
                    onDragOver={(event) => { if (dragFrom.current === null) return; event.preventDefault(); setDragOver(index); }}
                    onDragLeave={() => setDragOver((current) => (current === index ? null : current))}
                    onDragEnd={() => { dragFrom.current = null; setDragOver(null); }}
                    onDrop={(event) => {
                      event.preventDefault();
                      const from = dragFrom.current;
                      dragFrom.current = null;
                      setDragOver(null);
                      if (from !== null) moveTo(from, index);
                    }}>
                    <GripVertical size={12} aria-hidden className="structured-rail-grip" />
                    <a href={`#custom-${section.id}`} draggable={false}>{section.title || <T id="structured-editor.rail.untitled">Untitled Section</T>}</a>
                    <Button variant="ghost" size="icon" aria-label={`Move ${section.title || "section"} Up`} disabled={!editable || index === 0}
                      onClick={() => onSections(move(sections, index, -1))}><ArrowUp size={12} aria-hidden /></Button>
                    <Button variant="ghost" size="icon" aria-label={`Move ${section.title || "section"} Down`} disabled={!editable || index === sections.length - 1}
                      onClick={() => onSections(move(sections, index, 1))}><ArrowDown size={12} aria-hidden /></Button>
                  </li>
                ))}
              </ol>
            )}
          </li>
        ))}
      </ol>
      {footer}
    </nav>
  );
}

// --- Phone layout ----------------------------------------------------

// At 640 px and under (usePhone) both editors are one column: a header with the
// document's name, a sticky row of section chips in place of the Sections
// rail, rows that open a sheet from the bottom of the screen, and a bar fixed
// to the bottom with Preview and Save version. The desktop layout is untouched.

// The header: a small label ("Proposal · Editing"), the document's name, then
// its chips (the version it came from, unsaved changes, the status). The name
// is drawn only when the top bar has no room for all of it.
export function PhoneHeader({ label, title, children }: { label: ReactNode; title: string; children?: ReactNode }) {
  const inTopBar = usePageTitle(title.trim());
  return (
    <header className="doc-phone-head">
      <p className="doc-phone-label">{label}</p>
      <h1 className={inTopBar ? "sr-only" : "doc-phone-title"}>{title}</h1>
      {children && <div className="doc-phone-meta">{children}</div>}
    </header>
  );
}

// A chip names the element it scrolls to (its id).
export type PhoneChip = { id: string; label: ReactNode };

// The sections as a row of chips that scrolls sideways in its own strip and
// stays at the top while the page scrolls. A tap brings the section to the
// top, under the chips, and opens it when it is folded (section-folds.tsx); the
// chip of the section on screen is filled.
export function PhoneChips({ chips }: { chips: PhoneChip[] }) {
  const bar = useRef<HTMLElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState("");
  // A tapped chip stays filled while the page scrolls to its section (also a
  // last section the page can't bring all the way up), until the person scrolls.
  const tapped = useRef("");
  const ids = chips.map((chip) => chip.id).join("\n");
  const folds = useSectionFolds();
  const open = folds?.open;
  useEffect(() => {
    const targets = ids ? ids.split("\n") : [];
    let frame = 0;
    // The section on screen: the last one whose top has reached the chips. While
    // sections fold, it is the open one's (a custom section inside it has its own chip).
    const check = () => {
      frame = 0;
      if (tapped.current) return setActive(tapped.current);
      const bottom = bar.current?.getBoundingClientRect().bottom ?? 0;
      const inOpen = open ? targets.filter((id) => open.includes(sectionOf(id)?.id ?? "")) : [];
      const shown = inOpen.length ? inOpen : targets.filter((id) => !document.getElementById(id)?.closest("[hidden]"));
      let current = shown[0] ?? "";
      for (const id of shown) {
        const top = document.getElementById(id)?.getBoundingClientRect().top;
        if (top !== undefined && top <= bottom + 24) current = id;
      }
      setActive(current);
    };
    const later = () => { if (!frame) frame = requestAnimationFrame(check); };
    const release = () => { tapped.current = ""; };
    check();
    document.addEventListener("scroll", later, { capture: true, passive: true });
    window.addEventListener("resize", later);
    for (const name of ["wheel", "touchstart", "pointerdown", "keydown"] as const) window.addEventListener(name, release, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("scroll", later, { capture: true });
      window.removeEventListener("resize", later);
      for (const name of ["wheel", "touchstart", "pointerdown", "keydown"] as const) window.removeEventListener(name, release);
    };
  }, [ids, open]);
  // The filled chip is kept in view in the strip.
  useEffect(() => {
    const list = strip.current;
    const chip = list?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!list || !chip) return;
    const [outer, inner] = [list.getBoundingClientRect(), chip.getBoundingClientRect()];
    if (inner.left < outer.left || inner.right > outer.right) list.scrollBy({ left: inner.left - outer.left - (outer.width - inner.width) / 2 });
  }, [active]);
  const go = (id: string) => {
    const target = document.getElementById(id);
    if (!target) return;
    tapped.current = id;
    folds?.show(id);
    bringUnderChips(target);
    setActive(id);
  };
  return (
    <nav ref={bar} className="doc-phone-chips" aria-label="Sections">
      <div ref={strip} className="doc-phone-chip-strip">
        {chips.map((chip) => (
          <button key={chip.id} type="button" className="doc-phone-chip" aria-current={active === chip.id ? "true" : undefined} onClick={() => go(chip.id)}>
            {chip.label}
          </button>
        ))}
      </div>
    </nav>
  );
}

// The bar fixed to the bottom of the screen: the total or the draft's state on
// the left, Preview and Save version on the right. It stays above the home
// indicator, and the page gets room under its last row for it (its height, in
// --doc-phone-bar, editor-chrome.css).
export function PhoneBar({ start, children }: { start: ReactNode; children: ReactNode }) {
  const [bar, setBar] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (!bar) return;
    const root = document.documentElement;
    const measure = () => root.style.setProperty("--doc-phone-bar", `${Math.ceil(bar.getBoundingClientRect().height)}px`);
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(bar);
    return () => {
      observer?.disconnect();
      root.style.removeProperty("--doc-phone-bar");
    };
  }, [bar]);
  return (
    <div ref={setBar} className="doc-phone-bar" role="region" aria-label="Bottom Bar">
      <div className="doc-phone-bar-start">{start}</div>
      <div className="doc-phone-bar-actions">{children}</div>
    </div>
  );
}

// Column headings over a list of phone rows.
export function PhoneRowsHead({ start, end }: { start: ReactNode; end?: ReactNode }) {
  return (
    <div className="doc-phone-rows-head" aria-hidden="true">
      <span>{start}</span>
      {end && <span>{end}</span>}
    </div>
  );
}

// One row on a phone: the name (and what goes under it) on the left, the
// price or course on the right and "⋯" at the end, which opens its sheet.
// With no `onOpen` (read-only) there is no "⋯".
export function PhoneRow({ name, label, under, end, onOpen }: {
  name: ReactNode;
  // The row's name in words, for "More for …".
  label: string;
  under?: ReactNode;
  end?: ReactNode;
  onOpen?: () => void;
}) {
  return (
    <li className="doc-phone-row">
      <span className="doc-phone-row-main">
        <span className="doc-phone-row-name">{name}</span>
        {under}
      </span>
      {end !== undefined && end !== null && end !== false && <span className="doc-phone-row-end">{end}</span>}
      {onOpen && (
        <button type="button" className="doc-phone-more" aria-label={`More for ${label}`} onClick={onOpen}>
          <MoreHorizontal size={18} aria-hidden />
        </button>
      )}
    </li>
  );
}

// A full-width dashed button under a list: "+ Add a custom item".
export function PhoneAdd({ disabled, onClick, children }: { disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="doc-phone-add" disabled={disabled} onClick={onClick}>
      <Plus size={16} aria-hidden />{children}
    </button>
  );
}

// A section's total, in a tinted row at its end ("Food total").
export function PhoneTotal({ label, name, cents }: { label: ReactNode; name: string; cents: number }) {
  return (
    <p className="doc-phone-total">
      <span>{label}</span>
      <strong aria-label={name}>{formatCents(cents)}</strong>
    </p>
  );
}

// The sheet a row's "⋯" opens: its name and where it comes from, its fields
// as full-width inputs, then its buttons (SheetActions). Esc, a swipe down and
// Done close it; changes are already in the draft.
export function RowSheet({ title, description, onClose, actions, children }: {
  title: ReactNode;
  description?: ReactNode;
  onClose: () => void;
  actions: ReactNode;
  children?: ReactNode;
}) {
  return (
    <DetailDrawer open sheet="bottom" onClose={onClose} title={title} description={description} footer={actions}>
      {children}
    </DetailDrawer>
  );
}

// A labelled field in a sheet: the label over a full-width input.
export function SheetField({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <label className="doc-sheet-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

// A sheet's buttons: Move up and Move down, Remove, then Done. Without `move`
// or `onRemove` those are left out; Done alone takes the whole row.
export function SheetActions({ move, onRemove, removeLabel, onDone, editable = true }: {
  move?: { index: number; count: number; onMove: (by: number) => void };
  onRemove?: () => void;
  removeLabel?: ReactNode;
  onDone: () => void;
  editable?: boolean;
}) {
  return (
    <>
      {move && (
        <>
          <Button variant="outline" disabled={!editable || move.index <= 0} onClick={() => move.onMove(-1)}>
            <ArrowUp size={16} aria-hidden /><T id="structured-editor.sheet.move-up">Move Up</T>
          </Button>
          <Button variant="outline" disabled={!editable || move.index >= move.count - 1} onClick={() => move.onMove(1)}>
            <ArrowDown size={16} aria-hidden /><T id="structured-editor.sheet.move-down">Move Down</T>
          </Button>
        </>
      )}
      {onRemove && (
        <Button variant="destructive-outline" disabled={!editable} onClick={onRemove}>
          {removeLabel ?? <T id="structured-editor.sheet.remove">Remove</T>}
        </Button>
      )}
      <Button onClick={onDone}><T id="structured-editor.sheet.done">Done</T></Button>
    </>
  );
}

// --- One editor at a time --------------------------------------------------------------

export type LockState =
  | { status: "pending" }
  | { status: "mine" }
  | { status: "held"; lock: ProposalEditLock }
  | { status: "lost"; lock: ProposalEditLock }
  | { status: "refused"; message: string };

// Takes the lock on open, renews it while open and frees it on close. Someone
// else holding it leaves this person read-only until they take over.
// `enabled` false (not loaded yet, or no right to edit) takes nothing.
export function useEditLock(take: (takeOver: boolean) => Promise<ProposalEditLock>, release: () => Promise<unknown>, enabled = true) {
  const [lock, setLock] = useState<LockState>({ status: "pending" });
  const takeRef = useRef(take);
  const releaseRef = useRef(release);
  takeRef.current = take;
  releaseRef.current = release;
  const acquire = useCallback(async (takeOver: boolean) => {
    try {
      const result = await takeRef.current(takeOver);
      setLock(result.mine ? { status: "mine" } : { status: "held", lock: result });
    } catch (cause) {
      setLock({ status: "refused", message: (cause as Error).message });
    }
  }, []);
  useEffect(() => { if (enabled) void acquire(false); }, [acquire, enabled]);
  const mine = lock.status === "mine";
  useEffect(() => {
    if (!mine) return;
    const renew = setInterval(() => {
      takeRef.current(false)
        .then((result) => { if (!result.mine) setLock({ status: "lost", lock: result }); })
        .catch(() => { /* the next renewal tries again */ });
    }, EDIT_LOCK_RENEW_SECONDS * 1000);
    return () => {
      clearInterval(renew);
      void releaseRef.current().catch(() => undefined);
    };
  }, [mine]);
  return { lock, mine, takeOver: () => acquire(true) };
}

const holderName = (lock: LockState) => (lock.status === "held" || lock.status === "lost" ? lock.lock.holder?.name || "Someone" : "Someone");

// The read-only notice with Take over, and the notice once someone took over.
// `held` and `lost` word it for the document ("this proposal", "this BEO").
export function EditLockNotice({ lock, onTakeOver, held, lost }: {
  lock: LockState;
  onTakeOver: () => Promise<void>;
  held: (values: { name: string; since: string }) => ReactNode;
  lost: (values: { name: string }) => ReactNode;
}) {
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      {lock.status === "held" && (
        <div role="status" className="warning-message doc-editor-lock">
          {held({ name: holderName(lock), since: lock.lock.since ? formatBusinessDateTime(new Date(lock.lock.since)) : "" })}{" "}
          <Button variant="outline" onClick={() => setConfirm(true)}><T id="proposal-editor.lock.take-over">Take Over</T></Button>
        </div>
      )}
      {lock.status === "lost" && <p role="alert" className="warning-message">{lost({ name: holderName(lock) })}</p>}
      {lock.status === "refused" && <ErrorText message={lock.message} />}
      <ConfirmationDialog open={confirm} onClose={() => setConfirm(false)}
        title={<T id="proposal-editor.lock.take-over-title">Take over editing?</T>}
        confirmLabel={<T id="proposal-editor.lock.take-over">Take Over</T>}
        onConfirm={async () => { setConfirm(false); await onTakeOver(); }}>
        <T id="proposal-editor.lock.take-over-body" values={{ name: holderName(lock) }}>
          {"{name} can't save their changes once you take over."}
        </T>
      </ConfirmationDialog>
    </>
  );
}
