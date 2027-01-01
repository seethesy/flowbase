import { useState } from "react";
import { Ellipsis, GripVertical, X } from "lucide-react";
import type { ColumnDef } from "../../components/shared/table-features";
import { Dropdown } from "../../components/ui/Dropdown";
import { Button, DataTable, FilterBar, Section, ErrorText } from "../../components/shared";
import { LayoutItem, LayoutRow } from "../../app/live-edit/layout-row";
import { usePageLayoutContext } from "../../app/live-edit/layout-state";
import { useResource } from "../../app/useResource";
import { T, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { inventoryCategoriesApi } from "../../services/inventory-categories";

const kinds = ["rental", "ingredient", "bar", "supply", "service"];

// Company settings › Setup › Inventory › Categories and types (a page before): the
// Add category form is the card's first row, then one row per category of the
// chosen kind: a drag handle (or arrow keys on it) to reorder, the
// name to rename, its types as chips (× archives one) with an inline Add type,
// and Archive in the row's More menu. The live editor's table stays as it was.
export function CategoriesCard() {
  const layout = usePageLayoutContext();
  // The list in view mode, whatever the saved table holds; the live editor
  // keeps the table (its columns) as before.
  const tableMode = Boolean(layout?.editing);
  const { can } = usePermissions();
  const catalog = useResource(["inventory-categories"], inventoryCategoriesApi.list);
  const [kind, setKind] = useState("rental");
  const [name, setName] = useState("");
  const [typeNames, setTypeNames] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState<string | null>(null);
  const run = async (work: () => Promise<unknown>) => {
    setError("");
    try { await work(); await catalog.refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };
  const categories = (catalog.data?.categories ?? []).filter((row) => row.kind === kind);
  type Category = NonNullable<typeof catalog.data>["categories"][number];
  const columns: ColumnDef<Category, unknown>[] = [
    { accessorKey: "name", header: "Category", cell: ({ row }) => <input aria-label={`Rename ${row.original.name}`} defaultValue={row.original.name} key={row.original.id + row.original.name}
      onBlur={(event) => { const next = event.target.value.trim(); if (next && next !== row.original.name) void run(() => inventoryCategoriesApi.updateCategory(row.original.id, { name: next })); }} /> },
    { accessorKey: "kind", header: "Kind" },
    { id: "types", header: "Types", enableSorting: false, cell: ({ row }) => <ul>{(catalog.data?.types ?? []).filter((type) => type.categoryId === row.original.id).map((type) => <li key={type.id}>
      <input aria-label={`Rename ${type.name}`} defaultValue={type.name} key={type.id + type.name}
        onBlur={(event) => { const next = event.target.value.trim(); if (next && next !== type.name) void run(() => inventoryCategoriesApi.updateType(type.id, { name: next })); }} />
      <Button variant="outline" onClick={() => void run(() => inventoryCategoriesApi.updateType(type.id, { sortOrder: Math.max(0, type.sortOrder - 1) }))}><T id="inventory-categories.move-up">Move Up</T></Button>
      <Button variant="outline" onClick={() => void run(() => inventoryCategoriesApi.updateType(type.id, { sortOrder: type.sortOrder + 1 }))}><T id="inventory-categories.move-down">Move Down</T></Button>
      <Button variant="outline" onClick={() => void run(() => inventoryCategoriesApi.updateType(type.id, { archived: true }))}><T id="inventory-categories.archive">Archive</T></Button>
    </li>)}</ul> },
    { id: "actions", header: "", enableSorting: false, cell: ({ row }) => <span className="settings-actions">
      <Button variant="outline" onClick={() => void run(() => inventoryCategoriesApi.updateCategory(row.original.id, { sortOrder: Math.max(0, row.original.sortOrder - 1) }))}><T id="inventory-categories.move-up">Move Up</T></Button>
      <Button variant="outline" onClick={() => void run(() => inventoryCategoriesApi.updateCategory(row.original.id, { sortOrder: row.original.sortOrder + 1 }))}><T id="inventory-categories.move-down">Move Down</T></Button>
      <Button variant="outline" onClick={() => void run(() => inventoryCategoriesApi.updateCategory(row.original.id, { archived: true }))}><T id="inventory-categories.archive">Archive</T></Button>
      <input aria-label={`New Type for ${row.original.name}`} value={typeNames[row.original.id] ?? ""}
        onChange={(event) => setTypeNames((current) => ({ ...current, [row.original.id]: event.target.value }))} />
      <Button disabled={!typeNames[row.original.id]?.trim()} onClick={() => void run(async () => {
        await inventoryCategoriesApi.createType(row.original.id, typeNames[row.original.id].trim());
        setTypeNames((current) => ({ ...current, [row.original.id]: "" }));
      })}><T id="inventory-categories.add-type">Add Type</T></Button>
    </span> },
  ];
  if (!can("inventory.sections")) return <p role="alert"><T id="inventory-categories.forbidden">Only Admins can manage inventory categories.</T></p>;
  return <Section title={<T id="inventory-categories.categories-and-types">Categories and Types</T>} collapsible>
    <LayoutRow rowKey="categories.hint"><p className="settings-hint"><T id="inventory-categories.subtitle">Manage categories and their types. Move items before archiving an entry in use.</T></p></LayoutRow>
    <ErrorText message={error} />
    <div className="form-grid"><LayoutRow rowKey="categories.controls">
      <LayoutItem id="settings.categories.kind" name="Kind"><Dropdown aria-label="Kind" value={kind} onValueChange={setKind}>
        {kinds.map((entry) => <option key={entry} value={entry}>{entry}</option>)}
      </Dropdown></LayoutItem>
      <LayoutItem id="settings.categories.new-name" name="New Category Name"><input aria-label="New Category Name" value={name} onChange={(event) => setName(event.target.value)} /></LayoutItem>
      <LayoutItem id="inventory-categories.create" name="Add Category"><Button disabled={!name.trim()} onClick={() => void run(async () => { await inventoryCategoriesApi.createCategory(kind, name.trim()); setName(""); })}>
        <T id="inventory-categories.create">Add Category</T>
      </Button></LayoutItem></LayoutRow>
    </div>
    {tableMode && <><FilterBar table="settings.categories">{null}</FilterBar>
      <DataTable copyKey="settings.categories" data={categories} columns={columns} label={<T id="inventory-categories.categories-and-types">Categories and Types</T>} labelOne={<T id="inventory-categories.categories-and-types-one">Category</T>} /></>}
    {catalog.error && <p role="alert">{catalog.error}</p>}
    {!tableMode && <ul className="category-list" aria-label="Categories">
      {categories.map((category, index) => <CategoryRow key={category.id} category={category} index={index} count={categories.length}
        types={(catalog.data?.types ?? []).filter((row) => row.categoryId === category.id)}
        dragging={dragging} setDragging={setDragging} run={run}
        onMove={(to) => void run(() => inventoryCategoriesApi.order(kind, moveTo(categories.map((row) => row.id), index, to)))}
        onDropFrom={(id) => {
          const ids = categories.map((row) => row.id);
          void run(() => inventoryCategoriesApi.order(kind, moveTo(ids, ids.indexOf(id), index)));
        }} />)}
    </ul>}
  </Section>;
}

type Category = { id: string; name: string; sortOrder: number };
type Type = { id: string; name: string };
type Run = (work: () => Promise<unknown>) => Promise<void>;

// The ids with the one at `from` moved to `to`.
export const moveTo = (ids: string[], from: number, to: number) => {
  const next = ids.filter((_, index) => index !== from);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, ids[from]);
  return next;
};

function CategoryRow({ category, index, count, types, dragging, setDragging, run, onMove, onDropFrom }: {
  category: Category; index: number; count: number; types: Type[]; dragging: string | null;
  setDragging: (id: string | null) => void; run: Run; onMove: (to: number) => void;
  // A category dragged onto this row takes its place.
  onDropFrom: (id: string) => void;
}) {
  const addTypePlaceholder = useCopy("inventory-categories.new-type.placeholder", "Add type");
  const [typeName, setTypeName] = useState("");
  const [menu, setMenu] = useState(false);
  const [over, setOver] = useState(false);
  const addType = () => void run(async () => {
    await inventoryCategoriesApi.createType(category.id, typeName.trim());
    setTypeName("");
  });
  return <li className="category-row" data-category={category.name} data-drop={over || undefined}
    onDragOver={(event) => { if (dragging && dragging !== category.id) { event.preventDefault(); setOver(true); } }}
    onDragLeave={() => setOver(false)}
    onDrop={(event) => {
      event.preventDefault();
      setOver(false);
      const from = event.dataTransfer.getData("text/plain");
      setDragging(null);
      if (from && from !== category.id) onDropFrom(from);
    }}>
    <button type="button" className="category-row__handle" draggable aria-label={`Move ${category.name}`}
      title="Drag, or use the arrow keys, to reorder"
      onDragStart={(event) => { event.dataTransfer.setData("text/plain", category.id); event.dataTransfer.effectAllowed = "move"; setDragging(category.id); }}
      onDragEnd={() => setDragging(null)}
      onKeyDown={(event) => {
        if (event.key === "ArrowUp" && index > 0) { event.preventDefault(); onMove(index - 1); }
        if (event.key === "ArrowDown" && index < count - 1) { event.preventDefault(); onMove(index + 1); }
      }}>
      <GripVertical size={16} aria-hidden />
    </button>
    <div className="category-row__body">
      <input className="category-row__name" aria-label={`Rename ${category.name}`} defaultValue={category.name} key={category.id + category.name}
        onBlur={(event) => { const next = event.target.value.trim(); if (next && next !== category.name) void run(() => inventoryCategoriesApi.updateCategory(category.id, { name: next })); }} />
      <ul className="category-row__types" aria-label={`Types of ${category.name}`}>
        {types.map((type) => <li key={type.id} className="category-type">
          <input aria-label={`Rename ${type.name}`} defaultValue={type.name} key={type.id + type.name} size={Math.max(4, type.name.length)}
            onBlur={(event) => { const next = event.target.value.trim(); if (next && next !== type.name) void run(() => inventoryCategoriesApi.updateType(type.id, { name: next })); }} />
          <button type="button" aria-label={`Archive ${type.name}`} title="Archive"
            onClick={() => void run(() => inventoryCategoriesApi.updateType(type.id, { archived: true }))}><X size={12} aria-hidden /></button>
        </li>)}
        <li className="category-row__add">
          <input aria-label={`New Type for ${category.name}`} placeholder={addTypePlaceholder} data-copy-id="inventory-categories.new-type.placeholder" value={typeName}
            onChange={(event) => setTypeName(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter" && typeName.trim()) { event.preventDefault(); addType(); } }} />
          <Button variant="outline" disabled={!typeName.trim()} onClick={addType}><T id="inventory-categories.add-type">Add Type</T></Button>
        </li>
      </ul>
    </div>
    <div className="category-row__more">
      <Button variant="ghost" aria-label={`More for ${category.name}`} aria-expanded={menu} onClick={() => setMenu(!menu)}>
        <Ellipsis size={16} aria-hidden />
      </Button>
      {menu && <div className="category-row__menu" role="menu">
        <button type="button" role="menuitem" onClick={() => { setMenu(false); void run(() => inventoryCategoriesApi.updateCategory(category.id, { archived: true })); }}>
          <T id="inventory-categories.archive">Archive</T>
        </button>
      </div>}
    </div>
  </li>;
}
