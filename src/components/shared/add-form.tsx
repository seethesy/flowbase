import { createContext, useContext, useEffect, useId, useState, type ReactNode } from "react";
import { Info, X } from "lucide-react";
import { Plural, T, useCopy } from "../../app/copy";
import { nodeText } from "../ui/Dropdown";
import { InsideRecordLink, RecordBubble, type RecordKind } from "./record-bubble";
import { useJustCreated } from "./created";
import "./add-form.css";

// The pieces every add form ("New <record>", main button "Create <record>")
// is built from: a tinted Required box with a "Required" tag beside each
// required field's label, an Optional group under it, a field's hint behind a
// small ⓘ beside its label, chosen records and people as bubbles, nothing red
// before the first press of the main button, then a message under each missing
// field, a banner at the top and focus on the first missing field. FormDrawer's
// `add` turns them on; edit forms and Settings keep hints as text.

const InAddForm = createContext(false);
export function AddFormScope({ children }: { children: ReactNode }) {
  return <InAddForm.Provider value>{children}</InAddForm.Provider>;
}
export const useInAddForm = () => useContext(InAddForm);

// A field's hint behind ⓘ: shown on hover and on keyboard focus, read
// by a screen reader as the button's description, closed by Escape (which
// then leaves the form open).
export function HintTip({ children, field, className }: { children: ReactNode; field?: ReactNode; className?: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const label = useCopy("shared.add-form.hint-label", "About {field}", { field: nodeText(field) || "this field" });
  // A dialog around the tip listens for Escape in the capture phase on the
  // document, so the open tip takes it first, on the window.
  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [open]);
  return (
    <span className={["hint-tip", className].filter(Boolean).join(" ")}
      onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button type="button" className="hint-tip__button" aria-label={label} aria-describedby={id}
        onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onClick={() => setOpen(true)}>
        <Info size={14} aria-hidden="true" />
      </button>
      <span role="tooltip" id={id} className="hint-tip__text" data-open={open || undefined}>{children}</span>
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
