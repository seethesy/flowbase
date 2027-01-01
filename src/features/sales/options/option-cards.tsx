import { useEffect, useRef, type ReactNode } from "react";
import type { ProposalOption, ProposalOptions } from "../../../../shared/proposal-options";
import { joined, Plural, T } from "../../../app/copy";
import { useJustCreated } from "../../../components/shared/created";
import { amountText, changeText, changeTone } from "./options-view";

// The current version and every option as a row of cards with their totals. An
// option's card is the button that compares it; `menu` is its ⋯ menu.

const perGuest = (cents: number | null) =>
  cents !== null && <T id="proposal-options.card.per-guest" values={{ amount: amountText(cents) }}>{"{amount} a guest"}</T>;

export function OptionCards({ view, chosen, onChoose, menu }: {
  view: ProposalOptions;
  chosen: string | null;
  onChoose: (optionId: string) => void;
  menu: (option: ProposalOption) => ReactNode;
}) {
  const { current, options } = view;
  const row = useRef<HTMLDivElement>(null);
  // The chosen card is in sight where the row scrolls sideways.
  useEffect(() => {
    const [box, card] = [row.current, row.current?.querySelector<HTMLElement>("[data-chosen]")];
    if (!box || !card) return;
    const [left, right] = [card.offsetLeft - box.offsetLeft, card.offsetLeft - box.offsetLeft + card.offsetWidth];
    if (left < box.scrollLeft || right > box.scrollLeft + box.clientWidth) box.scrollLeft = left;
  }, [chosen]);
  return (
    <div ref={row} className="option-cards" role="group" aria-label="Options">
      {current && (
        <div className="option-card">
          <div className="option-card__body">
            <strong className="option-card__name"><T id="proposal-options.current" values={{ number: current.number }}>{"Current · v{number}"}</T></strong>
            <span className="option-card__total">{amountText(current.totalCents)}</span>
            <small>{perGuest(current.perGuestCents)}</small>
          </div>
        </div>
      )}
      {options.map((option) => (
        <OptionCard key={option.id} option={option} guests={option.guestCount === current?.guestCount ? null : option.guestCount}
          chosen={option.id === chosen} onChoose={() => onChoose(option.id)} menu={menu(option)} />
      ))}
    </div>
  );
}

// `guests`: its guest count, where it isn't the current version's.
function OptionCard({ option, guests, chosen, onChoose, menu }: { option: ProposalOption; guests: number | null; chosen: boolean; onChoose: () => void; menu: ReactNode }) {
  const fresh = useJustCreated().has(option.id);
  const { changeCents } = option;
  return (
    <div className={fresh ? "option-card created-glow" : "option-card"} data-chosen={chosen || undefined}>
      <button type="button" className="option-card__body" aria-pressed={chosen} onClick={onChoose}>
        <strong className="option-card__name">{option.name}</strong>
        <span className="option-card__total">{amountText(option.totalCents)}</span>
        <small data-change={changeTone(changeCents)}>
          {joined([
            changeCents !== null && (changeCents === 0 ? <T id="proposal-options.no-change">No change</T> : changeText(changeCents)),
            perGuest(option.perGuestCents),
            guests !== null && <Plural id="proposal-options.guests" count={guests} one="{count} guest" other="{count} guests" />,
          ])}
        </small>
        {option.applied?.unchanged && <small><T id="proposal-options.applied" values={{ number: option.applied.number }}>{"Applied to v{number}"}</T></small>}
      </button>
      {menu}
    </div>
  );
}
