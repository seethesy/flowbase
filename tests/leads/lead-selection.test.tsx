import { TestAuth } from "../auth-provider";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { LeadInbox } from "../../src/features/leads/leads";
import type { Lead } from "../../shared/leads";
import { queryClient } from "../../src/app/queryClient";

// The selection bar's Salespeople panel on Sales › Leads.

const now = "2026-10-22T09:00:00.000Z";
const jordan = { id: "b0000000-0000-4000-8000-000000000001", name: "Jordan Ellis" };
const sam = { id: "b0000000-0000-4000-8000-000000000002", name: "Sam Patel" };
const casey = { id: "b0000000-0000-4000-8000-000000000003", name: "Casey Nguyen" };
const left = { id: "b0000000-0000-4000-8000-000000000004", name: "Robin Left" };

const lead = (number: number, name: string, salespeople: { id: string; name: string }[]): Lead => ({
  id: `d0000000-0000-4000-8000-00000000000${number}`,
  receivedAt: now, channel: "webhook", source: "Bark", sourceLeadId: "", sourceLeadUrl: "", purchased: false,
  name, email: "", phone: "", eventDate: null, guestCount: null, location: "", eventType: "", budget: "", message: "", socialHandle: "",
  status: "inquiry", lostReason: "", firstRespondedAt: null, firstResponseSeconds: null,
  assignedSalespersonId: salespeople[0]?.id ?? null, salespeople,
  convertedClientId: null, convertedEventId: null, mergedIntoLeadId: null, needsReview: false, archivedAt: null, createdAt: now, updatedAt: now,
});

type Change = { leadIds: string[]; addSalespersonId?: string; removeSalespersonId?: string };
// Leads as the server holds them; `refuse` answers the next change with a 409,
// once `wait` ends.
function server(leads: Lead[]) {
  const state = { leads, sent: [] as Change[], refuse: false, wait: Promise.resolve(), lists: 0 };
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === "/api/leads/owners") return Response.json([casey, jordan, sam].map((person) => ({ ...person, role: "salesperson" })));
    if (url === "/api/leads/assign") {
      const change = JSON.parse(String(init?.body)) as Change;
      state.sent.push(change);
      await state.wait;
      if (state.refuse) return Response.json({ error: { code: "INVALID_TRANSITION", message: "A lost lead can't be assigned.", requestId: "e0000000-0000-4000-8000-000000000001" } }, { status: 409 });
      const person = [casey, jordan, sam].find((each) => each.id === change.addSalespersonId);
      state.leads = state.leads.map((each) => {
        if (!change.leadIds.includes(each.id)) return each;
        const others = each.salespeople!.filter((one) => one.id !== (change.addSalespersonId ?? change.removeSalespersonId));
        const next = person ? (others.length === each.salespeople!.length ? [...others, person] : each.salespeople!) : others;
        return { ...each, salespeople: next, assignedSalespersonId: next[0]?.id ?? null };
      });
      return Response.json(state.leads.filter((each) => change.leadIds.includes(each.id)));
    }
    if (url.startsWith("/api/leads?")) {
      state.lists += 1;
      return Response.json(state.leads);
    }
    return Response.json([]);
  });
  return state;
}

const row = (name: string) => screen.getByText(name).closest("tr")!;
async function openPanel(names: string[]) {
  const user = userEvent.setup();
  render(<TestAuth><MemoryRouter><LeadInbox /></MemoryRouter></TestAuth>);
  await screen.findByText(names[0]);
  await user.keyboard("{Control>}");
  for (const name of names) await user.click(row(name).querySelectorAll("td")[1]);
  await user.keyboard("{/Control}");
  const bar = screen.getByRole("toolbar", { name: "Selected rows" });
  await user.click(within(bar).getByRole("button", { name: "Salespeople" }));
  return { user, bar, panel: screen.getByRole("dialog", { name: "Salespeople" }) };
}
const tick = (panel: HTMLElement, name: string) => within(panel).getByRole<HTMLInputElement>("checkbox", { name: new RegExp(name) });

it("ticks who is on every selected lead, partly ticks who is on some, and tags the first on them all", async () => {
  server([lead(1, "Ada", [jordan, sam]), lead(2, "Ben", [jordan]), lead(3, "Cy", [casey])]);
  const { panel, bar } = await openPanel(["Ada", "Ben"]);
  expect(tick(panel, "Jordan Ellis")).toBeChecked();
  expect(tick(panel, "Sam Patel")).not.toBeChecked();
  expect(tick(panel, "Sam Patel").indeterminate).toBe(true);
  expect(tick(panel, "Casey Nguyen")).not.toBeChecked();
  expect(tick(panel, "Casey Nguyen").indeterminate).toBe(false);
  expect(tick(panel, "Jordan Ellis").closest("li")).toHaveTextContent("Lead Salesperson");
  expect(within(panel).getAllByText("Lead Salesperson")).toHaveLength(1);
  expect(panel).toHaveTextContent("Changes save as you pick");
  // Nothing to press to save.
  expect(within(panel).queryByRole("button")).not.toBeInTheDocument();
  expect(within(bar).queryByText(/Assign/)).not.toBeInTheDocument();
});

it("adds a person to every selected lead and takes them off again, leaving the others and the selection", async () => {
  const state = server([lead(1, "Ada", [jordan, sam]), lead(2, "Ben", [jordan]), lead(3, "Cy", [casey])]);
  const { user, panel, bar } = await openPanel(["Ada", "Ben"]);
  const ids = [state.leads[0].id, state.leads[1].id];
  await user.click(tick(panel, "Casey Nguyen"));
  expect(await within(panel).findByText("Saved to 2 leads")).toBeInTheDocument();
  expect(state.sent).toHaveLength(1);
  expect(state.sent[0].addSalespersonId).toBe(casey.id);
  expect([...state.sent[0].leadIds].sort()).toEqual(ids);
  expect(tick(panel, "Casey Nguyen")).toBeChecked();
  expect(row("Ben")).toHaveTextContent(/Jordan Ellis.*Casey Nguyen/);
  // A partly ticked person is put on the rest, then taken off them all.
  await user.click(tick(panel, "Sam Patel"));
  await waitFor(() => expect(row("Ben")).toHaveTextContent("+1"));
  await user.click(tick(panel, "Sam Patel"));
  await waitFor(() => expect(state.sent.at(-1)).toMatchObject({ removeSalespersonId: sam.id }));
  await waitFor(() => expect(state.leads.map((each) => each.salespeople!.map((person) => person.name))).toEqual([
    ["Jordan Ellis", "Casey Nguyen"], ["Jordan Ellis", "Casey Nguyen"], ["Casey Nguyen"],
  ]));
  expect(bar).toHaveTextContent("2 Selected");
  // The table loads once, when the panel closes.
  const before = state.lists;
  await user.keyboard("{Escape}");
  await waitFor(() => expect(state.lists).toBe(before + 1));
  expect(screen.queryByRole("dialog", { name: "Salespeople" })).not.toBeInTheDocument();
  expect(bar).toHaveTextContent("2 Selected");
});

it("puts the tick back and says why when the server refuses", async () => {
  const state = server([lead(1, "Ada", [jordan]), lead(2, "Ben", [])]);
  const { user, panel } = await openPanel(["Ada", "Ben"]);
  state.refuse = true;
  await user.click(tick(panel, "Sam Patel"));
  expect(await within(panel).findByRole("alert")).toHaveTextContent("The change was not saved. A lost lead can't be assigned.");
  expect(tick(panel, "Sam Patel")).not.toBeChecked();
  expect(row("Ada")).not.toHaveTextContent("Sam Patel");
  expect(panel).not.toHaveTextContent(/Saved to/);
  // A partly ticked person goes back to partly ticked.
  await user.click(tick(panel, "Jordan Ellis"));
  await waitFor(() => expect(state.sent).toHaveLength(2));
  await waitFor(() => expect(tick(panel, "Jordan Ellis").indeterminate).toBe(true));
  expect(tick(panel, "Jordan Ellis")).not.toBeChecked();
});

it("says a change was not saved when the panel has closed by the time the server refuses", async () => {
  const state = server([lead(1, "Ada", []), lead(2, "Ben", [])]);
  const { user, panel, bar } = await openPanel(["Ada", "Ben"]);
  let answer = () => {};
  state.wait = new Promise<void>((resolve) => { answer = resolve; });
  state.refuse = true;
  await user.click(tick(panel, "Sam Patel"));
  await waitFor(() => expect(row("Ada")).toHaveTextContent("Sam Patel"));
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog", { name: "Salespeople" })).not.toBeInTheDocument();
  answer();
  expect(await screen.findByRole("alert")).toHaveTextContent("The change was not saved. A lost lead can't be assigned.");
  await waitFor(() => expect(row("Ada")).not.toHaveTextContent("Sam Patel"));
  expect(bar).toHaveTextContent("2 Selected");
});

it("keeps the selected leads listed while the panel is open, and loads what changed once it closes", async () => {
  const state = server([lead(1, "Ada", []), lead(2, "Ben", []), lead(3, "Cy", [])]);
  const { user, panel, bar } = await openPanel(["Ada", "Ben"]);
  await user.click(tick(panel, "Sam Patel"));
  await within(panel).findByText("Saved to 2 leads");
  // Another person's change, after which the list leaves Ada out.
  const before = state.lists;
  state.leads = state.leads.slice(1);
  await queryClient.invalidateQueries({ queryKey: ["leads"] });
  expect(state.lists).toBe(before);
  expect(row("Ada")).toBeInTheDocument();
  expect(bar).toHaveTextContent("2 Selected");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByText("Ada")).not.toBeInTheDocument());
  expect(state.lists).toBe(before + 1);
});

it("searches the list, and lists someone who can no longer be a salesperson so they can be taken off", async () => {
  server([lead(1, "Ada", [left])]);
  const { user, panel } = await openPanel(["Ada"]);
  expect(tick(panel, "Robin Left")).toBeChecked();
  const search = within(panel).getByRole("textbox", { name: "Search salespeople" });
  await waitFor(() => expect(search).toHaveFocus());
  await user.keyboard("pat");
  expect(within(panel).getAllByRole("checkbox")).toHaveLength(1);
  // ↓ goes to the first tick, and Space picks it.
  await user.keyboard("{ArrowDown}");
  expect(tick(panel, "Sam Patel")).toHaveFocus();
  await user.keyboard(" ");
  expect(await within(panel).findByText("Saved to 1 lead")).toBeInTheDocument();
  await user.clear(search);
  await user.type(search, "zzz");
  expect(panel).toHaveTextContent("No one by that name.");
});
