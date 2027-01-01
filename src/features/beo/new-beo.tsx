import { useState } from "react";
import { useNavigate } from "../../app/use-navigate";
import type { FlowEvent } from "../../../shared/core-records";
import { beoApi } from "../../services/beo";
import { useResource } from "../../app/useResource";
import { Button, created, FormDrawer, MissingBanner, OptionalGroup, RequiredGroup, RequiredStatus, useRequiredFields } from "../../components/shared";
import { Allowed } from "../../app/permissions";
import { T } from "../../app/copy";
import { EventPicker } from "../events/event-picker";
import { NewBeoTemplate } from "./template-choice";

// New BEO on the BEOs tab: pick an event without a live BEO and
// generate it as the event's BEO page does (Generate BEO), then open it.
// Events that already have one are listed but can't be picked. It starts from the
// template for the event's type, which can be changed here.
export function NewBeoButton() {
  const [open, setOpen] = useState(false);
  return (
    <Allowed action="events.write">
      <Button data-guide="beos.new-beo" onClick={() => setOpen(true)}><T id="beo-list.new-beo.button">New BEO</T></Button>
      {open && <NewBeoDrawer onClose={() => setOpen(false)} />}
    </Allowed>
  );
}

// The event is the one required field; the one-BEO note sits behind its ⓘ.
export function NewBeoDrawer({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const existing = useResource(["beos", "all", "events"], () => beoApi.list({ when: "all" }));
  const withBeo = new Set((existing.data?.rows ?? []).map((row) => row.eventId));
  const [event, setEvent] = useState<FlowEvent | null>(null);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const required = useRequiredFields({ event: Boolean(event) });
  const save = async () => {
    if (!required.attempt() || !event) return document.getElementById("new-beo-event")?.focus();
    setSaving(true);
    setError("");
    try {
      const beo = await beoApi.generate(event.id, templateId ? { templateId } : {});
      // Create opens the BEO, so the toast has no Open.
      return created({
        lead: <T id="beo-list.new-beo.beo-created">BEO created</T>,
        name: event.title,
        done: () => { navigate(`/events/${event.id}/beo/${beo.id}`); onClose(); },
      });
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <FormDrawer
      add
      onClose={onClose}
      title={<T id="beo-list.new-beo.title">New BEO</T>}
      onSubmit={save}
      error={error || existing.error}
      saving={saving}
      saveDisabled={!existing.data}
      // Nothing red until the first Create BEO.
      footerNote={<RequiredStatus missing={required.missing.length} tried={required.tried} />}
      saveLabel={<T id="beo-list.new-beo.save">Create BEO</T>}
      cancelLabel={<T id="beo-list.new-beo.cancel">Cancel</T>}
    >
      <RequiredGroup>
        <EventPicker id="new-beo-event" value={event} onChange={(next) => { setEvent(next); setTemplateId(null); }}
          unavailable={(row) => (withBeo.has(row.id) ? "already has a BEO" : null)}
          hint={<T id="beo-list.new-beo.description">{"Builds the BEO from the event's menu, staff and timeline. An event has one BEO."}</T>}
          error={required.shows("event") ? <T id="beo-list.new-beo.event-missing">Choose an event.</T> : undefined} />
      </RequiredGroup>
      <OptionalGroup>
        <NewBeoTemplate eventId={event?.id ?? null} value={templateId} onChange={setTemplateId} />
      </OptionalGroup>
      {required.tried && <MissingBanner count={required.missing.length}>
        <T id="beo-list.new-beo.banner">Choose the event to create its BEO.</T>
      </MissingBanner>}
    </FormDrawer>
  );
}
