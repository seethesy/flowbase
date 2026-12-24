import { X } from "lucide-react";
import { readableFields, type FieldDef, type SourceKey } from "../../../shared/fields";
import {
  conditionKind,
  conditionsText,
  MAX_CONDITIONS,
  opName,
  opsByKind,
  pipelineOrder,
  valueless,
  type Condition,
  type ConditionOp,
} from "../../../shared/show-when";
import { Dropdown } from "../../components/ui/Dropdown";
import { Button } from "../../components/ui/button";
import { usePermissions } from "../permissions";

// "Show only when…" in a block's or a box's Visibility tab: the
// page record's fields the Admin can read, an operator for the field's type
// and a value; conditions combine with AND. Edit chrome: its wording isn't
// wrapped in <T>.

const today = () => new Date().toISOString().slice(0, 10);

// A value that fits the operator, keeping the current one when it still does.
function valueFor(def: FieldDef, op: ConditionOp, current?: Condition["value"]): Condition["value"] {
  if (valueless(op)) return undefined;
  const kind = conditionKind(def);
  if (op === "within_days") return typeof current === "number" && Number.isInteger(current) && current >= 0 ? current : 7;
  if (kind === "number") return typeof current === "number" ? current : 0;
  if (kind === "date") return typeof current === "string" && /^\d{4}-\d{2}-\d{2}$/.test(current) ? current : today();
  if (kind === "pipeline" || kind === "choice") {
    const options = op === "at_or_after" || op === "before" ? pipelineOrder(def) : Object.keys(def.options?.labels ?? {});
    if (op === "any_of") return Array.isArray(current) ? current : typeof current === "string" ? [current] : options.slice(0, 1);
    const one = Array.isArray(current) ? current[0] : current;
    return typeof one === "string" && options.includes(one) ? one : options[0] ?? "";
  }
  return typeof current === "string" ? current : "";
}

export function newCondition(def: FieldDef): Condition {
  const op = opsByKind[conditionKind(def)][0];
  return { field: def.key, op, ...(valueless(op) ? {} : { value: valueFor(def, op) }) };
}

function ValueControl({ def, condition, index, onChange }: { def: FieldDef; condition: Condition; index: number; onChange: (value: Condition["value"]) => void }) {
  const kind = conditionKind(def);
  const { op, value } = condition;
  const label = `Condition ${index + 1} value`;
  if (valueless(op)) return null;
  if (kind === "pipeline" || kind === "choice") {
    const keys = op === "at_or_after" || op === "before" ? pipelineOrder(def) : Object.keys(def.options?.labels ?? {});
    const options = keys.map((key) => ({ value: key, label: def.options?.labels[key] ?? key }));
    if (op === "any_of")
      return (
        <Dropdown
          multiple
          checkboxes
          aria-label={label}
          variant="field"
          value={Array.isArray(value) ? value : []}
          options={options}
          onValueChange={(values) => onChange(values)}
        />
      );
    return <Dropdown aria-label={label} variant="field" value={typeof value === "string" ? value : ""} options={options} onValueChange={(next) => onChange(next)} />;
  }
  if (op === "within_days" || kind === "number")
    return (
      <span className="layout-condition-number">
        {def.type === "money" && op !== "within_days" && <span aria-hidden="true">$</span>}
        <input
          type="number"
          aria-label={label}
          min={op === "within_days" ? 0 : undefined}
          step={op === "within_days" ? 1 : "any"}
          value={typeof value === "number" ? value : ""}
          onChange={(event) => {
            const number = Number(event.target.value);
            if (event.target.value !== "" && Number.isFinite(number)) onChange(op === "within_days" ? Math.max(0, Math.round(number)) : number);
          }}
        />
        {op === "within_days" && <span>days</span>}
      </span>
    );
  if (kind === "date")
    return <input type="date" aria-label={label} value={typeof value === "string" ? value : ""} onChange={(event) => event.target.value && onChange(event.target.value)} />;
  return <input type="text" aria-label={label} maxLength={200} value={typeof value === "string" ? value : ""} onChange={(event) => onChange(event.target.value)} />;
}

export function ShowWhenEditor({
  source,
  conditions,
  onChange,
}: {
  // The page record's source.
  source: SourceKey;
  conditions: Condition[] | undefined;
  onChange: (conditions: Condition[] | undefined) => void;
}) {
  const { actor } = usePermissions();
  const fields = actor ? readableFields(actor, source) : [];
  const list = conditions ?? [];
  const set = (next: Condition[]) => onChange(next.length ? next : undefined);
  const update = (index: number, condition: Condition) => set(list.map((each, i) => (i === index ? condition : each)));
  const first = fields.find((field) => field.key === "status") ?? fields[0];
  return (
    <fieldset className="layout-color layout-show-when">
      <legend>Show Only When…</legend>
      {list.map((condition, index) => {
        const def = fields.find((field) => field.key === condition.field);
        const kind = def ? conditionKind(def) : null;
        return (
          <div key={index} className="layout-condition" role="group" aria-label={`Condition ${index + 1}`}>
            {index > 0 && <span className="layout-condition-and">and</span>}
            <Dropdown
              aria-label={`Condition ${index + 1} field`}
              variant="field"
              value={condition.field}
              options={[
                ...fields.map((field) => ({ value: field.key, label: field.label })),
                ...(def ? [] : [{ value: condition.field, label: `${condition.field} (not available)`, disabled: true }]),
              ]}
              onValueChange={(key) => {
                const next = fields.find((field) => field.key === key);
                if (next) update(index, newCondition(next));
              }}
            />
            {def && kind && (
              <Dropdown
                aria-label={`Condition ${index + 1} operator`}
                variant="field"
                value={condition.op}
                options={opsByKind[kind].map((op) => ({ value: op, label: opName(kind, op) }))}
                onValueChange={(op) => {
                  const value = valueFor(def, op as ConditionOp, condition.value);
                  update(index, { field: condition.field, op: op as ConditionOp, ...(value === undefined ? {} : { value }) });
                }}
              />
            )}
            {def && <ValueControl def={def} condition={condition} index={index} onChange={(value) => update(index, { ...condition, value })} />}
            <button type="button" className="layout-condition-remove" aria-label={`Remove condition ${index + 1}`} title="Remove" onClick={() => set(list.filter((_, i) => i !== index))}>
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        );
      })}
      {list.length > 0 && <p className="muted layout-inspector-hint">{`Shows when ${conditionsText(source, list)}.`}</p>}
      {first && list.length < MAX_CONDITIONS && (
        <Button variant="outline" onClick={() => set([...list, newCondition(first)])}>
          + Add Condition
        </Button>
      )}
      <p className="muted layout-inspector-hint">
        {list.length ? "Every condition must hold. Edit mode shows it anyway, tagged Conditional; Preview as checks the rule." : "Shows on every record."} Not a security setting.
      </p>
    </fieldset>
  );
}

// The edit-mode tag on an element with conditions.
export function ConditionalTag({ source, conditions }: { source: SourceKey | null; conditions: Condition[] | undefined }) {
  if (!conditions?.length) return null;
  const rule = source ? `Shows only when ${conditionsText(source, conditions)}.` : "Shows only when its conditions hold.";
  return (
    <span className="layout-conditional-tag" title={rule} aria-label={`Conditional: ${rule}`} role="note">
      Conditional
    </span>
  );
}
