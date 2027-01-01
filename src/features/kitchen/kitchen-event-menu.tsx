import type { ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import { Printer } from "lucide-react";
import { kitchenBeo, placeOf } from "../../../shared/kitchen-beo";
import type { KitchenEventMenu } from "../../../shared/kitchen-overview";
import { kitchenBeoPage } from "../../../shared/page-layout-defaults";
import { restrictionsLine } from "../../../shared/guest-restrictions";
import { isRichTextEmpty } from "../../../shared/rich-text-plain";
import { T } from "../../app/copy";
import { useSteadyPhone } from "../../app/live-edit/carousel/steady-phone";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { RecordPageLayout } from "../../app/live-edit/record-page";
import { TrailBackLink } from "../../app/navigation-trail";
import { useResource } from "../../app/useResource";
import { Button, ErrorText, LoadingSkeleton, PageHeader } from "../../components/shared";
import { RecordHeaderActions } from "../../components/shared/record-header";
import { RichTextView } from "../../components/rich-text/RichTextView";
import { PrintLayout } from "../../components/print/PrintLayout";
import { usePrintDocument } from "../../components/print/print-document";
import { kitchenApi } from "../../services/kitchen";
import { GuestRestrictionsBlock } from "../common/guest-restrictions";
import { CourseCard, CourseFacts, CourseName, DishLine, DrinkLine, DrinksCard, DrinksTitle, eventFacts, FactsCard, FoodReadyLabel, FoodReadyTime, GroupNote, NotesCard, NotesTitle } from "./kitchen-beo-parts";
import "./kitchen-event-menu.css";

// An event's Kitchen BEO, opened from Kitchen › Overview. Under the event's name
// are its venue and address. The guests' allergies and dietary needs come first,
// across the page; then a card for each course beside the event's facts (Food
// Ready By in the largest type), the non-alcoholic drinks and the event's notes. On
// a phone the facts come before the courses. A part with nothing in it is left
// out; only Food Ready By always shows. Print prints only the page content on
// Letter portrait; More › Print Preview opens that layout on its own page
// (/print/kitchen/events/:id), without the app around it.

export const kitchenEventPrintPath = (eventId: string) => `/print/kitchen/events/${eventId}`;

const { heights, columns } = kitchenBeoPage;
// On a phone the cards are one under another, in the order they are written here.
const inOrder = { columns: [] };

const hasNotes = (data: KitchenEventMenu) => !isRichTextEmpty(data.eventNotes);

// The printed page (and Print preview).
function KitchenEventDocument({ data, toolbar }: { data: KitchenEventMenu; toolbar?: ReactNode }) {
  const beo = kitchenBeo(data);
  return (
    <PrintLayout title={data.title} subtitle={placeOf(data).join(", ")} runningLine={restrictionsLine(data.restrictions)} toolbar={toolbar}>
      <div className="kitchen-event-document">
        <GuestRestrictionsBlock value={data.restrictions} band />
        <dl>
          <div><dt><FoodReadyLabel /></dt><dd><FoodReadyTime data={data} /></dd></div>
          {eventFacts(data).map((fact) => <div key={fact.id}><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}
        </dl>
        {beo.courses.map((course) => (
          <section key={course.key} aria-label={course.name || "Menu"}>
            <h2><CourseName course={course} /> <CourseFacts course={course} /></h2>
            <ul className="kitchen-lines">{course.lines.map((line) => <DishLine key={line.key} line={line} links={false} />)}</ul>
            {course.notes.map((note) => <GroupNote key={note.group} note={note} />)}
          </section>
        ))}
        {beo.notes.map((note) => <GroupNote key={note.group} note={note} />)}
        {data.drinks.length > 0 && (
          <section aria-label="Non-Alcoholic Drinks">
            <h2><DrinksTitle /></h2>
            <ul className="kitchen-drinks">{data.drinks.map((drink, index) => <DrinkLine key={drink.key || index} drink={drink} />)}</ul>
          </section>
        )}
        {hasNotes(data) && <section aria-label="Notes"><h2><NotesTitle /></h2><RichTextView doc={data.eventNotes} /></section>}
      </div>
    </PrintLayout>
  );
}

export function KitchenEventMenuPage() {
  const { id = "" } = useParams();
  const menu = useResource(["kitchen-event-menu", id], () => kitchenApi.eventMenu(id));
  const printer = usePrintDocument();
  const navigate = useNavigate();
  const phone = useSteadyPhone();
  const back = (
    <TrailBackLink to="/kitchen/overview">
      <T id="kitchen-event-menu.back">← Kitchen Overview</T>
    </TrailBackLink>
  );
  if (menu.error) return <>{back}<ErrorText message={menu.error} /></>;
  const data = menu.data;
  if (!data) return <>{back}<LoadingSkeleton /></>;
  const beo = kitchenBeo(data);
  const place = placeOf(data).join(" · ");
  return (
    <>
      {back}
      {/* The record header rule: Print as the main action; Print preview under More. */}
      <PageHeader pageKey="kitchen.event-menu" foldAll={false} title={data.title} belowTitle={place && <span className="kitchen-event-place">{place}</span>}>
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
      <RecordPageLayout pageKey="kitchen.event-menu">
        <PageGrid pageKey="kitchen.event-menu" columns={phone ? inOrder : columns}>
          <Block id="guest-restrictions" name="Guest Restrictions" h={heights["guest-restrictions"]} fold={false}>
            <GuestRestrictionsBlock value={data.restrictions} band />
          </Block>
          <Block id="food-ready" name="Food Ready By" h={heights["food-ready"]} fold={false}>
            <FactsCard data={data} />
          </Block>
          {(beo.courses.length > 0 || beo.notes.length > 0) && <Block id="courses" name="Courses" h={heights.courses} fold={false}>
            <div className="kitchen-courses">
              {beo.courses.map((course) => <CourseCard key={course.key} course={course} />)}
              {beo.notes.length > 0 && (
                <section className="panel" aria-label="Kitchen Notes">
                  {beo.notes.map((note) => <GroupNote key={note.group} note={note} />)}
                </section>
              )}
            </div>
          </Block>}
          {data.drinks.length > 0 && <Block id="drinks" name="Non-Alcoholic Drinks" h={heights.drinks} fold={false}>
            <DrinksCard drinks={data.drinks} />
          </Block>}
          {hasNotes(data) && <Block id="event-notes" name="Notes" h={heights["event-notes"]} fold={false}>
            <NotesCard data={data} />
          </Block>}
        </PageGrid>
      </RecordPageLayout>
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
