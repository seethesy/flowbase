import { TimeInput } from "../../components/shared/time-input";
import { formatBusinessTime } from "../../../shared/time";
import { Dropdown } from "../../components/ui/Dropdown";
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import {
  runOfShowModeLabels,
  runOfShowModes,
  type BeoContent,
  type BeoView,
  type RunOfShowMode,
} from "../../../shared/beo";
import { Button, ErrorText } from "../../components/shared";
import { beoApi } from "../../services/beo";
import { Plural, T, useCopy } from "../../app/copy";

// The BEO's minute-by-minute run of show in the editor: on by guest count, or by
// hand. Its cues save as a list, straight to the BEO.

type Row = { time: string; cue: string; owner: string; notes: string };

export function BeoRunOfShow({
  eventId,
  runOfShow,
  canEdit,
  onChange,
}: {
  eventId: string;
  runOfShow: BeoContent["runOfShow"];
  canEdit: boolean;
  onChange: (view: BeoView) => void;
}) {
  const cuePlaceholder = useCopy("beo-schedule.beo-schedule.cue.placeholder", "Cue");
  const ownerPlaceholder = useCopy("beo-schedule.beo-schedule.owner.placeholder", "Owner");
  const notesPlaceholder = useCopy("beo-schedule.beo-schedule.notes.placeholder", "Notes");
  const [draft, setDraft] = useState<{ mode: RunOfShowMode; rows: Row[] } | null>(null);
  const [error, setError] = useState("");
  const save = async () => {
    if (!draft) return;
    setError("");
    try {
      onChange(await beoApi.saveRunOfShow(eventId, draft));
      setDraft(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const setRow = (index: number, change: Partial<Row>) =>
    setDraft((d) => d && { ...d, rows: d.rows.map((row, i) => (i === index ? { ...row, ...change } : row)) });

  return (
    <>
      {!runOfShow.enabled && <p className="doc-card-hint"><T id="beo-schedule.beo-schedule.off">The run of show is off, so this BEO leaves it out.</T></p>}
      {runOfShow.enabled && (
        <div className="beo-run-of-show" data-testid="beo-run-of-show">
          {runOfShow.rows.length === 0 ? (
            <p className="doc-card-hint"><T id="beo-schedule.beo-schedule.no-cues-yet">No cues yet.</T></p>
          ) : (
            <table className="beo-table" aria-label="Run of Show">
              <thead>
                <tr>
                  <th scope="col"><T id="beo-schedule.beo-schedule.time">Time</T></th>
                  <th scope="col"><T id="beo-schedule.beo-schedule.cue">Cue</T></th>
                  <th scope="col"><T id="beo-schedule.beo-schedule.owner">Owner</T></th>
                  <th scope="col"><T id="beo-schedule.beo-schedule.notes">Notes</T></th>
                </tr>
              </thead>
              <tbody>
                {runOfShow.rows.map((row, i) => (
                  <tr key={i}>
                    <td>{formatBusinessTime(row.time)}</td>
                    <td>{row.cue}</td>
                    <td>{row.owner}</td>
                    <td>{row.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {canEdit && (
        <div className="beo-edit">
          {draft ? (
            <form
              className="beo-run-form"
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              <label className="form-field">
                <span><T id="beo-schedule.beo-schedule.run-of-show">Run of Show</T></span>
                <Dropdown
                  value={draft.mode}
                  onChange={(e) => setDraft({ ...draft, mode: e.target.value as RunOfShowMode })}
                >
                  {runOfShowModes.map((mode) => (
                    <option key={mode} value={mode}>
                      {runOfShowModeLabels[mode]}
                    </option>
                  ))}
                </Dropdown>
              </label>
              <p className="muted">
                <Plural id="beo-schedule.beo-schedule.automatic-turns-it-on-at" count={runOfShow.threshold} values={{ threshold: runOfShow.threshold }} one="Automatic turns it on at {threshold} guest or more (set in Company Settings)." other="Automatic turns it on at {threshold} guests or more (set in Company Settings)." />
              </p>
              {draft.rows.map((row, i) => (
                <div className="beo-run-row" key={i}>
                  <TimeInput
                    aria-label={`Time for Cue ${i + 1}`}
                    value={row.time}
                    onChange={(e) => setRow(i, { time: e.target.value })}
                    required
                  />
                  <input
                    aria-label={`Cue ${i + 1}`}
                    placeholder={cuePlaceholder} data-copy-id="beo-schedule.beo-schedule.cue.placeholder"
                    value={row.cue}
                    onChange={(e) => setRow(i, { cue: e.target.value })}
                    required
                  />
                  <input
                    aria-label={`Owner of Cue ${i + 1}`}
                    placeholder={ownerPlaceholder} data-copy-id="beo-schedule.beo-schedule.owner.placeholder"
                    value={row.owner}
                    onChange={(e) => setRow(i, { owner: e.target.value })}
                  />
                  <input
                    aria-label={`Notes for Cue ${i + 1}`}
                    placeholder={notesPlaceholder} data-copy-id="beo-schedule.beo-schedule.notes.placeholder"
                    value={row.notes}
                    onChange={(e) => setRow(i, { notes: e.target.value })}
                  />
                  <Button
                    type="button"
                    variant="destructive-ghost"
                    size="icon"
                    aria-label={`Remove Cue ${i + 1}`}
                    onClick={() => setDraft({ ...draft, rows: draft.rows.filter((_, j) => j !== i) })}
                  >
                    <Trash2 size={14} />
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                onClick={() => setDraft({ ...draft, rows: [...draft.rows, { time: "", cue: "", owner: "", notes: "" }] })}
              >
                <Plus size={14} />
                <T id="beo-schedule.beo-schedule.add-cue">Add Cue</T>
              </Button>
              <Button shortcut="save" type="submit"><T id="beo-schedule.beo-schedule.save-run-of-show">Save Run of Show</T></Button>
              <Button type="button" variant="ghost" shortcut="cancel-editing" data-drops="" onClick={() => setDraft(null)}>
                <T id="beo-schedule.beo-schedule.cancel">Cancel</T>
              </Button>
              <ErrorText message={error} />
            </form>
          ) : (
            <Button
              variant="outline"
              onClick={() => setDraft({ mode: runOfShow.mode, rows: runOfShow.rows.map((row) => ({ ...row })) })}
            >
              <T id="beo-schedule.beo-schedule.edit-run-of-show">Edit Run of Show</T>
            </Button>
          )}
        </div>
      )}
    </>
  );
}
