import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Check, X } from "lucide-react";
import { T } from "../../app/copy";
import { playSound } from "../../app/sounds";
import "./toast.css";

// The app's one toast, at the bottom of the screen: bold first words, the
// rest of the line, an optional link to a record's page, × to close it
// and a bar that runs down while it shows. Only one shows at a time: a newer
// one replaces it. It is a status line, so screen readers announce it. The
// tables' Undo toast (table-selection-ui.tsx) is the one other toast.

export const TOAST_MS = 4000;

export type ToastMessage = {
  // The bold first words, e.g. "Task added".
  lead?: ReactNode;
  // The rest of the line, e.g. the record's name.
  text?: ReactNode;
  // A page: the toast's Open, or `open` as its words.
  href?: string;
  open?: ReactNode;
  // A green check before the words (something was just created or saved).
  check?: boolean;
};

let shown: (ToastMessage & { key: number }) | null = null;
let next = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

// A toast with the check (something created or saved) plays the save sound.
export function showToast(message: ToastMessage) {
  if (message.check) playSound("save");
  shown = { ...message, key: ++next };
  emit();
}
export function dismissToast() {
  if (!shown) return;
  shown = null;
  emit();
}
export const currentToast = () => shown;

// Rendered once, by the app shell.
export function ToastHost() {
  const toast = useSyncExternalStore(subscribe, currentToast, currentToast);
  const key = toast?.key;
  useEffect(() => {
    if (key === undefined) return;
    const timer = window.setTimeout(() => { if (shown?.key === key) dismissToast(); }, TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [key]);
  if (!toast) return null;
  return (
    <div role="status" className="toast app-toast" key={toast.key}>
      {toast.check && <span className="app-toast__check" aria-hidden="true"><Check size={14} strokeWidth={3} /></span>}
      <span className="app-toast__text">
        {toast.lead && <strong>{toast.lead}</strong>}
        {toast.lead && toast.text != null && toast.text !== "" && <span aria-hidden="true">{" · "}</span>}
        {toast.text}
      </span>
      {toast.href && (
        <Link className="app-toast__open" to={toast.href} onClick={dismissToast}>
          {toast.open ?? <T id="shared.toast.open">Open</T>}
        </Link>
      )}
      <button type="button" aria-label="Dismiss" className="app-toast__close" onClick={dismissToast}>
        <X size={16} />
      </button>
      <span className="app-toast__bar" aria-hidden="true" />
    </div>
  );
}
