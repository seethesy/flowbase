import { lazy, useEffect, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import { Pin, PinOff, Plus, StickyNote } from "lucide-react";
import { newNoteTitle, type NoteDoc, type NoteDocSummary, type NoteHeading, type NotePlace, type NoteSpace } from "../../../shared/notes";
import { areaNoteTab, type AreaNoteKey } from "../../../shared/area-notes";
import { designTabNames, type DesignTab } from "../../../shared/marketing";
import { formatBusinessDateTime } from "../../../shared/time";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { T } from "../../app/copy";
import { useBackState } from "../../app/back-state";
import { useResource } from "../../app/useResource";
import { queryClient } from "../../app/queryClient";
import { showSaved } from "../../app/saved-value";
import { Button, EmptyState, ErrorText, LoadingSkeleton, PageHeader, RecordBubble, Section } from "../../components/shared";
import { notesApi } from "../../services/notes";
import { NoteText, NoteTitle, PinnedNotesCard } from "./note-doc";
import { NoteSpaceSwitch, NotesLimit, PersonalBadge, useDeletedNote } from "./note-spaces";
import { useOpenNote } from "./use-open-note";
import { VersionHistoryButton } from "./version-history";
import { RecordPageLayout } from "../../app/live-edit/record-page";
import { usePermissions } from "../../app/permissions";
import { TabNotes } from "../home/tab-notes";
import "./notes.css";

const NotFoundPage = lazy(() => import("../home/help").then((module) => ({ default: module.NotFoundPage })));

// The Notes tab on Staffing, Marketing and Documents (the pages' Company notes,
// the same on all three, pinned first, and the person's own notes made on that
// tab; Marketing's with its tabs' notes above), a note's own page, and the
// block with the pinned note.

const headingNames: Record<NoteHeading, ReactNode> = {
  staffing: <T id="notes.list.eyebrow.staffing">Staffing</T>,
  marketing: <T id="notes.list.eyebrow.marketing">Marketing</T>,
  documents: <T id="notes.list.eyebrow.documents">Documents</T>,
};

// Every notes screen reads the same data, so a change on one tab shows on the
// others.
const refreshNotes = () => queryClient.invalidateQueries({ queryKey: ["notes"] });

// The note just made on a tab: its page opens with the title ready to be typed
// over.
const justMade = { id: "" };

// The pinned note as a page block.
export function PinnedNoteBlock() {
  return (
    <Section title={<T id="notes.pinned-card.title">Notes</T>}>
      <PinnedNotesCard />
    </Section>
  );
}

function NoteRow({ note, onDelete }: { note: NoteDocSummary; onDelete: () => Promise<unknown> }) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [error, setError] = useState("");
  const act = async (action: () => Promise<unknown>) => {
    setError("");
    try {
      await action();
      await refreshNotes();
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  return (
    <li className="notes-list__row" aria-label={note.title} data-pinned={note.pinned || undefined}>
      <div className="notes-list__main">
        {renaming === null ? (
          <Link to={`/notes/${note.id}`} className="notes-list__title tap-target">{note.title}</Link>
        ) : (
          <form
            className="notes-list__rename"
            onSubmit={(event) => {
              event.preventDefault();
              void act(() => notesApi.rename(note.id, renaming.trim())).then(() => setRenaming(null));
            }}
          >
            <input aria-label={`New Title for ${note.title}`} value={renaming} maxLength={200} autoFocus onChange={(event) => setRenaming(event.target.value)} />
            <Button shortcut="save" type="submit" disabled={!renaming.trim()}><T id="notes.list.save-title">Save</T></Button>
            <Button type="button" variant="ghost" shortcut="cancel-editing" data-drops="" onClick={() => setRenaming(null)}><T id="notes.list.cancel">Cancel</T></Button>
          </form>
        )}
        {note.pinned && <span className="status-pill"><T id="notes.list.pinned">Pinned</T></span>}
        <small className="muted">
          <T id="notes.list.edited" values={{ name: note.updatedBy ?? "—", when: formatBusinessDateTime(note.updatedAt) }}>{"Last edited by {name}, {when}"}</T>
          {note.source && <> · <PlacedOn source={note.source} /></>}
        </small>
      </div>
      {renaming === null && (
        <div className="notes-list__actions">
          {/* everyone who reads a note sees its History. */}
          <VersionHistoryButton note={note} flush={async () => true} version={() => note.updatedAt}
            onRestored={() => void refreshNotes()} onReload={refreshNotes} />
          {note.canEdit && <>
          <Button variant="ghost" onClick={() => setRenaming(note.title)}><T id="notes.list.rename">Rename</T></Button>
          {note.space === "company" && (note.pinned ? (
            <Button variant="ghost" onClick={() => void act(() => notesApi.unpin(note.id))}>
              <PinOff size={14} /> <T id="notes.list.unpin">Unpin</T>
            </Button>
          ) : (
            <Button variant="ghost" onClick={() => void act(() => notesApi.pin(note.id))}>
              <Pin size={14} /> <T id="notes.list.pin">Pin</T>
            </Button>
          ))}
          <Button variant="destructive-outline" ownSound onClick={() => void act(onDelete)}>
            <T id="notes.list.delete">Delete</T>
          </Button>
          </>}
        </div>
      )}
      <ErrorText message={error} />
    </li>
  );
}

const PlacedOn = ({ source }: { source: string }) => (
  <T id="notes.doc.placed-on" values={{ page: source.split(":")[0] }}>{"Placed on the {page} page"}</T>
);

// Each tab starts on Company, also when the person comes from another one.
export const NotesListPage = ({ heading }: { heading: NoteHeading }) => <NotesTab key={heading} heading={heading} />;

function NotesTab({ heading }: { heading: NoteHeading }) {
  const { can } = usePermissions();
  const place: NotePlace = { kind: "page", key: heading };
  const notes = useResource(["notes", "place", "page", heading], () => notesApi.places(place));
  const [space, setSpace] = useBackState<NoteSpace>("notes-list.space", "company");
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const deleted = useDeletedNote(refreshNotes);
  const create = async () => {
    setBusy(true);
    setError("");
    try {
      const doc = await notesApi.create({ title: newNoteTitle, space, place });
      showSaved(["notes", "doc", doc.id], doc);
      justMade.id = doc.id;
      navigate(`/notes/${doc.id}`);
    } catch (cause) {
      setError((cause as Error).message);
      setBusy(false);
    }
  };
  const newNote = <><Plus size={14} aria-hidden /><T id="notes.card.new">New Note</T></>;
  const shown = notes.data?.[space].notes;
  return (
    <>
      <PageHeader
        pageKey="notes.list"
        eyebrow={headingNames[heading]}
        title={<T id="notes.list.title">Notes</T>}
        subtitle={<T id="notes.list.subtitle">Every notes doc. The pinned one shows in the Notes cards.</T>}
      />
      {/* One layout for the three tabs. Marketing's adds its tabs' notes above
          the list. */}
      <PageGrid pageKey="notes.list">
        {heading === "marketing" && can("marketing.read") && <Block id="tab-notes" name="Tab Notes" h={12}><TabNotes /></Block>}
        <Block id="notes-list" name="Notes" h={20}>
          <section className="panel notes-list">
            {notes.data && (
              <div className="notes-list__bar">
                <NoteSpaceSwitch notes={notes.data} space={space} onChange={setSpace} />
                <Button variant="outline" disabled={busy} onClick={() => void create()}>{newNote}</Button>
              </div>
            )}
            <ErrorText message={notes.error || error} />
            {!notes.data && !notes.error && <LoadingSkeleton />}
            {shown && !shown.length && (
              <EmptyState icon={StickyNote}
                title={space === "company" ? <T id="notes.card.no-company">No company notes yet</T> : <T id="notes.card.no-personal">No personal notes yet</T>} />
            )}
            {shown && shown.length > 0 && (
              <ul className="notes-list__rows" aria-label="Notes">
                {shown.map((note) => <NoteRow key={note.id} note={note} onDelete={() => deleted.remove(note)} />)}
              </ul>
            )}
            <NotesLimit notes={notes.data} space={space} onPage />
          </section>
        </Block>
      </PageGrid>
      {deleted.toast}
    </>
  );
}

// A note's own page, with the same permissions, editor and History as where it
// is placed: the note in the wide column, Linked records in the rail. An
// address whose note isn't there, or is someone else's personal one, is a page
// that isn't there.
export function NoteDocPage() {
  const { id = "" } = useParams();
  const note = useResource(["notes", "doc", id], () => notesApi.get(id));
  if (note.errorStatus === 404) return <NotFoundPage />;
  if (note.data) return <OpenNotePage key={note.data.id} doc={note.data} onSaved={note.replace} />;
  return (
    <NotePageFrame title={<T id="notes.doc.loading">Note</T>}
      note={<><ErrorText message={note.error} />{!note.error && <LoadingSkeleton />}</>} />
  );
}

function OpenNotePage({ doc, onSaved }: { doc: NoteDoc; onSaved: (doc: NoteDoc) => void }) {
  const note = useOpenNote(doc, onSaved);
  const [made] = useState(() => justMade.id === doc.id);
  useEffect(() => {
    justMade.id = "";
  }, []);
  return (
    <NotePageFrame
      title={doc.canEdit ? <NoteTitle note={note} className="note-title note-title--page" selected={made} /> : doc.title}
      aside={<>
        {doc.space === "personal" && <PersonalBadge />}
        {doc.pinned && <span className="status-pill"><T id="notes.list.pinned">Pinned</T></span>}
      </>}
      note={<NoteText note={note} />}
      links={<LinkedRecords doc={doc} />}
    />
  );
}

function LinkedRecords({ doc: { place, source, pinned } }: { doc: NoteDoc }) {
  return (
    <ul className="note-doc-links">
      {source && <li><PlacedOn source={source} /></li>}
      {place.kind === "page" && place.key && <li><T id="notes.doc.on-tab" values={{ tab: headingNames[place.key as NoteHeading] }}>{"On {tab} › Notes"}</T></li>}
      {place.kind === "event" && <li><RecordBubble kind="event" id={place.key!}><T id="notes.doc.event">Event</T></RecordBubble></li>}
      {place.kind === "lead" && <li><RecordBubble kind="lead" id={place.key!}><T id="notes.doc.lead">Lead</T></RecordBubble></li>}
      {place.kind === "proposal" && <li><RecordBubble kind="proposal" id={place.key!}><T id="notes.doc.proposal">Proposal</T></RecordBubble></li>}
      {place.kind === "staff" && <li><RecordBubble kind="person" id={place.key!}><T id="notes.doc.person">Person</T></RecordBubble></li>}
      {place.kind === "task" && <li><RecordBubble kind="task" id={place.key!}><T id="notes.doc.task">Task</T></RecordBubble></li>}
      {place.kind === "influencer" && <li><RecordBubble kind="influencer" id={place.key!}><T id="notes.doc.influencer">Influencer</T></RecordBubble></li>}
      {place.kind === "client" && <li><RecordBubble kind="client" id={place.key!}><T id="notes.doc.client">Client</T></RecordBubble></li>}
      {place.kind === "vendor" && <li><RecordBubble kind="vendor" id={place.key!}><T id="notes.doc.vendor">Vendor</T></RecordBubble></li>}
      {place.kind === "item" && <li><RecordBubble kind="item" id={place.key!}><T id="notes.doc.item">Inventory Item</T></RecordBubble></li>}
      {place.kind === "tab" && <li><T id="notes.doc.tab-notes" values={{ tab: designTabNames[areaNoteTab(place.key as AreaNoteKey) as DesignTab] }}>{"Tab Notes of Marketing › {tab}"}</T></li>}
      {pinned && <li><T id="notes.doc.pinned-cards">Shows in the Notes cards (pinned)</T></li>}
      {!source && !pinned && !place.key && <li className="muted"><T id="notes.doc.no-links">Not placed on a page.</T></li>}
    </ul>
  );
}

function NotePageFrame({ title, aside, note, links }: { title: ReactNode; aside?: ReactNode; note: ReactNode; links?: ReactNode }) {
  return (
    <>
      <PageHeader pageKey="notes.doc" eyebrow={<T id="notes.doc.eyebrow">Notes</T>} title={title} titleAside={aside} />
      <RecordPageLayout pageKey="notes.doc">
      <PageGrid pageKey="notes.doc" columns={{ columns: [["note"], ["linked-records"]], weights: [2, 1] }}>
        <Block id="note" name="Note" h={24}><section className="panel note-doc-page">{note}</section></Block>
        <Block id="linked-records" name="Linked Records" h={6}>
          <Section title={<T id="notes.doc.linked-records">Linked Records</T>}>{links}</Section>
        </Block>
      </PageGrid>
      </RecordPageLayout>
    </>
  );
}
