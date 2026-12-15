import { lazy, Suspense, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
// The app's client, named so pages render without a QueryClientProvider too (tests mount pages bare).
import { queryClient } from "../queryClient";
import { type SourceKey } from "../../../shared/fields";
import { fieldAvailable } from "../../../shared/field-availability";
import { layoutItemGone, recordPages, type BoxGrid, type SavedLayout } from "../../../shared/layout";
import { boxGridOf, defaultBoxGrid } from "../../../shared/page-grid";
import { Section } from "../../components/shared";
import { BoxesView } from "../../components/layout-boxes";
import { layoutApi } from "../../services/layout";
import { layoutQueryKey, useLiveEdit } from "../copy";
import { usePageLayoutContext } from "./layout-state";

const FieldCardEditor = lazy(() => import("./field-card-editor"));

// Field boxes on a record page: a card of the record's fields, each a
// box (label + value) on the card's own grid, plus free-text boxes.
// With no saved boxes and outside edit mode the card renders the page's own
// markup (its children) exactly as before. In edit mode an Admin edits the
// card's grid: hides a box, merges cells and moves boxes; its block's Content
// tab lists its fields and adds fields and text. Every box can be hidden or deleted, required fields too.
// Edit chrome wording isn't wrapped in <T>.

// The code's default boxes: two equal columns, the fields two to a row.
export const defaultFieldBoxes = (fields: string[]): BoxGrid => defaultBoxGrid(fields);

// The field card's boxes as saved or staged in this session, or null for the
// code default. Usable outside the PageGrid (the record's Edit form).
export function useFieldBoxes(pageKey: string, cardKey: string): BoxGrid | null {
  const live = useLiveEdit();
  const query = useQuery({
    queryKey: layoutQueryKey(pageKey),
    queryFn: () => layoutApi.get(pageKey),
    staleTime: 30 * 60_000,
  }, queryClient);
  const pending = live.layoutPending[pageKey];
  const doc = pending === undefined ? ((query.data as SavedLayout | undefined)?.layout ?? null) : pending;
  const saved = doc?.fieldBoxes[cardKey];
  return saved ? boxGridOf(saved) : null;
}

// Whether the record's Edit mode shows a field: every field with the code
// default, else only fields with a box (Edit matches what's visible).
// A required field whose box is hidden or deleted has no input either:
// its value is kept on save, and the New form still asks for it.
// A field the Admin made unavailable for the record type is never
// shown and has no input.
export function useShownFields(pageKey: string, cardKey: string): (field: string) => boolean {
  const boxes = useFieldBoxes(pageKey, cardKey);
  const source = recordPages[pageKey]?.source;
  return (field) =>
    (!source || fieldAvailable(source, field)) &&
    (!boxes || boxes.boxes.some((box) => box.kind === "field" && box.field === field && !layoutItemGone(box)));
}

export function FieldCard({
  cardKey,
  source,
  row,
  title,
  action,
  fields,
  children,
}: {
  cardKey: string;
  source: SourceKey;
  row: Record<string, unknown>;
  // The card's title once its boxes are customized.
  title: ReactNode;
  action?: ReactNode;
  // The code's fields, in order, for the default boxes.
  fields: string[];
  // The page's own markup, shown while nothing is saved.
  children: ReactNode;
}) {
  const layout = usePageLayoutContext();
  const stored = layout?.doc?.fieldBoxes[cardKey];
  const saved = stored ? boxGridOf(stored) : undefined;
  if (!layout?.editing) {
    if (!saved) return <>{children}</>;
    return (
      <Section title={title} action={action}>
        <div className="layout-field-card" data-field-card={cardKey}>
          <BoxesView boxes={saved} source={source} row={row} />
        </div>
      </Section>
    );
  }
  return (
    <Suspense fallback={null}><FieldCardEditor
      cardKey={cardKey}
      source={source}
      row={row}
      title={title}
      container={saved ?? defaultFieldBoxes(fields)}
      fields={fields}
    /></Suspense>
  );
}

