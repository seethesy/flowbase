import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HashRouter, Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, expect, it } from "vitest";
import { keepTrailState, NavigationTrail, TrailBackLink } from "../../src/app/navigation-trail";
import { asksForLeadPage, leadPageState } from "../../src/features/leads/lead-page-state";
import { TestAuth } from "../auth-provider";

const leadId = "b0000000-0000-4000-8000-000000000001";
const eventId = "e0000000-0000-4000-8000-000000000001";
afterEach(() => { window.location.hash = ""; sessionStorage.clear(); });

it("a page reached through a redirect leads back to the page the link was on", async () => {
  window.location.hash = "#/sales/pipeline";
  render(<TestAuth><HashRouter><NavigationTrail><main id="main-content"><Routes>
    <Route path="/sales/pipeline" element={<><h1>Pipeline</h1><Link to={`/leads/${leadId}`}>Maya Example</Link></>} />
    <Route path="/leads/:id" element={<Navigate to={`/events/${eventId}`} replace state={keepTrailState} />} />
    <Route path="/events/:id" element={<TrailBackLink to="/events">← All Events</TrailBackLink>} />
  </Routes></main></NavigationTrail></HashRouter></TestAuth>);
  await userEvent.click(screen.getByRole("link", { name: "Maya Example" }));
  expect(await screen.findByRole("link", { name: "← Pipeline" })).toHaveAttribute("href", "#/sales/pipeline");
  // The mark that asked for it is gone from the history entry, the trail stays.
  const { usr } = window.history.state as { usr: Record<string, unknown> };
  expect(usr).not.toHaveProperty("keepTrail");
  expect(usr.navigationTrail).toBeTruthy();
});

// A lead's address opens its event, unless the link asks for the lead's page.
function LeadOrEvent() {
  const { state } = useLocation();
  return asksForLeadPage(state) ? <><h1>Lead page</h1><Link to="/clients/c1">Juniper</Link></> : <Navigate to={`/events/${eventId}`} replace state={keepTrailState} />;
}

it("the back arrow opens the lead's page again, not its event", async () => {
  window.location.hash = `#/events/${eventId}`;
  render(<TestAuth><HashRouter><NavigationTrail><main id="main-content"><Routes>
    <Route path="/events/:id" element={<><h1>Fall gala</h1><Link to={`/leads/${leadId}`} state={leadPageState}>Lead chip</Link></>} />
    <Route path="/leads/:id" element={<><TrailBackLink to="/leads">← Leads</TrailBackLink><LeadOrEvent /></>} />
    <Route path="/clients/:id" element={<TrailBackLink to="/clients">← Clients</TrailBackLink>} />
  </Routes></main></NavigationTrail></HashRouter></TestAuth>);
  await userEvent.click(screen.getByRole("link", { name: "Lead chip" }));
  await userEvent.click(await screen.findByRole("link", { name: "Juniper" }));
  await userEvent.click(await screen.findByRole("link", { name: "← Lead page" }));
  expect(await screen.findByRole("heading", { name: "Lead page" })).toBeInTheDocument();
  expect(window.location.hash).toBe(`#/leads/${leadId}`);
  // And from there back to the event the chip was on.
  expect(screen.getByRole("link", { name: "← Fall gala" })).toHaveAttribute("href", `#/events/${eventId}`);
});
