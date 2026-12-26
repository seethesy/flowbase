import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { clsx } from "clsx";
import { ChevronDown, Trash2, X, type LucideIcon } from "lucide-react";
import { Plural, T } from "../../app/copy";
import { OWN_SOUND } from "../../app/sounds";
import { FloatingPopover } from "../../app/live-edit/floating-popover";
import { Dropdown, portalHost, type DropdownOption } from "../ui/Dropdown";
import { useRovingFocus } from "./roving-focus";
import "../../features/home/action-bar.css";
import "./selection-bar.css";

// The selection bar: a dark pill, the action bar's look, floating at the top
// centre of the page while rows are selected. It takes no room, so the table
// under it never moves, and it stays in view while the page scrolls. It holds
// the count, the table's own actions (`children`), Delete where the table has
// one, and Clear Selection. Tables get it from useTableSelection; a screen with
// its own check boxes (Photos, Content) renders it itself. A table in a dialog has
// its bar in the dialog, at its top, where the dialog lets it be used.
//
// Render it while nothing is selected too (count 0): its live region has to be
// on the page before the count changes for a screen reader to announce it.

// One bar at a time: selecting in another table on the page clears the first.
let openBar: { clear: () => void } | null = null;

// Popovers and lists open clear of the pill's edge.
const MENU_GAP = 12;
const LONG_PRESS_MS = 500;

export function SelectionBar({ count, label, onClear, onDelete, busy = false, error, home, children }: {
  count: number;
  // The toolbar's name, e.g. "Selected rows".
  label: string;
  onClear: () => void;
  onDelete?: () => void;
  busy?: boolean;
  error?: string;
  // Takes the focus when the bar goes away with the focus in it.
  home?: RefObject<HTMLElement | null>;
  // SelectionAction, SelectionDropdown and SelectionMenu.
  children?: ReactNode;
}) {
  const shown = count > 0;
  // Silent until something is selected; then a cleared selection is said too.
  const [spoken, setSpoken] = useState(shown);
  if (shown && !spoken) setSpoken(true);
  const wasShown = useRef(shown);
  useLayoutEffect(() => {
    if (wasShown.current && !shown && (!document.activeElement || document.activeElement === document.body))
      home?.current?.focus({ preventScroll: true });
    wasShown.current = shown;
  }, [shown, home]);
  const place = useRef<HTMLSpanElement>(null);
  const own = useRef({ clear: onClear });
  own.current.clear = onClear;
  useEffect(() => {
    if (!shown) return;
    const bar = own.current;
    if (openBar && openBar !== bar) openBar.clear();
    openBar = bar;
    return () => {
      if (openBar === bar) openBar = null;
    };
  }, [shown]);
  const host = portalHost(place.current);
  const inDialog = host !== document.body;
  return (
    <>
      <span ref={place} className="sr-only" aria-live="polite">
        {spoken && <Plural id="shared.table-selection.selected" count={count} one="{count} selected" other="{count} selected" />}
      </span>
      {shown && createPortal(
        <Bar {...{ count, label, onClear, onDelete, busy, error, inDialog }}>{children}</Bar>,
        // On a page: outside its own box, which the live editor scales, and inside
        // the shell, which knows the sidebar's width.
        inDialog ? host : document.querySelector(".app-shell") ?? host,
      )}
    </>
  );
}

function Bar({ count, label, onClear, onDelete, busy, error, inDialog, children }: {
  count: number;
  label: string;
  onClear: () => void;
  onDelete?: () => void;
  busy: boolean;
  error?: string;
  inDialog: boolean;
  children?: ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const roving = useRovingFocus(toolbar);
  const longPress = useLongPressLabels(toolbar);
  // The labels give way to icons when they don't all fit.
  const fit = () => {
    const bar = toolbar.current;
    if (!bar) return;
    bar.removeAttribute("data-compact");
    const end = bar.getBoundingClientRect().right - parseFloat(getComputedStyle(bar).paddingRight);
    if (bar.lastElementChild!.getBoundingClientRect().right > end) bar.setAttribute("data-compact", "");
  };
  useLayoutEffect(fit);
  useEffect(() => {
    if (!host.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fit);
    observer.observe(host.current);
    return () => observer.disconnect();
  }, []);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // An open menu's keys are its own, wherever it is drawn.
    const target = event.target as HTMLElement;
    if (event.defaultPrevented || !toolbar.current?.contains(target) || target.getAttribute("aria-expanded") === "true") return;
    if (event.key === "Escape") {
      event.stopPropagation();
      onClear();
      return;
    }
    roving.onKeyDown(event);
  };
  return (
    <div ref={host} className={clsx("selection-bar-host", inDialog && "selection-bar-host--dialog")}>
      <div ref={toolbar} className="action-bar selection-bar" role="toolbar" aria-label={label} aria-orientation="horizontal" aria-busy={busy || undefined}
        onKeyDown={onKeyDown} onFocus={roving.onFocus} {...longPress}>
        <span className="selection-bar__count">
          <span className="selection-bar__badge">{count}</span>{" "}
          <span className="selection-bar__word"><T id="shared.selection-bar.selected">Selected</T></span>
        </span>
        <span className="action-bar__divider" aria-hidden="true" />
        {children && <div className="selection-bar__actions">{children}</div>}
        {children && onDelete && <span className="action-bar__divider" aria-hidden="true" />}
        {onDelete && (
          <button type="button" data-bar-button="" {...{ [OWN_SOUND]: "" }} className="action-bar__button selection-bar__danger" disabled={busy} onClick={onDelete}>
            <Trash2 size={15} aria-hidden="true" />
            <span className="selection-bar__label"><T id="shared.table-selection.delete">Delete</T></span>
          </button>
        )}
        <button type="button" data-bar-button="" data-edit-chrome="" className="action-bar__button selection-bar__clear" onClick={onClear}>
          <X size={16} aria-hidden="true" />
          <span className="selection-bar__label selection-bar__label--tip"><T id="shared.selection-bar.clear">Clear Selection</T></span>
        </button>
      </div>
      {error && <p role="alert" className="selection-bar__error">{error}</p>}
    </div>
  );
}

// On a touch screen a long press on an icon shows its name and doesn't press it.
function useLongPressLabels(toolbar: RefObject<HTMLElement | null>) {
  const timer = useRef<number | undefined>(undefined);
  const held = useRef(false);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const end = () => {
    window.clearTimeout(timer.current);
    if (held.current) timer.current = window.setTimeout(hide, 1500);
  };
  const hide = () => {
    for (const button of toolbar.current?.querySelectorAll("[data-show-label]") ?? []) button.removeAttribute("data-show-label");
  };
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      held.current = false;
      const button = (event.target as Element).closest("[data-bar-button]");
      if (event.pointerType !== "touch" || !button || !toolbar.current?.contains(button)) return;
      window.clearTimeout(timer.current);
      hide();
      timer.current = window.setTimeout(() => {
        held.current = true;
        button.setAttribute("data-show-label", "");
      }, LONG_PRESS_MS);
    },
    onPointerUp: end,
    onPointerCancel: end,
    onPointerLeave: end,
    onContextMenu: (event: MouseEvent) => {
      if (held.current) event.preventDefault();
    },
    onClickCapture: (event: MouseEvent) => {
      if (!held.current) return;
      held.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
  };
}

// One of the bar's actions: an icon and its Start Case label.
export function SelectionAction({ icon: Icon, children, ...button }: { icon: LucideIcon; children: ReactNode } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "className">) {
  return (
    <button type="button" data-bar-button="" className="action-bar__button" {...button}>
      <Icon size={15} aria-hidden="true" />
      <span className="selection-bar__label">{children}</span>
    </button>
  );
}

// An action that applies one choice from a list (Status, Change Role).
export function SelectionDropdown({ icon: Icon, label, options, searchable, disabled, onChoose }: {
  icon: LucideIcon;
  label: ReactNode;
  options: DropdownOption[];
  searchable?: boolean;
  disabled?: boolean;
  onChoose: (value: string) => void;
}) {
  const id = useId();
  return (
    <Dropdown variant="bar" className="action-bar__button" value="" aria-labelledby={id} options={options} searchable={searchable} disabled={disabled}
      summary={<><Icon size={15} aria-hidden="true" /><span id={id} className="selection-bar__label">{label}</span></>}
      onValueChange={(value) => value && onChoose(value)} />
  );
}

// An action with a panel of its own (a name to type, people to tick) under the bar.
export function SelectionMenu({ icon: Icon, label, name, disabled, className = "", children }: {
  icon: LucideIcon;
  label: ReactNode;
  // The panel's name for a screen reader.
  name: string;
  disabled?: boolean;
  className?: string;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <span className="selection-bar__menu">
      <button type="button" data-bar-button="" className="action-bar__button" aria-haspopup="dialog" aria-expanded={open} disabled={disabled} onClick={() => setOpen(!open)}>
        <Icon size={15} aria-hidden="true" />
        <span className="selection-bar__label">{label}</span>
        <ChevronDown size={13} aria-hidden="true" className="selection-bar__caret" />
      </button>
      {open && (
        <FloatingPopover className={`selection-panel ${className}`} label={name} gap={MENU_GAP} onClose={close}>
          {children(close)}
        </FloatingPopover>
      )}
    </span>
  );
}
