import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Pencil } from "lucide-react";
import { T, useCopy } from "../../app/copy";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { queryClient } from "../../app/queryClient";
import { useResource } from "../../app/useResource";
import { Button, EmptyState, ErrorText, LoadingSkeleton, Section } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { areaNoteKeys, areaNoteKeySchema, areaNoteTab, type AreaNote, type AreaNoteKey } from "../../../shared/area-notes";
import { designTabNames, type DesignTab } from "../../../shared/marketing";
import { areaNotesApi } from "../../services/area-notes";
import { dateTimeLabel } from "../inventory/inventory-labels";
import "./heading-overview.css";

// The Marketing tabs' notes (FLOW-341 A2): one shared text per tab, which
// anyone who sees Marketing may edit. FLOW-853: they show in one place, the
// "Tab notes" section at the top of Marketing › Notes; each tab's header links
// to its note there (MarketingTabLinks, ?note=<tab>). A tab with no text isn't
// listed; "Add a note for a tab" starts one. The notes stay stored per tab.

const tabName = (key: AreaNoteKey) => designTabNames[areaNoteTab(key) as DesignTab];
const tabNoteId = (key: AreaNoteKey) => `tab-note-${areaNoteTab(key)}`;
// Every screen that shows a tab note (this section, the headers' dots) reads
// fresh text after a save.
const refreshTabNotes = () => queryClient.invalidateQueries({ queryKey: ["area-notes"] });

// The editor, as on the old Notes card: the text, Save notes, and who saved
// it last.
function NotesForm({ note, label, onSaved, onCancel }: { note: AreaNote; label: string; onSaved: () => void; onCancel: () => void }) {
  const [value, setValue] = useState(note.body);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <form className="area-notes" onSubmit={async (event) => {
      event.preventDefault();
      setBusy(true);
      setError("");
      try {
        await areaNotesApi.save(note.key, value);
        await refreshTabNotes();
        onSaved();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setBusy(false);
      }
    }}>
      <textarea aria-label={label} rows={8} maxLength={20000} value={value} autoFocus
        onChange={(event) => setValue(event.target.value)} />
      <ErrorText message={error} />
      <div className="area-notes__footer">
        <Button type="submit" disabled={busy || value === note.body}><T id="heading-overview.notes.save">Save notes</T></Button>
        <Button type="button" variant="ghost" onClick={onCancel}><T id="tab-notes.cancel">Cancel</T></Button>
      </div>
    </form>
  );
}

// One tab's note: its name, its text and Edit; Edit opens the editor in place.
function TabNote({ note, editing, onEdit, onDone }: { note: AreaNote; editing: boolean; onEdit: () => void; onDone: () => void }) {
  const name = tabName(note.key);
  const label = useCopy("tab-notes.textbox", "{tab} notes", { tab: name });
  const [saved, setSaved] = useState(false);
  const headingId = `${tabNoteId(note.key)}-heading`;
  return (
    <section id={tabNoteId(note.key)} className="tab-note" aria-labelledby={headingId}>
      <div className="tab-note__head">
        <h3 id={headingId}>{name}</h3>
        {!editing && (
          <Button variant="ghost" onClick={() => { setSaved(false); onEdit(); }}>
            <Pencil aria-hidden size={14} /> <T id="tab-notes.edit">Edit</T>
          </Button>
        )}
      </div>
      {editing
        ? <NotesForm note={note} label={label} onSaved={() => { setSaved(true); onDone(); }} onCancel={onDone} />
        : <p className="tab-note__text">{note.body}</p>}
      {!editing && (
        <div className="area-notes__footer">
          {saved && <span role="status"><T id="heading-overview.notes.saved">Notes saved.</T></span>}
          {note.updatedAt && (
            <span className="area-notes__meta">
              <T id="heading-overview.notes.last-saved" values={{ name: note.updatedByName ?? "", when: dateTimeLabel(note.updatedAt) }}>
                {"Last saved by {name}, {when}"}
              </T>
            </span>
          )}
        </div>
      )}
    </section>
  );
}

// Marketing › Notes' "Tab notes": one note per tab that has text, in the tabs'
// order. ?note=<tab> (a tab header's Notes link) scrolls to that tab's note,
// and starts one when the tab has none yet.
export function TabNotes() {
  const notes = useResource(["area-notes", "list"], areaNotesApi.list);
  const [params] = useSearchParams();
  const asked = areaNoteKeySchema.safeParse(params.get("note") ? `marketing.${params.get("note")}` : "");
  const focus = asked.success ? asked.data : null;
  const [editing, setEditing] = useState<AreaNoteKey | null>(null);
  // A tab picked in "Add a note for a tab", or asked for by a header link,
  // that has no text yet: shown with an empty editor until saved.
  const [started, setStarted] = useState<AreaNoteKey | null>(null);
  const listed = notes.data ?? [];
  const missing = (key: AreaNoteKey | null) => key !== null && notes.data !== undefined && !listed.some((note) => note.key === key);
  // The tab a header link asked for: its note in view, or a new one started.
  const scrolled = useRef<string | null>(null);
  useEffect(() => {
    if (!focus || !notes.data || scrolled.current === focus) return;
    scrolled.current = focus;
    if (missing(focus)) {
      setStarted(focus);
      setEditing(focus);
    }
    window.requestAnimationFrame(() => document.getElementById(`tab-note-${areaNoteTab(focus)}`)?.scrollIntoView({ block: "start" }));
    // missing reads notes.data, which is in the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, notes.data]);
  const blank = (key: AreaNoteKey): AreaNote => ({ key, body: "", updatedAt: null, updatedByName: null });
  const shown = [...listed, ...(missing(started) ? [blank(started!)] : [])]
    .sort((a, b) => areaNoteKeys.indexOf(a.key) - areaNoteKeys.indexOf(b.key));
  const addLabel = useCopy("tab-notes.add", "Add a note for a tab");
  const free = areaNoteKeys.filter((key) => !shown.some((note) => note.key === key));
  const start = (key: AreaNoteKey) => {
    setStarted(key);
    setEditing(key);
    window.requestAnimationFrame(() => document.getElementById(`tab-note-${areaNoteTab(key)}`)?.scrollIntoView({ block: "nearest" }));
  };
  return (
    <Section title={<T id="tab-notes.title">Tab notes</T>}
      action={free.length > 0 && (
        <LayoutItem id="tab-notes.add" name="Add a note for a tab">
          <Dropdown aria-label={addLabel} placeholder={addLabel} variant="filter" value=""
            options={free.map((key) => ({ value: key, label: tabName(key), text: tabName(key) }))}
            onValueChange={(value) => start(value as AreaNoteKey)} />
        </LayoutItem>
      )}>
      {notes.error ? <ErrorText message={notes.error} />
        : !notes.data ? <LoadingSkeleton />
        : !shown.length ? <EmptyState title={<T id="tab-notes.empty">No tab has notes yet</T>} description={<T id="tab-notes.empty-hint">Add a note for a tab to keep its plans and reminders here.</T>} />
        : (
          <div className="tab-notes">
            {shown.map((note) => (
              <TabNote key={note.key} note={note} editing={editing === note.key}
                onEdit={() => setEditing(note.key)}
                onDone={() => {
                  setEditing(null);
                  // Saved, the list has it if it has text; dropped, it goes.
                  if (started === note.key) setStarted(null);
                }} />
            ))}
          </div>
        )}
    </Section>
  );
}
