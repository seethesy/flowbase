import { useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, Tooltip, XAxis, YAxis, type BarShapeProps } from "recharts";
import { T, useCopy } from "../../app/copy";
import { formatFigure, formatTick } from "./format";
import { barPath, cut, NARROW, niceTicks, spread, textWidth, ticksWidth, useWidth, type DataEnd, type EdgeLabel } from "./plot";
import { addUp, canPick, isMarked, seriesColor, targetAt, valueOf, type LineStyle, type ReportData, type ReportRow, type RowPick, type Series } from "./series";

// The charts reports are drawn with. Each takes a report's data, which has one
// unit, and draws it on one scale: there is no second axis to ask for. Every
// chart has a tooltip on hover, tap and keyboard focus (the arrow keys move
// through it, Escape closes it), names its series in a legend and beside their
// marks, and fits the width of its card.
export type ChartForm =
  // A trend over time. `joined`: each series has its own days, so its line runs
  // on across the ones it has no value for, and the tooltip names only the
  // series that has one. `kinds`: points of two kinds, solid and hollow. `tall`:
  // the main chart of its page, where there is room.
  | { form: "line"; joined?: boolean; kinds?: PointKinds; tall?: boolean }
  // Amounts side by side, one bar to a series. `rows`: bars across, for
  // categories with long names (event types, venues).
  | { form: "bar"; rows?: boolean }
  // Parts of a whole, one on another. `totals`: each stack's total over it, the
  // button that opens it where the report has a `pick`.
  | { form: "stacked"; totals?: boolean };

// How a line's points were recorded: solid, or hollow for the rows named.
export type PointKinds = { solid: string; hollow: string; hollowRows: ReadonlySet<string> };

const MARK = { bar: 24, gap: 2, line: 2, dot: 5, dotApart: 24, small: 4 };
const HEIGHT = 240;
const TALL = 400;
const TOP = 14;
const AXIS = 26;
// A style with its unit: Recharts measures a label by it, to know whether one
// with several words fits on a line.
const TICK = { fill: "var(--muted)", style: { fontSize: "11px" } };
const AXIS_LINE = { stroke: "var(--border-dark)" };
const BAND = { fill: "var(--soft)", stroke: "none" };
const TARGET = { stroke: "var(--muted)", strokeWidth: 1.5, strokeDasharray: "6 4" };
const DASHES: Record<LineStyle, string | undefined> = { solid: undefined, dashed: "9 5", dotted: "1 5" };

const ROW_STEPS: Partial<Record<string, string>> = { ArrowDown: "ArrowLeft", ArrowRight: "ArrowLeft", ArrowUp: "ArrowRight", ArrowLeft: "ArrowRight" };

// Recharts reads flat points; series are s0, s1, … so a key can hold anything.
type Point = { name: string; target: number | null } & Record<`s${number}`, number | null>;
const pointsOf = (data: ReportData): Point[] =>
  data.rows.map((row) => ({ name: row.key, target: targetAt(data.target, row.key), ...Object.fromEntries(data.series.map((series, index) => [`s${index}`, valueOf(row, series)])) }));
// One target across the whole chart; one of its own for each row is a line.
const levelTarget = ({ target }: ReportData) => (target && "value" in target ? target : undefined);

// The tallest and lowest a chart reaches, a stack counting as its whole.
function reach(data: ReportData, stacked: boolean): number[] {
  const values = data.rows.flatMap((row) => {
    const each = data.series.map((series) => valueOf(row, series) ?? 0);
    return stacked ? [addUp(each.filter((value) => value > 0)) ?? 0, addUp(each.filter((value) => value < 0)) ?? 0] : each;
  });
  return [...values, ...data.rows.flatMap((row) => targetAt(data.target, row.key) ?? [])];
}
const stackTotal = (row: ReportRow, data: ReportData) => addUp(data.series.map((series) => valueOf(row, series)));

export default function ReportChart({ data, label, pick, ...chart }: { data: ReportData; label: string; pick?: RowPick } & ChartForm) {
  const [ref, width] = useWidth();
  const [dismissed, setDismissed] = useState(false);
  const rows = chart.form === "bar" && Boolean(chart.rows);
  // Recharts steps through bars across backwards, and only on Left and Right:
  // there Down (and Right) go to the next one, Up (and Left) to the one before.
  const stepping = useRef(false);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (stepping.current) return;
    setDismissed(event.key === "Escape");
    const step = rows && ROW_STEPS[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    stepping.current = true;
    event.target.dispatchEvent(new window.KeyboardEvent("keydown", { key: step, bubbles: true }));
    stepping.current = false;
  };
  // Recharts opens the tooltip on the first focus only. On a later one Enter
  // opens it again, at the value it was on.
  const left = useRef(false);
  const onFocus = (event: FocusEvent<HTMLDivElement>) => {
    setDismissed(false);
    if (left.current) event.target.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    left.current = false;
  };
  const props = { data, label, width, pick, tip: dismissed ? false : undefined };
  const kinds = chart.form === "line" ? chart.kinds : undefined;
  return (
    <div className="report-chart" data-narrow={width > 0 && width < NARROW ? "" : undefined}>
      {(data.series.length > 1 || kinds || data.marked) && <Legend data={data} line={chart.form === "line"} kinds={kinds} />}
      <div ref={ref} className="report-chart__plot" onKeyDownCapture={onKeyDown} onPointerMove={() => setDismissed(false)} onFocus={onFocus} onBlur={() => { left.current = true; }}>
        {width > 0 && (rows ? <RowsPlot {...props} /> : (
          <ColumnsPlot {...props} form={chart.form} joined={chart.form === "line" && chart.joined} kinds={kinds}
            height={chart.form === "line" && chart.tall && width >= NARROW ? TALL : HEIGHT} totals={chart.form === "stacked" && Boolean(chart.totals)} />
        ))}
      </div>
    </div>
  );
}

const Swatch = ({ series, line = false }: { series: Series; line?: boolean }) =>
  <span className={line ? "report-swatch report-swatch--line" : "report-swatch"} data-line={line ? series.line : undefined}
    style={line ? { borderColor: seriesColor(series.color) } : { background: seriesColor(series.color) }} aria-hidden="true" />;
const KindSwatch = ({ hollow = false }: { hollow?: boolean }) =>
  <span className={hollow ? "report-swatch report-swatch--dot report-swatch--hollow" : "report-swatch report-swatch--dot"} aria-hidden="true" />;
const TargetSwatch = () => <span className="report-swatch report-swatch--target" aria-hidden="true" />;

function Legend({ data, line, kinds }: { data: ReportData; line: boolean; kinds?: PointKinds }) {
  return (
    <ul className="report-legend">
      {data.series.map((series) => <li key={series.key}><Swatch series={series} line={line} />{series.name}</li>)}
      {data.target && <li><TargetSwatch />{data.target.name}</li>}
      {data.marked && <li><span className="report-swatch report-swatch--marked" aria-hidden="true" />{data.marked.name}</li>}
      {kinds && <><li><KindSwatch />{kinds.solid}</li><li><KindSwatch hollow />{kinds.hollow}</li></>}
    </ul>
  );
}

// What a chart's tooltip says: the row's name, each series' number, a stack's
// total and the target. The same words for a pointer, a tap and the keyboard.
function Tip({ row, data, stacked, line, joined = false, kinds }: {
  row: ReportRow | undefined; data: ReportData; stacked: boolean; line: boolean; joined?: boolean; kinds?: PointKinds;
}) {
  if (!row) return null;
  const hollow = kinds?.hollowRows.has(row.key);
  const write = (value: number | null): ReactNode => (value === null ? "—" : formatFigure(value, data.unit));
  const total = stacked && data.series.length > 1 ? stackTotal(row, data) : null;
  const target = targetAt(data.target, row.key);
  return (
    <div className="report-tip" role="status">
      <span className="report-tip__title">{row.label}</span>
      {data.series.filter((series) => !joined || valueOf(row, series) !== null).map((series) => (
        <span className="report-tip__row" key={series.key}>
          {data.series.length > 1 && <Swatch series={series} line={line} />}
          <span>{series.name}</span><strong>{write(valueOf(row, series))}</strong>
        </span>
      ))}
      {row.note && <span>{row.note}</span>}
      {total !== null && <span className="report-tip__row"><span>{data.stackName ?? <T id="shared.report-card.total">Total</T>}</span><strong>{write(total)}</strong></span>}
      {data.target && target !== null && <span className="report-tip__row"><TargetSwatch /><span>{data.target.name}</span><strong>{write(target)}</strong></span>}
      {kinds && <span className="report-tip__row"><KindSwatch hollow={hollow} /><span>{hollow ? kinds.hollow : kinds.solid}</span></span>}
    </div>
  );
}

type PlotProps = { data: ReportData; label: string; width: number; tip: boolean | undefined; pick: RowPick | undefined };
const useChartLabel = (label: string) => useCopy("shared.report-card.chart-label", "{report}: chart. Use the arrow keys to read each value.", { report: label });

// Pressing a bar, or anywhere in its row or column, opens what is behind it.
// The keyboard has the row's button. Recharts holds pointer moves back a frame
// unless told not to: a tap would open the row pressed before it.
const pressing = (data: ReportData, pick: RowPick | undefined) => pick && {
  style: { cursor: "pointer" },
  throttledEvents: [],
  onClick: ({ activeLabel }: { activeLabel?: string | number }) => {
    const row = data.rows.find(({ key }) => key === activeLabel);
    if (row && canPick(pick, row)) pick.onPick(row);
  },
};

// Lines and standing bars: categories along the bottom, the scale at the left,
// each series (and the target) named at the right edge, by its last value.
function ColumnsPlot({ data, label, width, tip, pick, form, height, totals, joined = false, kinds }: PlotProps & {
  form: ChartForm["form"]; height: number; totals: boolean; joined?: boolean; kinds?: PointKinds;
}) {
  const name = useChartLabel(label);
  const line = form === "line";
  const stacked = form === "stacked";
  const ticks = niceTicks(reach(data, stacked), data.unit);
  const scale = ticksWidth(ticks, data.unit);
  const top = !totals ? TOP : pick ? 28 : 18;
  // The last value of each series, and of the target, is where its name goes.
  const marks = [
    ...(data.series.length > 1 ? data.series : []).map((series, index) => ({
      key: series.key, text: series.name,
      value: line ? lastValue(data.rows.map((row) => valueOf(row, series))) : lastBarHeight(data, series, index, stacked),
    })),
    ...(data.target ? [{ key: "target", text: data.target.name, value: lastValue(data.rows.map((row) => targetAt(data.target, row.key))) }] : []),
  ].flatMap(({ value, ...mark }) => (value === null ? [] : [{ ...mark, value }]));
  // A line's first and last points sit on the plot's edges, their labels
  // centred under them: each edge leaves room for half of one.
  const labels = new Map(data.rows.map((row) => [row.key, cut(row.short ?? row.label, 110)]));
  const half = (row: ReportRow | undefined) => (line && row ? Math.ceil(textWidth(labels.get(row.key)!) / 2) + 2 : 0);
  const left = Math.max(0, half(data.rows[0]) - scale);
  const right = Math.max(marks.length ? Math.min(Math.max(...marks.map(({ text }) => textWidth(text))) + 17, Math.round(width * 0.3)) : 12, half(data.rows.at(-1)));
  const plotWidth = Math.max(1, width - left - scale - right);
  const plotHeight = height - top - AXIS;
  const y = (value: number) => top + plotHeight * (1 - (value - ticks[0]) / (ticks[ticks.length - 1] - ticks[0]));
  const band = plotWidth / Math.max(1, data.rows.length);
  // Every label that has room; long ones are cut (the tooltip has them whole).
  const widest = Math.min(110, Math.max(...data.rows.map((row) => textWidth(row.short ?? row.label)), 0)) + 10;
  const every = Math.ceil(widest / band);
  // Where a row is across the plot: a line's points go from edge to edge.
  const count = data.rows.length;
  const x = (at: number) => left + scale + (!line ? band * (at + 0.5) : count > 1 ? (plotWidth * at) / (count - 1) : plotWidth / 2);
  const shared = {
    width, height, data: pointsOf(data), margin: { top, right, bottom: 0, left }, "aria-label": name, ...pressing(data, pick),
  };
  const level = levelTarget(data);
  const frame = (
    <>
      <CartesianGrid vertical={false} stroke="var(--border)" />
      <XAxis dataKey="name" height={AXIS} tick={TICK} tickLine={false} axisLine={ticks[0] < 0 ? false : AXIS_LINE} interval={every - 1} tickFormatter={(key: string) => labels.get(key) ?? ""} />
      <YAxis width={scale} tick={TICK} tickLine={false} axisLine={false} domain={[ticks[0], ticks[ticks.length - 1]]} ticks={ticks} interval={0} tickFormatter={(tick: number) => formatTick(tick, data.unit)} />
      <Tooltip active={tip} isAnimationActive={false} filterNull={false}
        cursor={line ? { stroke: "var(--border-dark)", strokeWidth: 1 } : BAND}
        content={({ active, label: key }) => <Tip row={active ? data.rows.find((row) => row.key === key) : undefined} data={data} stacked={stacked} line={line} joined={joined} kinds={kinds} />} />
      {/* Below zero is a loss: the baseline is where zero is, not the chart's foot. */}
      {ticks[0] < 0 && <ReferenceLine y={0} {...AXIS_LINE} />}
      {level && <ReferenceLine y={level.value} {...TARGET} />}
    </>
  );
  const dense = band < MARK.dotApart;
  return (
    <>
      {data.marked && <Marked data={data} x={x} half={line ? Math.min(16, plotWidth / Math.max(1, count - 1) / 2) : band / 2} top={top} height={plotHeight} width={width} />}
      <EdgeNames labels={spread(marks.map(({ value, ...mark }) => ({ ...mark, at: y(value) })), top, height - AXIS)} left={width - right + 9} />
      {line ? (
        <LineChart {...shared}>
          {frame}
          {data.target && !level && <Line type="linear" dataKey="target" name={data.target.name} {...TARGET} dot={false} activeDot={false} isAnimationActive={false} legendType="none" />}
          {data.series.map((series, index) => {
            const color = seriesColor(series.color);
            const dot = { r: MARK.dot, fill: color, stroke: "var(--surface)", strokeWidth: 2, strokeDasharray: "none" };
            const hollow = { fill: "var(--surface)", stroke: color };
            const kindOf = (at: number | undefined) => (kinds?.hollowRows.has(data.rows[at ?? -1]?.key ?? "") ? hollow : {});
            // Where the points say something of their own, each is drawn, smaller when they are close.
            const own = joined || kinds;
            return (
              <Line key={series.key} type="linear" dataKey={`s${index}`} name={series.name} stroke={color} strokeWidth={MARK.line}
                strokeDasharray={DASHES[series.line ?? "solid"]} strokeLinecap={series.line === "dotted" ? "round" : undefined}
                isAnimationActive={false} connectNulls={joined}
                activeDot={kinds ? ({ key, cx, cy, index: at }) => <circle key={key} {...dot} {...kindOf(at)} r={MARK.dot + 1} cx={cx} cy={cy} /> : { ...dot, r: MARK.dot + 1 }}
                // A point with no neighbour has no line to show it, so it always has its dot.
                dot={own ? ({ key, cx, cy, index: at }) => (cy == null ? <g key={key} /> : <circle key={key} {...dot} {...kindOf(at)} r={dense ? MARK.small : MARK.dot} cx={cx} cy={cy} data-point={kinds?.hollowRows.has(data.rows[at]?.key) ? "hollow" : "solid"} />)
                  : dense ? ({ key, cx, cy, index: at }) => (alone(data.rows, series, at) ? <circle key={key} {...dot} cx={cx} cy={cy} /> : <g key={key} />) : dot} />
            );
          })}
        </LineChart>
      ) : (
        <BarChart {...shared} barGap={MARK.gap} stackOffset={stacked ? "sign" : "none"}>
          {frame}
          {data.series.map((series, index) => (
            <Bar key={series.key} dataKey={`s${index}`} name={series.name} fill={seriesColor(series.color)} stackId={stacked ? "all" : undefined}
              barSize={barSize(band, stacked ? 1 : data.series.length)} isAnimationActive={false}
              shape={(bar: BarShapeProps) => <Mark bar={bar} data={data} series={index} stacked={stacked} />} />
          ))}
        </BarChart>
      )}
      {totals && <StackTotals data={data} pick={pick} x={x} y={y} band={band} />}
    </>
  );
}

// The page's period, a band behind the chart: named in the legend.
function Marked({ data, x, half, top, height, width }: { data: ReportData; x: (at: number) => number; half: number; top: number; height: number; width: number }) {
  const rows = data.rows.flatMap((row, at) => (isMarked(data, row.key) ? [at] : []));
  if (!rows.length) return null;
  const from = Math.max(0, x(rows[0]) - half);
  const to = Math.min(width, x(rows[rows.length - 1]) + half);
  return <div className="report-chart__marked" style={{ left: from, width: to - from, top, height }} aria-hidden="true" />;
}

// Each stack's total over it, as short as an axis writes it: every one that has
// room, and all of them where they open something.
function StackTotals({ data, pick, x, y, band }: { data: ReportData; pick: RowPick | undefined; x: (at: number) => number; y: (value: number) => number; band: number }) {
  const totals = data.rows.map((row) => stackTotal(row, data));
  const texts = totals.map((total) => (total ? formatTick(total, data.unit) : ""));
  const every = pick ? 1 : Math.ceil((Math.max(0, ...texts.map(textWidth)) + 4) / band);
  return (
    <div className="report-chart__totals">
      {data.rows.map((row, at) => {
        const total = totals[at];
        if (!total) return null;
        // Above what is over zero, whatever the total: a loss hangs below it.
        const tall = addUp(data.series.map((series) => Math.max(0, valueOf(row, series) ?? 0))) ?? 0;
        const place = { left: x(at), top: y(tall) };
        if (canPick(pick, row))
          return <button key={row.key} type="button" className="tap-target" style={{ ...place, maxWidth: band }} aria-label={`${pick.label(row)}: ${formatFigure(total, data.unit)}`} onClick={() => pick.onPick(row)}>{texts[at]}</button>;
        return at % every ? null : <span key={row.key} style={place} aria-hidden="true">{texts[at]}</span>;
      })}
    </div>
  );
}

// Bars across: a category to a row, its name at the left and its number at the
// bar's end (with several series, their names at the first row's ends), and its
// note under the bar.
function RowsPlot({ data, label, width, tip, pick }: PlotProps) {
  const name = useChartLabel(label);
  const ticks = niceTicks(reach(data, false), data.unit);
  const several = data.series.length > 1;
  const left = Math.min(Math.max(...data.rows.map((row) => textWidth(row.label)), 0) + 12, Math.round(width * 0.36));
  const ends = data.rows.slice(0, several ? 1 : undefined).flatMap((row, at) =>
    data.series.flatMap((series, index) => {
      const value = valueOf(row, series);
      return value === null && !several ? [] : [{ key: `${row.key}.${series.key}`, text: several ? series.name : formatFigure(value ?? 0, data.unit), value: value ?? 0, at, index }];
    }));
  const right = Math.min(Math.max(...ends.map((end) => textWidth(end.text)), 0) + 14, Math.round(width * 0.3));
  const count = data.series.length;
  const size = count > 1 ? 14 : 18;
  // A row with a note under its bar has room for it, and one that opens
  // something is tall enough to press.
  const apart = data.rows.some((row) => row.note) ? 17 : 7;
  const band = Math.max(pick ? 32 : 0, count * size + (count - 1) * MARK.gap + 2 * apart);
  const level = levelTarget(data);
  const top = level ? 20 : 4;
  const height = top + band * data.rows.length + AXIS;
  const plotWidth = Math.max(1, width - left - right);
  const [low, high] = [ticks[0], ticks[ticks.length - 1]];
  const x = (value: number) => left + (plotWidth * (value - low)) / (high - low);
  const labels = new Map(data.rows.map((row) => [row.key, cut(row.label, left - 12)]));
  const every = Math.ceil((ticksWidth(ticks, data.unit) + 4) / (plotWidth / (ticks.length - 1)));
  return (
    <>
      <div className="report-chart__names" aria-hidden="true">
        {ends.map((end) => (
          <span key={end.key} style={{ left: x(Math.max(0, end.value)) + 6, top: top + band * (end.at + 0.5) + (end.index - (count - 1) / 2) * (size + MARK.gap), maxWidth: width - x(Math.max(0, end.value)) - 6 }}>{end.text}</span>
        ))}
        {/* From where the bars start, or further left where it needs the room. */}
        {data.rows.map((row, at) => row.note && (
          <span key={row.key} className="is-note" style={{ left: Math.max(0, Math.min(left, width - textWidth(row.note))), top: top + band * (at + 1) - apart + 8, right: 0 }}>{row.note}</span>
        ))}
        {level && <span className="is-over" style={{ left: x(level.value), top: 8 }}>{level.name}</span>}
      </div>
      <BarChart layout="vertical" width={width} height={height} data={pointsOf(data)} margin={{ top, right, bottom: 0, left: 0 }} barGap={MARK.gap} aria-label={name} {...pressing(data, pick)}>
        <CartesianGrid horizontal={false} stroke="var(--border)" />
        <XAxis type="number" height={AXIS} tick={TICK} tickLine={false} axisLine={false} domain={[low, high]} ticks={ticks} interval={every - 1} tickFormatter={(tick: number) => formatTick(tick, data.unit)} />
        <YAxis type="category" dataKey="name" width={left} tick={TICK} tickLine={false} axisLine={low < 0 ? false : AXIS_LINE} interval={0}
          // A name that opens its row is a button over the axis.
          tickFormatter={(key: string) => (pick && canPick(pick, data.rows.find((row) => row.key === key)!) ? "" : labels.get(key) ?? "")} />
        <Tooltip active={tip} isAnimationActive={false} filterNull={false} cursor={BAND}
          content={({ active, label: key }) => <Tip row={active ? data.rows.find((row) => row.key === key) : undefined} data={data} stacked={false} line={false} />} />
        {low < 0 && <ReferenceLine x={0} {...AXIS_LINE} />}
        {level && <ReferenceLine x={level.value} {...TARGET} />}
        {data.series.map((series, index) => (
          <Bar key={series.key} dataKey={`s${index}`} name={series.name} fill={seriesColor(series.color)} barSize={size} isAnimationActive={false}
            shape={(bar: BarShapeProps) => <Mark bar={bar} data={data} series={index} stacked={false} rows />} />
        ))}
      </BarChart>
      {/* After the chart, which would cover them. */}
      {pick && (
        <div className="report-chart__picks">
          {data.rows.map((row, at) => canPick(pick, row) && (
            <button key={row.key} type="button" style={{ top: top + band * at, height: band, width: left - 6 }} aria-label={pick.label(row)} title={row.label} onClick={() => pick.onPick(row)}>
              <span>{labels.get(row.key)}</span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

// Drawn before the chart, so a tooltip covers them.
function EdgeNames({ labels, left }: { labels: readonly EdgeLabel[]; left: number }) {
  return (
    <div className="report-chart__names" aria-hidden="true">
      {labels.map((label) => <span key={label.key} style={{ left, top: label.at, right: 0 }}>{label.text}</span>)}
    </div>
  );
}

const barSize = (band: number, count: number) => Math.max(2, Math.min(MARK.bar, Math.floor((band * 0.7 - MARK.gap * (count - 1)) / count)));

// One bar: square where it starts, rounded where its number is. In a stack only
// the outermost part is rounded, and a gap keeps each part off the one under it.
function Mark({ bar, data, series, stacked, rows = false }: { bar: BarShapeProps; data: ReportData; series: number; stacked: boolean; rows?: boolean }) {
  // `index` counts only the bars drawn, leaving out unknown values.
  const row = data.rows[bar.originalDataIndex];
  const value = row && valueOf(row, data.series[series]);
  if (!value) return null;
  const box = {
    x: Math.min(bar.x, bar.x + bar.width), y: Math.min(bar.y, bar.y + bar.height),
    width: Math.abs(bar.width), height: Math.abs(bar.height),
  };
  const same = (other: Series) => Math.sign(valueOf(row, other) ?? 0) === Math.sign(value);
  const outermost = !stacked || !data.series.slice(series + 1).some(same);
  const end: DataEnd = !outermost ? null : rows ? (value > 0 ? "right" : "left") : value > 0 ? "top" : "bottom";
  if (stacked && data.series.slice(0, series).some(same)) {
    const gap = Math.min(MARK.gap, Math.max(0, box.height - 1));
    box.height -= gap;
    if (value < 0) box.y += gap;
  }
  return <path d={barPath(box, end)} fill={bar.fill} data-bar={data.series[series].key} />;
}

// Where a series' name goes at the right edge: by its line's last point, or by
// its bar in the last column.
const lastValue = (values: readonly (number | null)[]) => values.findLast((value) => value !== null) ?? null;
function lastBarHeight(data: ReportData, series: Series, index: number, stacked: boolean): number | null {
  const row = data.rows[data.rows.length - 1];
  const value = row ? valueOf(row, series) : null;
  if (value === null || !stacked) return value;
  if (!value) return null;
  const under = addUp(data.series.slice(0, index).map((other) => valueOf(row, other) ?? 0).filter((other) => Math.sign(other) === Math.sign(value))) ?? 0;
  return under + value / 2;
}
const alone = (rows: readonly ReportRow[], series: Series, at: number | undefined) =>
  at !== undefined && rows[at] !== undefined && valueOf(rows[at], series) !== null
  && [rows[at - 1], rows[at + 1]].every((near) => !near || valueOf(near, series) === null);
