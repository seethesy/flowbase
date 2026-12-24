import { ArrowRight } from "lucide-react";
import { T, useCopy } from "../../app/copy";
import { formatFigure } from "./format";
import { valueOf, type ReportData } from "./series";

// A step as a percentage of the one before it; null for the first step, or when
// nothing reached the step before.
export function shareOfBefore(data: ReportData, index: number): number | null {
  const [now, before] = [index, index - 1].map((at) => (data.rows[at] ? valueOf(data.rows[at], data.series[0]) : null));
  return now === null || !before ? null : (now * 100) / before;
}

// Steps in order, each with its number and the share that came on from the step
// before. Every number is on its face, so there is nothing to point at for more.
export function Funnel({ data, label }: { data: ReportData; label: string }) {
  const name = useCopy("shared.funnel.label", "{report}: Steps", { report: label });
  return (
    <ol className="report-funnel" aria-label={name}>
      {data.rows.map((row, index) => {
        const value = valueOf(row, data.series[0]);
        const share = shareOfBefore(data, index);
        return (
          <li key={row.key}>
            {index > 0 && (
              <span className="report-funnel__share">
                <ArrowRight size={12} aria-hidden="true" />
                <span aria-hidden="true">{share === null ? "—" : formatFigure(share, "percent")}</span>
                <span className="sr-only">
                  {share === null
                    ? <T id="shared.funnel.no-share">Nothing reached the step before.</T>
                    : <T id="shared.funnel.share" values={{ share: formatFigure(share, "percent") }}>{"{share} of the step before"}</T>}
                </span>
              </span>
            )}
            <span className="report-funnel__step">
              <span className="report-funnel__name">{row.label}</span>
              <strong>{value === null ? "—" : formatFigure(value, data.unit)}</strong>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
