import { Link, useParams } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import { Printer, X } from "lucide-react";
import { kitchenBeo, placeOf } from "../../../shared/kitchen-beo";
import type { KitchenEventMenu } from "../../../shared/kitchen-overview";
import { kitchenBeoPage } from "../../../shared/page-layout-defaults";
import { Plural, T } from "../../app/copy";
import { useSteadyPhone } from "../../app/live-edit/carousel/steady-phone";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { RecordPageLayout } from "../../app/live-edit/record-page";
import { TrailBackLink } from "../../app/navigation-trail";
import { useResource } from "../../app/useResource";
import { Button, ErrorText, LoadingSkeleton, PageHeader } from "../../components/shared";
import { RecordHeaderActions } from "../../components/shared/record-header";
import { usePrintDocument } from "../../components/print/print-document";
import { kitchenApi } from "../../services/kitchen";
import { GuestRestrictionsBlock } from "../common/guest-restrictions";
import { CourseCard, DrinksCard, FactsCard, GroupNote, NotesCard } from "./kitchen-beo-parts";
import { CoursesForm, DrinksForm, FoodReadyField, KitchenBeoEditActions, NotesForm } from "./kitchen-beo-edit";
import { KitchenBeoPaper } from "./kitchen-beo-print";
import { useKitchenBeoEdit } from "./use-kitchen-beo-edit";
import { useRemovedDishes } from "./use-removed-dishes";
import "./kitchen-event-menu.css";

// An event's Kitchen BEO, opened from Kitchen › Overview. Under the event's name
// are its venue and address. The guests' allergies and dietary needs come first,
// across the page; then a card for each course beside the event's facts (Food
// Ready By in the largest type), the non-alcoholic drinks and the event's notes. On
// a phone the facts come before the courses. A part with nothing in it is left
// out; only Food Ready By always shows. Who may change the event's kitchen menu has
// Edit, which turns the cards into a form (kitchen-beo-edit.tsx). Print prints the
// Kitchen BEO on paper (kitchen-beo-print.tsx); More › Print Preview opens that
// layout on its own page (/print/kitchen/events/:id), without the app around it.

export const kitchenEventPrintPath = (eventId: string) => `/print/kitchen/events/${eventId}`;

const { heights, columns } = kitchenBeoPage;
// On a phone the cards are one under another, in the order they are written here.
const inOrder = { columns: [] };

// What left the event's menu since the page was last open here.
function RemovedDishes({ menu }: { menu: KitchenEventMenu }) {
  const { names, dismiss } = useRemovedDishes(menu);
  if (!names.length) return null;
  return (
    <div className="kitchen-removed" role="status">
      <span><Plural id="kitchen-event-menu.removed-dishes" count={names.length} values={{ names: names.join(", ") }} one="{names} was taken off the event's menu, so it is no longer on this Kitchen BEO." other="{names} were taken off the event's menu, so they are no longer on this Kitchen BEO." /></span>
      <Button variant="ghost" size="icon" aria-label="Dismiss" title="Dismiss" onClick={dismiss}><X size={16} aria-hidden /></Button>
    </div>
  );
}

export function KitchenEventMenuPage() {
  const { id = "" } = useParams();
  const menu = useResource(["kitchen-event-menu", id], () => kitchenApi.eventMenu(id));
  const printer = usePrintDocument();
  const navigate = useNavigate();
  const phone = useSteadyPhone();
  const edit = useKitchenBeoEdit(menu.data, menu.replace, () => void menu.refresh());
  const back = (
    <TrailBackLink to="/kitchen/overview">
      <T id="kitchen-event-menu.back">← Kitchen Overview</T>
    </TrailBackLink>
  );
  const data = menu.data;
  // A form being filled in stays, whatever a later load says.
  if (menu.error && !edit.draft) return <>{back}<ErrorText message={menu.error} /></>;
  if (!data) return <>{back}<LoadingSkeleton /></>;
  const { draft } = edit;
  const beo = kitchenBeo(data);
  const form = draft && { data, changes: draft.changes, onChange: edit.change };
  const place = placeOf(data).join(" · ");
  return (
    <>
      {back}
      {/* The record header rule: Print as the main action, then Edit; Print Preview
          under More. While editing only Reset All, Cancel and Save. */}
      <PageHeader pageKey="kitchen.event-menu" foldAll={false} title={data.title} belowTitle={place && <span className="kitchen-event-place">{place}</span>}>
        <RecordHeaderActions
          main={!draft && <Button onClick={printer.print}>
            <Printer size={16} aria-hidden />
            <T id="kitchen-event-menu.print">Print</T>
          </Button>}
          edit={edit.canEdit && <LayoutItem id="kitchen.event-menu.edit" name="Edit"><KitchenBeoEditActions edit={edit} /></LayoutItem>}
          more={[
            !draft && { id: "print-preview", kind: "navigate", text: "Print Preview", label: <T id="kitchen-event-menu.print-preview">Print Preview</T>,
              onSelect: () => navigate(kitchenEventPrintPath(data.eventId)) },
          ]}
        />
      </PageHeader>
      <ErrorText message={edit.error} />
      <RemovedDishes menu={data} />
      <RecordPageLayout pageKey="kitchen.event-menu">
        <PageGrid pageKey="kitchen.event-menu" columns={phone ? inOrder : columns}>
          <Block id="guest-restrictions" name="Guest Restrictions" h={heights["guest-restrictions"]} fold={false}>
            <GuestRestrictionsBlock value={data.restrictions} band>
              {draft && <Link className="kitchen-restrictions-link" to={`/events/${data.eventId}`}><T id="kitchen-event-menu.change-restrictions">Change These on the Event</T></Link>}
            </GuestRestrictionsBlock>
          </Block>
          <Block id="food-ready" name="Food Ready By" h={heights["food-ready"]} fold={false}>
            <FactsCard data={data} foodReady={draft && <FoodReadyField value={draft.foodReady.value} onChange={edit.setFoodReady} />} />
          </Block>
          {(form || beo.courses.length > 0 || beo.groupNotes.length > 0) && <Block id="courses" name="Courses" h={heights.courses} fold={false}>
            {form ? <CoursesForm {...form} /> : (
              <div className="kitchen-courses">
                {beo.courses.map((course) => <CourseCard key={course.key} course={course} />)}
                {beo.groupNotes.length > 0 && (
                  <section className="panel" aria-label="Kitchen Notes">
                    {beo.groupNotes.map((note) => <GroupNote key={note.group} note={note} />)}
                  </section>
                )}
              </div>
            )}
          </Block>}
          {(form || beo.drinks.length > 0) && <Block id="drinks" name="Non-Alcoholic Drinks" h={heights.drinks} fold={false}>
            {form ? <DrinksForm {...form} /> : <DrinksCard drinks={beo.drinks} />}
          </Block>}
          {(form || beo.notes.doc) && <Block id="event-notes" name="Notes" h={heights["event-notes"]} fold={false}>
            {form ? <NotesForm {...form} /> : <NotesCard data={data} notes={beo.notes} />}
          </Block>}
        </PageGrid>
      </RecordPageLayout>
      {/* Print from the page (the shared print hook). */}
      {printer.portal(() => <KitchenBeoPaper data={data} />, "kitchen-event-print")}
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
    <KitchenBeoPaper
      data={menu.data}
      toolbar={(
        <Button variant="outline" asChild>
          <Link to={`/kitchen/events/${id}`}><T id="kitchen-event-menu.print-preview.back">Back to the Kitchen BEO</T></Link>
        </Button>
      )}
    />
  );
}
