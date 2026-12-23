import { useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import type { FlowEvent } from "../../../shared/core-records";
import {
  financialTotals,
  formatMargin,
  type CostLine,
  type EventFinancials,
} from "../../../shared/event-financials";
import { dollarsToCents, formatCents } from "../../../shared/payments";
import { listOptions } from "../../../shared/settings";
import { LabelT, Plural, T, useCopy } from "../../app/copy";
import { optimistic } from "../../app/optimistic";
import { useResource } from "../../app/useResource";
import { Button, ErrorText, LoadingSkeleton, SaveOnBlur } from "../../components/shared";
import { Dropdown, type DropdownOption } from "../../components/ui/Dropdown";
import { RoundCheck } from "../../components/ui/round-check";
import { eventFinancialsApi } from "../../services/event-financials";
import { settingsApi, useBusinessSettings } from "../../services/settings";
import "./event-financials.css";

// Revenue, Cost and Profit of a Finished event, in a row on its Financials card.
// Revenue starts as the invoice's (or the proposal's) total until someone types
// one; the cost is its lines added up; the profit is worked out. Every change
// saves on its own. The server decides who sees them and who edits them.

const BAD_AMOUNT = "Enter an amount in dollars, like 1,250.00.";
const revenueSources = { invoice: "From the invoice", proposal: "From the proposal" } as const;

// A dollar box that saves when it loses focus. Clearing it saves null; text
// that isn't an amount is refused and stays for the person to fix.
function AmountBox({ cents, onSave, onInvalid, ...props }: {
  cents: number | null;
  onSave: (cents: number | null) => void;
  onInvalid: () => void;
  "aria-label": string;
  placeholder?: string;
  "data-copy-id"?: string;
}) {
  // A save that leaves the amount as it was draws the box again, so it shows
  // the amount and not what was typed ("250" for "$250.00").
  const [round, setRound] = useState(0);
  return <SaveOnBlur key={round} {...props} className="financials-amount" value={cents === null ? "" : formatCents(cents)}
    onSave={(text) => {
      const next = text ? dollarsToCents(text) : null;
      if (text && (next === null || next < 0)) return onInvalid();
      setRound((count) => count + 1);
      onSave(next);
    }} />;
}

const NEW = "new:";
// The category, picked from the Cost categories list. Text that is on no
// category offers to add it as a new one.
function CategoryPicker({ line, onPick }: { line: CostLine; onPick: (category: string, isNew: boolean) => void }) {
  const [query, setQuery] = useState("");
  const settings = useBusinessSettings();
  const label = useCopy("event-financials.cost-line.category", "Category");
  const typed = query.trim();
  const options: DropdownOption[] = listOptions(settings.lists.cost_category, line.category)
    .map((option) => ({ value: option.label, label: option.label, text: option.label }));
  if (typed && !options.some((option) => option.value.toLowerCase() === typed.toLowerCase()))
    options.push({
      value: `${NEW}${typed}`,
      // Matches whatever is typed, so it is always offered last.
      text: query,
      label: <span className="financials-new-category"><Plus size={14} aria-hidden="true" />
        <T id="event-financials.cost-line.new-category" values={{ category: typed }}>{"Add “{category}” as a new category"}</T></span>,
      divider: options.some((option) => option.value.toLowerCase().includes(typed.toLowerCase())),
    });
  return <Dropdown searchable aria-label={label} className="financials-category" placeholder={label}
    options={options} value={line.category} onQueryChange={setQuery}
    onValueChange={(value) => value.startsWith(NEW) ? onPick(value.slice(NEW.length), true) : onPick(value, false)} />;
}

const profitKey = (eventId: string) => ["event-financials", eventId];
export const useEventProfit = (eventId: string) => useResource(profitKey(eventId), () => eventFinancialsApi.get(eventId));

export function EventProfit({ event }: { event: FlowEvent }) {
  const key = profitKey(event.id);
  const financials = useEventProfit(event.id);
  const [error, setError] = useState("");
  // Lines added here that aren't saved yet: the first change to one saves it.
  const [drafts, setDrafts] = useState<CostLine[]>([]);
  const unsaved = useRef(new Set<string>());
  // Costs complete as just clicked: the box shows it at once, and the saved
  // card takes over when the save ends.
  const [ticked, setTicked] = useState<boolean | null>(null);
  const notePlaceholder = useCopy("event-financials.cost-line.note", "Note");
  const amountPlaceholder = useCopy("event-financials.cost-line.amount-placeholder", "$0.00");
  if (financials.error) return <ErrorText message={financials.error} />;
  if (!financials.data) return <LoadingSkeleton />;
  const data = financials.data;
  const totals = financialTotals(data);
  const lines = [...data.costs, ...drafts.filter((draft) => !data.costs.some((line) => line.id === draft.id))];

  // Shows the change at once, then the server's answer. The event's saves run
  // one after another, so an edit to a line that is still being added waits.
  const change = async (apply: (card: EventFinancials) => EventFinancials, save: () => Promise<EventFinancials | null>) => {
    setError("");
    try {
      await optimistic({
        queries: { queryKey: key, exact: true },
        apply: (card) => apply(card as EventFinancials),
        save,
        commit: (card, answer) => answer ?? card,
        queue: `event-financials:${event.id}`,
      });
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  const saveRevenue = (revenueCents: number | null) => {
    if (revenueCents === data.revenueCents) return;
    void change((card) => ({ ...card, revenueCents }), () => eventFinancialsApi.saveRevenue(event.id, { revenueCents }));
  };
  const saveCostsComplete = async (costsComplete: boolean) => {
    setTicked(costsComplete);
    await change((card) => ({ ...card, costsComplete }), () => eventFinancialsApi.saveCostsComplete(event.id, { costsComplete }));
    setTicked(null);
  };
  const saveLine = (line: CostLine, patch: Partial<CostLine>, newCategory = false) => {
    const next = { ...line, ...patch };
    const { id, ...input } = next;
    setDrafts((current) => current.map((draft) => draft.id === id ? next : draft));
    void change(
      (card) => ({ ...card, costs: card.costs.some((each) => each.id === id) ? card.costs.map((each) => each.id === id ? next : each) : [...card.costs, next] }),
      async () => {
        const answer = unsaved.current.has(id)
          ? await eventFinancialsApi.addCost(event.id, { id, ...input, newCategory })
          : await eventFinancialsApi.updateCost(event.id, id, { ...input, newCategory });
        unsaved.current.delete(id);
        setDrafts((current) => current.filter((draft) => draft.id !== id));
        // The Cost categories list has one more.
        if (newCategory) await settingsApi.load().catch(() => undefined);
        return answer;
      },
    );
  };
  const removeLine = ({ id }: CostLine) => {
    setDrafts((current) => current.filter((draft) => draft.id !== id));
    void change(
      (card) => ({ ...card, costs: card.costs.filter((each) => each.id !== id) }),
      async () => unsaved.current.has(id) ? null : eventFinancialsApi.archiveCost(event.id, id),
    );
  };
  const addLine = () => {
    const id = crypto.randomUUID();
    unsaved.current.add(id);
    setDrafts((current) => [...current, { id, category: "", note: "", amountCents: 0 }]);
  };
  const badAmount = () => setError(BAD_AMOUNT);
  const loss = totals.profitCents < 0;

  return (
    <>
      <ErrorText message={error} />
      <div className="financials-frame"><div className="financials">
        <div className="financials-box" data-testid="financials-revenue">
          <div className="financials-head">
            <h3><T id="event-financials.event-financials-section.revenue">Revenue</T></h3>
            {totals.revenueFrom && <small><LabelT id="event-financials.revenue-source" value={totals.revenueFrom}>{revenueSources[totals.revenueFrom]}</LabelT></small>}
          </div>
          {data.canEdit
            ? <AmountBox aria-label="Revenue" placeholder={amountPlaceholder} data-copy-id="event-financials.cost-line.amount-placeholder"
              cents={data.revenueCents ?? data.prefill?.cents ?? null} onSave={saveRevenue} onInvalid={badAmount} />
            : <p className="financials-total">{formatCents(totals.revenueCents)}</p>}
        </div>
        <div className="financials-box" data-testid="financials-cost">
          <div className="financials-head">
            <h3><T id="event-financials.event-financials-section.cost">Cost</T></h3>
            <small><Plural id="event-financials.event-financials-section.lines" count={lines.length} one="{count} line" other="{count} lines" /></small>
          </div>
          <p className="financials-total" data-testid="financials-cost-total">{formatCents(totals.costCents)}</p>
          {lines.length > 0 && <table className="financials-lines" aria-label="Costs">
            <thead><tr>
              <th scope="col"><T id="event-financials.cost-line.category-heading">Category</T></th>
              <th scope="col"><T id="event-financials.cost-line.note-heading">Note</T></th>
              <th scope="col" className="financials-lines__amount"><T id="event-financials.cost-line.amount-heading">Amount</T></th>
              {data.canEdit && <th scope="col" className="financials-lines__remove"><span className="sr-only"><T id="event-financials.cost-line.remove-heading">Remove</T></span></th>}
            </tr></thead>
            <tbody>{lines.map((line) => data.canEdit ? <tr key={line.id}>
              <td><CategoryPicker line={line} onPick={(category, isNew) => saveLine(line, { category }, isNew)} /></td>
              <td><SaveOnBlur aria-label="Note" placeholder={notePlaceholder} data-copy-id="event-financials.cost-line.note" value={line.note}
                onSave={(note) => saveLine(line, { note })} /></td>
              <td className="financials-lines__amount"><AmountBox aria-label="Amount" placeholder={amountPlaceholder} data-copy-id="event-financials.cost-line.amount-placeholder"
                cents={line.amountCents || null} onInvalid={badAmount}
                onSave={(cents) => { if ((cents ?? 0) !== line.amountCents) saveLine(line, { amountCents: cents ?? 0 }); }} /></td>
              <td className="financials-lines__remove"><Button variant="destructive-ghost" size="icon" ownSound
                aria-label={line.category ? `Remove ${line.category}` : "Remove cost"} onClick={() => removeLine(line)}><X size={14} aria-hidden="true" /></Button></td>
            </tr> : <tr key={line.id}>
              <td>{line.category || "—"}</td>
              <td>{line.note || "—"}</td>
              <td className="financials-lines__amount">{formatCents(line.amountCents)}</td>
            </tr>)}</tbody>
          </table>}
          {data.canEdit && <Button variant="ghost" className="financials-add" onClick={addLine}>
            <Plus size={14} aria-hidden="true" /><T id="event-financials.event-financials-section.add-cost">Add cost</T>
          </Button>}
          <div className="financials-complete">
            {data.canEdit
              ? <label className="checkbox-filter"><RoundCheck checked={ticked ?? data.costsComplete} onChange={(change) => void saveCostsComplete(change.target.checked)} />
                <T id="event-financials.event-financials-section.costs-complete">Costs complete</T></label>
              : data.costsComplete
                ? <p><T id="event-financials.event-financials-section.costs-complete">Costs complete</T></p>
                : <p><T id="event-financials.event-financials-section.costs-incomplete">Costs not complete yet</T></p>}
            <small><T id="event-financials.event-financials-section.costs-complete-hint">Reports count this event's profit once every cost is in.</T></small>
          </div>
        </div>
        <div className={loss ? "financials-box financials-profit is-loss" : "financials-box financials-profit"} data-testid="financials-profit">
          <div className="financials-head">
            <h3><T id="event-financials.event-financials-section.profit">Profit</T></h3>
            <small><T id="event-financials.event-financials-section.calculated">Calculated</T></small>
          </div>
          <p className="financials-total">{formatCents(totals.profitCents)}</p>
          {totals.marginPercent !== null && <p className="financials-margin">
            <T id="event-financials.event-financials-section.margin" values={{ percent: formatMargin(totals.marginPercent) }}>{"{percent} margin"}</T>
          </p>}
        </div>
      </div></div>
    </>
  );
}
