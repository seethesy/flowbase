import { useCallback, useRef, useState, type ReactNode, type RefObject } from "react";
import { MoreHorizontal, Plus, StickyNote } from "lucide-react";
import { newNoteTitle, type NoteDoc, type NoteDocSummary, type NotePlace, type NoteSpace, type PlaceNotes } from "../../../shared/notes";
import { noteChangedAt } from "../../../shared/version-history";
import { T } from "../../app/copy";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { showSaved } from "../../app/saved-value";
import { useResource } from "../../app/useResource";
import { Button, DetailDrawer, EmptyState, ErrorText, LoadingSkeleton, Section } from "../../components/shared";
import { confirmDialog } from "../../components/shared/dialog";
import { usePhone } from "../../components/shared/use-phone";
import { Dropdown } from "../../components/ui/Dropdown";
import { notesApi } from "../../services/notes";
import { CardPlace, ExpandButton, ExpandingBody, useCardExpansion } from "./expanded-card";
import { mayLeaveNote, NoteText, NoteTitle, renameIn } from "./note-doc";
import { NoteSpaceSwitch, NotesLimit, PersonalBadge, useDeletedNote } from "./note-spaces";
import { useKeyboardInset } from "./keyboard-inset";
import { useOpenNote } from "./use-open-note";
import "./notes.css";

// The Notes card: a place's notes in two spaces, Company and My notes, several
// titled notes in each, one open at a time. It takes the place; who may add
// and change what is the API's answer. A card that shows one of several
// places (Marketing › Notes' Tab notes) names itself with `title` and puts
// its picker in the header with `tools`. On a phone the card
// lists the notes, and one opens over the whole screen. Expand shows the same
// card as a large panel over the page.

// Notes shown by title before the rest go into the More menu.
const TITLES_SHOWN = 5;

type Flush = () => Promise<boolean>;

const placeKey = (place: NotePlace) => ["notes", "place", place.kind, place.key];
const usePlaceNotes = (place: NotePlace) => useResource(placeKey(place), () => notesApi.places(place));
const useNote = (id: string) => useResource(["notes", "doc", id], () => notesApi.get(id));

// What the card opens with, loaded ahead of it: the titles and the newest Company note.
export function NotesCardData({ place }: { place: NotePlace }) {
  const first = usePlaceNotes(place).data?.company.notes[0];
  return first ? <NoteData id={first.id} /> : null;
}
function NoteData({ id }: { id: string }) {
  useNote(id);
  return null;
}

export function NotesCard({ place, title: named, tools }: { place: NotePlace; title?: ReactNode; tools?: ReactNode }) {
  const listKey = placeKey(place);
  const listed = usePlaceNotes(place);
  const phone = usePhone();
  const [chosenSpace, setSpace] = useState<NoteSpace>("company");
  // Someone who may not read the place's Company notes has only their own.
  const space = listed.data?.readsCompany === false ? "personal" : chosenSpace;
  // The note open in each space.
  const [chosen, setChosen] = useState<Partial<Record<NoteSpace, string>>>({});
  // The note just made here, whose title is ready to be typed over.
  const [made, setMade] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const flush = useRef<Flush | null>(null);
  const deleted = useDeletedNote(listed.reload);
  const expansion = useCardExpansion(`notes-card.${place.kind}.${place.key}.expanded`);
  // A change made here shows at once; the list loads again behind it.
  const relist = (change: (notes: NoteDocSummary[]) => NoteDocSummary[]) => {
    showSaved(listKey, (now: PlaceNotes | undefined) => {
      if (!now) return now;
      const changed = change(now[space].notes);
      return { ...now, [space]: { ...now[space], count: changed.length, notes: changed } };
    }, { loadsAgain: true });
    listed.reload();
  };

  const notes = listed.data?.[space].notes;
  const open = notes?.find((note) => note.id === chosen[space]) ?? notes?.[0];
  // The newest note opens first, and stays open while others change.
  if (open && chosen[space] !== open.id) setChosen({ ...chosen, [space]: open.id });
  const mayAdd = space === "personal" || Boolean(listed.data?.canAdd);

  // What is typed in the open note is saved before another takes its place.
  const leaving = async (then: () => void | Promise<void>) => {
    if (!(await mayLeaveNote(flush.current))) return;
    setMade(null);
    await then();
  };
  const choose = (id: string) => leaving(() => {
    setChosen((now) => ({ ...now, [space]: id }));
    setSheet(true);
  });
  const add = () => leaving(async () => {
    setBusy(true);
    setError("");
    try {
      const note = await notesApi.create({ title: newNoteTitle, space, place });
      showSaved(["notes", "doc", note.id], note);
      relist((now) => [note, ...now]);
      setChosen((now) => ({ ...now, [space]: note.id }));
      setMade(note.id);
      setSheet(true);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  });
  const remove = async (note: NoteDocSummary) => {
    const ok = await confirmDialog({
      title: <T id="notes.card.delete-ask" values={{ title: note.title }}>{"Delete {title}?"}</T>,
      confirmLabel: <T id="notes.list.delete">Delete</T>,
      tone: "danger",
    });
    if (!ok) return;
    setError("");
    try {
      await deleted.remove(note);
      setSheet(false);
      relist((now) => now.filter((each) => each.id !== note.id));
    } catch (cause) {
      setError((cause as Error).message);
    }
  };

  const newNote = <><Plus size={14} aria-hidden /><T id="notes.card.new">New Note</T></>;
  const note = open && (
    <CardNote key={open.id} id={open.id} isNew={made === open.id} flush={flush} onChanged={listed.reload} onDelete={() => void remove(open)} />
  );
  const title = named ?? <T id="notes.card.title">Notes</T>;
  const addButton = mayAdd && listed.data && (
    <Button variant="outline" disabled={busy} onClick={() => void add()}>{newNote}</Button>
  );
  return (<>
    <Section title={title} action={<>
      {tools}
      {addButton && <LayoutItem id="notes.card.new" name="New Note">{addButton}</LayoutItem>}
      <LayoutItem id="notes.card.expand" name="Expand Notes"><ExpandButton expansion={expansion} /></LayoutItem>
    </>}>
      <LayoutItem id="notes.card.body" name="Notes Body"><CardPlace expansion={expansion} /></LayoutItem>
    </Section>
    <ExpandingBody expansion={expansion} title={title} actions={addButton} over={deleted.toast}>
      <div className="notes-card">
        <ErrorText message={listed.error || error} />
        {!listed.data && !listed.error && <LoadingSkeleton compact />}
        {listed.data && <NoteSpaceSwitch notes={listed.data} space={space} onChange={(next) => void leaving(() => setSpace(next))} />}
        {notes && !open && (
          <EmptyState compact icon={StickyNote}
            title={space === "company" ? <T id="notes.card.no-company">No company notes yet</T> : <T id="notes.card.no-personal">No personal notes yet</T>}
            action={mayAdd ? { label: newNote, onClick: () => void add() } : undefined} />
        )}
        {notes && open && (phone ? (
          <NoteRows notes={notes} onOpen={(id) => void choose(id)} />
        ) : (
          <div className="notes-card__notes">
            <NoteTitles notes={notes} open={open} onOpen={(id) => void choose(id)} />
            <div className="notes-card__note" role="tabpanel" aria-label={open.title}>{note}</div>
          </div>
        ))}
        <NotesLimit notes={listed.data} space={space} onPage={place.kind === "page"} />
      </div>
    </ExpandingBody>
    {phone && sheet && open && (
      <NoteSheet personal={space === "personal"} onClose={() => void leaving(() => setSheet(false))}>{note}</NoteSheet>
    )}
  </>);
}

// The notes by title, the open one marked; the ones that don't fit are in More.
function NoteTitles({ notes, open, onOpen }: { notes: NoteDocSummary[]; open: NoteDocSummary; onOpen: (id: string) => void }) {
  const first = notes.slice(0, TITLES_SHOWN);
  const shown = first.includes(open) ? first : [...first.slice(0, -1), open];
  const rest = notes.filter((note) => !shown.includes(note));
  return (
    <div className="notes-card__titles">
      <div role="tablist" aria-label="Notes"
        onKeyDown={(event) => {
          const step = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 0;
          if (!step) return;
          event.preventDefault();
          const index = (shown.indexOf(open) + step + shown.length) % shown.length;
          onOpen(shown[index].id);
          event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=tab]")[index]?.focus();
        }}>
        {shown.map((note) => (
          <button key={note.id} type="button" role="tab" aria-selected={note === open} tabIndex={note === open ? 0 : -1} title={note.title}
            onClick={() => note !== open && onOpen(note.id)}>
            {note.title}
          </button>
        ))}
      </div>
      {rest.length > 0 && (
        <Dropdown variant="filter" aria-label="More Notes" value="" summary={<T id="notes.card.more" values={{ count: rest.length }}>{"More · {count}"}</T>}
          options={rest.map((note) => ({ value: note.id, label: note.title, text: note.title }))}
          onValueChange={onOpen} />
      )}
    </div>
  );
}

// On a phone: a row per note, with who changed it last and when.
function NoteRows({ notes, onOpen }: { notes: NoteDocSummary[]; onOpen: (id: string) => void }) {
  return (
    <ul className="notes-card__rows" aria-label="Notes">
      {notes.map((note) => (
        <li key={note.id}>
          <button type="button" onClick={() => onOpen(note.id)}>
            <span>{note.title}</span>
            <small className="muted">{[note.updatedBy, noteChangedAt(note.updatedAt)].filter(Boolean).join(" · ")}</small>
          </button>
        </li>
      ))}
    </ul>
  );
}

function NoteSheet({ personal, onClose, children }: { personal: boolean; onClose: () => void; children: ReactNode }) {
  useKeyboardInset();
  return (
    <DetailDrawer open sheet="full" onClose={onClose}
      title={<span className="note-sheet__title"><T id="notes.card.title">Notes</T>{personal && <PersonalBadge />}</span>}>
      <div className="note-sheet">{children}</div>
    </DetailDrawer>
  );
}

type CardNoteProps = {
  id: string;
  isNew: boolean;
  flush: RefObject<Flush | null>;
  onChanged: () => void;
  onDelete: () => void;
};

function CardNote(props: CardNoteProps) {
  const note = useNote(props.id);
  if (note.error) return <ErrorText message={note.error} />;
  if (!note.data) return <LoadingSkeleton compact />;
  return <OpenCardNote {...props} doc={note.data} onSaved={note.replace} />;
}

// The open note: its title and menu, its text and footer.
function OpenCardNote({ doc, onSaved, isNew, flush, onChanged, onDelete }: Omit<CardNoteProps, "id"> & { doc: NoteDoc; onSaved: (doc: NoteDoc) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const note = useOpenNote(doc, (saved) => {
    onSaved(saved);
    onChanged();
  });
  // The card saves this note before it shows another.
  const attach = useCallback((element: HTMLDivElement | null) => {
    box.current = element;
    flush.current = element ? note.flush : null;
  }, [flush, note.flush]);
  return (
    <div className="card-note" ref={attach}>
      <div className="card-note__heading">
        {doc.canEdit ? <NoteTitle note={note} selected={isNew} /> : <h3>{doc.title}</h3>}
        {doc.canEdit && (
          <Dropdown variant="button" className="card-note__menu" aria-label="Note Menu" value="" summary={<MoreHorizontal size={16} aria-hidden />}
            options={[
              { value: "rename", label: <T id="notes.list.rename">Rename</T>, text: "Rename" },
              { value: "delete", label: <T id="notes.list.delete">Delete</T>, text: "Delete", danger: true },
            ]}
            onValueChange={(choice) => (choice === "delete" ? onDelete() : renameIn(box.current))} />
        )}
      </div>
      <NoteText note={note} />
    </div>
  );
}
