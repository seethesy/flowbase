import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { placeholderLabel, splitPlaceholders } from "../../../shared/copy";

// The wording editor's text box: plain text in which each live value
// ({count}, {clientName}) shows as a chip with a readable label and an ✕ that
// removes it. "Insert value ▾" puts one of the values this text allows back at
// the cursor, once or several times. A {name} typed by hand stays text, so a
// misspelt one is shown as typed and refused by the placeholder check. Reused
// by the inline editor, and later by the Words panel and the text inspector.
// Edit chrome, so its wording isn't wrapped in <T>.
//
// The box is contentEditable (plain text only) and owns its DOM while the
// Admin types; it is rebuilt from `value` only when `value` changes from
// outside (Use original, Insert value).

const CHIP = "data-placeholder";

function chipNode(name: string): HTMLElement {
  const label = placeholderLabel(name);
  const chip = document.createElement("span");
  chip.className = "live-copy-chip";
  chip.contentEditable = "false";
  chip.setAttribute(CHIP, name);
  chip.title = `{${name}}`;
  const text = document.createElement("span");
  text.className = "live-copy-chip-label";
  text.textContent = label;
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "live-copy-chip-remove";
  remove.tabIndex = -1;
  remove.setAttribute("aria-label", `Remove ${label}`);
  remove.textContent = "✕";
  chip.append(text, remove);
  return chip;
}

// The box's text: chips back to {name}, line breaks to \n.
export function serializeWording(root: Node): string {
  let out = "";
  root.childNodes.forEach((child) => {
    if (child.nodeType === Node.TEXT_NODE) out += child.textContent ?? "";
    else if (child instanceof HTMLElement) {
      const name = child.getAttribute(CHIP);
      if (name) out += `{${name}}`;
      else if (child.tagName === "BR") out += "\n";
      else {
        // A browser that wraps a new line in a <div> or <p>.
        if (/^(DIV|P)$/.test(child.tagName) && out && !out.endsWith("\n")) out += "\n";
        out += serializeWording(child);
      }
    }
  });
  return out;
}

function renderWording(root: HTMLElement, text: string, allowed: readonly string[]) {
  root.replaceChildren(
    ...splitPlaceholders(text).map((part) =>
      // A name the text can't show stays as typed, so the Admin sees and fixes it.
      "name" in part && allowed.includes(part.name) ? chipNode(part.name) : document.createTextNode("name" in part ? `{${part.name}}` : part.text),
    ),
  );
}

export function WordingEditor({
  value,
  allowed,
  onChange,
  label = "Text",
  invalid,
  describedBy,
  autoFocus,
}: {
  value: string;
  // The values this wording key can show: its default's placeholders.
  allowed: readonly string[];
  onChange: (text: string) => void;
  label?: string;
  invalid?: boolean;
  describedBy?: string;
  autoFocus?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const range = useRef<Range | null>(null);
  const [menu, setMenu] = useState(false);
  // Rebuild only when the text changed from outside, so typing keeps the caret.
  useLayoutEffect(() => {
    const root = box.current;
    if (root && serializeWording(root) !== value) renderWording(root, value, allowed);
  }, [value, allowed]);
  useEffect(() => {
    if (!autoFocus || !box.current) return;
    box.current.focus();
    // Caret at the end.
    const selection = window.getSelection();
    if (!selection) return;
    const end = document.createRange();
    end.selectNodeContents(box.current);
    end.collapse(false);
    selection.removeAllRanges();
    selection.addRange(end);
  }, [autoFocus]);
  // Remember the caret, so Insert value puts the chip where the Admin was typing.
  useEffect(() => {
    const remember = () => {
      const selection = window.getSelection();
      if (selection?.rangeCount && box.current?.contains(selection.anchorNode)) range.current = selection.getRangeAt(0).cloneRange();
    };
    document.addEventListener("selectionchange", remember);
    return () => document.removeEventListener("selectionchange", remember);
  }, []);
  const emit = () => box.current && onChange(serializeWording(box.current));
  const insert = (name: string) => {
    const root = box.current;
    if (!root) return;
    const chip = chipNode(name);
    let at = range.current;
    if (!at || !root.contains(at.startContainer)) {
      at = document.createRange();
      at.selectNodeContents(root);
      at.collapse(false);
    }
    at.deleteContents();
    at.insertNode(chip);
    const after = document.createRange();
    after.setStartAfter(chip);
    after.collapse(true);
    range.current = after;
    root.focus();
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(after);
    setMenu(false);
    emit();
  };
  return (
    <div className="live-copy-wording">
      <div
        ref={box}
        className="live-copy-input"
        role="textbox"
        aria-multiline="true"
        aria-label={label}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={describedBy}
        data-text={value}
        contentEditable="plaintext-only"
        suppressContentEditableWarning
        spellCheck
        onInput={emit}
        onPaste={(event) => {
          // Plain text only.
          event.preventDefault();
          document.execCommand("insertText", false, event.clipboardData.getData("text/plain"));
        }}
        onMouseDown={(event) => {
          // The ✕ must not move the caret or blur the box.
          if ((event.target as HTMLElement).closest(".live-copy-chip-remove")) event.preventDefault();
        }}
        onClick={(event) => {
          const remove = (event.target as HTMLElement).closest(".live-copy-chip-remove");
          if (!remove) return;
          event.preventDefault();
          remove.closest(`[${CHIP}]`)?.remove();
          emit();
        }}
      />
      {allowed.length > 0 && (
        <div className="live-copy-insert">
          <button
            type="button"
            className="live-copy-insert-toggle"
            aria-haspopup="menu"
            aria-expanded={menu}
            aria-label={`Insert value into ${label}`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setMenu(!menu)}
          >
            Insert value ▾
          </button>
          {menu && (
            <div className="live-copy-insert-menu" role="menu" aria-label="Values this text can show">
              {allowed.map((name) => (
                <button
                  type="button"
                  role="menuitem"
                  key={name}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => insert(name)}
                >
                  {placeholderLabel(name)}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
