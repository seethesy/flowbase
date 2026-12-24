import { useState } from "react";
import { Plus, TriangleAlert } from "lucide-react";
import { foodPackageInputSchema, type FoodPackage, type FoodPackageCopy } from "../../../shared/food-packages";
import { parseDollars } from "../../../shared/proposal-pricing";
import { T, useCopy } from "../../app/copy";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { Button, ErrorText, FormField, NoAccess, PageHeader, Section } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { recipesApi } from "../../services/core";
import { planningApi } from "../../services/planning";
import { DrinkPackagesCard } from "../settings/drink-packages";
import { SaveMessages, useSaveState } from "../settings/tabs/common";
import { PackageDishes } from "../sales/structured-editor/priced-sections";
import "../sales/structured-editor/structured-editor.css";
import "../settings/settings.css";
import "../settings/event-records-settings.css";

export function PackagesPage() {
  if (!usePermissions().can("settings.manage"))
    return <NoAccess title={<T id="kitchen.packages.denied">You don't have access to packages.</T>} backTo="/kitchen/overview" />;
  return <>
    <PageHeader pageKey="kitchen.packages" title={<T id="kitchen.packages.title">Packages</T>} />
    <PageGrid pageKey="kitchen.packages">
      <Block id="food-packages" name="Food Packages" h={16}><FoodPackagesCard /></Block>
      <Block id="drink-packages" name="Drink Packages" h={16}><DrinkPackagesCard /></Block>
    </PageGrid>
  </>;
}

type Draft = Pick<FoodPackage, "name" | "clientDescription" | "mode"> & { id?: string; price: string; menuItems: FoodPackageCopy["menuItems"] };
const blank: Draft = { name: "", clientDescription: "", mode: "per_guest", price: "", menuItems: [] };

function FoodPackagesCard() {
  const packages = useResource(["food-packages"], planningApi.foodPackages);
  const recipes = useResource(["recipes", "active"], () => recipesApi.list());
  const [draft, setDraft] = useState<Draft | null>(null);
  const save = useSaveState();
  const notice = useCopy("kitchen.packages.saved", "Food package saved.");
  const invalid = useCopy("kitchen.packages.invalid", "Enter a name, at least one dish and a valid price.");
  const current = packages.data?.find((pack) => pack.id === draft?.id);
  const open = (pack: FoodPackage) => setDraft({ ...pack, price: (pack.priceCents / 100).toFixed(2) });
  const list = packages.data ?? [];
  return <Section title={<T id="kitchen.packages.food">Food Packages</T>} collapsible>
    <ErrorText message={packages.error || recipes.error} />
    <div className="drink-packages">
      <aside className="drink-packages-list">
        <Button variant="outline" onClick={() => setDraft(blank)}><Plus size={14} /><T id="kitchen.packages.new">New Food Package</T></Button>
        <ul aria-label="Food Packages">
          {list.map((pack) => <li key={pack.id} data-selected={current?.id === pack.id || undefined}>
            <button type="button" className="link-button" onClick={() => open(pack)}>
              {pack.name}
              {pack.archived && <small><T id="kitchen.packages.archived">(archived)</T></small>}
              {pack.menuItems.some((item) => item.archived) && <TriangleAlert size={14} className="drink-packages-warn" aria-label="Has Archived Dishes" />}
            </button>
          </li>)}
          {!list.length && <li className="muted"><T id="kitchen.packages.none">No food packages yet.</T></li>}
        </ul>
      </aside>
      {draft && <form aria-label="Food Package" className="drink-packages-editor settings-form" onSubmit={(event) => {
        event.preventDefault();
        const input = foodPackageInputSchema.safeParse({ ...draft, priceCents: parseDollars(draft.price), menuItems: draft.menuItems.map((item) => item.recipeId) });
        if (!input.success) return save.fail(invalid);
        void save.run(async () => {
          open(await planningApi.saveFoodPackage(input.data, draft.id));
          packages.reload();
        }, notice);
      }}>
        <FormField label={<T id="kitchen.packages.name">Name</T>}>
          <input aria-label="Food Package Name" maxLength={120} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        </FormField>
        <FormField label={<T id="kitchen.packages.description">Description for the Client</T>}>
          <textarea maxLength={1000} value={draft.clientDescription} onChange={(e) => setDraft({ ...draft, clientDescription: e.target.value })} />
        </FormField>
        <strong><T id="kitchen.packages.items">Menu Items</T></strong>
        <PackageDishes items={draft.menuItems.map((item) => ({
          ...item, archived: current?.menuItems.some((dish) => dish.recipeId === item.recipeId && dish.archived),
        }))} options={recipes.data ?? []} editable onChange={(menuItems) => setDraft({ ...draft, menuItems })} />
        <FormField label={<T id="kitchen.packages.pricing">Pricing</T>}>
          <Dropdown aria-label="Food Package Pricing" value={draft.mode} onChange={(e) => setDraft({ ...draft, mode: e.target.value === "flat" ? "flat" : "per_guest" })}>
            <option value="per_guest"><T id="kitchen.packages.per-guest">Per Guest</T></option>
            <option value="flat"><T id="kitchen.packages.flat">Flat</T></option>
          </Dropdown>
        </FormField>
        <FormField label={<T id="kitchen.packages.price">Price</T>}>
          <input aria-label="Food Package Price" inputMode="decimal" value={draft.price} onChange={(e) => setDraft({ ...draft, price: e.target.value })} />
        </FormField>
        <SaveMessages error={save.error} notice={save.notice} />
        <div className="form-actions">
          <Button shortcut="save" type="submit" disabled={save.busy}><T id="kitchen.packages.save">Save Package</T></Button>
          {current && <Button type="button" variant="outline" disabled={save.busy} onClick={() => void save.run(async () => {
            open(await planningApi.archiveFoodPackage(current.id, !current.archived));
            packages.reload();
          }, notice)}>
            {current.archived ? <T id="kitchen.packages.restore">Restore</T> : <T id="kitchen.packages.archive">Archive</T>}
          </Button>}
        </div>
      </form>}
    </div>
  </Section>;
}
