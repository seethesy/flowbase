import { createContext, Fragment, useContext, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowDown, ArrowUp } from "lucide-react";
import { flexRender, type SortingState } from "@tanstack/react-table";
import type { RowData, Table } from "./table-features";
import { Dropdown } from "../ui/Dropdown";
import { RoundCheck } from "../ui/round-check";
import { T, useCopy } from "../../app/copy";
import { Facts } from "./facts";
import { InsideRecordLink } from "./record-bubble";
import { rowLinkProps } from "./row-link";
import { rowOpenProps } from "./row-open";
import "./phone-cards.css";

// A table's rows as cards on a phone (DataTable's `phoneCard`): the sort control
// above them, each card with its check when the table selects rows, and the
// pieces a card is made of.

// Whether a card shows a column's fact: false for one hidden in the table. A
// value this person can't see is the card's own to leave out, as the column's
// cell does.
export type CardShows = (columnId: string) => boolean;

// The record ids of the cards on screen, for what they load together (their
// photos). Empty outside a table's cards.
const CardIdsContext = createContext<string[]>([]);
export const useCardIds = () => useContext(CardIdsContext);

// What a card is made of: the picture on the left, the record's name with a
// badge beside it, its facts in one dotted line, links under them and the row's
// actions on the right.
export function PhoneCard({ picture, title, href, badge, facts, links, actions }: {
  // 44px wide: a photo (RecordPhoto), a PersonAvatar.
  picture?: ReactNode;
  title: ReactNode;
  // The record's page: the name is then a link to it. The rest of the card
  // opens the record by the table's own onRow or rowHref.
  href?: string;
  // A status pill, or what needs a look (Low).
  badge?: ReactNode;
  // The two to four facts people look for first. An empty one takes no dot.
  facts?: ReactNode[];
  // Links a finger can press, e.g. a phone number and an email.
  links?: ReactNode;
  // The row's own buttons.
  actions?: ReactNode;
}) {
  const shown = (facts ?? []).filter((fact) => fact !== null && fact !== undefined && fact !== false && fact !== "");
  return (
    <>
      {picture && <span className="phone-card-picture">{picture}</span>}
      <span className="phone-card-main">
        <span className="phone-card-head">
          <span className="phone-card-title">{href ? <Link to={href}><InsideRecordLink>{title}</InsideRecordLink></Link> : title}</span>
          {badge}
        </span>
        {shown.length > 0 && <Facts className="phone-card-meta">{shown}</Facts>}
        {links && <span className="phone-card-links">{links}</span>}
      </span>
      {actions && <span className="phone-card-actions">{actions}</span>}
    </>
  );
}

// The check that selects a card's row.
function CardCheck({ name, checked, onToggle }: { name: string; checked: boolean; onToggle: (from: HTMLElement) => void }) {
  const label = useCopy("shared.phone-cards.select", "Select {name}", { name });
  return (
    <label className="phone-card-check">
      <RoundCheck aria-label={label} checked={checked} onChange={(event) => onToggle(event.currentTarget)} />
    </label>
  );
}

export type CardSelection<Row> = {
  selected: string[];
  idOf: (row: Row) => string;
  // The row in words, for its check's name.
  nameOf: (row: Row) => string;
  toggle: (id: string, from: HTMLElement) => void;
};
export function PhoneCards<Row>({ rows, card, shows, ids, rowHref, onRow, rowClassName, rowDetail, selection, groups }: {
  rows: { id: string; original: Row }[];
  card: (row: Row, shows: CardShows) => ReactNode;
  shows: CardShows;
  // The rows' record ids, when each has one.
  ids: string[];
  rowHref?: (row: Row) => string;
  onRow?: (row: Row) => void;
  rowClassName: (row: Row) => string;
  rowDetail?: (row: Row) => ReactNode;
  selection?: CardSelection<Row>;
  // Lays the cards out itself (DataTable's `phoneGroups`).
  groups?: (cards: { row: Row; card: ReactNode }[]) => ReactNode;
}) {
  const drawn = rows.map(({ id, original }) => {
    const detail = rowDetail?.(original);
    const picked = selection?.selected.includes(selection.idOf(original)) ?? false;
    return { row: original, card: (
      <Fragment key={id}>
        <li tabIndex={onRow ? 0 : undefined}
          {...(rowHref ? rowLinkProps(rowHref(original), () => onRow?.(original))
            : onRow ? rowOpenProps(() => onRow(original)) : {})}
          className={["table-phone-card", onRow && "table-row-openable", picked && "is-selected", rowClassName(original)].filter(Boolean).join(" ")}>
          {selection && <CardCheck name={selection.nameOf(original)} checked={picked} onToggle={(from) => selection.toggle(selection.idOf(original), from)} />}
          {card(original, shows)}
        </li>
        {detail != null && <li className="table-phone-card-detail">{detail}</li>}
      </Fragment>
    ) };
  });
  return (
    <CardIdsContext.Provider value={ids}>
      {groups ? groups(drawn) : <ul className="table-phone-cards">{drawn.map((each) => each.card)}</ul>}
    </CardIdsContext.Provider>
  );
}

// The sort of a table drawn as cards, which has no headers to press: the column,
// and once one is chosen the direction. It sets the table's own sort.
export function PhoneSort<Row extends RowData>({ table, sorting, onSort, labelOf, offers }: {
  table: Table<Row>;
  sorting: SortingState;
  onSort: (next: SortingState) => void;
  // A header's text, as the table words it; null for one that isn't plain text.
  labelOf: (header: unknown, meta: unknown) => ReactNode | null;
  offers: (columnId: string) => boolean;
}) {
  const label = useCopy("shared.phone-cards.sort-by", "Sort By");
  const ascending = useCopy("shared.phone-cards.ascending", "Sort Ascending");
  const descending = useCopy("shared.phone-cards.descending", "Sort Descending");
  const headers = table.getHeaderGroups()[0].headers.filter((header) => header.column.getCanSort() && offers(header.column.id));
  if (!headers.length) return null;
  const current = sorting[0];
  return (
    <div className="phone-sort">
      <span className="phone-sort__label" aria-hidden="true">{label}</span>
      <Dropdown variant="filter" aria-label={label} value={current?.id ?? ""}
        options={[
          { value: "", label: <T id="shared.phone-cards.default-order">Default Order</T>, text: "Default Order" },
          ...headers.map((header) => {
            const { header: heading, meta } = header.column.columnDef;
            return {
              value: header.column.id,
              label: labelOf(heading, meta) ?? flexRender(heading, header.getContext()),
              text: meta?.header ?? (typeof heading === "string" ? heading : header.column.id),
            };
          }),
        ]}
        onValueChange={(id) => {
          const column = headers.find((header) => header.column.id === id)?.column;
          // The direction a first press on the column's header gives.
          onSort(column ? [{ id, desc: column.getFirstSortDir() === "desc" }] : []);
        }} />
      {current && (
        <button type="button" className="btn-icon phone-sort__direction" aria-label={current.desc ? ascending : descending}
          onClick={() => onSort([{ ...current, desc: !current.desc }])}>
          {current.desc ? <ArrowDown size={16} aria-hidden="true" /> : <ArrowUp size={16} aria-hidden="true" />}
        </button>
      )}
    </div>
  );
}
