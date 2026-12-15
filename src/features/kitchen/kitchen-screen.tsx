import { Plus } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import type { KitchenEventMenuRow } from "../../../shared/kitchen-overview";
import { Link } from "react-router-dom";
import { formatBusinessWeekdayDate, utcToBusinessTime } from "../../../shared/time";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { LabelT, T } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { Button, DataTable, EmptyState, FilterBar, LoadingSkeleton, PageHeader, ErrorText, RecordBubble, Section } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { MultiFilter, useFilterSet } from "../../components/filter-row";
import { eventsApi, recipesApi } from "../../services/core";
import { kitchenApi } from "../../services/kitchen";
import { documentsApi } from "../../services/documents";
import { weekday } from "../events/calendar-entries";
import { DocumentUpload } from "../documents/documents";
import { useMenuCover } from "./menu-cover";
import "./kitchen-screen.css";
import { LayoutItem } from "../../app/live-edit/layout-row";

// The Kitchen screen's heading, the same on its tabs (Overview,
// Recipes, Ingredients, Menus), each with its own line under it and
// actions.
const subtitles = {
  overview: <T id="kitchen-screen.overview.menu-items-for-the-next">The events of the next 14 days: open one for its kitchen menu, guest allergies and drinks.</T>,
  recipes: <T id="kitchen-screen.recipes.every-dish-with-its">Every dish with its ingredients, method, cost and allergens.</T>,
  ingredients: <T id="kitchen-screen.ingredients.kitchen-ingredients-what-is">Kitchen ingredients: what is on hand, par levels, costs and who supplies them.</T>,
  menus: <T id="kitchen-screen.menus.every-menu-pdf-in">{"Every menu in one place: each upcoming event's kitchen menu, then the uploaded menu files (the same files as Documents › Menus)."}</T>,
};
// Each tab's page layout, so its heading lines can be edited there.
const pageKeys: Record<keyof typeof subtitles, string> = {
  overview: "kitchen.overview",
  recipes: "recipes.list",
  ingredients: "inventory.consumables",
  menus: "kitchen.menus",
};
const titles = {
  overview: <T id="kitchen-screen.kitchen-heading.kitchen">Kitchen overview</T>,
  recipes: <T id="kitchen-screen.recipes.title">Recipes</T>,
  ingredients: <T id="kitchen-screen.ingredients.title">Ingredients</T>,
  menus: <T id="kitchen-screen.menus.title">Menus</T>,
};
export function KitchenHeading({ tab, children }: { tab: keyof typeof subtitles; children?: ReactNode }) {
  return (
    <PageHeader pageKey={pageKeys[tab]} title={titles[tab]} subtitle={subtitles[tab]}>
      {children}
    </PageHeader>
  );
}

// The Menus tab in two groups. Event menus: each upcoming
// event's kitchen menu, opening its kitchen menu page. Uploaded files: every
// Document of type Menu; one linked to an event is an event menu, a
// stored client recipe book (group "recipe_book") is a recipe book,
// any other is a seasonal menu. Open PDF opens the file; In Documents opens its
// preview there. The Type filter picks the kinds; Event menus show with Event
// (or none).
type MenuKind = "event" | "seasonal" | "recipe_book";
const kindLabels: Record<MenuKind, string> = { event: "Event menu", seasonal: "Seasonal", recipe_book: "Recipe book" };
const filterLabels: Record<"" | MenuKind, string> = { "": "All menus", event: "Event", seasonal: "Seasonal", recipe_book: "Recipe books" };

export function MenusPage() {
  const { can } = usePermissions();
  const menus = useResource(["documents", "menus"], () => documentsApi.list({ docType: "menu" }));
  const eventMenus = useResource(["kitchen-event-menus"], kitchenApi.eventMenus);
  const [kind, setKind] = useState<MenuKind[]>([]);
  const filters = useFilterSet({ kind: [kind, setKind, []] });
  const [uploading, setUploading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState("");
  const cards = (menus.data ?? []).map((document) => ({
    document,
    kind: (document.group === "recipe_book" ? "recipe_book"
      : document.recordType === "event" ? "event" : "seasonal") as MenuKind,
  }));
  const shown = cards.filter((card) => !kind.length || kind.includes(card.kind));
  const booksOnly = kind.length === 1 && kind[0] === "recipe_book";
  const showEventMenus = !kind.length || kind.includes("event");
  // The client recipe book (all dishes) is generated and stored as a PDF.
  const generateBook = async () => {
    setGenerating(true);
    setError("");
    try { await recipesApi.saveClientBook({}); menus.reload(); }
    catch (cause) { setError((cause as Error).message); }
    finally { setGenerating(false); }
  };
  return (
    <>
      <KitchenHeading tab="menus">
        {can("attachments.write") && (
          <Button variant="outline" disabled={generating} onClick={() => void generateBook()}>
            <T id="kitchen-screen.menus.generate-recipe-book">Generate recipe book</T>
          </Button>
        )}
        {can("attachments.write") && (
          <Button onClick={() => setUploading(true)}><Plus size={16} aria-hidden="true" /><T id="kitchen-screen.menus.upload-menu">Upload menu</T></Button>
        )}
      </KitchenHeading>
      <PageGrid pageKey="kitchen.menus">
        <Block id="menus" name="Menus" h={24}>
          <FilterBar state={filters} views={false}>
            <LayoutItem id="kitchen-screen.menus" name="Type"><MultiFilter
              label="Type"
              value={kind}
              options={(["event", "seasonal", "recipe_book"] as const).map((value) => ({
                value,
                label: <LabelT id="labels.menu-filter" value={value}>{filterLabels[value]}</LabelT>,
                text: filterLabels[value],
              }))}
              onChange={(next) => setKind(next as MenuKind[])}
            /></LayoutItem>
          </FilterBar>
          {showEventMenus && (
            <Section title={<T id="kitchen-screen.event-menus.title">Event menus</T>}>
              <ErrorText message={eventMenus.error} />
              {!eventMenus.data && !eventMenus.error && <LoadingSkeleton />}
              {eventMenus.data && !eventMenus.data.rows.length && (
                <EmptyState
                  title={<T id="kitchen-screen.event-menus.empty.title">No upcoming event menus</T>}
                  description={<T id="kitchen-screen.event-menus.empty.description">An event's kitchen menu shows here once it has a dish.</T>} />
              )}
              {eventMenus.data && eventMenus.data.rows.length > 0 && (
                <DataTable
                  search={false}
                  copyKey="kitchen-screen.event-menus"
                  data={eventMenus.data.rows}
                  columns={eventMenuColumns}
                  rowHref={(row) => `/kitchen/events/${row.eventId}`}
                  label={<T id="kitchen-screen.event-menus.table">Event menus</T>}
                  exportName="event-menus"
                />
              )}
            </Section>
          )}
          <Section title={<T id="kitchen-screen.uploaded-files.title">Uploaded files</T>}>
          <ErrorText message={menus.error} />
          <ErrorText message={error} />
          {!menus.data && !menus.error && <LoadingSkeleton />}
          <ul className="menu-cards" aria-label="Menus">
            {shown.map(({ document, kind: cardKind }) => {
              const latest = [...document.versions].sort((a, b) => b.number - a.number)[0];
              return (
                <MenuCard
                  key={document.id}
                  title={document.name}
                  kicker={cardKind === "event" ? <EventKicker eventId={document.recordId} /> : <LabelT id="labels.menu-kind" value={cardKind}>{kindLabels[cardKind]}</LabelT>}
                  detail={latest ? (
                    <T id="kitchen-screen.menus.version-detail" values={{
                      version: latest.number,
                      date: weekday(utcToBusinessTime(new Date(latest.createdAt)).date).split(", ")[1] ?? "",
                      by: latest.uploaderName ? ` · ${latest.uploaderName}` : "",
                    }}>{"v{version} · {date}{by}"}</T>
                  ) : null}
                  version={latest}
                  documentId={document.id}
                  tone={cardKind}
                />
              );
            })}
          </ul>
          {menus.data && !shown.length && !booksOnly && (
            <EmptyState
              title={<T id="kitchen-screen.uploaded-files.empty.title">No menu files yet</T>}
              description={<T id="kitchen-screen.uploaded-files.empty.description">Upload one, or set a document's type to Menu.</T>} />
          )}
          {menus.data && !shown.length && booksOnly && (
            <EmptyState
              title={<T id="kitchen-screen.uploaded-files.no-recipe-books.title">No recipe books yet</T>}
              description={<T id="kitchen-screen.uploaded-files.no-recipe-books.description">Generate one here or from the client recipe book.</T>} />
          )}
          </Section>
        </Block>
      </PageGrid>
      {uploading && <DocumentUpload presetType="menu" onClose={() => setUploading(false)} onSaved={() => { setUploading(false); menus.reload(); }} />}
    </>
  );
}

// Event, Date, Dishes and Updated; a row opens the kitchen menu page.
const eventMenuColumns: ColumnDef<KitchenEventMenuRow, unknown>[] = [
  { id: "event", header: "Event", accessorFn: (row) => row.eventTitle, cell: ({ row }) => <RecordBubble kind="event" id={row.original.eventId} to={`/kitchen/events/${row.original.eventId}`}>{row.original.eventTitle}</RecordBubble> },
  { id: "date", header: "Date", accessorFn: (row) => row.date, cell: ({ row }) => formatBusinessWeekdayDate(row.original.date) },
  { id: "dishes", header: "Dishes", accessorFn: (row) => row.dishes },
  {
    id: "updated",
    header: "Updated",
    accessorFn: (row) => row.updatedAt,
    cell: ({ row }) => formatBusinessWeekdayDate(utcToBusinessTime(new Date(row.original.updatedAt)).date),
  },
];

// "EVENT MENU · NOV 28": the linked event's date.
function EventKicker({ eventId }: { eventId: string }) {
  const event = useResource(["events", "menu-kicker", eventId], () => eventsApi.get(eventId));
  return (
    <>
      <LabelT id="labels.menu-kind" value="event">{kindLabels.event}</LabelT>
      {event.data && <> · {weekday(event.data.date).split(", ")[1]}</>}
    </>
  );
}

// The cover is the PDF's first page with its page count; until it
// renders (or when the file can't be read) the card draws a cover from the title.
function MenuCard({ title, kicker, detail, version, documentId, tone }: {
  title: ReactNode;
  kicker: ReactNode;
  detail: ReactNode;
  version: { id: string; url: string | null } | undefined;
  documentId: string;
  tone: MenuKind;
}) {
  const cover = useMenuCover(version);
  const pdf = version?.url ?? null;
  return (
    <li className="menu-card">
      {cover ? (
        <div className="menu-card-cover menu-card-cover--page" aria-hidden="true">
          <img src={cover.image} alt="" />
        </div>
      ) : (
        <div className={`menu-card-cover menu-card-cover--${tone}`} aria-hidden="true">
          <strong>{title}</strong>
          <small>{kicker}</small>
          <span className="badge error"><T id="kitchen-screen.menus.pdf">PDF</T></span>
        </div>
      )}
      <div className="menu-card-body">
        <strong>{title}</strong>
        <small>{detail}</small>
        {cover && (
          <small className="menu-card-pages">
            {cover.pages === 1
              ? <T id="kitchen-screen.menus.one-page">1 page</T>
              : <T id="kitchen-screen.menus.page-count" values={{ pages: cover.pages }}>{"{pages} pages"}</T>}
          </small>
        )}
        <div className="panel-actions">
          {pdf && (
            <Button variant="outline" asChild>
              <a href={pdf} target="_blank" rel="noreferrer"><T id="kitchen-screen.menus.open-pdf">Open PDF</T></a>
            </Button>
          )}
          <Button variant="outline" asChild>
            <Link to={`/documents?document=${documentId}`}><T id="kitchen-screen.menus.in-documents">In Documents</T></Link>
          </Button>
        </div>
      </div>
    </li>
  );
}

// The Ingredients tab's Stock pill: out with nothing on hand, low under
// par, otherwise in stock.
export function IngredientStockPill({ item }: { item: { totalQuantity: number; belowPar: boolean | null } }) {
  if (item.totalQuantity <= 0) return <span className="badge error"><T id="kitchen-screen.stock.out">Out</T></span>;
  if (item.belowPar) return <span className="badge warning"><T id="kitchen-screen.stock.low">Low</T></span>;
  return <span className="badge success"><T id="kitchen-screen.stock.in-stock">In stock</T></span>;
}
export const ingredientStockText = (item: { totalQuantity: number; belowPar: boolean | null }) =>
  item.totalQuantity <= 0 ? "Out" : item.belowPar ? "Low" : "In stock";

// The Ingredients tab's bulk actions: Move to storage and Set vendor,
// saved item by item through the inline endpoint.
export function IngredientBulkActions({ sections, onApply }: {
  sections: { id: string; name: string }[];
  onApply: (field: string, value: string) => Promise<void>;
}) {
  const [vendor, setVendor] = useState("");
  return (
    <>
      <Dropdown variant="dark" aria-label="Move to storage" value=""
        options={[{ value: "", label: <T id="kitchen-screen.bulk.move-to-storage">Move to storage</T>, text: "Move to storage" },
          ...sections.map((section) => ({ value: section.id, label: section.name }))]}
        onValueChange={(next) => next && void onApply("consumable.storageSectionId", next)} />
      <form className="bulk-vendor-form" onSubmit={(event) => {
        event.preventDefault();
        if (vendor.trim()) void onApply("consumable.preferredVendor", vendor.trim()).then(() => setVendor(""));
      }}>
        <input aria-label="Vendor for selected ingredients" value={vendor} onChange={(event) => setVendor(event.target.value)} />
        <Button type="submit" variant="outline" disabled={!vendor.trim()}><T id="kitchen-screen.bulk.set-vendor">Set vendor</T></Button>
      </form>
    </>
  );
}
