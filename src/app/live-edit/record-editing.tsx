import type { ReactNode } from "react";
import { fieldDef, type SourceKey } from "../../../shared/fields";
import { FieldEditorContext, type FieldEditor } from "../../components/layout-boxes";
import { Dropdown } from "../../components/ui/Dropdown";
import { RoundCheck } from "../../components/ui/round-check";

// Record Edit mode follows the page layout: while a record page is
// in Edit mode, every field box that shows one of its fields (in the record's
// field card or in any "This record" card) becomes that field's input, in the
// box where it shows. A field shown twice edits the same draft value in both;
// a field not shown anywhere has no input. Edit chrome isn't involved: the
// inputs are the page's own.

// A field's input from its registry type, bound to the draft (text, number,
// date, date and time, link, yes/no, a status's options). Money, people and
// anything else page-specific come from the page's own inputs.
export function registryInput(source: SourceKey, field: string, value: unknown, onChange: (value: unknown) => void): ReactNode | null {
  const def = fieldDef(source, field);
  if (!def) return null;
  const text = value === null || value === undefined ? "" : String(value);
  switch (def.type) {
    case "text":
      return <input aria-label={def.label} value={text} onChange={(event) => onChange(event.target.value)} />;
    case "link":
      return <input aria-label={def.label} type="url" value={text} onChange={(event) => onChange(event.target.value)} />;
    case "number":
      return <input aria-label={def.label} type="number" value={text} onChange={(event) => onChange(event.target.value)} />;
    case "date":
      return <input aria-label={def.label} type="date" value={text.slice(0, 10)} onChange={(event) => onChange(event.target.value)} />;
    case "datetime":
      return <input aria-label={def.label} type="datetime-local" value={text.slice(0, 16)} onChange={(event) => onChange(event.target.value)} />;
    case "boolean":
      return <RoundCheck aria-label={def.label} checked={value === true} onChange={(event) => onChange(event.target.checked)} />;
    case "status":
      return def.options ? (
        <Dropdown aria-label={def.label} variant="field" value={text}
          options={Object.entries(def.options.labels).map(([key, label]) => ({ value: key, label }))}
          onValueChange={(next) => onChange(next)} />
      ) : null;
    case "money":
    case "person":
    case "phone":
    default:
      return null;
  }
}

// The page's Edit mode as a field editor. `inputs` are the page's own inputs
// by field key (null: shown as its value, e.g. a status the page changes in
// its own control, or a calculated value); a field without one gets a registry
// input when the registry marks it editable and the draft has it; anything else
// shows its value. `errors` show under the box's input.
export function recordFieldEditor({
  source,
  inputs,
  draft,
  set,
  errors = {},
}: {
  source: SourceKey;
  inputs: Partial<Record<string, ReactNode | null>>;
  draft?: Record<string, unknown>;
  set?: (field: string, value: unknown) => void;
  errors?: Partial<Record<string, string>>;
}): FieldEditor {
  return (field) => {
    let input: ReactNode | null = null;
    if (field in inputs) input = inputs[field] ?? null;
    else if (draft && set && field in draft && fieldDef(source, field)?.editable)
      input = registryInput(source, field, draft[field], (value) => set(field, value));
    if (input === null) return null;
    return (
      <>
        {input}
        {errors[field] && <small role="alert" className="error-message">{errors[field]}</small>}
      </>
    );
  };
}

// Wraps a record page's grid in its Edit mode (null when not editing).
export function RecordEditing({ source, editor, children }: { source: SourceKey; editor: FieldEditor | null; children: ReactNode }) {
  return <FieldEditorContext.Provider value={editor ? { source, editor } : null}>{children}</FieldEditorContext.Provider>;
}
