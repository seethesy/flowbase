import { useState, type FormEvent, type ReactNode } from "react";
import { type Lead, type LeadStatus } from "../../../shared/leads";
import { StatusPill } from "../../components/ui/status-pill";
import { SalespeoplePicker } from "../events/event-salesperson";
import { Button, FormField, ErrorText } from "../../components/shared";
import { formatBusinessDate } from "../../../shared/time";

export function LeadStatusBadge({ status }: { status: LeadStatus }) {
  return <StatusPill status={status} />;
}

export const businessDate = (iso: string) => formatBusinessDate(iso);
export const eventDay = (value: string | null) => (value ? formatBusinessDate(value) : "—");
export const money = (cents: number | null) =>
  cents === null ? "—" : `$${(cents / 100).toLocaleString("en-US")}`;
export const duration = (seconds: number) => {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
};
// The person who inquired, as lists name the lead.
export const leadTitle = (lead: Lead) => lead.name || "Unnamed lead";
// The lead by its event's name, as its own page and its proposals name it.
export const leadEventTitle = (lead: Lead) => lead.eventName?.trim() || leadTitle(lead);

// The select boxes show labels; the API takes the values.
export const valueOf = <T extends string>(labels: Record<T, string>, label: string) =>
  (Object.keys(labels) as T[]).find((key) => labels[key] === label);

// The selected leads' salespeople, chosen with the Salespeople
// picker (list, the first being the lead salesperson); the API
// answers 403 for anyone but Admin.
export function AssignForm({
  label,
  button,
  onAssign,
}: {
  label: ReactNode;
  button: ReactNode;
  onAssign: (salespeopleIds: string[]) => Promise<void>;
}) {
  const [salespeopleIds, setSalespeopleIds] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!salespeopleIds.length) return setError("Choose at least one salesperson.");
    setSaving(true);
    setError("");
    try {
      await onAssign(salespeopleIds);
      setSalespeopleIds([]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <form noValidate onSubmit={(event) => void submit(event)}>
      <ErrorText message={error} />
      <div className="filter-bar">
        <FormField label={label}>
          <SalespeoplePicker value={salespeopleIds} onChange={setSalespeopleIds} label="Assign Selected to" />
        </FormField>
        <Button type="submit" variant="outline" disabled={saving}>
          {button}
        </Button>
      </div>
    </form>
  );
}
