import { useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { useInRouterContext } from "react-router-dom";
import type { Navigate } from "../../app/use-navigate";
import { formatBusinessDate } from "../../../shared/time";
import { LoadMore } from "../../app/paging";
import { T } from "../../app/copy";
import { RowNavigator, rowLinkProps, rowTabHref } from "../shared/row-link";
import { rowOpenProps } from "../shared/row-open";
import { TableScroll } from "../shared/table-scroll";
import { formatCell, formatChange, hasCents, type Unit } from "./format";

// The table of a report's numbers: a name to a row and a number to a column, each
// in its own unit. It sorts, unknown values stay last either way, and the total
// row is kept at the foot. ReportTable gives it a chart's numbers; a report
// about clients, venues or sources gives it its own columns.
// What a press opens, and what its button is called for a screen reader: "Open
// the week of December 21".
export type Opener = { label: string; onPick: () => void };
export type RecordColumn<Row> = {
  key: string;
  name: ReactNode;
  unit: Unit | "date";
  // Null is unknown, written "—". A date is a calendar date ("2026-12-03").
  read: (row: Row) => number | string | null;
  total?: number | null;
  // A small second line under the number: "2 of 5".
  note?: (row: Row) => ReactNode;
  totalNote?: ReactNode;
  // Which day puts a record in this column, under its name.
  basis?: ReactNode;
  // The same words in every row, for what the app doesn't record.
  says?: ReactNode;
  // How a row's number is written, where its unit's own way doesn't say it:
  // "3.2 working hours".
  write?: (value: number, row: Row) => string;
  // What a row says for a number it doesn't know, where it has a reason: "Too
  // few to compare".
  unknown?: (row: Row) => ReactNode;
  // A move, written with its sign: "+$2,000", "+5 points", "+20%".
  move?: "amount" | "percent";
  // An amount that never shows cents, nor brings them to the table.
  whole?: boolean;
  // What a row's number opens, and the total's; a zero opens nothing.
  opens?: (row: Row) => Opener | undefined;
  totalOpens?: Opener;
};
type Sort = { by: string; down: boolean };

export function RecordTable<Row extends { key: string }>({ label, category, rows, name, columns, totals = false, target, sort: first = { by: "", down: false }, last, marked, link, onOpen, pick, pageSize, empty }: {
  label: string;
  category: ReactNode;
  // In the order the first column sorts by: time, or A to Z.
  rows: readonly Row[];
  name: (row: Row) => ReactNode;
  columns: readonly RecordColumn<Row>[];
  totals?: boolean;
  target?: { name: ReactNode; value: number; unit: Unit };
  sort?: Sort;
  // A row that stays last however the table is sorted.
  last?: (row: Row) => boolean;
  // The rows the report marks, which say so by their name: the page's period
  // among a year's months.
  marked?: (row: Row) => boolean;
  // A row opens its record's page, or what the report shows for it.
  link?: (row: Row) => string | null;
  onOpen?: (row: Row) => void;
  // Or its name alone is a button, where only some rows have something to open.
  pick?: (row: Row) => Opener | undefined;
  // A long table shows this many rows, then as many more at each press.
  pageSize?: number;
  // What a search that leaves no row says.
  empty?: ReactNode;
}) {
  const [sort, setSort] = useState<Sort>(first);
  const [pages, setPages] = useState(1);
  const navigator = useRef<Navigate | null>(null);
  const routed = useInRouterContext();
  const amounts = columns.filter((column) => column.unit === "money" && !column.whole).flatMap((column) => [...rows.map(column.read), column.total ?? null]);
  const cents = hasCents([target?.unit === "money" ? target.value : null, ...amounts.filter((value) => typeof value !== "string")]);
  const write = (value: number | string | null | undefined, { unit, move, whole }: RecordColumn<Row>) => {
    if (typeof value === "string") return formatBusinessDate(value);
    if (typeof value !== "number" || unit === "date") return "—";
    if (!move) return formatCell(value, unit, cents && !whole);
    // A move has its sign: an amount keeps the table's cents, a percent that is
    // a move stays a percent, and one between percentages is points.
    if (cents && unit === "money") return `${value > 0 ? "+" : ""}${formatCell(value, unit, true)}`;
    return move === "percent" ? `${value > 0 ? "+" : ""}${formatCell(value, "percent", false)}` : formatChange(value, unit);
  };
  const sorted = columns.find((column) => column.key === sort.by);
  const ordered = [...rows];
  if (sorted) ordered.sort((a, b) => {
    const [x, y] = [sorted.read(a), sorted.read(b)];
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    return (x < y ? -1 : x > y ? 1 : 0) * (sort.down ? -1 : 1);
  });
  else if (sort.down) ordered.reverse();
  if (last) ordered.sort((a, b) => Number(last(a)) - Number(last(b)));
  const shown = pageSize ? ordered.slice(0, pages * pageSize) : ordered;
  // A number's first press puts the largest first.
  const press = (by: string) => setSort((now) => ({ by, down: now.by === by ? !now.down : by !== "" }));
  const head = (key: string, title: ReactNode, column?: RecordColumn<Row>) => {
    const on = sort.by === key;
    const Icon = !on ? ArrowUpDown : sort.down ? ArrowDown : ArrowUp;
    const basis = column?.basis && <small className="report-table__basis">{column.basis}</small>;
    if (column?.says) return <th key={key} scope="col" data-numeric="true">{title}{basis}</th>;
    return (
      <th key={key} scope="col" data-numeric={key ? "true" : undefined} aria-sort={on ? (sort.down ? "descending" : "ascending") : "none"}>
        <button type="button" onClick={() => press(key)}>{title}<Icon size={12} aria-hidden="true" /></button>{basis}
      </th>
    );
  };
  // `row`: left out for the total row, which is written its unit's own way.
  const cell = (column: RecordColumn<Row>, value: number | string | null | undefined, note?: ReactNode, row?: Row) => {
    const text = value === null || value === undefined ? (row && column.unknown?.(row)) || "—"
      : typeof value === "number" && row && column.write ? column.write(value, row) : write(value, column);
    const opener = value ? (row ? column.opens?.(row) : column.totalOpens) : undefined;
    const words = opener && typeof text === "string" ? button({ ...opener, label: `${opener.label}: ${text}` }, text) : text;
    return (
      <td key={column.key} data-numeric="true">
        <span className="report-table__name" aria-hidden="true">{column.name}</span>
        {note ? <span>{words}<small className="report-table__note">{note}</small></span> : words}
      </td>
    );
  };
  const button = ({ label, onPick }: Opener, words: ReactNode) =>
    <button type="button" className="report-table__open" aria-label={label} onClick={onPick}>{words}</button>;
  const says = (column: RecordColumn<Row>) =>
    <td key={column.key} data-numeric="true"><span className="report-table__name" aria-hidden="true">{column.name}</span><span className="report-table__says">{column.says}</span></td>;
  const opens = (row: Row) => {
    const to = routed ? link?.(row) : null;
    if (to) return { row: rowLinkProps(to, () => navigator.current?.(to)), name: <a className="report-table__open" href={rowTabHref(to)}>{name(row)}</a> };
    if (onOpen) return { row: rowOpenProps(() => onOpen(row)), name: <button type="button" className="report-table__open" aria-haspopup="dialog" onClick={() => onOpen(row)}>{name(row)}</button> };
    const opener = pick?.(row);
    return { row: {}, name: opener ? button(opener, name(row)) : name(row) };
  };
  return (
    <>
      {link && routed && <RowNavigator target={navigator} />}
      {/* More than two numbers to a row don't fit a phone side by side, nor more
          than six a small card: there each number goes on its own line, by its name. */}
      <TableScroll className={columns.length > 6 ? "report-table report-table--many" : columns.length > 2 ? "report-table report-table--wide" : "report-table"}>
        <table aria-label={label}>
          <thead><tr>{head("", category)}{columns.map((column) => head(column.key, column.name, column))}</tr></thead>
          <tbody>
            {empty && !shown.length && <tr><td colSpan={columns.length + 1} className="muted">{empty}</td></tr>}
            {shown.map((row) => {
              const open = opens(row);
              return (
                <tr key={row.key} {...open.row} className={"onClick" in open.row ? "table-row-openable" : undefined} data-marked={marked?.(row) ? "" : undefined}>
                  <th scope="row">
                    {open.name}
                    {marked?.(row) && <span className="report-table__marked"><T id="shared.report-table.selected">Selected</T></span>}
                  </th>
                  {columns.map((column) => (column.says ? says(column) : cell(column, column.read(row), column.note?.(row), row)))}
                </tr>
              );
            })}
          </tbody>
          {(totals || target) && (
            <tfoot>
              {totals && (
                <tr>
                  <th scope="row"><T id="shared.report-card.total">Total</T></th>
                  {columns.map((column) => (column.says ? says(column) : cell(column, column.total, column.totalNote)))}
                </tr>
              )}
              {target && <tr><th scope="row">{target.name}</th><td colSpan={columns.length} data-numeric="true">{formatCell(target.value, target.unit, cents)}</td></tr>}
            </tfoot>
          )}
        </table>
      </TableScroll>
      <LoadMore list={{ hasMore: shown.length < ordered.length, loadingMore: false, loadMore: () => setPages(pages + 1) }}
        label={<T id="shared.report-table.show-more">Show More</T>} />
    </>
  );
}
