import { useRef, useState } from "react";
import type { DocumentTemplate, TemplateSummary } from "../../../../shared/document-template";
import { T, useCopy } from "../../../app/copy";
import { useResource } from "../../../app/useResource";
import { ErrorText } from "../../../components/shared";
import { Dropdown } from "../../../components/ui/Dropdown";
import { documentTemplatesApi } from "../../../services/document-templates";
import { useBusinessSettings } from "../../../services/settings";

// The event types whose new BEOs start from a company BEO template, saved as they are
// picked. A type has one template, so an option says which one it has now; the
// default is for every type that has none.
export function TemplateEventTypes({ template, onChanged }: { template: Pick<DocumentTemplate, "id" | "isDefault" | "liveVersion">; onChanged: () => void }) {
  const list = useResource(["document-templates"], documentTemplatesApi.list);
  const eventTypes = useBusinessSettings().lists.event_type ?? [];
  // What was picked here, until the page's list has it.
  const [picked, setPicked] = useState<string[] | null>(null);
  const [answer, setAnswer] = useState<TemplateSummary[] | null>(null);
  const [error, setError] = useState("");
  // One save at a time, in the order of the picks.
  const last = useRef<Promise<void>>(Promise.resolve());
  const label = useCopy("templates.event-types.label", "Event Types");
  const none = useCopy("templates.event-types.none", "None");
  const templates = answer ?? list.data ?? [];
  const chosen = picked ?? templates.find((one) => one.id === template.id)?.eventTypeIds ?? [];
  // An archived type is shown only where it is picked, so that it can be taken off.
  const types = eventTypes.filter((type) => !type.archived || chosen.includes(type.id));
  const other = (type: string) => templates.find((one) => one.id !== template.id && one.eventTypeIds.includes(type))?.name;
  const pick = (eventTypeIds: string[]) => {
    setPicked(eventTypeIds);
    setError("");
    last.current = last.current.then(async () => {
      try {
        setAnswer(await documentTemplatesApi.setEventTypes(template.id, { eventTypeIds }));
        onChanged();
      } catch (cause) {
        setPicked(null);
        setError((cause as Error).message);
      }
    });
  };
  return (
    <div className="template-event-types">
      <span aria-hidden><T id="templates.event-types.label">Event Types</T></span>
      <Dropdown multiple checkboxes aria-label={label} placeholder={none} disabled={!template.liveVersion || !templates.length} value={chosen} onValueChange={pick}
        options={types.map((type) => {
          const from = other(type.id);
          return { value: type.id, text: type.label, label: from && !chosen.includes(type.id) ? <span>{type.label} <small className="muted">· {from}</small></span> : type.label };
        })} />
      <small className="muted">
        {!template.liveVersion ? <T id="templates.event-types.publish-first">Publish this template before new BEOs start from it.</T>
          : template.isDefault ? <T id="templates.event-types.default-hint">New BEOs of these types start from this template, and of every type without one.</T>
            : <T id="templates.event-types.hint">New BEOs of these types start from this template.</T>}
      </small>
      <ErrorText message={error} />
    </div>
  );
}
