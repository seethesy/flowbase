import { useState } from "react";
import { Plus, X } from "lucide-react";
import type { PositionPay, StaffRate, StaffRateUpdate } from "../../../../shared/pay-rates";
import { formatCents } from "../../../../shared/payments";
import { payTypeLabels, payTypes, payTypeSchema, type PayType } from "../../../../shared/staff-pay";
import { T, useCopy } from "../../../app/copy";
import { usePermissions } from "../../../app/permissions";
import { Button, confirmDialog, DataTable, ErrorText, RecordBubble, Section } from "../../../components/shared";
import { AmountBox, BAD_AMOUNT } from "../../../components/shared/amount-box";
import type { ColumnDef } from "../../../components/shared/table-features";
import { Dropdown, type DropdownOption } from "../../../components/ui/Dropdown";
import { paySettingsApi } from "../../../services/pay-settings";
import { StaffRateForm } from "./staff-rate-form";
import { usePayRates } from "./use-pay-rates";

// Staff Pay Rates: the people whose pay differs from their position's. A person
// has one rate for All Positions and one for each position that pays them
// differently. A change saves on its own and counts from today.
export function StaffRatesCard() {
  const edit = usePermissions().can("staff.pay.write");
  const rates = usePayRates();
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const run = async (work: () => Promise<unknown>) => {
    setError("");
    try { await work(); } catch (e) { setError((e as Error).message); }
    rates.reload();
  };
  const positions = rates.data?.positions ?? [];
  const cells: Omit<CellProps, "rate"> = {
    edit, positions,
    save: (rate, input) => void run(() => paySettingsApi.updateRate(rate.id, input)),
    remove: (rate) => void run(() => paySettingsApi.removeRate(rate.id)),
    onInvalid: () => setError(BAD_AMOUNT),
    onEmpty: () => setError("Enter the rate, or remove the row to pay the company's rate."),
  };
  const columns: ColumnDef<StaffRate, unknown>[] = [
    { accessorKey: "staffName", header: "Name", cell: ({ row }) => <RateName rate={row.original} />, meta: { opensRecord: true } },
    { id: "payType", header: "Pay Type", accessorFn: (row) => payTypeLabels[row.payType], cell: ({ row }) => <RatePayType rate={row.original} {...cells} /> },
    { id: "position", header: "Position", accessorFn: (row) => row.positionName ?? "", cell: ({ row }) => <RatePosition rate={row.original} {...cells} /> },
    { id: "own", header: "Own Pay Rate", accessorFn: (row) => row.rateCents ?? -1, cell: ({ row }) => <RateAmount rate={row.original} {...cells} /> },
    { id: "company", header: "Company Rate", accessorFn: (row) => companyRate(row, positions) ?? -1, cell: ({ row }) => <CompanyRate rate={row.original} positions={positions} /> },
    ...(edit ? [{ id: "remove", header: "", enableSorting: false, meta: { exportable: false },
      cell: ({ row }: { row: { original: StaffRate } }) => <RemoveRate rate={row.original} {...cells} /> } satisfies ColumnDef<StaffRate, unknown>] : []),
  ];
  return <Section title={<T id="settings.compensation.staff-rates">Staff Pay Rates</T>}
    action={edit ? <Button variant="outline" disabled={!rates.data} onClick={() => setAdding(true)}><Plus size={16} aria-hidden="true" /><T id="settings.compensation.add-rate">Add a Rate</T></Button> : undefined}>
    <ErrorText message={error || rates.error} />
    {!rates.error && <DataTable copyKey="settings.compensation.staff-rates" data={rates.data?.staff ?? []} columns={columns} loading={!rates.data}
      label={<T id="settings.compensation.rates">rates</T>}
      empty={<T id="settings.compensation.no-staff-rates">Everyone is paid their position's rate. Add a rate for someone who is paid differently.</T>}
      phoneCard={(rate) => <div className="pay-card">
        <RateName rate={rate} />
        <RatePayType rate={rate} {...cells} />
        <RatePosition rate={rate} {...cells} />
        <RateAmount rate={rate} {...cells} />
        <span className="pay-card__row">
          <span><T id="settings.compensation.company-rate">Company Rate</T>{" "}<CompanyRate rate={rate} positions={positions} /></span>
          {edit && <RemoveRate rate={rate} {...cells} />}
        </span>
      </div>} />}
    {adding && <StaffRateForm positions={positions} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); rates.reload(); }} />}
  </Section>;
}

type CellProps = {
  rate: StaffRate;
  edit: boolean;
  positions: readonly PositionPay[];
  save: (rate: StaffRate, input: StaffRateUpdate) => void;
  remove: (rate: StaffRate) => void;
  onInvalid: () => void;
  onEmpty: () => void;
};

export const ALL_POSITIONS = "all";
export const positionOptions = (positions: readonly PositionPay[], all: string): DropdownOption[] =>
  [{ value: ALL_POSITIONS, label: all, text: all }, ...positions.map(({ id, name }) => ({ value: id, label: name, text: name }))];

const companyRate = (rate: StaffRate, positions: readonly PositionPay[]) =>
  positions.find((position) => position.id === rate.positionId)?.rateCents ?? null;

function RateName({ rate }: { rate: StaffRate }) {
  return rate.userId ? <RecordBubble kind="person" id={rate.userId}>{rate.staffName}</RecordBubble> : <span>{rate.staffName}</span>;
}

function RatePayType({ rate, edit, save }: CellProps) {
  const label = useCopy("settings.compensation.rate-pay-type", "{name} Pay Type", { name: rate.staffName });
  if (!edit) return <>{payTypeLabels[rate.payType]}</>;
  // A salary covers every position, so choosing it drops the position.
  const change = (payType: PayType) => save(rate, { payType, ...(payType === "salary" && { positionId: null }) });
  return <Dropdown aria-label={label} value={rate.payType} onValueChange={(value) => change(payTypeSchema.parse(value))}
    options={payTypes.map((value) => ({ value, label: payTypeLabels[value] }))} />;
}

// The position a rate is for. One kept from a typed name that is no position
// says so, and pays nothing until someone picks.
function RatePosition({ rate, edit, positions, save }: CellProps) {
  const label = useCopy("settings.compensation.rate-position", "{name} Position", { name: rate.staffName });
  const all = useCopy("settings.compensation.all-positions", "All Positions");
  const choose = useCopy("settings.compensation.choose-position", "Choose a Position");
  const unplaced = rate.unplacedLabel !== null;
  const listed = rate.positionId === null || positions.some((position) => position.id === rate.positionId);
  if (!edit) return <>{unplaced ? choose : rate.positionName ?? all}</>;
  const options = positionOptions(positions, all);
  // A position taken off the list keeps showing until another is picked.
  if (!listed) options.push({ value: rate.positionId!, label: rate.positionName ?? "", text: rate.positionName ?? "", disabled: true });
  return <span className="pay-position">
    <Dropdown aria-label={label} aria-invalid={unplaced || undefined} disabled={rate.payType === "salary"} placeholder={choose} searchable={positions.length > 10}
      value={unplaced ? "" : rate.positionId ?? ALL_POSITIONS} options={options}
      onValueChange={(value) => save(rate, { positionId: value === ALL_POSITIONS ? null : value })} />
    {rate.unplacedLabel && <small><T id="settings.compensation.typed-position" values={{ label: rate.unplacedLabel }}>{"Was for “{label}”"}</T></small>}
  </span>;
}

function RateAmount({ rate, edit, save, onInvalid, onEmpty }: CellProps) {
  const label = useCopy("settings.compensation.rate-amount", "{name} Own Pay Rate", { name: rate.staffName });
  if (!edit) return <>{rate.rateCents === null ? "–" : formatCents(rate.rateCents)}</>;
  return <span className="pay-amount"><AmountBox cents={rate.rateCents} aria-label={label} onInvalid={onInvalid}
    onSave={(rateCents) => (rateCents === null ? onEmpty() : save(rate, { rateCents }))} /></span>;
}

function CompanyRate({ rate, positions }: { rate: StaffRate; positions: readonly PositionPay[] }) {
  if (rate.positionId === null) return <span className="pay-quiet">–</span>;
  const cents = companyRate(rate, positions);
  return <span className="pay-quiet">{cents === null ? <T id="compensation.no-rate">No Rate</T> : formatCents(cents)}</span>;
}

function RemoveRate({ rate, remove }: CellProps) {
  const label = useCopy("settings.compensation.remove-rate", "Remove {name}'s Rate", { name: rate.staffName });
  const ask = async () => {
    const sure = await confirmDialog({
      title: <T id="settings.compensation.remove-title" values={{ name: rate.staffName }}>{"Remove {name}'s own rate?"}</T>,
      body: <T id="settings.compensation.remove-body">From today they are paid their position's rate. Hours before today keep this one.</T>,
      confirmLabel: <T id="settings.compensation.remove-confirm">Remove Rate</T>,
      tone: "danger",
    });
    if (sure) remove(rate);
  };
  return <Button variant="destructive-ghost" size="icon" aria-label={label} title={label} onClick={() => void ask()}><X size={16} aria-hidden="true" /></Button>;
}
