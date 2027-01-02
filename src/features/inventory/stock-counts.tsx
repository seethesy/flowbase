import { TrailBackLink } from "../../app/navigation-trail";
import { RecordLoadError } from "../../components/shared";
import { useState, type ReactNode } from "react";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { Dropdown } from "../../components/ui/Dropdown";
import { useParams } from "react-router-dom";
import { useAuth } from "../../app/auth";
import { useNavigate } from "../../app/use-navigate";
import { CheckCircle2, Ellipsis, Minus, Plus } from "lucide-react";
import {
  countReasons,
  countStepOf,
  stepCount,
  type CountLine,
  type SectionKind,
  type StockCount,
} from "../../../shared/inventory";
import { unitLabel } from "../../../shared/units";
import { countsApi, sectionsApi } from "../../services/core";
import { useResource } from "../../app/useResource";
import {
  PageHeader,
  Button,
  ConfirmationDialog,
  LoadingSkeleton,
  ErrorText,
  SearchInput,
} from "../../components/shared";
import { MultiFilter } from "../../components/filter-row";
import { countRounding, entryOf, forgetCountEntries, useCountEntries, type CountEntry } from "./count-entries";
import { countChoices, forgetCountFilters, linesOf, listedLines, useCountFilters, type CountFilters } from "./count-filters";
import { changeLabel, dateTimeLabel, quantityLabel } from "./inventory-labels";
import { Plural, T, useCopy } from "../../app/copy";
import "./stock-counts.css";

// Count mode: pick the location, then count what
// you see with − / + per item, on a phone, in shelf order. Each saved count
// writes a count movement for the difference, and an unfinished count can be
// resumed. Rentals are counted here only by people who can change Master
// inventory directly; others submit them for approval from the item page.

// "Start stock count" on the Inventory and Bar Inventory tabs: pick a
// location to count, or resume the count already open there.
export function StartCount({ kind = "location" }: { kind?: SectionKind }) {
  const navigate = useNavigate();
  const sections = useResource(
    ["sections", { kind }],
    () => sectionsApi.list({ kind }),
    { reference: true },
  );
  const whichLocations = useCopy("stock-counts.start-count.which-locations", "Count which locations?");
  const [error, setError] = useState("");
  const start = async (sectionId: string) => {
    setError("");
    try {
      const count = await countsApi.start(sectionId);
      navigate(`/inventory/counts/${count.id}`);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  // Help guides point at it by data-guide.
  return (
    <span className="guide-anchor" data-guide="inventory.start-count">
      {/* the menu asks "Count which locations?" above the
          locations instead of repeating its own label as a ticked option. */}
      <Dropdown
        variant="button"
        aria-label="Start Stock Count"
        value=""
        summary={<T id="stock-counts.start-count.start-stock-count">Start Stock Count</T>}
        options={(sections.data ?? []).map((section) => ({ value: section.id, label: section.name, group: whichLocations }))}
        onValueChange={(next) => next && void start(next)}
      />
      <ErrorText message={error} />
    </span>
  );
}

// One item of the count: its name and unit and a large − / number / +
// stepper (the number can be typed). In system and par stay hidden while
// counting. The row saves on its own when it loses focus and shows "Saved";
// the reason is optional, behind the row's ⋯ menu ("Count" when none). What is
// typed is the count's (count-entries.ts), so it outlives the row.
function CountLineRow({ line, entry, open, onType, onLeave }: {
  line: CountLine;
  entry: CountEntry | undefined;
  open: boolean;
  onType: (change: { quantity?: string; reason?: string }) => void;
  onLeave: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const editable = open && line.canCount;
  const { quantity, reason } = entryOf(line, entry);
  const rounding = countRounding(line);
  const unit = unitLabel(line.unit);
  const nudge = (direction: 1 | -1) => {
    const current = quantity.trim() === "" ? null : Number(quantity);
    onType({ quantity: String(stepCount(current !== null && Number.isFinite(current) ? current : null, countStepOf(line), direction)) });
  };
  return (
    <li
      className={`count-line${line.counted ? " counted" : ""}`}
      aria-label={line.name}
      // Leaving the row (not moving between its own controls, or into its
      // reason list) saves it.
      onBlur={(event) => {
        const next = event.relatedTarget as Element | null;
        if (!editable || event.currentTarget.contains(next) || next?.closest?.('[role="listbox"]')) return;
        onLeave();
      }}
    >
      <div className="count-line-heading">
        <strong>{line.name}</strong>
        <small>{unit}{rounding && <T id="stock-counts.count-line-row.nearest" values={{ step: rounding }}>{" · Nearest {step}"}</T>}</small>
      </div>
      {editable ? (
        <div className="count-entry">
          <div className="count-stepper">
            <Button type="button" variant="outline" aria-label={`Decrease ${line.name}`} onClick={() => nudge(-1)}>
              <Minus size={20} aria-hidden />
            </Button>
            <input
              type="number"
              inputMode="decimal"
              step={rounding ?? "any"}
              min="0"
              aria-label={`Count of ${line.name} (${unit})`}
              value={quantity}
              onChange={(e) => onType({ quantity: e.target.value })}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onLeave(); } }}
            />
            <Button type="button" variant="outline" aria-label={`Increase ${line.name}`} onClick={() => nudge(1)}>
              <Plus size={20} aria-hidden />
            </Button>
          </div>
          <Button type="button" variant="ghost" className="count-more" aria-label={`More for ${line.name}`}
            aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}>
            <Ellipsis size={20} aria-hidden />
          </Button>
          {entry?.state === "saving" && <span className="count-saved muted"><T id="stock-counts.count-line-row.saving">Saving…</T></span>}
          {entry?.state === "saved" && (
            <span className="count-saved" role="status"><CheckCircle2 size={16} aria-hidden /><T id="stock-counts.count-line-row.saved">Saved</T></span>
          )}
          {menuOpen && (
            <label className="form-field count-reason">
              <span><T id="stock-counts.count-line-row.reason">Reason</T></span>
              <Dropdown aria-label="Reason" value={reason} onChange={(e) => { onType({ reason: e.target.value }); onLeave(); }}>
                <option value="">Count</option>
                {countReasons.map((each) => <option key={each} value={each}>{each}</option>)}
              </Dropdown>
            </label>
          )}
          <ErrorText message={entry?.error ?? ""} />
        </div>
      ) : (
        open && (
          <p className="muted"><T id="stock-counts.count-line-row.you-can-t-count-this">{"You can't count this item."}</T></p>
        )
      )}
    </li>
  );
}

// Finish: each counted item with what the system held before, what
// was counted and the difference.
function CountSummary({ lines }: { lines: CountLine[] }) {
  const counted = lines.filter((line) => line.counted);
  if (!counted.length) return <p><T id="stock-counts.count-summary.nothing-counted">Nothing was counted.</T></p>;
  return (
    <table className="count-summary" aria-label="Counted Items">
      <thead>
        <tr>
          <th scope="col"><T id="stock-counts.count-summary.item">Item</T></th>
          <th scope="col"><T id="stock-counts.count-summary.in-system">In System</T></th>
          <th scope="col"><T id="stock-counts.count-summary.counted">Counted</T></th>
          <th scope="col"><T id="stock-counts.count-summary.difference">Difference</T></th>
        </tr>
      </thead>
      <tbody>
        {counted.map((line) => {
          const result = line.counted!;
          return (
            <tr key={line.itemId}>
              <td>{line.name}</td>
              <td>{quantityLabel(Math.round((result.quantity - result.difference) * 10_000) / 10_000, line.unit)}</td>
              <td>{quantityLabel(result.quantity, line.unit)}</td>
              <td>{changeLabel(result.difference)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

// What the progress line says is counted: the chosen types, else the chosen
// categories ("Supplies and Linens").
const inWords = new Intl.ListFormat("en-US", { type: "conjunction" });

// Category and Type, each with what the count holds, and Clear once one is set.
function CountFilterPills({ lines, filters, onChange }: {
  lines: CountLine[];
  filters: CountFilters;
  onChange: (next: Partial<CountFilters>) => void;
}) {
  const { categories, types } = useCountChoices(lines, filters.category);
  return (
    <>
      <MultiFilter label="Category" options={categories} value={filters.category} onChange={(category) => onChange({ category })} />
      <MultiFilter label="Type" options={types} value={filters.type} onChange={(type) => onChange({ type })} />
      {(filters.category.length > 0 || filters.type.length > 0) && (
        <Button type="button" variant="ghost" onClick={() => onChange({ category: [], type: [] })}>
          <T id="stock-counts.count-mode.clear-filters">Clear Filters</T>
        </Button>
      )}
    </>
  );
}
function useCountChoices(lines: CountLine[], category: string[]) {
  const noCategory = useCopy("stock-counts.count-mode.no-category", "No Category");
  const noType = useCopy("stock-counts.count-mode.no-type", "No Type");
  return countChoices(lines, category, { noCategory, noType });
}

// "3 of 11 counted in Supplies · 12 of 48 in all": the filtered part first, then
// the whole count; without a filter only the whole count.
function CountProgress({ lines, filters }: { lines: CountLine[]; filters: CountFilters }) {
  const { categories, types } = useCountChoices(lines, filters.category);
  const part = linesOf(lines, filters);
  const counted = (some: CountLine[]) => some.filter((line) => line.counted).length;
  const [choices, chosen] = filters.type.length ? [types, filters.type] : [categories, filters.category];
  return (
    <p className="count-progress" role="status">
      {chosen.length
        ? <T id="stock-counts.count-mode.of-counted-in" values={{
          counted: counted(part), count: part.length,
          names: inWords.format(new Set(choices.filter(({ value }) => chosen.includes(value)).map(({ label }) => label))),
          allCounted: counted(lines), all: lines.length,
        }}>{"{counted} of {count} counted in {names} · {allCounted} of {all} in all"}</T>
        : <T id="stock-counts.count-mode.of-counted" values={{ counted: counted(lines), count: lines.length }}>{"{counted} of {count} counted"}</T>}
    </p>
  );
}

export function CountMode() {
  const { id = "" } = useParams();
  const count = useResource(["counts", id], () => countsApi.get(id));
  const back = (
    <TrailBackLink to="/inventory">
      <T id="stock-counts.count-mode.all-inventory">← All Inventory</T>
    </TrailBackLink>
  );
  // A 403 is the no-access page; other errors keep the error line.
  if (count.error)
    return <RecordLoadError load={count} backTo="/inventory" trail={back}
      title={<T id="stock-counts.count-mode.no-access">You can't open this stock count</T>} />;
  if (!count.data) return <LoadingSkeleton />;
  // Each count has filters and typed quantities of its own.
  return <CountSheet key={count.data.id} count={count.data} update={count.update} back={back} />;
}

function CountSheet({ count: current, update, back }: {
  count: StockCount;
  update: (change: (shown: StockCount) => StockCount) => void;
  back: ReactNode;
}) {
  const navigate = useNavigate();
  const userId = useAuth()?.user.id ?? "anonymous";
  const sections = useResource(["sections", {}], () => sectionsApi.list(), { reference: true });
  const searchPlaceholder = useCopy("stock-counts.count-mode.search.placeholder", "Search items");
  const { filters, change } = useCountFilters(userId, current.id, current.lines);
  const { entries, type, save, saveAll } = useCountEntries(userId, current, update);
  const [completing, setCompleting] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<ReactNode>("");
  const open = current.status === "open";
  const forget = () => {
    forgetCountFilters(userId, current.id);
    forgetCountEntries(userId, current.id);
  };
  // The location dropdown: another location starts its count,
  // or resumes the one open there.
  const switchTo = async (sectionId: string) => {
    if (sectionId === current.sectionId) return;
    setError("");
    try {
      navigate(`/inventory/counts/${(await countsApi.start(sectionId)).id}`);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  // Finish covers every line, so what is typed anywhere in the count is saved
  // first, filtered out or not.
  const finish = async () => {
    setError("");
    setFinishing(true);
    const unsaved = await saveAll(current.lines);
    setFinishing(false);
    if (unsaved.length)
      setError(<T id="stock-counts.count-mode.not-saved" values={{ names: inWords.format(unsaved.map((line) => line.name)) }}>
        {"Not saved yet: {names}. Check what you typed there, then press Finish again."}
      </T>);
    else setCompleting(true);
  };
  const shown = listedLines(current.lines, filters, search);
  const uncounted = current.lines.filter((line) => !line.counted);
  const outOfView = uncounted.filter((line) => !shown.includes(line)).length;
  const locations = sections.data ?? [];
  return (
    <>
      {back}
      <PageHeader pageKey="inventory.count"
        title={<T id="stock-counts.count-mode.count" values={{ sectionName: current.sectionName }}>{"Count: {sectionName}"}</T>}
        subtitle={
          open
            ? <T id="stock-counts.count-mode.count-what-you-see">Choose where you are, count what you see, done. Each item saves on its own.</T>
            : <T id="stock-counts.count-mode.completed" values={{ dateTimeLabel: dateTimeLabel(current.completedAt ?? current.startedAt) }}>{"Completed {dateTimeLabel}."}</T>
        }
        eyebrow={<T id="stock-counts.count-mode.count-mode">COUNT MODE</T>}
      >
        {open && (
          <Button disabled={finishing} onClick={() => void finish()}>
            <T id="stock-counts.count-mode.finish">Finish</T>
          </Button>
        )}
      </PageHeader>
      <PageGrid pageKey="inventory.count">
      <Block id="progress" name="Count Progress" h={5}>
      <div className="count-controls">
        <Dropdown
          aria-label="Location"
          value={current.sectionId}
          options={(locations.some((section) => section.id === current.sectionId) ? locations : [
            { id: current.sectionId, name: current.sectionName }, ...locations,
          ]).map((section) => ({ value: section.id, label: section.name }))}
          onValueChange={(next) => void switchTo(next)}
        />
        <div className="count-show" role="group" aria-label="Show">
          <Button type="button" variant={filters.show === "not_counted" ? "default" : "outline"} aria-pressed={filters.show === "not_counted"} onClick={() => change({ show: "not_counted" })}>
            <T id="stock-counts.count-mode.not-counted">Not Counted</T>
          </Button>
          <Button type="button" variant={filters.show === "all" ? "default" : "outline"} aria-pressed={filters.show === "all"} onClick={() => change({ show: "all" })}>
            <T id="stock-counts.count-mode.all">All</T>
          </Button>
        </div>
        <CountFilterPills lines={current.lines} filters={filters} onChange={change} />
        <SearchInput value={search} onChange={setSearch} placeholder={searchPlaceholder} copyId="stock-counts.count-mode.search.placeholder" />
      </div>
      <ErrorText message={error} />
      <CountProgress lines={current.lines} filters={filters} />
      </Block>
      <Block id="lines" name="Count Lines" h={20}>
      {current.lines.length ? (
        shown.length ? (
          <ol className="count-lines">
            {shown.map((line) => (
              <CountLineRow
                key={line.itemId}
                line={line}
                entry={entries[line.itemId]}
                open={open}
                onType={(next) => type(line, next)}
                onLeave={() => void save(line)}
              />
            ))}
          </ol>
        ) : (
          <p className="muted"><T id="stock-counts.count-mode.nothing-to-show">No items match.</T></p>
        )
      ) : (
        <p className="muted">
          <T id="stock-counts.count-mode.nothing-is-kept-at-this">{"Nothing is kept at this location yet. Stock an item here to count it."}</T>
        </p>
      )}
      </Block>
      </PageGrid>
      <ConfirmationDialog
        open={completing}
        onClose={() => setCompleting(false)}
        title={<T id="stock-counts.count-mode.finish-this-count">Finish this count?</T>}
        confirmLabel={<T id="stock-counts.count-mode.finish">Finish</T>}
        onConfirm={async () => {
          await countsApi.complete(current.id);
          forget();
          setCompleting(false);
          navigate("/inventory");
        }}
      >
        <CountSummary lines={current.lines} />
        {uncounted.length > 0
          ? <p><Plural id="stock-counts.count-mode.items-weren-t-counted-their" count={uncounted.length} values={{ value: uncounted.length }} one="{value} item wasn't counted; its stock stays as it is." other="{value} items weren't counted; their stock stays as it is." /></p>
          : <p><T id="stock-counts.count-mode.every-item-has-been-counted">Every item has been counted.</T></p>}
        {outOfView > 0 && (
          <div className="count-out-of-view">
            <p><Plural id="stock-counts.count-mode.out-of-view" count={outOfView} one="{count} uncounted item is hidden by your filters." other="{count} uncounted items are hidden by your filters." /></p>
            <Button type="button" variant="outline" onClick={() => {
              change({ category: [], type: [], show: "not_counted" });
              setSearch("");
              setCompleting(false);
            }}>
              <T id="stock-counts.count-mode.show-them">Show Them</T>
            </Button>
          </div>
        )}
      </ConfirmationDialog>
    </>
  );
}
