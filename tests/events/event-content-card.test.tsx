import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import type { EventContent, EventContentItem } from "../../shared/content";
import { queryClient } from "../../src/app/queryClient";
import { ConfirmHost } from "../../src/components/shared/dialog";
import { EventContentCard } from "../../src/features/events/event-content";
import { TestAuth } from "../auth-provider";

// The Content and Files card against an API that keeps what it is sent.
const eventId = "e0000000-0000-4000-8000-000000000001";
const file = (n: number, name: string): EventContentItem => ({
  id: `f0000000-0000-4000-8000-00000000000${n}`, attachmentId: `a0000000-0000-4000-8000-00000000000${n}`, kind: "file", name, fileName: `${name}.pdf`,
  contentType: "application/pdf", size: 1000, seconds: null, addedBy: null, addedAt: "2026-11-01T12:00:00.000Z", mayRename: true, mayDelete: true, urls: null, urlsExpireAt: null,
});
let content: EventContent;
beforeEach(() => {
  queryClient.clear();
  content = { items: [file(1, "Floor plan")], next: null, moreMedia: false, mayAddFiles: true, mayAddMedia: true };
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = String(input);
    if (path === `/api/content/events/${eventId}`) return Response.json(content);
    if (init?.method === "PATCH") {
      const renamed = { ...content.items[0], ...(JSON.parse(String(init.body)) as { name: string }) };
      content = { ...content, items: content.items.map((item) => (item.id === renamed.id ? renamed : item)) };
      return Response.json(renamed);
    }
    return Response.json([]);
  });
});

it("keeps a file added while another was being renamed", async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><TestAuth><EventContentCard eventId={eventId} /><ConfirmHost /></TestAuth></MemoryRouter>);
  await user.click(await screen.findByRole("combobox", { name: "Actions for Floor plan" }));
  await user.click(await screen.findByRole("option", { name: "Rename" }));
  const ask = await screen.findByRole("alertdialog", { name: "Rename File" });
  const name = within(ask).getByRole("textbox", { name: "Name" });
  await user.clear(name);
  await user.type(name, "Final floor plan");
  content = { ...content, items: [...content.items, file(2, "Seating chart")] };
  await act(() => queryClient.invalidateQueries({ queryKey: ["event-content", eventId] }));
  expect(await screen.findByText("Seating chart")).toBeInTheDocument();
  await user.click(within(ask).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.getByText("Final floor plan")).toBeInTheDocument());
  expect(screen.getByText("Seating chart")).toBeInTheDocument();
});
