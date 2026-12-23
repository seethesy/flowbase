import { useId, useRef, useState, type ReactNode } from "react";
import { Check, Ellipsis, Package, Plus, Printer, TriangleAlert, WandSparkles } from "lucide-react";
import type { FlowEvent } from "../../../shared/core-records";
import { pullTabs, type EventTabState } from "../../../shared/event-tabs";
import type { RegeneratePreview } from "../../../shared/planning";
import {
  isPullLineChecked,
  mapPullLine,
  pullItemSuggestions,
  pullListLabels,
  pullStatuses,
  pullStatusLabels,
  pullSuggestionLabels,
  searchPullLines,
  toggledPullStatus,
  withPullLine,
  type PullLine,
  type PullLineInput,
  type PullLineUpdate,
  type PullList,
  type PullListKey,
  type PullStatus,
} from "../../../shared/pull-list";
import { formatBusinessDateTime, utcToBusinessTime } from "../../../shared/time";
import { joined, LabelT, Plural, T, useCopy } from "../../app/copy";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { optimistic } from "../../app/optimistic";
import { useResource } from "../../app/useResource";
import { usePrintDocument } from "../../components/print/print-document";
import { Button, EmptyState, ErrorText, FormField, LoadingSkeleton, Section } from "../../components/shared";
import { Dialog } from "../../components/shared/dialog";
import { TimeInput } from "../../components/shared/time-input";
import { showToast } from "../../components/shared/toast";
import { Dropdown } from "../../components/ui/Dropdown";
import { RoundCheck } from "../../components/ui/round-check";
import { allPages, inventoryApi, sectionsApi } from "../../services/core";
import { preparationApi } from "../../services/preparation";
import { staffApi } from "../../services/staff";
import { date, time } from "./event-format";
import { AddedTag, RegenerationChanges, RemoveButton, useAction } from "./event-preparation";
import { CardActions, EventTabName, EventTabPanel, EventTabsRow, useCardActions, useCardTabs } from "./event-tabs";
import "./event-preparation.css";

// The Pull List card: the event's one pull list, a tab for each of its lists
// (Rentals, Bar and Misc). The pieces of a list (PullListTab) and Generate
// (GeneratePullLists) stand on their own, outside the card too.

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

// The add row: Item Name | Quantity | Notes | Add. The line goes
// on the open tab's list, so there is no Category. Typing an item lists matching
// Inventory items; arrow keys move the highlight and Enter or a click picks it.
// Enter with nothing highlighted adds the line and focus goes back to
// Item Name for the next one.
export function PullAddRow({
  list,
  inventory,
  onAdd,
}: {
  list: PullListKey;
  inventory: PullItemOption[];
  onAdd: (input: PullLineInput) => Promise<boolean>;
}) {
  const qtyPlaceholder = useCopy("event-pull-list.add.quantity.placeholder", "Quantity");
  const itemPlaceholder = useCopy("event-pull-list.add.item.placeholder", "Item Name");
  const notesPlaceholder = useCopy("event-preparation.pull-add-row.notes.placeholder", "Notes");
  const [quantity, setQuantity] = useState("");
  const [name, setName] = useState("");
  const [item, setItem] = useState<PullItemOption | null>(null);
  const [notes, setNotes] = useState("");
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const [busy, setBusy] = useState(false);
  const itemRef = useRef<HTMLInputElement>(null);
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
    itemRef.current?.focus();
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
        <span className="pull-add-item">
          <input
            ref={itemRef}
            role="combobox"
            aria-label="Item Name"
            aria-autocomplete="list"
            aria-expanded={suggestions.length > 0}
            aria-controls={listId}
            aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
            autoComplete="off"
            maxLength={200}
            placeholder={itemPlaceholder} data-copy-id="event-pull-list.add.item.placeholder"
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
          className="pull-quantity"
          aria-label="Quantity"
          placeholder={qtyPlaceholder} data-copy-id="event-pull-list.add.quantity.placeholder"
          inputMode="decimal"
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
        />
        <input
          className="pull-notes"
          aria-label="Notes"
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
      <span className="pull-line-end">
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
        {/* a remove × on each line; Generate brings a generated one back. */}
        {line.canRemove && <RemoveButton name={line.name} onRemove={() => void remove(line)} />}
      </span>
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
          {/* the Subitem of an "Each event picks" line; kept on Generate. */}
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
            {list.lists.filter((each) => !each.hidden).map((each) => <option key={each.list} value={each.list}>{pullListLabels[each.list]}</option>)}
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

// One list: a checklist (search, one row per line, the check crosses a line
// off, the add row at the bottom). Only the Admin gets the schedule, the pullers
// and the ⋯ details. The Admin, Sales Manager and Salesperson add and remove
// lines and Generate; pullers check lines off. The event has one schedule, and
// each list its own pullers.
export function PullListTab({ event, list: key }: { event: FlowEvent; list: PullListKey }) {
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
  // The printout is drawn beside the app, so it starts at the top
  // of page 1 and the hidden page takes no room.
  const printer = usePrintDocument();
  if (list.error) return <ErrorText message={list.error} />;
  if (!list.data) return <LoadingSkeleton />;
  const data: PullList = list.data;
  const manage = data.can.manage;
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
  // A list the viewer doesn't pull isn't sent; its tab isn't shown.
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
    <>
      <CardActions>
        <span className="page-actions">
          {/* a list with a warning says so in the card's header. */}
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
      </CardActions>
      <ErrorText message={error} />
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
      ) : null}
      <div className="pull-table">
        {(shownLines.length > 0 || data.can.add) && (
          <div className="pull-columns">
            <span><T id="event-pull-list.column.item">Item Name</T></span>
            <span className="pull-quantity"><T id="event-pull-list.column.quantity">Quantity</T></span>
            <span className="pull-notes"><T id="event-pull-list.column.notes">Notes</T></span>
          </div>
        )}
        {shownLines.length > 0 && <ul className="pull-lines" data-list={key}>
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
        </ul>}
        {data.can.add && <PullAddRow list={key} inventory={inventory} onAdd={addLine} />}
      </div>
      {/* The foot says when the pull is and how many lines there are. */}
      {lines.length > 0 && (
        <div className="pull-list-footer">
          <small className="muted pull-list-count">
            {data.scheduledDate && <T id="event-preparation.event-pull-list-section.pull-date" values={{ date: date(data.scheduledDate) }}>{"Pull {date} · "}</T>}
            <T id="event-preparation.event-pull-list-section.all-count" values={{ count: lines.length }}>{"All {count}"}</T>
          </small>
        </div>
      )}
      {printer.portal(() => <PullPrintSheet event={event} data={data} />, "pull-list-print")}
    </>
  );
}

// Generate: rebuilds every list the event has from its menu, drinks and rentals.
// With lines already on them it asks once, with what would change and whether
// to throw manual edits away, then says which lists it made.
export function GeneratePullLists({ eventId, data, onGenerated }: {
  eventId: string;
  data: PullList;
  onGenerated: (list: PullList) => void;
}) {
  const [open, setOpen] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [result, setResult] = useState<RegeneratePreview | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const shown = data.lists.filter((each) => !each.hidden);
  if (!data.can.edit || !shown.length) return null;
  const load = async (discardEdits: boolean) => {
    setError("");
    try {
      setResult(await preparationApi.previewPull(eventId, discardEdits));
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  const generate = async () => {
    setBusy(true);
    setError("");
    try {
      const after = await preparationApi.regeneratePull(eventId, discard);
      onGenerated(after);
      setOpen(false);
      showToast({
        check: true,
        lead: <T id="event-pull-list.generated">Generated</T>,
        text: listed(after.lists.filter((each) => !each.hidden).map((each) => <EventTabName key={each.list} tab={each.list} />)),
      });
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const start = () => {
    setDiscard(false);
    setResult(null);
    if (!shown.some((each) => each.lines.length)) return void generate();
    setOpen(true);
    void load(false);
  };
  return (
    <>
      {!open && <ErrorText message={error} />}
      <Button variant="outline" disabled={busy} onClick={start}>
        <WandSparkles size={14} aria-hidden />
        <T id="event-pull-list.generate">Generate</T>
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} size="md"
        title={<T id="event-pull-list.generate.title">Generate the pull lists again?</T>}
        actions={<>
          <Button variant="outline" onClick={() => setOpen(false)}><T id="event-preparation.regenerate-button.cancel">Cancel</T></Button>
          <Button disabled={busy || !result || result.upToDate} onClick={() => void generate()}><T id="event-pull-list.generate">Generate</T></Button>
        </>}>
        <div className="regen-changes">
          <ErrorText message={error} />
          <RegenerationChanges result={result} discard={discard} onDiscard={(next) => { setDiscard(next); void load(next); }} />
        </div>
      </Dialog>
    </>
  );
}

// "Rentals, Bar and Misc".
function listed(names: ReactNode[]): ReactNode {
  if (names.length < 2) return names[0];
  return <T id="event-pull-list.names" values={{ first: joined(names.slice(0, -1), ", "), last: names.at(-1) }}>{"{first} and {last}"}</T>;
}

// The card. A person who only pulls some of the lists has those tabs.
export function EventPullListCard({ event, tabs, onTabs }: {
  event: FlowEvent;
  tabs: readonly EventTabState[];
  onTabs: (states: EventTabState[]) => void;
}) {
  const list = useResource(["event-pull-list", event.id], () => preparationApi.pullList(event.id));
  const sent = list.data?.lists.map((each) => each.list);
  const card = useCardTabs({ eventId: event.id, tabs: pullTabs, states: tabs.filter((state) => sent?.some((key) => key === state.tab)), onChange: onTabs });
  const actions = useCardActions();
  const active = pullTabs.find((tab) => tab === card.active);
  return (
    <Section title={<T id="event-pull-list.title">Pull List</T>}
      action={<>
        <LayoutItem id="events.pull-list-card.actions" name="Pull List buttons">{actions.slot}</LayoutItem>
        {list.data?.can.edit && <LayoutItem id="events.pull-list-card.generate" name="Generate">
          <GeneratePullLists eventId={event.id} data={list.data} onGenerated={(next) => list.replace(next)} />
        </LayoutItem>}
      </>}>
      <LayoutItem id="events.pull-list-card.tabs" name="Pull List tabs"><EventTabsRow card={card} label="Pull List" /></LayoutItem>
      <LayoutItem id="events.pull-list-card.body" name="Pull List body">
        {list.error ? <ErrorText message={list.error} /> : !list.data ? <LoadingSkeleton /> : active ? (
          <EventTabPanel tab={active} actions={actions.element}><PullListTab key={active} event={event} list={active} /></EventTabPanel>
        ) : (
          <EmptyState compact icon={Package} title={<T id="event-pull-list.none">This event has no pull lists.</T>} />
        )}
      </LayoutItem>
    </Section>
  );
}

// One printout with a section per list; a list the event doesn't have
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

