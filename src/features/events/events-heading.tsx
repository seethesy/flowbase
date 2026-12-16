import type { ReactNode } from "react";
import { PageHeader } from "../../components/shared";
import { T } from "../../app/copy";

// The Events screen's heading, the same on its tabs (Overview, BEOs,
// Production), each with its own line under it and actions.
const subtitles = {
  overview: <T id="events-screen.calendar.events-at-negotiation-or-later-by-date">Pending, Preparation and Finished events, by date.</T>,
  beos: <T id="events-screen.beos.every-events-beo">{"Every event's BEO. Each approved version is also saved as a PDF in Documents."}</T>,
  production: <T id="events-screen.production.upcoming-work-across-events">Upcoming work across events: tasks, pulls, kitchen prep, shortages, staffing and trucks.</T>,
};

// Each tab's page layout, so its heading lines can be edited there.
const pageKeys: Record<keyof typeof subtitles, string> = {
  overview: "calendar.page",
  beos: "beos.list",
  production: "production.overview",
};

// Leads › BEO reads "All BEOs"; the other tabs keep "Events".
const titles: Partial<Record<keyof typeof subtitles, ReactNode>> = {
  overview: <T id="events-screen.events-heading.events">Events calendar</T>,
  production: <T id="events-screen.production.title">Production</T>,
  beos: <T id="events-screen.beos.title">All BEOs</T>,
};

export function EventsHeading({ tab, children }: { tab: keyof typeof subtitles; children?: ReactNode }) {
  return (
    <PageHeader pageKey={pageKeys[tab]} title={titles[tab]} subtitle={subtitles[tab]}>
      {children}
    </PageHeader>
  );
}
