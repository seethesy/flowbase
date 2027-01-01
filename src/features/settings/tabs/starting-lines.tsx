import { Plus, X } from "lucide-react";
import { RUN_OF_SHOW_MAX, type RunOfShowRow } from "../../../../shared/beo";
import { T } from "../../../app/copy";
import { Button } from "../../../components/shared";
import { ReorderList } from "../../../components/shared/reorder-list";

// The lines a new BEO's Run of the Show starts with. They have no time: each event
// gives them its own.
export function StartingLines({ rows, editable, onChange }: { rows: readonly RunOfShowRow[]; editable: boolean; onChange: (rows: RunOfShowRow[]) => void }) {
  return (
    <div className="template-lines">
      <h4><T id="templates.settings.starting-lines">Starting Lines</T></h4>
      <p className="muted template-header-note"><T id="templates.settings.starting-lines-note">A new BEO has these lines, without times. BEOs already made don't change.</T></p>
      <ReorderList rows={rows.map((row, index) => ({ ...row, name: row.cue || `Line ${index + 1}` }))} label="Starting Lines" fixed={!editable} rowProps={() => ({ className: "template-line" })}
        onReorder={async (ids) => { onChange(ids.flatMap((id) => rows.find((row) => row.id === id) ?? [])); return true; }}>
        {(row, handle) => {
          const at = rows.findIndex((one) => one.id === row.id) + 1;
          return (
            <>
              {handle}
              <input aria-label={`Line ${at}`} value={row.cue} maxLength={300} onChange={(event) => onChange(rows.map((one) => (one.id === row.id ? { ...one, cue: event.target.value } : one)))} />
              <Button variant="destructive-ghost" size="icon" aria-label={`Remove Line ${at}`} onClick={() => onChange(rows.filter((one) => one.id !== row.id))}><X size={14} aria-hidden /></Button>
            </>
          );
        }}
      </ReorderList>
      <Button variant="ghost" disabled={rows.length >= RUN_OF_SHOW_MAX} onClick={() => onChange([...rows, { id: crypto.randomUUID(), time: null, cue: "", owner: "", notes: "" }])}>
        <Plus size={14} aria-hidden /><T id="templates.settings.add-line">Add Line</T>
      </Button>
    </div>
  );
}
