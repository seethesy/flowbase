import type { ReactNode } from "react";
import { useNavigate } from "../../app/use-navigate";
import { Link2 } from "lucide-react";
import { recipeNotCosted, type Recipe } from "../../../shared/recipes";
import { T } from "../../app/copy";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { GlanceTiles, type GlanceTile } from "../../app/live-edit/glance";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { RecordPageLayout } from "../../app/live-edit/record-page";
import { usePermissions } from "../../app/permissions";
import { queryClient } from "../../app/queryClient";
import { useOpenFor } from "../../app/useOpenFor";
import { useResource } from "../../app/useResource";
import { Button, ConfirmationDialog, ErrorText, PageHeader, Section } from "../../components/shared";
import { JumpLinks, JumpTarget } from "../../components/shared/jump-links";
import { EditingMark, PageEditActions, PartlySaved, RecordTitleInput, usePageEdit } from "../../components/shared/page-edit";
import { RecordHeaderActions } from "../../components/shared/record-header";
import { associatedItemsApi } from "../../services/associated-items";
import { recipesApi } from "../../services/core";
import { useArchivedMarks } from "../common/list-fields";
import {
  associatedChanged, associatedInputOf, associatedProblem, associatedRowsOf, AssociatedItemsSection,
  type AssociatedItemView, type AssociatedRow,
} from "../inventory/associated-items-section";
import { centsLabel } from "../inventory/inventory-labels";
import { menuItemChecks, menuItemDraftOf, menuItemInputOf, MenuItemFields, type MenuItemDraft } from "./menu-item-form";
import { NoteFields } from "./recipe-form";
import { markedList } from "./recipe-list";
import { onHandLabel } from "./recipe-kind";
import { RecipeKindSwitch } from "./recipe-kind-switch";
import { jumpLinks, NotesSection, PhotosSection, sectionIds, type RecipeResource } from "./recipe-sections";
import "../inventory/inventory.css";

// A menu item's page (/recipes/<id>, page layout recipes.menu-item):
// something served as it is, like a bag of chips, so no ingredients, yield or
// directions. The header has the name with its Menu item pill, Edit and More;
// a facts row (Category, Cost each, Stock, Allergens, Dietary); then jump
// links to Notes, Photos and Associated items, the same sections a recipe has.
// The page's Edit turns the facts into the menu item's inputs, and Notes and
// Associated items into theirs, saved together.

type MenuItemRecord = Recipe & { associated: AssociatedItemView[] | null };
type MenuItemPageDraft = MenuItemDraft & { associated: AssociatedRow[] | null };

export const menuItemColumns = { above: ["facts"], columns: [["notes", "photos", "associated-items"]], weights: [1] };

function Facts({ item, onLink }: { item: Recipe; onLink?: () => void }) {
  const markCategory = useArchivedMarks("recipe_category");
  const markAllergen = useArchivedMarks("allergen");
  const markDietaryTag = useArchivedMarks("dietary_tag");
  const none = <span className="muted"><T id="recipes.menu-item.none-set">None set</T></span>;
  const tiles: GlanceTile[] = [
    { key: "category", label: <T id="recipes.menu-item.category">Category</T>, value: markCategory(item.category) },
  ];
  // Costs are full-time staff only: no tile without one.
  if (!item.costHidden) tiles.push({
    key: "cost-each",
    label: <T id="recipes.menu-item.cost-each">Cost Each</T>,
    value: recipeNotCosted(item) ? <T id="recipes.menu-item.not-costed">Not costed</T> : centsLabel(item.costEachCents),
    subline: item.stock ? <T id="recipes.menu-item.from-stock">From the stock item</T> : undefined,
  });
  tiles.push(
    {
      key: "stock",
      label: <T id="recipes.menu-item.stock">Stock</T>,
      value: item.stock ? item.stock.name : <span className="muted"><T id="recipes.menu-item.not-linked">Not linked</T></span>,
      subline: item.stock ? onHandLabel(item.stock) : onLink && (
        <Button type="button" variant="ghost" onClick={onLink}>
          <Link2 size={14} aria-hidden /><T id="recipes.menu-item.link-stock">Link Stock Item</T>
        </Button>
      ),
    },
    {
      key: "allergens", label: <T id="recipes.menu-item.allergens">Allergens</T>,
      value: markedList(item.allergens, markAllergen) || none,
      subline: item.allergenNote || undefined,
    },
    { key: "dietary", label: <T id="recipes.menu-item.dietary">Dietary</T>, value: markedList(item.dietaryTags, markDietaryTag) || none },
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
  const m = item.data!;
  const { draft } = edit;
  const onAdd = edit.canEdit && !edit.editing ? edit.start : undefined;
  const form = (part: ReactNode) => (draft ? <div className="card-edit-form">{part}</div> : undefined);
  return (
    <>
      {back}
      <div className="record-heading record-page-heading" data-editing={edit.editing || undefined}>
        <PageHeader pageKey="recipes.menu-item" eyebrowAside={<EditingMark edit={edit} />}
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
      <JumpLinks copyId="recipes.menu-item.jump-links" links={[jumpLinks.notes, jumpLinks.photos, jumpLinks.associated]} />
      <ErrorText message={edit.error} />
      <RecordPageLayout pageKey="recipes.menu-item">
        <PageGrid pageKey="recipes.menu-item" columns={menuItemColumns}>
          <Block id="facts" name="Facts" h={5}>
            {draft
              ? <Section title={<T id="recipes.menu-item.details">Details</T>}>
                  {form(<MenuItemFields edit={{ draft, set: edit.set, field: edit.field }} item={m} showCost={showCost} />)}
                </Section>
              : <Facts item={m} onLink={onAdd} />}
          </Block>
          <Block id="notes" name="Notes" h={8}>
            <NotesSection recipe={m} onAdd={onAdd} form={draft && form(<NoteFields value={draft} onChange={(change) => {
              if (change.finishingNote !== undefined) edit.set("finishingNote", change.finishingNote);
              if (change.beoNote !== undefined) edit.set("beoNote", change.beoNote);
            }} />)} />
          </Block>
          <Block id="photos" name="Photos" h={8}><PhotosSection recipe={m} /></Block>
          <Block id="associated-items" name="Associated Items" h={14}>
            <JumpTarget id={sectionIds.associated}>
              <AssociatedItemsSection source="recipe" saved={associated.data} error={associated.error} draft={draft?.associated ?? null}
                onDraft={(change) => edit.update("associated", (rows) => rows && change(rows))} field={edit.field}
                empty={<T id="recipes.associated.empty">No associated items yet.</T>} onAdd={onAdd} />
            </JumpTarget>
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
