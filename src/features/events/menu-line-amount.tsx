import type { KitchenLine, KitchenLineUpdate } from "../../../shared/kitchen-menu";
import { piecesText } from "../../../shared/pieces";
import { Plural, T, useCopy } from "../../app/copy";

// How much of a dish the event's menu says to make, in both views of the menu. An
// item with pieces per guest shows its pieces over its servings: the number typed
// for this event, or the recommended one until then. Its needs stay on the servings.
export function MenuLineAmount({ line, servingsLabel, canEdit, onChange }: {
  line: KitchenLine;
  servingsLabel: string;
  canEdit: boolean;
  onChange: (change: KitchenLineUpdate) => void;
}) {
  const tbd = useCopy("event-preparation.event-kitchen-menu-section.tbd.placeholder", "TBD");
  const { pieces, plannedQuantity: servings } = line;
  const save = (typed: string, current: number | null, change: (next: number | null) => KitchenLineUpdate) => {
    const next = typed.trim() === "" ? null : Number(typed);
    if ((next === null || Number.isFinite(next)) && next !== current) onChange(change(next));
  };
  const servingsBox = (
    <input
      className="pull-quantity"
      aria-label={servingsLabel}
      inputMode="decimal"
      placeholder={tbd} data-copy-id="event-preparation.event-kitchen-menu-section.tbd.placeholder"
      defaultValue={servings ?? ""}
      onBlur={(e) => save(e.target.value, servings, (plannedQuantity) => ({ plannedQuantity }))}
    />
  );
  if (!pieces)
    return canEdit ? servingsBox : <span className="pull-quantity">{servings ?? <T id="event-preparation.event-kitchen-menu-section.tbd">TBD</T>}</span>;
  if (!canEdit)
    return (
      <span className="menu-line-amount">
        <strong>{piecesText(pieces)}</strong>
        {servings !== null && <small className="muted"><Plural id="event-preparation.menu-line.servings" count={servings} one="{count} serving" other="{count} servings" /></small>}
      </span>
    );
  const shown = pieces.typed ?? pieces.recommended;
  const recommended = piecesText({ ...pieces, typed: null });
  // Typing the recommended number again is the recommended number, not one's own.
  const typed = (next: number | null) => ({ pieces: next === pieces.recommended ? null : next });
  return (
    <span className="menu-line-amount">
      <span className="menu-line-unit">
        <input
          key={shown}
          className="pull-quantity"
          aria-label={`Pieces of ${line.name}`}
          inputMode="numeric"
          defaultValue={shown ?? ""}
          onBlur={(e) => save(e.target.value, shown, typed)}
        />
        <T id="event-preparation.menu-line.pieces">pieces</T>
      </span>
      <span className="menu-line-unit">{servingsBox}<T id="event-preparation.menu-line.servings-unit">servings</T></span>
      {pieces.typed !== null ? (
        <small className="muted">
          <T id="event-preparation.menu-line.recommended" values={{ pieces: recommended }}>{"Recommended: {pieces}"}</T>{" "}
          <button type="button" className="link-button" aria-label={`Use the Recommended Pieces of ${line.name}`} onClick={() => onChange({ pieces: null })}>
            <T id="event-preparation.menu-line.use-recommended">Use It</T>
          </button>
        </small>
      ) : pieces.recommended === null && <small className="muted">{recommended}</small>}
    </span>
  );
}
