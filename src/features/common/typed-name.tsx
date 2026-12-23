import { useState } from "react";
import { T } from "../../app/copy";
import type { DropdownOption } from "../../components/ui/Dropdown";

// A picker of records that also takes a name with no record: what is typed in
// its search is offered as the last choice, unless a record is called that.
const TYPED = "typed:";

export const typedOption = (query: string, names: readonly string[]): DropdownOption[] => {
  const name = query.trim();
  if (!name || names.some((each) => each.trim().toLowerCase() === name.toLowerCase())) return [];
  return [{ value: `${TYPED}${name}`, label: <T id="record-boxes.use-name" values={{ name }}>{"Use “{name}”"}</T>, text: query, divider: true }];
};

export function useTypedName() {
  const [text, search] = useState("");
  return {
    text,
    search,
    // The name chosen, or null when a record (or none) was.
    typedIn: (value: string) => (value.startsWith(TYPED) ? value.slice(TYPED.length) : null),
  };
}
