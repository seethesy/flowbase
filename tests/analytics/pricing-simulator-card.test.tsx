import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "../../shared/access";
import type { PricingBaseline, SimulatorProposal } from "../../shared/pricing-simulator";
import { defaultMatrix, setPolicyMatrix } from "../../shared/role-permissions";
import { FilterNotes, useFilterNotes } from "../../src/components/reports/filter-notes";
import { PricingSimulator } from "../../src/features/analytics/pricing-simulator";
import { TestAuth } from "../auth-provider";

const gala: SimulatorProposal = {
  id: "c1160000-0000-4000-8000-000000000011", name: "Garden Gala", contact: "Pat Sample", title: "Garden Gala", client: "Example Client", date: "2026-06-12", totalCents: 500_000,
};
const baseline: PricingBaseline = {
  kind: "proposal", id: gala.id, name: gala.name, date: gala.date,
  inputs: {
    price: { value: 5_000, from: "proposal_total" }, guests: { value: 100, from: "lead_guests" },
    variable: { value: 2_000, from: "recipe_costs" }, fixed: { value: null, missing: "costs_not_recorded" },
  },
};
const api = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>();
let answer: PricingBaseline;
beforeEach(() => {
  answer = baseline;
  api.mockReset().mockImplementation(async (path) =>
    Response.json(path.includes("/baseline") ? answer : path.includes("/pricing-simulator/proposals") ? [gala] : []));
  vi.stubGlobal("fetch", api);
});

const user = userEvent.setup();
const open = (role: Role = "admin") => render(<TestAuth role={role}><MemoryRouter><PricingSimulator /></MemoryRouter></TestAuth>);
const group = (name: "Original" | "What If") => within(screen.getByRole("group", { name }));
const box = (of: "Original" | "What If", name: string) => group(of).getByRole("spinbutton", { name });
const slider = (name: string) => group("What If").getByRole("slider", { name });
const type = async (into: HTMLElement, text: string) => {
  await user.clear(into);
  if (text) await user.type(into, text);
};
const row = (name: string) => within(screen.getByRole("table")).getAllByRole("row").filter((each) => within(each).queryByRole("rowheader", { name }))
  .flatMap((each) => within(each).getAllByRole("cell").map((cell) => cell.textContent));
const reset = () => screen.getByRole("button", { name: "Reset to the Quote" });

async function typeTheQuote() {
  await user.click(screen.getByRole("radio", { name: "Typed Values" }));
  await type(box("Original", "Price per Guest"), "50");
  await type(box("Original", "Guests"), "100");
  await type(box("Original", "Variable Cost per Guest"), "20");
  await type(box("Original", "Fixed Cost"), "500");
}
async function pickGala() {
  await user.click(screen.getByRole("radio", { name: "Proposal" }));
  await user.click(screen.getByRole("combobox", { name: "Proposal" }));
  await user.click(await screen.findByRole("option", { name: "Garden Gala · Example Client · Jun 12, 2026 · $5,000" }));
  await screen.findByRole("table");
}

describe("the Pricing Simulator card", () => {
  it("keeps the typed original in view while What If moves, with the change beside each number", async () => {
    open();
    await typeTheQuote();
    expect(row("Profit")).toEqual(["$2,500", "$2,500"]);
    expect(reset()).toBeDisabled();
    fireEvent.change(slider("Guests"), { target: { value: "120" } });
    expect(box("What If", "Guests")).toHaveValue(120);
    expect(row("Profit")).toEqual(["$2,500", "$3,100 +$600 (+24%)"]);
    await type(box("What If", "Variable Cost per Guest"), "22");
    expect(slider("Variable Cost per Guest")).toHaveAttribute("aria-valuetext", "$22.00");
    expect(row("Profit")).toEqual(["$2,500", "$2,860 +$360 (+14.4%)"]);
    expect(row("Revenue")).toEqual(["$5,000", "$6,000 +$1,000 (+20%)"]);
    expect(row("Fixed Cost")).toEqual(["$500", "$500"]);
    expect(row("Margin")).toEqual(["50%", "47.7% -2.3 points"]);
    expect(row("Profit per Guest")).toEqual(["$25.00", "$23.83 -$1.17 (-4.7%)"]);
    expect(screen.getByText("The What If profit is $2,860, +$360 (+14.4%) from the original.")).toHaveAttribute("aria-live", "polite");
    // The original's own boxes were left alone.
    expect(box("Original", "Guests")).toHaveValue(100);
  });

  it("puts all four inputs back with Reset to the Quote", async () => {
    open();
    await typeTheQuote();
    for (const [name, text] of [["Price per Guest", "61.50"], ["Guests", "450"], ["Variable Cost per Guest", ""], ["Fixed Cost", "750"]])
      await type(box("What If", name), text);
    expect(box("What If", "Price per Guest")).toHaveValue(61.5);
    // The slider reaches a number typed past its end, and holds still from there.
    expect(slider("Guests")).toHaveAttribute("max", "450");
    await user.click(reset());
    expect(["Price per Guest", "Guests", "Variable Cost per Guest", "Fixed Cost"].map((name) => (box("What If", name) as HTMLInputElement).value)).toEqual(["50", "100", "20", "500"]);
    expect(slider("Guests")).toHaveAttribute("max", "200");
    for (const name of ["Revenue", "Variable Cost", "Fixed Cost", "Profit", "Margin", "Profit per Guest"]) {
      const [original, whatIf] = row(name);
      expect(whatIf, name).toBe(original);
    }
    expect(reset()).toBeDisabled();
  });

  it("says what is wrong beside the input and which results need it, and shows the rest", async () => {
    open();
    await typeTheQuote();
    await type(box("What If", "Guests"), "0");
    expect(screen.getByText("Enter a guest count above zero")).toBeVisible();
    expect(box("What If", "Guests")).toHaveAccessibleDescription("Enter a guest count above zero");
    expect(slider("Guests")).toBeInvalid();
    expect(row("Profit per Guest")).toEqual(["$25.00", "Needs a guest count"]);
    expect(row("Fixed Cost")).toEqual(["$500", "$500"]);
    await type(box("What If", "Guests"), "100");
    expect(screen.queryByText("Enter a guest count above zero")).toBeNull();
    await type(box("What If", "Variable Cost per Guest"), "");
    expect(screen.getByText("Enter a variable cost")).toBeVisible();
    expect(row("Variable Cost")).toEqual(["$2,000", "Needs a variable cost"]);
    expect(row("Revenue")).toEqual(["$5,000", "$5,000"]);
  });

  it("keeps the last whole number while a decimal is half typed", async () => {
    open();
    await typeTheQuote();
    const cost = box("What If", "Variable Cost per Guest");
    await type(cost, "22");
    // A browser gives "22." as no value and bad input.
    const typed = vi.spyOn(cost as HTMLInputElement, "validity", "get").mockReturnValue({ badInput: true } as ValidityState);
    fireEvent.change(cost, { target: { value: "" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(row("Variable Cost")).toEqual(["$2,000", "$2,200 +$200 (+10%)"]);
    typed.mockRestore();
    fireEvent.blur(cost);
    expect(cost).toHaveValue(22);
  });

  it("starts from a proposal, says which cost it couldn't fill and takes a typed one, and only ever reads", async () => {
    open();
    await pickGala();
    expect(group("Original").getByText("$50.00")).toBeVisible();
    expect(group("Original").getAllByRole("spinbutton")).toHaveLength(1);
    expect(box("Original", "Fixed Cost")).toHaveAccessibleDescription("This proposal's fixed costs aren't recorded. Type them in.");
    expect(row("Revenue")).toEqual(["$5,000", "$5,000"]);
    expect(row("Profit")).toEqual(["Needs a fixed cost", "Needs a fixed cost"]);
    await type(box("Original", "Fixed Cost"), "500");
    expect(row("Profit")).toEqual(["$2,500", "$2,500"]);
    expect(box("What If", "Fixed Cost")).toHaveValue(500);
    fireEvent.change(slider("Guests"), { target: { value: "120" } });
    await user.click(reset());
    expect(api.mock.calls.map(([, init]) => init?.method ?? "GET").every((method) => method === "GET")).toBe(true);
  });

  it("offers a proposal found by its lead's contact, who isn't in its name", async () => {
    open();
    await user.click(screen.getByRole("radio", { name: "Proposal" }));
    await user.click(screen.getByRole("combobox", { name: "Proposal" }));
    await user.keyboard("pat sam");
    await waitFor(() => expect(api.mock.calls.map(([path]) => path)).toContainEqual(expect.stringMatching(/\/proposals\?search=pat(%20|\+)sam$/)));
    expect(await screen.findByRole("option", { name: /^Garden Gala · Example Client/ })).toBeVisible();
  });

  it("keeps a price per guest that isn't whole cents until it is changed", async () => {
    answer = { ...baseline, inputs: { ...baseline.inputs, price: { value: 1_000_000 / 30, from: "proposal_total" }, guests: { value: 30, from: "lead_guests" } } };
    open();
    await pickGala();
    expect(box("What If", "Price per Guest")).toHaveValue(333.33);
    expect(row("Revenue")).toEqual(["$10,000", "$10,000"]);
    await type(box("What If", "Price per Guest"), "333.33");
    expect(reset()).toBeEnabled();
  });

  it("tells the page that its Period and Event Type don't apply", () => {
    const Notes = () => <>{useFilterNotes().map(({ id, report, ignores }) => <p key={id} data-testid="note">{report}: {ignores.join()}</p>)}</>;
    render(<TestAuth role="admin"><MemoryRouter><FilterNotes><Notes /><PricingSimulator /></FilterNotes></MemoryRouter></TestAuth>);
    expect(screen.getByTestId("note")).toHaveTextContent("Pricing Simulator: period,event_type");
  });

  it("shows someone who may not see costs that they have no access, and asks the server for nothing", async () => {
    setPolicyMatrix({ ...defaultMatrix, sales_manager: { ...defaultMatrix.sales_manager, costs: "none" } });
    try {
      open("sales_manager");
      expect(screen.getByText("You don't have access to this report.")).toBeVisible();
      expect(screen.queryByRole("radio", { name: "Event" })).toBeNull();
      await waitFor(() => expect(api).not.toHaveBeenCalled());
    } finally {
      setPolicyMatrix(null);
    }
  });
});
