import { useResource } from "../../app/useResource";
import { T } from "../../app/copy";
import { FormDrawer, LoadingSkeleton } from "../../components/shared";
import { listDates, suggestedChanges, type OrderLine, type SuggestedChange } from "../../../shared/order-lists";
import { orderListsApi } from "../../services/order-lists";
import { LineReason } from "./order-line-reason";

// Update Suggestions on an order list in Edit: what its dates need now, beside
// the lines on the page, shown before any of it goes onto the page. The page's
// Save Changes keeps it.
export function UpdateSuggestions({ from, to, lines, onApply, onClose }: {
  from: string; to: string; lines: readonly OrderLine[];
  onApply: (changes: SuggestedChange[]) => void; onClose: () => void;
}) {
  const suggested = useResource(["order-lists", "suggestions", from, to], () => orderListsApi.suggestions(from, to));
  const changes = suggested.data && !suggested.error ? suggestedChanges(lines, suggested.data) : [];
  return (
    <FormDrawer onClose={onClose} title={<T id="order-list-suggestions.title">Update Suggestions</T>}
      description={<T id="order-list-suggestions.description" values={{ dates: listDates({ from, to }) }}>{"What the events and low stock of {dates} need. Lines added by hand, and lines these dates don't need, stay as they are."}</T>}
      onSubmit={() => { onApply(changes); onClose(); }} error={suggested.error} saveDisabled={!changes.length}
      saveLabel={<T id="order-list-suggestions.update-list">Update List</T>} cancelLabel={<T id="order-list-suggestions.cancel">Cancel</T>}>
      {suggested.error ? null : !suggested.data ? <LoadingSkeleton /> : !changes.length
        ? <p role="status"><T id="order-list-suggestions.none">Nothing to add or change for these dates.</T></p>
        : <div className="table-scroll"><table className="order-suggestions" aria-label="Suggested Changes">
          <thead><tr>
            <th><T id="order-list-suggestions.item">Item</T></th>
            <th><T id="order-list-suggestions.now">Now</T></th>
            <th><T id="order-list-suggestions.suggested">Suggested</T></th>
            <th><T id="order-list-suggestions.events">Events</T></th>
          </tr></thead>
          <tbody>{changes.map(({ line, was }) => <tr key={line.itemId}>
            <td>{line.itemName}</td>
            <td>{was === null ? <T id="order-list-suggestions.not-on-list">Not on the list</T> : `${was} ${line.purchaseUnit}`}</td>
            <td>{line.quantity} {line.purchaseUnit}</td>
            <td><LineReason line={line} /></td>
          </tr>)}</tbody>
        </table></div>}
    </FormDrawer>
  );
}
