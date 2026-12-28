import type { ReactNode } from "react";
import type { ColumnDef, RowData } from "./shared/table-features";
import { useQuery } from "@tanstack/react-query";
// The app's client, named so pages render without a QueryClientProvider too (tests mount pages bare).
import { queryClient } from "../app/queryClient";
import { LabelT, T } from "../app/copy";
import { copySlug } from "../../shared/copy";
import { eventStatusSchema } from "../../shared/core-records";
import { fieldDef, type FieldDef, type SourceKey } from "../../shared/fields";
import { pipelineStatusSchema } from "../../shared/pipeline";
import { formatBusinessDate, formatBusinessDateTime, formatBusinessInstant } from "../../shared/time";
import { formatPhone } from "../../shared/phone";
import { isRichTextDoc, isRichTextEmpty, richTextExcerpt } from "../../shared/rich-text-plain";
import { staffApi } from "../services/staff";
import { StatusPill } from "./ui/status-pill";
import { DateTimeCell, DueCell, instantLabels, isOverdue } from "./shared/date-time-cell";
import { RecordBubble, recordKindOf } from "./shared/record-bubble";
import { EmailText } from "./shared/email-text";

// Values and labels of registry fields, rendered by type: status as
// a StatusPill or its label, person as a name, money as currency,
// dates in business time, links and people as record bubbles. Used
// by table columns,
// field boxes and custom cards.

// A field's label, editable live like any other built-in string.
export function FieldLabel({ source, field }: { source: SourceKey; field: string }) {
  const def = fieldDef(source, field);
  if (!def) return <>{field}</>;
  return <T id={`fields.${source}.${copySlug(def.key)}`}>{def.label}</T>;
}

// People are stored by id on some records; the staff directory names them, and
// the name is a bubble to their staff page.
function PersonName({ id }: { id: string }) {
  const staff = useQuery({ queryKey: ["staff", "directory"], queryFn: staffApi.list, staleTime: 5 * 60_000 }, queryClient);
  const name = staff.data?.find((person) => person.id === id)?.name;
  return name ? <RecordBubble kind="person" id={id}>{name}</RecordBubble> : <>—</>;
}

// A person given as a record ({id, name}) is a bubble too; a bare name stays text.
function PersonValue({ person }: { person: unknown }) {
  if (typeof person === "string") return <PersonName id={person} />;
  const id = person && typeof person === "object" ? (person as { id?: unknown }).id : undefined;
  return typeof id === "string" && named(person) ? <RecordBubble kind="person" id={id}>{named(person)}</RecordBubble> : <>{named(person)}</>;
}

const money = (cents: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
// A wall-clock date (YYYY-MM-DD) or an instant.
const day = (value: string) => formatBusinessDate(value);
const stamp = (value: string) => formatBusinessDateTime(value) || value;
const named = (value: unknown): string => {
  // Rich text (an event's notes) shows as a plain-text excerpt.
  if (isRichTextDoc(value)) return richTextExcerpt(value);
  if (value && typeof value === "object") {
    const record = value as { name?: unknown; title?: unknown };
    return String(record.name ?? record.title ?? "");
  }
  return value === null || value === undefined ? "" : String(value);
};
const isEmpty = (value: unknown) =>
  value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0) ||
  (isRichTextDoc(value) && isRichTextEmpty(value));

function statusValue(def: FieldDef, value: string): ReactNode {
  if (def.options?.pill && (pipelineStatusSchema.safeParse(value).success || eventStatusSchema.safeParse(value).success))
    return <StatusPill status={value as never} />;
  const label = def.options?.labels[value];
  return label ? <LabelT id={def.options!.copyId} value={value}>{label}</LabelT> : value;
}

// One field's value on one row. Empty values show a dash.
export function FieldValue({ source, field, row }: { source: SourceKey; field: string; row: Record<string, unknown> }) {
  const def = fieldDef(source, field);
  const value = row[field];
  if (!def || isEmpty(value)) return <>—</>;
  switch (def.type) {
    case "number":
      return <>{Number(value).toLocaleString("en-US")}</>;
    case "money":
      return <>{money(Number(value))}</>;
    case "date":
      return <>{day(String(value))}</>;
    case "datetime": {
      // A time whose date is the record's Date shows the time only.
      if (def.timeOnly) return <>{formatBusinessInstant(String(value)) || stamp(String(value))}</>;
      // An open task past its due says Overdue (the dashboard's task cards).
      if (source === "tasks" && field === "dueAt") return <DueCell dueAt={String(value)} overdue={isOverdue(row.status, String(value))} hasTime={row.dueHasTime !== false} />;
      // The date with the time beneath it.
      const parts = instantLabels(String(value));
      return parts ? <DateTimeCell date={parts.date} time={parts.time} /> : <>{stamp(String(value))}</>;
    }
    case "phone":
      return <>{formatPhone(String(value))}</>;
    case "boolean":
      return value ? <T id="fields.value.yes">Yes</T> : <T id="fields.value.no">No</T>;
    case "status":
      return <>{statusValue(def, String(value))}</>;
    case "person": {
      const people = Array.isArray(value) ? value : [value];
      // Two by name, then "+N" naming the rest on hover.
      const shown = people.slice(0, 2);
      const rest = people.slice(2).map(named).filter(Boolean);
      return (
        <span className="record-bubbles">
          {shown.map((person, index) => <PersonValue key={index} person={person} />)}
          {rest.length > 0 && <span className="salespeople-more" title={rest.join(", ")} aria-label={rest.join(", ")}>+{rest.length}</span>}
        </span>
      );
    }
    case "link": {
      const href = def.href?.(row);
      const text = named(value);
      return href ? <RecordBubble kind={recordKindOf(href)} to={href}>{text}</RecordBubble> : <>{text}</>;
    }
    case "text":
    default:
      // An email stays on one line, cut with a tooltip and a copy button.
      if (/email$/i.test(field) && typeof value === "string") return <EmailText email={value} />;
      return <>{Array.isArray(value) ? value.map(named).join(", ") : named(value)}</>;
  }
}

// The value as plain text, for sorting and CSV export.
export function fieldText(source: SourceKey, field: string, row: Record<string, unknown>): string | number | null {
  const def = fieldDef(source, field);
  const value = row[field];
  if (!def || isEmpty(value)) return null;
  if (def.type === "number" || def.type === "money") return Number(value);
  if (def.type === "status") return def.options?.labels[String(value)] ?? String(value);
  if (def.type === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.map(named).join(", ");
  return named(value);
}

// A table column for a registry field: its text sorts and exports,
// its value is drawn by type, sorting only where the field is sortable.
// A Table organizer's headers keep their field-label wording keys.
export function registryColumn<Row extends RowData>(source: SourceKey, def: FieldDef, headerCopyId?: string): ColumnDef<Row, unknown> {
  return {
    id: def.key,
    header: def.label,
    accessorFn: (row) => fieldText(source, def.key, row as Record<string, unknown>),
    cell: ({ row }) => <FieldValue source={source} field={def.key} row={row.original as Record<string, unknown>} />,
    enableSorting: Boolean(def.sortable),
    meta: headerCopyId ? { headerCopyId } : {},
  };
}
