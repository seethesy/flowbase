import { CalendarDays } from "lucide-react";
import { useState } from "react";
import type { ColumnDef } from "../../components/shared/table-features";
import type { KitchenOverviewRow } from "../../../shared/kitchen-overview";
import { formatBusinessWeekdayDate } from "../../../shared/time";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { T, useCopy } from "../../app/copy";
import { useResource } from "../../app/useResource";
import { DataTable, LoadingSkeleton, ErrorText, RecordBubble, SearchInput, EmptyState } from "../../components/shared";
import { kitchenApi } from "../../services/kitchen";
import { time } from "../events/event-format";
import { KitchenHeading } from "./kitchen-screen";
import { SalespeopleNames } from "../events/event-salesperson";

// Kitchen › Overview: the kitchen's list of upcoming events,
// one row per event in the next 14 days with Event, Date (today's marked
// "Today"), Food ready by and Sales manager. Sortable, with a search box. A row
// (click or Enter) opens the event's kitchen menu page.

export const kitchenEventPath = (eventId: string) => `/kitchen/events/${eventId}`;

export function KitchenOverviewPage() {
  const overview = useResource(["kitchen-overview"], kitchenApi.overview);
  const searchPlaceholder = useCopy("kitchen-overview.search.placeholder", "Search events");
  const [search, setSearch] = useState("");
  const data = overview.data;
  const today = data?.today ?? "";

  const columns: ColumnDef<KitchenOverviewRow, unknown>[] = [
    { id: "event", header: "Event", accessorFn: (row) => row.eventTitle, cell: ({ row }) => <RecordBubble kind="event" id={row.original.eventId} to={kitchenEventPath(row.original.eventId)}>{row.original.eventTitle}</RecordBubble> },
    {
      id: "date",
      header: "Date",
      accessorFn: (row) => row.date,
      cell: ({ row }) => (
        <span className="kitchen-overview-date">
          {formatBusinessWeekdayDate(row.original.date)}
          {row.original.date === today && (
            <span className="badge kitchen-overview-today"><T id="kitchen-overview.table.today">Today</T></span>
          )}
        </span>
      ),
      meta: { csv: (row) => row.date },
    },
    {
      id: "ready",
      header: "Food Ready By",
      accessorFn: (row) => `${row.date}T${row.foodReadyTime}`,
      cell: ({ row }) => time(row.original.foodReadyTime),
      meta: { csv: (row) => row.foodReadyTime },
    },
    // Every salesperson as bubbles (the text sorts, searches and exports).
    { id: "sales", header: "Sales Manager", accessorFn: (row) => row.salesManager ?? "—",
      cell: ({ row }) => row.original.salespeople
        ? <SalespeopleNames people={row.original.salespeople} oneLine empty="—" />
        : (row.original.salesManager ?? "—"), meta: { csv: (row) => row.salesManager ?? "" } },
  ];
  const needle = search.trim().toLowerCase();
  const rows = (data?.rows ?? []).filter(
    (row) => !needle || [row.eventTitle, row.salesManager ?? ""].some((text) => text.toLowerCase().includes(needle)),
  );

  return (
    <>
      <KitchenHeading tab="overview" />
      <PageGrid pageKey="kitchen.overview">
        <Block id="menu-items" name="Events" h={24}>
          <ErrorText message={overview.error} />
          {!data && !overview.error && <LoadingSkeleton />}
          {data && !data.rows.length && (
            <EmptyState icon={CalendarDays} title={<T id="kitchen-overview.table.no-events">No events in the next 14 days.</T>} />
          )}
          {data && data.rows.length > 0 && (
            // Help guides point at the events list by data-guide.
            <div data-guide="kitchen.events">
              <div className="kitchen-overview-search">
                <SearchInput value={search} onChange={setSearch} placeholder={searchPlaceholder} copyId="kitchen-overview.search.placeholder" />
              </div>
              <DataTable
                search={false}
                copyKey="kitchen-overview.table"
                data={rows}
                columns={columns}
                rowHref={(row) => kitchenEventPath(row.eventId)}
                label={<T id="kitchen-overview.table.events">Upcoming Events</T>} labelOne={<T id="kitchen-overview.table.events-one">Upcoming Event</T>}
                exportName="kitchen-overview"
              />
            </div>
          )}
        </Block>
      </PageGrid>
    </>
  );
}
