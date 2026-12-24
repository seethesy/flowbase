import { useEffect, useState } from "react";
import { Button } from "../../components/ui/button";
import { partKinds, type PartKind } from "../../../shared/layout-editability";
import { elementKinds, elementName, isCopyKey, type ElementKind } from "./element-kinds";
import { useCrmName } from "../crm-name";

// A built-in card's Content tab: what the card does is set
// by Flowbase, and every part of it that the Admin can select (its heading,
// its buttons, its hint, lists and tables) is listed here. Choosing one
// selects it on the page, where its toolbar renames, restyles, moves, hides or
// deletes it. Parts are read from the card as drawn, so the list follows what
// the card shows now.

type Part = { key: string; name: string; element: HTMLElement };

function partsOf(blockId: string): Part[] {
  const block = document.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(blockId)}"]`);
  if (!block) return [];
  const seen = new Set<string>();
  return [...block.querySelectorAll<HTMLElement>("[data-selectable]")].flatMap((element) => {
    const key = element.dataset.selectable ?? "";
    // A part repeated on every row (a list's Restore) is listed once.
    if (!key || seen.has(key)) return [];
    seen.add(key);
    // Its name in words; one that is missing or a wording key falls
    // back to the part's kind ("Button", "Table"), never the key.
    const kind = element.dataset.selectableKind as ElementKind | undefined;
    const label = element.getAttribute("aria-label") ?? "";
    const name = kind && kind in elementKinds ? elementName(kind, label) : label && !isCopyKey(label) ? label : "Part";
    return [{ key, name, element }];
  });
}

export function CardPartsList({ blockId, name, kind }: { blockId: string; name: string; kind: PartKind }) {
  const crmName = useCrmName();
  const [parts, setParts] = useState<Part[]>(() => partsOf(blockId));
  useEffect(() => {
    const block = document.querySelector(`[data-block-id="${CSS.escape(blockId)}"]`);
    const refresh = () => setParts((current) => {
      const next = partsOf(blockId);
      return next.length === current.length && next.every((part, index) => part.key === current[index].key && part.name === current[index].name) ? current : next;
    });
    refresh();
    if (!block) return;
    const observer = new MutationObserver(refresh);
    observer.observe(block, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-label", "data-selectable"] });
    return () => observer.disconnect();
  }, [blockId]);
  return (
    <div className="layout-card-parts">
      <p className="muted">What {name} does is set by {crmName}. {partKinds[kind]}</p>
      <h4 className="layout-inspector-subhead">Parts</h4>
      {parts.length ? (
        <ul className="layout-parts-list" aria-label={`${name} parts`}>
          {parts.map((part) => (
            <li key={part.key}>
              <Button variant="outline" onClick={() => {
                part.element.scrollIntoView({ block: "nearest" });
                part.element.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
              }}>
                {part.name}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Its words are renamed where they show on the card.</p>
      )}
      <p className="muted">Select a part to rename, restyle, move it within the card, hide or delete it. Deleted parts come back from the Deleted panel.</p>
    </div>
  );
}
