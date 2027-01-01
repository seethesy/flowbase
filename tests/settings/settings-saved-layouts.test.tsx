import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { builtinRoleInfos } from "../../shared/access";
import { emptyLayout, type LayoutBlock, type LayoutDoc } from "../../shared/layout";
import { newRow } from "../../shared/page-grid";
import { defaultMatrix } from "../../shared/role-permissions";
import { CopyProvider } from "../../src/app/copy";
import { queryClient } from "../../src/app/queryClient";
import { RolesAccessTab } from "../../src/features/settings/tabs/roles-access";
import { TestAuth } from "../auth-provider";

// A settings page whose saved layout still names a card the page doesn't have
// opens with the cards it does have, and nothing in the missing one's place.

let layouts: Record<string, LayoutDoc> = {};
beforeEach(() => {
  queryClient.clear();
  layouts = {};
  vi.mocked(fetch).mockImplementation(async (input) => {
    const path = String(input).split("?")[0];
    if (path === "/api/copy") return Response.json({});
    if (path.startsWith("/api/layout/")) {
      const pageKey = path.slice("/api/layout/".length);
      const layout = layouts[pageKey];
      return Response.json(layout ? { pageKey, layout, updatedAt: "2026-11-20T12:00:00.000Z", updatedBy: null } : null);
    }
    if (path === "/api/permissions") return Response.json({ matrix: defaultMatrix });
    if (path === "/api/roles") return Response.json(builtinRoleInfos());
    return Response.json([]);
  });
});

const saved = (...ids: string[]): LayoutDoc => ({
  ...emptyLayout(),
  grid: { rows: ids.map(() => newRow([10000], 200)) },
  blocks: ids.map((id, y) => ({ kind: "builtin", id, x: 0, y, w: 1, h: 1 }) as LayoutBlock),
});
const open = (path: string, page: ReactNode) => {
  const router = createMemoryRouter([{ path: "*", element: <div data-testid="page">{page}</div> }], { initialEntries: [path] });
  render(<QueryClientProvider client={queryClient}><TestAuth role="software_engineer">
    <CopyProvider canEdit canEditLayout userId="38000000-0000-4000-8000-000000000001"><RouterProvider router={router} /></CopyProvider>
  </TestAuth></QueryClientProvider>);
};
const cards = () => [...screen.getByTestId("page").querySelectorAll("section.panel h2")].map((title) => title.textContent);

it("opens Roles & Access with its own cards when the saved layout names a dashboard cards grid", async () => {
  layouts["settings.roles"] = saved("cards", "areas", "roles");
  open("/developer/roles", <RolesAccessTab />);
  // Archived Roles, which the layout doesn't know yet, comes last.
  await waitFor(() => expect(cards()).toEqual(["Areas", "Roles", "Archived Roles"]));
  expect(screen.queryByRole("alert")).toBeNull();
});
