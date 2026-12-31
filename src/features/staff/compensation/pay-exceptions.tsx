import { useState } from "react";
import { Plus, Wallet, X } from "lucide-react";
import { inPeriod, type PayPeriod } from "../../../../shared/pay-periods";
import { dollarsToCents, formatCents } from "../../../../shared/payments";
import type { PayException } from "../../../../shared/staff-pay";
import { addLocalDays, businessToday, formatBusinessDate } from "../../../../shared/time";
import { T, useCopy } from "../../../app/copy";
import { FilterItem } from "../../../app/live-edit/layout-row";
import { useResource } from "../../../app/useResource";
import { useFilterSet } from "../../../components/filter-row";
import {
  AddField, Button, confirmDialog, created, DataTable, ErrorText, FilterBar, FormDrawer, MissingBanner, RecordBubble, RequiredGroup, RequiredStatus, Section, useRequiredFields,
} from "../../../components/shared";
import { AmountBox, BAD_AMOUNT } from "../../../components/shared/amount-box";
import type { ColumnDef } from "../../../components/shared/table-features";
import { Dropdown } from "../../../components/ui/Dropdown";
import { SegmentedControl } from "../../../components/ui/segmented-control";
import { eventsApi } from "../../../services/core";
import { staffApi } from "../../../services/staff";
import { staffPayApi } from "../../../services/staff-pay";
import { PersonOf } from "./parts";

// Pay Exceptions: pay for one event or one project beside the person's usual rate.
// One for an event replaces their pay for it. Before there is a pay schedule there is
// no period, and every exception shows.
type Period = Pick<PayPeriod, "start" | "end">;
export function PayExceptionsCard({ period, edit, onChanged }: { period: Period | null; edit: boolean; onChanged: () => void }) {
  const [everyPeriod, setAll] = useState(false);
  const all = everyPeriod || !period;
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const filters = useFilterSet({ all: [everyPeriod, setAll, false] });
  const list = useResource(["staff-pay", "exceptions", all ? "all" : period.start], () => staffPayApi.exceptions(all ? undefined : period.start), { keepPrevious: true });
  const label = { period: useCopy("compensation.exceptions.this-period", "This Period"), all: useCopy("compensation.exceptions.all", "All") };
  const reload = () => { list.reload(); onChanged(); };
  const run = async (work: () => Promise<unknown>) => {
    setError("");
    try { await work(); } catch (e) { setError((e as Error).message); }
    reload();
  };
  const cells = { edit, run, onInvalid: () => setError(BAD_AMOUNT) };
  const columns: ColumnDef<PayException, unknown>[] = [
    { accessorKey: "staffFullName", header: "Name", meta: { opensRecord: true }, cell: ({ row }) => <Who item={row.original} /> },
    { id: "for", header: "Event or Project", accessorFn: (item) => item.eventTitle ?? item.project ?? "", cell: ({ row }) => <For item={row.original} /> },
    { accessorKey: "date", header: "Date", cell: ({ row }) => formatBusinessDate(row.original.date) },
    { accessorKey: "note", header: "Note", meta: { edit: "text", canEdit: (item) => edit && !item.paid,
      onEdit: async (item, value) => { await staffPayApi.updateException(item.id, { note: value }); reload(); } } },
    { accessorKey: "amountCents", header: "Amount", meta: { numeric: true }, cell: ({ row }) => <Amount item={row.original} {...cells} /> },
    ...(edit ? [{ id: "actions", header: "", enableSorting: false, meta: { exportable: false },
      cell: ({ row }: { row: { original: PayException } }) => <Remove item={row.original} {...cells} /> } satisfies ColumnDef<PayException, unknown>] : []),
  ];
  return <Section title={<T id="compensation.pay-exceptions">Pay Exceptions</T>}
    action={edit ? <Button variant="outline" onClick={() => setAdding(true)}><Plus size={16} aria-hidden="true" /><T id="compensation.exceptions.add">Add an Exception</T></Button> : undefined}>
    <FilterBar state={filters} actionsOf="payroll.exceptions">
      {period && <FilterItem id="compensation.exceptions.period" name="Pay Period" keys={["all"]}>
        <SegmentedControl label="Pay Period" value={all ? "all" : "period"} onChange={(next) => setAll(next === "all")}
          options={[{ value: "period", label: label.period }, { value: "all", label: label.all }]} />
      </FilterItem>}
    </FilterBar>
    <ErrorText message={error || list.error} />
    {!list.error && <DataTable copyKey="payroll.exceptions" data={list.data ?? []} columns={columns} loading={!list.data}
      label={<T id="compensation.exceptions.exceptions">exceptions</T>} labelOne={<T id="compensation.exceptions.exceptions-one">exception</T>}
      empty={{ icon: Wallet, title: <T id="compensation.exceptions.none">No pay exceptions. Add one when someone is paid differently for an event or a project.</T> }}
      phoneCard={(item) => <span className="pay-card">
        <span className="pay-card__row"><Who item={item} /><Remove item={item} {...cells} /></span>
        <For item={item} />
        <span className="pay-quiet">{formatBusinessDate(item.date)}{item.note && ` · ${item.note}`}</span>
        <Amount item={item} {...cells} />
      </span>} />}
    {adding && <ExceptionForm period={period ?? { start: addLocalDays(businessToday(), -60), end: businessToday() }} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); }} />}
  </Section>;
}

type CellProps = { item: PayException; edit: boolean; run: (work: () => Promise<unknown>) => Promise<void>; onInvalid: () => void };
const Who = ({ item }: { item: PayException }) => <PersonOf person={{ userId: item.userId, name: item.staffFullName }} />;
const For = ({ item }: { item: PayException }) => (item.eventId ? <RecordBubble kind="event" id={item.eventId}>{item.eventTitle}</RecordBubble> : <span>{item.project}</span>);
function Amount({ item, edit, run, onInvalid }: CellProps) {
  const label = useCopy("compensation.exceptions.amount-of", "{name} Amount", { name: item.staffFullName });
  // Once an approved payroll paid it, it stays as it was.
  if (!edit || item.paid) return <strong>{formatCents(item.amountCents)}</strong>;
  return <span className="pay-amount"><AmountBox cents={item.amountCents} aria-label={label} onInvalid={onInvalid}
    onSave={(amountCents) => void (amountCents === null ? onInvalid() : run(() => staffPayApi.updateException(item.id, { amountCents })))} /></span>;
}
function Remove({ item, edit, run }: CellProps) {
  const label = useCopy("compensation.exceptions.delete-of", "Delete {name}'s Exception", { name: item.staffFullName });
  if (!edit || item.paid) return null;
  const ask = async () => {
    const sure = await confirmDialog({
      title: <T id="compensation.exceptions.delete-title" values={{ name: item.staffFullName }}>{"Delete {name}'s pay exception?"}</T>,
      confirmLabel: <T id="compensation.exceptions.delete">Delete</T>, tone: "danger",
    });
    if (sure) await run(() => staffPayApi.removeException(item.id));
  };
  return <Button variant="destructive-ghost" size="icon" aria-label={label} title={label} onClick={() => void ask()}><X size={16} aria-hidden="true" /></Button>;
}

// Add an Exception: who, the event or the project with its day, the amount and why.
function ExceptionForm({ period, onClose, onSaved }: { period: Period; onClose: () => void; onSaved: () => void }) {
  const staff = useResource(["staff"], () => staffApi.list(), { reference: true });
  const events = useResource(["staff-pay", "events", period.start, period.end], async () => (await eventsApi.list({ from: period.start, to: period.end })).rows);
  const [userId, setUserId] = useState("");
  const [kind, setKind] = useState<"event" | "project">("event");
  const [eventId, setEventId] = useState("");
  const [project, setProject] = useState("");
  const [date, setDate] = useState(() => (inPeriod(period, businessToday()) ? businessToday() : period.end));
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const amountCents = dollarsToCents(amount);
  const required = useRequiredFields({ name: Boolean(userId), for: kind === "event" ? Boolean(eventId) : Boolean(project.trim() && date), amount: Boolean(amount.trim()) });
  const label = {
    name: useCopy("compensation.exception-form.name", "Name"),
    choose: useCopy("compensation.exception-form.choose-name", "Choose a Person"),
    kind: useCopy("compensation.exception-form.for", "For"),
    event: useCopy("compensation.exception-form.event", "Event"),
    project: useCopy("compensation.exception-form.project", "Project"),
    chooseEvent: useCopy("compensation.exception-form.choose-event", "Choose an Event"),
  };
  const save = async () => {
    setError("");
    if (!required.attempt()) return;
    if (amountCents === null || amountCents < 0) return setError(BAD_AMOUNT);
    try {
      const item = await staffPayApi.addException({
        userId, eventId: kind === "event" ? eventId : null, project: kind === "project" ? project.trim() : null, payDate: kind === "project" ? date : null, amountCents, note,
      });
      return created({ lead: <T id="compensation.exception-form.added">Pay exception added</T>, name: item.staffFullName, id: item.id, done: onSaved });
    } catch (e) { setError((e as Error).message); }
  };
  return <FormDrawer add onClose={onClose} onSubmit={save} error={error || staff.error || events.error}
    title={<T id="compensation.exception-form.title">New Pay Exception</T>}
    titleHint={<T id="compensation.exception-form.hint">One for an event replaces the person's pay for that event. One for a project is added to their pay.</T>}
    footerNote={<RequiredStatus missing={required.missing.length} tried={required.tried} />}
    saveLabel={<T id="compensation.exceptions.add">Add an Exception</T>} cancelLabel={<T id="compensation.cancel">Cancel</T>}>
    {required.tried && <MissingBanner count={required.missing.length} />}
    <RequiredGroup>
      <AddField label={label.name} required error={required.shows("name") ? <T id="compensation.exception-form.name-missing">Choose who it is for.</T> : undefined}>
        <Dropdown aria-label={label.name} required searchable value={userId} placeholder={label.choose} aria-invalid={required.shows("name") || undefined}
          options={(staff.data ?? []).filter((member) => member.active).map((member) => ({ value: member.id, label: member.name, text: member.name }))} onValueChange={setUserId} />
      </AddField>
      <AddField label={label.kind}>
        <SegmentedControl label={label.kind} value={kind} onChange={setKind} options={[{ value: "event", label: label.event }, { value: "project", label: label.project }]} />
      </AddField>
      {kind === "event" ? <AddField label={label.event} required error={required.shows("for") ? <T id="compensation.exception-form.event-missing">Choose the event.</T> : undefined}>
        <Dropdown aria-label={label.event} required searchable value={eventId} placeholder={label.chooseEvent} aria-invalid={required.shows("for") || undefined}
          options={(events.data ?? []).map((event) => ({ value: event.id, label: event.title, text: event.title }))} onValueChange={setEventId} />
      </AddField> : <>
        <AddField label={label.project} htmlFor="pay-exception-project" required errorId="pay-exception-project-error" error={required.shows("for") ? <T id="compensation.exception-form.project-missing">Name the project and its day.</T> : undefined}>
          <input id="pay-exception-project" value={project} maxLength={200} aria-required="true" aria-invalid={required.shows("for") || undefined} onChange={(event) => setProject(event.target.value)} />
        </AddField>
        <AddField label={<T id="compensation.exception-form.date">Date</T>} htmlFor="pay-exception-date" required
          hint={<T id="compensation.exception-form.date-hint">The pay period of this day pays it.</T>}>
          <input id="pay-exception-date" type="date" value={date} aria-required="true" onChange={(event) => setDate(event.target.value)} />
        </AddField>
      </>}
      <AddField label={<T id="compensation.exception-form.amount">Amount ($)</T>} htmlFor="pay-exception-amount" required errorId="pay-exception-amount-error"
        error={required.shows("amount") ? <T id="compensation.exception-form.amount-missing">Enter the amount.</T> : undefined}>
        <input id="pay-exception-amount" inputMode="decimal" value={amount} aria-required="true" aria-invalid={required.shows("amount") || undefined} onChange={(event) => setAmount(event.target.value)} />
      </AddField>
      <AddField label={<T id="compensation.exception-form.note">Note</T>} htmlFor="pay-exception-note">
        <input id="pay-exception-note" value={note} maxLength={1000} onChange={(event) => setNote(event.target.value)} />
      </AddField>
    </RequiredGroup>
  </FormDrawer>;
}
