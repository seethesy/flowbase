import type { ReactNode } from "react";
import { T } from "../../app/copy";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { Dropdown } from "../ui/Dropdown";

// The record page header rule, in one place for every record page. Beside the
// title and its status (passed to PageHeader as `titleAside`, never counted as
// a button) the header shows at most these buttons, left to right:
//
//   main       the page's one main action, a filled button (Mark paid, Pick up)
//   edit       Edit, or Cancel and Save changes while editing. The BEO and
//              proposal pages have none here: what they edit is their document,
//              so their Edit is in the Document card (DocumentCard in
//              src/features/sales/document-page.tsx), before Open PDF and Print
//   email      Email, right of Edit, on a lead: opens an email draft
//   page       a link to the record's other page (an event's Operations)
//   documents  the event's Documents menu, on its Operations page and its
//              documents' pages
//   more       every other action, in one More menu
//
// More lists its items in a stable order whatever order a page gives them:
// navigation first, then Cards, then tools, then the destructive action last
// (Archive, Delete, Deactivate) in the destructive style. Restore takes
// Archive's place once a record is archived. A page with nothing for More
// shows no More button. Pages leave out the items a viewer may not use, so a
// role that couldn't see an action before doesn't see it in More either.

export type MoreItemKind = "navigate" | "tool" | "cards" | "restore" | "destructive";

export type MoreItem = {
  // The option's value; unique in the menu.
  id: string;
  // Its wording, a <T id>.
  label: ReactNode;
  // Plain text, for type-ahead.
  text: string;
  // Where it sorts; "tool" when left out.
  kind?: MoreItemKind;
  onSelect: () => void | Promise<unknown>;
  // Listed greyed out, with `hint` as its tooltip saying why.
  disabled?: boolean;
  hint?: string;
};

// A page lists its items with `condition && { … }`, so false and null are
// left out.
export type MoreItems = ReadonlyArray<MoreItem | false | null | undefined | 0 | "">;

const rank: Record<MoreItemKind, number> = { navigate: 0, cards: 1, tool: 2, restore: 3, destructive: 3 };

// The items in force, in More's order: by kind, then as the page listed them.
export function moreItemsInOrder(items: MoreItems): MoreItem[] {
  return items
    .filter((item): item is MoreItem => Boolean(item))
    .map((item, index) => ({ item, index }))
    .sort((a, b) => rank[a.item.kind ?? "tool"] - rank[b.item.kind ?? "tool"] || a.index - b.index)
    .map(({ item }) => item);
}

// The More menu. `children` is what an item opens beside it (the event's
// Cards list, an email draft); nothing at all when no item is listed.
export function MoreMenu({ items, children }: { items: MoreItems; children?: ReactNode }) {
  const shown = moreItemsInOrder(items);
  if (!shown.length) return null;
  return (
    <span className="record-more">
      <Dropdown variant="button" aria-label="More" value="" summary={<T id="shared.record-header.more">More</T>}
        options={shown.map((item) => ({
          value: item.id,
          label: item.label,
          text: item.text,
          disabled: item.disabled,
          hint: item.disabled ? item.hint : undefined,
          danger: item.kind === "destructive",
        }))}
        onValueChange={(value) => void shown.find((item) => item.id === value)?.onSelect()} />
      {children}
    </span>
  );
}

export type RecordHeaderActionsProps = {
  // The page's one main action, a filled button with its own <T id> (or in a
  // <LayoutItem>).
  main?: ReactNode;
  // Edit, or Cancel and Save while editing: a <RecordEditActions>, or the
  // page's own buttons with their <T id>s.
  edit?: ReactNode;
  // Email, on a page that has it beside Edit instead of in More.
  email?: ReactNode;
  // The link to the record's other page, in a <LayoutItem>.
  page?: ReactNode;
  // <EventDocsMenu eventId current />; leave out where the page's own chips open them.
  documents?: ReactNode;
  more?: MoreItems;
  // What a More item opens, rendered beside More.
  moreExtra?: ReactNode;
};

// The header's buttons in the rule's order, as PageHeader children. PageHeader
// opens this into one layout item per button, so the Admin can still move and
// style each one in live edit (scripts/layout-row-coverage.mjs checks `main`,
// `edit` and `page` carry an id; Documents and More get theirs here).
export function recordHeaderActions({ main, edit, email, page, documents, more = [], moreExtra }: RecordHeaderActionsProps): ReactNode {
  return (
    <>
      {main}
      {edit}
      {email && <LayoutItem id="record-header.email" name="Email">{email}</LayoutItem>}
      {page}
      {documents && <LayoutItem id="events.docs.menu" name="Documents">{documents}</LayoutItem>}
      {moreItemsInOrder(more).length > 0 && (
        <LayoutItem id="record-header.more" name="More"><MoreMenu items={more}>{moreExtra}</MoreMenu></LayoutItem>
      )}
    </>
  );
}

export function RecordHeaderActions(props: RecordHeaderActionsProps) {
  return recordHeaderActions(props);
}
