import { useId, type ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import { T, useCopy } from "../../app/copy";
import { formatFigure } from "./format";
import { valueOf, type ReportData } from "./series";

// `detail`: what happened between a step and the one before it, for the steps'
// shares to open. One is always open: the one before the last to begin with.
export type FunnelForm = { form: "funnel"; detail?: (row: number) => ReactNode };

// A step as a percentage of the one before it; null for the first step, or when
// nothing reached the step before.
export function shareOfBefore(data: ReportData, index: number): number | null {
  const [now, before] = [index, index - 1].map((at) => (data.rows[at] ? valueOf(data.rows[at], data.series[0]) : null));
  return now === null || !before ? null : (now * 100) / before;
}

// Steps in order, each with its number and the share that came on from the step
// before. Every number is on its face, so there is nothing to point at for more:
// with a `detail` the shares are buttons, and the one pressed (`picked`, which
// the card keeps) has its detail under the steps.
export function Funnel({ data, label, detail, picked: chosen, onPick }: {
  data: ReportData; label: string; picked: number | null; onPick: (row: number) => void;
} & Pick<FunnelForm, "detail">) {
  const name = useCopy("shared.funnel.label", "{report}: Steps", { report: label });
  const picked = chosen ?? Math.max(1, data.rows.length - 2);
  const id = useId();
  return (
    <div>
      <ol className="report-funnel" aria-label={name}>
        {data.rows.map((row, index) => {
          const value = valueOf(row, data.series[0]);
          return (
            <li key={row.key}>
              {index > 0 && (detail ? (
                <button type="button" className="report-funnel__share" aria-pressed={picked === index} aria-controls={id} onClick={() => onPick(index)}>
                  <Share value={shareOfBefore(data, index)} between={{ from: data.rows[index - 1].label, to: row.label }} />
                </button>
              ) : <span className="report-funnel__share"><Share value={shareOfBefore(data, index)} /></span>)}
              <span className="report-funnel__step">
                <span className="report-funnel__name">{row.label}</span>
                <strong>{value === null ? "—" : formatFigure(value, data.unit)}</strong>
              </span>
            </li>
          );
        })}
      </ol>
      {detail && <div id={id} className="report-detail" aria-live="polite">{detail(picked)}</div>}
    </div>
  );
}

// `between`: the two steps, for a share that is a button and has to name itself.
function Share({ value, between }: { value: number | null; between?: { from: string; to: string } }) {
  const share = value === null ? null : formatFigure(value, "percent");
  return (
    <>
      <ArrowRight size={12} aria-hidden="true" />
      <span aria-hidden="true">{share ?? "—"}</span>
      <span className="sr-only">
        {between && <><T id="shared.funnel.between" values={between}>{"{from} to {to}:"}</T>{" "}</>}
        {share === null
          ? <T id="shared.funnel.no-share">Nothing reached the step before.</T>
          : <T id="shared.funnel.share" values={{ share }}>{"{share} of the step before"}</T>}
      </span>
    </>
  );
}

// A step's detail: which two steps it is between, and a few facts of it, each a
// number with a line that says what it is of.
export function StepDetail({ title, facts }: { title: ReactNode; facts: readonly { key: string; name: ReactNode; value: ReactNode; note?: ReactNode }[] }) {
  return (
    <>
      <p>{title}</p>
      <dl>
        {facts.map((fact) => (
          <div key={fact.key}>
            <dt>{fact.name}</dt>
            <dd><strong>{fact.value}</strong>{fact.note}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
