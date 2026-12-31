import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FlowEvent } from "../../shared/core-records";
import type { EventTabState } from "../../shared/event-tabs";
import { pullGroupNames, type PullList } from "../../shared/pull-list";
import { queryClient } from "../../src/app/queryClient";
import { EventPullListCard } from "../../src/features/events/event-pull-list";
import { TestAuth } from "../auth-provider";
import { pullEventId, pullLine, pullLists, pullListServer, readList, uuid, type Who } from "../fixtures/pull-list-server";

// The Pull List card's sections: shaded rows with a name and an ×, the Add
// Section menu, and moving sections and lines. Invented data only.
const event = { id: pullEventId, title: "Synthetic gala", date: "2027-02-12" } as FlowEvent;
const decor = { id: uuid(1), name: "Decor" };
const buffet = { id: uuid(2), name: "Buffet" };
const lines = [
  pullLine(10, { name: "Chair", quantity: 40 }),
  pullLine(11, { name: "Linen", groupId: decor.id, position: 0 }),
  pullLine(12, { name: "Napkin", groupId: decor.id, position: 1, notes: "ivory" }),
  pullLine(13, { name: "Heat lamp", groupId: buffet.id, position: 0 }),
  pullLine(20, { name: "Ice bin", list: "bar" }),
];
const split = (who: Who = "admin") => pullLists(lines, { rental: [decor, buffet] }, who);
const whole = ["Chair", "[Decor]", "Linen", "Napkin", "[Buffet]", "Heat lamp"];

let server: ReturnType<typeof pullListServer>;
beforeEach(() => {
  queryClient.clear();
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => server.answer(String(input), init) ?? Response.json([])));
});
afterEach(() => vi.unstubAllGlobals());

const states: EventTabState[] = (["food", "drinks", "rental", "bar", "misc"] as const).map((tab) => ({ tab, on: true, rows: 0, canEdit: true }));
async function show(list: PullList) {
  server = pullListServer(list);
  const user = userEvent.setup();
  render(<TestAuth><EventPullListCard event={event} tabs={states} onTabs={vi.fn()} /></TestAuth>);
  await screen.findByRole("tabpanel", { name: "Rentals" });
  await waitFor(() => expect(screen.queryByRole("searchbox")).toBeInTheDocument());
  return user;
}
const rows = () => readList(document.querySelector(".pull-lines"));
const handle = (name: string) => screen.getByRole("button", { name: `Reorder ${name}. Drag, or press the arrow keys.` });
const handles = () => screen.queryAllByRole("button", { name: /^Reorder / });
const press = (name: string, key: "ArrowUp" | "ArrowDown") => act(async () => { fireEvent.keyDown(handle(name), { key }); });
const openMenu = async (user: ReturnType<typeof userEvent.setup>, list = "Rental") => {
  await user.click(screen.getByRole("combobox", { name: `Add Section to ${list} Pull List` }));
  return screen.getByRole("listbox", { name: `Add Section to ${list} Pull List` });
};

describe("a list's sections", () => {
  it("show as shaded rows with their lines under them, after the lines without one", async () => {
    await show(split());
    expect(rows()).toEqual(whole);
    expect(document.querySelectorAll(".pull-lines > .pull-band")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Remove Section Decor" })).toBeInTheDocument();
  });

  it("aren't there until one is added: the list has no handles and no Section choice", async () => {
    const user = await show(pullLists([pullLine(10, { name: "Chair" })]));
    expect(rows()).toEqual(["Chair"]);
    expect(handles()).toEqual([]);
    expect(document.querySelector("[data-arranged]")).toBeNull();
    await user.click(screen.getByRole("button", { name: "More for Chair" }));
    expect(screen.getByRole("combobox", { name: "Storage Location of Chair" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Section of Chair" })).toBeNull();
  });

  it("without lines stay on screen, except in a search, which finds lines and moves nothing", async () => {
    const user = await show(pullLists(lines, { rental: [decor, buffet, { id: uuid(3), name: "Photo Booth" }] }));
    expect(rows()).toEqual([...whole, "[Photo Booth]"]);
    await user.type(screen.getByRole("searchbox"), "ivory");
    expect(rows()).toEqual(["[Decor]", "Napkin"]);
    expect(handles()).toEqual([]);
  });

  it("can be read but not changed by someone who only checks lines off", async () => {
    const user = await show(split("puller"));
    expect(rows()).toEqual(whole);
    expect(screen.queryByRole("combobox", { name: /Add Section/ })).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /^(Remove|More|Reorder) / })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Cross Off Linen" }));
    expect(server.writes.map((write) => write.at)).toEqual([`POST /lines/${uuid(11)}/status`]);
  });
});

describe("the Add Section menu", () => {
  it("checks the names this list has, which can't be picked again, and none of another list's", async () => {
    const user = await show(split());
    const menu = await openMenu(user);
    const options = within(menu).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([...pullGroupNames]);
    const used = options.filter((option) => option.getAttribute("aria-selected") === "true");
    expect(used.map((option) => option.textContent)).toEqual(["Buffet", "Decor"]);
    for (const option of used) expect(option).toHaveAttribute("aria-disabled", "true");
    await user.click(used[0]);
    expect(server.writes).toEqual([]);
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("tab", { name: "Bar" }));
    expect(within(await openMenu(user, "Bar")).queryByRole("option", { selected: true })).toBeNull();
  });

  it("adds the name picked at the end of the list", async () => {
    const user = await show(split());
    await user.click(within(await openMenu(user)).getByRole("option", { name: "3rd Party" }));
    await waitFor(() => expect(rows()).toEqual([...whole, "[3rd Party]"]));
    expect(server.writes).toEqual([{ at: "POST /groups", body: { list: "rental", name: "3rd Party" } }]);
  });

  it("takes a name of the event's own by keyboard, and doesn't offer it from then on", async () => {
    const user = await show(split());
    screen.getByRole("combobox", { name: "Add Section to Rental Pull List" }).focus();
    await user.keyboard("{Enter}{Tab}");
    const box = screen.getByRole("textbox", { name: "Custom Name, This Event Only" });
    expect(box).toHaveFocus();
    await user.keyboard("decor{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("This list already has a section named Decor.");
    await user.clear(box);
    await user.type(box, "Photo Booth{Enter}");
    await waitFor(() => expect(rows()).toEqual([...whole, "[Photo Booth]"]));
    expect(server.writes).toEqual([{ at: "POST /groups", body: { list: "rental", name: "Photo Booth" } }]);
    expect(within(await openMenu(user)).queryByRole("option", { name: "Photo Booth" })).toBeNull();
  });
});

describe("a section's name and ×", () => {
  it("renames it, and puts the name back when it is emptied or refused", async () => {
    const user = await show(split());
    const name = () => screen.getByRole("textbox", { name: "Name of the Decor Section" });
    await user.clear(name());
    await user.tab();
    expect(name()).toHaveValue("Decor");
    expect(server.writes).toEqual([]);
    server.refuse = "This list already has a section named Buffet.";
    await user.clear(name());
    await user.type(name(), "buffet{Enter}");
    expect(await screen.findByText(/^This list already has a section named Buffet\./)).toBeInTheDocument();
    expect(name()).toHaveValue("Decor");
    await user.clear(name());
    await user.type(name(), "Lounge{Enter}");
    expect(await screen.findByRole("textbox", { name: "Name of the Lounge Section" })).toHaveValue("Lounge");
    expect(server.writes.at(-1)).toEqual({ at: `PATCH /groups/${decor.id}`, body: { name: "Lounge" } });
  });

  it("removes it and keeps its lines, which go after the lines without a section", async () => {
    const user = await show(split());
    await user.click(screen.getByRole("button", { name: "Remove Section Decor" }));
    await waitFor(() => expect(rows()).toEqual(["Chair", "Linen", "Napkin", "[Buffet]", "Heat lamp"]));
    expect(server.writes).toEqual([{ at: `DELETE /groups/${decor.id}`, body: null }]);
  });
});

describe("moving", () => {
  it("takes a line into, out of and between sections with the arrow keys", async () => {
    await show(split());
    handle("Napkin").focus();
    await press("Napkin", "ArrowDown");
    expect(rows()).toEqual(["Chair", "[Decor]", "Linen", "[Buffet]", "Napkin", "Heat lamp"]);
    expect(server.writes.at(-1)).toEqual({ at: `POST /lines/${uuid(12)}/move`, body: { groupId: buffet.id, before: uuid(13) } });
    expect(screen.getByText("Napkin is now 1 of 2 in Buffet.")).toBeInTheDocument();
    expect(handle("Napkin")).toHaveFocus();
    await press("Napkin", "ArrowDown");
    expect(server.writes.at(-1)?.body).toEqual({ groupId: buffet.id, before: null });
    await press("Linen", "ArrowUp");
    expect(rows()).toEqual(["Chair", "Linen", "[Decor]", "[Buffet]", "Heat lamp", "Napkin"]);
    expect(server.writes.at(-1)?.body).toEqual({ groupId: null, before: null });
    expect(screen.getByText("Linen is now 2 of 2.")).toBeInTheDocument();
  });

  it("takes a section with its lines, past one whole section at a time", async () => {
    await show(split());
    await press("Decor", "ArrowDown");
    expect(rows()).toEqual(["Chair", "[Buffet]", "Heat lamp", "[Decor]", "Linen", "Napkin"]);
    expect(server.writes).toEqual([{ at: `POST /groups/${decor.id}/move`, body: { before: null } }]);
    expect(screen.getByText("Decor is now 2 of 2.")).toBeInTheDocument();
    // The lines without a section stay first.
    await press("Buffet", "ArrowUp");
    expect(server.writes).toHaveLength(1);
  });

  it("puts a line in a section from its details, for the Admin and for the others who add lines", async () => {
    const user = await show(split("sales"));
    await user.click(screen.getByRole("button", { name: "More for Chair" }));
    const details = within(screen.getByRole("group", { name: "Details of Chair" }));
    expect(details.getAllByRole("combobox")).toHaveLength(1);
    await user.click(details.getByRole("combobox", { name: "Section of Chair" }));
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["No Section", "Decor", "Buffet"]);
    await user.click(screen.getByRole("option", { name: "Decor" }));
    await waitFor(() => expect(rows()).toEqual(["[Decor]", "Linen", "Napkin", "Chair", "[Buffet]", "Heat lamp"]));
    expect(server.writes).toEqual([{ at: `POST /lines/${uuid(10)}/move`, body: { groupId: decor.id, before: null } }]);
    expect(details.getByRole("combobox", { name: "Section of Chair" })).toHaveTextContent("Decor");
  });

  it("puts everything back when it is refused, and says why", async () => {
    await show(split());
    server.refuse = "The section was removed.";
    await press("Napkin", "ArrowDown");
    expect(await screen.findByText(/^The section was removed\./)).toBeInTheDocument();
    expect(rows()).toEqual(whole);
  });
});

it("prints a band above each section's lines, and none for a section without lines", async () => {
  vi.stubGlobal("print", vi.fn());
  const user = await show(pullLists(lines, { rental: [decor, buffet, { id: uuid(3), name: "Photo Booth" }] }));
  await user.click(screen.getByRole("button", { name: "Print" }));
  const table = await waitFor(() => {
    const found = document.querySelector('.pull-print-sheet [data-list="rental"] table');
    expect(found).not.toBeNull();
    return found!;
  });
  expect([...table.querySelectorAll("tbody tr")].map((row) => row.querySelector(".pull-print-band th")?.textContent ?? row.querySelector("th")?.textContent ?? row.children[2].textContent))
    .toEqual(["Chair", "Decor", "Linen", "Napkin", "Buffet", "Heat lamp"]);
});
