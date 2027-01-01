import { useEffect, useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { Button } from "../ui/button";
import { HintTip } from "./add-form";
import { discardChanges, ignoreActionBar } from "./dialog";
import "./detail-drawer.css";

// A form's centered card sizes. md (560px) for most forms, lg
// (760px) for forms with two columns or tables, xl (960px) for imports with a
// drop zone and a review table.
export type FormCardSize = "md" | "lg" | "xl";

// A side drawer (record previews opened from a table row), or with `card` a
// form's centered card: the same head, scrolling body and pinned
// footer, centered over the dimmed page, at most 90% of the window high, and
// the whole screen on a phone. Esc, the ✕ and a click on the dimmed page close
// either; a card that was typed in asks first ("Discard your unsaved
// changes?"). Submitting its form counts as saved; `failed` (the save's error)
// makes the card ask again. Cancel and a successful save close at once.
// With `sheet` it is a phone sheet: "bottom" rises from the bottom
// of the screen with a grip in place of the ✕ (a swipe down on its head closes
// it, as Esc does), or both with `closeButton`; "full" takes the whole screen.
export function DetailDrawer({
  open,
  onClose,
  title,
  description,
  children,
  wide = false,
  footer,
  card,
  failed,
  sheet,
  closeButton = sheet !== "bottom",
  titleHint,
  unsaved = false,
  holdsWork,
  returnFocus,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  // A note behind ⓘ beside the title (an add form has no line under it).
  titleHint?: ReactNode;
  children: ReactNode;
  wide?: boolean;
  // The drawer's own footer (Cancel, then the primary button on the
  // right), pinned under the scrolling body.
  footer?: ReactNode;
  card?: FormCardSize;
  failed?: ReactNode;
  sheet?: "bottom" | "full";
  // The ✕ in the head: every kind has it but a bottom sheet, which may ask.
  closeButton?: boolean;
  // The card holds work typing alone doesn't show (rows made by a paste).
  unsaved?: boolean;
  // Whether the card holds work that closing would lose, when the screen knows:
  // typing alone then doesn't count (a search, a quantity already added).
  holdsWork?: boolean;
  // Where the keyboard goes on closing, when it isn't back to what opened it.
  returnFocus?: () => HTMLElement | null | undefined;
}) {
  const previousFocus = useRef<HTMLElement | null>(
    document.activeElement as HTMLElement,
  );
  const content = useRef<HTMLDivElement>(null);
  const swipe = useRef<{ pointer: number; from: number; by: number } | null>(null);
  const dirty = useRef(false);
  const dirtyAtSubmit = useRef(false);
  const asking = useRef(false);
  useEffect(() => {
    if (failed && dirtyAtSubmit.current) dirty.current = true;
  }, [failed]);
  const requestClose = () => {
    if (!card || !(holdsWork ?? (dirty.current || unsaved))) return onClose();
    if (asking.current) return;
    asking.current = true;
    void discardChanges().then((discard) => {
      asking.current = false;
      if (discard) onClose();
    });
  };
  const typed = () => { dirty.current = true; };
  // A bottom sheet follows a finger dragging its head down, and closes when
  // let go far enough down; otherwise it springs back.
  const follow = (by: number) => { if (content.current) content.current.style.transform = by ? `translateY(${by}px)` : ""; };
  const swipeDown = sheet === "bottom" ? {
    onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      swipe.current = { pointer: event.pointerId, from: event.clientY, by: 0 };
      event.currentTarget.setPointerCapture?.(event.pointerId);
    },
    onPointerMove: (event: ReactPointerEvent<HTMLDivElement>) => {
      const drag = swipe.current;
      if (!drag || drag.pointer !== event.pointerId) return;
      drag.by = Math.max(0, event.clientY - drag.from);
      follow(drag.by);
    },
    onPointerUp: () => {
      const by = swipe.current?.by ?? 0;
      swipe.current = null;
      follow(0);
      if (by > 72) requestClose();
    },
    onPointerCancel: () => { swipe.current = null; follow(0); },
  } : {};
  const kind = sheet ? `drawer drawer-sheet drawer-sheet--${sheet}` : card ? `drawer form-card form-card-${card}` : `drawer ${wide ? "wide" : ""}`;
  return (
    <Dialog.Root open={open} onOpenChange={(v) => !v && requestClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className={card ? "dialog-overlay form-card-scrim" : "dialog-overlay"} />
        <Dialog.Content
          ref={content}
          onOpenAutoFocus={(event) => {
            // React autoFocus fields may focus before Radix emits this event.
            // Retain the render-time opener when focus is already in the drawer.
            if (
              !(event.target as HTMLElement).contains(document.activeElement)
            ) {
              previousFocus.current = document.activeElement as HTMLElement;
            }
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            (returnFocus?.() ?? previousFocus.current)?.focus();
          }}
          onInteractOutside={ignoreActionBar}
          className={kind}
          {...(card ? {
            onInput: typed,
            onChange: typed,
            onSubmit: () => { dirtyAtSubmit.current = dirty.current; dirty.current = false; },
          } : {})}
          // A drawer that passes no description shows none.
          {...(description ? {} : { "aria-describedby": undefined })}
        >
          <div className="drawer-head" {...swipeDown}>
            {sheet === "bottom" && <span className="drawer-sheet-grip" aria-hidden="true" />}
            <div>
              {titleHint
                ? <div className="drawer-title"><Dialog.Title>{title}</Dialog.Title><HintTip field={title}>{titleHint}</HintTip></div>
                : <Dialog.Title>{title}</Dialog.Title>}
              {description && <Dialog.Description>{description}</Dialog.Description>}
            </div>
            {closeButton && (
              // Not the start of a swipe on the head it sits in.
              <Button variant="ghost" size="icon" className="drawer-close" aria-label="Close Dialog" onClick={requestClose}
                onPointerDown={(event) => event.stopPropagation()}>
                <X size={20} />
              </Button>
            )}
          </div>
          <div className="drawer-body">{children}</div>
          {footer && <div className="drawer-foot form-actions">{footer}</div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
