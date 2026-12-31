import { FilterItem } from "../../app/live-edit/layout-row";
import { useEffect, useRef, useState } from "react";
import { DateFilter, useFilterSet } from "../../components/filter-row";
import { Link } from "react-router-dom";
import { Info } from "lucide-react";
import type { ColumnDef } from "../../components/shared/table-features";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { T } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import {
  Button,
  DataTable,
  FilterBar,
  FormField,
  LoadingSkeleton,
  PageHeader,
  Section,
  ErrorText,
  RecordBubble,
} from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import {
  dollars,
  hoursLabel,
  payTypeLabels,
  payTypeSchema,
  payTypes,
  rateLabel,
  type PayException,
  type PayrollRow,
} from "../../../shared/staff-pay";
import { utcToBusinessTime } from "../../../shared/time";
import { eventsApi } from "../../services/core";
import { staffPayApi } from "../../services/staff-pay";
import "./staff.css";

type PayChange = Partial<Pick<PayrollRow, "payType" | "rateCents" | "secondRateCents" | "secondRateLabel">>;

// Staffing › Payroll: Admin and Technical only (the Staff pay area).
// Each person's pay type, rate and second rate, edited inline; hours worked
// from time tracking; and pay per event or per project as
// exceptions to the normal rate. Pay is linked by the staff member's full name.

// "28" or "28.50" dollars to cents; blank clears it.
const toCents = (value: string) => {
  const trimmed = value.replace(/[$,\s]/g, "");
  if (!trimmed) return null;
  const amount = Number(trimmed);
  if (!Number.isFinite(amount) || amount < 0) throw new Error("Enter an amount in dollars, like 28.00.");
  return Math.round(amount * 100);
};
const centsText = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(2));

export function PayrollPage() {
  const { can } = usePermissions();
  const today = utcToBusinessTime(new Date()).date;
  const [from, setFrom] = useState(`${today.slice(0, 8)}01`);
  const [to, setTo] = useState(today);
  const filters = useFilterSet({ from: [from, setFrom, `${today.slice(0, 8)}01`], to: [to, setTo, today] });
  const [error, setError] = useState("");
  const payroll = useResource(["staff-pay", from, to], () => staffPayApi.get(from, to));
  // Edits saved since the rows were last loaded, by name.
  const pending = useRef(new Map<string, PayChange>());
  useEffect(() => {
    pending.current.clear();
  }, [payroll.data]);
  const edit = can("staff.pay.write");
  if (!can("staff.pay.read")) return <ErrorText message="Only Admin and Technical can see pay." />;
  const save = async (row: PayrollRow, change: PayChange) => {
    setError("");
    // A second edit can start before the first one's reload lands: send it on
    // top of the earlier edits, not the row as it was drawn.
    const key = row.staffFullName.toLowerCase();
    const merged = { ...pending.current.get(key), ...change };
    pending.current.set(key, merged);
    try {
      await staffPayApi.save({
        staffFullName: row.staffFullName,
        payType: row.payType,
        rateCents: row.rateCents,
        secondRateCents: row.secondRateCents,
        secondRateLabel: row.secondRateLabel,
        ...merged,
      });
    } catch (e) {
      setError((e as Error).message);
    }
    payroll.reload();
  };
  const exceptionsOf = (name: string) =>
    (payroll.data?.exceptions ?? []).filter((item) => item.staffFullName.toLowerCase() === name.toLowerCase());
  const columns: ColumnDef<PayrollRow, unknown>[] = [
    {
      accessorKey: "staffFullName",
      header: "Name",
      cell: ({ row }) => row.original.staffId
        ? <RecordBubble kind="person" id={row.original.staffId}>{row.original.staffFullName}</RecordBubble>
        : <span title="No staff member has this name">{row.original.staffFullName}</span>,
      meta: { opensRecord: true },
    },
    {
      id: "payType",
      header: "Pay Type",
      accessorFn: (row) => (row.payType ? payTypeLabels[row.payType] : ""),
      meta: { edit: "select", editValue: (row) => row.payType ?? "", canEdit: () => edit,
        editOptions: payTypes.map((value) => ({ value, label: payTypeLabels[value] })),
        onEdit: (row, value) => save(row, { payType: value ? payTypeSchema.parse(value) : null }) },
    },
    {
      id: "rate",
      header: "Rate",
      accessorFn: (row) => rateLabel(row.rateCents, row.rateUnit),
      meta: { edit: "text", editValue: (row) => centsText(row.rateCents), canEdit: () => edit,
        editDisplay: (row) => rateLabel(row.rateCents, row.rateUnit),
        csv: (row) => centsText(row.rateCents),
        onEdit: async (row, value) => {
          try { await save(row, { rateCents: toCents(value) }); } catch (e) { setError((e as Error).message); }
        } },
    },
    {
      id: "secondRate",
      header: "Second Rate",
      accessorFn: (row) => rateLabel(row.secondRateCents, row.rateUnit ?? "hour", row.secondRateLabel),
      meta: { edit: "text", editValue: (row) => centsText(row.secondRateCents), canEdit: () => edit,
        editDisplay: (row) => rateLabel(row.secondRateCents, row.rateUnit ?? "hour", row.secondRateLabel),
        csv: (row) => centsText(row.secondRateCents),
        onEdit: async (row, value) => {
          try { await save(row, { secondRateCents: toCents(value) }); } catch (e) { setError((e as Error).message); }
        } },
    },
    {
      id: "secondRateLabel",
      header: "Second Rate for",
      accessorKey: "secondRateLabel",
      meta: { edit: "text", canEdit: () => edit,
        onEdit: (row, value) => save(row, { secondRateLabel: value.trim() }) },
    },
    { id: "hours", header: "Hours Worked", accessorFn: (row) => hoursLabel(row.workedSeconds),
      meta: { csv: (row) => (row.workedSeconds / 3600).toFixed(2) } },
    { id: "exceptions", header: "Exceptions", accessorFn: (row) => exceptionsOf(row.staffFullName).length || "—" },
  ];
  return (
    <>
      <PageHeader pageKey="staff.payroll"
        title={<T id="payroll.payroll-page.payroll">Payroll</T>}
        subtitle={<T id="payroll.payroll-page.pay-rates-hours">Pay rates, hours worked and pay exceptions. Only Admin and Technical see this tab.</T>}
        eyebrow={<T id="payroll.payroll-page.staffing">STAFFING</T>}
      />
      <ErrorText message={error} />
      <PageGrid pageKey="staff.payroll">
        <Block id="pay" name="Pay" h={22}>
          <Section title={<T id="payroll.payroll-page.pay">Pay</T>}>
            {/* the hours' dates sit in the Pay table's filter row. */}
            <FilterBar state={filters} actionsOf="payroll.pay">
              <FilterItem id="payroll.payroll-page.from" name="Hours From" keys={["from"]}>
                <DateFilter label={<T id="payroll.payroll-page.from">Hours From</T>} value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} />
              </FilterItem>
              <FilterItem id="payroll.payroll-page.to" name="Hours to" keys={["to"]}>
                <DateFilter label={<T id="payroll.payroll-page.to">to</T>} value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} />
              </FilterItem>
            </FilterBar>
            {payroll.error ? (
              <ErrorText message={payroll.error} />
            ) : !payroll.data ? (
              <LoadingSkeleton />
            ) : (
              <>
                {/* with no rates set anywhere, say where they're set. */}
                {payroll.data.rows.length > 0 && payroll.data.rows.every((row) => row.rateCents == null) && (
                  <p role="note" className="table-note"><Info size={14} aria-hidden="true" />
                    <T id="payroll.payroll-page.no-rates">Set pay rates on each staff page.</T> <Link to="/staff"><T id="payroll.payroll-page.no-rates-link">Open Staff</T></Link></p>
                )}
                <DataTable copyKey="payroll.pay" data={payroll.data.rows} columns={columns}
                  label={<T id="payroll.payroll-page.staff">staff</T>} labelOne={<T id="payroll.payroll-page.staff-one">staff member</T>} exportName="payroll" />
              </>
            )}
          </Section>
        </Block>
        {payroll.data && (
          <Block id="exceptions" name="Pay Exceptions" h={16}>
            <PayExceptions exceptions={payroll.data.exceptions} names={payroll.data.rows.map((row) => row.staffFullName)}
              from={from} to={to} edit={edit} onChanged={() => payroll.reload()} />
          </Block>
        )}
      </PageGrid>
    </>
  );
}

// Pay per event and pay per project that differ from the person's normal rate.
function PayExceptions({ exceptions, names, from, to, edit, onChanged }: {
  exceptions: PayException[];
  names: string[];
  from: string;
  to: string;
  edit: boolean;
  onChanged: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const remove = async (item: PayException) => {
    setError("");
    try { await staffPayApi.removeException(item.id); onChanged(); }
    catch (e) { setError((e as Error).message); }
  };
  const columns: ColumnDef<PayException, unknown>[] = [
    { accessorKey: "staffFullName", header: "Name" },
    { id: "for", header: "Event or Project", accessorFn: (item) => item.eventTitle ?? item.project ?? "" },
    { id: "amount", header: "Amount", accessorFn: (item) => dollars(item.amountCents),
      meta: { edit: "text", editValue: (item) => centsText(item.amountCents), canEdit: () => edit,
        csv: (item) => centsText(item.amountCents),
        onEdit: async (item, value) => {
          setError("");
          try { await staffPayApi.updateException(item.id, { amountCents: toCents(value) ?? 0 }); onChanged(); }
          catch (e) { setError((e as Error).message); }
        } } },
    { accessorKey: "note", header: "Note", meta: { edit: "text", canEdit: () => edit,
      onEdit: async (item, value) => { await staffPayApi.updateException(item.id, { note: value }); onChanged(); } } },
    ...(edit ? [{ id: "remove", header: "", enableSorting: false, meta: { exportable: false },
      cell: ({ row }: { row: { original: PayException } }) => (
        <Button variant="outline" onClick={() => void remove(row.original)}><T id="payroll.pay-exceptions.remove">Remove</T></Button>
      ) } satisfies ColumnDef<PayException, unknown>] : []),
  ];
  return (
    <Section title={<T id="payroll.pay-exceptions.pay-exceptions">Pay Exceptions</T>}
      action={edit && !adding ? <Button onClick={() => setAdding(true)}><T id="payroll.pay-exceptions.add-exception">Add Exception</T></Button> : undefined}>
      <ErrorText message={error} />
      {adding && <ExceptionForm names={names} from={from} to={to} onCancel={() => setAdding(false)}
        onSaved={() => { setAdding(false); onChanged(); }} />}
      {exceptions.length
        ? <DataTable copyKey="payroll.exceptions" data={exceptions} columns={columns}
            label={<T id="payroll.pay-exceptions.exceptions">exceptions</T>} labelOne={<T id="payroll.pay-exceptions.exceptions-one">exception</T>} exportName="pay-exceptions" />
        : <p><T id="payroll.pay-exceptions.none">No pay exceptions. Add one when someone is paid differently for an event or a project.</T></p>}
    </Section>
  );
}

function ExceptionForm({ names, from, to, onCancel, onSaved }: {
  names: string[];
  from: string;
  to: string;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(names[0] ?? "");
  const [kind, setKind] = useState<"event" | "project">("event");
  const [eventId, setEventId] = useState("");
  const [project, setProject] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  // Events in the payroll's dates.
  const events = useResource(["staff-pay", "events", from, to], async () => (await eventsApi.list({ from, to })).rows);
  const save = async () => {
    setError("");
    try {
      const amountCents = toCents(amount);
      if (amountCents === null) return setError("Enter the amount.");
      if (kind === "event" && !eventId) return setError("Choose the event.");
      if (kind === "project" && !project.trim()) return setError("Name the project.");
      setSaving(true);
      await staffPayApi.addException({
        staffFullName: name,
        eventId: kind === "event" ? eventId : null,
        project: kind === "project" ? project.trim() : null,
        amountCents,
        note,
      });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <form className="settings-form payroll-exception-form" noValidate onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <ErrorText message={error} />
      <FormField label="Name">
        <Dropdown aria-label="Name" value={name} onChange={(e) => setName(e.target.value)}>
          {names.map((option) => <option key={option} value={option}>{option}</option>)}
        </Dropdown>
      </FormField>
      <FormField label="For">
        <Dropdown aria-label="For" value={kind} onChange={(e) => setKind(e.target.value === "project" ? "project" : "event")}>
          <option value="event">An Event</option>
          <option value="project">A Project</option>
        </Dropdown>
      </FormField>
      {kind === "event" ? (
        <FormField label="Event">
          <Dropdown aria-label="Event" value={eventId} onChange={(e) => setEventId(e.target.value)}>
            <option value="">Choose an event</option>
            {(events.data ?? []).map((event) => <option key={event.id} value={event.id}>{event.title}</option>)}
          </Dropdown>
        </FormField>
      ) : (
        <FormField label="Project"><input value={project} maxLength={200} onChange={(e) => setProject(e.target.value)} /></FormField>
      )}
      <FormField label="Amount ($)"><input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></FormField>
      <FormField label="Note"><input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} /></FormField>
      <div className="form-actions">
        <Button shortcut="save" type="submit" disabled={saving}><T id="payroll.exception-form.save">Save Exception</T></Button>
        <Button type="button" variant="outline" shortcut="cancel-editing" data-drops="" onClick={onCancel}><T id="payroll.exception-form.cancel">Cancel</T></Button>
      </div>
    </form>
  );
}
