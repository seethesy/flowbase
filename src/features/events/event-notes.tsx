import { RichTextView } from "../../components/rich-text/RichTextView";
import type { RichTextDoc } from "../../components/rich-text/extensions";
import { isRichTextEmpty } from "../../../shared/rich-text-plain";
import { T } from "../../app/copy";
import { EmptyState } from "../../components/shared/empty-state";
import { StickyNote } from "lucide-react";

// The event's Company notes as one text, read-only, on its Operations page.
// They are written in the event page's Notes card.
export function EventNotesBody({ notes }: { notes: RichTextDoc | null | undefined }) {
  if (isRichTextEmpty(notes)) return <EmptyState icon={StickyNote} title={<T id="events.event-detail.no-notes">No notes yet</T>} />;
  return <RichTextView doc={notes} className="event-notes-text" />;
}
