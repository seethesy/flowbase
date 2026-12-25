import { useCallback, useEffect, useState } from "react";
import { Lock, Undo2, Users, X } from "lucide-react";
import type { NoteDocSummary, NoteSpace, PlaceNotes } from "../../../shared/notes";
import { T, useCopy } from "../../app/copy";
import { ListLimit } from "../../components/shared";
import { SegmentedControl } from "../../components/ui/segmented-control";
import { notesApi } from "../../services/notes";
import "./notes.css";

// The two spaces of a place's notes, wherever they are listed: the switch says
// who reads a note before anything is typed, each side with its count, and the
// Personal badge stays in sight while the person's own notes show. Someone who
// may not read a place's Company notes has no switch, only the badge.

export function PersonalBadge() {
  return <span className="pill pill--info note-personal"><Lock size={12} aria-hidden /><T id="notes.spaces.personal">Personal</T></span>;
}

export function NoteSpaceSwitch({ notes, space, onChange }: { notes: PlaceNotes; space: NoteSpace; onChange: (space: NoteSpace) => void }) {
  const company = useCopy("notes.spaces.company", "Company · {count}", { count: notes.company.count });
  const personal = useCopy("notes.spaces.mine", "My Notes · {count}", { count: notes.personal.count });
  return (
    <div className="note-spaces">
      {notes.readsCompany && <SegmentedControl quiet label="Notes Shown" value={space} onChange={onChange}
        options={[
          { value: "company", label: company, icon: <Users size={14} /> },
          { value: "personal", label: personal, icon: <Lock size={14} /> },
        ]} />}
      {space === "personal" && <PersonalBadge />}
    </div>
  );
}

// Under a space's notes. The pages' Company notes are by title, all others by
// their last change.
export function NotesLimit({ notes, space, onPage }: { notes: PlaceNotes | undefined; space: NoteSpace; onPage: boolean }) {
  return (
    <ListLimit more={notes?.[space].more}>
      {onPage && space === "company"
        ? <T id="notes.limit.by-title">Only the first 500 notes are listed, by title.</T>
        : <T id="notes.limit.last-changed">Only the 500 notes changed last are listed.</T>}
    </ListLimit>
  );
}

const UNDO_MS = 10_000;

// "Deleted <title>. Undo", for a few seconds after a note is deleted.
export function useDeletedNote(onRestored: () => unknown) {
  const [deleted, setDeleted] = useState<NoteDocSummary | null>(null);
  useEffect(() => {
    if (!deleted) return;
    const timer = window.setTimeout(() => setDeleted(null), UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [deleted]);
  const remove = useCallback(async (note: { id: string }) => setDeleted(await notesApi.archive(note.id)), []);
  const toast = deleted && (
    <div role="status" className="toast undo-toast">
      <span><T id="notes.list.deleted" values={{ title: deleted.title }}>{"Deleted {title}."}</T></span>
      <button type="button" className="undo-toast__undo"
        onClick={() => void notesApi.restore(deleted.id).then(onRestored).then(() => setDeleted(null))}>
        <Undo2 size={14} />
        <T id="notes.list.undo">Undo</T>
      </button>
      <button type="button" aria-label="Dismiss" className="undo-toast__close" onClick={() => setDeleted(null)}>
        <X size={14} />
      </button>
    </div>
  );
  return { remove, toast };
}
