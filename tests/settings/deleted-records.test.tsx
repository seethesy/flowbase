import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { queryClient } from "../../src/app/queryClient";
import { DeletedRecordsCard } from "../../src/features/settings/archived";
import { TestAuth } from "../auth-provider";

// Company Settings › History › Deleted Records: the line under a list that left
// records out, and the number Clear History asks about. Invented records only.
const id = (n: number) => `e1760000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const record = (n: number, entityType: string, name: string) =>
  ({ id: id(n), entityType, entityId: id(100 + n), name, deletedAt: "2026-12-01T12:00:00.000Z", deletedBy: null });
const limitLine = "Only the 500 records deleted last are listed.";

let more: boolean;
let count: () => Response | Promise<Response>;
let cleared: number;
beforeEach(() => {
  more = false;
  cleared = 0;
  count = () => Response.json({ count: 2 });
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = String(input);
    if (path === "/api/deletions/count") return count();
    if (path === "/api/deletions/clear" && init?.method === "POST") {
      cleared += 1;
      return Response.json({ purged: [], skipped: [] });
    }
    if (path === "/api/deletions")
      return Response.json([record(1, "client", "Juniper & Co."), record(2, "event", "Fall gala")], { headers: { "X-Has-More": String(more) } });
    return Response.json([]);
  });
});
afterEach(() => queryClient.clear());

const show = async () => {
  const router = createMemoryRouter([{ path: "/", element: <DeletedRecordsCard /> }]);
  render(<QueryClientProvider client={queryClient}><TestAuth><RouterProvider router={router} /></TestAuth></QueryClientProvider>);
  expect(await screen.findByText("Juniper & Co.")).toBeInTheDocument();
};
const clearButton = () => screen.getByRole("button", { name: "Clear History" });

it("asks about every deleted record, whatever is listed, searched for or filtered", async () => {
  const user = userEvent.setup();
  more = true;
  count = () => Response.json({ count: 501 });
  await show();
  expect(screen.getByText(limitLine)).toBeInTheDocument();
  await user.type(screen.getByPlaceholderText("Search deleted records…"), "nothing like it");
  await user.click(screen.getByRole("combobox", { name: "Type" }));
  await user.click(await screen.findByRole("option", { name: "Event" }));
  await waitFor(() => expect(screen.queryByText("Fall gala")).toBeNull());
  expect(screen.getByText(limitLine)).toBeInTheDocument();
  await user.click(clearButton());
  expect(await screen.findByRole("dialog", { name: "Permanently delete 501 records?" })).toBeInTheDocument();
});

it("asks about a single record in the singular, and has no line when all are listed", async () => {
  const user = userEvent.setup();
  count = () => Response.json({ count: 1 });
  await show();
  expect(screen.queryByText(limitLine)).toBeNull();
  await user.click(clearButton());
  expect(await screen.findByRole("dialog", { name: "Permanently delete 1 record?" })).toBeInTheDocument();
});

it("clears nothing while the number is loading or couldn't be read, and shows the error", async () => {
  const user = userEvent.setup();
  let fail = () => {};
  count = () => new Promise((resolve) => {
    fail = () => resolve(Response.json({ error: { code: "INTERNAL", message: "The count is out of order.", requestId: id(9) } }, { status: 400 }));
  });
  await show();
  expect(clearButton()).toBeDisabled();
  fail();
  expect(await screen.findByRole("alert")).toHaveTextContent("The count is out of order.");
  expect(clearButton()).toBeDisabled();
  await user.click(clearButton());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(cleared).toBe(0);
});
