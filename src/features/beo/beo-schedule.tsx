import { TimeInput } from "../../components/shared/time-input";
import { formatBusinessDate, formatBusinessTime } from "../../../shared/time";
import { Dropdown } from "../../components/ui/Dropdown";
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import {
  runOfShowModeLabels,
  runOfShowModes,
  type BeoView,
  type RunOfShowMode,
} from "../../../shared/beo";
import { Button, ErrorText } from "../../components/shared";
import { beoApi } from "../../services/beo";
import { T, useCopy } from "../../app/copy";

// The BEO's schedule tables, built from the event timeline:
// each day's setup shifts (team, hours, activities), the Start/End/Activity/Who/
// Where table, and the optional minute-by-minute run of show. The timeline is
// edited in the Timeline section; the run of show is edited here.

type Row = { time: string; cue: string; owner: string; notes: string };

export function BeoSchedule({
  eventId,
  data,
  onChange,
}: {
  eventId: string;
  data: BeoView;
  onChange: (view: BeoView) => void;
}) {
  const cuePlaceholder = useCopy("beo-schedule.beo-schedule.cue.placeholder", "Cue");
  const ownerPlaceholder = useCopy("beo-schedule.beo-schedule.owner.placeholder", "Owner");
  const notesPlaceholder = useCopy("beo-schedule.beo-schedule.notes.placeholder", "Notes");
  const { timeline, runOfShow } = data.content;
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
      {timeline.map((day) => (
        <div key={day.date} className="beo-day">
          <h4>
            {formatBusinessDate(day.date)}
            {day.isEventDay && <T id="beo-schedule.beo-schedule.event-day">{" · Event day"}</T>}
          </h4>
          {day.shifts.map((shift, i) => (
            <div key={i} className="beo-setup-block" data-testid="beo-setup-block">
              <strong>
                {shift.kindLabel} · {formatBusinessTime(shift.startTime)}–{formatBusinessTime(shift.endTime)}
              </strong>
              {shift.activities && <p>{shift.activities}</p>}
              <p className="muted"><T id="beo-schedule.beo-schedule.team">{"Team: "}</T>{shift.team.join(", ") || <T id="beo-schedule.beo-schedule.none-assigned">None assigned</T>}</p>
            </div>
          ))}
          {day.entries.length === 0 ? (
            <p className="muted"><T id="beo-schedule.beo-schedule.nothing-scheduled">Nothing scheduled.</T></p>
          ) : (
            <table className="beo-table" aria-label={`Schedule for ${formatBusinessDate(day.date)}`}>
              <thead>
                <tr>
                  <th scope="col"><T id="beo-schedule.beo-schedule.start">Start</T></th>
                  <th scope="col"><T id="beo-schedule.beo-schedule.end">End</T></th>
                  <th scope="col"><T id="beo-schedule.beo-schedule.activity">Activity</T></th>
                  <th scope="col"><T id="beo-schedule.beo-schedule.who">Who</T></th>
                  <th scope="col"><T id="beo-schedule.beo-schedule.where">Where</T></th>
                </tr>
              </thead>
              <tbody>
                {day.entries.map((entry, i) => (
                  <tr key={i}>
                    <td>{formatBusinessTime(entry.startTime)}</td>
                    <td>{formatBusinessTime(entry.endTime)}</td>
                    <td>{entry.activity}</td>
                    <td>{entry.who}</td>
                    <td>{entry.where}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ))}

      {runOfShow.enabled && (
        <div className="beo-run-of-show" data-testid="beo-run-of-show">
          <h4><T id="beo-schedule.beo-schedule.run-of-show">Run of show</T></h4>
          {runOfShow.rows.length === 0 ? (
            <p className="muted"><T id="beo-schedule.beo-schedule.no-cues-yet">No cues yet.</T></p>
          ) : (
            <table className="beo-table" aria-label="Run of show">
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

      {data.exists && data.canEdit && (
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
                <span><T id="beo-schedule.beo-schedule.run-of-show">Run of show</T></span>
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
                <T id="beo-schedule.beo-schedule.automatic-turns-it-on-at" values={{ threshold: runOfShow.threshold }}>{"Automatic turns it on at {threshold} guests or more (set in Company settings)."}</T>
              </p>
              {draft.rows.map((row, i) => (
                <div className="beo-run-row" key={i}>
                  <TimeInput
                    aria-label={`Time for cue ${i + 1}`}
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
                    aria-label={`Owner of cue ${i + 1}`}
                    placeholder={ownerPlaceholder} data-copy-id="beo-schedule.beo-schedule.owner.placeholder"
                    value={row.owner}
                    onChange={(e) => setRow(i, { owner: e.target.value })}
                  />
                  <input
                    aria-label={`Notes for cue ${i + 1}`}
                    placeholder={notesPlaceholder} data-copy-id="beo-schedule.beo-schedule.notes.placeholder"
                    value={row.notes}
                    onChange={(e) => setRow(i, { notes: e.target.value })}
                  />
                  <Button
                    type="button"
                    variant="destructive-ghost"
                    size="icon"
                    aria-label={`Remove cue ${i + 1}`}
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
                <T id="beo-schedule.beo-schedule.add-cue">Add cue</T>
              </Button>
              <Button type="submit"><T id="beo-schedule.beo-schedule.save-run-of-show">Save run of show</T></Button>
              <Button type="button" variant="ghost" onClick={() => setDraft(null)}>
                <T id="beo-schedule.beo-schedule.cancel">Cancel</T>
              </Button>
              <ErrorText message={error} />
            </form>
          ) : (
            <Button
              variant="outline"
              onClick={() => setDraft({ mode: runOfShow.mode, rows: runOfShow.rows.map((row) => ({ ...row })) })}
            >
              <T id="beo-schedule.beo-schedule.edit-run-of-show">Edit run of show</T>
            </Button>
          )}
        </div>
      )}
    </>
  );
}
