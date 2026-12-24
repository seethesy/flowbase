import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FlowEvent } from "../../shared/core-records";
import type { EventTabState } from "../../shared/event-tabs";
import type { PullLine, PullList, PullListKey } from "../../shared/pull-list";
import { queryClient } from "../../src/app/queryClient";
import { ToastHost } from "../../src/components/shared/toast";
import { EventPullListCard } from "../../src/features/events/event-pull-list";
import { TestAuth } from "../auth-provider";

// The Pull List card: one card, a tab for each list, one Generate for them all.
const event = { id: "c7360000-0000-4000-8000-0000000000e2", title: "Synthetic gala", date: "2027-02-12" } as FlowEvent;
const labels: Record<PullListKey, string> = { rental: "Rental Pull List", bar: "Bar Pull List", misc: "Misc Pull List" };
const line = (list: PullListKey, name: string, quantity: number, notes = ""): PullLine => ({
  truckId: null, edited: false,
  id: `c7360000-0000-4000-8000-${name.length.toString().padStart(12, "0")}`, list, itemId: null, name, sectionId: null, sectionName: null,
  quantity, tbd: false, notes, unload: "", status: "to_pull", setupDay: false, statusBy: null, statusAt: null, generated: true, addedBy: null,
  shortfall: null, suggestions: [], subitemChoices: null, canRemove: true,
}) as unknown as PullLine;
const pullList = (lines: PullLine[], { edit = true, hidden = [] as PullListKey[], lists = ["rental", "bar", "misc"] as PullListKey[] } = {}): PullList => ({
  eventId: event.id, exists: true, scheduledAt: null, scheduledDate: null, scheduledTime: null, missingSchedule: false, tbdCount: 0, generatedAt: null,
  can: { manage: edit, edit, add: edit, check: true },
  lists: lists.map((list) => ({ list, label: labels[list], hidden: hidden.includes(list), pullers: [], lines: lines.filter((each) => each.list === list) })),
}) as unknown as PullList;
const tabs = (removed: PullListKey[] = [], canEdit = true): EventTabState[] =>
  (["food", "drinks", "rental", "bar", "misc"] as const).map((tab) => ({ tab, on: !removed.some((each) => each === tab), rows: 0, canEdit }));

const generated: unknown[] = [];
let now: PullList;
let after: PullList;
const preview = { changes: [{ kind: "added", label: "Synthetic chair", current: null, generated: "40", reason: null }], upToDate: false, skipped: [] };
beforeEach(() => {
  generated.length = 0;
  queryClient.clear();
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path.endsWith("/regenerate/preview")) return Response.json(preview);
    if (path.endsWith("/regenerate")) {
      generated.push(JSON.parse(String(init?.body)));
      return Response.json(after);
    }
    return Response.json(path.endsWith("/pull-list") ? now : []);
  }));
});
afterEach(() => vi.unstubAllGlobals());

const show = (states = tabs()) => render(<TestAuth><EventPullListCard event={event} tabs={states} onTabs={vi.fn()} /><ToastHost /></TestAuth>);
const tabNames = () => screen.getAllByRole("tab").map((each) => each.textContent);

describe("the Pull List card", () => {
  it("has a tab for each list, and its columns read Item Name, Quantity, Notes", async () => {
    now = pullList([line("rental", "Synthetic chair", 40, "Gold"), line("bar", "Synthetic ice", 3)]);
    show();
    expect(await screen.findByRole("heading", { name: "Pull List" })).toBeInTheDocument();
    await waitFor(() => expect(tabNames()).toEqual(["Rentals", "Bar", "Misc"]));
    const panel = screen.getByRole("tabpanel", { name: "Rentals" });
    expect([...panel.querySelector(".pull-columns")!.children].map((each) => each.textContent)).toEqual(["Item Name", "Quantity", "Notes"]);
    const add = within(screen.getByRole("form", { name: "Add a Line to the Rental Pull List" }));
    const boxes = [add.getByRole("combobox", { name: "Item Name" }), add.getByLabelText("Quantity"), add.getByLabelText("Notes")];
    for (const [index, box] of boxes.entries())
      if (index) expect(boxes[index - 1].compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("tab", { name: "Bar" }));
    expect(screen.getByRole("tabpanel", { name: "Bar" })).toHaveTextContent("Synthetic ice");
  });

  it("generates every list at once with nothing to replace, and says which", async () => {
    now = pullList([], { hidden: ["misc"] });
    after = pullList([line("rental", "Synthetic chair", 40)], { hidden: ["misc"] });
    show(tabs(["misc"]));
    await userEvent.setup().click(await screen.findByRole("button", { name: "Generate" }));
    expect(await screen.findByText("Synthetic chair")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(generated).toEqual([{ discardEdits: false, restoreRemoved: true }]);
    expect(screen.getByText("Generated").closest("[role=status]")).toHaveTextContent("Rentals and Bar");
  });

  it("asks once, with what would change, before replacing lines", async () => {
    now = after = pullList([line("misc", "Synthetic sign", 1)]);
    show();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Generate" }));
    const ask = await screen.findByRole("dialog", { name: "Generate the pull lists again?" });
    await waitFor(() => expect(ask).toHaveTextContent("Add Synthetic chair"));
    expect(generated).toEqual([]);
    await user.click(within(ask).getByRole("checkbox"));
    await waitFor(() => expect(within(ask).getByRole("button", { name: "Generate" })).toBeEnabled());
    await user.click(within(ask).getByRole("button", { name: "Generate" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(generated).toEqual([{ discardEdits: true, restoreRemoved: true }]);
    expect(screen.getByText("Generated").closest("[role=status]")).toHaveTextContent("Rentals, Bar and Misc");
  });

  it("shows the generated values in the boxes, and leaving a box writes none of the old ones back", async () => {
    now = pullList([{ ...line("rental", "Synthetic chair", 60, "Gold"), edited: true }]);
    after = pullList([{ ...line("rental", "Synthetic chair", 40), setupDay: true }]);
    show();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "More for Synthetic chair" }));
    await user.click(screen.getByRole("button", { name: "Generate" }));
    const ask = await screen.findByRole("dialog", { name: "Generate the pull lists again?" });
    await user.click(within(ask).getByRole("checkbox"));
    await waitFor(() => expect(within(ask).getByRole("button", { name: "Generate" })).toBeEnabled());
    await user.click(within(ask).getByRole("button", { name: "Generate" }));
    const quantity = screen.getByRole("textbox", { name: "Quantity of Synthetic chair" });
    await waitFor(() => expect(quantity).toHaveValue("40"));
    expect(screen.getByRole("textbox", { name: "Notes for Synthetic chair" })).toHaveValue("");
    expect(screen.getByRole("checkbox", { name: "Setup Day for Synthetic chair" })).toBeChecked();
    const lineWrites = () => vi.mocked(fetch).mock.calls.filter(([path]) => String(path).includes("/pull-list/lines/"));
    await user.click(quantity);
    await user.tab();
    await user.tab();
    expect(lineWrites()).toEqual([]);
    // A number typed after that still saves.
    await user.clear(quantity);
    await user.type(quantity, "45");
    await user.tab();
    await waitFor(() => expect(lineWrites().map(([, init]) => JSON.parse(String(init?.body)))).toEqual([{ quantity: 45 }]));
  });

  it("shows a puller only their list, with no Generate, Add or Remove", async () => {
    now = pullList([line("bar", "Synthetic ice", 3)], { edit: false, lists: ["bar"] });
    show(tabs([], false));
    await waitFor(() => expect(tabNames()).toEqual(["Bar"]));
    expect(screen.queryByRole("button", { name: "Generate" })).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("says so when the event has none of the lists", async () => {
    now = pullList([], { hidden: ["rental", "bar", "misc"] });
    show(tabs(["rental", "bar", "misc"]));
    expect(await screen.findByText("This event has no pull lists.")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Add a Tab to Pull List" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Generate" })).toBeNull();
  });
});
