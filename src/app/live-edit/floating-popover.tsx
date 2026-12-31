import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { portalHost } from "../../components/ui/Dropdown";

// A live-edit popover drawn above the page, so no card, table or
// grid block clips it and opening it never changes a card's height. It renders
// a zero-size marker where it is used and positions itself against the
// marker's parent: under it ("below", e.g. the Columns button) or inside its
// top-right corner ("top-right", e.g. a block's Style). It flips above, or
// shrinks to the viewport, when there isn't room, and scrolls inside itself
// when it is longer than the screen. Escape or a click outside closes it.
// Inside a dialog it is drawn in the dialog (portalHost), so it sits above
// the dialog and the dialog's focus trap and outside clicks count it as
// part of the dialog; elsewhere in <body>.

const GAP = 4;
const MARGIN = 8;

type Place = "below" | "top-right";
type Position = { left: number; top?: number; bottom?: number; maxHeight: number };

// Where the popover goes for an anchor box, its own size and the viewport.
// Exported for tests.
export function placePopover(
  anchor: { top: number; bottom: number; left: number; right: number },
  size: { width: number; height: number },
  viewport: { width: number; height: number },
  place: Place,
  gap = GAP,
): Position {
  const left = Math.max(
    MARGIN,
    Math.min(place === "below" ? anchor.left : anchor.right - MARGIN - size.width, viewport.width - MARGIN - size.width),
  );
  const start = place === "below" ? anchor.bottom + gap : anchor.top + 32;
  const below = viewport.height - MARGIN - start;
  const above = (place === "below" ? anchor.top - gap : anchor.top) - MARGIN;
  // Below when it fits there, or when there's at least as much room below.
  if (size.height <= below || below >= above) return { left, top: Math.max(MARGIN, start), maxHeight: Math.max(120, below) };
  return { left, bottom: viewport.height - (place === "below" ? anchor.top - gap : anchor.top), maxHeight: above };
}

export function FloatingPopover({
  className,
  label,
  place = "below",
  focus = "inside",
  gap,
  onClose,
  onClick,
  children,
}: {
  className: string;
  label: string;
  place?: Place;
  // "inside": focus moves into the popover once placed and goes back when it
  // closes. "keep": it stays where it is (a search box the popover
  // lists results under).
  focus?: "inside" | "keep";
  // The space between the marker's parent and the popover.
  gap?: number;
  onClose: () => void;
  onClick?: (event: MouseEvent) => void;
  children: ReactNode;
}) {
  const marker = useRef<HTMLSpanElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  // The popover element once drawn, kept after it is taken out of the page.
  const drawn = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState<Position | null>(null);
  // Where it is drawn, known once the marker is in the page.
  const [host, setHost] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    setHost(portalHost(marker.current?.parentElement ?? null));
  }, []);
  // Where focus was when it opened, read before anything inside it takes
  // focus.
  const [previous] = useState(() => (typeof document === "undefined" ? null : document.activeElement as HTMLElement | null));
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    const update = () => {
      const anchor = marker.current?.parentElement;
      const element = popover.current;
      if (!anchor || !element) return;
      // Measure at its natural height: the max-height last applied would cap it.
      const height = element.scrollHeight;
      setPosition(
        placePopover(
          anchor.getBoundingClientRect(),
          { width: element.offsetWidth, height },
          { width: window.innerWidth, height: window.innerHeight },
          place,
          gap,
        ),
      );
    };
    update();
    // Scrolling inside the popover moves nothing; the page scrolling does.
    const onScroll = (event: Event) => {
      if (!(event.target instanceof Node && popover.current?.contains(event.target))) update();
    };
    window.addEventListener("resize", update);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [place, gap, host]);

  useEffect(() => {
    // Focus goes back to where it was when the popover closes (it moves in
    // once the popover is placed, below).
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (popover.current?.contains(target) || marker.current?.parentElement?.contains(target)) return;
      // A dropdown list opened from inside the popover is drawn in its own portal.
      if (target instanceof Element && target.closest(".fb-select-list")) return;
      close.current();
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      const focused = document.activeElement;
      const element = drawn.current;
      if (focus === "inside" && previous?.isConnected && (!focused || focused === document.body || element?.contains(focused))) previous.focus({ preventScroll: true });
    };
  }, [previous, focus]);

  // Escape closes the popover alone. A dialog around it takes Escape on the
  // document, so inside one the popover takes it first, unless a dropdown list
  // of its own is open.
  useEffect(() => {
    if (!host) return;
    if (host === document.body) {
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        close.current();
      };
      document.addEventListener("keydown", onKeyDown);
      return () => document.removeEventListener("keydown", onKeyDown);
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || document.querySelector(".fb-select-list")) return;
      event.preventDefault();
      event.stopPropagation();
      close.current();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [host]);

  // Focus moves into the popover (it sits at the end of the page) once it is
  // placed: a hidden element can't take focus. A box marked data-autofocus
  // (search) gets it, else the popover itself.
  const placed = position !== null;
  useEffect(() => {
    const element = popover.current;
    if (!placed || !element || focus === "keep" || element.contains(document.activeElement)) return;
    (element.querySelector<HTMLElement>("[data-autofocus]") ?? element).focus({ preventScroll: true });
  }, [placed, focus]);

  const style: CSSProperties = position
    ? { position: "fixed", left: position.left, right: "auto", top: position.top ?? "auto", bottom: position.bottom ?? "auto", maxHeight: position.maxHeight }
    : { position: "fixed", left: 0, top: 0, right: "auto", visibility: "hidden" };
  return (
    <>
      <span ref={marker} hidden />
      {host && createPortal(
        <div ref={(element) => { popover.current = element; if (element) drawn.current = element; }} className={`${className} layout-floating-popover`} role="dialog" aria-label={label} tabIndex={-1} style={style} onClick={onClick}>
          {children}
        </div>,
        host,
      )}
    </>
  );
}
