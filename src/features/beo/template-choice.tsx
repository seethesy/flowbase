import { useMemo, useState } from "react";
import type { BeoTemplate } from "../../../shared/document-template";
import { withBeoTemplate } from "../../../shared/beo-template-switch";
import type { RenderInput } from "../../../shared/proposal-model";
import type { StructuredDocument } from "../../../shared/structured-document";
import { T, useCopy } from "../../app/copy";
import { useResource } from "../../app/useResource";
import { Button } from "../../components/shared";
import { AddField } from "../../components/shared/add-form";
import { Dialog } from "../../components/shared/dialog";
import { Dropdown } from "../../components/ui/Dropdown";
import { beoApi } from "../../services/beo";

// Which template a BEO has. New BEO starts from the one its event's type has, unless
// someone picks another; the editor changes a BEO to another and says first what that
// changes (shared/beo-template-switch.ts).

const useTemplates = (eventId: string | null) => useResource(["beos", eventId, "templates"], () => beoApi.templates(eventId!), { enabled: Boolean(eventId) });

// New BEO's field. `value`: the one someone picked; null is the event type's.
export function NewBeoTemplate({ eventId, value, onChange }: { eventId: string | null; value: string | null; onChange: (templateId: string | null) => void }) {
  const choices = useTemplates(eventId);
  const placeholder = useCopy("beo-list.new-beo.template-placeholder", "Choose an event first");
  const label = useCopy("beo-list.new-beo.template", "Template");
  const { templates = [], startsFrom = null } = choices.data ?? {};
  return (
    <AddField label={<T id="beo-list.new-beo.template">Template</T>} hint={<T id="beo-list.new-beo.template-hint">{"The sections the BEO starts with. It's the one for the event's type until you pick another."}</T>} error={choices.error || undefined}>
      <Dropdown aria-label={label} disabled={!choices.data} placeholder={placeholder} value={value ?? startsFrom ?? ""}
        onValueChange={(next) => onChange(next === startsFrom ? null : next)}
        options={templates.map((one) => ({ value: one.id, label: one.name, text: one.name }))} />
    </AddField>
  );
}

// The editor's choice, for whoever may change the BEO. `now`: the template it has.
export function BeoTemplateChoice({ eventId, now, input, editable, onChange, onError }: {
  eventId: string;
  now: { templateId: string; name: string };
  input: RenderInput;
  editable: boolean;
  onChange: (document: StructuredDocument, chosen: BeoTemplate) => void;
  onError: (message: string) => void;
}) {
  const choices = useTemplates(eventId);
  const [offer, setOffer] = useState<BeoTemplate | null>(null);
  const label = useCopy("structured-beo.template.label", "Template");
  const listed = choices.data?.templates ?? [];
  const templates = listed.some((one) => one.id === now.templateId) ? listed : [{ id: now.templateId, name: now.name }, ...listed];
  const pick = async (templateId: string) => {
    if (templateId === now.templateId) return;
    onError("");
    try {
      setOffer(await beoApi.template(eventId, templateId));
    } catch (cause) {
      onError((cause as Error).message);
    }
  };
  return (
    <>
      <span className="structured-beo-template">
        <span aria-hidden><T id="structured-beo.template.label">Template</T></span>
        <Dropdown aria-label={label} value={now.templateId} disabled={!editable} onValueChange={(next) => void pick(next)}
          options={templates.map((one) => ({ value: one.id, label: one.name, text: one.name }))} />
      </span>
      {offer && <SwitchDialog offer={offer} input={input} onClose={() => setOffer(null)} onUse={(document) => { setOffer(null); onChange(document, offer); }} />}
    </>
  );
}

function SwitchDialog({ offer, input, onClose, onUse }: { offer: BeoTemplate; input: RenderInput; onClose: () => void; onUse: (document: StructuredDocument) => void }) {
  const { document, added, removed, atEnd, replacesPlaces } = useMemo(() => withBeoTemplate(input, offer.template), [input, offer]);
  const changes = useCopy("structured-beo.template.changes", "What Changes");
  const same = !added.length && !removed.length && !atEnd.length && !replacesPlaces;
  return (
    <Dialog open onClose={onClose} size="md"
      title={<T id="structured-beo.template.title" values={{ name: offer.template.name }}>{"Change to {name}?"}</T>}
      actions={
        <>
          <Button variant="outline" onClick={onClose}><T id="structured-beo.template.cancel">Cancel</T></Button>
          <Button onClick={() => onUse(document)}><T id="structured-beo.template.use">Use This Template</T></Button>
        </>
      }>
      <ul className="structured-beo-review" aria-label={changes}>
        {added.length > 0 && <li><T id="structured-beo.template.adds" values={{ names: added.join(", ") }}>{"Adds {names}."}</T></li>}
        {removed.length > 0 && <li><T id="structured-beo.template.leaves-out" values={{ names: removed.join(", ") }}>{"Leaves out {names}: nothing is typed there."}</T></li>}
        {atEnd.length > 0 && <li><T id="structured-beo.template.at-end" values={{ names: atEnd.join(", ") }}>{"Keeps {names} at the end, since this template has no place for it."}</T></li>}
        {replacesPlaces && <li><T id="structured-beo.template.places">{"Puts the sections in the template's order and pages, in place of the ones set on this BEO."}</T></li>}
        {same && <li><T id="structured-beo.template.same">The sections stay the same. Colors, fonts and the page header can change.</T></li>}
      </ul>
      <p className="muted"><T id="structured-beo.template.keeps">Everything typed on this BEO stays, with its text styles and servings. Nothing is kept until you save.</T></p>
    </Dialog>
  );
}
