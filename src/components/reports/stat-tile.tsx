import type { ReactNode } from "react";
import { ArrowDown, ArrowUp, Check, Minus } from "lucide-react";
import { answerValue, type Answer, type FigureChange } from "../../../shared/analytics";
import { joined, T } from "../../app/copy";
import { describeChange, formatChange, formatFigure, roundedMove, type Unit } from "./format";
import { reportBases, type ReportBasis } from "./report-card";
import { hasNumber, isCounted, RecordCount, ReportState, useSettled, type ReportStatus, type ReportWords } from "./report-state";
import "./reports.css";

// How a figure moved. `since`: the earlier period, in words: "March 2026".
// `was`: its own number then, written under the move. `upIsGood`: the arrow and
// the move take a colour, for a figure whose rise is good news.
type Move = { by: FigureChange; since: string; was?: Answer; upIsGood?: boolean };

// One figure on its own: the number, how it moved since an earlier period, how
// far it is to a target, and how many records are behind it. The arrow, the sign
// and the words say the direction, never a colour alone.
export function StatTile({ label, status: given, unit, words, change, target, noTarget, basis, pick }: {
  label: ReactNode;
  status: ReportStatus;
  unit: Unit;
  words: ReportWords;
  change?: Move;
  // Null says there is none, in `noTarget`'s words where it has a reason.
  target?: number | null;
  noTarget?: ReactNode;
  // Which date puts a record in the period.
  basis?: ReportBasis;
  // Pressing the tile shows its figure in the report beside it; `chosen` is the
  // one on show.
  pick?: { chosen: boolean; onPick: () => void };
}) {
  const status = useSettled(given);
  return (
    <section className={pick?.chosen ? "panel report-stat is-chosen" : "panel report-stat"}>
      <h2 className="report-stat__label">
        {pick ? <button type="button" className="report-stat__pick" aria-pressed={pick.chosen} onClick={pick.onPick}>{label}</button> : label}
        {pick?.chosen && <span className="report-stat__chosen"><Check size={13} aria-hidden="true" /><T id="shared.stat-tile.shown">Shown</T></span>}
      </h2>
      <div className="report-stat__number">
        {hasNumber(status) ? <strong className="report-stat__value">{formatFigure(status.value, unit)}</strong> : <ReportState compact status={status} words={words} />}
        {isCounted(status) && change && <Change {...change} unit={unit} known={hasNumber(status)} />}
      </div>
      {isCounted(status) && target !== undefined && (
        target === null ? <p className="report-stat__target">{noTarget ?? <T id="shared.stat-tile.no-target">No target set.</T>}</p>
          : <Target value={hasNumber(status) ? status.value : null} target={target} unit={unit} />
      )}
      <RecordCount status={status} words={words} basis={basis && reportBases[basis]} />
    </section>
  );
}

function Change({ by, since, was, upIsGood = false, unit, known }: Move & { unit: Unit; known: boolean }) {
  const words = describeChange(by, unit);
  const before = was && (
    <p className="report-stat__was">
      {answerValue(was) === null && was.state !== "no_records" ? null
        : <T id="shared.stat-tile.was" values={{ since, was: answerValue(was) === null ? <T id="shared.stat-tile.was-none">none</T> : formatFigure(answerValue(was)!, unit) }}>{"{since}: {was}"}</T>}
    </p>
  );
  // With no number now there is nothing to compare: only what it was.
  if (words === null)
    return known ? <p className="report-stat__change"><T id="shared.stat-tile.no-change" values={{ since }}>{"Not enough data to compare with {since}."}</T></p> : before;
  const moved = roundedMove(answerValue(by.amount) ?? 0, unit);
  const Icon = moved > 0 ? ArrowUp : moved < 0 ? ArrowDown : Minus;
  const change = unit !== "percent" && answerValue(by.percent) === null
    ? <T id="shared.stat-tile.no-percentage" values={{ change: words }}>{"{change} (percentage: not enough data)"}</T> : words;
  return (
    <>
      <p className="report-stat__change" data-move={!upIsGood || !moved ? undefined : moved > 0 ? "up" : "down"}>
        <Icon size={13} aria-hidden="true" />
        <span>
          {moved === 0
            ? <T id="shared.stat-tile.same" values={{ since }}>{"The same as {since}"}</T>
            : was ? change : <T id="shared.stat-tile.change" values={{ change, since }}>{"{change} on {since}"}</T>}
        </span>
      </p>
      {moved !== 0 && before}
    </>
  );
}

// The target, how much of it the number comes to and what is missing. Between
// percentages that is points.
function Target({ value, target, unit }: { value: number | null; target: number; unit: Unit }) {
  const goal = <T id="shared.stat-tile.target" values={{ target: formatFigure(target, unit) }}>{"Target {target}"}</T>;
  if (value === null) return <p className="report-stat__target">{goal}</p>;
  const gap = roundedMove(target - value, unit);
  const size = unit === "percent" ? formatChange(Math.abs(gap), unit).replace("+", "") : formatFigure(Math.abs(gap), unit);
  return (
    <div className="report-stat__target">
      <span className="report-meter" aria-hidden="true"><span style={{ width: `${Math.max(0, Math.min(100, (value * 100) / target))}%` }} /></span>
      <span>
        {joined([
          <span key="goal">{goal}</span>,
          <span key="gap">
            {gap > 0 ? <T id="shared.stat-tile.to-go" values={{ gap: size }}>{"{gap} to go"}</T>
              : gap < 0 ? <T id="shared.stat-tile.over" values={{ gap: size }}>{"{gap} over"}</T>
              : <T id="shared.stat-tile.met">met</T>}
          </span>,
        ])}
      </span>
    </div>
  );
}
