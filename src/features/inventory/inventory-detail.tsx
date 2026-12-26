import { PageHeader, RecordLoadError, RecordBubble } from "../../components/shared";
import { RecordPlaceholder } from "../../components/shared/record-placeholder";
import { TrailBackLink } from "../../app/navigation-trail";
import { RecordHeaderActions } from "../../components/shared/record-header";
import { formatBusinessDateTime } from "../../../shared/time";
import { Allowed, usePermissions } from "../../app/permissions";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { FieldCard } from "../../app/live-edit/field-card";
import { recordFieldEditor, RecordEditing } from "../../app/live-edit/record-editing";
import { useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import {
  ArrowLeftRight,
  ClipboardCheck,
  PackagePlus,
} from "lucide-react";
import {
  barContainerLabels,
  ratioBasisLabels,
  type InventoryItem,
} from "../../../shared/inventory";
import { unitLabel } from "../../../shared/units";
import { allPages, inventoryApi, inventoryChangesApi } from "../../services/core";
import { tasksApi } from "../../services/tasks";
import { useResource } from "../../app/useResource";
import { useOpenFor, useStateFor } from "../../app/useOpenFor";
import {
  Button,
  Section,
  ConfirmationDialog,
  LoadingSkeleton,
  ErrorText,
  InfoItem,
} from "../../components/shared";
import { EditingMark, PageEditActions, PartlySaved, RecordTitleInput, usePageEdit } from "../../components/shared/page-edit";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { RecordPageLayout } from "../../app/live-edit/record-page";
import { ItemGlance } from "./inventory-glance";
import { Attachments } from "../common/attachments";
import { CostHistory, MovementHistory } from "./inventory-histories";
import {
  canEditItem, ItemEditDetails, ItemPurchasingEdit, itemChecks, itemDraftOf, itemFieldInputs, itemFormOf, itemSetDraftOf, typesName, useItemSave,
  type ItemDraft,
} from "./inventory-item-edit";
import { ItemPlanning } from "./inventory-planning";
import {
  associatedChanged, associatedInputOf, associatedProblem, associatedRowsOf, AssociatedItemsSection,
  type AssociatedItemView, type AssociatedRow,
} from "./associated-items-section";
import { associatedItemsApi } from "../../services/associated-items";
import {
  centsLabel,
  purchaseLabel,
  quantityLabel,
  variantLabel,
} from "./inventory-labels";
import { MovementForm, StockForm } from "./inventory-stock-forms";
import "./inventory.css";
import { effectiveRatio } from "../../../shared/inventory-requirements";
import { useBusinessSettings } from "../../services/settings";
import { canSeeRentalCosts } from "../../../shared/visibility";
import { Plural, T, LabelT } from "../../app/copy";
import { NotesCard } from "../notes/notes-card";

// The record the page's Edit starts from: the item, with a bar item's
// associated items (null for other items), and the draft of both.
type ItemRecord = InventoryItem & { associated: AssociatedItemView[] | null };
type ItemPageDraft = ItemDraft & { associated: AssociatedRow[] | null };

// One of Item facts' read facts: its label over its value, in the
// card's two-column grid; `wide` spans both columns.
function Fact({ label, wide = false, children }: { label: ReactNode; wide?: boolean; children: ReactNode }) {
  return <div className={wide ? "item-fact item-fact--wide" : "item-fact"}><dt className="field-label">{label}</dt><dd className="field-value">{children}</dd></div>;
}

// The page's code-default columns, for its grid and its placeholder.
const itemColumns = { above: ["at-a-glance"], columns: [["item-facts", "notes", "stock", "planning", "movement-history"], ["purchasing", "cost-history", "included-items", "associated-items", "task-templates", "photos"]], weights: [2, 1] };

export function InventoryDetail() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const settings = useBusinessSettings();
  const { actor, can } = usePermissions();
  const item = useResource(
    ["inventory-items", id],
    () => inventoryApi.get(id),
  );
  const pending = useResource(["inventory-pending", id], () => inventoryChangesApi.pending([id]));
  const [changeNotice, setChangeNotice] = useState("");
  const [stockForm, setStockForm] = useStateFor<
    "transfer" | "count" | "movement" | null
  >(id, null);
  const [archive, setArchive] = useOpenFor(id);
  // Bumped on every stock or cost change so the histories reload.
  const [version, setVersion] = useState(0);
  const saved = (next: InventoryItem) => {
    item.replace(next);
    setVersion((current) => current + 1);
  };
  const isBar = item.data?.list === "bar";
  const associated = useResource(["associated-items", "bar", id], () => associatedItemsApi.list("bar", id), { enabled: isBar });
  const saveItem = useItemSave(() => {
    setChangeNotice("Submitted for Admin approval. The published item is unchanged until approval.");
    pending.reload();
  });
  // A bar item's Edit waits for its associated items (or their error).
  const record: ItemRecord | undefined = item.data && (!isBar || associated.data || associated.error)
    ? { ...item.data, associated: isBar ? associated.data ?? null : null }
    : undefined;
  // One Edit for the page (as on the client page): Item facts with
  // the kind's details, Purchasing and a bar item's Associated items at once.
  // The item saves first (or goes for approval), then the associated items.
  // Stock actions (Record movement, Count, Transfer) stay outside Edit.
  const edit = usePageEdit<ItemRecord, ItemPageDraft>({
    record,
    canEdit: Boolean(record && canEditItem(record, can)),
    draftOf: (current) => ({ ...itemDraftOf(current), associated: associatedRowsOf(current.associated) }),
    checks: [...itemChecks, (draft) => associatedProblem(draft.associated)],
    save: async (base, draft) => {
      const { associated: rows, ...itemDraft } = draft;
      let result: ItemRecord = base;
      if (JSON.stringify(itemDraft) !== JSON.stringify(itemDraftOf(base)))
        result = { ...(await saveItem(base, itemDraft)), associated: base.associated };
      if (rows && associatedChanged(rows, base.associated)) {
        try {
          result = { ...result, associated: await associatedItemsApi.save("bar", base.id, associatedInputOf(rows)) };
        } catch (cause) {
          if (result !== base) throw new PartlySaved(result, cause);
          throw cause;
        }
      }
      return result;
    },
    load: async (itemId) => {
      const loaded = await inventoryApi.get(itemId);
      return { ...loaded, associated: loaded.list === "bar" ? await associatedItemsApi.list("bar", itemId) : null };
    },
    onSaved: ({ associated: rows, ...next }) => {
      saved(next);
      if (rows) associated.replace(rows);
    },
    what: "item",
  });
  // Back to the item's own list.
  const list = item.data?.list;
  const back = list === "kitchen" ? (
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
  // A 403 is the no-access page; other errors keep the error line.
  if (item.error)
    return <RecordLoadError load={item} backTo="/inventory" trail={back}
      title={<T id="inventory-detail.inventory-detail.no-access">You can't open this item</T>} />;
  const i = item.data;
  if (!i) return <RecordPlaceholder pageKey="inventory.detail" columns={itemColumns} />;
  const c = i.consumable;
  const ratio = effectiveRatio(i, settings.defaults);
  const { draft } = edit;
  const setItemDraft = itemSetDraftOf(edit.setDraft);
  const form = draft ? itemFormOf(draft, setItemDraft) : null;
  const inputs = draft && form ? itemFieldInputs(draft, form, edit.field) : {};
  // Every field box on the page (Item facts, and any "This record" card) edits
  // the same draft.
  const editor = draft ? recordFieldEditor({ source: "inventory", inputs }) : null;
  const factInput = (field: string) => (field in inputs ? (inputs[field] ?? undefined) : undefined);
  // Edit clears the last approval notice.
  const pageEdit = { ...edit, start: () => { setChangeNotice(""); edit.start(); } };
  const row = i as unknown as Record<string, unknown>;
  return (
    <>
      {back}
      <div className="record-heading record-page-heading" data-editing={edit.editing || undefined}>
      <PageHeader pageKey="inventory.detail" eyebrowAside={<EditingMark edit={edit} />}
        title={draft && form && typesName(draft)
          ? <RecordTitleInput label="Item Name" value={draft.fields.name} onChange={form.set("name")} {...edit.field("name", true)} />
          : i.name}
        titleAside={<>
            {!i.active && <span className="badge error"><T id="inventory-detail.inventory-detail.inactive">Inactive</T></span>}
            {i.archivedAt && <span className="badge error"><T id="inventory-detail.inventory-detail.archived">Archived</T></span>}
            {i.belowPar && <span className="badge warning"><T id="inventory-detail.inventory-detail.below-par">Below Par</T></span>}
            {(pending.data?.length ?? 0) > 0 && <span className="badge warning"><T id="inventory-detail.inventory-detail.pending-changes">Pending Changes</T></span>}
        </>}>
        {/* The record header rule: Edit (Cancel and Save changes while
            editing), then Archive (Restore once archived) under More. */}
        <RecordHeaderActions
          edit={edit.canEdit && <LayoutItem id="inventory.detail.edit" name="Edit"><PageEditActions edit={pageEdit} /></LayoutItem>}
          more={[
          actor && (can("inventory.write") || can("inventory.changes.request")) && (i.archivedAt
            ? { id: "restore", kind: "restore", text: "Restore", label: <T id="inventory-detail.inventory-detail.restore">Restore</T>,
                onSelect: async () => {
                  if (i.kind !== "consumable" && !can("rentals.apply_directly")) {
                    await inventoryChangesApi.submit([{ type: "archive", itemId: i.id, archived: false }]);
                    setChangeNotice("Restore submitted for Admin approval."); pending.reload();
                  } else item.replace(await inventoryApi.setArchived(i.id, false));
                } }
            : { id: "archive", kind: "destructive", text: "Archive", label: <T id="inventory-detail.inventory-detail.archive">Archive</T>,
                onSelect: () => setArchive(true) }),
        ]} />
      </PageHeader>
      </div>
      <ErrorText message={edit.error} />
      {changeNotice && <p role="status">{changeNotice}</p>}
      {!!pending.data?.length && <Section title={<T id="inventory-detail.inventory-detail.pending-changes">Pending Changes</T>}><ul>{pending.data.map((change) => (
        <li key={`${change.approvalId}:${change.field}`}>
          <T id="inventory-detail.inventory-detail.proposed-by-on" values={{ field: change.field, proposedBy: change.proposedBy, toLocaleString: formatBusinessDateTime(change.proposedAt) }}>{"{field} proposed by {proposedBy} on {toLocaleString}"}</T>
        </li>
      ))}</ul></Section>}
      <RecordPageLayout pageKey="inventory.detail">
        <RecordEditing source="inventory" editor={editor}>
        <PageGrid pageKey="inventory.detail" record={{ source: "inventory", id: i.id, row }}
          columns={itemColumns}>
        <Block id="at-a-glance" name="At a Glance" h={4}>
          <ItemGlance item={i} />
        </Block>
        <Block id="item-facts" name="Item Facts" w={6} h={16}>
        <FieldCard cardKey="item-facts" source="inventory" row={row}
          title={<T id="inventory-detail.inventory-detail.item-details">Item Facts</T>}
          fields={["name", "item", "subitem", "code", "category", "group", "unit", "description"]}>
        <Section title={<T id="inventory-detail.inventory-detail.item-details">Item Facts</T>}>
          {draft ? (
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
          ) : (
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
          {i.rental && (
            <>
              <Fact label={<T id="inventory-detail.inventory-detail.price">Price</T>}>{centsLabel(i.rental.priceCents)}</Fact>
              {actor && canSeeRentalCosts(actor) && (
                <>
                  <Fact label={<T id="inventory-detail.inventory-detail.internal-cost">Internal Cost</T>}>{centsLabel(i.rental.internalCostCents ?? null)}</Fact>
                  <Fact label={<T id="inventory-detail.inventory-detail.replacement-cost">Replacement Cost</T>}>{centsLabel(i.rental.replacementCostCents ?? null)}</Fact>
                </>
              )}
              {i.rental.vendorId && (
                <>
                  <Fact label={<T id="inventory-detail.inventory-detail.sub-rented-from">Sub-Rented From</T>}>
                    <RecordBubble kind="vendor" id={i.rental.vendorId}>
                      {i.rental.vendorName ?? <T id="inventory-detail.inventory-detail.vendor">Vendor</T>}
                    </RecordBubble><T id="inventory-detail.inventory-detail.available-on-request">{" · available on request"}</T>
                  </Fact>
                  {actor && canSeeRentalCosts(actor) && (
                    <Fact label={<T id="inventory-detail.inventory-detail.vendor-cost">Vendor Cost</T>}>{centsLabel(i.rental.vendorCostCents ?? null)}</Fact>
                  )}
                  <Fact label={<T id="inventory-detail.inventory-detail.lead-time">Lead Time</T>}>
                    {i.rental.leadTimeDays === null
                      ? "—"
                      : <Plural id="inventory-detail.inventory-detail.days" count={i.rental.leadTimeDays} one="{count} day" other="{count} days" />}
                  </Fact>
                </>
              )}
              <Fact label={<T id="inventory-detail.inventory-detail.dimensions">Dimensions</T>}>{i.rental.dimensions || "—"}</Fact>
              <Fact label={<T id="inventory-detail.inventory-detail.buffer-days-before-after">Buffer Days Before / After</T>}>
                {i.rental.bufferDaysBefore} / {i.rental.bufferDaysAfter}
              </Fact>
              {i.rental.colors.length > 0 && (
                <Fact label={<T id="inventory-detail.inventory-detail.colors">Colors</T>}>{i.rental.colors.join(", ")}</Fact>
              )}
              <Fact wide label={<T id="inventory-detail.inventory-detail.assembly-notes">Assembly Notes</T>}>{i.rental.assemblyNotes || "—"}</Fact>
            </>
          )}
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
        </FieldCard>
        {draft && <ItemEditDetails item={i} draft={draft} setDraft={setItemDraft} />}
        </Block>
        {/* Its notes save by themselves, apart from the page's Edit. */}
        <Block id="notes" name="Notes" w={12} h={8}><NotesCard place={{ kind: "item", key: i.id }} /></Block>
        {c && (
          <Block id="purchasing" name="Purchasing" w={6} h={14}>
          {draft ? <ItemPurchasingEdit item={i} draft={draft} setDraft={setItemDraft} /> : (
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
          )}
          </Block>
        )}
        {(i.rental?.components.length || i.service?.includes.length) ? (
          <Block id="included-items" name="Included Items" w={12} h={10}>
            <IncludedItems item={i} />
          </Block>
        ) : null}
        {i.kind === "service" && can("tasks.read") && (
          <Block id="task-templates" name="Task Templates" w={12} h={10}>
            <ServiceTaskTemplates itemId={i.id} />
          </Block>
        )}
        {i.list === "bar" && <Block id="associated-items" name="Associated Items" w={12} h={18}>
          <AssociatedItemsSection source="bar" saved={associated.data} error={associated.error} draft={draft?.associated ?? null}
            onDraft={(change) => edit.update("associated", (rows) => rows && change(rows))} field={edit.field} />
        </Block>}
        <Block id="stock" name="Stock" w={12} h={12}>
      {i.kind === "service" ? (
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
                  <td>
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
      )}
        </Block>
        <Block id="planning" name="Availability" w={12} h={12}>
          <ItemPlanning item={i} />
        </Block>
        {i.kind !== "service" && (
          <Block id="movement-history" name="Movement History" w={12} h={12}>
            <MovementHistory
              item={i}
              version={version}
              onCorrected={() => {
                item.reload();
                setVersion((current) => current + 1);
              }}
            />
          </Block>
        )}
        {c && !c.costHidden && (
          <Block id="cost-history" name="Cost History" w={12} h={10}>
            <CostHistory item={i} version={version} />
          </Block>
        )}
        <Block id="photos" name="Photos" w={12} h={10}>
          <Attachments recordType="inventory_item" recordId={i.id} title="Photos" />
        </Block>
        </PageGrid>
        </RecordEditing>
      </RecordPageLayout>
      {stockForm === "movement" && (
        <MovementForm
          item={i}
          onClose={() => setStockForm(null)}
          onSaved={saved}
        />
      )}
      {(stockForm === "transfer" || stockForm === "count") && (
        <StockForm
          item={i}
          mode={stockForm}
          onClose={() => setStockForm(null)}
          onSaved={saved}
        />
      )}
      <ConfirmationDialog
        open={archive}
        onClose={() => setArchive(false)}
        title={<T id="inventory-detail.inventory-detail.archive-this-item">Archive this item?</T>}
        onConfirm={async () => {
          if (i.kind !== "consumable" && !can("rentals.apply_directly")) {
            await inventoryChangesApi.submit([{ type: "archive", itemId: i.id, archived: true }]);
            setChangeNotice("Archive submitted for Admin approval."); pending.reload();
            setArchive(false);
            return;
          }
          await inventoryApi.setArchived(i.id, true);
          setArchive(false);
          navigate("/inventory");
        }}
      >
        <T id="inventory-detail.inventory-detail.will-be-hidden-from-inventory" values={{ name: i.name }}>{"{name} will be hidden from inventory lists."}</T>
      </ConfirmationDialog>
    </>
  );
}

// The task templates that add themselves to events with this service: each
// is applied once when such an event is booked. The link is set on the
// template; one set to Off is only applied by hand.
function ServiceTaskTemplates({ itemId }: { itemId: string }) {
  const templates = useResource(["tasks", "templates"], () => tasksApi.templates());
  const linked = templates.data?.filter((template) => template.matchCatalogId === itemId && template.autoAdd !== "off") ?? [];
  return (
    <Section defaultOpen={false} title={<T id="inventory-detail.service-task-templates.task-templates">Task Templates</T>}>
      {templates.error ? (
        <ErrorText message={templates.error} />
      ) : !templates.data ? (
        <LoadingSkeleton />
      ) : linked.length ? (
        <ul>
          {linked.map((template) => (
            <li key={template.id}>
              <Link to="/tasks/templates">{template.name}</Link><T id="inventory-detail.service-task-templates.applied-when-planning-starts">: applied when the event is booked</T>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">
          <T id="inventory-detail.service-task-templates.no-task-template-is-linked">{"No task template is linked. Link one from "}</T><Link to="/tasks/templates"><T id="inventory-detail.service-task-templates.task-templates">Task Templates</T></Link>.
        </p>
      )}
    </Section>
  );
}

function IncludedItems({ item }: { item: InventoryItem }) {
  const items = useResource(["inventory-items", "all"], () => allPages((cursor) => inventoryApi.list({}, cursor)));
  const lines = item.rental?.components ?? item.service?.includes ?? [];
  return (
    <Section title={item.service ? <T id="inventory-detail.included-items.includes">Includes</T> : <T id="inventory-detail.included-items.kit-components">Kit Components</T>}>
      {items.error ? (
        <ErrorText message={items.error} />
      ) : (
        <ul>
          {lines.map((line) => (
            <li key={line.itemId}>
              <RecordBubble kind="item" id={line.itemId}>
                {items.data?.find((row) => row.id === line.itemId)?.name ??
                  line.itemId}
              </RecordBubble>
              : {line.quantity}
              {"basis" in line
                ? <> <LabelT id="labels.ratio-basis" value={String(line.basis)}>{ratioBasisLabels[line.basis as "per_guest" | "per_event"]}</LabelT></>
                : <T id="inventory-detail.included-items.per-kit">{" per kit"}</T>}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
