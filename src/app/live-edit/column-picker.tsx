import { useId, useState } from "react";
import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import { fieldRegistry, readableFields, type SourceKey } from "../../../shared/fields";
import type { ColumnConfig } from "../../../shared/layout";
import { RoundCheck } from "../../components/ui/round-check";
import { usePermissions } from "../permissions";
import { columnPickerRows, type ColumnRow } from "./column-labels";

// The Columns editor: the table's shown columns in their order, a
// RoundCheck to hide each and a handle to drag it into place (or the arrows),
// then the columns it can add under "Not shown": checking one is the one way
// to add a column. Each reads as the table's header. Locked columns
// (row controls) stay put. Edit chrome: its wording isn't wrapped in <T>.

export function ColumnPicker({
  source,
  columns,
  locked = [],
  controls = {},
  extra = [],
  headers,
  same,
  onChange,
  hidden = [],
}: {
  // Null for a table whose columns are all its code's.
  source: SourceKey | null;
  // Registry fields the table never offers.
  hidden?: string[];
  columns: ColumnConfig[];
  locked?: string[];
  // Names of pseudo-columns that aren't registry fields, e.g. { open: "Open" }.
  controls?: Record<string, string>;
  // Code-only columns that may be hidden and shown again (named in controls).
  extra?: string[];
  // Every code column's header, and the registry field each shows.
  headers?: Record<string, string>;
  same?: Record<string, string>;
  onChange: (columns: ColumnConfig[]) => void;
}) {
  const { actor } = usePermissions();
  const [dragging, setDragging] = useState<string | null>(null);
  const groupId = useId();
  const fields = actor && source ? readableFields(actor, source).filter((field) => !hidden.includes(field.key)) : [];
  const rows = columnPickerRows({ fields, columns, controls, extra, headers, same, sourceLabel: source ? fieldRegistry[source].label : undefined });
  const isLocked = (key: string) => locked.includes(key);
  const move = (key: string, to: number) => {
    const from = columns.findIndex((column) => column.key === key);
    if (from < 0 || to < 0 || to >= columns.length || isLocked(columns[to].key)) return;
    const next = [...columns];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    onChange(next);
  };
  const named = (row: ColumnRow) => (row.hint ? `${row.label}, ${row.hint}` : row.label);
  const shownRows = rows.filter((row) => row.shown);
  const notShown = rows.filter((row) => !row.shown);
  return (
    <>
      <ul className="layout-column-picker" aria-label="Columns">
        {shownRows.map((row) => {
          const index = columns.findIndex((column) => column.key === row.key);
          const fixed = isLocked(row.key);
          const required = fields.find((field) => field.key === row.key)?.required;
          return (
            <li
              key={row.key}
              draggable={!fixed}
              onDragStart={() => setDragging(row.key)}
              onDragOver={(event) => {
                if (dragging && !fixed) event.preventDefault();
              }}
              onDrop={() => {
                if (dragging && dragging !== row.key) move(dragging, index);
                setDragging(null);
              }}
              onDragEnd={() => setDragging(null)}
              className={dragging === row.key ? "dragging" : undefined}
            >
              <span className="layout-drag" aria-hidden="true">
                {!fixed && <GripVertical size={14} />}
              </span>
              <label>
                <RoundCheck
                  checked
                  disabled={fixed || required}
                  aria-label={`Show ${named(row)}`}
                  onChange={() => onChange(columns.filter((column) => column.key !== row.key))}
                />
                {row.label}
                {row.hint && <small className="layout-column-hint">{row.hint}</small>}
                {fixed && <small> (locked)</small>}
              </label>
              {!fixed && (
                <span className="layout-column-moves">
                  <button type="button" aria-label={`Move ${row.label} left`} disabled={index === 0} onClick={() => move(row.key, index - 1)}>
                    <ArrowUp size={12} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${row.label} right`}
                    disabled={index === columns.length - 1}
                    onClick={() => move(row.key, index + 1)}
                  >
                    <ArrowDown size={12} />
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {notShown.length > 0 && (
        <>
          <h5 className="layout-column-group" id={groupId}>Not Shown</h5>
          <ul className="layout-column-picker layout-column-picker--hidden" aria-labelledby={groupId}>
            {notShown.map((row) => (
              <li key={row.key}>
                <span className="layout-drag" aria-hidden="true" />
                <label>
                  <RoundCheck checked={false} aria-label={`Show ${named(row)}`} onChange={() => onChange([...columns, { key: row.key }])} />
                  {row.label}
                  {row.hint && <small className="layout-column-hint">{row.hint}</small>}
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
