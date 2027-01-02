import { useState } from "react";
import { rateColorLabels, rateColors, rateColorSchema, type PositionPay, type PositionPayUpdate } from "../../../../shared/pay-rates";
import { T, useCopy } from "../../../app/copy";
import { usePermissions } from "../../../app/permissions";
import { DataTable, ErrorText, Section } from "../../../components/shared";
import { AmountBox, BAD_AMOUNT } from "../../../components/shared/amount-box";
import type { ColumnDef } from "../../../components/shared/table-features";
import { Dropdown } from "../../../components/ui/Dropdown";
import { RoundCheck } from "../../../components/ui/round-check";
import { paySettingsApi } from "../../../services/pay-settings";
import { RateChip, rateChipClass } from "./rate-chip";
import { usePayRates } from "./use-pay-rates";

// Position Pay Rates: every position of the staff position list, what an hour
// at it pays, the color that marks that rate, and whether its holder approves an
// event's hours. Each change saves on its own; a new rate counts from today.
export function PositionRatesCard() {
  const edit = usePermissions().can("staff.pay.write");
  const rates = usePayRates();
  const [error, setError] = useState("");
  const save = async (position: PositionPay, input: PositionPayUpdate) => {
    setError("");
    try { await paySettingsApi.savePosition(position.id, input); } catch (e) { setError((e as Error).message); }
    rates.reload();
  };
  const cells = { edit, save, onInvalid: () => setError(BAD_AMOUNT) };
  const columns: ColumnDef<PositionPay, unknown>[] = [
    { accessorKey: "name", header: "Position", cell: ({ row }) => <strong>{row.original.name}</strong> },
    { id: "rate", header: "Pay Rate", accessorFn: (row) => row.rateCents ?? -1, cell: ({ row }) => <PositionRate position={row.original} {...cells} /> },
    { id: "color", header: "Color", accessorFn: (row) => rateColorLabels[row.color], cell: ({ row }) => <PositionColor position={row.original} {...cells} /> },
    { id: "approves", header: "Approves Hours", accessorFn: (row) => (row.approvesHours ? "Yes" : "No"), cell: ({ row }) => <PositionApproves position={row.original} {...cells} /> },
  ];
  return <Section title={<T id="settings.compensation.position-rates">Position Pay Rates</T>}>
    <ErrorText message={error || rates.error} />
    {!rates.error && <DataTable copyKey="settings.compensation.position-rates" data={rates.data?.positions ?? []} columns={columns} loading={!rates.data} allRows search={false}
      label={<T id="settings.compensation.positions">positions</T>} labelOne={<T id="settings.compensation.positions-one">position</T>}
      empty={<T id="settings.compensation.no-positions">No positions yet. Add them in Company Settings › Setup › Lists.</T>}
      phoneCard={(position) => <div className="pay-card">
        <strong className="pay-card__title">{position.name}</strong>
        <PositionRate position={position} {...cells} />
        <PositionColor position={position} {...cells} />
        <span className="pay-card__check"><PositionApproves position={position} {...cells} /><T id="settings.compensation.approves-hours">Approves Hours</T></span>
      </div>} />}
  </Section>;
}

type CellProps = {
  position: PositionPay;
  edit: boolean;
  save: (position: PositionPay, input: PositionPayUpdate) => void;
  onInvalid: () => void;
};

function PositionRate({ position, edit, save, onInvalid }: CellProps) {
  const label = useCopy("settings.compensation.position-rate", "{position} Pay Rate", { position: position.name });
  const none = useCopy("compensation.no-rate", "No Rate");
  if (!edit) return <RateChip cents={position.rateCents} color={position.color} />;
  return <span className="pay-amount"><AmountBox cents={position.rateCents} aria-label={label} placeholder={none} onInvalid={onInvalid}
    onSave={(rateCents) => save(position, { rateCents })} /></span>;
}

function PositionColor({ position, edit, save }: CellProps) {
  const label = useCopy("settings.compensation.position-color", "{position} Color", { position: position.name });
  const chip = <RateChip cents={position.rateCents} color={position.color} />;
  if (!edit) return chip;
  return <Dropdown variant="pill" aria-label={label} value={position.color} pill={rateChipClass}
    summary={position.rateCents === null ? <span className={rateChipClass(position.color)}>{rateColorLabels[position.color]}</span> : chip}
    options={rateColors.map((color) => ({ value: color, label: rateColorLabels[color] }))}
    onValueChange={(color) => save(position, { color: rateColorSchema.parse(color) })} />;
}

function PositionApproves({ position, edit, save }: CellProps) {
  const label = useCopy("settings.compensation.position-approves", "{position} Approves Hours", { position: position.name });
  return <RoundCheck aria-label={label} checked={position.approvesHours} disabled={!edit}
    onChange={(event) => save(position, { approvesHours: event.target.checked })} />;
}
