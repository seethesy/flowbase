import { availableFoodPackages } from "../../../shared/food-packages";
import { planningApi } from "../../services/planning";
import { TimeInput } from "../../components/shared/time-input";
import { Dropdown } from "../../components/ui/Dropdown";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Check, Ellipsis, Package, Plus, Printer, RefreshCw, Trash2, TriangleAlert, Undo2, X } from "lucide-react";
import type { FlowEvent } from "../../../shared/core-records";
import type { RegeneratePreview } from "../../../shared/planning";
import {
  isPullLineChecked,
  mapPullLine,
  pullItemSuggestions,
  pullListCards,
  pullListKeys,
  pullListLabels,
  pullStatuses,
  pullStatusLabels,
  pullSuggestionLabels,
  searchPullLines,
  toggledPullStatus,
  withPullLine,
  type PullLine,
  type PullListKey,
  type PullLineInput,
  type PullLineUpdate,
  type PullList,
  type PullStatus,
} from "../../../shared/pull-list";
import { kitchenDisplayLabels, kitchenDisplays, type KitchenDisplay, type KitchenLine, type KitchenMenu } from "../../../shared/kitchen-menu";
import { useResource } from "../../app/useResource";
import { usePermissions } from "../../app/permissions";
import { Button, EmptyState, FormField, LoadingSkeleton, Section, ErrorText, RecordBubble } from "../../components/shared";
import { preparationApi } from "../../services/preparation";
import { allPages, eventsApi, inventoryApi, recipesApi, sectionsApi } from "../../services/core";
import { queryClient } from "../../app/queryClient";
import { mapRecords, optimistic } from "../../app/optimistic";
import { staffApi } from "../../services/staff";
import { tasksApi } from "../../services/tasks";
import { formatBusinessDateTime, utcToBusinessTime } from "../../../shared/time";
import { date, time } from "./event-format";
import "./event-preparation.css";
import { RoundCheck } from "../../components/ui/round-check";
import { usePrintDocument } from "../../components/print/print-document";
import { Plural, T, useCopy, LabelT, joined } from "../../app/copy";
import { recipePickOption } from "../kitchen/recipe-kind";

// The pull list and the menu.

const useAction = () => {
  const [error, setError] = useState("");
  const run = async (action: () => Promise<unknown>) => {
    setError("");
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return { error, run };
};

// The regenerate flow: preview what would change, optionally discard
// manual edits, then confirm.
function RegenerateButton({
  label,
  preview,
  apply,
}: {
  label: ReactNode;
  preview: (discardEdits: boolean) => Promise<RegeneratePreview>;
  apply: (discardEdits: boolean) => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [result, setResult] = useState<RegeneratePreview | null>(null);
  const [error, setError] = useState("");
  const load = async (discardEdits: boolean) => {
    setError("");
    try {
      setResult(await preview(discardEdits));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const kinds = { added: "Add", changed: "Change", removed: "Remove", kept: "Keep" } as const;
  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setDiscard(false);
          setResult(null);
          setOpen(true);
          void load(false);
        }}
      >
        <RefreshCw size={14} />
        {label}
      </Button>
      {open && (
        <div className="regen-preview" role="region" aria-label="Regeneration preview">
          <strong>{label}</strong>
          <ErrorText message={error} />
          <label>
            <RoundCheck
              checked={discard}
              onChange={(e) => {
                setDiscard(e.target.checked);
                void load(e.target.checked);
              }}
            /><T id="event-preparation.regenerate-button.discard-manual-edits-and-removals">{" Discard manual edits and removals"}</T>
          </label>
          {!result ? (
            <p className="muted"><T id="event-preparation.regenerate-button.checking">Checking…</T></p>
          ) : result.upToDate ? (
            <p><T id="event-preparation.regenerate-button.already-up-to-date-nothing">Already up to date. Nothing would change.</T></p>
          ) : (
            <ul>
              {result.changes.map((change, index) => (
                <li key={index} data-kind={change.kind}>
                  <strong>{kinds[change.kind]}</strong> {change.label}
                  <small>
                    {change.current && <T id="event-preparation.regenerate-button.now" values={{ current: change.current }}>{" now {current}"}</T>}
                    {change.generated && ` → ${change.generated}`}
                    {change.kind === "kept" &&
                      (change.reason === "removed"
                        ? <T id="event-preparation.regenerate-button.removed-by-hand-kept">{" (removed by hand, kept)"}</T>
                        : <T id="event-preparation.regenerate-button.edited-by-hand-kept">{" (edited by hand, kept)"}</T>)}
                  </small>
                </li>
              ))}
            </ul>
          )}
          {result && result.skipped.length > 0 && (
            <p className="muted" data-kind="skipped">
              <T id="event-preparation.regenerate-button.skipped" values={{ items: result.skipped.join(", ") }}>{"Skipped (archived): {items}"}</T>
            </p>
          )}
          <span className="page-actions">
            <Button
              disabled={!result || result.upToDate}
              onClick={async () => {
                try {
                  await apply(discard);
                  setOpen(false);
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              <T id="event-preparation.regenerate-button.regenerate">Regenerate</T>
            </Button>
            <Button variant="outline" onClick={() => setOpen(false)}>
              <T id="event-preparation.regenerate-button.cancel">Cancel</T>
            </Button>
          </span>
        </div>
      )}
    </>
  );
}

// --- Pull list ------------------------------------------------------------------

// A line or dish added by hand (Regenerate keeps it); who added it
// shows on hover.
export function AddedTag({ by }: { by: string | null }) {
  const title = useCopy("event-preparation.added-tag.title", "Added by {name}", { name: by ?? "" });
  return (
    <span className="prep-added" title={by ? title : undefined}>
      <T id="event-preparation.added-tag.added">Added</T>
    </span>
  );
}

// Quiet (grey, no red) where the removal can be undone.
function RemoveButton({ name, onRemove, quiet = false }: { name: string; onRemove: () => void; quiet?: boolean }) {
  return (
    <Button variant={quiet ? "ghost" : "destructive-ghost"} className={quiet ? "prep-remove prep-remove--quiet" : "prep-remove"} aria-label={`Remove ${name}`} onClick={onRemove}>
      <X size={14} aria-hidden />
    </Button>
  );
}

// Every line or card warning is a yellow icon. Its reason shows on
// hover or keyboard focus and names the icon for screen readers.
export function PullWarning({ kind, children }: { kind?: "tbd" | "unlinked" | "short" | "subitem"; children: ReactNode }) {
  const id = useId();
  return (
    <span className="pull-warn" data-warning={kind}>
      <span className="pull-warn-icon" tabIndex={0} role="img" aria-labelledby={id}>
        <TriangleAlert size={14} aria-hidden />
      </span>
      <span id={id} role="tooltip" className="pull-warn-tip">{children}</span>
    </span>
  );
}

function PullCardWarning({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="warning-message pull-card-warning">
      <TriangleAlert size={14} aria-hidden className="pull-warn-glyph" />
      <span>{children}</span>
    </p>
  );
}

type PullItemOption = { id: string; name: string; kind: string; subtype: string | null; totalQuantity: number };

// The add row: quantity | item | notes | Add. The line goes
// on the card's own list, so there is no Category. Typing an item lists matching
// Inventory items; arrow keys move the highlight and Enter or a click picks it.
// Enter with nothing highlighted adds the line and focus goes back to the
// quantity for the next one.
export function PullAddRow({
  list,
  inventory,
  onAdd,
}: {
  list: PullListKey;
  inventory: PullItemOption[];
  onAdd: (input: PullLineInput) => Promise<boolean>;
}) {
  const qtyPlaceholder = useCopy("event-preparation.event-pull-list-section.qty.placeholder", "Qty");
  const itemPlaceholder = useCopy("event-preparation.pull-add-row.item.placeholder", "Item name");
  const notesPlaceholder = useCopy("event-preparation.pull-add-row.notes.placeholder", "Notes");
  const [quantity, setQuantity] = useState("");
  const [name, setName] = useState("");
  const [item, setItem] = useState<PullItemOption | null>(null);
  const [notes, setNotes] = useState("");
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const [busy, setBusy] = useState(false);
  const quantityRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const suggestions = open ? pullItemSuggestions(inventory, name) : [];
  const active = highlight >= 0 && highlight < suggestions.length ? highlight : -1;
  const pick = (option: PullItemOption) => {
    setItem(option);
    setName(option.name);
    setOpen(false);
    setHighlight(-1);
  };
  const submit = async () => {
    if (busy || (!item && !name.trim())) return;
    const parsed = quantity.trim() === "" ? null : Number(quantity);
    setBusy(true);
    const added = await onAdd({
      list,
      itemId: item?.id ?? null,
      name: item ? "" : name.trim(),
      quantity: parsed !== null && Number.isFinite(parsed) ? parsed : null,
      notes: notes.trim(),
    });
    setBusy(false);
    if (!added) return;
    setQuantity("");
    setName("");
    setItem(null);
    setNotes("");
    setOpen(false);
    setHighlight(-1);
    quantityRef.current?.focus();
  };
  return (
    <form
      className="pull-add pull-add-line"
      aria-label={`Add a line to the ${pullListLabels[list]}`}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <span className="pull-add-row">
        <input
          ref={quantityRef}
          className="pull-quantity"
          aria-label="New line quantity"
          placeholder={qtyPlaceholder} data-copy-id="event-preparation.event-pull-list-section.qty.placeholder"
          inputMode="decimal"
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
        />
        <span className="pull-add-item">
          <input
            role="combobox"
            aria-label="New line item"
            aria-autocomplete="list"
            aria-expanded={suggestions.length > 0}
            aria-controls={listId}
            aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
            autoComplete="off"
            maxLength={200}
            placeholder={itemPlaceholder} data-copy-id="event-preparation.pull-add-row.item.placeholder"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setItem(null);
              setOpen(true);
              setHighlight(pullItemSuggestions(inventory, e.target.value).length ? 0 : -1);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" && suggestions.length) {
                e.preventDefault();
                setHighlight((active + 1) % suggestions.length);
              } else if (e.key === "ArrowUp" && suggestions.length) {
                e.preventDefault();
                setHighlight(active <= 0 ? suggestions.length - 1 : active - 1);
              } else if (e.key === "Enter" && active >= 0) {
                e.preventDefault();
                pick(suggestions[active]);
              } else if (e.key === "Escape" && suggestions.length) {
                e.preventDefault();
                setOpen(false);
                setHighlight(-1);
              }
            }}
            onBlur={() => setOpen(false)}
          />
          {suggestions.length > 0 && (
            <ul id={listId} role="listbox" aria-label="Inventory items" className="pull-suggestions">
              {suggestions.map((option, index) => (
                <li
                  key={option.id}
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={index === active}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setHighlight(index)}
                  onClick={() => pick(option)}
                >
                  <span>{option.name}</span>
                  <small><T id="event-preparation.pull-add-row.on-hand" values={{ count: option.totalQuantity }}>{"{count} on hand"}</T></small>
                </li>
              ))}
            </ul>
          )}
        </span>
        <input
          className="pull-notes"
          aria-label="New line notes"
          maxLength={1000}
          placeholder={notesPlaceholder} data-copy-id="event-preparation.pull-add-row.notes.placeholder"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
        <Button type="submit" variant="outline" disabled={busy}>
          <Plus size={14} />
          <T id="event-preparation.pull-add-row.add">Add</T>
        </Button>
      </span>
    </form>
  );
}

// A removed menu line leaves at once and comes back if the save fails.
const removeKitchenLine = (eventId: string, lineId: string) => optimistic({
  queries: { queryKey: ["event-kitchen-menu", eventId], exact: true },
  apply: (cached) => mapRecords(cached, new Set([lineId]), () => null),
  save: () => preparationApi.removeKitchenLine(eventId, lineId),
  commit: (_cached, answer) => answer,
  queue: `kitchen-line:${lineId}`,
});

// A line's check, status and details show at once (lineChange); the
// server's answer is that line, and a failed save puts it back.
type LineChange = (line: PullLine, expect: (line: PullLine) => PullLine, save: () => Promise<PullLine>) => Promise<void>;

function PullLineRow({
  eventId,
  line,
  list,
  sections,
  change,
  lineChange,
  remove,
}: {
  eventId: string;
  line: PullLine;
  list: PullList;
  sections: { id: string; name: string; archivedAt: string | null }[];
  change: (action: () => Promise<PullList>) => Promise<void>;
  lineChange: LineChange;
  remove: (line: PullLine) => Promise<void>;
}) {
  const tbdPlaceholder = useCopy("event-preparation.event-pull-list-section.tbd.placeholder", "TBD");
  const unloadPlaceholder = useCopy("event-preparation.event-pull-list-section.unload.placeholder", "Unload at (buffet, bar…)");
  const notesPlaceholder = useCopy("event-preparation.pull-line-row.notes.placeholder", "Notes");
  const [details, setDetails] = useState(false);
  const manage = list.can.manage;
  const checked = isPullLineChecked(line.status);
  const stamped = line.statusAt ? utcToBusinessTime(new Date(line.statusAt)) : null;
  const checkedBy = checked && line.statusBy && stamped
    ? `${pullStatusLabels[line.status]} by ${line.statusBy}, ${date(stamped.date)} ${time(stamped.time)}`
    : undefined;
  const update = (input: PullLineUpdate) => void lineChange(line, (current) => ({
    ...current,
    ...input,
    ...(input.quantity !== undefined && { tbd: input.quantity === null }),
    ...(input.sectionId !== undefined && { sectionName: sections.find((section) => section.id === input.sectionId)?.name ?? null }),
  }), () => preparationApi.updatePullLine(eventId, line.id, input));
  const setStatus = (status: PullStatus) => void lineChange(line,
    (current) => ({ ...current, status, statusBy: null, statusAt: new Date().toISOString() }),
    () => preparationApi.setPullStatus(eventId, line.id, status));
  return (
    <li data-status={line.status} data-checked={checked || undefined} data-tbd={line.tbd || undefined}>
      <button
        type="button"
        className="pull-check"
        aria-pressed={checked}
        aria-label={`Cross off ${line.name}`}
        title={checkedBy}
        disabled={!list.can.check}
        onClick={() => setStatus(toggledPullStatus(line.status))}
      >
        {checked && <Check size={14} aria-hidden />}
      </button>
      {manage ? (
        <input
          className="pull-quantity"
          aria-label={`Quantity of ${line.name}`}
          inputMode="decimal"
          placeholder={tbdPlaceholder} data-copy-id="event-preparation.event-pull-list-section.tbd.placeholder"
          defaultValue={line.quantity ?? ""}
          onBlur={(e) => {
            const text = e.target.value.trim();
            const next = text === "" ? null : Number(text);
            if (next !== null && !Number.isFinite(next)) return;
            if (next !== line.quantity) update({ quantity: next });
          }}
        />
      ) : (
        <span className="pull-quantity">{line.quantity ?? <T id="event-preparation.event-pull-list-section.tbd">TBD</T>}</span>
      )}
      <span className="pull-name">
        <span className="pull-item">{line.name}</span>
        {!line.generated && <AddedTag by={line.addedBy} />}
        {line.tbd && (
          <PullWarning kind="tbd"><T id="event-preparation.pull-line-row.no-quantity-yet-tbd">No quantity yet (TBD).</T></PullWarning>
        )}
        {/* an associated Item set to "Each event picks". */}
        {line.itemId === null && line.subitemChoices && (
          <PullWarning kind="subitem"><T id="event-preparation.pull-line-row.pick-a-subitem">Pick a subitem</T></PullWarning>
        )}
        {line.itemId === null && !line.subitemChoices && (
          <PullWarning kind="unlinked"><T id="event-preparation.pull-line-row.not-linked-to-an-inventory">{"Not linked to an Inventory item, so its stock isn't checked or held."}</T></PullWarning>
        )}
        {line.shortfall !== null && (
          <PullWarning kind="short">
            <T id="event-preparation.event-pull-list-section.short" values={{ shortfall: line.shortfall }}>{"{shortfall} short. "}</T>
            {joined(line.suggestions.map((s) => <LabelT id="labels.pull-suggestion" value={s}>{pullSuggestionLabels[s]}</LabelT>))}
          </PullWarning>
        )}
      </span>
      {manage ? (
        <input
          className="pull-notes"
          aria-label={`Notes for ${line.name}`}
          maxLength={1000}
          placeholder={notesPlaceholder} data-copy-id="event-preparation.pull-line-row.notes.placeholder"
          defaultValue={line.notes}
          onBlur={(e) => {
            const next = e.target.value.trim();
            if (next !== line.notes) update({ notes: next });
          }}
        />
      ) : (
        <span className="pull-notes">{line.notes}</span>
      )}
      {manage && (
        <Button
          variant="ghost"
          aria-label={`More for ${line.name}`}
          aria-expanded={details}
          onClick={() => setDetails(!details)}
        >
          <Ellipsis size={14} />
        </Button>
      )}
      {/* a remove × on each line; Regenerate brings a generated one back. */}
      {line.canRemove && <RemoveButton name={line.name} onRemove={() => void remove(line)} />}
      {manage && details && (
        <div className="pull-line-details" role="group" aria-label={`Details of ${line.name}`}>
          <Dropdown
            aria-label={`Section of ${line.name}`}
            value={line.sectionId ?? ""}
            onChange={(e) => update({ sectionId: e.target.value || null })}
          >
            <option value="">No section</option>
            {sections.filter((section) => !section.archivedAt || section.id === line.sectionId)
              .map((section) => <option key={section.id} value={section.id}>{section.name}</option>)}
          </Dropdown>
          {/* where it is unloaded on site, the BEO pull list's Unload. */}
          <input
            className="pull-unload"
            aria-label={`Unload ${line.name} at`}
            maxLength={100}
            placeholder={unloadPlaceholder} data-copy-id="event-preparation.event-pull-list-section.unload.placeholder"
            defaultValue={line.unload}
            onBlur={(e) => {
              const next = e.target.value.trim();
              if (next !== line.unload) update({ unload: next });
            }}
          />
          <label className="pull-setup-day">
            <RoundCheck
              aria-label={`Setup day for ${line.name}`}
              defaultChecked={line.setupDay}
              onChange={(e) => update({ setupDay: e.target.checked })}
            />
            <T id="event-preparation.event-pull-list-section.setup-day">Setup day</T>
          </label>
          <Dropdown
            aria-label={`Status of ${line.name}`}
            value={line.status}
            onChange={(e) => setStatus(e.target.value as PullStatus)}
          >
            {pullStatuses.map((status) => (
              <option key={status} value={status}>
                {pullStatusLabels[status]}
              </option>
            ))}
          </Dropdown>
          {/* the Subitem of an "Each event picks" line; kept on Regenerate. */}
          {line.subitemChoices && (
            <Dropdown
              aria-label={`Subitem of ${line.name}`}
              value={line.itemId ?? ""}
              onChange={(e) => e.target.value && void change(() => preparationApi.setPullSubitem(eventId, line.id, e.target.value))}
            >
              <option value="">Pick a subitem</option>
              {line.subitemChoices.map((choice) => <option key={choice.id} value={choice.id}>{choice.name}</option>)}
            </Dropdown>
          )}
          {/* move the line to another list. */}
          <Dropdown
            aria-label={`Move ${line.name} to list`}
            value={line.list}
            onChange={(e) => update({ list: e.target.value as PullListKey })}
          >
            {pullListKeys.map((key) => <option key={key} value={key}>{pullListLabels[key]}</option>)}
          </Dropdown>
          {line.statusBy && line.statusAt && (
            <small className="muted">
              <T id="event-preparation.event-pull-list-section.status-by" values={{ status: <LabelT id="labels.pull-status" value={line.status}>{pullStatusLabels[line.status]}</LabelT>, statusBy: line.statusBy }}>{"{status} by {statusBy}"}</T>
              {stamped && ` · ${date(stamped.date)} ${time(stamped.time)}`}
            </small>
          )}
        </div>
      )}
    </li>
  );
}

// Each card is a checklist (search, one row per line, the check
// crosses a line off, the add row at the bottom). Only the Admin gets
// the schedule, the pullers and the ⋯ details. The Admin, Sales Manager
// and Salesperson add and remove lines and Regenerate; pullers check lines off.
//
// The Rental, Bar and Misc Pull Lists are three cards over one pull list, with
// one schedule for the event and pullers per list.
export function EventPullListSection({ event, list: key }: { event: FlowEvent; list: PullListKey }) {
  const searchPlaceholder = useCopy("event-preparation.event-pull-list-section.search.placeholder", "Search items or notes");
  const list = useResource(["event-pull-list", event.id], () => preparationApi.pullList(event.id));
  const sections = useResource(["inventory-sections"], () => sectionsApi.list());
  const staff = useResource(["staff"], () => staffApi.list());
  // Suggestions come from the current Inventory List (the master
  // list; the API leaves archived items out). Services aren't pulled.
  // The Bar Pull List also offers Bar Inventory.
  const items = useResource(
    ["inventory-items", "master"],
    () => allPages((cursor) => inventoryApi.list({ list: "master" }, cursor)),
    { reference: true },
  );
  const barItems = useResource(
    ["inventory-items", "bar"],
    () => allPages((cursor) => inventoryApi.list({ list: "bar" }, cursor)),
    { reference: true, enabled: key === "bar" },
  );
  const inventory = [...(key === "bar" ? (barItems.data ?? []) : []), ...(items.data ?? [])]
    .filter((item) => item.kind !== "service");
  const { error, run } = useAction();
  const [search, setSearch] = useState("");
  // Lines Regenerate added to lists hidden on this event.
  const [hiddenAdded, setHiddenAdded] = useState<{ list: PullListKey; count: number }[]>([]);
  // The printout is drawn beside the app, so it starts at the top
  // of page 1 and the hidden page takes no room.
  const printer = usePrintDocument();
  const title = <LabelT id="labels.pull-list" value={key}>{pullListLabels[key]}</LabelT>;
  if (list.error)
    return (
      <Section title={title}>
        <ErrorText message={list.error} />
      </Section>
    );
  if (!list.data) return <LoadingSkeleton />;
  const data: PullList = list.data;
  const manage = data.can.manage;
  const edit = data.can.edit;
  const change = (action: () => Promise<PullList>) => run(async () => list.replace(await action()));
  // One line's change, shown at once; saves for the same line wait
  // for each other.
  const queryKey = ["event-pull-list", event.id];
  const lineChange: LineChange = (line, expect, save) => run(() => optimistic({
    queries: { queryKey, exact: true },
    apply: (cached) => mapPullLine(cached as PullList, line.id, expect),
    save,
    commit: (cached, answer) => withPullLine(cached as PullList, answer),
    queue: `pull-line:${line.id}`,
  }));
  const removeLine = (line: PullLine) => run(() => optimistic({
    queries: { queryKey, exact: true },
    apply: (cached) => {
      const current = cached as PullList;
      return { ...current, lists: current.lists.map((each) => ({ ...each, lines: each.lines.filter((entry) => entry.id !== line.id) })) };
    },
    save: () => preparationApi.removePullLine(event.id, line.id),
    commit: (_cached, answer) => answer,
    queue: `pull-line:${line.id}`,
  }));
  const found = data.lists.find((each) => each.list === key);
  // A list the viewer doesn't pull isn't sent; its card isn't shown.
  if (!found) return null;
  const own = found;
  const lines = own.lines;
  const shownLines = searchPullLines(lines, search);
  const searching = search.trim() !== "";
  const addLine = async (input: PullLineInput) => {
    let added = false;
    await run(async () => {
      list.replace(await preparationApi.addPullLine(event.id, input));
      added = true;
    });
    return added;
  };
  const pullerIds = own.pullers.map((puller) => puller.id);
  const staffOptions = (staff.data ?? [])
    .filter((member) => member.active || pullerIds.includes(member.id))
    .map((member) => ({ value: member.id, label: member.name }));
  const tbdCount = lines.filter((line) => line.tbd).length;
  // A list with nothing on it yet (an inquiry with no menu) has
  // nothing to check or print.
  const hasLines = lines.length > 0;
  const needsCheck = hasLines && (data.missingSchedule || tbdCount > 0);
  return (
    <Section
      title={title}
      action={
        <span className="page-actions">
          {/* a card with a warning says so in its header. */}
          {needsCheck && (
            <span className="card-chip card-chip--warn"><T id="event-preparation.event-pull-list-section.needs-a-check">Needs a check</T></span>
          )}
          {hasLines && (
            <Button variant="outline" onClick={printer.print}>
              <Printer size={14} />
              <T id="event-preparation.event-pull-list-section.print">Print</T>
            </Button>
          )}
        </span>
      }
    >
      <ErrorText message={error} />
      {hiddenAdded.map((added) => (
        <p role="status" className="pull-hidden-added" key={added.list}>
          <Plural id="event-preparation.event-pull-list-section.lines-added-hidden" count={added.count}
            values={{ list: pullListLabels[added.list] }}
            one="{count} line added to {list} (hidden on this event)"
            other="{count} lines added to {list} (hidden on this event)" />{" "}
          <Button variant="outline" onClick={() => void run(async () => {
            const state = await eventsApi.setCards(event.id, { [pullListCards[added.list]]: true });
            queryClient.setQueryData(["event-cards", event.id], state);
            await list.refresh();
            setHiddenAdded((current) => current.filter((each) => each.list !== added.list));
          })}><T id="event-preparation.event-pull-list-section.show-hidden-list">Show</T></Button>
        </p>
      ))}
      {hasLines && data.missingSchedule && (
        <PullCardWarning>
          <T id="event-preparation.event-pull-list-section.readiness-check-missing-schedule-pullers">Readiness check: Missing schedule — set the pull date, time and pullers.</T>
        </PullCardWarning>
      )}
      {tbdCount > 0 && (
        <PullCardWarning>
          <Plural id="event-preparation.event-pull-list-section.lines-need-a-quantity" count={tbdCount} one="{count} line needs a quantity." other="{count} lines need a quantity." />
        </PullCardWarning>
      )}
      {manage && (
        <div className="form-grid pull-schedule">
          <FormField label={<T id="event-preparation.event-pull-list-section.start-pulling-date">Start pulling (date)</T>}>
            <input
              type="date"
              value={data.scheduledDate ?? ""}
              onChange={(e) =>
                void change(() =>
                  preparationApi.schedulePull(event.id, {
                    date: e.target.value || null,
                    time: e.target.value ? (data.scheduledTime ?? "09:00") : null,
                  }),
                )
              }
            />
          </FormField>
          <FormField label={<T id="event-preparation.event-pull-list-section.start-pulling-time">Start pulling (time)</T>}>
            <TimeInput aria-label="Start pulling time"
              value={data.scheduledTime ?? ""}
              onChange={(e) =>
                void change(() =>
                  preparationApi.schedulePull(event.id, {
                    date: e.target.value ? (data.scheduledDate ?? event.date) : null,
                    time: e.target.value || null,
                  }),
                )
              }
            />
          </FormField>
          <FormField label={<T id="event-preparation.event-pull-list-section.pullers">Pullers</T>}>
            <Dropdown
              multiple
              checkboxes
              searchable
              aria-label={`Pullers for the ${pullListLabels[key]}`}
              value={pullerIds}
              summary={own.pullers.length ? own.pullers.map((puller) => puller.name).join(", ") : <T id="event-preparation.event-pull-list-section.nobody">Nobody</T>}
              options={staffOptions}
              onValueChange={(userIds) => void change(() => preparationApi.setPullers(event.id, { list: key, userIds }))}
            />
          </FormField>
        </div>
      )}
      {!manage && data.scheduledAt && (
        <p>
          <T id="event-preparation.event-pull-list-section.pulling-starts-at" values={{ date: date(data.scheduledDate!), scheduledTime: time(data.scheduledTime), value: own.pullers.length ? ` · ${own.pullers.map((puller) => puller.name).join(", ")}` : "" }}>{"Pulling starts {date} at {scheduledTime}{value}"}</T>
        </p>
      )}
      <input
        type="search"
        className="pull-search"
        aria-label={`Search the ${pullListLabels[key]}`}
        placeholder={searchPlaceholder} data-copy-id="event-preparation.event-pull-list-section.search.placeholder"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {searching && shownLines.length === 0 && (
        <p className="muted"><T id="event-preparation.event-pull-list-section.no-lines-match">No lines match.</T></p>
      )}
      {!searching && !hasLines ? (
        // The same empty look whether or not the pull list was built yet.
        <EmptyState icon={Package} title={<T id="event-preparation.event-pull-list-section.nothing-to-pull-yet">Nothing to pull yet. Lines appear when the event has a menu, drinks or rentals.</T>} />
      ) : (
        <ul className="pull-lines" data-list={key}>
          {shownLines.map((line) => (
            <PullLineRow
              key={line.id}
              eventId={event.id}
              line={line}
              list={data}
              sections={sections.data ?? []}
              change={change}
              lineChange={lineChange}
              remove={removeLine}
            />
          ))}
        </ul>
      )}
      {data.can.add && <PullAddRow list={key} inventory={inventory} onAdd={addLine} />}
      {/* Regenerate sits under the list, so the header fits the 320 px rail.
          The foot says when the pull is and how many lines there are. */}
      {(lines.length > 0 || edit) && (
        <div className="pull-list-footer">
          <small className="muted pull-list-count">
            {data.scheduledDate && <T id="event-preparation.event-pull-list-section.pull-date" values={{ date: date(data.scheduledDate) }}>{"Pull {date} · "}</T>}
            <T id="event-preparation.event-pull-list-section.all-count" values={{ count: lines.length }}>{"All {count}"}</T>
          </small>
          {edit && (
            <RegenerateButton
              label={<T id="event-preparation.event-pull-list-section.regenerate">Regenerate</T>}
              preview={(discard) => preparationApi.previewPull(event.id, discard)}
              apply={(discard) => change(async () => {
                const before = new Set(data.lists.flatMap((each) => each.lines.map((line) => line.id)));
                const after = await preparationApi.regeneratePull(event.id, discard);
                setHiddenAdded(after.lists.filter((each) => each.hidden)
                  .map((each) => ({ list: each.list, count: each.lines.filter((line) => !before.has(line.id)).length }))
                  .filter((each) => each.count > 0));
                return after;
              })}
            />
          )}
        </div>
      )}
      {printer.portal(() => <PullPrintSheet event={event} data={data} />, "pull-list-print")}
    </Section>
  );
}

// One printout with a section per list; a list hidden on the event
// is left off. Big type on Letter (14pt, title 20pt, list headings
// 16pt), the event's facts at the top, each list a table (box, Qty, Item,
// Notes) whose heading and column heads repeat when it runs onto the next
// page; a row never splits; "Page n of m" at the bottom (globals.css @page).
function PullPrintSheet({ event, data }: { event: FlowEvent; data: PullList }) {
  // Drawn when Print is pressed, which is when it is printed.
  const [printedAt] = useState(() => formatBusinessDateTime(new Date()));
  const pullers = (names: { name: string }[]) => names.map((puller) => puller.name).join(", ");
  const facts: ReactNode[] = [
    date(event.date),
    event.startTime ? time(event.startTime) : null,
    event.venue?.name ?? null,
    event.guestCount === null ? null : <T id="event-preparation.pull-print-sheet.guests" values={{ count: event.guestCount }}>{"{count} guests"}</T>,
    <T id="event-preparation.pull-print-sheet.printed" values={{ at: printedAt }}>{"Printed {at}"}</T>,
  ].filter((fact) => fact !== null && fact !== "");
  return (
    <article className="pull-print-sheet theme-light" aria-label="Pull list printout">
      <header className="pull-print-head">
        <h1><T id="event-preparation.pull-print-sheet.title" values={{ title: event.title }}>{"{title} — pull list"}</T></h1>
        <p className="pull-print-facts">{facts.map((fact, index) => <span key={index}>{index > 0 && " · "}{fact}</span>)}</p>
        {data.scheduledAt && <p className="pull-print-facts"><T id="event-preparation.pull-print-sheet.pulling-starts" values={{ date: date(data.scheduledDate!), scheduledTime: time(data.scheduledTime) }}>{"Pulling starts {date} at {scheduledTime}"}</T></p>}
      </header>
      {data.lists.filter((each) => !each.hidden).map((each) => {
        const heading = (
          <h2>
            <LabelT id="labels.pull-list" value={each.list}>{each.label}</LabelT>
            {each.pullers.length > 0 && <small> · {pullers(each.pullers)}</small>}
          </h2>
        );
        return (
          <section key={each.list} className="pull-print-list" data-list={each.list}>
            {each.lines.length === 0 ? (
              <>
                {heading}
                <p className="pull-print-empty"><T id="event-preparation.event-pull-list-section.nothing-to-pull">Nothing to pull.</T></p>
              </>
            ) : (
              <table>
                <thead>
                  <tr><th colSpan={4} className="pull-print-list-title">{heading}</th></tr>
                  <tr className="pull-print-columns">
                    <th className="pull-print-box" aria-label="Done">{"\u2610"}</th>
                    <th className="pull-print-qty"><T id="event-preparation.pull-print-sheet.qty">Qty</T></th>
                    <th><T id="event-preparation.pull-print-sheet.item">Item</T></th>
                    <th><T id="event-preparation.pull-print-sheet.notes">Notes</T></th>
                  </tr>
                </thead>
                <tbody>
                  {each.lines.map((line) => {
                    const checked = isPullLineChecked(line.status);
                    return (
                      <tr key={line.id} data-checked={checked || undefined}>
                        <td className="pull-print-box">
                          <span className="pull-print-check" role="img" aria-label={checked ? "Checked" : "Not checked"}>{checked ? "\u2713" : ""}</span>
                        </td>
                        <td className="pull-print-qty">{line.tbd || line.quantity === null ? <T id="event-preparation.event-pull-list-section.tbd">TBD</T> : line.quantity}</td>
                        <td>{line.name}</td>
                        <td>{line.notes}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </section>
        );
      })}
    </article>
  );
}

// --- Kitchen menu ---------------------------------------------------------------

// The Event page's Menu card for most people; the Kitchen (Kitchen Lead
// and Kitchen Staff) keeps its full view with Service style, Food leaves the
// kitchen, the courses and prep.
export function EventKitchenMenuSection({ event }: { event: FlowEvent }) {
  const { actor } = usePermissions();
  const kitchen = actor?.role === "kitchen_lead" || actor?.role === "kitchen_staff";
  return kitchen ? <KitchenMenuView event={event} /> : <EventMenuCard event={event} />;
}

const usePrinting = (bodyClass: string) => {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    if (!printing) return;
    document.body.classList.add(bodyClass);
    const clear = () => { document.body.classList.remove(bodyClass); setPrinting(false); };
    window.addEventListener("afterprint", clear, { once: true });
    const frame = requestAnimationFrame(() => window.print());
    return () => { cancelAnimationFrame(frame); window.removeEventListener("afterprint", clear); document.body.classList.remove(bodyClass); };
  }, [printing, bodyClass]);
  return () => setPrinting(true);
};

// How a dish is served (Display), shown on the kitchen menu page.
function DisplayPick({ line, onChange }: { line: KitchenLine; onChange: (display: KitchenDisplay) => void }) {
  return (
    <Dropdown aria-label={`Display of ${line.name}`} value={line.display}
      onChange={(event) => event.target.value !== line.display && onChange(event.target.value as KitchenDisplay)}>
      <option value="">—</option>
      {kitchenDisplays.map((display) => <option key={display} value={display}>{kitchenDisplayLabels[display]}</option>)}
    </Dropdown>
  );
}
const displayText = (line: KitchenLine) => (line.display ? kitchenDisplayLabels[line.display] : "—");

// The printed kitchen sheet (both views print it).
function KitchenPrintSheet({ event, data }: { event: FlowEvent; data: KitchenMenu }) {
  return (
    <article className="kitchen-print-sheet" aria-label="Kitchen sheet">
      <h2><T id="event-preparation.event-kitchen-menu-section.kitchen-sheet" values={{ title: event.title }}>{"{title} — kitchen sheet"}</T></h2>
      <p>{date(event.date)}{data.serviceStyle && <T id="event-preparation.kitchen-print-sheet.service-style" values={{ style: data.serviceStyle }}>{" · Service style: {style}"}</T>} · {data.servings === null ? <T id="event-preparation.event-kitchen-menu-section.servings-tbd">Servings TBD</T> : <T id="event-preparation.event-kitchen-menu-section.servings" values={{ servings: data.servings }}>{"{servings} servings"}</T>}</p>
      <p><T id="event-preparation.event-kitchen-menu-section.food-leaves-kitchen">{"Food leaves kitchen: "}</T>{data.leavesKitchenTime ? time(data.leavesKitchenTime) : <T id="event-preparation.event-kitchen-menu-section.tbd">TBD</T>}</p>
      <p><T id="event-preparation.event-kitchen-menu-section.venue-arrival">{"Venue arrival: "}</T>{data.venueArrivalAt ? time(utcToBusinessTime(new Date(data.venueArrivalAt)).time) : <T id="event-preparation.event-kitchen-menu-section.tbd">TBD</T>}</p>
      {data.courses.map((course) => <section key={course.course}>
        <h3>{course.course}</h3>
        <ul>{course.lines.map((line) => <li key={line.id}>
          <strong>{line.name}</strong> — {line.plannedQuantity ?? <T id="event-preparation.event-kitchen-menu-section.tbd">TBD</T>}
          {line.notes && ` · ${line.notes}`}
          {line.allergens.length > 0 && <T id="event-preparation.event-kitchen-menu-section.allergens" values={{ join: line.allergens.join(", ") }}>{" · Allergens: {join}"}</T>}
        </li>)}</ul>
      </section>)}
      <h3><T id="event-preparation.event-kitchen-menu-section.prep-assignments">Prep assignments</T></h3>
      <ul>{data.tasks.map((task) => <li key={task.id}>{task.title} — {task.assignees.map((person) => person.name).join(", ") || <T id="event-preparation.event-kitchen-menu-section.unassigned">Unassigned</T>}</li>)}</ul>
    </article>
  );
}

// The Menu card. One table (Dish, Dietary, Servings, ×), an add row
// that searches the recipe book, and "From proposal vN", Regenerate and Print in
// the head. Regenerate keeps dishes added by hand. No "Added" pill;
// × is quiet and the removal shows Undo for ten seconds.
function EventMenuCard({ event }: { event: FlowEvent }) {
  const tbdPlaceholder = useCopy("event-preparation.event-kitchen-menu-section.tbd.placeholder", "TBD");
  const menu = useResource(["event-kitchen-menu", event.id], () => preparationApi.kitchenMenu(event.id));
  const canEdit = menu.data?.canEdit ?? false;
  const { can } = usePermissions();
  const pick = canEdit && (can("events.write") || can("settings.manage"));
  const packages = useResource(["food-packages"], planningApi.foodPackages, { enabled: pick });
  const dishes = useResource(["recipes", "active"], () => recipesApi.list(), { enabled: canEdit });
  const { error, run } = useAction();
  const [removed, setRemoved] = useState<{ id: string; name: string } | null>(null);
  useEffect(() => {
    if (!removed) return;
    const timer = setTimeout(() => setRemoved(null), 10_000);
    return () => clearTimeout(timer);
  }, [removed]);
  const print = usePrinting("printing-kitchen-sheet");
  const title = <T id="event-preparation.event-kitchen-menu-section.kitchen-menu">Menu</T>;
  if (menu.error)
    return (
      <Section title={title}>
        <ErrorText message={menu.error} />
      </Section>
    );
  if (!menu.data) return <LoadingSkeleton />;
  const data: KitchenMenu = menu.data;
  const change = (action: () => Promise<KitchenMenu>) => run(async () => menu.replace(await action()));
  const lines = data.courses.flatMap((course) => course.lines).sort((a, b) => (a.menuOrder ?? 0) - (b.menuOrder ?? 0));
  const onMenu = new Set(lines.map((line) => line.recipeId));
  return (
    <Section
      title={title}
      action={
        <span className="page-actions menu-card-head">
          {data.proposalVersion !== null && (
            <small className="muted">
              <T id="event-preparation.event-menu-card.from-proposal" values={{ version: data.proposalVersion }}>{"From proposal v{version}"}</T>
            </small>
          )}
          {data.canEdit && (
            <RegenerateButton
              label={<T id="event-preparation.event-menu-card.regenerate">Regenerate</T>}
              preview={(discard) => preparationApi.previewKitchen(event.id, discard)}
              apply={(discard) => change(() => preparationApi.regenerateKitchen(event.id, discard))}
            />
          )}
          <Button variant="outline" onClick={print}>
            <Printer size={14} />
            <T id="event-preparation.event-kitchen-menu-section.print">Print</T>
          </Button>
        </span>
      }
    >
      <ErrorText message={error || packages.error} />
      <KitchenPrintSheet event={event} data={data} />
      {!data.exists && <p className="muted"><T id="event-preparation.event-kitchen-menu-section.no-kitchen-menu-yet-start">No menu yet. Add a dish.</T></p>}
      {lines.length > 0 && (
        <table className="menu-card-table">
          <thead>
            <tr>
              <th scope="col"><T id="event-preparation.event-menu-card.dish">Dish</T></th>
              <th scope="col"><T id="event-preparation.event-menu-card.dietary">Dietary</T></th>
              <th scope="col"><T id="event-preparation.event-menu-card.servings">Servings</T></th>
              {data.canEdit && <th scope="col"><span className="sr-only"><T id="event-preparation.event-menu-card.remove">Remove</T></span></th>}
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => (
              <tr key={line.id} data-tbd={line.tbd || undefined}>
                <td>
                  <RecordBubble kind="recipe" id={line.recipeId}>{line.name}</RecordBubble>
                </td>
                <td>{line.dietaryTags.join(", ")}</td>
                <td>
                  {data.canEdit ? (
                    <input
                      className="pull-quantity"
                      aria-label={`Servings of ${line.name}`}
                      inputMode="decimal"
                      placeholder={tbdPlaceholder} data-copy-id="event-preparation.event-kitchen-menu-section.tbd.placeholder"
                      defaultValue={line.plannedQuantity ?? ""}
                      onBlur={(e) => {
                        const text = e.target.value.trim();
                        const next = text === "" ? null : Number(text);
                        if (next !== null && !Number.isFinite(next)) return;
                        if (next !== line.plannedQuantity)
                          void change(() => preparationApi.updateKitchenLine(event.id, line.id, { plannedQuantity: next }));
                      }}
                    />
                  ) : (
                    line.plannedQuantity ?? <T id="event-preparation.event-kitchen-menu-section.tbd">TBD</T>
                  )}
                </td>
                {data.canEdit && (
                  <td>
                    <RemoveButton quiet name={line.name} onRemove={() => void run(async () => {
                      setRemoved(null);
                      await removeKitchenLine(event.id, line.id);
                      setRemoved({ id: line.id, name: line.name });
                    })} />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {data.canEdit && (
        <div className="menu-card-add">
          <Plus size={14} aria-hidden />
          <Dropdown
            searchable
            aria-label="Add a dish from the recipe book"
            value=""
            placeholder={<T id="event-preparation.event-menu-card.add-dish">Add a dish from the recipe book</T>}
            options={(dishes.data ?? []).filter((dish) => !onMenu.has(dish.id)).map(recipePickOption)}
            onValueChange={(recipeId) => recipeId && void change(() =>
              preparationApi.addKitchenLine(event.id, { recipeId, plannedQuantity: data.servings }))}
          />
          {pick && <Dropdown searchable aria-label="Add a package" value=""
            placeholder={<T id="event-preparation.menu.add-package">Add a package</T>}
            options={availableFoodPackages(packages.data ?? []).filter((pack) => pack.menuItems.some((item) => !onMenu.has(item.recipeId)))
              .map((pack) => ({ value: pack.id, label: pack.name }))}
            onValueChange={(packageId) => packageId && void change(() => preparationApi.addKitchenLine(event.id, { packageId }))} />}
        </div>
      )}
      {removed && (
        <div role="status" className="toast undo-toast">
          <span><T id="event-preparation.event-menu-card.removed" values={{ name: removed.name }}>{"Removed {name}."}</T></span>
          <button type="button" className="undo-toast__undo" onClick={() => {
            const line = removed;
            setRemoved(null);
            void change(() => preparationApi.restoreKitchenLine(event.id, line.id));
          }}>
            <Undo2 size={14} aria-hidden />
            <T id="event-preparation.event-menu-card.undo">Undo</T>
          </button>
          <button type="button" aria-label="Dismiss" className="undo-toast__close" onClick={() => setRemoved(null)}>
            <X size={14} aria-hidden />
          </button>
        </div>
      )}
    </Section>
  );
}

// The Kitchen's own view of the menu: Service style, Food leaves the
// kitchen, the courses, planned quantities and prep tasks.
function KitchenMenuView({ event }: { event: FlowEvent }) {
  const tbdPlaceholder = useCopy("event-preparation.event-kitchen-menu-section.tbd.placeholder", "TBD");
  const coursePlaceholder = useCopy("event-preparation.event-kitchen-menu-section.course.placeholder", "Course");
  const qtyPlaceholder = useCopy("event-preparation.event-kitchen-menu-section.qty.placeholder", "Qty");
  const prepTaskPlaceholder = useCopy("event-preparation.event-kitchen-menu-section.prep-task.placeholder", "Prep task");
  const menu = useResource(["event-kitchen-menu", event.id], () => preparationApi.kitchenMenu(event.id));
  const dishes = useResource(["recipes", "active"], () => recipesApi.list());
  const staff = useResource(["staff"], () => staffApi.list());
  const { error, run } = useAction();
  const [draft, setDraft] = useState({ recipeId: "", course: "", quantity: "" });
  const [task, setTask] = useState({ title: "", assigneeId: "" });
  const print = usePrinting("printing-kitchen-sheet");
  if (menu.error)
    return (
      <Section title={<T id="event-preparation.event-kitchen-menu-section.kitchen-menu">Menu</T>}>
        <ErrorText message={menu.error} />
      </Section>
    );
  if (!menu.data) return <LoadingSkeleton />;
  const data: KitchenMenu = menu.data;
  const change = (action: () => Promise<KitchenMenu>) => run(async () => menu.replace(await action()));
  return (
    <Section
      title={<T id="event-preparation.event-kitchen-menu-section.kitchen-menu">Menu</T>}
      action={
        <span className="page-actions">
          <Button variant="outline" onClick={print}>
            <Printer size={14} />
            <T id="event-preparation.event-kitchen-menu-section.print">Print</T>
          </Button>
          {data.canEdit && (
            <RegenerateButton
              label={<T id="event-preparation.event-kitchen-menu-section.regenerate-kitchen-menu">Regenerate kitchen menu</T>}
              preview={(discard) => preparationApi.previewKitchen(event.id, discard)}
              apply={(discard) => change(() => preparationApi.regenerateKitchen(event.id, discard))}
            />
          )}
        </span>
      }
    >
      <ErrorText message={error} />
      <KitchenPrintSheet event={event} data={data} />
      <p>
        {data.servings !== null ? <T id="event-preparation.event-kitchen-menu-section.servings" values={{ servings: data.servings }}>{"{servings} servings"}</T> : <T id="event-preparation.event-kitchen-menu-section.servings-not-set">Servings not set</T>}
        {data.serviceStyle && <T id="event-preparation.event-kitchen-menu-section.service-style" values={{ style: data.serviceStyle }}>{" · Service style: {style}"}</T>}
        {data.venueArrivalAt && <T id="event-preparation.event-kitchen-menu-section.crew-arrives" values={{ time: time(utcToBusinessTime(new Date(data.venueArrivalAt)).time) }}>{" · Crew arrives {time}"}</T>}
      </p>
      {data.canEdit ? (
        <FormField label={<T id="event-preparation.event-kitchen-menu-section.food-leaves-the-kitchen">Food leaves the kitchen</T>}>
          <TimeInput aria-label="Food leaves the kitchen"
            value={data.leavesKitchenTime ?? ""}
            onChange={(e) =>
              void change(() => preparationApi.setLeavesKitchen(event.id, e.target.value || null))
            }
          />
        </FormField>
      ) : (
        data.leavesKitchenTime && <p><T id="event-preparation.event-kitchen-menu-section.food-leaves-the-kitchen-at" values={{ leavesKitchenTime: time(data.leavesKitchenTime) }}>{"Food leaves the kitchen at {leavesKitchenTime}."}</T></p>
      )}
      {!data.exists && <p className="muted"><T id="event-preparation.event-kitchen-menu-section.no-kitchen-menu-yet-start">No menu yet. Add a dish.</T></p>}
      {/* a menu item has no yield and no ingredients, so it is never listed. */}
      {data.courses.flatMap((course) => course.lines).some((line) => !line.scalable && line.kind === "recipe") && (
        <div role="status" className="planning-conflict warning">
          <strong><T id="event-preparation.event-kitchen-menu-section.dishes-without-a-yield-excluded">Dishes without a yield — excluded from ingredient requirements:</T></strong>{" "}
          {data.courses.flatMap((course) => course.lines).filter((line) => !line.scalable && line.kind === "recipe")
            .map((line) => line.name).join(", ")}
        </div>
      )}
      {data.courses.map((course) => (
        <div key={course.course} className="kitchen-course">
          <h3>{course.course}</h3>
          <ul className="kitchen-lines">
            {course.lines.map((line) => (
              <li key={line.id} data-tbd={line.tbd || undefined}>
                <span className="pull-name">
                  <strong><RecordBubble kind="recipe" id={line.recipeId}>{line.name}</RecordBubble></strong>
                  {!line.generated && <AddedTag by={line.addedBy} />}
                  {line.plannedQuantity !== null && line.scalable && (
                    <small><Link to={`/recipes/${line.recipeId}?servings=${line.plannedQuantity}#scale`}><T id="event-preparation.event-kitchen-menu-section.method-and-ingredients-for-servings" values={{ plannedQuantity: line.plannedQuantity }}>{"Method and ingredients for {plannedQuantity} servings"}</T></Link></small>
                  )}
                  <small>
                    {[
                      line.dietaryTags.join(", "),
                      line.allergens.length ? `Allergens: ${line.allergens.join(", ")}` : null,
                      line.notes,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </span>
                {data.canEdit
                  ? <DisplayPick line={line} onChange={(display) => void change(() => preparationApi.updateKitchenLine(event.id, line.id, { display }))} />
                  : <span className="kitchen-line-display">{displayText(line)}</span>}
                {data.canEdit ? (
                  <input
                    className="pull-quantity"
                    aria-label={`Planned quantity of ${line.name}`}
                    inputMode="decimal"
                    placeholder={tbdPlaceholder} data-copy-id="event-preparation.event-kitchen-menu-section.tbd.placeholder"
                    defaultValue={line.plannedQuantity ?? ""}
                    onBlur={(e) => {
                      const text = e.target.value.trim();
                      const next = text === "" ? null : Number(text);
                      if (next !== null && !Number.isFinite(next)) return;
                      if (next !== line.plannedQuantity)
                        void change(() =>
                          preparationApi.updateKitchenLine(event.id, line.id, { plannedQuantity: next }),
                        );
                    }}
                  />
                ) : (
                  <span className="pull-quantity">{line.plannedQuantity ?? <T id="event-preparation.event-kitchen-menu-section.tbd">TBD</T>}</span>
                )}
                {data.canEdit && (
                  <Button
                    variant="destructive-ghost"
                    aria-label={`Remove ${line.name}`}
                    onClick={() => void run(() => removeKitchenLine(event.id, line.id))}
                  >
                    <Trash2 size={14} />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {data.canEdit && (
        <form
          className="pull-add"
          onSubmit={(e) => {
            e.preventDefault();
            if (!draft.recipeId) return;
            const quantity = draft.quantity.trim() === "" ? null : Number(draft.quantity);
            void change(async () => {
              const next = await preparationApi.addKitchenLine(event.id, {
                recipeId: draft.recipeId,
                course: draft.course,
                plannedQuantity: quantity !== null && Number.isFinite(quantity) ? quantity : data.servings,
              });
              setDraft({ recipeId: "", course: draft.course, quantity: "" });
              return next;
            });
          }}
        >
          <Dropdown
            searchable
            aria-label="New dish"
            value={draft.recipeId}
            placeholder={<T id="event-preparation.event-kitchen-menu-section.choose-a-dish">Choose a dish</T>}
            options={(dishes.data ?? []).map(recipePickOption)}
            onValueChange={(recipeId) => setDraft({ ...draft, recipeId })}
          />
          <input
            aria-label="New dish course"
            placeholder={coursePlaceholder} data-copy-id="event-preparation.event-kitchen-menu-section.course.placeholder"
            maxLength={100}
            value={draft.course}
            onChange={(e) => setDraft({ ...draft, course: e.target.value })}
          />
          <input
            aria-label="New dish quantity"
            placeholder={qtyPlaceholder} data-copy-id="event-preparation.event-kitchen-menu-section.qty.placeholder"
            inputMode="decimal"
            value={draft.quantity}
            onChange={(e) => setDraft({ ...draft, quantity: e.target.value })}
          />
          <Button type="submit" variant="outline">
            <Plus size={14} />
            <T id="event-preparation.event-kitchen-menu-section.add-dish">Add dish</T>
          </Button>
        </form>
      )}
      <div className="kitchen-tasks">
        <h3><T id="event-preparation.event-kitchen-menu-section.kitchen-tasks">Kitchen tasks</T></h3>
        {data.tasks.length === 0 ? (
          <p className="muted"><T id="event-preparation.event-kitchen-menu-section.no-kitchen-tasks-yet">No kitchen tasks yet.</T></p>
        ) : (
          <ul>
            {data.tasks.map((t) => (
              <li key={t.id}>
                {t.title} <small>{t.assignees.map((a) => a.name).join(", ") || <T id="event-preparation.event-kitchen-menu-section.unassigned">Unassigned</T>}</small>
              </li>
            ))}
          </ul>
        )}
        {data.canAssign && (
          <form
            className="pull-add"
            onSubmit={(e) => {
              e.preventDefault();
              if (!task.title.trim()) return;
              void run(async () => {
                await tasksApi.create({
                  title: task.title.trim(),
                  type: "kitchen",
                  eventId: event.id,
                  assigneeIds: task.assigneeId ? [task.assigneeId] : [],
                });
                setTask({ title: "", assigneeId: "" });
                menu.replace(await preparationApi.kitchenMenu(event.id));
              });
            }}
          >
            <input
              aria-label="Kitchen task title"
              placeholder={prepTaskPlaceholder} data-copy-id="event-preparation.event-kitchen-menu-section.prep-task.placeholder"
              maxLength={200}
              value={task.title}
              onChange={(e) => setTask({ ...task, title: e.target.value })}
            />
            <Dropdown
              aria-label="Kitchen task assignee"
              value={task.assigneeId}
              onChange={(e) => setTask({ ...task, assigneeId: e.target.value })}
            >
              <option value="">Unassigned</option>
              {(staff.data ?? [])
                .filter((member) => member.active)
                .map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                  </option>
                ))}
            </Dropdown>
            <Button type="submit" variant="outline">
              <Plus size={14} />
              <T id="event-preparation.event-kitchen-menu-section.assign-prep">Assign prep</T>
            </Button>
          </form>
        )}
      </div>
    </Section>
  );
}
