import { builtinCard, type CardConfig, type LayoutBlock } from "../../../shared/layout";
import { roleKeyOf } from "../../../shared/access";
import { blockVisible } from "../../../shared/block-visibility";
import { blockShown } from "../../../shared/page-grid";
import { usePermissions } from "../permissions";
import { queryClient } from "../queryClient";
import { layoutQueryKey } from "../copy";
import { recordMeets } from "./page-grid";
import { usePageLayout, type PageLayout } from "./layout-state";

const nothingHidden: ReadonlySet<string> = new Set();

// Which cards a record page would show this viewer, for loading a page's data
// before it opens: the code's own cards by id, and the cards an Admin added or
// edited, which load rows of their own.
export function usePageCards(pageKey: string, record: NonNullable<PageLayout["record"]>, hiddenHere = nothingHidden) {
  const { actor } = usePermissions();
  const layout = usePageLayout(pageKey, [], record);
  const role = actor ? roleKeyOf(actor) : undefined;
  const blocks = layout.doc?.blocks ?? [];
  const shows = (block: LayoutBlock) => blockShown(block) && !hiddenHere.has(block.id)
    && recordMeets(record, block.showWhen, actor) && blockVisible(pageKey, block, role);
  const cards = blocks.filter(shows).flatMap((block): { id: string; card: CardConfig }[] => {
    const card = block.kind === "card" ? block.card : block.kind === "builtin" && block.data ? builtinCard(pageKey, block.id, block.data) : null;
    return card ? [{ id: block.id, card }] : [];
  });
  return {
    layout,
    ready: queryClient.getQueryState(layoutQueryKey(pageKey))?.data !== undefined,
    cards,
    has: (id: string) => {
      const block = blocks.find((each) => each.id === id);
      return block ? shows(block) && !cards.some((card) => card.id === id) : !hiddenHere.has(id);
    },
  };
}
