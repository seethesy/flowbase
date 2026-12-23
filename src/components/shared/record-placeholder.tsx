import { createElement, type ReactNode } from "react";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { RecordPageLayout } from "../../app/live-edit/record-page";
import type { CodeColumns } from "../../app/live-edit/layout-state";
import { CardPlaceholder, PlaceholderRegion, type CardPlaceholderVariant } from "./loading";

// One card of a record page's placeholder: the Block id and name the page's
// own PageGrid uses, its code-default height and how its content looks.
export type RecordPlaceholderCard = { id: string; name: string; h?: number; variant?: CardPlaceholderVariant };

// A page's cards from its code-default columns, each named after its id
// ("item-facts" is "Item facts"); At a glance draws as stat
// tiles straight on the page, with no card.
export const placeholderCardsOf = (columns: CodeColumns): RecordPlaceholderCard[] =>
  [...(columns.above ?? []), ...columns.columns.flat(), ...(columns.below ?? [])].map((id) => ({
    id,
    name: id.charAt(0).toUpperCase() + id.slice(1).replace(/-/g, " "),
    variant: id === "at-a-glance" ? "stat" : undefined,
  }));

// A record page loading for the first time: the page header with a title
// bar, the facts row, and the page's cards as card placeholders, placed by
// the page's PageGrid, so they follow the layout the Admin saved for the
// page (or the code's columns when none is saved). The page passes the same
// pageKey and columns as its loaded PageGrid; the cards are
// created without JSX because their ids are the page's own, listed in its
// loaded grid for the key manifest.
export function RecordPlaceholder({ pageKey, columns, cards = columns ? placeholderCardsOf(columns) : [], facts = 4, label }: {
  pageKey: string;
  columns?: CodeColumns;
  // The cards to draw; by default every card in `columns`.
  cards?: RecordPlaceholderCard[];
  facts?: number;
  label?: ReactNode;
}) {
  return (
    <PlaceholderRegion kind="record" label={label}>
      <div className="placeholder-record-header">
        <span className="placeholder-record-title" />
        <span className="placeholder-record-facts">
          {Array.from({ length: facts }, (_, index) => <span key={index} className="placeholder-fact" />)}
        </span>
      </div>
      <RecordPageLayout pageKey={pageKey}>
      {createElement(PageGrid, {
        pageKey, columns, blockIds: cards.map((card) => card.id),
        children: cards.map((card) => createElement(Block, {
          key: card.id, id: card.id, name: card.name, h: card.h,
          children: <CardPlaceholder title={card.id === "at-a-glance" ? undefined : card.name} variant={card.variant} />,
        })),
      })}
      </RecordPageLayout>
    </PlaceholderRegion>
  );
}
