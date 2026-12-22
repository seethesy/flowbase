import * as RadixDialog from "@radix-ui/react-dialog";
import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Maximize2, Minimize2 } from "lucide-react";
import { useBackState } from "../../app/back-state";
import { useCopy } from "../../app/copy";
import { Button } from "../../components/shared";

// A card that also shows as a large panel centred over the dimmed page, growing
// from its place on the page and shrinking back into it. The card's body is
// drawn once, into an element that moves between the page and the panel, so
// what is open and typed in it carries on as it was.

const MOVE_MS = 250;
const reduceMotion = () =>
  typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// The panel between the card's box on the page and its own. Its position and
// size move, never a transform: that would stretch the text and hold the
// menus opened in it.
function move(panel: HTMLElement, card: Element | null | undefined, way: "in" | "out") {
  if (!card || typeof panel.animate !== "function" || reduceMotion()) return null;
  const frame = (element: Element): Keyframe => {
    const box = element.getBoundingClientRect();
    return { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`, right: "auto", bottom: "auto", margin: "0px" };
  };
  const ends = [frame(card), frame(panel)];
  return panel.animate(way === "in" ? ends : ends.reverse(), {
    duration: MOVE_MS,
    easing: "ease-in-out",
    // The panel stays on the card until it goes.
    fill: way === "out" ? "forwards" : "none",
  });
}

export type CardExpansion = ReturnType<typeof useCardExpansion>;

// `name` keeps the large view open when the page is drawn again (the page
// editor opening, Back), as useBackState's does.
export function useCardExpansion(name: string) {
  const [expanded, setExpanded] = useBackState(name, false);
  const [moving, setMoving] = useState<"in" | "out" | null>(null);
  const [host] = useState(() => {
    const element = document.createElement("div");
    element.className = "expanding-body";
    return element;
  });
  // The body's place on the page, which keeps its height while it is away.
  const place = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const card = () => button.current?.closest("section");
  return {
    expanded, moving, host, place, height, button, panel, card,
    expand: () => {
      setHeight(place.current?.offsetHeight);
      setMoving("in");
      setExpanded(true);
    },
    collapse: () => {
      if (moving === "out") return;
      const closed = () => {
        setMoving(null);
        setExpanded(false);
      };
      const shrink = panel.current && move(panel.current, card(), "out");
      if (!shrink) return closed();
      setMoving("out");
      void shrink.finished.then(closed, closed);
    },
  };
}

export function ExpandButton({ expansion }: { expansion: CardExpansion }) {
  const label = useCopy("notes.card.expand", "Expand notes");
  return (
    <Button ref={expansion.button} variant="outline" size="icon" aria-label={label} title={label} aria-haspopup="dialog" onClick={expansion.expand}>
      <Maximize2 size={14} aria-hidden />
    </Button>
  );
}

// Where the body shows on the page.
export function CardPlace({ expansion: { expanded, height, host, place } }: { expansion: CardExpansion }) {
  useLayoutEffect(() => {
    if (!expanded) place.current?.append(host);
  }, [expanded, host, place]);
  return <div ref={place} style={expanded ? { minHeight: height } : undefined} />;
}

const TABBABLE = "a[href], button, input, select, textarea, [tabindex], [contenteditable=true]";
const canTab = (element: HTMLElement) => element.tabIndex >= 0 && !element.matches(":disabled");

// The card: its body, on the page or in the large panel, whose heading has
// `title` and `actions` beside Collapse. `over` shows on top of the page or
// the panel (an Undo toast).
export function ExpandingBody({ expansion, title, actions, over, children }: {
  expansion: CardExpansion; title: ReactNode; actions?: ReactNode; over?: ReactNode; children: ReactNode;
}) {
  const { expanded, moving, host, panel, button, collapse } = expansion;
  const label = useCopy("notes.card.collapse", "Collapse notes");
  const collapseButton = useRef<HTMLButtonElement>(null);
  // The body isn't inside the panel for React, so Tab on its last control is
  // brought round to the heading's first here.
  const wrapTab = (event: KeyboardEvent) => {
    if (event.key !== "Tab" || event.shiftKey || event.defaultPrevented || !panel.current?.contains(event.target as Node)) return;
    const stops = [...panel.current.querySelectorAll<HTMLElement>(TABBABLE)].filter(canTab);
    if (stops.at(-1) !== event.target) return;
    event.preventDefault();
    stops[0].focus();
  };
  return (<>
    {createPortal(<div className="expanding-body__content" onKeyDown={wrapTab}>{children}</div>, host)}
    {!expanded && over}
    <RadixDialog.Root open={expanded} onOpenChange={(open) => !open && collapse()}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="expanded-card-scrim" data-moving={moving ?? undefined} style={{ "--move-ms": `${MOVE_MS}ms` } as CSSProperties} />
        <RadixDialog.Content ref={panel} className="expanded-card" aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            collapseButton.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            button.current?.focus();
          }}
          // Escape in a title being typed or the link box is theirs.
          onEscapeKeyDown={(event) => {
            if (event.target instanceof Element && event.target.matches("[data-typing], .rich-text-link input")) event.preventDefault();
          }}
          // Only the dimmed page closes it: a press in the body, or on the
          // action bar, counts as outside for Radix.
          onInteractOutside={(event) => {
            if (!(event.target instanceof Element && event.target.matches(".expanded-card-scrim"))) event.preventDefault();
          }}>
          <div className="section-heading">
            <RadixDialog.Title>{title}</RadixDialog.Title>
            <span className="section-heading-actions">
              {actions}
              <Button ref={collapseButton} variant="outline" size="icon" aria-label={label} title={label} onClick={collapse}>
                <Minimize2 size={14} aria-hidden />
              </Button>
            </span>
          </div>
          <PanelPlace expansion={expansion} />
          {over}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  </>);
}

// Where the body shows in the panel, which grows once the body is in it.
function PanelPlace({ expansion }: { expansion: CardExpansion }) {
  const { host, moving, card } = expansion;
  const place = useRef<HTMLDivElement>(null);
  const opening = useRef({ grow: moving === "in", card });
  useLayoutEffect(() => {
    place.current?.append(host);
    const panel = place.current?.closest<HTMLElement>("[role=dialog]");
    if (panel && opening.current.grow) move(panel, opening.current.card(), "in");
    opening.current.grow = false;
  }, [host]);
  return <div ref={place} className="expanded-card__body" />;
}
