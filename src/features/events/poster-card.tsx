import { useRef, useState } from "react";
import { FileText, Upload } from "lucide-react";
import { T, useCopy } from "../../app/copy";
import { useResource } from "../../app/useResource";
import { Button, ErrorText, LoadingSkeleton, Section } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { attachmentsApi, uploadAttachment } from "../../services/attachments";
import { eventsApi } from "../../services/core";
import type { FlowEvent } from "../../../shared/core-records";
import type { Attachment } from "../../../shared/attachments";
import "./poster-card.css";

// The Poster card on an event page. The poster is one of the
// event's files (a picture or a PDF): Upload poster adds a file and makes it
// the poster in one go, Use a file picks one already on the event, and Remove
// clears the choice (the file stays in the event's files). The card is shown
// by default on events flagged for Marketing › Events and hidden elsewhere
// (hiddenCardsOf, worker/records/events/event-cards.ts).
const ACCEPT = "image/jpeg,image/png,image/webp,image/heic,application/pdf";
const errorText = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

// The poster itself, with its links, and the names of the event's files to pick
// one from: an event can have hundreds of files, and only the poster is shown.
export const usePoster = (posterId: string | null) =>
  useResource(["event-poster", posterId], () => attachmentsApi.get(posterId!), {
    enabled: Boolean(posterId),
    expiresAt: (file) => file.urlsExpireAt ?? undefined,
  });
export const useEventFileNames = (eventId: string) =>
  useResource(["event-file-names", eventId], () => attachmentsApi.names("event", eventId));

export function PosterCard({ event, onChanged, canEdit }: { event: FlowEvent; onChanged: (event: FlowEvent) => void; canEdit: boolean }) {
  const posterId = event.posterAttachmentId ?? null;
  const files = useEventFileNames(event.id);
  const chosen = usePoster(posterId);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pickPlaceholder = useCopy("events.poster.pick.placeholder", "Use a file already on this event");
  const poster = posterId && chosen.data?.id === posterId ? chosen.data : null;
  // A poster whose file was deleted is no poster.
  const failed = files.error || (chosen.errorStatus === 404 ? undefined : chosen.error);
  const choose = async (attachmentId: string | null) => {
    setBusy(true);
    setError("");
    try {
      onChanged(await eventsApi.setPoster(event.id, attachmentId));
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };
  const upload = async (file: File) => {
    setBusy(true);
    setError("");
    try {
      const uploaded = await uploadAttachment(file, { recordType: "event", recordId: event.id });
      files.reload();
      onChanged(await eventsApi.setPoster(event.id, uploaded.id));
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };
  const others = (files.data ?? []).filter((file) => file.id !== posterId);
  return (
    <Section title={<T id="events.poster.title">Poster</T>}
      action={canEdit && (
        <Button className="poster-card__upload" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
          <Upload aria-hidden size={14} /> <T id="events.poster.upload">Upload Poster</T>
        </Button>
      )}>
      {canEdit && (
        <input ref={input} type="file" accept={ACCEPT} aria-label="Poster File" className="poster-card__input"
          onChange={(change) => {
            const file = change.target.files?.[0];
            change.target.value = "";
            if (file) void upload(file);
          }} />
      )}
      {failed ? <ErrorText message={failed} />
        : !files.data || chosen.loading ? <LoadingSkeleton />
        : poster ? <PosterPreview poster={poster} />
        : <p className="muted poster-card__empty"><T id="events.poster.empty">No poster yet. Upload a picture or a PDF, or use a file.</T></p>}
      {canEdit && files.data && (others.length > 0 || poster) && (
        <div className="poster-card__actions">
          {others.length > 0 && (
            <Dropdown aria-label="Use a File" variant="field" value="" placeholder={pickPlaceholder} disabled={busy}
              options={others.map((file) => ({ value: file.id, label: file.fileName, text: file.fileName }))}
              onValueChange={(value) => { if (value) void choose(value); }} />
          )}
          {poster && (
            <Button variant="ghost" disabled={busy} onClick={() => void choose(null)}>
              <T id="events.poster.remove">Remove Poster</T>
            </Button>
          )}
        </div>
      )}
      <ErrorText message={error} />
    </Section>
  );
}

// A picture shows as itself (its display size); a PDF as a file link.
function PosterPreview({ poster }: { poster: Attachment }) {
  const image = poster.kind === "photo" ? poster.urls.display ?? poster.urls.thumb ?? poster.urls.original : undefined;
  const open = poster.urls.original ?? poster.urls.display ?? poster.urls.thumb;
  return (
    <figure className="poster-card__preview">
      {image
        ? <a href={open} target="_blank" rel="noopener noreferrer"><img src={image} alt={`Poster: ${poster.fileName}`} /></a>
        : <a className="poster-card__file" href={open} target="_blank" rel="noopener noreferrer"><FileText aria-hidden size={20} /> <span>{poster.fileName}</span></a>}
      <figcaption className="muted">{poster.fileName}</figcaption>
    </figure>
  );
}
