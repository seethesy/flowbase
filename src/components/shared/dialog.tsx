import * as RadixDialog from "@radix-ui/react-dialog";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { T } from "../../app/copy";
import { Button } from "../ui/button";
import { playSound, useErrorSound } from "../../app/sounds";

// The app's one dialog. Centered on screen over a scrim that dims
// the page, portaled to document.body on the dialog layer (--z-dialog, above
// the editor's dock and floating panels), sized to fit its content (sm 400px,
// md 560px, lg 720px) up to 85% of the screen height, then the body scrolls.
// Focus stays inside; Esc and a click on the scrim cancel (not for a
// destructive dialog, whose scrim does nothing); focus goes back to whatever
// opened it. Buttons sit on the right, a destructive action in the danger
// color.

// The action bar (src/features/home/action-bar.tsx) works while a dialog or
// drawer is open: a press or focus on it doesn't count as outside, so the
// dialog stays open. Radix reports a press outside after its click, when the
// pressed bar button may already be gone (Minimize swaps the bar for its icon),
// so the last press on the bar is remembered too. A press on a toast (its Undo)
// isn't outside either.
let pressedBar: EventTarget | null = null;
if (typeof document !== "undefined")
  document.addEventListener("pointerdown", (event) => {
    pressedBar = event.target instanceof Element && event.target.closest("[data-action-bar]") ? event.target : null;
  }, true);
export function ignoreActionBar(event: Event) {
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (target.closest("[data-action-bar], .toast") || (target === pressedBar && !target.isConnected)) event.preventDefault();
}

export type DialogSize = "sm" | "md" | "lg";
export type DialogTone = "default" | "danger";

export function Dialog({
  open,
  onClose,
  title,
  aside,
  description,
  children,
  actions,
  size = "sm",
  tone = "default",
  role = "dialog",
  className,
}: {
  open: boolean;
  // Esc, the scrim (unless destructive) and any Cancel button.
  onClose: () => void;
  title: ReactNode;
  // Controls at the end of the title's row; they aren't part of its name.
  aside?: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  // The buttons, right-aligned under the body.
  actions?: ReactNode;
  size?: DialogSize;
  tone?: DialogTone;
  // "alertdialog" for a question that needs an answer (a confirm).
  role?: "dialog" | "alertdialog";
  className?: string;
}) {
  // What had focus when the dialog opened gets it back when it closes.
  const opener = useRef<HTMLElement | null>(null);
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open && typeof document !== "undefined") opener.current = document.activeElement as HTMLElement | null;
  }
  return (
    <RadixDialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="app-dialog-scrim" />
        <RadixDialog.Content
          role={role}
          className={`app-dialog app-dialog-${size}${className ? ` ${className}` : ""}`}
          data-tone={tone}
          {...(description ? {} : { "aria-describedby": undefined })}
          onPointerDownOutside={(event) => {
            if (tone === "danger") event.preventDefault();
          }}
          onInteractOutside={ignoreActionBar}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const back = opener.current;
            opener.current = null;
            if (back && back.isConnected && back !== document.body) back.focus();
          }}
        >
          <div className="app-dialog-head">
            {aside ? (
              <div className="app-dialog-title-row">
                <RadixDialog.Title className="app-dialog-title">{title}</RadixDialog.Title>
                <div className="app-dialog-aside">{aside}</div>
              </div>
            ) : <RadixDialog.Title className="app-dialog-title">{title}</RadixDialog.Title>}
            {description && <RadixDialog.Description className="app-dialog-description">{description}</RadixDialog.Description>}
          </div>
          {children !== undefined && children !== null && children !== false && <div className="app-dialog-body">{children}</div>}
          {actions && <div className="app-dialog-actions">{actions}</div>}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

// ---- confirmDialog --------------------------------------------------------------
// A promise in place of window.confirm: true for the confirm button, false for
// Cancel, Esc or the scrim. One question shows at a time, in order.

export type ConfirmOptions = {
  title: ReactNode;
  body?: ReactNode;
  confirmLabel?: ReactNode;
  cancelLabel?: ReactNode;
  // "danger" paints the confirm button in the danger color and ignores the scrim.
  tone?: DialogTone;
  // An optional text box under the body (promptDialog). Its label
  // names it; it may be left empty unless it is `required`, when the confirm
  // button waits for it. `line` is a one-line box, which Enter confirms, and
  // `value` what it starts with.
  input?: { label: ReactNode; ariaLabel: string; maxLength?: number; required?: boolean; line?: boolean; value?: string };
};
type Question = { id: number; options: ConfirmOptions; answer: (ok: boolean, text: string) => void };

let questions: Question[] = [];
let nextId = 0;
let hosts = 0;
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

function ask(options: ConfirmOptions): Promise<{ ok: boolean; text: string }> {
  return new Promise((resolve) => {
    const id = (nextId += 1);
    questions = [...questions, {
      id,
      options,
      answer: (ok, text) => {
        questions = questions.filter((question) => question.id !== id);
        emit();
        resolve({ ok, text });
      },
    }];
    // Outside the app (a screen rendered on its own) a host is made on demand.
    if (!hosts && typeof document !== "undefined") mountStandaloneHost();
    emit();
  });
}

export function confirmDialog(options: Omit<ConfirmOptions, "input">): Promise<boolean> {
  return ask(options).then((result) => result.ok);
}

// A confirm with a text box, in place of window.prompt: the trimmed
// text (possibly "") for the confirm button, null for Cancel, Esc or the scrim.
export function promptDialog(options: ConfirmOptions & { input: NonNullable<ConfirmOptions["input"]> }): Promise<string | null> {
  return ask(options).then((result) => (result.ok ? result.text.trim() : null));
}

let standalone: HTMLElement | null = null;
function mountStandaloneHost() {
  if (standalone?.isConnected) return;
  standalone = document.createElement("div");
  standalone.dataset.confirmHost = "";
  document.body.appendChild(standalone);
  createRoot(standalone).render(<ConfirmHost />);
}

// Draws the open question. Mounted once at the app's root (App.tsx).
export function ConfirmHost() {
  useEffect(() => {
    hosts += 1;
    return () => {
      hosts -= 1;
    };
  }, []);
  const list = useSyncExternalStore(subscribe, () => questions, () => questions);
  const question = list[0];
  // The question stays drawn while it closes, so its words don't blank out.
  const [shown, setShown] = useState<Question | undefined>(question);
  const [text, setText] = useState(question?.options.input?.value ?? "");
  if (question && question !== shown) {
    setShown(question);
    setText(question.options.input?.value ?? "");
  }
  const current = question ?? shown;
  if (!current) return null;
  const { options } = current;
  const answer = (ok: boolean) => {
    if (question === current) current.answer(ok, text);
  };
  return (
    <Dialog
      open={Boolean(question)}
      onClose={() => answer(false)}
      role="alertdialog"
      size="sm"
      tone={options.tone}
      title={options.title}
      actions={<>
        <Button variant="outline" onClick={() => answer(false)}>
          {options.cancelLabel ?? <T id="shared.confirmation-dialog.cancel">Cancel</T>}
        </Button>
        <Button variant={options.tone === "danger" ? "destructive" : "default"} autoFocus={!options.input} ownSound={options.tone === "danger"}
          disabled={Boolean(options.input?.required && !text.trim())}
          onClick={() => {
            // A destructive confirm (a delete, a discard) plays the delete sound.
            if (options.tone === "danger" && question === current) playSound("delete");
            answer(true);
          }}>
          {options.confirmLabel ?? <T id="shared.confirmation-dialog.confirm">Confirm</T>}
        </Button>
      </>}
    >
      {options.body}
      {options.input && (
        <label className="app-dialog-field">
          <span>{options.input.label}</span>
          {options.input.line ? (
            <input aria-label={options.input.ariaLabel} maxLength={options.input.maxLength} required={options.input.required} autoFocus
              value={text} onChange={(event) => setText(event.target.value)} onFocus={(event) => event.target.select()}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                if (text.trim() || !options.input?.required) answer(true);
              }} />
          ) : <textarea aria-label={options.input.ariaLabel} rows={3} maxLength={options.input.maxLength} required={options.input.required} autoFocus
            value={text} onChange={(event) => setText(event.target.value)} />}
        </label>
      )}
    </Dialog>
  );
}

// "Discard your unsaved changes?" (Edit mode on a record or proposal).
export const discardChanges = () =>
  confirmDialog({
    title: <T id="shared.discard-changes.title">Discard your unsaved changes?</T>,
    confirmLabel: <T id="shared.discard-changes.discard">Discard</T>,
    cancelLabel: <T id="shared.discard-changes.keep-editing">Keep Editing</T>,
    tone: "danger",
  });

// A destructive confirm: the centered Dialog, not a drawer. A confirm that
// goes through plays the delete sound, one that fails the error sound.
export function ConfirmationDialog({
  open,
  onClose,
  onConfirm,
  title,
  children,
  confirmLabel = <T id="shared.confirmation-dialog.confirm">Confirm</T>,
  cancelLabel = <T id="shared.confirmation-dialog.cancel">Cancel</T>,
  description,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: ReactNode;
  children: ReactNode;
  confirmLabel?: ReactNode;
  cancelLabel?: ReactNode;
  description?: ReactNode;
}) {
  const [error, setError] = useState("");
  useErrorSound(error);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      tone="danger"
      size="sm"
      actions={<>
        <Button variant="outline" onClick={onClose}>
          {cancelLabel}
        </Button>
        <Button
          variant="destructive"
          ownSound
          onClick={async () => {
            try {
              await onConfirm();
              playSound("delete");
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >
          {confirmLabel}
        </Button>
      </>}
    >
      <p>{children}</p>
      {error && <p role="alert">{error}</p>}
    </Dialog>
  );
}
