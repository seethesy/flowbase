import type { ReactNode } from "react";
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

// The kitchen menu page of one event (FLOW-621), opened from Kitchen › Overview:
// Food ready by, # Servings and Sales manager, the event's notes (FLOW-678:
// read-only; the guests' allergies and dietary restrictions live there), the Menu (Dish
// with its category, Display, Allergens, Dietary, Notes, Recipe link) and the
// non-alcoholic drinks. Read-only. Print prints only the page content on Letter
// portrait with the event notes at the top; More › Print preview opens that
// layout on its own page (/print/kitchen/events/:id), without the app around it.

export const kitchenEventPrintPath = (eventId: string) => `/print/kitchen/events/${eventId}`;
const subtitleOf = (data: KitchenEventMenu) =>
  [formatBusinessWeekdayDate(data.date), data.venue].filter(Boolean).join(" · ");

// FLOW-678: the event's notes, read-only, where the guest allergies and
// dietary restrictions now live. FLOW-723: the red box only when there are
// notes; none shows a quiet grey line.
function EventNotes({ notes }: { notes: KitchenEventMenu["eventNotes"] }) {
  const empty = isRichTextEmpty(notes);
  return (
    <section className={empty ? "kitchen-allergies kitchen-allergies--empty" : "kitchen-allergies"} aria-labelledby="kitchen-notes-title">
      <h2 id="kitchen-notes-title"><T id="kitchen-event-menu.notes.title">Event notes</T></h2>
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

// FLOW-723: Display, Allergens, Dietary and Notes show only when some dish has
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
function DishTable({ dishes, links }: { dishes: KitchenEventDish[]; links: boolean }) {
  if (!dishes.length) return <p className="muted"><T id="kitchen-event-menu.menu.no-dishes">No dishes on the menu yet.</T></p>;
  const shown = dishColumns(dishes);
  return (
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
        {dishes.map((dish) => (
          <tr key={dish.id}>
            <td>
              <strong>{dish.name}</strong>
              {dish.category && <small className="kitchen-event-category">{dish.category}</small>}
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
        ))}
      </tbody>
    </table>
  );
}

function DrinkTable({ drinks }: { drinks: KitchenEventDrink[] }) {
  if (!drinks.length) return <p className="muted"><T id="kitchen-event-menu.drinks.none">No non-alcoholic drinks on this event.</T></p>;
  return (
    <table className="kitchen-event-table" aria-label="Drinks (non-alcoholic)">
      <thead>
        <tr>
          <th scope="col"><T id="kitchen-event-menu.drinks.drink">Drink</T></th>
          <th scope="col"><T id="kitchen-event-menu.drinks.amount">Amount</T></th>
        </tr>
      </thead>
      <tbody>
        {drinks.map((drink, index) => (
          <tr key={`${drink.name}-${index}`}>
            <td>{drink.name}</td>
            <td>{drink.amount || "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const tilesOf = (data: KitchenEventMenu) => [
  { key: "ready", label: <T id="kitchen-event-menu.glance.food-ready-by">Food ready by</T>, value: time(data.foodReadyTime) },
  { key: "servings", label: <T id="kitchen-event-menu.glance.servings"># Servings</T>, value: data.servings ?? "—" },
  { key: "sales", label: <T id="kitchen-event-menu.glance.sales-manager">Sales manager</T>, value: data.salesManager ?? "—" },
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
        <h2><T id="kitchen-event-menu.menu.title">Menu</T></h2>
        <DishTable dishes={data.dishes} links={false} />
        <h2><T id="kitchen-event-menu.drinks.title">Drinks (non-alcoholic)</T></h2>
        <DrinkTable drinks={data.drinks} />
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
      <T id="kitchen-event-menu.back">← Kitchen overview</T>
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
            { id: "print-preview", kind: "navigate", text: "Print preview", label: <T id="kitchen-event-menu.print-preview">Print preview</T>,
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
        <Block id="menu" name="Menu" h={12}>
          <section className="kitchen-event-section">
            <h2><T id="kitchen-event-menu.menu.title">Menu</T></h2>
            <DishTable dishes={data.dishes} links />
          </section>
        </Block>
        <Block id="drinks" name="Drinks" h={6}>
          <section className="kitchen-event-section">
            <h2><T id="kitchen-event-menu.drinks.title">Drinks (non-alcoholic)</T></h2>
            <DrinkTable drinks={data.drinks} />
          </section>
        </Block>
      </PageGrid>
      {/* Print from the page (FLOW-682: the shared print hook). */}
      {printer.portal(() => <KitchenEventDocument data={data} />, "kitchen-event-print")}
    </>
  );
}

// Print preview (FLOW-621): the printed layout on its own page, outside the app.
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
          <Link to={`/kitchen/events/${id}`}><T id="kitchen-event-menu.print-preview.back">Back to the kitchen menu</T></Link>
        </Button>
      )}
    />
  );
}
