import { useId, useState } from "react";
import { servingsFormula, servingsRate } from "../../../shared/drinks";
import { beoServingLines, TBD, type ServingLine } from "../../../shared/beo-servings";
import type { StructuredDocument } from "../../../shared/structured-document";
import { T } from "../../app/copy";

// The Servings of the BEO's Food and Drinks: a box for each line, with what the
// menu plans or a package comes to until someone types over it. Clearing the box,
// or its link, goes back to that. They are the BEO's own, kept with Save.

export type Servings = {
  lines: ReadonlyMap<string, ServingLine>;
  typed: Record<string, string>;
  editable: boolean;
  onType: (typed: Record<string, string>) => void;
};
export const servingsFor = (document: StructuredDocument, editable: boolean, onType: Servings["onType"]): Servings => ({
  lines: new Map(beoServingLines(document).map((line) => [line.key, line])), typed: document.beo?.servings ?? {}, editable, onType,
});
// What prints for a line, for a row whose box is elsewhere.
export const servingsNow = ({ lines, typed }: Servings, key: string) => typed[key]?.trim() || lines.get(key)?.given || "";

export const ServingsHead = () => <p className="beo-servings-head doc-label"><T id="structured-beo.servings.head">Servings</T></p>;

// "2 per guest per hour", under a package's name.
export function ServingsRate({ servings, id }: { servings: Servings; id: string }) {
  const rule = servings.lines.get(id)?.rule;
  return rule ? <small className="muted"><T id="structured-beo.servings.rate" values={{ rate: servingsRate(rule) }}>{"Servings: {rate}"}</T></small> : null;
}

export function ServingsBox({ servings, id }: { servings: Servings; id: string }) {
  // The text while it is being typed: an empty box stays empty until it is left.
  const [draft, setDraft] = useState<string | null>(null);
  const hintId = useId();
  const line = servings.lines.get(id);
  if (!line) return null;
  const typed = servings.typed[id]?.trim() ? servings.typed[id] : "";
  const set = (value: string) => {
    const next = { ...servings.typed };
    if (value.trim() && value.trim() !== line.given) next[id] = value;
    else delete next[id];
    servings.onType(next);
  };
  const back = () => { setDraft(null); set(""); };
  const hint = line.kind === "dish"
    ? <T id="structured-beo.servings.planned" values={{ servings: line.given }}>{"Planned on the menu: {servings}"}</T>
    : typed
      ? (
        <>
          <T id="structured-beo.servings.typed">Typed by hand.</T>
          {line.given && servings.editable && (
            <>{" "}<button type="button" className="doc-text-button" onClick={back}><T id="structured-beo.servings.use" values={{ servings: line.given }}>{"Use {servings}"}</T></button></>
          )}
        </>
      )
      : line.rule && <T id="structured-beo.servings.calculated" values={{ formula: servingsFormula(line.rule) }}>{"Calculated: {formula}"}</T>;
  return (
    <span className="beo-servings">
      {servings.editable
        ? (
          <input aria-label={`Servings of ${line.name || "This Line"}`} aria-describedby={hint ? hintId : undefined} maxLength={100}
            value={draft ?? (typed || (line.given === TBD ? "" : line.given))} placeholder={line.given === TBD ? TBD : undefined}
            onChange={(event) => { setDraft(event.target.value); set(event.target.value); }} onBlur={() => setDraft(null)} />
        )
        : <strong>{typed || line.given || "—"}</strong>}
      {hint && <small id={hintId} className="muted">{hint}</small>}
    </span>
  );
}
