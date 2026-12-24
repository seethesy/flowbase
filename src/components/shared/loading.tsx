import { createContext, useContext, useEffect, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { QueryClientContext, useIsFetching } from "@tanstack/react-query";
import { loadsForView } from "../../app/background-data";
import { queryClient } from "../../app/queryClient";
import { T } from "../../app/copy";
import "./loading.css";

// How the app shows a first load. A thin bar across the top of the content
// area moves while anything on the page is loading, and the part that is
// still loading shows a still placeholder shaped like what is coming in its
// own box: a table's header and grey rows, a card's lines, a record page's
// header and cards, a form's labels and fields. Neither shows for loads
// faster than LOADING_DELAY_MS, so a fast page shows nothing; a placeholder
// that did show stays at least PLACEHOLDER_MIN_MS (useLoadingHold), so it
// never flashes. Document and print views keep the spinner with a short line
// (LoadingIndicator, "Loading document…"). The bar stops moving for
// prefers-reduced-motion (loading.css); placeholders never move.

export const LOADING_DELAY_MS = 200;
export const PLACEHOLDER_MIN_MS = 300;

// True once `ms` has passed since the component mounted.
export function useDelayedFlag(ms = LOADING_DELAY_MS) {
  const [passed, setPassed] = useState(ms <= 0);
  useEffect(() => {
    if (ms <= 0) return;
    const timer = setTimeout(() => setPassed(true), ms);
    return () => clearTimeout(timer);
  }, [ms]);
  return passed;
}

// How many in-place indicators are on screen; the top bar runs while any is.
let mounted = 0;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const loadingParts = () => mounted;

function useLoadingSignal() {
  useEffect(() => {
    mounted += 1;
    notify();
    return () => {
      mounted -= 1;
      notify();
    };
  }, []);
}

// True while `loading`, and, once a placeholder has shown (loading took
// LOADING_DELAY_MS), until it has been on screen PLACEHOLDER_MIN_MS. A screen
// draws its placeholder while this is true, so a load ending just after the
// delay doesn't flash the placeholder for a frame. A load ending before the
// delay returns false at once.
export function useLoadingHold(loading: boolean, min = PLACEHOLDER_MIN_MS) {
  const [shownAt, setShownAt] = useState<number | null>(null);
  useEffect(() => {
    if (!loading || shownAt !== null) return;
    const timer = setTimeout(() => setShownAt(Date.now()), LOADING_DELAY_MS);
    return () => clearTimeout(timer);
  }, [loading, shownAt]);
  const holding = !loading && shownAt !== null && Date.now() - shownAt < min;
  useEffect(() => {
    if (loading || shownAt === null) return;
    const timer = setTimeout(() => setShownAt(null), Math.max(0, shownAt + min - Date.now()));
    return () => clearTimeout(timer);
  }, [loading, shownAt, min]);
  return loading || holding;
}

// The in-place indicator of document and print views: a spinner and a line
// saying what is loading. Its
// accessible name stays "Loading records" (a stable name); it is a
// live region, so screen readers hear its text, "Loading…" by default, which is
// in the page from the start and shown after the delay.
export function LoadingIndicator({ label, compact = false }: { label?: ReactNode; compact?: boolean }) {
  useLoadingSignal();
  const shown = useDelayedFlag();
  return (
    <div
      className={`loading-indicator${compact ? " loading-indicator--compact" : ""}${shown ? " loading-indicator--shown" : ""}`}
      role="status"
      aria-label="Loading Records"
      data-loading=""
    >
      {shown && <span className="loading-spinner" aria-hidden="true" />}
      <span className={shown ? "loading-text" : "sr-only"}>
        {label ?? <T id="shared.loading.default">Loading…</T>}
      </span>
    </div>
  );
}

// The top bar (in the app shell): runs while data the page asked for is still
// arriving or an in-place indicator is on screen, after the delay.
export function TopLoadingBar() {
  // Only first loads: a background refresh of data already on screen (a
  // renewed download link, a poll) doesn't run the bar, and neither does a page
  // loading ahead of being opened.
  // The page's query client (the app's own when no provider is above).
  const client = useContext(QueryClientContext) ?? queryClient;
  const fetching = useIsFetching({ predicate: (query) => query.state.data === undefined && loadsForView(query) }, client);
  const parts = useSyncExternalStore(subscribe, loadingParts, loadingParts);
  const busy = fetching > 0 || parts > 0;
  return busy ? <TopLoadingBarShown /> : null;
}

function TopLoadingBarShown() {
  const shown = useDelayedFlag();
  if (!shown) return null;
  return (
    <div className="top-loading-bar" data-loading-bar="" aria-hidden="true">
      <span className="top-loading-bar__runner" />
    </div>
  );
}

// A table loading again with rows on screen because the person asked
// (another filter or search, a reload) keeps its rows, dimmed (the table's
// aria-busy, loading.css), under this thin bar across its top, instead of the
// spinner. After the delay, so a fast refetch doesn't flash. A background
// refresh (a live update, the fallback timer) shows neither.
export function TableRefreshBar() {
  const shown = useDelayedFlag();
  if (!shown) return null;
  return (
    <div className="table-refresh-bar" data-refreshing="" aria-hidden="true">
      <span className="top-loading-bar__runner" />
    </div>
  );
}

// Placeholders. Each is a region with aria-busy and one status line for
// screen readers ("Loading…"); its grey shapes are hidden from them. The
// shapes take their final size at once but stay invisible until
// LOADING_DELAY_MS has passed, so a fast load shows nothing and the box
// doesn't grow when they appear. Colours come from --placeholder-fill.

// Bar widths, in percent of the cell or line, repeated so rows look like text.
const BAR_WIDTHS = [72, 56, 64, 48, 80, 60, 68, 52];
export const barWidth = (index: number) => BAR_WIDTHS[index % BAR_WIDTHS.length];

// One grey bar the height of a line of text.
export function PlaceholderBar({ width = 100, className }: { width?: number; className?: string }) {
  return <span className={["placeholder-bar", className].filter(Boolean).join(" ")} style={{ width: `${width}%` } as CSSProperties} />;
}

// The status line a placeholder region announces once.
export function PlaceholderStatus({ label }: { label?: ReactNode }) {
  return (
    <span className="sr-only" role="status" aria-label="Loading Records">
      {label ?? <T id="shared.loading.default">Loading…</T>}
    </span>
  );
}

// Inside a placeholder region: a nested placeholder (a record page's cards)
// draws only its shapes, so the page is announced and delayed once.
const InPlaceholder = createContext(false);
// Whether this part draws inside a placeholder. A record page's placeholder
// lays its cards out on the page's own grid, which marks them
// data-placeholder-block rather than data-block-id, so a card id names only
// the loaded page's card.
export const useInPlaceholder = () => useContext(InPlaceholder);

// The region around a placeholder's shapes: aria-busy, the one status line,
// the top bar's signal and the delay. Exported for shapes a screen draws
// itself (a calendar's grid, a board's columns).
export function PlaceholderRegion({ kind, className, label, children }: {
  kind: "table" | "card" | "record" | "form" | "lines";
  className?: string;
  label?: ReactNode;
  children: ReactNode;
}) {
  const nested = useContext(InPlaceholder);
  if (nested) return <div className={["placeholder", `placeholder--${kind}`, "placeholder--shown", className].filter(Boolean).join(" ")} data-placeholder={kind}>{children}</div>;
  return <PlaceholderRoot kind={kind} className={className} label={label}>{children}</PlaceholderRoot>;
}

function PlaceholderRoot({ kind, className, label, children }: {
  kind: string;
  className?: string;
  label?: ReactNode;
  children: ReactNode;
}) {
  useLoadingSignal();
  const shown = useDelayedFlag();
  return (
    <div className={["placeholder", `placeholder--${kind}`, shown && "placeholder--shown", className].filter(Boolean).join(" ")}
      aria-busy="true" data-placeholder={kind} data-loading="">
      <PlaceholderStatus label={label} />
      <div className="placeholder__shape" aria-hidden="true"><InPlaceholder.Provider value={true}>{children}</InPlaceholder.Provider></div>
    </div>
  );
}

// The rows each table last showed, and their mean height, kept for the tab's
// session (a reload too), so its next first load draws as many rows as it is
// likely to get, as tall as they were.
type RowMemory = { rows: number; height?: number };
const rowMemory = new Map<string, RowMemory>();
const rowMemoryKey = (key: string) => `flowbase.table-rows.${key}`;
export function rememberRowCount(key: string, rows: number, height?: number) {
  const memory: RowMemory = { rows, height: height && height > 0 ? Math.round(height * 10) / 10 : undefined };
  rowMemory.set(key, memory);
  try {
    sessionStorage.setItem(rowMemoryKey(key), JSON.stringify(memory));
  } catch {
    // Storage blocked: the memory lasts until the page reloads.
  }
}
function recalled(key: string): RowMemory | undefined {
  const known = rowMemory.get(key);
  if (known) return known;
  try {
    const stored = JSON.parse(sessionStorage.getItem(rowMemoryKey(key)) ?? "null") as RowMemory | null;
    return stored && typeof stored.rows === "number" ? stored : undefined;
  } catch {
    return undefined;
  }
}
// The rows a table's placeholder draws: the last count it showed, else its
// page size; and their height when it is known.
export function placeholderRowCount(key: string | undefined, pageSize: number) {
  const known = key === undefined ? undefined : recalled(key)?.rows;
  return Math.max(1, Math.min(pageSize, known ?? pageSize));
}
export const placeholderRowHeight = (key: string | undefined) => (key === undefined ? undefined : recalled(key)?.height);

// A table's body rows as grey bars, one per column, in the table's own
// row height: the height its rows last had, else a line of text inside the
// table's cell padding (an editable column's bar is padded like its edit
// button, so a table of inline editors keeps its height).
export function PlaceholderRows({ columns, rows, height, editable }: { columns: number; rows: number; height?: number; editable?: boolean[] }) {
  return <>
    {Array.from({ length: rows }, (_, row) => (
      <tr key={row} className="placeholder-row" style={height ? { height } : undefined}>
        {Array.from({ length: columns }, (_, column) => (
          <td key={column}>
            {editable?.[column]
              ? <span className="placeholder-edit-pad"><PlaceholderBar width={barWidth(row + column)} /></span>
              : <PlaceholderBar width={barWidth(row + column)} />}
          </td>
        ))}
      </tr>
    ))}
  </>;
}

// A table's body while its first load runs: the grey rows, invisible until
// the delay, with the top bar's signal. The table's card carries aria-busy
// and a PlaceholderStatus (DataTable draws this in place of its rows).
export function PlaceholderBody({ columns, rows, height, editable }: { columns: number; rows: number; height?: number; editable?: boolean[] }) {
  useLoadingSignal();
  const shown = useDelayedFlag();
  return (
    <tbody className={["placeholder-body", shown && "placeholder--shown"].filter(Boolean).join(" ")} aria-hidden="true" data-placeholder="table">
      <PlaceholderRows columns={columns} rows={rows} height={height} editable={editable} />
    </tbody>
  );
}

// A phone table's cards as grey lines: the name, then its facts.
export function PlaceholderPhoneCards({ rows }: { rows: number }) {
  return (
    <ul className="table-phone-cards">
      {Array.from({ length: rows }, (_, row) => (
        <li key={row} className="table-phone-card placeholder-phone-card">
          <span className="placeholder-lines"><PlaceholderBar width={barWidth(row) - 10} /><PlaceholderBar width={barWidth(row + 3)} className="placeholder-bar--small" /></span>
        </li>
      ))}
    </ul>
  );
}

// A table loading for the first time: its card, the real header row with
// the column names, then grey rows. `rowsKey` names the table for the last
// known row count; `phone` draws the phone layout's cards instead. Tables
// drawn by DataTable get this from its `loading` (or `paging.loading`).
export function TablePlaceholder({ columns, rows, rowsKey, pageSize = 25, phone = false, label, tableClassName }: {
  columns: ReactNode[];
  // The real table's class, for its column widths and cell padding.
  tableClassName?: string;
  rows?: number;
  rowsKey?: string;
  pageSize?: number;
  phone?: boolean;
  label?: ReactNode;
}) {
  const count = rows ?? placeholderRowCount(rowsKey, pageSize);
  const height = placeholderRowHeight(rowsKey);
  return (
    <PlaceholderRegion kind="table" label={label}>
      <div className="table-card">
        {phone ? <PlaceholderPhoneCards rows={count} /> : <div className="table-scroll">
          <table className={tableClassName}>
            <thead><tr>{columns.map((column, index) => <th key={index}>{column}</th>)}</tr></thead>
            <tbody><PlaceholderRows columns={Math.max(1, columns.length)} rows={count} height={height} /></tbody>
          </table>
        </div>}
      </div>
    </PlaceholderRegion>
  );
}

export type CardPlaceholderVariant = "list" | "stat" | "chart" | "text";

// The lines and blocks of a card's usual content: a list's rows, a stat's
// number and caption, a chart's plot, or lines of text.
function CardBody({ variant, lines }: { variant: CardPlaceholderVariant; lines: number }) {
  if (variant === "stat")
    return <div className="placeholder-stat"><PlaceholderBar width={40} className="placeholder-bar--large" /><PlaceholderBar width={64} className="placeholder-bar--small" /></div>;
  if (variant === "chart") return <div className="placeholder-block placeholder-block--chart" />;
  return (
    <div className={variant === "list" ? "placeholder-list" : "placeholder-lines"}>
      {Array.from({ length: lines }, (_, line) => <PlaceholderBar key={line} width={barWidth(line)} />)}
    </div>
  );
}

// A card loading for the first time. With `title`, the card's frame and real
// header with lines under it; without, only the lines, for a card whose
// frame and header the screen already draws.
export function CardPlaceholder({ title, variant = "list", lines = 4, label }: {
  title?: ReactNode;
  variant?: CardPlaceholderVariant;
  lines?: number;
  label?: ReactNode;
}) {
  const body = <CardBody variant={variant} lines={lines} />;
  return (
    <PlaceholderRegion kind="card" label={label}>
      {title === undefined ? body : (
        <section className="panel">
          <div className="section-heading"><h2>{title}</h2></div>
          {body}
        </section>
      )}
    </PlaceholderRegion>
  );
}

// A form or drawer loading its values: each label over a field-sized box.
export function FormPlaceholder({ fields = 4, labels, label }: {
  fields?: number;
  // The real field names, when the screen knows them.
  labels?: ReactNode[];
  label?: ReactNode;
}) {
  const names = labels ?? Array.from({ length: fields }, () => null);
  return (
    <PlaceholderRegion kind="form" label={label}>
      <div className="placeholder-form">
        {names.map((name, index) => (
          <div key={index} className="placeholder-field">
            {name === null ? <PlaceholderBar width={barWidth(index) / 2} className="placeholder-bar--small" /> : <span className="placeholder-field__label">{name}</span>}
            <span className="placeholder-field__box" />
          </div>
        ))}
      </div>
    </PlaceholderRegion>
  );
}

// A few grey lines in place, for a small part of a card (a picker, a menu,
// a short list) that has no shape of its own.
export function LinesPlaceholder({ lines = 2, label }: { lines?: number; label?: ReactNode }) {
  return (
    <PlaceholderRegion kind="lines" label={label}>
      <div className="placeholder-lines">
        {Array.from({ length: lines }, (_, line) => <PlaceholderBar key={line} width={barWidth(line)} />)}
      </div>
    </PlaceholderRegion>
  );
}
