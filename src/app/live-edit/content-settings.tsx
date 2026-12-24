import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { LINK_MAX, listStyleOptions, type BlockStyle, type ButtonLink } from "../../../shared/layout";
import { Dropdown } from "../../components/ui/Dropdown";
import { contentTextKind } from "../../components/content-view";
import { groupPlaces, linkableGroups } from "../navigation";
import { usePermissions } from "../permissions";
import { appendOnOpen } from "../copy";
import { Choice, TextStyleControls } from "./inspector-controls";
import { NoteSettings } from "./note-settings";
import { useCrmName } from "../crm-name";

// The Content tab of a piece of content on a page or inside an organizer:
// its words (a Button's label, a List's lines), where a Button
// goes, a List's markers, its text size and a Note's doc settings.
// Edit chrome: not wrapped in <T>.

export type ContentValues = {
  kind: string;
  text: string;
  link?: ButtonLink;
  listStyle?: (typeof listStyleOptions)[number];
  style?: BlockStyle;
  noteTitle?: string;
  editRoles?: string[] | null;
};
export type ContentChange = Partial<Omit<ContentValues, "kind">>;

// The Flowbase pages a Button can open: every heading's tabs and its pages without one, by name.
function usePageChoices() {
  const { can } = usePermissions();
  return linkableGroups(can("developer.read")).flatMap((group) => groupPlaces(group).map((tab) => ({ value: tab.to, label: `${group.name} › ${tab.name}` })));
}

export function ButtonLinkField({ link, onChange }: { link: ButtonLink | undefined; onChange: (link: ButtonLink | undefined) => void }) {
  const crmName = useCrmName();
  const [kind, setKind] = useState<"page" | "url">(link && "url" in link ? "url" : "page");
  const [url, setUrl] = useState(link && "url" in link ? link.url : "");
  const valid = /^https?:\/\/\S+$/i.test(url.trim());
  const pages = usePageChoices();
  return (
    <fieldset className="layout-color layout-button-link">
      <legend>Opens</legend>
      <Choice label="Goes to" value={kind} options={["page", "url"] as const} names={{ page: `${crmName} page`, url: "Web link" }} onChange={(next) => next && setKind(next)} />
      {kind === "page" ? (
        <Dropdown
          aria-label={`${crmName} page`}
          value={link && "page" in link ? link.page : ""}
          options={[{ value: "", label: "Pick a page" }, ...pages]}
          onValueChange={(page) => onChange(page ? { page } : undefined)}
        />
      ) : (
        <label className="form-field">
          <span>Web link</span>
          <input
            type="url"
            aria-label="Web link"
            placeholder="https://"
            value={url}
            maxLength={LINK_MAX}
            aria-invalid={url && !valid ? true : undefined}
            onChange={(event) => {
              setUrl(event.target.value);
              const next = event.target.value.trim();
              if (/^https?:\/\/\S+$/i.test(next)) onChange({ url: next });
              else if (!next) onChange(undefined);
            }}
          />
          {url && !valid && <small className="live-copy-error">Use a web link starting with https://.</small>}
        </label>
      )}
    </fieldset>
  );
}

export function ContentSettings({ name, values, onChange }: { name: string; values: ContentValues; onChange: (change: ContentChange) => void }) {
  const { kind } = values;
  const textKind = contentTextKind(kind);
  if (kind === "divider") return <p className="muted layout-fixed-reason">A divider is a line across its cell. Style sets its color and spacing.</p>;
  return (
    <>
      <label className="form-field">
        <span>{kind === "button" ? "Label" : kind === "list" ? "Items, one per line" : "Words"}</span>
        {kind === "button" ? (
          <input aria-label={`${name} words`} value={values.text} maxLength={120} onChange={(event) => onChange({ text: event.target.value })} />
        ) : (
          <textarea aria-label={`${name} words`} value={values.text} maxLength={2000} rows={kind === "list" ? 5 : 3} onChange={(event) => onChange({ text: event.target.value })} />
        )}
      </label>
      {kind === "button" && <ButtonLinkField link={values.link} onChange={(link) => onChange({ link })} />}
      {kind === "list" && (
        <Choice label="Markers" value={values.listStyle ?? "bullet"} options={listStyleOptions} names={{ bullet: "Bullets", number: "Numbers" }}
          onChange={(listStyle) => onChange({ listStyle: listStyle === "number" ? "number" : undefined })} />
      )}
      {textKind && <TextStyleControls kind={textKind} style={values.style} onChange={(style) => onChange({ style })} />}
      {/* a Note is a notes doc; its text is the doc's first text. */}
      {kind === "note" && <NoteSettings name={name} title={values.noteTitle} editRoles={values.editRoles} onChange={(change) => onChange(change)} />}
    </>
  );
}

// A text's words on the canvas while editing: read-only until a
// double click, or a printable key typed while it has focus (added at the
// end, never replacing the words). Blur or Esc ends editing. A single
// click only selects its block or box.
// typeToEdit false (a Note): only a double click opens it, never a key.
// placeholder: the hint an empty text shows while editing (its kind), never saved.
export function CanvasTextInput({ label, value, onChange, className, single = false, typeToEdit = true, placeholder }: { label: string; value: string; onChange: (text: string) => void; className?: string; single?: boolean; typeToEdit?: boolean; placeholder?: string }) {
  const [active, setActive] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const start = (append = "") => {
    setActive(true);
    if (append) onChange(value + append);
  };
  useEffect(() => {
    if (!active || !box.current) return;
    const input = box.current;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }, [active]);
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (active) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setActive(false);
      } else if (single && event.key === "Enter") event.preventDefault();
      return;
    }
    if (printable(event)) {
      event.preventDefault();
      if (typeToEdit) start(event.key);
    }
  };
  return (
    <textarea
      ref={box}
      className={className}
      aria-label={label}
      data-edit-input=""
      data-editing={active ? "true" : undefined}
      readOnly={!active}
      value={value}
      placeholder={placeholder}
      maxLength={single ? 120 : 2000}
      rows={single ? 1 : undefined}
      onDoubleClick={(event) => {
        const append = appendOnOpen.get(event.nativeEvent);
        // A typed key on a selected Note doesn't open it.
        if (append !== undefined && !typeToEdit) return;
        start(append ?? "");
      }}
      onKeyDown={onKeyDown}
      onBlur={() => setActive(false)}
      onChange={(event) => onChange(single ? event.target.value.replace(/\n/g, " ") : event.target.value)}
    />
  );
}

// A key that types a character (not a shortcut, not a control key).
export const printable = (event: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }) =>
  event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
