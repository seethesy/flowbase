import { Fragment, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Printer } from "lucide-react";
import { kitchenDisplayLabels } from "../../../shared/kitchen-menu";
import type { KitchenEventDish, KitchenEventDrink, KitchenEventMenu } from "../../../shared/kitchen-overview";
import { formatBusinessWeekdayDate } from "../../../shared/time";
import { LabelT, T } from "../../app/copy";
import { GlanceTiles } from "../../app/live-edit/glance";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { TrailBackLink } from "../../app/navigation-trail";
import { useResource } from "../../app/useResource";
import { Button, ErrorText, LoadingSkeleton, PageHeader } from "../../components/shared";
import { RecordHeaderActions } from "../../components/shared/record-header";
import { PrintLayout } from "../../components/print/PrintLayout";
import { usePrintDocument } from "../../components/print/print-document";
import { kitchenApi } from "../../services/kitchen";
import { time } from "../events/event-format";
import { RichTextView } from "../../components/rich-text/RichTextView";
import { isRichTextEmpty } from "../../../shared/rich-text-plain";
import "./kitchen-event-menu.css";

// The kitchen menu page of one event, opened from Kitchen › Overview:
// Food ready by, # Servings and Sales manager, the event's notes (
// read-only; the guests' allergies and dietary restrictions live there), the Menu (Dish
// with its category, Display, Allergens, Dietary, Notes, Recipe link) and the
// non-alcoholic drinks. The notes of the event's BEO (or the recipes'
// BEO notes while it has none) under their dishes and drinks. The Menu and the
// drinks are left out while there is nothing in them, as on the BEO. Read-only.
// Print prints only the page content on Letter
// portrait with the event notes at the top; More › Print preview opens that
// layout on its own page (/print/kitchen/events/:id), without the app around it.

export const kitchenEventPrintPath = (eventId: string) => `/print/kitchen/events/${eventId}`;
const subtitleOf = (data: KitchenEventMenu) =>
  [formatBusinessWeekdayDate(data.date), data.venue].filter(Boolean).join(" · ");

// The event's notes, read-only, where the guest allergies and
// dietary restrictions now live. The red box only when there are
// notes; none shows a quiet grey line.
function EventNotes({ notes }: { notes: KitchenEventMenu["eventNotes"] }) {
  const empty = isRichTextEmpty(notes);
  return (
    <section className={empty ? "kitchen-allergies kitchen-allergies--empty" : "kitchen-allergies"} aria-labelledby="kitchen-notes-title">
      <h2 id="kitchen-notes-title"><T id="kitchen-event-menu.notes.title">Event Notes</T></h2>
      {empty
        ? <p className="kitchen-allergies-text muted"><T id="kitchen-event-menu.notes.none">No notes</T></p>
        : <RichTextView doc={notes} className="kitchen-allergies-text" />}
    </section>
  );
}

function DisplayLabel({ display }: { display: KitchenEventDish["display"] }) {
  if (!display) return <>—</>;
  return <LabelT id="labels.kitchen-display" value={display}>{kitchenDisplayLabels[display]}</LabelT>;
}

// Display, Allergens, Dietary and Notes show only when some dish has
// a value for them, on the page and on paper.
export function dishColumns(dishes: readonly KitchenEventDish[]) {
  return {
    display: dishes.some((dish) => dish.display),
    allergens: dishes.some((dish) => dish.allergens.length > 0),
    dietary: dishes.some((dish) => dish.dietaryTags.length > 0),
    notes: dishes.some((dish) => Boolean(dish.notes?.trim())),
  };
}

// The Menu table. The page links each dish to its recipe; the printout has no links.
// Each dish's note from the event's BEO in italics under its name, and
// each menu group's kitchen note in a row of its own after the group's last dish
// (a group with no dish on the sheet keeps its note under the table).
function DishTable({ dishes, kitchenNotes, links }: { dishes: KitchenEventDish[]; kitchenNotes: KitchenEventMenu["kitchenNotes"]; links: boolean }) {
  if (!dishes.length) return <GroupNotes notes={kitchenNotes} />;
  const shown = dishColumns(dishes);
  const columns = 1 + [shown.display, shown.allergens, shown.dietary, shown.notes, links].filter(Boolean).length;
  const noteAt = new Map<number, KitchenEventMenu["kitchenNotes"][number][]>();
  const leftover = kitchenNotes.filter((note) => {
    const index = note.group ? lastIndex(dishes, (dish) => note.recipeIds.includes(dish.recipeId) || dish.category === note.group) : -1;
    if (index < 0) return true;
    noteAt.set(index, [...(noteAt.get(index) ?? []), note]);
    return false;
  });
  return (
    <>
      <table className="kitchen-event-table" aria-label="Menu">
        <thead>
          <tr>
            <th scope="col"><T id="kitchen-event-menu.menu.dish">Dish</T></th>
            {shown.display && <th scope="col"><T id="kitchen-event-menu.menu.display">Display</T></th>}
            {shown.allergens && <th scope="col"><T id="kitchen-event-menu.menu.allergens">Allergens</T></th>}
            {shown.dietary && <th scope="col"><T id="kitchen-event-menu.menu.dietary">Dietary</T></th>}
            {shown.notes && <th scope="col"><T id="kitchen-event-menu.menu.notes">Notes</T></th>}
            {links && <th scope="col"><T id="kitchen-event-menu.menu.recipe">Recipe</T></th>}
          </tr>
        </thead>
        <tbody>
          {dishes.map((dish, index) => {
            const groupNotes = noteAt.get(index) ?? [];
            return (
              <Fragment key={dish.id}>
                <tr>
                  <td>
                    <strong>{dish.name}</strong>
                    {dish.category && <small className="kitchen-event-category">{dish.category}</small>}
                    {dish.beoNote && <em className="kitchen-event-beo-note">{dish.beoNote}</em>}
                  </td>
                  {shown.display && <td><DisplayLabel display={dish.display} /></td>}
                  {shown.allergens && <td>{dish.allergens.join(", ") || "—"}</td>}
                  {shown.dietary && <td>{dish.dietaryTags.join(", ") || "—"}</td>}
                  {shown.notes && <td>{dish.notes || "—"}</td>}
                  {links && (
                    <td>
                      <Link to={`/recipes/${dish.recipeId}`} aria-label={`Recipe for ${dish.name}`}>
                        <T id="kitchen-event-menu.menu.open-recipe">Recipe</T>
                      </Link>
                    </td>
                  )}
                </tr>
                {groupNotes.map((note) => (
                  <tr key={`note-${note.group}`} className="kitchen-event-group-note">
                    <td colSpan={columns}><GroupNote note={note} /></td>
                  </tr>
                ))}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      <GroupNotes notes={leftover} />
    </>
  );
}

function lastIndex<Item>(items: readonly Item[], test: (item: Item) => boolean) {
  for (let index = items.length - 1; index >= 0; index -= 1) if (test(items[index])) return index;
  return -1;
}

// One menu group's kitchen note from the event's BEO.
function GroupNote({ note }: { note: KitchenEventMenu["kitchenNotes"][number] }) {
  return (
    <>
      {note.group
        ? <strong><T id="kitchen-event-menu.menu.kitchen-note" values={{ group: note.group }}>{"Kitchen note for {group}:"}</T></strong>
        : <strong><T id="kitchen-event-menu.menu.kitchen-note-menu">Kitchen note:</T></strong>}{" "}
      <em className="kitchen-event-beo-note kitchen-event-beo-note--inline">{note.note}</em>
    </>
  );
}

function GroupNotes({ notes }: { notes: KitchenEventMenu["kitchenNotes"] }) {
  if (!notes.length) return null;
  return (
    <ul className="kitchen-event-group-notes" aria-label="Kitchen Notes">
      {notes.map((note) => <li key={note.group}><GroupNote note={note} /></li>)}
    </ul>
  );
}

function DrinkTable({ drinks }: { drinks: KitchenEventDrink[] }) {
  return (
    <table className="kitchen-event-table" aria-label="Drinks (Non-Alcoholic)">
      <thead>
        <tr>
          <th scope="col"><T id="kitchen-event-menu.drinks.drink">Drink</T></th>
          <th scope="col"><T id="kitchen-event-menu.drinks.amount">Amount</T></th>
        </tr>
      </thead>
      <tbody>
        {drinks.map((drink, index) => (
          <tr key={`${drink.name}-${index}`}>
            <td>
              {drink.name}
              {drink.beoNote && <em className="kitchen-event-beo-note">{drink.beoNote}</em>}
            </td>
            <td>{drink.amount || "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// A section with nothing in it is left out, on the page and on paper.
const hasMenu = (data: KitchenEventMenu) => data.dishes.length > 0 || data.kitchenNotes.length > 0;
const hasDrinks = (data: KitchenEventMenu) => data.drinks.length > 0;

const tilesOf = (data: KitchenEventMenu) => [
  { key: "ready", label: <T id="kitchen-event-menu.glance.food-ready-by">Food Ready By</T>, value: time(data.foodReadyTime) },
  { key: "servings", label: <T id="kitchen-event-menu.glance.servings"># Servings</T>, value: data.servings ?? "—" },
  { key: "sales", label: <T id="kitchen-event-menu.glance.sales-manager">Sales Manager</T>, value: data.salesManager ?? "—" },
];

// The printed page (and Print preview): the event notes first, then the
// glance facts, the Menu and the drinks.
function KitchenEventDocument({ data, toolbar }: { data: KitchenEventMenu; toolbar?: ReactNode }) {
  return (
    <PrintLayout title={data.title} subtitle={subtitleOf(data)} toolbar={toolbar}>
      <div className="kitchen-event-document">
        <EventNotes notes={data.eventNotes} />
        <dl className="kitchen-event-facts">
          {tilesOf(data).map((tile) => (
            <div key={tile.key}><dt>{tile.label}</dt><dd>{tile.value}</dd></div>
          ))}
        </dl>
        {hasMenu(data) && (
          <>
            <h2><T id="kitchen-event-menu.menu.title">Menu</T></h2>
            <DishTable dishes={data.dishes} kitchenNotes={data.kitchenNotes} links={false} />
          </>
        )}
        {hasDrinks(data) && (
          <>
            <h2><T id="kitchen-event-menu.drinks.title">Drinks (non-alcoholic)</T></h2>
            <DrinkTable drinks={data.drinks} />
          </>
        )}
      </div>
    </PrintLayout>
  );
}

export function KitchenEventMenuPage() {
  const { id = "" } = useParams();
  const menu = useResource(["kitchen-event-menu", id], () => kitchenApi.eventMenu(id));
  const printer = usePrintDocument();
  const navigate = useNavigate();
  const back = (
    <TrailBackLink to="/kitchen/overview">
      <T id="kitchen-event-menu.back">← Kitchen Overview</T>
    </TrailBackLink>
  );
  if (menu.error) return <>{back}<ErrorText message={menu.error} /></>;
  const data = menu.data;
  if (!data) return <>{back}<LoadingSkeleton /></>;
  return (
    <>
      {back}
      {/* The record header rule: Print as the main action; Print preview under More. */}
      <PageHeader pageKey="kitchen.event-menu" title={data.title} subtitle={subtitleOf(data)}>
        <RecordHeaderActions
          main={<Button onClick={printer.print}>
            <Printer size={16} aria-hidden />
            <T id="kitchen-event-menu.print">Print</T>
          </Button>}
          more={[
            { id: "print-preview", kind: "navigate", text: "Print preview", label: <T id="kitchen-event-menu.print-preview">Print Preview</T>,
              onSelect: () => navigate(kitchenEventPrintPath(data.eventId)) },
          ]}
        />
      </PageHeader>
      <PageGrid pageKey="kitchen.event-menu">
        <Block id="allergies" name="Event notes" h={4}>
          <EventNotes notes={data.eventNotes} />
        </Block>
        <Block id="at-a-glance" name="At a glance" h={3}>
          <GlanceTiles tiles={tilesOf(data)} />
        </Block>
        {hasMenu(data) && <Block id="menu" name="Menu" h={12}>
          <section className="kitchen-event-section">
            <h2><T id="kitchen-event-menu.menu.title">Menu</T></h2>
            <DishTable dishes={data.dishes} kitchenNotes={data.kitchenNotes} links />
          </section>
        </Block>}
        {hasDrinks(data) && <Block id="drinks" name="Drinks" h={6}>
          <section className="kitchen-event-section">
            <h2><T id="kitchen-event-menu.drinks.title">Drinks (Non-Alcoholic)</T></h2>
            <DrinkTable drinks={data.drinks} />
          </section>
        </Block>}
      </PageGrid>
      {/* Print from the page (the shared print hook). */}
      {printer.portal(() => <KitchenEventDocument data={data} />, "kitchen-event-print")}
    </>
  );
}

// Print preview: the printed layout on its own page, outside the app.
export function KitchenEventMenuPrint() {
  const { id = "" } = useParams();
  const menu = useResource(["kitchen-event-menu", id], () => kitchenApi.eventMenu(id));
  if (menu.error) return <ErrorText message={menu.error} />;
  if (!menu.data) return <LoadingSkeleton />;
  return (
    <KitchenEventDocument
      data={menu.data}
      toolbar={(
        <Button variant="outline" asChild>
          <Link to={`/kitchen/events/${id}`}><T id="kitchen-event-menu.print-preview.back">Back to the Kitchen Menu</T></Link>
        </Button>
      )}
    />
  );
}
