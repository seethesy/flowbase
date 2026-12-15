import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import { EDIT_LOCK_RENEW_SECONDS, type ProposalEditLock } from "../../../../shared/proposals";
import type { CustomSection } from "../../../../shared/structured-document";
import { formatBusinessDateTime } from "../../../../shared/time";
import { T } from "../../../app/copy";
import { Button, ConfirmationDialog, ErrorText } from "../../../components/shared";

// The document editors' shared frame. The proposal editor
// and the BEO editor use the same toolbar, colour key, Sections rail and
// one-editor-at-a-time lock, so the two look and work alike.

// --- Toolbar -------------------------------------------------------------------------

export function EditorToolbar({ crumbs, state, actions }: { crumbs: ReactNode; state: ReactNode; actions: ReactNode }) {
  return (
    <div className="structured-editor-head">
      {crumbs}
      <span className="structured-editor-state" role="status">{state}</span>
      <div className="structured-editor-actions">{actions}</div>
    </div>
  );
}

// --- Colour key ----------------------------------------------------------------------

export type ColorKeyEntry = { kind: string; label: ReactNode };

export function ColorKey({ entries }: { entries: ColorKeyEntry[] }) {
  return (
    <ul className="structured-key" aria-label="Colour key">
      {entries.map(({ kind, label }) => <li key={kind}><span className={`structured-key-swatch structured-kind-${kind}`} aria-hidden />{label}</li>)}
    </ul>
  );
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

const move = <Item,>(list: Item[], index: number, by: number) => {
  const next = [...list];
  const [item] = next.splice(index, 1);
  next.splice(index + by, 0, item);
  return next;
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
                    <a href={`#custom-${section.id}`} draggable={false}>{section.title || <T id="structured-editor.rail.untitled">Untitled section</T>}</a>
                    <Button variant="ghost" size="icon" aria-label={`Move ${section.title || "section"} up`} disabled={!editable || index === 0}
                      onClick={() => onSections(move(sections, index, -1))}><ArrowUp size={12} aria-hidden /></Button>
                    <Button variant="ghost" size="icon" aria-label={`Move ${section.title || "section"} down`} disabled={!editable || index === sections.length - 1}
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
          <Button variant="outline" onClick={() => setConfirm(true)}><T id="proposal-editor.lock.take-over">Take over</T></Button>
        </div>
      )}
      {lock.status === "lost" && <p role="alert" className="warning-message">{lost({ name: holderName(lock) })}</p>}
      {lock.status === "refused" && <ErrorText message={lock.message} />}
      <ConfirmationDialog open={confirm} onClose={() => setConfirm(false)}
        title={<T id="proposal-editor.lock.take-over-title">Take over editing?</T>}
        confirmLabel={<T id="proposal-editor.lock.take-over">Take over</T>}
        onConfirm={async () => { setConfirm(false); await onTakeOver(); }}>
        <T id="proposal-editor.lock.take-over-body" values={{ name: holderName(lock) }}>
          {"{name} can't save their changes once you take over."}
        </T>
      </ConfirmationDialog>
    </>
  );
}
