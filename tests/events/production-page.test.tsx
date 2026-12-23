import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import type { ProductionItem, ProductionOverview } from "../../shared/production";
import { queryClient } from "../../src/app/queryClient";
import { ProductionOverviewPage } from "../../src/features/events/production";
import { TestAuth } from "../auth-provider";

// Production opened from a link that names an event, as the daily Production
// list notice does.
const gala = "e0000000-0000-4000-8000-000000000001";
const lunch = "e0000000-0000-4000-8000-000000000002";
const task = (eventId: string, eventTitle: string, title: string): ProductionItem => ({
  id: `task:${title}:1`, eventId, eventTitle, eventDate: "2026-11-21", type: "task", title, due: "2026-11-20T14:00:00.000Z", complete: false, team: "production", assignedUserIds: [],
});
const overview: ProductionOverview = {
  days: [{
    date: "2026-11-20", items: [task(gala, "Autumn gala", "Build arch"), task(lunch, "Winter lunch", "Pack linens")],
    trucksAssigned: 0, truckCapacity: 3, overcommitted: false, truckConflict: false, staffOvercommitted: false,
  }],
  readiness: [],
};
let asked: string[];
beforeEach(() => {
  queryClient.clear();
  asked = [];
  vi.mocked(fetch).mockImplementation(async (input) => {
    const path = String(input);
    if (!path.startsWith("/api/production/overview")) return Response.json(path.startsWith("/api/layout/") ? null : []);
    asked.push(path);
    return Response.json(overview);
  });
});
const open = (path: string) => {
  const router = createMemoryRouter([{ path: "/production", element: <ProductionOverviewPage /> }], { initialEntries: [path] });
  render(<TestAuth><RouterProvider router={router} /></TestAuth>);
  return router;
};

it("shows the linked event's work in the linked window, and the filters still change it", async () => {
  open(`/production?event=${gala}&days=14`);
  expect(await screen.findByText("Build arch")).toBeInTheDocument();
  expect(screen.queryByText("Pack linens")).not.toBeInTheDocument();
  expect(asked).toEqual(["/api/production/overview?days=14"]);
  await userEvent.setup().click(screen.getByRole("button", { name: /^(Reset|Clear)/ }));
  expect(await screen.findByText("Pack linens")).toBeInTheDocument();
  expect(asked.at(-1)).toBe("/api/production/overview?days=7");
});

it("follows another event's link opened from the page, and shows everything without one", async () => {
  const router = open("/production");
  expect(await screen.findByText("Build arch")).toBeInTheDocument();
  expect(screen.getByText("Pack linens")).toBeInTheDocument();
  await router.navigate(`/production?event=${lunch}&days=7`);
  await waitFor(() => expect(screen.queryByText("Build arch")).not.toBeInTheDocument());
  expect(screen.getByText("Pack linens")).toBeInTheDocument();
});
