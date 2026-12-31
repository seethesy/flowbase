import { TrailBackLink } from "../../app/navigation-trail";
import { RecordLoadError } from "../../components/shared";
import { useState } from "react";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { Dropdown } from "../../components/ui/Dropdown";
import { useParams } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import { CheckCircle2, Ellipsis, Minus, Plus } from "lucide-react";
import {
  barCountStep,
  countReasons,
  countStepOf,
  fitsCountStep,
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
// the reason is optional, behind the row's ⋯ menu ("Count" when none).
function CountLineRow({
  count,
  line,
  onSaved,
}: {
  count: StockCount;
  line: CountLine;
  onSaved: (count: StockCount) => void;
}) {
  const savedReason = line.counted && line.counted.reason !== "Count" ? line.counted.reason : "";
  const [quantity, setQuantity] = useState(line.counted ? String(line.counted.quantity) : "");
  const [reason, setReason] = useState(savedReason);
  const [menuOpen, setMenuOpen] = useState(false);
  const [error, setError] = useState("");
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const editable = count.status === "open" && line.canCount;
  // Beer and wine count to the nearest 0.5, liquor to the nearest 0.25; the
  // stepper moves other items by 1.
  const rounding = line.subtype === "bar" ? barCountStep(line.category) : null;
  const step = countStepOf(line);
  const unit = unitLabel(line.unit);
  const save = async (nextQuantity = quantity, nextReason = reason) => {
    if (nextQuantity.trim() === "") return;
    const amount = Number(nextQuantity);
    if (Number.isNaN(amount) || amount < 0) return setError("Enter the quantity you counted.");
    if (!fitsCountStep(amount, rounding)) return setError(`Round to the nearest ${rounding}.`);
    if (line.counted && line.counted.quantity === amount && savedReason === nextReason) return;
    setState("saving");
    setError("");
    try {
      onSaved(await countsApi.saveLine(count.id, { itemId: line.itemId, quantity: amount, reason: nextReason }));
      setState("saved");
    } catch (e) {
      setState("idle");
      setError((e as Error).message);
    }
  };
  const nudge = (direction: 1 | -1) => {
    const current = quantity.trim() === "" ? null : Number(quantity);
    setState("idle");
    setQuantity(String(stepCount(current !== null && Number.isFinite(current) ? current : null, step, direction)));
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
        void save();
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
              onChange={(e) => { setState("idle"); setQuantity(e.target.value); }}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void save(); } }}
            />
            <Button type="button" variant="outline" aria-label={`Increase ${line.name}`} onClick={() => nudge(1)}>
              <Plus size={20} aria-hidden />
            </Button>
          </div>
          <Button type="button" variant="ghost" className="count-more" aria-label={`More for ${line.name}`}
            aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}>
            <Ellipsis size={20} aria-hidden />
          </Button>
          {state === "saving" && <span className="count-saved muted"><T id="stock-counts.count-line-row.saving">Saving…</T></span>}
          {state === "saved" && (
            <span className="count-saved" role="status"><CheckCircle2 size={16} aria-hidden /><T id="stock-counts.count-line-row.saved">Saved</T></span>
          )}
          {menuOpen && (
            <label className="form-field count-reason">
              <span><T id="stock-counts.count-line-row.reason">Reason</T></span>
              <Dropdown aria-label="Reason" value={reason} onChange={(e) => {
                setReason(e.target.value);
                setState("idle");
                void save(quantity, e.target.value);
              }}>
                <option value="">Count</option>
                {countReasons.map((each) => <option key={each} value={each}>{each}</option>)}
              </Dropdown>
            </label>
          )}
          <ErrorText message={error} />
        </div>
      ) : (
        count.status === "open" && (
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

export function CountMode() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const count = useResource(["counts", id], () => countsApi.get(id));
  const sections = useResource(["sections", {}], () => sectionsApi.list(), { reference: true });
  const searchPlaceholder = useCopy("stock-counts.count-mode.search.placeholder", "Search items");
  const [completing, setCompleting] = useState(false);
  const [show, setShow] = useState<"all" | "not_counted">("all");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const back = (
    <TrailBackLink to="/inventory">
      <T id="stock-counts.count-mode.all-inventory">← All Inventory</T>
    </TrailBackLink>
  );
  // A 403 is the no-access page; other errors keep the error line.
  if (count.error)
    return <RecordLoadError load={count} backTo="/inventory" trail={back}
      title={<T id="stock-counts.count-mode.no-access">You can't open this stock count</T>} />;
  const current = count.data;
  if (!current) return <LoadingSkeleton />;
  const counted = current.lines.filter((line) => line.counted).length;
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
  const needle = search.trim().toLowerCase();
  const shown = current.lines.filter(
    (line) => (show === "all" || !line.counted) && (!needle || line.name.toLowerCase().includes(needle)),
  );
  const locations = sections.data ?? [];
  return (
    <>
      {back}
      <PageHeader pageKey="inventory.count"
        title={<T id="stock-counts.count-mode.count" values={{ sectionName: current.sectionName }}>{"Count: {sectionName}"}</T>}
        subtitle={
          current.status === "open"
            ? <T id="stock-counts.count-mode.count-what-you-see">Choose where you are, count what you see, done. Each item saves on its own.</T>
            : <T id="stock-counts.count-mode.completed" values={{ dateTimeLabel: dateTimeLabel(current.completedAt ?? current.startedAt) }}>{"Completed {dateTimeLabel}."}</T>
        }
        eyebrow={<T id="stock-counts.count-mode.count-mode">COUNT MODE</T>}
      >
        {current.status === "open" && (
          <Button onClick={() => setCompleting(true)}>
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
          <Button type="button" variant={show === "not_counted" ? "default" : "outline"} aria-pressed={show === "not_counted"} onClick={() => setShow("not_counted")}>
            <T id="stock-counts.count-mode.not-counted">Not Counted</T>
          </Button>
          <Button type="button" variant={show === "all" ? "default" : "outline"} aria-pressed={show === "all"} onClick={() => setShow("all")}>
            <T id="stock-counts.count-mode.all">All</T>
          </Button>
        </div>
        <SearchInput value={search} onChange={setSearch} placeholder={searchPlaceholder} copyId="stock-counts.count-mode.search.placeholder" />
      </div>
      <ErrorText message={error} />
      <p className="count-progress" role="status">
        <T id="stock-counts.count-mode.of-counted" values={{ counted, count: current.lines.length }}>{"{counted} of {count} counted"}</T>
      </p>
      </Block>
      <Block id="lines" name="Count Lines" h={20}>
      {current.lines.length ? (
        shown.length ? (
          <ol className="count-lines">
            {shown.map((line) => (
              <CountLineRow
                key={line.itemId}
                count={current}
                line={line}
                onSaved={count.replace}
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
          setCompleting(false);
          navigate("/inventory");
        }}
      >
        <CountSummary lines={current.lines} />
        {current.lines.length - counted > 0
          ? <p><Plural id="stock-counts.count-mode.items-weren-t-counted-their" count={current.lines.length - counted} values={{ value: current.lines.length - counted }} one="{value} item wasn't counted; its stock stays as it is." other="{value} items weren't counted; their stock stays as it is." /></p>
          : <p><T id="stock-counts.count-mode.every-item-has-been-counted">Every item has been counted.</T></p>}
      </ConfirmationDialog>
    </>
  );
}
