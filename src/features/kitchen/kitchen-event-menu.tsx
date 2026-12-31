import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import { Printer } from "lucide-react";
import { kitchenDisplayLabels } from "../../../shared/kitchen-menu";
import type { KitchenEventDish, KitchenEventDrink, KitchenEventMenu } from "../../../shared/kitchen-overview";
import { piecesText } from "../../../shared/pieces";
import { restrictionsLine, shortBusinessDay } from "../../../shared/guest-restrictions";
import { formatBusinessWeekdayDate } from "../../../shared/time";
import { LabelT, Plural, T } from "../../app/copy";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { TrailBackLink } from "../../app/navigation-trail";
import { useResource } from "../../app/useResource";
import { Button, ErrorText, LoadingSkeleton, PageHeader } from "../../components/shared";
import { RecordBubble } from "../../components/shared/record-bubble";
import { RecordHeaderActions } from "../../components/shared/record-header";
import { PrintLayout } from "../../components/print/PrintLayout";
import { usePrintDocument } from "../../components/print/print-document";
import { kitchenApi } from "../../services/kitchen";
import { GuestRestrictionsBlock, GuestTags } from "../common/guest-restrictions";
import { time } from "../events/event-format";
import { RichTextView } from "../../components/rich-text/RichTextView";
import { isRichTextEmpty } from "../../../shared/rich-text-plain";
import "./kitchen-event-menu.css";

// The kitchen menu page of one event, opened from Kitchen › Overview. Under the
// name: date, venue, food ready time and servings. Then the guests' allergies and
// dietary needs (GuestRestrictionsBlock), set apart from everything else; the
// Menu (each dish with its notes under it, Display, the tags the dish itself has,
// and its servings); the non-alcoholic drinks; and the event's notes last,
// folded to their first lines. The notes of the event's BEO (or the recipes' BEO
// notes while it has none) sit under their dishes and drinks. The Menu, the
// drinks and the notes are left out while there is nothing in them. Read-only.
// Print prints only the page content on Letter portrait, with the restrictions
// on one line at the top of each following page; More › Print preview opens that
// layout on its own page (/print/kitchen/events/:id), without the app around it.

export const kitchenEventPrintPath = (eventId: string) => `/print/kitchen/events/${eventId}`;

// The line under the event's name.
function EventLine({ data }: { data: KitchenEventMenu }) {
  const parts: [string, ReactNode][] = [
    ["date", formatBusinessWeekdayDate(data.date)],
    ["venue", data.venue],
    ["ready", <T id="kitchen-event-menu.line.food-ready-by" values={{ time: time(data.foodReadyTime) }}>{"Food ready by {time}"}</T>],
    ["servings", data.servings !== null && <Plural id="kitchen-event-menu.line.servings" count={data.servings} one="{count} serving" other="{count} servings" />],
    ["sales", data.salesManager && <T id="kitchen-event-menu.line.sales-manager" values={{ name: data.salesManager }}>{"Sales manager {name}"}</T>],
  ];
  return (
    <span className="kitchen-event-line">
      {parts.filter(([, part]) => Boolean(part)).map(([key, part], index) => (
        <Fragment key={key}>{index > 0 && " · "}<span data-event-line={key}>{part}</span></Fragment>
      ))}
    </span>
  );
}

// The event's Company notes, read-only, under the dishes: how many and when they
// last changed, folded to their first lines until Show all. On paper they are
// always whole.
function EventNotes({ data, folds }: { data: KitchenEventMenu; folds: boolean }) {
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  const text = useRef<HTMLDivElement>(null);
  const folded = folds && !open;
  // Show all only when the folded notes hide something.
  useLayoutEffect(() => {
    const box = text.current;
    if (!box || !folded) return;
    const measure = () => setCut(box.scrollHeight > box.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [folded, data.eventNotes]);
  const { count, updatedAt } = data.notesSummary;
  return (
    <section className="kitchen-event-section kitchen-event-notes" aria-labelledby="kitchen-notes-title">
      <div className="kitchen-event-notes__head">
        <h2 id="kitchen-notes-title"><T id="kitchen-event-menu.notes.title">Event Notes</T></h2>
        <small className="muted">
          <Plural id="kitchen-event-menu.notes.count" count={count} one="{count} note" other="{count} notes" />
          {updatedAt && <> · <T id="kitchen-event-menu.notes.updated" values={{ date: shortBusinessDay(updatedAt) }}>{"updated {date}"}</T></>}
        </small>
        {folds && (cut || open) && (
          <Button variant="outline" aria-expanded={open} aria-controls="kitchen-notes-text" onClick={() => setOpen(!open)}>
            {open ? <T id="kitchen-event-menu.notes.show-less">Show Less</T> : <T id="kitchen-event-menu.notes.show-all">Show All</T>}
          </Button>
        )}
      </div>
      <div ref={text} id="kitchen-notes-text" className={folded ? "kitchen-event-notes__text kitchen-event-notes__text--folded" : "kitchen-event-notes__text"}>
        <RichTextView doc={data.eventNotes} />
      </div>
    </section>
  );
}

function DisplayLabel({ display }: { display: KitchenEventDish["display"] }) {
  if (!display) return <>—</>;
  return <LabelT id="labels.kitchen-display" value={display}>{kitchenDisplayLabels[display]}</LabelT>;
}

// Display, the tags and Servings show only when some dish has a value for them,
// on the page and on paper.
export function dishColumns(dishes: readonly KitchenEventDish[]) {
  return {
    display: dishes.some((dish) => dish.display),
    tags: dishes.some((dish) => dish.allergens.length + dish.dietaryTags.length > 0),
    servings: dishes.some((dish) => dish.servings !== null || dish.pieces),
  };
}

// A cell's column name, shown only on a phone, where each dish is a block.
const CellLabel = ({ children }: { children: ReactNode }) => <small className="kitchen-event-cell-label" aria-hidden>{children}</small>;

// The Menu table. The page links each dish to its recipe; the printout has no links.
// Under a dish's name: its category, its kitchen note, and its note from the
// event's BEO in italics. Each menu group's kitchen note in a row of its own after the group's last dish
// (a group with no dish on the sheet keeps its note under the table).
function DishTable({ dishes, kitchenNotes, links }: { dishes: KitchenEventDish[]; kitchenNotes: KitchenEventMenu["kitchenNotes"]; links: boolean }) {
  if (!dishes.length) return <GroupNotes notes={kitchenNotes} />;
  const shown = dishColumns(dishes);
  const columns = 1 + [shown.display, shown.tags, shown.servings].filter(Boolean).length;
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
            {shown.tags && <th scope="col"><T id="kitchen-event-menu.menu.tags">Contains / Suits</T></th>}
            {shown.servings && <th scope="col" className="kitchen-event-number"><T id="kitchen-event-menu.menu.servings">Servings</T></th>}
          </tr>
        </thead>
        <tbody>
          {dishes.map((dish, index) => {
            const groupNotes = noteAt.get(index) ?? [];
            return (
              <Fragment key={dish.id}>
                <tr>
                  <td>
                    {links ? <RecordBubble kind="recipe" id={dish.recipeId}>{dish.name}</RecordBubble> : <strong>{dish.name}</strong>}
                    {dish.category && <small className="kitchen-event-category">{dish.category}</small>}
                    {dish.notes.trim() && <span className="kitchen-event-dish-note">{dish.notes}</span>}
                    {dish.beoNote && <em className="kitchen-event-beo-note">{dish.beoNote}</em>}
                  </td>
                  {shown.display && (
                    <td>
                      <CellLabel><T id="kitchen-event-menu.menu.display">Display</T></CellLabel>
                      <DisplayLabel display={dish.display} />
                    </td>
                  )}
                  {shown.tags && (
                    <td>
                      <CellLabel><T id="kitchen-event-menu.menu.tags">Contains / Suits</T></CellLabel>
                      {dish.allergens.length + dish.dietaryTags.length > 0 ? (
                        <span className="kitchen-event-dish-tags">
                          {dish.allergens.length > 0 && <GuestTags tone="allergy" labels={dish.allergens} />}
                          {dish.dietaryTags.length > 0 && <GuestTags tone="dietary" labels={dish.dietaryTags} />}
                        </span>
                      ) : "—"}
                    </td>
                  )}
                  {shown.servings && (
                    <td className="kitchen-event-number">
                      <CellLabel><T id="kitchen-event-menu.menu.servings">Servings</T></CellLabel>
                      {dish.pieces ? piecesText(dish.pieces) : dish.servings ?? <T id="kitchen-event-menu.menu.to-be-decided">TBD</T>}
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

const hasNotes = (data: KitchenEventMenu) => !isRichTextEmpty(data.eventNotes);

// The printed page (and Print preview), in the page's order.
function KitchenEventDocument({ data, toolbar }: { data: KitchenEventMenu; toolbar?: ReactNode }) {
  return (
    <PrintLayout title={data.title} subtitle={<EventLine data={data} />} runningLine={restrictionsLine(data.restrictions)} toolbar={toolbar}>
      <div className="kitchen-event-document">
        <GuestRestrictionsBlock value={data.restrictions} />
        {hasMenu(data) && (
          <>
            <h2><T id="kitchen-event-menu.menu.title">Menu</T></h2>
            <DishTable dishes={data.dishes} kitchenNotes={data.kitchenNotes} links={false} />
          </>
        )}
        {hasDrinks(data) && (
          <>
            <h2><T id="kitchen-event-menu.drinks.title">Drinks (Non-Alcoholic)</T></h2>
            <DrinkTable drinks={data.drinks} />
          </>
        )}
        {hasNotes(data) && <EventNotes data={data} folds={false} />}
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
      <PageHeader pageKey="kitchen.event-menu" title={data.title} belowTitle={<EventLine data={data} />}>
        <RecordHeaderActions
          main={<Button onClick={printer.print}>
            <Printer size={16} aria-hidden />
            <T id="kitchen-event-menu.print">Print</T>
          </Button>}
          more={[
            { id: "print-preview", kind: "navigate", text: "Print Preview", label: <T id="kitchen-event-menu.print-preview">Print Preview</T>,
              onSelect: () => navigate(kitchenEventPrintPath(data.eventId)) },
          ]}
        />
      </PageHeader>
      <PageGrid pageKey="kitchen.event-menu">
        <Block id="guest-restrictions" name="Guest Restrictions" h={4}>
          <GuestRestrictionsBlock value={data.restrictions} />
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
        {hasNotes(data) && <Block id="event-notes" name="Event Notes" h={4}>
          <EventNotes data={data} folds />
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
