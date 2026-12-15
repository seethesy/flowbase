import { RichTextEditor } from "../../components/rich-text/RichTextEditor";
import { RichTextView } from "../../components/rich-text/RichTextView";
import { emptyRichText, type RichTextDoc } from "../../components/rich-text/extensions";
import { isRichTextEmpty } from "../../../shared/rich-text-plain";
import { T } from "../../app/copy";
import { EmptyBox } from "../../components/shared/empty-box";
import { FileText } from "lucide-react";

// The event's Notes card body: one rich-text block with no built-in
// headings. View mode shows the formatted notes ("No notes yet" when empty);
// the card's Edit shows the shared rich-text editor in its place. Used on the
// event page and its Operations page.
export function EventNotesBody({ notes, editing, onChange }: {
  notes: RichTextDoc | null | undefined;
  editing: boolean;
  onChange: (notes: RichTextDoc) => void;
}) {
  if (editing) return <RichTextEditor label="Event notes" value={notes ?? emptyRichText} onChange={onChange} />;
  // An empty Notes card says what goes here and how to add it.
  if (isRichTextEmpty(notes))
    return (
      <EmptyBox icon={<FileText size={18} />} title={<T id="events.event-detail.no-notes">No notes yet</T>}>
        <T id="events.event-notes.empty-hint">Allergies, transport and anything the team should know. Press Edit to add some.</T>
      </EmptyBox>
    );
  return <RichTextView doc={notes} className="event-notes-text" />;
}
