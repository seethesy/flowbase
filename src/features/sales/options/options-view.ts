import type { QueryKey } from "@tanstack/react-query";
import { money } from "../../../../shared/proposal-pricing";
import type { ProposalOptions } from "../../../../shared/proposal-options";
import { showSaved } from "../../../app/saved-value";

// The Compare Options page's data is loaded once for each option it compares;
// null is the page opened without one, which compares the first.
export const optionsKey = (proposalId: string, optionId: string | null): QueryKey => ["proposal-options", proposalId, optionId];

// What a change of an option answered: the whole page, comparing one option. The
// others' copies take its options and totals and keep their own comparison until
// they are opened, when they load again.
export function showOptions(view: ProposalOptions) {
  const { comparison, ...rest } = view;
  const first = view.options.at(0)?.id;
  for (const asked of [null, ...view.options.map((option) => option.id)]) {
    const key = optionsKey(view.proposalId, asked);
    if ((asked ?? first) === comparison?.optionId) showSaved(key, view);
    else showSaved(key, (loaded: ProposalOptions | undefined) => loaded && { ...loaded, ...rest }, { loadsAgain: true });
  }
}

// An amount with a real minus sign, as a discount has it.
export const amountText = (cents: number) => `${cents < 0 ? "−" : ""}${money(Math.abs(cents))}`;
// A difference, always with its sign.
export const changeText = (cents: number) => `${cents > 0 ? "+" : ""}${amountText(cents)}`;
export const changeTone = (cents: number | null) => (cents === null || cents === 0 ? undefined : cents > 0 ? "higher" : "lower");
