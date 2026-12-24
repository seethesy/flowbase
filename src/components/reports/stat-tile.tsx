import type { ReactNode } from "react";
import { ArrowDown, ArrowUp, Minus } from "lucide-react";
import { answerValue, type FigureChange } from "../../../shared/analytics";
import { T } from "../../app/copy";
import { describeChange, formatFigure, roundedMove, type Unit } from "./format";
import { hasNumber, RecordCount, ReportState, useSettled, type ReportStatus, type ReportWords } from "./report-state";
import "./reports.css";

// One figure on its own: the number, how it moved since an earlier period, how
// far it is to a target, and how many records are behind it. The arrow and the
// words say the direction; it takes no status colour, because whether up is
// good depends on the figure.
export function StatTile({ label, status: given, unit, words, change, target }: {
  label: ReactNode;
  status: ReportStatus;
  unit: Unit;
  words: ReportWords;
  // `since`: the earlier period, in words: "March 2026".
  change?: { by: FigureChange; since: string };
  target?: number;
}) {
  const status = useSettled(given);
  return (
    <section className="panel report-stat">
      <h2 className="report-stat__label">{label}</h2>
      {hasNumber(status) ? (
        <>
          <strong className="report-stat__value">{formatFigure(status.value, unit)}</strong>
          {change && <Change {...change} unit={unit} />}
          {target !== undefined && target > 0 && (
            <div className="report-stat__target">
              <span className="report-meter" aria-hidden="true"><span style={{ width: `${Math.max(0, Math.min(100, (status.value * 100) / target))}%` }} /></span>
              <span>
                <T id="shared.stat-tile.of-target" values={{ share: formatFigure((status.value * 100) / target, "percent"), target: formatFigure(target, unit) }}>
                  {"{share} of the {target} target"}
                </T>
              </span>
            </div>
          )}
        </>
      ) : <ReportState compact status={status} words={words} />}
      <RecordCount status={status} words={words} />
    </section>
  );
}

function Change({ by, since, unit }: { by: FigureChange; since: string; unit: Unit }) {
  const words = describeChange(by, unit);
  if (words === null)
    return <p className="report-stat__change"><T id="shared.stat-tile.no-change" values={{ since }}>{"Not enough data to compare with {since}."}</T></p>;
  const moved = roundedMove(answerValue(by.amount) ?? 0, unit);
  const Icon = moved > 0 ? ArrowUp : moved < 0 ? ArrowDown : Minus;
  return (
    <p className="report-stat__change">
      <Icon size={13} aria-hidden="true" />
      <span>
        {moved === 0
          ? <T id="shared.stat-tile.same" values={{ since }}>{"The same as {since}"}</T>
          : <T id="shared.stat-tile.change" values={{ change: words, since }}>{"{change} on {since}"}</T>}
      </span>
    </p>
  );
}
