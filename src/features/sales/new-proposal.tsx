import { useState } from "react";
import type { FlowEvent } from "../../../shared/core-records";
import { proposalsApi, uploadProposalVersion } from "../../services/proposals";
import {
  recordHref,
  created,
  AddField, Button, FormDrawer, MissingBanner, OptionalGroup, RequiredGroup, RequiredStatus, UploadDropZone, useRequiredFields,
} from "../../components/shared";
import { Allowed } from "../../app/permissions";
import { T } from "../../app/copy";
import { EventPicker } from "../events/event-picker";
import { useUploadError } from "../common/upload-error";

// New proposal on the Proposals library: pick the event, then the same
// title and notes as the event's New proposal. The library lists proposal files,
// so the first version's .docx (and an optional PDF) can come with it; without a
// file the proposal shows on its event until a version is uploaded there.
export function NewProposalButton({ onCreated }: { onCreated: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Allowed action="proposals.write">
      <Button data-guide="proposals.new-proposal" data-usage="proposal.new" onClick={() => setOpen(true)}><T id="proposals.library.new-proposal">New proposal</T></Button>
      {open && <NewProposalDrawer onClose={() => setOpen(false)} onCreated={onCreated} />}
    </Allowed>
  );
}

export function NewProposalDrawer({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [event, setEvent] = useState<FlowEvent | null>(null);
  const [draft, setDraft] = useState({ title: "", notes: "" });
  // True while Title holds the picked event's name, filled in by the form and
  // not edited since: picking another event then replaces it.
  const [titleFromEvent, setTitleFromEvent] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  // The proposal made by an earlier Save whose upload failed: a retry uploads to
  // it and never creates a second one.
  const [createdId, setCreatedId] = useState<string | null>(null);
  const uploadError = useUploadError();
  const required = useRequiredFields<"event" | "title">({ event: Boolean(event), title: Boolean(draft.title.trim()) });
  const { missing, shows } = required;
  const save = async () => {
    if (!required.attempt() || !event) return document.getElementById(`new-proposal-${missing[0]}`)?.focus();
    const title = draft.title.trim();
    setSaving(true);
    setError("");
    try {
      let id = createdId;
      if (!id) {
        id = (await proposalsApi.create({ eventId: event.id, title, notes: draft.notes })).id;
        setCreatedId(id);
        onCreated();
      }
      if (files.length) await uploadProposalVersion(id, files);
      const made = id;
      return created({
        lead: <T id="new-proposal.proposal-added">Proposal added</T>,
        name: title,
        href: recordHref("proposal", made),
        id: made,
        done: () => { onCreated(); onClose(); },
      });
    } catch (cause) {
      setError(uploadError(cause));
    } finally {
      setSaving(false);
    }
  };
  const titleMissing = shows("title");
  const nameOf = { event: "Event", title: "Title" };
  return (
    <FormDrawer
      add
      onClose={onClose}
      title={<T id="proposals.new-proposal.title">New proposal</T>}
      usage="proposal.create"
      onSubmit={save}
      error={error}
      saving={saving}
      // Nothing red until the first Create proposal.
      footerNote={<RequiredStatus missing={missing.length} tried={required.tried} />}
      saveLabel={<T id="proposals.new-proposal.save">Create proposal</T>}
      cancelLabel={<T id="proposals.new-proposal.cancel">Cancel</T>}
    >
      <RequiredGroup>
        {/* Picking an event fills an empty Title with its name, and replaces a
            Title it filled that hasn't been edited; a typed Title stays. */}
        <EventPicker id="new-proposal-event" value={event}
          error={shows("event") ? <T id="proposals.new-proposal.event-missing">Choose an event.</T> : undefined}
          onChange={(next) => {
            setEvent(next);
            if (next && (!draft.title || titleFromEvent)) {
              setDraft({ ...draft, title: next.title });
              setTitleFromEvent(true);
            }
          }} />
        <AddField label={<T id="proposals.new-proposal.proposal-title">Title</T>} htmlFor="new-proposal-title" required
          error={titleMissing ? <T id="proposals.new-proposal.title-missing">Give the proposal a title.</T> : undefined} errorId="new-proposal-title-error">
          <input id="new-proposal-title" aria-label="Title" aria-required="true" value={draft.title} maxLength={200}
            aria-invalid={titleMissing || undefined} aria-describedby={titleMissing ? "new-proposal-title-error" : undefined}
            onChange={(e) => { setDraft({ ...draft, title: e.target.value }); setTitleFromEvent(false); }} />
        </AddField>
      </RequiredGroup>
      {required.tried && <MissingBanner count={missing.length}>
        <T id="proposals.new-proposal.banner" values={{ fields: missing.map((key) => nameOf[key]).join(" and ") }}>{"Fill in {fields} to create the proposal."}</T>
      </MissingBanner>}
      <OptionalGroup>
        <AddField label={<T id="proposals.new-proposal.notes">Notes</T>} htmlFor="new-proposal-notes">
          <textarea id="new-proposal-notes" aria-label="Notes" value={draft.notes} maxLength={5000} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} />
        </AddField>
        <AddField label={<T id="proposals.new-proposal.files">First version</T>}
          hint={<T id="proposals.new-proposal.files-hint">A Word (.docx) file, a PDF, or one of each.</T>}>
          <UploadDropZone label="Proposal files" multiple accept=".docx,.pdf" files={files} onFiles={setFiles} />
        </AddField>
      </OptionalGroup>
    </FormDrawer>
  );
}
