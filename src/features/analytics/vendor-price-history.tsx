import { useId, useMemo, useState, type ReactNode } from "react";
import { Plural, T, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { formatFigure } from "../../components/reports/format";
import { ReportCard } from "../../components/reports/report-card";
import { reportStatus, useSettled, type ReportStatus, type ReportWords } from "../../components/reports/report-state";
import { colorSeries, type ReportData } from "../../components/reports/series";
import { Dropdown } from "../../components/ui/Dropdown";
import { SegmentedControl } from "../../components/ui/segmented-control";
import { vendorPricesApi } from "../../services/vendor-prices";
import { answerValue, notAllowed, type Answer } from "../../../shared/analytics";
import { describeRange } from "../../../shared/report-periods";
import { utcToBusinessTime } from "../../../shared/time";
import { priceReport, type PriceReport, type PriceSource, type VendorPrices } from "../../../shared/vendor-prices";
import { PerUnit, PriceTable, RecipesChanged, useSourceNames } from "./vendor-price-tables";
import "./vendor-price-history.css";

// Vendor Price History: an item's prices as a line to a vendor, in one common
// unit, then what the latest change does to the recipes that use the item. All
// of it is worked out in shared/vendor-prices.ts.
const title = <T id="analytics.vendor-prices.title">Vendor Price History</T>;
// Its prices are shown from the first to the last, and belong to no event.
const ignores = ["period", "event_type"] as const;
const nothing: Answer = { state: "no_records", records: 0, leftOut: [] };

export function VendorPriceHistory() {
  const { can } = usePermissions();
  return can("costs.read") ? <PriceHistory /> : <PriceCard status={notAllowed} />;
}

function PriceHistory() {
  const [picked, setPicked] = useState<string>();
  const [source, setSource] = useState<PriceSource>("all");
  const items = useResource(["vendor-prices", "items"], vendorPricesApi.items);
  // It starts on the item whose price was recorded last, and stays on it when
  // another item's price comes in.
  if (picked === undefined && items.data?.length) setPicked(items.data[0].id);
  const item = items.data?.find(({ id }) => id === picked) ?? items.data?.[0];
  const history = useResource(["vendor-prices", item?.id], () => vendorPricesApi.get(item!.id), { enabled: Boolean(item) });
  const report = useMemo(() => history.data && priceReport(history.data, source), [history.data, source]);
  const status = useSettled(
    !items.data ? reportStatus(items, () => nothing)
      : !item ? nothing
        : reportStatus(history, () => report?.answer ?? nothing));
  return (
    <PriceCard status={status} item={item?.name} source={source} history={history.data} report={report}
      controls={item && status.state !== "not_allowed" && (
        <>
          <ItemPicker value={item.id} options={items.data!} onChange={setPicked} />
          <SourceFilter value={source} onChange={setSource} />
        </>
      )} />
  );
}

function ItemPicker({ value, options, onChange }: { value: string; options: readonly { id: string; name: string }[]; onChange: (id: string) => void }) {
  const label = useId();
  return (
    <div className="vendor-prices__item">
      <span className="report-filters__name" id={label}><T id="analytics.vendor-prices.item">Item</T></span>
      <Dropdown searchable aria-labelledby={label} value={value} onValueChange={onChange}
        options={options.map(({ id, name }) => ({ value: id, label: name, text: name }))} />
    </div>
  );
}

function SourceFilter({ value, onChange }: { value: PriceSource; onChange: (source: PriceSource) => void }) {
  const names = useSourceNames();
  return (
    <span className="vendor-prices__source">
      <SegmentedControl quiet label={useCopy("analytics.vendor-prices.prices-to-show", "Prices to Show")} value={value} onChange={onChange}
        options={[
          { value: "all", label: useCopy("analytics.vendor-prices.all-prices", "All Prices") },
          { value: "receiving", label: names.receiving },
          { value: "manual", label: names.manual },
        ]} />
    </span>
  );
}

// The report card, whatever it has to show. `item` is the name of the one picked.
function PriceCard({ status, item, source = "all", history, report, controls }: {
  status: ReportStatus; item?: string; source?: PriceSource; history?: VendorPrices; report?: PriceReport; controls?: ReactNode;
}) {
  const names = useSourceNames();
  const unknown = useCopy("analytics.vendor-prices.unknown-vendor", "Unknown Vendor");
  const category = useCopy("analytics.vendor-prices.date", "Date");
  const day = (at: string) => utcToBusinessTime(new Date(at)).date;
  const dates = report?.prices.map(({ at }) => day(at)) ?? [];
  const data: ReportData | null = report?.rows.length ? {
    category, unit: "unit_price", rows: report.rows,
    // A line the filter leaves nothing of goes; the others keep their colours.
    series: colorSeries(report.lines.map(({ key, name }) => ({ key, name: name ?? unknown }))).filter(({ key }) => report.rows.some(({ values }) => key in values)),
  } : null;
  const words: ReportWords = {
    none: source === "receiving" && item ? <T id="analytics.vendor-prices.none-received" values={{ item }}>{"No received price for {item} yet."}</T>
      : source === "manual" && item ? <T id="analytics.vendor-prices.none-by-hand" values={{ item }}>{"No price edited by hand for {item} yet."}</T>
        : <T id="analytics.vendor-prices.none">No prices recorded yet.</T>,
    counted: (count) => <Plural id="analytics.vendor-prices.counted" count={count} one="{count} price" other="{count} prices" />,
  };
  const loaded = history && report && status.state !== "loading";
  return (
    <ReportCard title={title} basis="price_date" ignores={ignores} status={status} data={data} words={words} controls={controls}
      period={dates.length ? describeRange({ from: dates[0], to: dates[dates.length - 1] }) : ""}
      chart={{
        form: "line", joined: true,
        kinds: { solid: names.receiving, hollow: names.manual, hollowRows: new Set(report?.prices.flatMap((price) => (price.source === "manual" ? [price.id] : []))) },
      }}
      summary={loaded && <Summary item={history.item} report={report} source={source} />}
      table={loaded && <PriceTable item={history.item} prices={report.prices} />}
      calculation={<Calculation />}
      below={<>
        {loaded && <OffTheChart report={report} />}
        {(loaded || status.state === "loading") && <RecipesChanged history={loaded ? history : undefined} report={report} />}
      </>} />
  );
}

// Each source's words for the only price it has, and for the one a price is
// compared with, which the filter chooses too.
const only: Record<PriceSource, ReactNode> = {
  all: <T id="analytics.vendor-prices.only-price">its only price so far</T>,
  receiving: <T id="analytics.vendor-prices.only-received">its only received price so far</T>,
  manual: <T id="analytics.vendor-prices.only-by-hand">its only price edited by hand so far</T>,
};
const earlier: Record<PriceSource, ReactNode> = {
  all: <T id="analytics.vendor-prices.price-before">the price before it</T>,
  receiving: <T id="analytics.vendor-prices.received-before">the received price before it</T>,
  manual: <T id="analytics.vendor-prices.by-hand-before">the edited price before it</T>,
};

// "Prosecco is $2.50 per bottle from Harbor Wine, up $0.50 (25%) on the price
// before it."
function Summary({ item, report: { latest, change }, source }: { item: VendorPrices["item"]; report: PriceReport; source: PriceSource }) {
  if (!latest) return null;
  const values = {
    item: item.name, price: formatFigure(latest.perUnitCents, "unit_price"), unit: <PerUnit item={item} />,
    vendor: latest.supplier.name ?? <T id="analytics.vendor-prices.an-unknown-vendor">an unknown vendor</T>,
  };
  const price = source === "receiving" ? <T id="analytics.vendor-prices.latest-received" values={values}>{"{item}'s latest received price is {price} {unit} from {vendor}"}</T>
    : source === "manual" ? <T id="analytics.vendor-prices.latest-by-hand" values={values}>{"{item}'s latest price edited by hand is {price} {unit} from {vendor}"}</T>
      : <T id="analytics.vendor-prices.latest-price" values={values}>{"{item} is {price} {unit} from {vendor}"}</T>;
  return <T id="analytics.vendor-prices.summary" values={{ price, change: change ? <Move change={change} before={earlier[source]} /> : only[source] }}>{"{price}, {change}."}</T>;
}

function Move({ change, before }: { change: NonNullable<PriceReport["change"]>; before: ReactNode }) {
  const [cents, share] = [answerValue(change.amount) ?? 0, answerValue(change.percent)];
  if (!cents) return <T id="analytics.vendor-prices.same-as" values={{ before }}>{"the same as {before}"}</T>;
  const amount = [formatFigure(Math.abs(cents), "unit_price"), share !== null && `(${formatFigure(Math.abs(share), "percent")})`].filter(Boolean).join(" ");
  return cents > 0 ? <T id="analytics.vendor-prices.up" values={{ amount, before }}>{"up {amount} on {before}"}</T>
    : <T id="analytics.vendor-prices.down" values={{ amount, before }}>{"down {amount} on {before}"}</T>;
}

// The vendors past the lines a chart can tell apart: never dropped in silence.
function OffTheChart({ report }: { report: PriceReport }) {
  if (!report.latest || !report.unlined) return null;
  return (
    <p className="report-count">
      {report.rows.length ? <Plural id="analytics.vendor-prices.more-vendors" count={report.unlined} one="{count} more vendor is in the table." other="{count} more vendors are in the table." />
        : <T id="analytics.vendor-prices.not-on-chart">These prices are from vendors the chart has no line for. They are in the table.</T>}
    </p>
  );
}

const Calculation = () => (
  <>
    <T id="analytics.vendor-prices.how-unit">Each price is what was paid divided by how much its own pack held, in the unit the item is stocked in; an item stocked by the case is compared by what one of it costs. That way a case of 12 and a case of 15 can be compared.</T>{" "}
    <T id="analytics.vendor-prices.how-source">Received prices came in with a vendor's order; the others were edited by hand on the item.</T>{" "}
    <T id="analytics.vendor-prices.how-flagged">A price whose pack can't be converted to that unit, or wasn't recorded for an item that has been bought in packs, says "Unit not comparable" and is left off the line.</T>{" "}
    <T id="analytics.vendor-prices.how-change">The change is from the comparable price before the latest one shown, whichever vendor each is from.</T>{" "}
    <T id="analytics.vendor-prices.how-recipes">A recipe's change is that change times what the recipe uses of the item, and divided by its servings. Only recipes with the item as an ingredient are listed.</T>
  </>
);
