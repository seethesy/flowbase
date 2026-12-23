import { Check } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { listName, sectionOf, type ListChoice } from "./list-registry";

// A list as a chip in its section's colour. `count` is how many values it
// offers; the chosen list carries a tick.
export function ListChip({ list, count, chosen = false }: { list: ListChoice; count?: number; chosen?: boolean }): ReactNode {
  const { text, fill } = sectionOf(list);
  return (
    <span className="list-chip" data-section={sectionOf(list).id}
      style={{ "--list-chip-text": `var(${text})`, "--list-chip-fill": `var(${fill})` } as CSSProperties}>
      {chosen && <Check size={13} aria-hidden="true" />}
      <span>{listName(list)}</span>
      {count !== undefined && <span className="list-chip__count">{count}</span>}
    </span>
  );
}
