import { useEffect, useState } from "react";
import { copyDefaults } from "../copy";
import { WordingField } from "./copy-editor";
import { InspectorCheck } from "./inspector-tabs";

// A built-in card's Content tab starts with Title and Show header,
// like an organizer's. Its title is the words of the heading the page draws,
// so Title edits that heading's own wording key (staged and saved with the
// page like any wording, so translations and Use original keep working); no
// new storage. A card whose heading was deleted, or that has none, shows no
// Title. Edit chrome, so its wording isn't wrapped in <T>.

type Heading = { id: string; defaultText: string };

// The wording key of the card's own heading: the first heading inside its
// frame on the canvas (in a card heading's selectable wrapper).
export function blockHeadingCopy(frame: Element | null): Heading | null {
  const words = frame?.querySelector<HTMLElement>(".layout-header :is(h1, h2, h3, [role='heading']) [data-copy-id]");
  const id = words?.dataset.copyId;
  return id ? { id, defaultText: copyDefaults.get(id) ?? words.textContent ?? "" } : null;
}

export function BuiltinTitle({ gridKey, blockId, shown, onShown }: { gridKey: string; blockId: string; shown: boolean; onShown: (shown: boolean) => void }) {
  const [heading, setHeading] = useState<Heading | null>(null);
  // The canvas draws the heading; read it after each render (it may load later).
  useEffect(() => {
    const frame = document.querySelector(`[data-grid-key="${CSS.escape(gridKey)}"][data-block-id="${CSS.escape(blockId)}"]`);
    const next = blockHeadingCopy(frame);
    setHeading((current) => (current?.id === next?.id ? current : next));
  });
  if (!heading) return null;
  return (
    <div className="layout-card-heading">
      <WordingField key={heading.id} id={heading.id} defaultText={heading.defaultText} label="Title" />
      <InspectorCheck label="Show header" checked={shown} onChange={onShown} />
    </div>
  );
}
