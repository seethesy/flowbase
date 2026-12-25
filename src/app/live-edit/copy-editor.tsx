import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { RotateCcw, Trash2 } from "lucide-react";
import { COPY_MAX_LENGTH, placeholderError, placeholderNames, placeholdersMatch } from "../../../shared/copy";
import { CRM_NAME_PLACEHOLDER } from "../../../shared/crm-name";
import { Button } from "../../components/ui/button";
import { useLiveEdit, type EditorTarget } from "../copy";
import { WordingEditor } from "./wording-editor";
import { useDeletion } from "./layout-deletion";

// The inline wording editor: one text, or a plural's two forms side
// by side, each in the chip box. Loaded on demand by LiveEditLayer.
// Edit chrome, so its wording isn't wrapped in <T>.

// One wording key's text in the editor: the chip box, its checks,
// the stale-override note and Use original. Also a built-in card's Title in
// its Content tab.
export function WordingField({
  id,
  defaultText,
  label,
  autoFocus,
  append,
}: {
  id: string;
  defaultText: string;
  label: string;
  autoFocus?: boolean;
  // A key typed on the selected text, added at the end.
  append?: string;
}) {
  const live = useLiveEdit();
  const placeholders = placeholderNames(defaultText);
  const pending = live.pending[id];
  const saved = live.overrides[id];
  const [draft, setDraft] = useState(() => (pending ? (pending.text ?? defaultText) : (saved ?? defaultText)) + (append ?? ""));
  // The typed key is a change like any other: staged once, as the editor opens.
  const appended = useRef(false);
  useEffect(() => {
    if (!append || appended.current) return;
    appended.current = true;
    live.stage(id, draft, defaultText, placeholders);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Staged once, when the editor opens with text to append.
  }, []);
  // Any text may name the CRM, whether or not its original does.
  const namesCrm = !placeholders.includes(CRM_NAME_PLACEHOLDER) && placeholderNames(`${saved ?? ""} ${draft}`).includes(CRM_NAME_PLACEHOLDER);
  const errorId = `live-copy-error-${id.replace(/[^a-z0-9-]/gi, "-")}`;
  const error = placeholderError(placeholders, draft) ?? (draft.length > COPY_MAX_LENGTH ? `Keep the text under ${COPY_MAX_LENGTH} characters` : null);
  const resettable = saved !== undefined || (pending?.text ?? null) !== null;
  const update = (text: string) => {
    setDraft(text);
    live.stage(id, text, defaultText, placeholders);
  };
  return (
    <div className="live-copy-field">
      {label !== "Text" && <span className="live-copy-field-label">{label}</span>}
      <WordingEditor
        value={draft}
        allowed={namesCrm ? [...placeholders, CRM_NAME_PLACEHOLDER] : placeholders}
        label={label}
        invalid={Boolean(error)}
        describedBy={error ? errorId : undefined}
        autoFocus={autoFocus}
        onChange={update}
      />
      {error && (
        <p id={errorId} className="live-copy-error" role="alert">
          {error}
        </p>
      )}
      {!draft.trim() && <p className="live-copy-error" role="alert">The text can't be empty</p>}
      {saved !== undefined && !pending && !placeholdersMatch(defaultText, saved) && (
        <p className="live-copy-stale-note">
          {`This text was saved for an older version of the screen, so the original shows. Update it to use only ${
            placeholders.length ? placeholders.map((name) => `{${name}}`).join(", ") : "plain text"
          } to use it again.`}
        </p>
      )}
      {resettable && (
        <Button
          variant="ghost"
          className="live-copy-original"
          onClick={() => {
            setDraft(defaultText);
            live.stage(id, null, defaultText, placeholders);
          }}
        >
          <RotateCcw size={14} />
          Use Original
        </Button>
      )}
    </div>
  );
}

// Where deleted words were, for the Deleted panel: their block's
// name in the editor ("Tasks"), when they sit in one.
export function textPlace(anchor: HTMLElement): string | null {
  const frame = anchor.closest(".layout-block-frame");
  return frame?.querySelector(":scope > .layout-block-tag")?.firstChild?.textContent?.trim() || null;
}
export const deletedTextName = (words: string, place: string | null) => {
  const quoted = `\u201c${words.trim().replace(/\s+/g, " ").slice(0, 120)}\u201d`;
  return (place ? `${quoted} in ${place}` : quoted).slice(0, 200);
};

export function CopyEditor({ target }: { target: EditorTarget }) {
  const live = useLiveEdit();
  const deletion = useDeletion();
  const [position, setPosition] = useState({ top: 0, left: 0 });
  // A plural's two forms side by side; otherwise the one text.
  const forms = target.plural
    ? [
        { id: target.plural.one.id, defaultText: target.plural.one.defaultText, label: "One" },
        { id: target.plural.other.id, defaultText: target.plural.other.defaultText, label: "Other" },
      ]
    : [{ id: target.id, defaultText: target.defaultText, label: "Text" }];
  useLayoutEffect(() => {
    const place = () => {
      const rect = target.anchor.getBoundingClientRect();
      const width = Math.min(target.plural ? 560 : 360, window.innerWidth - 16);
      setPosition({
        top: Math.min(rect.bottom + 6, window.innerHeight - 260),
        left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
      });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [target.anchor, target.plural]);
  // Inside a modal drawer the editor must sit in the drawer, or it can't take focus.
  const host = (target.anchor.closest("[role='dialog']") as HTMLElement | null) ?? document.body;
  return createPortal(
    <div
      className={`live-copy-editor${target.plural ? " live-copy-editor--plural" : ""}`}
      role="dialog"
      aria-label="Edit Text"
      style={{ top: position.top, left: position.left }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape") live.close();
      }}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="live-copy-fields">
        {forms.map((form) => (
          <WordingField key={form.id} id={form.id} defaultText={form.defaultText} label={form.label} autoFocus={form.id === target.id} append={form.id === target.id ? target.append : undefined} />
        ))}
      </div>
      <div className="live-copy-editor-actions">
        {/* no internal wording key here; the words are what the Admin edits. */}
        {target.remove && (
          <Button
            variant="destructive-ghost"
            onClick={() => {
              const words = target.anchor.textContent ?? target.defaultText;
              target.remove!(deletion(deletedTextName(words, textPlace(target.anchor))));
              live.close();
            }}
          >
            <Trash2 size={14} /> Delete Text
          </Button>
        )}
        <Button variant="outline" onClick={() => live.close()}>
          Done
        </Button>
      </div>
    </div>,
    host,
  );
}
