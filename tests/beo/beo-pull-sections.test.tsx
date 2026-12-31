import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { queryClient } from "../../src/app/queryClient";
import { BeoPullSections } from "../../src/features/beo/beo-pull-sections";
import { TestAuth } from "../auth-provider";
import { beoView } from "../fixtures/beo/beo-view";
import { pullEventId, pullLine, pullLists, pullListServer, readList, uuid } from "../fixtures/pull-list-server";

// The BEO editor's Pull Lists section: the event's lists as the BEO prints them,
// with the sections of the event's Pull List card. Invented data only.
const decor = { id: uuid(1), name: "Decor" };
const lines = [
  pullLine(10, { name: "Chair", quantity: 40, unload: "Tent", status: "pulled" }),
  pullLine(11, { name: "Linen", groupId: decor.id, status: "loaded" }),
  pullLine(20, { name: "Ice bin", list: "bar", quantity: null, tbd: true }),
];
// What the BEO was loaded with: one line, no section.
const { content } = beoView();

let server: ReturnType<typeof pullListServer>;
beforeEach(() => {
  queryClient.clear();
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => server.answer(String(input), init) ?? Response.json([])));
});
afterEach(() => vi.unstubAllGlobals());

const onSaved = vi.fn();
function show(list = pullLists(lines, { rental: [decor] }), editable = true) {
  onSaved.mockClear();
  server = pullListServer(list);
  render(<TestAuth><BeoPullSections eventId={pullEventId} content={content} editable={editable} onSaved={onSaved} /></TestAuth>);
  return userEvent.setup();
}
const table = (name: string) => screen.findByRole("region", { name });
const rows = (region: HTMLElement) => readList(region.querySelector(".pull-lines"));

it("has a table for each list with lines, with Pulled and Loaded ticked by status", async () => {
  show();
  const rental = await table("Rental Pull List");
  await waitFor(() => expect(rows(rental)).toEqual(["Chair", "[Decor]", "Linen"]));
  expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual(["Rentals", "Bar"]);
  expect([...rental.querySelectorAll(".pull-columns > span")].map((each) => each.textContent).filter(Boolean)).toEqual(["Pulled", "Loaded", "Qty", "Item", "Unload"]);
  const ticks = (name: string) => within(within(rental).getByText(name).closest("li")!).getAllByRole("img").map((each) => each.getAttribute("aria-label"));
  expect(ticks("Chair")).toEqual(["Pulled", "Not Loaded"]);
  expect(ticks("Linen")).toEqual(["Pulled", "Loaded"]);
  expect(within(rental).getByText("Tent")).toBeInTheDocument();
  expect(within(await table("Bar Pull List")).getByText("TBD")).toBeInTheDocument();
});

it("adds, moves and removes the sections of the event's own list, and loads the BEO again after each", async () => {
  const user = show();
  const rental = await table("Rental Pull List");
  await user.click(await within(rental).findByRole("combobox", { name: "Add Section to Rental Pull List" }));
  expect(screen.getByRole("option", { name: "Decor" })).toHaveAttribute("aria-disabled", "true");
  await user.click(screen.getByRole("option", { name: "Buffet" }));
  await waitFor(() => expect(rows(rental)).toEqual(["Chair", "[Decor]", "Linen", "[Buffet]"]));
  expect(onSaved).toHaveBeenCalledTimes(1);
  await act(async () => { fireEvent.keyDown(within(rental).getByRole("button", { name: /^Reorder Buffet/ }), { key: "ArrowUp" }); });
  expect(rows(rental)).toEqual(["Chair", "[Buffet]", "[Decor]", "Linen"]);
  await user.click(within(rental).getByRole("button", { name: "Remove Section Decor" }));
  await waitFor(() => expect(rows(rental)).toEqual(["Chair", "Linen", "[Buffet]"]));
  expect(onSaved).toHaveBeenCalledTimes(3);
  expect(server.writes.map((write) => write.at)).toEqual(["POST /groups", `POST /groups/${uuid(701)}/move`, `DELETE /groups/${decor.id}`]);
});

it("only shows what the BEO holds when it is read-only, or to someone who can't change the lists", async () => {
  show(pullLists(lines, { rental: [decor] }), false);
  expect(rows(await table("Rental Pull List"))).toEqual(["Chafing dish"]);
  expect(fetch).not.toHaveBeenCalled();
  show(pullLists([], {}, "puller"));
  await waitFor(() => expect(fetch).toHaveBeenCalled());
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  for (const region of screen.getAllByRole("region")) expect(rows(region)).toEqual(["Chafing dish"]);
  expect(screen.queryByRole("combobox")).toBeNull();
});

it("says there is no pull list yet for an event without lines", async () => {
  show(pullLists([]));
  expect(await screen.findByText("No pull list yet. It is built when the event is booked.")).toBeInTheDocument();
});
