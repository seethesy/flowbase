import type { ReactNode } from "react";
import type { ComparisonRow, ProposalComparison } from "../../../../shared/proposal-options";
import { joined, LabelT, T, useCopy } from "../../../app/copy";
import { LineTable } from "../../../components/shared/line-table";
import { amountText, changeText, changeTone } from "./options-view";

// The current version beside one option: the lines by section, then the subtotal,
// each charge, the total and the price per guest. Where the card is narrow each
// line is a block: its name, then each side and the change on a row of their own.

// A difference in price: signed, or words when there is none. Two sides that
// differ and cost the same say so.
export function PriceChange({ cents, changed = false }: { cents: number | null; changed?: boolean }) {
  if (cents === null) return "—";
  if (cents !== 0) return <strong className="price-change" data-change={changeTone(cents)}>{changeText(cents)}</strong>;
  return <span className="muted">{changed ? <T id="proposal-options.same-price">Same price</T> : <T id="proposal-options.no-change">No change</T>}</span>;
}

type Side = ComparisonRow["current"];
const sideText = (side: Side): ReactNode =>
  !side ? <span className="muted"><T id="proposal-options.not-included">Not included</T></span>
    : side.cents === null ? side.text || <T id="proposal-options.included">Included</T>
      : joined([side.text, amountText(side.cents)]);

// A charge's rate stands with its name when both sides have the same one.
function chargeRow(row: ComparisonRow): ComparisonRow {
  const rates = [row.current, row.option].flatMap((side) => (side ? [side.text] : []));
  if (rates.some((rate) => rate !== rates[0])) return row;
  const bare = (side: Side) => side && { ...side, text: "" };
  return { ...row, label: [row.label, rates[0]].filter(Boolean).join(" · "), current: bare(row.current), option: bare(row.option) };
}

export function ComparisonTable({ comparison, number, name, changesOnly, pending }: {
  comparison: ProposalComparison;
  // The current version's.
  number: number;
  // The option's.
  name: string;
  changesOnly: boolean;
  // Another option's comparison is on its way.
  pending: boolean;
}) {
  const label = {
    current: useCopy("proposal-options.current", "Current · v{number}", { number }),
    change: useCopy("proposal-options.table.change", "Price Change"),
  };
  const sections = changesOnly
    ? comparison.sections.map((section) => ({ ...section, rows: section.rows.filter((row) => row.changed) })).filter((section) => section.rows.length)
    : comparison.sections;
  const line = (key: string, title: ReactNode, current: ReactNode, option: ReactNode, change: ReactNode, row: { changed?: boolean; className?: string } = {}) => (
    <tr key={key} className={row.className} data-changed={row.changed || undefined}>
      <th scope="row" data-line="name">{title}</th>
      <td data-label={label.current}>{current}</td>
      <td data-label={name}>{option}</td>
      <td data-label={label.change} data-numeric="true" className="option-comparison__change">{change}</td>
    </tr>
  );
  const compared = (row: ComparisonRow) =>
    line(row.id, row.label, sideText(row.current), sideText(row.option), <PriceChange cents={row.changeCents} changed={row.changed} />, row);
  const totals = (key: string, title: ReactNode, sides: { current: number | null; option: number | null; changeCents: number | null }, className?: string) => {
    const amount = (cents: number | null) => (cents === null ? "—" : amountText(cents));
    return line(key, title, amount(sides.current), amount(sides.option), <PriceChange cents={sides.changeCents} />, { className });
  };
  return (
    <LineTable className="option-comparison" aria-label="Comparison" aria-busy={pending || undefined}>
      <thead>
        <tr>
          <th scope="col"><T id="proposal-options.table.line">Line</T></th>
          <th scope="col"><T id="proposal-options.current" values={{ number }}>{"Current · v{number}"}</T></th>
          <th scope="col" className="option-comparison__option">{name}</th>
          <th scope="col" data-numeric="true" className="option-comparison__change"><T id="proposal-options.table.change">Price Change</T></th>
        </tr>
      </thead>
      {sections.map((section) => (
        <tbody key={section.id}>
          <tr className="option-comparison__section">
            <th scope="rowgroup" colSpan={4}>
              {section.id.startsWith("custom:") ? section.label : <LabelT id="proposal-options.section" value={section.label}>{section.label}</LabelT>}
            </th>
          </tr>
          {section.rows.map(compared)}
        </tbody>
      ))}
      {!sections.length && (
        <tbody><tr><td colSpan={4} className="muted">
          {changesOnly ? <T id="proposal-options.table.no-changes">No line is different.</T> : <T id="proposal-options.table.no-lines">Neither has a line yet.</T>}
        </td></tr></tbody>
      )}
      <tfoot>
        {totals("subtotal", <T id="proposal-options.table.subtotal">Subtotal</T>, comparison.subtotal)}
        {comparison.charges.map((row) => compared(chargeRow(row)))}
        {totals("total", <T id="proposal-options.table.total">Total</T>, comparison.total, "option-comparison__total")}
        {totals("per-guest", <T id="proposal-options.table.per-guest">Per Guest</T>, comparison.perGuest)}
      </tfoot>
    </LineTable>
  );
}
