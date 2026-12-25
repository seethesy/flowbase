import { Database } from "lucide-react";
import { LayoutHeader } from "../app/live-edit/layout-deletion";
import { useNavigate } from "../app/use-navigate";
import { useQuery } from "@tanstack/react-query";
// The app's client, named so pages render without a QueryClientProvider too (tests mount pages bare).
import { useLoadMeta } from "../app/background-data";
import { queryClient } from "../app/queryClient";
import { canReadField, fieldRegistry, type SourceKey } from "../../shared/fields";
import { cardTitle, layoutItemGone, type CardConfig } from "../../shared/layout";
import type { Actor } from "../../shared/access";
import { T } from "../app/copy";
import { usePermissions } from "../app/permissions";
import { cardFields, cardRequestPath, cardsApi } from "../services/layout";
import { BoxesView, FieldEditorContext } from "./layout-boxes";
import { PickRecordPrompt, RecordPicker, recordName, useRecordPick } from "./record-picker";
import { recordExamplePath, recordFixed, recordOwnPage, recordPickerDetailPath, recordPickerShown } from "../../shared/record-picker";
import { usePageLayoutContext } from "../app/live-edit/layout-context";
import { ApiRequestError } from "../services/core";
import { OrganizerTable } from "./organizer-table";
import { CONTENT_ORGANIZER_SOURCE } from "../../shared/organizers";
import { CardPlaceholder, EmptyState, ErrorText, FoldBody, rowOpenProps, useCardFolding } from "./shared";

// A custom card: a title, a source (this record, a related list or a
// main list), and a table or boxes. The config is the same for everyone; the
// rows and fields come from the source's own API as the viewer, one request per
// card, so each viewer sees only what their role may.

type Record_ = { source: SourceKey; id: string } | null;

// The card's source and the related list's endpoint, or null when the card
// can't load on this page (a "This record" card off a record page).
function cardTarget(card: CardConfig, record: Record_): { source: SourceKey; relationPath: string | null } | null {
  if (card.source.type === "list") return { source: card.source.list, relationPath: null };
  if (!record) return null;
  if (card.source.type === "record") return { source: record.source, relationPath: null };
  const relationKey = card.source.relation;
  const relation = fieldRegistry[record.source].relations?.find((r) => r.key === relationKey);
  return relation ? { source: relation.source, relationPath: relation.path(record.id) } : null;
}

// Why a card with rows would render nothing, or null when it shows
// something: no source on this page, or none of its columns or boxes can be
// shown to this viewer (unknown or unreadable fields, and no text boxes).
export function cardProblem(
  card: CardConfig,
  source: SourceKey | null,
  actor: Actor | null,
): "no-source" | "no-fields" | null {
  if (!source) return "no-source";
  const readable = (field: string) => actor !== null && canReadField(actor, source, field);
  if (card.display.type === "table")
    return card.display.columns.some((column) => readable(column.key)) ? null : "no-fields";
  const shown = card.display.boxes.filter((box) => !layoutItemGone(box));
  return shown.some((box) => box.kind !== "field" || readable(box.field!)) ? null : "no-fields";
}

// Reloads every card's rows: after a record page saves its Edit mode,
// its "This record" cards show the saved values.
export const refreshCards = () => queryClient.invalidateQueries({ queryKey: ["layout-card"] });

// The rows a card loads, as CustomCard and the editor's canvas
// (OrganizerCanvas) both show them, from the same query. A Fields organizer
// over a main list shows one record: the page's own on its source's record
// page, the Admin's (Always the same one) or the viewer's pick (People pick
// one). While editing, an organizer whose viewers pick shows the editor's
// pick or, with none, the source's first record as an example, so its boxes
// show real values.
export function useCardRows(card: CardConfig, cardId: string, pageKey: string, record: Record_, editing = false) {
  // A Card or Note organizer shows its content and reads no rows.
  const contentOnly = Boolean(card.organizer);
  const recordSource = record?.source ?? null;
  const target = contentOnly ? null : cardTarget(card, record);
  const picker = contentOnly ? null : recordPickerShown(card, recordSource);
  const fixed = contentOnly ? null : recordFixed(card, recordSource);
  const own = !contentOnly && record && recordOwnPage(card, recordSource) ? record : null;
  const [pick, setPick] = useRecordPick(pageKey, cardId);
  const fields = cardFields(card);
  const one = picker ? (pick ? { source: picker, id: pick } : null) : (fixed ?? own);
  const example = editing && picker !== null && !pick;
  const path = example
    ? recordExamplePath(picker, fields)
    : one ? recordPickerDetailPath(one.source, one.id, fields)
    : picker ? null
    : target ? cardRequestPath(card, target.source, record?.id ?? null, target.relationPath) : null;
  const single = !example && (one !== null || card.source.type === "record");
  const meta = useLoadMeta();
  const rows = useQuery({
    queryKey: ["layout-card", target?.source ?? null, cardId, path],
    queryFn: () => cardsApi.rows(path!, single),
    enabled: path !== null,
    meta,
  }, queryClient);
  // A pick (or the Admin's record) that is gone, or not the viewer's to see.
  const lost = (picker !== null || fixed !== null) && !example && rows.error instanceof ApiRequestError && (rows.error.status === 404 || rows.error.status === 403);
  const shown = (picker ?? fixed?.source) && !lost ? (rows.data?.[0] ?? null) : null;
  // "Showing while you edit: <record>" names the record the boxes show.
  const editingName = editing && shown && (picker ?? fixed?.source) ? recordName((picker ?? fixed?.source)!, shown) : null;
  return { target, picker, fixed, pick, setPick, path, rows, lost, editingName };
}

// The small line above an organizer's boxes while editing.
export function EditingExample({ name }: { name: string }) {
  return (
    <p className="layout-card-example muted" role="note">
      <T id="layout.custom-card.editing-example">Showing while you edit:</T> <strong>{name}</strong>
    </p>
  );
}

// preview: the card builder's live preview, without the header's
// layout controls. pageKey keeps a record picker's pick per page.
export function CustomCard({ card, cardId, record, pageKey = "preview", preview = false, titleHidden = false, organizer = false }: { card: CardConfig; cardId: string; record: Record_; pageKey?: string; preview?: boolean; titleHidden?: boolean; organizer?: boolean }) {
  const { actor } = usePermissions();
  const navigate = useNavigate();
  const editing = Boolean(usePageLayoutContext()?.editing) && !preview;
  const contentOnly = Boolean(card.organizer);
  const { target, picker, fixed, pick, setPick, path, rows, lost: pickLost, editingName } = useCardRows(card, cardId, pageKey, record, editing);
  const source = target?.source;
  const problem = cardProblem(card, source ?? null, actor);
  // A custom card folds when the Admin lets people collapse it. A
  // card without a heading has nowhere for the arrow, so it stays open.
  // The old placeholder title "Heading" counts as none.
  const title = cardTitle(card);
  // An organizer's title can be hidden (its block's style); a card
  // with its title hidden has nowhere for the fold arrow.
  const titled = Boolean(title);
  const folding = useCardFolding({ label: title, cardKey: `${cardId}.title`, collapsible: false });
  const fold = titled && !titleHidden && !preview ? folding : { ...folding, collapsible: false, folded: false, arrow: null };

  const heading = (
    <div className="section-heading">
      <h2>{title}</h2>
      {fold.arrow && <span className="section-heading-actions">{fold.arrow}</span>}
    </div>
  );
  return (
    <section className={`panel layout-card${contentOnly ? ` layout-card--${card.organizer}` : ""}${fold.folded && !fold.keepSpace ? " panel--folded" : ""}`} data-card-id={cardId} aria-label={titled && !titleHidden ? undefined : title || (card.display.type === "boxes" ? "Fields" : "Table")}>
      {/* a card whose heading was deleted shows none. an
          organizer's title is hidden, never deleted, so it has no Delete. */}
      {!titled ? null : preview || organizer ? (
        heading
      ) : (
        <LayoutHeader headerKey={`${cardId}.title`} name={`${title} Header`}>
        {heading}
        </LayoutHeader>
      )}
      {contentOnly && card.display.type === "boxes" ? (
        <FoldBody fold={fold}>
          {card.display.boxes.every(layoutItemGone) ? <EmptyState /> : <BoxesView boxes={card.display} source={CONTENT_ORGANIZER_SOURCE.list} row={null} />}
        </FoldBody>
      ) : (
      <FoldBody fold={fold}>
      {picker && <RecordPicker source={picker} value={pick} picked={pickLost || !pick ? null : rows.data?.[0] ?? null} onPick={setPick} />}
      {editingName && <EditingExample name={editingName} />}
      {problem === "no-source" || !source ? (
        <p role="alert" className="error-message">
          <T id="layout.custom-card.no-source">This card's source isn't available on this page.</T>
        </p>
      ) : picker && (!path || pickLost) ? (
        <PickRecordPrompt source={picker} />
      ) : fixed && pickLost ? (
        <p role="alert" className="error-message">
          <T id="layout.custom-card.record-unavailable">The record this card shows is gone, or isn't yours to see.</T>
        </p>
      ) : !path ? (
        <EmptyState icon={Database} title={<T id="layout.custom-card.no-data">No data</T>} />
      ) : rows.error ? (
        <ErrorText message={(rows.error as Error).message} />
      ) : !rows.data ? (
        <CardPlaceholder />
      ) : !rows.data.length ? (
        <EmptyState icon={Database} title={<T id="layout.custom-card.no-data">No data</T>} />
      ) : problem === "no-fields" ? (
        <p role="alert" className="error-message">
          <T id="layout.custom-card.no-fields">None of this card's fields can be shown. Edit the card and choose its fields again.</T>
        </p>
      ) : card.display.type === "table" ? (
        // The full table: sorting, widths, rows per page, Search and Export.
        <OrganizerTable source={source} cardId={cardId} title={title} columns={card.display.columns} rows={rows.data} preview={preview} />
      ) : (
        <div className="layout-card-scroll">
          {rows.data.map((row, index) => {
            const href = card.source.type === "record" ? null : fieldRegistry[source].recordRoute(row);
            return (
              // No Open link; the row itself opens the record.
              <div key={typeof row.id === "string" ? row.id : index}
                className={href ? "layout-card-row table-row-openable" : "layout-card-row"}
                {...(href ? { role: "link", tabIndex: 0, ...rowOpenProps(() => navigate(href)) } : {})}>
                {/* Record Edit mode reaches only "This record" boxes. */}
                {card.display.type === "boxes" && (card.source.type === "record"
                  ? <BoxesView boxes={card.display} source={source} row={row} />
                  : <FieldEditorContext.Provider value={null}><BoxesView boxes={card.display} source={source} row={row} /></FieldEditorContext.Provider>)}
              </div>
            );
          })}
        </div>
      )}
      </FoldBody>
      )}
    </section>
  );
}
