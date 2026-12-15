import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { T, useCopy } from "../copy";
import { usePageLayoutContext } from "./layout-context";

// A card without its own heading had an editable line reading
// "Heading". It is retired: a block shows that line only where the Admin
// renamed it (a saved wording for its key), as a real heading keeping its key;
// an unrenamed placeholder shows nothing. A renamed one is deleted like any
// other text (LayoutDoc.texts) and restored from the Deleted panel.

const OWN_HEADING = "h1, h2, h3, h4, [role='heading']:not(.block-heading)";

export const blockHeadingKey = (pageKey: string, blockId: string) =>
  `layout.block-heading.${pageKey.replace(/[^a-z0-9-]+/gi, "-")}.${blockId}`;

export const PLACEHOLDER_HEADING = "Heading";

export function BlockHeading({ blockId, children }: { blockId: string; children: ReactNode }) {
  const layout = usePageLayoutContext();
  const pageKey = layout?.pageKey ?? null;
  const key = blockHeadingKey(pageKey ?? "page", blockId);
  const gone = layout?.doc?.texts?.[key];
  const renamed = useCopy(key, PLACEHOLDER_HEADING) !== PLACEHOLDER_HEADING && !(gone && (gone.deleted || gone.removed));
  const ref = useRef<HTMLDivElement>(null);
  // Unknown until the content has rendered once, so a card that has its own
  // heading never flashes a second one.
  const [needed, setNeeded] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const check = () => {
      const own = [...element.querySelectorAll(OWN_HEADING)].some((node) => !node.classList.contains("block-heading"));
      setNeeded(!own);
    };
    check();
    if (typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(check);
    observer.observe(element, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [renamed]);
  if (!pageKey || !renamed) return <>{children}</>;
  return (
    <div ref={ref} className="block-heading-wrap">
      {needed && (
        <h2 className="block-heading">
          <T id={key}>{PLACEHOLDER_HEADING}</T>
        </h2>
      )}
      {children}
    </div>
  );
}
