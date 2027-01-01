import type { ReactNode } from "react";
import { useNavigate } from "../../app/use-navigate";
import { Link2 } from "lucide-react";
import { menuItemPage } from "../../../shared/page-layout-defaults";
import type { Recipe } from "../../../shared/recipes";
import { T } from "../../app/copy";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { GlanceTiles, type GlanceTile } from "../../app/live-edit/glance";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { RecordPageLayout } from "../../app/live-edit/record-page";
import { usePermissions } from "../../app/permissions";
import { queryClient } from "../../app/queryClient";
import { useOpenFor } from "../../app/useOpenFor";
import { useResource } from "../../app/useResource";
import { Button, ConfirmationDialog, ErrorText, PageHeader, RecordBubble } from "../../components/shared";
import { EditingMark, PageEditActions, PartlySaved, RecordTitleInput, usePageEdit } from "../../components/shared/page-edit";
import { RecordHeaderActions } from "../../components/shared/record-header";
import { associatedItemsApi } from "../../services/associated-items";
import { recipesApi } from "../../services/core";
import {
  associatedChanged, associatedInputOf, associatedProblem, associatedRowsOf, AssociatedItemsSection,
  type AssociatedItemView, type AssociatedRow,
} from "../inventory/associated-items-section";
import { centsLabel } from "../inventory/inventory-labels";
import { DishSummary } from "./dish-summary";
import { menuItemChecks, menuItemDraftOf, menuItemInputOf, MenuItemFields, type MenuItemDraft } from "./menu-item-form";
import { NoteFields } from "./recipe-form";
import { onHandLabel } from "./recipe-kind";
import { RecipeKindSwitch } from "./recipe-kind-switch";
import { NotesSection, useCardInAddress, type RecipeResource } from "./recipe-sections";
import "../inventory/inventory.css";

// A menu item's page (/recipes/<id>, page layout recipes.menu-item):
// something served as it is, like a bag of chips, so no ingredients, yield or
// directions. The header has the name with its type, Edit and More; under it is
// the summary card a recipe has (dish-summary.tsx), with the cost each, pieces
// per guest and stock as its facts, then Associated Items beside Notes. The
// page's Edit turns the summary's text, Notes and Associated Items into inputs,
// saved together.

type MenuItemRecord = Recipe & { associated: AssociatedItemView[] | null };
type MenuItemPageDraft = MenuItemDraft & { associated: AssociatedRow[] | null };
const { heights } = menuItemPage;

function Facts({ item, onLink }: { item: Recipe; onLink?: () => void }) {
  const none = <T id="recipes.recipe-detail.not-set">Not set</T>;
  const tiles: GlanceTile[] = [];
  // Costs are full-time staff only: no fact without one.
  if (!item.costHidden) tiles.push({
    key: "cost-each",
    label: <T id="recipes.menu-item.cost-each">Cost Each</T>,
    value: item.costEachCents === null ? none : centsLabel(item.costEachCents),
    subline: item.stock && item.costEachCents !== null ? <T id="recipes.menu-item.from-stock">From the stock item</T> : undefined,
  });
  tiles.push(
    { key: "pieces", label: <T id="recipes.menu-item.pieces-per-guest">Pieces Per Guest</T>, value: item.piecesPerGuest ?? none },
    {
      key: "stock",
      label: <T id="recipes.menu-item.stock">Stock</T>,
      value: item.stock ? onHandLabel(item.stock) : <T id="recipes.menu-item.not-linked">Not linked</T>,
      subline: item.stock ? <RecordBubble kind="item" id={item.stock.itemId}>{item.stock.name}</RecordBubble> : onLink && (
        <Button type="button" variant="outline" onClick={onLink}>
          <Link2 size={14} aria-hidden /><T id="recipes.menu-item.link-stock">Link Stock Item</T>
        </Button>
      ),
    },
  );
  return <GlanceTiles tiles={tiles} />;
}

export function MenuItemPage({ item, back, onSwitched }: { item: RecipeResource; back: ReactNode; onSwitched: (next: Recipe) => void }) {
  const id = item.data!.id;
  const navigate = useNavigate();
  const associated = useResource(["associated-items", "recipe", id], () => associatedItemsApi.list("recipe", id));
  const [archive, setArchive] = useOpenFor(id);
  const { can } = usePermissions();
  const record: MenuItemRecord | undefined = item.data && (associated.data || associated.error)
    ? { ...item.data, associated: associated.data ?? null }
    : undefined;
  const showCost = !item.data!.costHidden;
  const edit = usePageEdit<MenuItemRecord, MenuItemPageDraft>({
    record,
    canEdit: can("recipes.write"),
    draftOf: (current) => ({ ...menuItemDraftOf(current), associated: associatedRowsOf(current.associated) }),
    checks: [...menuItemChecks, (draft) => associatedProblem(draft.associated)],
    save: async (base, draft) => {
      const { associated: rows, ...itemDraft } = draft;
      let result: MenuItemRecord = base;
      if (JSON.stringify(itemDraft) !== JSON.stringify(menuItemDraftOf(base))) {
        result = { ...(await recipesApi.update(base.id, menuItemInputOf(itemDraft, base, showCost))), associated: base.associated };
        void queryClient.invalidateQueries({ queryKey: ["recipes"] });
      }
      if (rows && associatedChanged(rows, base.associated)) {
        try {
          result = { ...result, associated: await associatedItemsApi.save("recipe", base.id, associatedInputOf(rows)) };
        } catch (cause) {
          if (result !== base) throw new PartlySaved(result, cause);
          throw cause;
        }
      }
      return result;
    },
    load: async (itemId) => ({ ...(await recipesApi.get(itemId)), associated: await associatedItemsApi.list("recipe", itemId) }),
    onSaved: ({ associated: rows, ...next }) => {
      item.replace(next);
      if (rows) associated.replace(rows);
    },
    what: "menu item",
  });
  useCardInAddress();
  const m = item.data!;
  const { draft } = edit;
  const onAdd = edit.canEdit && edit.ready && !edit.editing ? edit.start : undefined;
  const form = (part: ReactNode) => (draft ? <div className="card-edit-form">{part}</div> : undefined);
  return (
    <>
      {back}
      <div className="record-heading record-page-heading" data-editing={edit.editing || undefined}>
        <PageHeader pageKey="recipes.menu-item" labelled eyebrowAside={edit.editing && <EditingMark edit={edit} alone />}
          title={draft
            ? <RecordTitleInput label="Menu Item Name" value={draft.name} onChange={(name) => edit.set("name", name)} {...edit.field("name", true)} />
            : m.name}
          titleAside={<>
            <RecipeKindSwitch recipe={m} canEdit={edit.canEdit && !edit.editing} onSwitched={onSwitched} onError={edit.setError} />
            {m.archivedAt && <span className="badge error"><T id="recipes.menu-item.archived">Archived</T></span>}
            {!m.active && <span className="badge error"><T id="recipes.recipe-flags.inactive">Inactive</T></span>}
          </>}>
          {/* The record header rule: Edit, then Archive (Restore once
              archived) under More. A menu item has no kitchen card. */}
          <RecordHeaderActions
            edit={edit.canEdit && <LayoutItem id="recipes.menu-item.edit" name="Edit"><PageEditActions edit={edit} /></LayoutItem>}
            more={[
              can("recipes.write") && (m.archivedAt
                ? { id: "restore", kind: "restore", text: "Restore", label: <T id="recipes.menu-item.restore">Restore</T>,
                    onSelect: async () => {
                      item.replace(await recipesApi.setArchived(m.id, false));
                      void queryClient.invalidateQueries({ queryKey: ["recipes"] });
                    } }
                : { id: "archive", kind: "destructive", text: "Archive", label: <T id="recipes.menu-item.archive">Archive</T>,
                    onSelect: () => setArchive(true) }),
            ]} />
        </PageHeader>
      </div>
      <ErrorText message={edit.error} />
      <RecordPageLayout pageKey="recipes.menu-item">
        <PageGrid pageKey="recipes.menu-item" columns={menuItemPage.columns}>
          <Block id="at-a-glance" name="Summary" h={heights["at-a-glance"]}>
            <DishSummary recipe={m} facts={<Facts item={m} onLink={onAdd} />}
              form={draft && form(<MenuItemFields edit={{ draft, set: edit.set, field: edit.field }} item={m} showCost={showCost} />)} />
          </Block>
          <Block id="associated-items" name="Associated Items" h={heights["associated-items"]}>
            <AssociatedItemsSection source="recipe" saved={associated.data} error={associated.error} draft={draft?.associated ?? null}
              onDraft={(change) => edit.update("associated", (rows) => rows && change(rows))} field={edit.field}
              empty={<T id="recipes.associated.empty">No associated items yet.</T>} onAdd={onAdd} />
          </Block>
          <Block id="notes" name="Notes" h={heights.notes}>
            <NotesSection recipe={m} onAdd={onAdd} form={draft && form(<NoteFields value={draft} onChange={(change) => {
              if (change.finishingNote !== undefined) edit.set("finishingNote", change.finishingNote);
              if (change.beoNote !== undefined) edit.set("beoNote", change.beoNote);
            }} />)} />
          </Block>
        </PageGrid>
      </RecordPageLayout>
      <ConfirmationDialog
        open={archive}
        onClose={() => setArchive(false)}
        title={<T id="recipes.menu-item.archive-title">Archive this menu item?</T>}
        onConfirm={async () => {
          await recipesApi.setArchived(m.id, true);
          void queryClient.invalidateQueries({ queryKey: ["recipes"] });
          setArchive(false);
          navigate("/recipes");
        }}
      >
        <T id="recipes.menu-item.archive-body" values={{ name: m.name }}>{"{name} will be hidden from the recipe book."}</T>
      </ConfirmationDialog>
    </>
  );
}
