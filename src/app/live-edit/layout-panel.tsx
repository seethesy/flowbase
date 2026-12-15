import { getLine, type GridDoc, type GridResult, type Slot } from "../../../shared/page-grid";
import { setColumnShare, setLineHeight } from "../../../shared/page-grid-edit";
import { InspectorCheck } from "./inspector-tabs";
import { pct } from "./grid-canvas";
import { SizePick, SpacingField, type SpacingDefaults } from "./inspector-controls";
import { cleanStyle } from "./layout-style";
import { SpacingOverlay } from "./spacing-overlay";
import { useState } from "react";
import type { BlockStyle } from "../../../shared/layout";

// The Layout tab of a card or a box: placement (Snap to grid or
// Free, with Bring forward and Send back for a free element), its width in its
// row and the row's height (exact px), Fill the whole space,
// Show on phones (today's "Hide on phone", the other way round)
// and Lock. Edit chrome: its wording isn't wrapped in <T>.

export function LayoutPanel<D extends GridDoc>({
  doc,
  slot,
  run,
  fill,
  onFill,
  locked,
  onLock,
  phone,
  onPhone,
  free,
  onFree,
  onRestack,
  spacing,
}: {
  // The element's spacing, with the canvas overlay while it's in use.
  spacing?: { style: BlockStyle | undefined; onChange: (style: BlockStyle | undefined) => void; defaults: SpacingDefaults; target: () => HTMLElement | null };
  // The grid the element sits on and its cell there.
  doc: D;
  slot: Slot;
  // Applies a grid edit at once, or says why not.
  run: (result: GridResult<D>) => unknown;
  fill: boolean;
  onFill: (fill: boolean) => void;
  locked: boolean;
  onLock: (locked: boolean) => void;
  // Page blocks only: shown on phones.
  phone?: boolean;
  onPhone?: (shown: boolean) => void;
  // Placed freely inside its cell.
  free?: boolean;
  onFree?: (free: boolean) => void;
  onRestack?: (direction: "forward" | "back") => void;
}) {
  const line = getLine(doc.grid, slot);
  const width = line ? line.cols.slice(slot.x, slot.x + slot.w).reduce((a, b) => a + b, 0) : 0;
  return (
    <>
      <fieldset className="layout-style-choice">
        <legend>Placement</legend>
        <button type="button" aria-pressed={!free} disabled={locked || !onFree} onClick={() => free && onFree?.(false)}>
          Snap to grid
        </button>
        <button type="button" aria-pressed={Boolean(free)} disabled={locked || !onFree} onClick={() => !free && onFree?.(true)}>
          Free
        </button>
      </fieldset>
      <p className="muted layout-inspector-hint">
        {free
          ? "Sits anywhere in its cell, at the same % position on every screen. Drag it or its handles; the arrow keys nudge it."
          : "Fills its cell, one element per cell."}
      </p>
      {free && onRestack && (
        <div className="layout-inspector-row">
          <button type="button" className="layout-inspector-action" disabled={locked} onClick={() => onRestack("forward")}>
            Bring forward
          </button>
          <button type="button" className="layout-inspector-action" disabled={locked} onClick={() => onRestack("back")}>
            Send back
          </button>
        </div>
      )}
      {line &&
        (slot.w === 1 ? (
          <SizePick percent label="Width in this row" value={width} suffix="%" onApply={(basis) => run(setColumnShare(doc, slot, slot.x, basis))} />
        ) : (
          <p className="muted layout-inspector-hint">{`Width in this row: ${pct(width)}% (merged across ${slot.w} columns; set each column in the Grid panel).`}</p>
        ))}
      {line && <SizePick percent px label="Row height" value={line.height} suffix="px" onApply={(height) => run(setLineHeight(doc, slot, height))} />}
      {!free && (
        <InspectorCheck
          label="Fill the whole space"
          checked={fill}
          onChange={onFill}
          hint={fill ? "Fills its cell, as tall as the tallest card in its row." : "Keeps its own height: its row's set height at least."}
        />
      )}
      {spacing && <SpacingWithOverlay {...spacing} />}
      {onPhone && <InspectorCheck label="Show on phones" checked={Boolean(phone)} onChange={onPhone} />}
      <InspectorCheck label="Locked" checked={locked} onChange={onLock} hint={locked ? "Can't be moved, resized or deleted until unlocked." : undefined} />
    </>
  );
}

// The spacing control and, while the pointer or focus is in it, the
// selected element's margin, border and padding outlined on the canvas.
function SpacingWithOverlay({ style, onChange, defaults, target }: NonNullable<Parameters<typeof LayoutPanel>[0]["spacing"]>) {
  const [shown, setShown] = useState(false);
  return (
    <>
      <SpacingField style={style} defaults={defaults} set={(patch) => onChange(cleanStyle({ ...style, ...patch }))} onReveal={setShown} />
      {shown && <SpacingOverlay target={target} />}
    </>
  );
}
