import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "../../shared/access";
import { rich } from "../../shared/document-template";
import {
  appliedOptionSchema, compareOption, documentWithOption, optionEditorPath, optionLinesOf, optionTotals, proposalOptionEditorSchema, proposalOptionsPath, proposalOptionsSchema,
  type OptionLines, type ProposalOptionApply, type ProposalOptionSave,
} from "../../shared/proposal-options";
import { defaultMatrix, setPolicyMatrix } from "../../shared/role-permissions";
import { queryClient } from "../../src/app/queryClient";
import { OptionEditorPage } from "../../src/features/sales/options/option-editor";
import { ProposalOptionsPage } from "../../src/features/sales/options/options-page";
import { ToastHost } from "../../src/components/shared";
import { TestAuth } from "../auth-provider";
import { factLine } from "../fact-line";
import { fullBar, GUESTS, lines, pricedProposal, uuid } from "../fixtures/proposal-options";
import { SAMPLE_TEMPLATE } from "../fixtures/proposals/structured-sample";

// Compare Options and the editor of an option, on a server that keeps one
// proposal's current version and its options.
const proposalId = uuid(20);
const [stations, lighter] = [uuid(31), uuid(32)];
const at = "2026-10-10T14:00:00.000Z";
type Saved = { id: string; name: string; lines: OptionLines; guestCount: number; revision: number; applied?: { number: number; revision: number }; deleted?: boolean };
let saved: Saved[] = [];
let current = { number: 3, lines, guestCount: GUESTS };
let closed: string | null = null;
let refusal: string | null = null;
let sent: { method: string; path: string; body: unknown }[] = [];

const garden: Saved = {
  id: stations, name: "Garden stations", guestCount: GUESTS, revision: 1,
  lines: optionLinesOf(pricedProposal({ drinks: [fullBar], rentals: [], fees: [{ id: "florals", name: "Garden florals", amountCents: 50_000 }] }), []),
};
const bar: Saved = { id: lighter, name: "Lighter bar", guestCount: GUESTS, revision: 1, lines: { ...lines, drinks: [] } };

// A version's id, by its number.
const versionId = (number: number) => uuid(20 + number);
const refused = (status: number, code: string, message: string) => Response.json({ error: { code, message, requestId: uuid(99) } }, { status });
const stale = (message: string) => refused(409, "STALE", message);

function view(compared?: string | null) {
  const options = saved.filter((option) => !option.deleted);
  const shown = options.find((option) => option.id === compared) ?? options.at(0);
  const now = optionTotals(current.lines, current.guestCount);
  return proposalOptionsSchema.parse({
    proposalId, title: "Gala proposal", lead: { id: uuid(21), name: "Alder anniversary", guestCount: current.guestCount }, closed, applyRefusal: closed ?? refusal,
    current: { versionId: versionId(current.number), number: current.number, guestCount: current.guestCount, ...now }, nextVersion: current.number + 1,
    options: options.map(({ id, name, guestCount, revision, applied, ...option }) => {
      const totals = optionTotals(option.lines, guestCount);
      return {
        id, name, guestCount, revision, ...totals, changeCents: totals.totalCents - now.totalCents, createdAt: at, updatedAt: at,
        applied: applied ? { versionId: versionId(applied.number), number: applied.number, unchanged: applied.revision === revision } : null,
      };
    }),
    comparison: shown ? compareOption(shown.id, current, shown) : null,
  });
}

// The option's lines in the current version, which has a section of text as well.
function editor({ id, name, revision, guestCount, ...option }: Saved) {
  const version = pricedProposal({ customSections: [...lines.customSections, { id: "rules", title: "House rules", content: rich.doc(rich.p("No confetti.")), lines: [] }] });
  return proposalOptionEditorSchema.parse({
    proposalId, proposalTitle: "Gala proposal", leadId: uuid(21), eventId: null, eventTitle: "Alder anniversary", versionId: versionId(current.number), versionNumber: current.number,
    template: SAMPLE_TEMPLATE, document: documentWithOption(version, option.lines), values: { guestCount: String(guestCount) }, guestCount, company: "", salesperson: null, you: null,
    pictures: {}, optionId: id, name, revision, closed,
  });
}

function change(option: Saved, body: ProposalOptionSave) {
  if (body.revision !== option.revision) return stale("This option changed since you opened it.");
  Object.assign(option, { lines: body.lines, guestCount: body.guestCount, revision: option.revision + 1 });
  return Response.json(view(option.id));
}
function apply(option: Saved, body: ProposalOptionApply) {
  if (body.versionId !== versionId(current.number)) return stale("This proposal has a newer version now.");
  current = { number: current.number + 1, lines: option.lines, guestCount: option.guestCount };
  option.applied = { number: current.number, revision: option.revision };
  return Response.json(appliedOptionSchema.parse({ versionId: versionId(current.number), number: current.number, created: true }));
}

function answer(method: string, url: URL, body: { name?: string; from?: string }) {
  const [, optionId, action] = /\/options(?:\/([^/]+))?(?:\/([^/]+))?$/.exec(url.pathname) ?? [];
  const option = saved.find((each) => each.id === optionId);
  if (method === "GET") return Response.json(option ? editor(option) : view(url.searchParams.get("option")));
  if (method === "PUT" && !action) return change(option!, body as ProposalOptionSave);
  if (action === "apply") return apply(option!, body as ProposalOptionApply);
  if (method === "POST" && !optionId) {
    const made = { ...(saved.find((each) => each.id === body.from) ?? { lines, guestCount: GUESTS, revision: 1 }), id: uuid(40 + saved.length), name: body.name! };
    saved.push(made);
    return Response.json(view(made.id));
  }
  if (action === "name") option!.name = body.name!;
  else option!.deleted = action !== "restore";
  return Response.json(view(optionId));
}

// The drinks on offer, worked out for the guests that are asked for.
const coffee = { id: uuid(6), name: "Coffee bar", type: "non_alcoholic", pricing: { mode: "per_guest", priceCents: 400 } };
const drinksFor = (body: { guestCount: number }) => ({
  drinks: [{ id: "drinks-coffee", packageId: coffee.id, name: coffee.name, alcoholic: false, lines: ["Drip coffee"], priceCents: 400 * body.guestCount, pricing: coffee.pricing }],
});

beforeEach(() => {
  saved = [{ ...garden }, { ...bar }];
  current = { number: 3, lines, guestCount: GUESTS };
  closed = null;
  refusal = null;
  sent = [];
  queryClient.clear();
  setPolicyMatrix(null);
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const url = new URL(String(input), "http://localhost");
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (url.pathname.endsWith("/structured/catalog")) return Response.json({ menuItems: [], rentals: [], drinkPackages: [coffee] });
    if (url.pathname.endsWith("/structured/drinks")) return Response.json(drinksFor(body));
    if (!url.pathname.startsWith(`/api/proposals/${proposalId}/options`)) return Response.json([]);
    if (method !== "GET") sent.push({ method, path: url.pathname.split("/options")[1], body });
    return answer(method, url, body);
  });
});

async function open({ role, option }: { role?: Role; option?: string } = {}) {
  const user = userEvent.setup();
  const router = createMemoryRouter([{
    element: <><Outlet /><ToastHost /></>,
    children: [
      { path: "/proposals/:id/options", element: <ProposalOptionsPage /> },
      { path: "/proposals/:id/options/:optionId/edit", element: <OptionEditorPage /> },
      { path: "*", element: <p>Another page</p> },
    ],
  }], { initialEntries: [proposalOptionsPath(proposalId, option)] });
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

  it("is read-only while the proposal takes no options, and says why", async () => {
    closed = "This proposal's lead has an event, so it has no options.";
    await open();
    expect(screen.getByRole("note")).toHaveTextContent(closed);
    expect(row("Total")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New Option" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: /^Actions for/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit Option" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apply to Proposal…" })).toBeDisabled();
  });

  it("offers no change to a role that only reads proposals", async () => {
    setPolicyMatrix({ ...defaultMatrix, sales_manager: { ...defaultMatrix.sales_manager, proposals: "read" } });
    await open({ role: "sales_manager" });
    expect(row("Total")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New Option" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: /^Actions for/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit Option" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Apply to Proposal…" })).not.toBeInTheDocument();
  });
});

describe("the editor of an option", () => {
  async function edit() {
    const opened = await open();
    await opened.user.click(screen.getByRole("button", { name: "Edit Option" }));
    await screen.findByRole("heading", { level: 1, name: "Edit Garden stations" });
    return opened;
  }
  const total = () => screen.getByLabelText("Option Total");
  const change = () => screen.getByLabelText("Change From the Current Version");
  const candles = () => screen.getByRole("textbox", { name: "Priced Line 1 Amount in Decor" });
  const type = async (user: ReturnType<typeof userEvent.setup>, field: HTMLElement, text: string) => {
    await user.clear(field);
    await user.type(field, text);
  };

  it("says what it edits, and changes the option's total and comparison but not the version", async () => {
    const { user, router } = await edit();
    expect(router.state.location.pathname).toBe(optionEditorPath(proposalId, stations));
    expect(screen.getByRole("note")).toHaveTextContent("Editing option: Garden stations. The proposal is not changed.");
    expect(total()).toHaveTextContent("$5,610");
    await waitFor(() => expect(change()).toHaveTextContent("+$550 from v3"));
    expect(screen.getByRole("button", { name: "Save Option" })).toBeDisabled();

    await type(user, candles(), "250");
    expect(total()).toHaveTextContent("$5,775");
    await type(user, screen.getByRole("spinbutton", { name: "# of Guests" }), "120");
    expect(total()).toHaveTextContent("$6,435");
    expect(change()).toHaveTextContent("+$1,375 from v3");
    await user.click(screen.getByRole("button", { name: "Save Option" }));
    expect(await screen.findByText("Option saved")).toBeInTheDocument();
    expect(sent).toMatchObject([{ method: "PUT", path: `/${stations}`, body: { guestCount: 120, revision: 1, lines: { customSections: [{ id: "decor", lines: [{ amountCents: 25_000 }] }, { id: "rules", lines: [] }] } } }]);
    expect(screen.getByRole("button", { name: "Save Option" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(cards().getByRole("button", { name: /^Garden stations/ })).toHaveTextContent(/\$6,435\+\$1,375.*120 guests/));
    expect(router.state.location.search).toBe(`?option=${stations}`);
    expect(cells("Candles")).toEqual(["$100", "$250", "+$150"]);
    expect(currentCard()).toHaveTextContent("Current · v3$5,060");
  });

  it("works a drink package out for the option's guests", async () => {
    const { user } = await edit();
    await type(user, screen.getByRole("spinbutton", { name: "# of Guests" }), "50");
    await user.click(screen.getByRole("combobox", { name: "Add Drink Package" }));
    await user.click(await screen.findByRole("option", { name: /^Coffee bar/ }));
    expect(await screen.findByLabelText("Coffee bar Price")).toHaveTextContent("$200");
    await type(user, screen.getByRole("spinbutton", { name: "# of Guests" }), "60");
    expect(screen.getByLabelText("Coffee bar Price")).toHaveTextContent("$240");
  });

  it("asks before it is left with unsaved changes", async () => {
    const { user, router } = await edit();
    await type(user, candles(), "250");
    await user.click(screen.getByRole("button", { name: "Done" }));
    const question = await screen.findByRole("dialog", { name: "Leave without saving?" });
    await user.click(within(question).getByRole("button", { name: "Cancel" }));
    expect(candles()).toHaveValue("250");
    await user.click(screen.getByRole("button", { name: "Done" }));
    await user.click(within(await screen.findByRole("dialog", { name: "Leave without saving?" })).getByRole("button", { name: "Leave" }));
    await screen.findByRole("heading", { level: 1, name: "Compare Options" });
    expect(router.state.location.search).toBe(`?option=${stations}`);
    expect(sent).toEqual([]);
  });

  it("doesn't save over someone else's change, and loads theirs", async () => {
    const { user } = await edit();
    await type(user, candles(), "250");
    const [decor] = garden.lines.customSections;
    Object.assign(saved[0], { revision: 2, lines: { ...garden.lines, customSections: [{ ...decor, lines: [{ ...decor.lines[0], amountCents: 40_000 }] }] } });
    await user.click(screen.getByRole("button", { name: "Save Option" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This option changed since you opened it.");
    expect(candles()).toHaveValue("250");
    await user.click(screen.getByRole("button", { name: "Load the Current Version" }));
    await waitFor(() => expect(total()).toHaveTextContent("$5,940"));
    await user.click(screen.getByRole("button", { name: "Done" }));
    await screen.findByRole("heading", { level: 1, name: "Compare Options" });
  });

  it("has the priced lines of the custom sections and leaves their text to the proposal", async () => {
    await edit();
    expect(screen.queryByLabelText("Text of Decor")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove Decor" })).toBeInTheDocument();
    expect(screen.getByDisplayValue("House rules")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove House rules" })).not.toBeInTheDocument();
  });
});

describe("Apply to Proposal", () => {
  const applyButton = () => screen.getByRole("button", { name: "Apply to Proposal…" });
  const question = () => screen.findByRole("dialog", { name: /^Make Proposal v4 \(draft\) from / });

  it("names the version, both totals and the change, and makes one version however often it is pressed", async () => {
    const { user, router } = await open();
    await user.click(applyButton());
    const dialog = await question();
    expect(dialog).toHaveAccessibleName("Make Proposal v4 (draft) from Garden stations?");
    expect(within(dialog).getAllByRole("definition").map((value) => value.textContent)).toEqual(["$5,060", "$5,610", "+$550"]);
    expect(dialog).toHaveTextContent("v3 stays as it is. Nothing is sent to the client.");
    expect(dialog).not.toHaveTextContent("guest count");
    await user.dblClick(within(dialog).getByRole("button", { name: "Make Draft" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/proposals/${proposalId}`));
    expect(sent).toEqual([{ method: "POST", path: `/${stations}/apply`, body: { revision: 1, versionId: versionId(3) } }]);
    expect(await screen.findByText("Proposal v4 created as a draft")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open" })).toHaveAttribute("href", `/proposals/${proposalId}`);

    void router.navigate(proposalOptionsPath(proposalId, stations));
    expect(await screen.findByRole("link", { name: "Baseline: Proposal v4" })).toBeInTheDocument();
    expect(cards().getByRole("button", { name: /^Garden stations/ })).toHaveTextContent("Applied to v4");
    expect(screen.getByText("Applied to v4. Change the option to apply it again.")).toBeInTheDocument();
    expect(applyButton()).toBeDisabled();
    expect(screen.getByRole("button", { name: "Edit Option" })).toBeEnabled();
    expect(screen.getByRole("combobox", { name: "Actions for Garden stations" })).toBeEnabled();
  });

  it("says when the lead's guest count changes with it", async () => {
    saved[0].guestCount = 120;
    const { user } = await open();
    await user.click(applyButton());
    expect(await question()).toHaveTextContent("The lead's guest count becomes 120.");
  });

  it("can't be pressed while the proposal takes no new version, and says why", async () => {
    refusal = "This proposal's lead is Lost.";
    await open();
    expect(applyButton()).toBeDisabled();
    expect(screen.getByText(refusal)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit Option" })).toBeEnabled();
  });

  it("makes nothing from a comparison with an older version, and shows the newer one", async () => {
    const { user, router } = await open();
    await user.click(applyButton());
    const dialog = await question();
    current = { ...current, number: 4 };
    await user.click(within(dialog).getByRole("button", { name: "Make Draft" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This proposal has a newer version now.");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "Baseline: Proposal v4" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/proposals/${proposalId}/options`);
    expect(saved[0].applied).toBeUndefined();
  });
});
