import { useId, type ReactNode } from "react";
import { T, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { describeChange, formatCell, formatChange, formatFigure } from "../../components/reports/format";
import { RecordBubble } from "../../components/shared";
import { CardPlaceholder } from "../../components/shared/loading";
import { TableScroll } from "../../components/shared/table-scroll";
import { answerValue } from "../../../shared/analytics";
import { packLabel, type CostChange } from "../../../shared/inventory";
import { formatBusinessDate } from "../../../shared/time";
import { recipeChanges, unitName, type ComparedPrice, type PricedRecipe, type PriceReport, type RecipeChange, type VendorPrices } from "../../../shared/vendor-prices";

// The two tables of Vendor Price History: every price, and the recipes the
// latest change reaches.

// How a price was recorded, in the filter, the legend and the table.
export const useSourceNames = (): Record<CostChange["source"], string> => ({
  receiving: useCopy("analytics.vendor-prices.received", "Received"),
  manual: useCopy("analytics.vendor-prices.edited-by-hand", "Edited By Hand"),
});

// "per bottle", or "each" for an item that is counted and has no better word.
export function PerUnit({ item }: { item: VendorPrices["item"] }) {
  const unit = unitName(item);
  return unit ? <T id="analytics.vendor-prices.per-unit" values={{ unit }}>{"per {unit}"}</T> : <T id="analytics.vendor-prices.each">each</T>;
}

const notComparable = <T id="analytics.vendor-prices.unit-not-comparable">Unit not comparable</T>;

// Every price, newest first, also the ones the chart can't draw.
export function PriceTable({ item, prices }: { item: VendorPrices["item"]; prices: readonly ComparedPrice[] }) {
  const label = useCopy("analytics.vendor-prices.title", "Vendor Price History");
  const names = useSourceNames();
  const { can } = usePermissions();
  const unit = unitName(item);
  const columns: { key: string; name: ReactNode; numeric?: boolean; cell: (price: ComparedPrice) => ReactNode }[] = [
    {
      key: "vendor", name: <T id="analytics.vendor-prices.vendor">Vendor</T>,
      cell: ({ supplier: { name }, vendorId }) => (vendorId && can("vendors.read") ? <RecordBubble kind="vendor" id={vendorId}>{name}</RecordBubble>
        : name ?? <T id="analytics.vendor-prices.unknown-vendor">Unknown Vendor</T>),
    },
    { key: "pack", name: <T id="analytics.vendor-prices.pack">Pack</T>, cell: (price) => packLabel(price) ?? "—" },
    { key: "price", name: <T id="analytics.vendor-prices.price">Price</T>, numeric: true, cell: ({ costCents }) => formatCell(costCents, "money", true) },
    {
      key: "unit", numeric: true,
      name: unit ? <T id="analytics.vendor-prices.per-unit-column" values={{ unit }}>{"Per {unit}"}</T> : <T id="analytics.vendor-prices.each-column">Each</T>,
      cell: ({ perUnitCents }) => (perUnitCents === null ? notComparable : formatFigure(perUnitCents, "unit_price")),
    },
    { key: "source", name: <T id="analytics.vendor-prices.how-recorded">How It Was Recorded</T>, cell: ({ source }) => names[source] },
  ];
  return (
    <TableScroll className="report-table report-table--wide vendor-prices__table">
      <table aria-label={label}>
        <thead>
          <tr>
            <th scope="col"><T id="analytics.vendor-prices.date">Date</T></th>
            {columns.map(({ key, name, numeric }) => <th key={key} scope="col" data-numeric={numeric}>{name}</th>)}
          </tr>
        </thead>
        <tbody>
          {[...prices].reverse().map((price) => (
            <tr key={price.id}>
              <th scope="row">{formatBusinessDate(price.at)}</th>
              {columns.map(({ key, name, numeric, cell }) => (
                // In a narrow card the headings go and each value has its name beside it.
                <td key={key} data-numeric={numeric}><span className="report-table__name">{name}</span><span>{cell(price)}</span></td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

// What the latest change does to each recipe that uses the item. Without a
// `history` it is still on its way. Someone who may not see recipes has none of it.
export function RecipesChanged({ history, report }: { history?: VendorPrices; report?: PriceReport }) {
  const heading = useId();
  const { can } = usePermissions();
  if (!can("recipes.read")) return null;
  return (
    <section className="vendor-prices__recipes" aria-labelledby={heading}>
      <h3 id={heading}><T id="analytics.vendor-prices.recipes">Recipes This Changes</T></h3>
      {history?.recipes && report ? <RecipeTable item={history.item} recipes={history.recipes} change={report.change} compared={report.latest !== null} heading={heading} /> : <CardPlaceholder lines={3} />}
    </section>
  );
}

function RecipeTable({ item, recipes, change, compared, heading }: {
  item: VendorPrices["item"]; recipes: readonly PricedRecipe[]; change: PriceReport["change"]; compared: boolean; heading: string;
}) {
  const cents = change && answerValue(change.amount);
  const instead = !recipes.length ? <T id="analytics.vendor-prices.no-recipes" values={{ item: item.name }}>{"No recipe uses {item}."}</T>
    : cents === 0 ? <T id="analytics.vendor-prices.no-difference">The latest price is the same as the one before it, so no recipe's cost changes.</T>
      : cents !== null ? null
        : compared ? <T id="analytics.vendor-prices.one-price">There is only one price to go by, so there is no change to work out.</T>
          : <T id="analytics.vendor-prices.no-change">There is no price to compare, so there is no change to work out.</T>;
  if (instead || !change || !cents) return <p className="vendor-prices__note">{instead}</p>;
  const amount = (value: number | null) => (value === null ? "—" : formatChange(value, "unit_price"));
  const full = ({ problem, fullCents }: RecipeChange) =>
    problem === "unit" ? notComparable : problem === "amount" ? <T id="analytics.vendor-prices.no-amount">No amount in the recipe</T> : amount(fullCents);
  return (
    <>
      <p className="vendor-prices__note">
        <T id="analytics.vendor-prices.what-it-does" values={{ change: describeChange(change, "unit_price"), unit: <PerUnit item={item} />, item: item.name }}>{"What {change} {unit} does to the cost of each recipe with {item}."}</T>
      </p>
      <TableScroll className="report-table">
        <table aria-labelledby={heading}>
          <thead>
            <tr>
              <th scope="col"><T id="analytics.vendor-prices.recipe">Recipe</T></th>
              <th scope="col" data-numeric="true"><T id="analytics.vendor-prices.full-recipe">Full Recipe</T></th>
              <th scope="col" data-numeric="true"><T id="analytics.vendor-prices.per-serving">Per Serving</T></th>
            </tr>
          </thead>
          <tbody>
            {recipeChanges({ item, recipes }, cents).map((recipe) => (
              <tr key={recipe.id}>
                <th scope="row"><RecordBubble kind="recipe" id={recipe.id}>{recipe.name}</RecordBubble></th>
                <td data-numeric="true">{full(recipe)}</td>
                <td data-numeric="true">{amount(recipe.servingCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
      <p className="report-count"><T id="analytics.vendor-prices.nothing-changes">Nothing here changes a recipe or a menu price.</T></p>
    </>
  );
}
