import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Info, X } from "lucide-react";
import { Plural, T, useCopy } from "../../app/copy";
import { useErrorSound } from "../../app/sounds";
import { nodeText, portalHost } from "../ui/Dropdown";
import { InsideRecordLink, RecordBubble, type RecordKind } from "./record-bubble";
import { useJustCreated } from "./created";
import "./add-form.css";

// The pieces every add form ("New <record>", main button "Create <record>")
// is built from: a tinted Required box with a "Required" tag beside each
// required field's label, an Optional group under it, a field's hint behind a
// small ⓘ beside its label, chosen records and people as bubbles, nothing red
// before the first press of the main button, then a message under each missing
// field, a banner at the top and focus on the first missing field. FormDrawer's
// `add` turns them on; edit forms keep hints as text. A Company Settings card's
// form (settings-form.tsx) takes the ⓘ hints alone.

const InAddForm = createContext(false);
export function AddFormScope({ children }: { children: ReactNode }) {
  return <InAddForm.Provider value>{children}</InAddForm.Provider>;
}
export const useInAddForm = () => useContext(InAddForm);

// A field's hint behind ⓘ: shown on hover and on keyboard focus, read
// by a screen reader as the button's description, closed by Escape (which
// then leaves the form open).
// The open tip is drawn over the page (in the dialog around it, else in
// <body>), so a dialog's scrolling body never cuts it off: under the ⓘ, or
// above it when there is no room below, and inside the window.
const TIP_GAP = 6;
const TIP_MARGIN = 8;
export function placeHint(
  anchor: { top: number; bottom: number; left: number },
  size: { width: number; height: number },
  viewport: { width: number; height: number },
): { left: number; top: number } {
  const left = Math.max(TIP_MARGIN, Math.min(anchor.left - 8, viewport.width - TIP_MARGIN - size.width));
  const below = viewport.height - TIP_MARGIN - (anchor.bottom + TIP_GAP);
  const above = anchor.top - TIP_GAP - TIP_MARGIN;
  if (size.height <= below || below >= above) return { left, top: anchor.bottom + TIP_GAP };
  return { left, top: Math.max(TIP_MARGIN, anchor.top - TIP_GAP - size.height) };
}

// The tip itself, for whatever shows it: `anchor` is the element it hangs under
// and `press` its events, `hover` the events of the element that shows it to a
// mouse, `id` what describes that element or another control (aria-describedby),
// and `tip` goes beside it, in the page for screen readers while closed. It
// stays while the mouse is over it or the anchor was focused or pressed: after a
// tap, browsers may report the mouse leaving. A press anywhere else closes it.
export function useHintTip<E extends HTMLElement>(children: ReactNode) {
  const id = useId();
  const [hovered, setHovered] = useState(false);
  const [held, setHeld] = useState(false);
  const open = hovered || held;
  const anchor = useRef<E>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (!open) { setPosition(null); return; }
    const update = () => {
      if (!anchor.current || !tip.current) return;
      setPosition(placeHint(anchor.current.getBoundingClientRect(),
        { width: tip.current.offsetWidth, height: tip.current.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight }));
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open]);
  // A dialog around the tip listens for Escape in the capture phase on the
  // document, so the open tip takes it first, on the window.
  useEffect(() => {
    if (!open) return;
    const close = () => { setHovered(false); setHeld(false); };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    const elsewhere = (event: PointerEvent) => {
      if (!anchor.current?.contains(event.target as Node)) close();
    };
    window.addEventListener("keydown", escape, true);
    window.addEventListener("pointerdown", elsewhere, true);
    return () => {
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("pointerdown", elsewhere, true);
    };
  }, [open]);
  const tipStyle: CSSProperties = position ? { left: position.left, top: position.top } : { left: 0, top: 0, visibility: "hidden" };
  const hold = () => setHeld(true);
  return {
    id,
    anchor,
    hover: { onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false) },
    press: { onFocus: hold, onBlur: () => setHeld(false), onClick: hold },
    tip: open
      ? createPortal(<span ref={tip} role="tooltip" id={id} className="hint-tip__text" data-open style={tipStyle}>{children}</span>,
        portalHost(anchor.current))
      : <span role="tooltip" id={id} className="hint-tip__text">{children}</span>,
  };
}

export function HintTip({ children, field, className }: { children: ReactNode; field?: ReactNode; className?: string }) {
  const { id, anchor, hover, press, tip } = useHintTip<HTMLButtonElement>(children);
  const label = useCopy("shared.add-form.hint-label", "About {field}", { field: nodeText(field) || "this field" });
  return (
    <span className={["hint-tip", className].filter(Boolean).join(" ")} {...hover}>
      <button ref={anchor} type="button" className="hint-tip__button" aria-label={label} aria-describedby={id} {...press}>
        <Info size={14} aria-hidden="true" />
      </button>
      {tip}
    </span>
  );
}

export function RequiredTag() {
  return <span className="add-form__tag"><T id="shared.add-form.required">Required</T></span>;
}

// The tinted Required box, and the Optional group under it (rarely used
// fields last).
export function RequiredGroup({ children }: { children: ReactNode }) {
  const id = useId();
  return (
    <section className="add-form__required" aria-labelledby={id}>
      <h3 className="add-form__group" id={id}><T id="shared.add-form.required-heading">Required</T></h3>
      {children}
    </section>
  );
}
export function OptionalGroup({ children }: { children: ReactNode }) {
  const id = useId();
  return (
    <section className="add-form__optional" aria-labelledby={id}>
      <h3 className="add-form__group" id={id}><T id="shared.add-form.optional-heading">Optional</T></h3>
      {children}
    </section>
  );
}

// One field of an add form: its label (a <label> for `htmlFor`), the
// Required tag, the ⓘ hint, the control, and its message once it shows.
export function AddField({ label, htmlFor, required, hint, error, errorId, className, children }: {
  label: ReactNode;
  htmlFor?: string;
  required?: boolean;
  hint?: ReactNode;
  // Shown under the control (the form decides when: after the first press).
  error?: ReactNode;
  errorId?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={["add-field", error ? "is-invalid" : "", className].filter(Boolean).join(" ")}>
      <span className="add-field__label">
        {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <span>{label}</span>}
        {required && <RequiredTag />}
        {hint && <HintTip field={label}>{hint}</HintTip>}
      </span>
      {children}
      {error && <p className="add-field__error" id={errorId}>{error}</p>}
    </div>
  );
}

// Which required fields are still empty, and whether the main button has
// been pressed (nothing is red before that).
export function useRequiredFields<K extends string>(filled: Record<K, boolean>) {
  const [tried, setTried] = useState(false);
  const missing = (Object.keys(filled) as K[]).filter((key) => !filled[key]);
  return {
    tried,
    missing,
    shows: (key: K) => tried && missing.includes(key),
    // The main button's press: true when every required field has a value.
    attempt: () => {
      setTried(true);
      return missing.length === 0;
    },
    reset: () => setTried(false),
  };
}

// The footer's left side: "Required fields filled", or after the first
// press how many are still empty.
export function RequiredStatus({ missing, tried }: { missing: number; tried: boolean }) {
  if (missing) return tried ? <span className="add-form__missing"><Plural id="shared.add-form.fill-in" count={missing} one="Fill in {count} required field" other="Fill in {count} required fields" /></span> : null;
  return <span className="add-form__filled"><T id="shared.add-form.all-filled">Required fields filled</T></span>;
}

// The banner at the top after a press with fields missing; `children`
// says which, in the form's own words.
export function MissingBanner({ count, children }: { count: number; children?: ReactNode }) {
  useErrorSound(count > 0);
  if (!count) return null;
  return (
    <div className="add-form__banner" role="alert">
      <strong><Plural id="shared.add-form.banner-count" count={count} one="{count} required field is empty." other="{count} required fields are empty." /></strong>
      {children && <>{" "}{children}</>}
    </div>
  );
}

// A chosen record or person in an add form: its bubble (the app's one
// look; it doesn't open the page, so the draft stays) and × to clear it.
export function PickedBubble({ kind, id, children, onRemove }: { kind: Exclude<RecordKind, "beo">; id: string; children: ReactNode; onRemove: () => void }) {
  const name = nodeText(children);
  const remove = useCopy("shared.add-form.remove", "Remove {name}", { name });
  // A record made from inside the form (Create client) glows as it is picked.
  const fresh = useJustCreated().has(id);
  return (
    <span className={fresh ? "picked-bubble created-glow" : "picked-bubble"}>
      <InsideRecordLink><RecordBubble kind={kind} id={id} oneLine>{children}</RecordBubble></InsideRecordLink>
      <button type="button" className="picked-bubble__remove" aria-label={remove} onClick={onRemove}>
        <X size={12} aria-hidden="true" />
      </button>
    </span>
  );
}
