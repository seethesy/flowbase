import type { ReactNode } from "react";
import { ArrowLeftRight, ClipboardCheck, PackagePlus } from "lucide-react";
import { TrailBackLink } from "../../app/navigation-trail";
import { LabelT, Plural, T } from "../../app/copy";
import { Allowed, usePermissions } from "../../app/permissions";
import { Button, InfoItem, RecordBubble, Section } from "../../components/shared";
import { barContainerLabels, ratioBasisLabels, type InventoryItem } from "../../../shared/inventory";
import type { effectiveRatio } from "../../../shared/inventory-requirements";
import { unitLabel } from "../../../shared/units";
import { canSeeRentalCosts } from "../../../shared/visibility";
import { typesName, type ItemDraft } from "./inventory-item-edit";
import { centsLabel, purchaseLabel, quantityLabel, variantLabel } from "./inventory-labels";

// The parts of the item page (inventory-detail.tsx) that only show the item
// they are given. The page keeps its loads, the edit state and the dialogs.

// Back to the item's own list.
export function ItemListLink({ list }: { list: InventoryItem["list"] | undefined }) {
  return list === "kitchen" ? (
    <TrailBackLink to="/kitchen/ingredients">
      <T id="inventory-detail.inventory-detail.all-ingredients">← All Ingredients</T>
    </TrailBackLink>
  ) : list === "bar" ? (
    <TrailBackLink to="/inventory/bar">
      <T id="inventory-detail.inventory-detail.all-bar-inventory">← Bar Inventory</T>
    </TrailBackLink>
  ) : (
    <TrailBackLink to="/inventory">
      <T id="inventory-detail.inventory-detail.all-inventory">← All Inventory</T>
    </TrailBackLink>
  );
}

// One of Item facts' read facts: its label over its value, in the
// card's two-column grid; `wide` spans both columns.
function Fact({ label, wide = false, children }: { label: ReactNode; wide?: boolean; children: ReactNode }) {
  return <div className={wide ? "item-fact item-fact--wide" : "item-fact"}><dt className="field-label">{label}</dt><dd className="field-value">{children}</dd></div>;
}

// Item facts, read or, while editing, as inputs (`edited`).
export function ItemFacts({ item: i, ratio, edited }: { item: InventoryItem; ratio: ReturnType<typeof effectiveRatio>; edited: ReactNode }) {
  return (
    <Section title={<T id="inventory-detail.inventory-detail.item-details">Item Facts</T>}>
      {edited || (
      // The facts in two columns; long text (notes, description) spans both.
      <dl className="item-facts-grid">
      {i.list === "master" && <>
        <Fact label={<T id="inventory-detail.inventory-detail.item">Item</T>}>{i.item || "—"}</Fact>
        <Fact label={<T id="inventory-item-form.item-form-fields.subitem">Subitem</T>}>{i.subitem || "—"}</Fact>
      </>}
      <Fact label={<T id="inventory-detail.inventory-detail.category">Category</T>}>{i.category || "—"}</Fact>
      <Fact label={<T id="inventory-detail.inventory-detail.group-variant">Group / Variant</T>}>{variantLabel(i) || "—"}</Fact>
      <Fact label={<T id="inventory-detail.inventory-detail.ratio">Ratio</T>}>
        {ratio
          ? <>{ratio.quantity} <LabelT id="labels.ratio-basis" value={ratio.basis}>{ratioBasisLabels[ratio.basis]}</LabelT>{!i.ratio && <T id="inventory-detail.inventory-detail.category-default">{" (category default)"}</T>}</>
          : "—"}
      </Fact>
      {i.rental && <RentalFacts rental={i.rental} />}
      {i.service && (
        <Fact wide label={<T id="inventory-detail.inventory-detail.price">Price</T>}>
          <span className="item-fact-line">{i.service.pricedByQuote
            ? <T id="inventory-detail.inventory-detail.priced-by-quote">Priced By Quote</T>
            : <>{centsLabel(i.service.priceCents)} <LabelT id="labels.ratio-basis" value={i.service.priceBasis}>{ratioBasisLabels[i.service.priceBasis]}</LabelT></>}</span>
          {i.service.addons.map((addon, index) => (
            <span className="item-fact-line" key={index}>
              <T id="inventory-detail.inventory-detail.per-guest" values={{ name: addon.name, priceCents: centsLabel(addon.priceCents) }}>{"{name}: {priceCents} per guest"}</T>
            </span>
          ))}
        </Fact>
      )}
      <Fact wide label={<T id="inventory-detail.inventory-detail.description">Description</T>}>{i.description || "—"}</Fact>
      </dl>)}
    </Section>
  );
}

// The facts only a rental has.
function RentalFacts({ rental }: { rental: NonNullable<InventoryItem["rental"]> }) {
  const { actor } = usePermissions();
  return (
    <>
      <Fact label={<T id="inventory-detail.inventory-detail.price">Price</T>}>{centsLabel(rental.priceCents)}</Fact>
      {actor && canSeeRentalCosts(actor) && (
        <>
          <Fact label={<T id="inventory-detail.inventory-detail.internal-cost">Internal Cost</T>}>{centsLabel(rental.internalCostCents ?? null)}</Fact>
          <Fact label={<T id="inventory-detail.inventory-detail.replacement-cost">Replacement Cost</T>}>{centsLabel(rental.replacementCostCents ?? null)}</Fact>
        </>
      )}
      {rental.vendorId && (
        <>
          <Fact label={<T id="inventory-detail.inventory-detail.sub-rented-from">Sub-Rented From</T>}>
            <RecordBubble kind="vendor" id={rental.vendorId}>
              {rental.vendorName ?? <T id="inventory-detail.inventory-detail.vendor">Vendor</T>}
            </RecordBubble><T id="inventory-detail.inventory-detail.available-on-request">{" · available on request"}</T>
          </Fact>
          {actor && canSeeRentalCosts(actor) && (
            <Fact label={<T id="inventory-detail.inventory-detail.vendor-cost">Vendor Cost</T>}>{centsLabel(rental.vendorCostCents ?? null)}</Fact>
          )}
          <Fact label={<T id="inventory-detail.inventory-detail.lead-time">Lead Time</T>}>
            {rental.leadTimeDays === null
              ? "—"
              : <Plural id="inventory-detail.inventory-detail.days" count={rental.leadTimeDays} one="{count} day" other="{count} days" />}
          </Fact>
        </>
      )}
      <Fact label={<T id="inventory-detail.inventory-detail.dimensions">Dimensions</T>}>{rental.dimensions || "—"}</Fact>
      <Fact label={<T id="inventory-detail.inventory-detail.buffer-days-before-after">Buffer Days Before / After</T>}>
        {rental.bufferDaysBefore} / {rental.bufferDaysAfter}
      </Fact>
      {rental.colors.length > 0 && (
        <Fact label={<T id="inventory-detail.inventory-detail.colors">Colors</T>}>{rental.colors.join(", ")}</Fact>
      )}
      <Fact wide label={<T id="inventory-detail.inventory-detail.assembly-notes">Assembly Notes</T>}>{rental.assemblyNotes || "—"}</Fact>
    </>
  );
}

export function ItemFactsEdit({ item: i, draft, factInput }: { item: InventoryItem; draft: ItemDraft; factInput: (field: string) => ReactNode }) {
  return (
    <div className="info-grid">
      {/* A typed name is the page's title in Edit. */}
      {!typesName(draft) && <InfoItem label={<T id="inventory-item-form.item-form-fields.name">Name *</T>} editing input={factInput("name")}>{i.name}</InfoItem>}
      {i.list === "master" && <InfoItem label={<T id="inventory-item-form.item-form-fields.item">Item *</T>} editing input={factInput("item")}>{i.item}</InfoItem>}
      {i.list === "master" && <InfoItem label={<T id="inventory-item-form.item-form-fields.subitem">Subitem</T>} editing input={factInput("subitem")}>{i.subitem || "—"}</InfoItem>}
      <InfoItem label={<T id="inventory-item-form.item-form-fields.code-sku">Code / SKU</T>} editing input={factInput("code")}>{i.code || "—"}</InfoItem>
      <InfoItem label={<T id="inventory-detail.inventory-detail.category">Category</T>} editing input={factInput("category")}>{i.category || "—"}</InfoItem>
      <InfoItem label={<T id="inventory-item-form.item-form-fields.group">Group</T>} editing input={factInput("group")}>{i.group || "—"}</InfoItem>
      <InfoItem label={<T id="inventory-item-form.item-form-fields.stock-unit">Stock Unit</T>} editing input={factInput("unit")}>{unitLabel(i.unit)}</InfoItem>
      <InfoItem wide label={<T id="inventory-detail.inventory-detail.description">Description</T>} editing input={factInput("description")}>{i.description || "—"}</InfoItem>
    </div>
  );
}

export function ItemPurchasing({ item: i, consumable: c }: { item: InventoryItem; consumable: NonNullable<InventoryItem["consumable"]> }) {
  return (
    <Section title={<T id="inventory-detail.inventory-detail.purchasing">Purchasing</T>}>
      <small><T id="inventory-detail.inventory-detail.bought-as">Bought As</T></small>
      <p>{purchaseLabel(c)}</p>
      <small><T id="inventory-detail.inventory-detail.recipe-unit">Recipe Unit</T></small>
      <p>{c.recipeUnit ? unitLabel(c.recipeUnit) : "—"}</p>
      <small><T id="inventory-detail.inventory-detail.unit-cost">Unit Cost</T></small>
      <p>
        {c.costHidden
          ? <T id="inventory-detail.inventory-detail.cost-hidden-for-your-role">Cost hidden for your role and employment type.</T>
          : c.unitCostCents === null
            ? "—"
            : <T id="inventory-detail.inventory-detail.per" values={{ unitCostCents: centsLabel(c.unitCostCents), unitLabel: unitLabel(c.purchaseUnit) }}>{"{unitCostCents} per {unitLabel}"}</T>}
      </p>
      {i.bar && (
        <>
          <small><T id="inventory-detail.inventory-detail.brand-varietal">Brand / Varietal</T></small>
          <p>{i.bar.brand || "—"}</p>
          <small><T id="inventory-detail.inventory-detail.subcategory">Subcategory</T></small>
          <p>{i.bar.subcategory || "—"}</p>
          <small><T id="inventory-detail.inventory-detail.container">Container</T></small>
          <p>
            {i.bar.container ? <LabelT id="labels.bar-container" value={i.bar.container}>{barContainerLabels[i.bar.container]}</LabelT> : "—"}
          </p>
          <small><T id="inventory-detail.inventory-detail.house-pick-for-its-tier">House Pick for Its Tier</T></small>
          <p>{i.bar.housePick ? <T id="inventory-detail.inventory-detail.yes">Yes</T> : <T id="inventory-detail.inventory-detail.no">No</T>}</p>
        </>
      )}
      <small>{i.bar ? <T id="inventory-detail.inventory-detail.distributor">Distributor</T> : <T id="inventory-detail.inventory-detail.preferred-vendor">Preferred Vendor</T>}</small>
      <p>
        {c.preferredVendorId ? (
          <RecordBubble kind="vendor" id={c.preferredVendorId}>
            {c.preferredVendor}
          </RecordBubble>
        ) : (
          c.preferredVendor || "—"
        )}
      </p>
      <small><T id="inventory-detail.inventory-detail.par-level">Par Level</T></small>
      <p>
        {c.parLevel === null ? "—" : quantityLabel(c.parLevel, i.unit)}
      </p>
      {/* Bar stock has no location on screen. */}
      {i.list !== "bar" && <>
        <small><T id="inventory-detail.inventory-detail.storage">Storage</T></small>
        <p>{c.storageSectionName ?? "—"}</p>
      </>}
    </Section>
  );
}

// On hand, with the buttons that open the page's stock forms.
export function ItemStock({ item: i, onOpen: setStockForm }: { item: InventoryItem; onOpen: (form: "transfer" | "count" | "movement") => void }) {
  return i.kind === "service" ? (
    <Section title={<T id="inventory-detail.inventory-detail.stock">Stock</T>}>
      <p className="muted"><T id="inventory-detail.inventory-detail.services-aren-t-stocked">{"Services aren't stocked."}</T></p>
    </Section>
  ) : (
    <Section
      title={i.list === "bar"
        ? <T id="inventory-detail.inventory-detail.stock">Stock</T>
        : <T id="inventory-detail.inventory-detail.stock-by-location">Stock By Location</T>}
      action={
        !i.archivedAt && (
          <div className="page-actions">
            <Allowed action="inventory.move" item={i}>
              <Button
                variant="outline"
                onClick={() => setStockForm("movement")}
              >
                <PackagePlus size={14} />
                <T id="inventory-detail.inventory-detail.record-movement">Record Movement</T>
              </Button>
            </Allowed>
            <Allowed action="inventory.count" item={i}>
              <Button
                variant="outline"
                onClick={() => setStockForm("count")}
              >
                <ClipboardCheck size={14} />
                <T id="inventory-detail.inventory-detail.count">Count</T>
              </Button>
            </Allowed>
            {i.list !== "bar" && <Allowed action="inventory.move" item={i}>
              <Button
                variant="outline"
                onClick={() => setStockForm("transfer")}
              >
                <ArrowLeftRight size={14} />
                <T id="inventory-detail.inventory-detail.transfer">Transfer</T>
              </Button>
            </Allowed>}
          </div>
        )
      }
    >
      {/* On hand per location; bar items show only the total. */}
      <table className="stock-table">
        <thead>
          <tr>
            <th>{i.list === "kitchen"
              ? <T id="inventory-detail.inventory-detail.storage-area">Storage Area</T>
              : i.list === "bar" ? null : <T id="inventory-detail.inventory-detail.location">Location</T>}</th>
            <th><T id="inventory-detail.inventory-detail.quantity">Quantity</T></th>
          </tr>
        </thead>
        <tbody>
          {(i.list === "bar" ? [] : i.stock).map((level) => (
            <tr key={`${level.sectionId}:${level.color ?? ""}`}>
              <td data-long-text="wrap">
                {level.sectionName}
                {level.color
                  ? ` · ${level.color}`
                  : i.rental?.colors.length
                    ? <T id="inventory-detail.inventory-detail.unassigned-color">{" · Unassigned color"}</T>
                    : ""}
              </td>
              <td>{quantityLabel(level.quantity, i.unit)}</td>
            </tr>
          ))}
          <tr>
            <th scope="row"><T id="inventory-detail.inventory-detail.total">Total</T></th>
            <td>
              <strong>{quantityLabel(i.totalQuantity, i.unit)}</strong>
            </td>
          </tr>
        </tbody>
      </table>
    </Section>
  );
}
