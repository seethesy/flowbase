import { PageHeader, RecordLoadError, RecordBubble } from "../../components/shared";
import { RecordPlaceholder } from "../../components/shared/record-placeholder";
import { RecordHeaderActions } from "../../components/shared/record-header";
import { formatBusinessDateTime } from "../../../shared/time";
import { usePermissions } from "../../app/permissions";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { FieldCard } from "../../app/live-edit/field-card";
import { recordFieldEditor, RecordEditing } from "../../app/live-edit/record-editing";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import {
  ratioBasisLabels,
  type InventoryItem,
} from "../../../shared/inventory";
import { allPages, inventoryApi, inventoryChangesApi } from "../../services/core";
import { tasksApi } from "../../services/tasks";
import { useResource } from "../../app/useResource";
import { useOpenFor, useStateFor } from "../../app/useOpenFor";
import {
  Section,
  ConfirmationDialog,
  LoadingSkeleton,
  ErrorText,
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
import { ItemFacts, ItemFactsEdit, ItemListLink, ItemPurchasing, ItemStock } from "./inventory-item-cards";
import { MovementForm, StockForm } from "./inventory-stock-forms";
import "./inventory.css";
import { effectiveRatio } from "../../../shared/inventory-requirements";
import { useBusinessSettings } from "../../services/settings";
import { T, LabelT } from "../../app/copy";
import { NotesCard } from "../notes/notes-card";

// The record the page's Edit starts from: the item, with a bar item's
// associated items (null for other items), and the draft of both.
type ItemRecord = InventoryItem & { associated: AssociatedItemView[] | null };
type ItemPageDraft = ItemDraft & { associated: AssociatedRow[] | null };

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
  const back = <ItemListLink list={list} />;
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
        <ItemFacts item={i} ratio={ratio} edited={draft && <ItemFactsEdit item={i} draft={draft} factInput={factInput} />} />
        </FieldCard>
        {draft && <ItemEditDetails item={i} draft={draft} setDraft={setItemDraft} />}
        </Block>
        {/* Its notes save by themselves, apart from the page's Edit. */}
        <Block id="notes" name="Notes" w={12} h={8}><NotesCard place={{ kind: "item", key: i.id }} /></Block>
        {c && (
          <Block id="purchasing" name="Purchasing" w={6} h={14}>
          {draft ? <ItemPurchasingEdit item={i} draft={draft} setDraft={setItemDraft} /> : (
          <ItemPurchasing item={i} consumable={c} />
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
          <ItemStock item={i} onOpen={setStockForm} />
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
