import type { CSSProperties } from "react";
import type { CardGroup } from "./card-groups";
import { CardCarousel, type CarouselCard } from "./card-carousel";

// A page's cards on a phone: its groups one under another, each a carousel or
// a part that stays plainly on the page.
export function PageCards({ pageKey, groups, cards, gap }: { pageKey: string; groups: readonly CardGroup[]; cards: readonly CarouselCard[]; gap: number }) {
  const card = (id: string) => cards.find((each) => each.id === id)!;
  const carousels = groups.filter((group) => group.kind === "cards");
  const swiped = carousels.filter((group) => group.ids.length > 1);
  return (
    <div className="page-grid page-cards" data-page-layout={pageKey} data-page-defaults={pageKey} style={{ rowGap: gap, "--page-gap": `${gap}px` } as CSSProperties}>
      {groups.map((group) =>
        group.kind === "plain" ? card(group.id).node : (
          <CardCarousel key={`cards-${carousels.indexOf(group)}`} pageKey={pageKey} cards={group.ids.map(card)}
            place={swiped.indexOf(group) + 1} places={swiped.length} />
        ))}
    </div>
  );
}
