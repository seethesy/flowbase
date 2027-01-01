import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "../../shared/access";
import { compareOption, optionLinesOf, optionTotals, proposalOptionsPath, proposalOptionsSchema, type OptionLines } from "../../shared/proposal-options";
import { defaultMatrix, setPolicyMatrix } from "../../shared/role-permissions";
import { queryClient } from "../../src/app/queryClient";
import { ProposalOptionsPage } from "../../src/features/sales/options/options-page";
import { ToastHost } from "../../src/components/shared";
import { TestAuth } from "../auth-provider";
import { factLine } from "../fact-line";
import { fullBar, GUESTS, lines, pricedProposal, uuid } from "../fixtures/proposal-options";

// Compare Options, on a server that keeps the options of one proposal.
const proposalId = uuid(20);
const [stations, lighter] = [uuid(31), uuid(32)];
const at = "2026-10-10T14:00:00.000Z";
type Saved = { id: string; name: string; lines: OptionLines; guestCount: number; deleted?: boolean };
let saved: Saved[] = [];
let closed: string | null = null;
let sent: { method: string; path: string; body: unknown }[] = [];

const garden: Saved = {
  id: stations, name: "Garden stations", guestCount: GUESTS,
  lines: optionLinesOf(pricedProposal({ drinks: [fullBar], rentals: [], fees: [{ id: "florals", name: "Garden florals", amountCents: 50_000 }] }), []),
};
const bar: Saved = { id: lighter, name: "Lighter bar", guestCount: GUESTS, lines: { ...lines, drinks: [] } };

function view(compared?: string | null) {
  const options = saved.filter((option) => !option.deleted);
  const shown = options.find((option) => option.id === compared) ?? options.at(0);
  const current = optionTotals(lines, GUESTS);
  return proposalOptionsSchema.parse({
    proposalId, title: "Gala proposal", lead: { id: uuid(21), name: "Alder anniversary" }, closed, applyRefusal: closed,
    current: { versionId: uuid(22), number: 3, guestCount: GUESTS, ...current }, nextVersion: 4,
    options: options.map((option) => {
      const totals = optionTotals(option.lines, option.guestCount);
      return { id: option.id, name: option.name, guestCount: option.guestCount, revision: 1, ...totals, changeCents: totals.totalCents - current.totalCents, applied: null, createdAt: at, updatedAt: at };
    }),
    comparison: shown ? compareOption(shown.id, { lines, guestCount: GUESTS }, shown) : null,
  });
}

function answer(method: string, url: URL, body: { name?: string; from?: string }) {
  const [, optionId, action] = /\/options(?:\/([^/]+))?(?:\/([^/]+))?$/.exec(url.pathname) ?? [];
  const option = saved.find((each) => each.id === optionId);
  if (method === "GET") return view(url.searchParams.get("option"));
  if (method === "POST" && !optionId) {
    const made = { ...(saved.find((each) => each.id === body.from) ?? { lines, guestCount: GUESTS }), id: uuid(40 + saved.length), name: body.name! };
    saved.push(made);
    return view(made.id);
  }
  if (action === "name") option!.name = body.name!;
  else option!.deleted = action !== "restore";
  return view(optionId);
}

beforeEach(() => {
  saved = [{ ...garden }, { ...bar }];
  closed = null;
  sent = [];
  setPolicyMatrix(null);
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const url = new URL(String(input), "http://localhost");
    if (!url.pathname.startsWith(`/api/proposals/${proposalId}/options`)) return Response.json([]);
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (method !== "GET") sent.push({ method, path: url.pathname.split("/options")[1], body });
    return Response.json(answer(method, url, body));
  });
});

async function open({ role, option }: { role?: Role; option?: string } = {}) {
  const user = userEvent.setup();
  const router = createMemoryRouter([
    { path: "/proposals/:id/options", element: <><ProposalOptionsPage /><ToastHost /></> },
    { path: "*", element: <p>Another page</p> },
  ], { initialEntries: [proposalOptionsPath(proposalId, option)] });
  render(<QueryClientProvider client={queryClient}><TestAuth role={role}><RouterProvider router={router} /></TestAuth></QueryClientProvider>);
  await screen.findByRole("heading", { level: 1, name: "Compare Options" });
  return { user, router };
}
const cards = () => within(screen.getByRole("group", { name: "Options" }));
const table = () => screen.getByRole("table", { name: "Comparison" });
const row = (name: string) => within(table()).getByRole("row", { name: new RegExp(`^${name}`) });
// The current version's card, which is no button.
const currentCard = () => screen.getByRole("group", { name: "Options" }).firstElementChild;
const cells = (name: string) => within(row(name)).getAllByRole("cell").map((cell) => cell.textContent);

describe("Compare Options", () => {
  it("shows the lead, the guests, the baseline and a card for each option with its difference", async () => {
    await open();
    expect(screen.getByRole("link", { name: "Alder anniversary" })).toHaveAttribute("href", `/leads/${uuid(21)}`);
    expect(screen.getByText("100 guests")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Baseline: Proposal v3" })).toHaveAttribute("href", `/proposals/${proposalId}`);
    expect(currentCard()).toHaveTextContent("Current · v3$5,060$50.60 a guest");
    const [first, second] = cards().getAllByRole("button");
    expect(first).toHaveTextContent("Garden stations$5,610+$550 · $56.10 a guest");
    expect(first).toHaveAttribute("aria-pressed", "true");
    expect(second).toHaveTextContent("Lighter bar$4,070−$990 · $40.70 a guest");
    expect(second).toHaveAttribute("aria-pressed", "false");
  });

  it("compares line by line, and the totals at the foot add up", async () => {
    await open();
    expect(within(table()).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Line", "Current · v3", "Garden stations", "Price Change"]);
    expect(cells("Alcohol Package")).toEqual(["Wine and beer · $900", "Full bar · $1,200", "+$300"]);
    expect(cells("Ivory linen")).toEqual(["10 × $30 · $300", "Not included", "−$300"]);
    expect(cells("Garden florals")).toEqual(["Not included", "$500", "+$500"]);
    expect(cells("Cake table")).toEqual(["$300", "$300", "No change"]);
    expect(cells("Lemon cake")).toEqual(["Included", "Included", "No change"]);
    expect(cells("Subtotal")).toEqual(["$4,600", "$5,100", "+$500"]);
    expect(cells("Service charge · 10%")).toEqual(["$460", "$510", "+$50"]);
    expect(cells("Total")).toEqual(["$5,060", "$5,610", "+$550"]);
    expect(cells("Per Guest")).toEqual(["$50.60", "$56.10", "+$5.50"]);
    expect(screen.getByText(factLine("Saved as a draft option · not sent, not on the BEO"))).toBeInTheDocument();
  });

  it("compares another option once its card is pressed, and keeps it in the address", async () => {
    const { user, router } = await open();
    await user.click(cards().getByRole("button", { name: /^Lighter bar/ }));
    await waitFor(() => expect(within(table()).getByRole("columnheader", { name: "Lighter bar" })).toBeInTheDocument());
    expect(cells("Wine and beer")).toEqual(["$900", "Not included", "−$900"]);
    expect(cells("Ivory linen")).toEqual(["10 × $30 · $300", "10 × $30 · $300", "No change"]);
    expect(cells("Total")).toEqual(["$5,060", "$4,070", "−$990"]);
    expect(router.state.location.search).toBe(`?option=${lighter}`);
  });

  it("leaves out the lines with no change, and nothing else, with Changes Only", async () => {
    const { user } = await open();
    await user.click(screen.getByRole("switch", { name: "Changes Only" }));
    const names = within(table()).getAllByRole("rowheader").map((cell) => cell.textContent);
    expect(names).toEqual(["Alcohol Package", "Ivory linen", "Garden florals", "Subtotal", "Service charge · 10%", "Total", "Per Guest"]
      .reduce<string[]>((list, name) => {
        const heading = { "Alcohol Package": "Drinks", "Ivory linen": "Rentals", "Garden florals": "Fees" }[name];
        return [...list, ...(heading ? [heading] : []), name];
      }, []));
    await user.click(screen.getByRole("switch", { name: "Changes Only" }));
    expect(row("Cake table")).toBeInTheDocument();
  });

  it("makes an option from the current version or from the one on screen", async () => {
    const { user } = await open();
    await user.click(screen.getByRole("button", { name: "New Option" }));
    const form = await screen.findByRole("dialog", { name: "New Option" });
    await user.click(within(form).getByRole("button", { name: "Create Option" }));
    expect(within(form).getByText("Give the option a name.")).toBeInTheDocument();
    expect(sent).toEqual([]);
    await user.type(within(form).getByRole("textbox", { name: "Name" }), "Plated dinner");
    await user.click(within(form).getByRole("combobox", { name: "Copy From" }));
    await user.click(await screen.findByRole("option", { name: "Garden stations" }));
    await user.click(within(form).getByRole("button", { name: "Create Option" }));
    await waitFor(() => expect(cards().getByRole("button", { name: /^Plated dinner/ })).toHaveAttribute("aria-pressed", "true"));
    expect(sent).toEqual([{ method: "POST", path: "", body: { name: "Plated dinner", from: stations } }]);
  });

  it("renames, duplicates and deletes an option, and brings a deleted one back", async () => {
    const { user } = await open();
    const act = async (option: string, action: string) => {
      await user.click(screen.getByRole("combobox", { name: `Actions for ${option}` }));
      await user.click(await screen.findByRole("option", { name: action }));
    };
    await act("Lighter bar", "Rename");
    const box = await screen.findByRole("textbox", { name: "Name" });
    await user.clear(box);
    await user.type(box, "Beer only{Enter}");
    expect(await cards().findByRole("button", { name: /^Beer only/ })).toHaveAttribute("aria-pressed", "false");

    await act("Garden stations", "Duplicate");
    await waitFor(() => expect(cards().getByRole("button", { name: /^Copy of Garden stations/ })).toHaveAttribute("aria-pressed", "true"));

    await act("Copy of Garden stations", "Delete");
    const question = await screen.findByRole("alertdialog", { name: "Delete Copy of Garden stations?" });
    expect(saved.every((option) => !option.deleted)).toBe(true);
    await user.click(within(question).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(cards().queryByRole("button", { name: /^Copy of Garden stations/ })).not.toBeInTheDocument());
    expect(cards().getByRole("button", { name: /^Garden stations/ })).toHaveAttribute("aria-pressed", "true");
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(cards().getByRole("button", { name: /^Copy of Garden stations/ })).toHaveAttribute("aria-pressed", "true"));
  });

  it("says so while there is no option", async () => {
    saved = [];
    const { user } = await open();
    expect(screen.getByText("No options yet. Make one to see what a change would cost.")).toBeInTheDocument();
    expect(currentCard()).toHaveTextContent("Current · v3");
    await user.click(screen.getAllByRole("button", { name: "New Option" })[1]);
    expect(within(await screen.findByRole("dialog", { name: "New Option" })).queryByRole("combobox", { name: "Copy From" })).not.toBeInTheDocument();
  });

  it("is read-only for a role that can't edit proposals, and while the proposal takes no options", async () => {
    closed = "This proposal's lead has an event, so it has no options.";
    await open();
    expect(screen.getByRole("note")).toHaveTextContent(closed);
    expect(row("Total")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New Option" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: /^Actions for/ })).not.toBeInTheDocument();
  });

  it("offers no change to a role that only reads proposals", async () => {
    setPolicyMatrix({ ...defaultMatrix, sales_manager: { ...defaultMatrix.sales_manager, proposals: "read" } });
    await open({ role: "sales_manager" });
    expect(row("Total")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New Option" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: /^Actions for/ })).not.toBeInTheDocument();
  });
});
