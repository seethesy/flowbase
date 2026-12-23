import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { Breadcrumbs } from "../../src/components/layout/AppShell";
import { juniper, chairs } from "../e2e/fixtures";

it.each([
  { path: `/clients/${juniper().id}`, record: juniper(), endpoint: `/api/clients/${juniper().id}` },
  { path: `/inventory/${chairs().id}`, record: chairs(), endpoint: `/api/inventory/items/${chairs().id}` },
])("uses the record's name from the API for $path", async ({ path, record, endpoint }) => {
  vi.mocked(fetch).mockImplementation(async (url) => {
    expect(String(url)).toBe(endpoint);
    return Response.json({ ...record, name: "Renamed record" });
  });
  render(<MemoryRouter initialEntries={[path]}><Breadcrumbs /></MemoryRouter>);
  expect(await within(screen.getByRole("navigation", { name: "Breadcrumb" })).findByText("Renamed record")).toBeInTheDocument();
});

it("does not request item details for inventory subpages", () => {
  render(<MemoryRouter initialEntries={["/inventory/order"]}><Breadcrumbs /></MemoryRouter>);
  expect(fetch).not.toHaveBeenCalled();
});
