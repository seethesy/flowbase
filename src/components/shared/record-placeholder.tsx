import { createElement, type ComponentProps, type ReactNode } from "react";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { CardPlaceholder, PlaceholderRegion, type CardPlaceholderVariant } from "./loading";

// One card of a record page's placeholder: the Block id and name the page's
// own PageGrid uses, its code-default height and how its content looks.
export type RecordPlaceholderCard = { id: string; name: string; h?: number; variant?: CardPlaceholderVariant };

// A record page loading for the first time: the page header with a title
// bar, the facts row, and the page's cards as card placeholders, placed by
// the page's PageGrid, so they follow the layout the Admin saved for the
// page (or the code's columns when none is saved). The page passes the same
// pageKey, columns and card ids as its loaded PageGrid; the cards are
// created without JSX because their ids are the page's own, listed in its
// loaded grid for the key manifest.
export function RecordPlaceholder({ pageKey, columns, cards, facts = 4, label }: {
  pageKey: string;
  columns?: ComponentProps<typeof PageGrid>["columns"];
  cards: RecordPlaceholderCard[];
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
      {createElement(PageGrid, {
        pageKey, columns, blockIds: cards.map((card) => card.id),
        children: cards.map((card) => createElement(Block, {
          key: card.id, id: card.id, name: card.name, h: card.h,
          children: <CardPlaceholder title={card.name} variant={card.variant} />,
        })),
      })}
    </PlaceholderRegion>
  );
}
