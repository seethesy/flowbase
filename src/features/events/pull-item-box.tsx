import { useCallback, useEffect, useId, useState, type RefObject } from "react";
import { clsx } from "clsx";
import { pullItemSuggestions } from "../../../shared/pull-list";
import { joined, T, useCopy } from "../../app/copy";
import { SuggestionList } from "../common/suggestion-list";
import { subtypeLabel } from "../inventory/inventory-labels";

export type PullItemOption = { id: string; name: string; kind: string; subtype: string | null; totalQuantity: number };

// About eight rows, then the list scrolls.
const LIST_HEIGHT = 262;

// The add row's Item Name: a box that lists the Inventory items as soon as it
// has the focus and searches them by name and subtype while you type. The arrow
// keys move the highlight, Enter or a click picks, Escape closes. The last row
// adds what was typed as a line without an item, and so does Enter with nothing
// highlighted (it submits the row).
export function PullItemBox({ box, inventory, name, item, onType, onPick, onAddTyped }: {
  box: RefObject<HTMLInputElement | null>;
  inventory: readonly PullItemOption[];
  name: string;
  item: PullItemOption | null;
  // Changing the text unlinks a picked item.
  onType: (name: string) => void;
  onPick: (item: PullItemOption) => void;
  onAddTyped: () => void;
}) {
  const placeholder = useCopy("event-pull-list.add.item.placeholder", "Item Name");
  const listId = useId();
  const [open, setOpen] = useState(false);
  // "first" is the best match, also when the Inventory loads after the typing.
  const [highlight, setHighlight] = useState<number | "first">(-1);
  // A picked item's box lists everything again.
  const typed = item ? "" : name.trim();
  const found = open ? pullItemSuggestions(inventory, typed) : [];
  const addsTyped = typed !== "" && !found.some((each) => each.name.toLowerCase() === typed.toLowerCase());
  const rows = found.length + (open && addsTyped ? 1 : 0);
  const wanted = highlight !== "first" ? highlight : typed && found.length ? 0 : -1;
  const active = wanted < rows ? wanted : -1;
  const close = useCallback(() => {
    setOpen(false);
    setHighlight(-1);
  }, []);
  const choose = (index: number) => {
    close();
    if (index < found.length) onPick(found[index]);
    else onAddTyped();
  };
  useEffect(() => {
    if (active >= 0) document.getElementById(`${listId}-${active}`)?.scrollIntoView?.({ block: "nearest" });
  }, [active, listId]);
  const option = (index: number) => ({
    id: `${listId}-${index}`,
    role: "option",
    "aria-selected": index === active,
    className: clsx("fb-select-option", index === active && "is-active"),
    onPointerMove: () => setHighlight(index),
    onClick: () => choose(index),
  });
  return (
    <span className="pull-add-item">
      <input
        ref={box}
        role="combobox"
        aria-label="Item Name"
        aria-autocomplete="list"
        aria-expanded={rows > 0}
        aria-controls={rows > 0 ? listId : undefined}
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        maxLength={200}
        placeholder={placeholder} data-copy-id="event-pull-list.add.item.placeholder"
        value={name}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={close}
        onChange={(event) => {
          onType(event.target.value);
          setOpen(true);
          setHighlight("first");
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (!open) return setOpen(true);
            if (!rows) return;
            const down = event.key === "ArrowDown";
            setHighlight(down ? (active + 1) % rows : active <= 0 ? rows - 1 : active - 1);
          } else if (event.key === "Enter" && active >= 0) {
            event.preventDefault();
            choose(active);
          }
        }}
      />
      {rows > 0 && (
        <SuggestionList box={box} id={listId} label="Inventory Items" className="pull-suggestions" maxHeight={LIST_HEIGHT} onClose={close}>
          {found.map((each, index) => (
            <div key={each.id} {...option(index)}>
              <span>{each.name}</span>
              <small>
                {joined([subtypeLabel(each.subtype), <T key="on-hand" id="event-preparation.pull-add-row.on-hand" values={{ count: each.totalQuantity }}>{"{count} on hand"}</T>])}
              </small>
            </div>
          ))}
          {addsTyped && (
            <div {...option(found.length)}>
              <span><T id="event-pull-list.add.typed" values={{ name: typed }}>{'Add "{name}" as a line without an item'}</T></span>
            </div>
          )}
        </SuggestionList>
      )}
    </span>
  );
}
