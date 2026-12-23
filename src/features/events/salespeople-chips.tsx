import type { ReactNode } from "react";
import { Plus, X } from "lucide-react";
import { useResource } from "../../app/useResource";
import { T, useCopy } from "../../app/copy";
import { RecordBubble } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { leadsApi } from "../../services/leads";
import type { SalespersonRef } from "../../../shared/core-records";
import "./salespeople-picker.css";

// A record's salespeople in At a glance: a chip each, the lead salesperson
// first, to their staff page. With `onChange`, each has a remove × and an Add
// chip after them picks another; the whole list in its new order comes back,
// for the page to save at once.
export function SalespeopleChips({ people, onChange, disabled = false, empty }: {
  people: readonly SalespersonRef[] | null | undefined;
  onChange?: (ids: string[]) => void;
  disabled?: boolean;
  empty: ReactNode;
}) {
  const list = people ?? [];
  const owners = useResource(["lead-owners"], leadsApi.owners, { reference: true, enabled: Boolean(onChange) });
  const add = useCopy("events.salespeople.add-person", "Add salesperson");
  if (!onChange && !list.length) return <>{empty}</>;
  const ids = list.map((person) => person.id);
  return (
    <span className="salespeople-chips" role="group" aria-label="Salespeople">
      {list.map((person) => (
        <span key={person.id} className="salespeople-chip">
          <RecordBubble kind="person" id={person.id}>{person.name}</RecordBubble>
          {onChange && (
            <button type="button" className="salespeople-bubble__remove" aria-label={`Remove ${person.name}`} disabled={disabled}
              onClick={() => onChange(ids.filter((id) => id !== person.id))}>
              <X size={12} aria-hidden="true" />
            </button>
          )}
        </span>
      ))}
      {onChange && (
        <Dropdown variant="pill" searchable className="salespeople-add" aria-label={add} value="" disabled={disabled}
          summary={<><Plus size={12} aria-hidden="true" /> <T id="events.salespeople.add">Add</T></>}
          options={(owners.data ?? []).filter((person) => !ids.includes(person.id)).map((person) => ({ value: person.id, label: person.name, text: person.name }))}
          onValueChange={(id) => { if (id) onChange([...ids, id]); }} />
      )}
    </span>
  );
}
