import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CopyProvider, Plural, T, useCopy } from "../../src/app/copy";
import { currentCrmName, setCrmName } from "../../src/app/crm-name";
import { queryClient } from "../../src/app/queryClient";
import { trackingNoticeText } from "../../src/components/TrackingNotice";
import { settingsApi } from "../../src/services/settings";
import { CompanyProfileTab } from "../../src/features/settings/tabs/company";
import { comparePlaceholders, placeholderError, placeholderLabel, placeholdersMatch } from "../../shared/copy";
import { emptyLayout, type LayoutDoc } from "../../shared/layout";
import { defaultBoxGrid } from "../../shared/page-grid";
import { fallbackSettings, type CompanyProfile } from "../../shared/settings";
import { TestAuth } from "../auth-provider";
import { EditorControls, startEditing } from "./editor-controls";

// The CRM Name: what {crmName} shows in any wording, and its field in the
// Company profile card.

let overrides: Record<string, string> = {};
let company: CompanyProfile;
let layout: LayoutDoc | null = null;
let saves: CompanyProfile[] = [];
beforeEach(async () => {
  queryClient.clear();
  window.localStorage.removeItem("flowbase.crm-name");
  setCrmName("Harbor CRM");
  overrides = {};
  layout = null;
  saves = [];
  company = { ...fallbackSettings.company, name: "Example Catering", crmName: "Harbor CRM" };
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = String(input);
    if (path === "/api/copy") return Response.json(overrides);
    if (path === "/api/layout/settings.company")
      return Response.json(layout && { pageKey: "settings.company", layout, updatedAt: "2026-11-20T12:00:00.000Z", updatedBy: null });
    if (path === "/api/settings/company" && init?.method === "PUT") {
      company = JSON.parse(String(init.body)) as CompanyProfile;
      saves.push(company);
      return Response.json(company);
    }
    if (path === "/api/settings") return Response.json({ ...fallbackSettings, company });
    return Response.json({ error: { code: "NOT_FOUND", message: "Not found", requestId: "11111111-1111-4111-8111-111111111111" } }, { status: 404 });
  });
  // The settings are read once per page load: start from these.
  await settingsApi.load();
});

const show = (element: React.ReactNode) => render(
  <QueryClientProvider client={queryClient}>
    <TestAuth role="admin">
      <CopyProvider canEdit canEditLayout>
        <RouterProvider router={createMemoryRouter([{ path: "/", element: <EditorControls>{element}</EditorControls> }])} />
      </CopyProvider>
    </TestAuth>
  </QueryClientProvider>,
);

function Wording() {
  const search = useCopy("test.crm.search", "Search {crmName}");
  return <>
    <p data-testid="plain"><T id="test.crm.plain">{"Open {crmName}"}</T></p>
    <p data-testid="values"><T id="test.crm.values" values={{ version: "1.2.3" }}>{"{crmName} is v{version}"}</T></p>
    <p data-testid="saved"><T id="test.crm.saved">Nothing here yet.</T></p>
    <p data-testid="plural"><Plural id="test.crm.plural" count={2} one="{count} page in {crmName}" other="{count} pages in {crmName}" /></p>
    <input aria-label="Search" placeholder={search} />
  </>;
}

describe("{crmName} in wording", () => {
  it("shows the name in built-in and saved wording, and follows a change", async () => {
    // One saved text names the CRM though its original doesn't.
    overrides = { "test.crm.plain": "Welcome to {crmName}!", "test.crm.saved": "{crmName} has nothing here yet." };
    show(<Wording />);
    await waitFor(() => expect(screen.getByTestId("plain")).toHaveTextContent("Welcome to Harbor CRM!"));
    expect(screen.getByTestId("saved")).toHaveTextContent("Harbor CRM has nothing here yet.");
    expect(screen.getByTestId("values")).toHaveTextContent("Harbor CRM is v1.2.3");
    expect(screen.getByTestId("plural")).toHaveTextContent("2 pages in Harbor CRM");
    expect(screen.getByRole("textbox", { name: "Search" })).toHaveAttribute("placeholder", "Search Harbor CRM");
    // A name with braces of its own is only text.
    act(() => setCrmName("{version} CRM"));
    expect(screen.getByTestId("plain")).toHaveTextContent("Welcome to {version} CRM!");
    expect(screen.getByTestId("values")).toHaveTextContent("{version} CRM is v1.2.3");
  });

  it("may be used by any text, and has a readable chip", () => {
    expect(placeholdersMatch("Nothing here yet.", "{crmName} has nothing here yet.")).toBe(true);
    expect(placeholderError([], "Open {crmName}")).toBeNull();
    expect(comparePlaceholders(["count"], "{crmName}: {total}")).toEqual({ missing: ["count"], unknown: ["total"] });
    expect(placeholderLabel("crmName")).toBe("CRM name");
  });

  it("is in the time tracking notice", () => {
    expect(trackingNoticeText(5, "Harbor CRM")).toMatch(/^Harbor CRM records .* inside Harbor CRM counts.* Harbor CRM also counts .* Harbor CRM never collects/);
  });
});

describe("the name in this tab", () => {
  it("names the tab and the loading screen, is remembered, and ignores a missing or broken one", () => {
    document.body.insertAdjacentHTML("beforeend", '<div id="splash"><span>Ace CRM</span></div>');
    try {
      act(() => setCrmName("Lantern CRM"));
      expect(document.title).toBe("Lantern CRM");
      expect(document.querySelector("#splash span")?.textContent).toBe("Lantern CRM");
      expect(window.localStorage.getItem("flowbase.crm-name")).toBe("Lantern CRM");
      act(() => { setCrmName(undefined); setCrmName("  "); setCrmName("x".repeat(41)); });
      expect(currentCrmName()).toBe("Lantern CRM");
    } finally {
      document.getElementById("splash")?.remove();
    }
  });
});

describe("the CRM Name field", () => {
  const field = () => screen.findByRole("textbox", { name: "CRM Name *" });
  const save = () => fireEvent.click(screen.getByRole("button", { name: "Save Company Profile" }));

  it("saves with the card, apart from the company's name, and renames the tab at once", async () => {
    show(<CompanyProfileTab />);
    const input = await field();
    await waitFor(() => expect(input).toHaveValue("Harbor CRM"));
    fireEvent.change(input, { target: { value: " Lantern CRM " } });
    save();
    await screen.findByText("Company profile saved.");
    expect(saves).toHaveLength(1);
    expect(saves[0]).toMatchObject({ name: "Example Catering", crmName: "Lantern CRM" });
    expect(document.title).toBe("Lantern CRM");
  });

  it.each([
    { name: "empty", value: "  ", message: "Enter the CRM name." },
    { name: "over 40 characters", value: "x".repeat(41), message: "Use 40 characters or fewer for the CRM name." },
  ])("refuses an $name name with a message on the field", async ({ value, message }) => {
    show(<CompanyProfileTab />);
    const input = await field();
    await waitFor(() => expect(input).toHaveValue("Harbor CRM"));
    fireEvent.change(input, { target: { value } });
    save();
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription(message);
    expect(saves).toEqual([]);
    // It goes as soon as the field changes.
    fireEvent.change(input, { target: { value: "Lantern" } });
    expect(screen.queryByText(message)).toBeNull();
    expect(input).not.toHaveAttribute("aria-invalid");
  });

  it("shows once, under the grid, when the card's saved fields don't have it, in the editor too", async () => {
    layout = { ...emptyLayout(), fieldBoxes: { company: defaultBoxGrid(["company-name", "website"]) } };
    show(<CompanyProfileTab />);
    await waitFor(() => expect(document.querySelector("[data-field-card='company']")).not.toBeNull());
    const card = () => document.querySelector<HTMLElement>("[data-field-card='company']")!;
    expect(within(card()).getAllByRole("textbox", { name: "CRM Name *" })).toHaveLength(1);
    // Other fields the Admin left out stay out.
    expect(within(card()).queryByRole("textbox", { name: "Phone" })).toBeNull();
    startEditing();
    await waitFor(() => expect(card()).toHaveClass("editing"));
    expect(within(card()).getAllByLabelText("CRM Name *")).toHaveLength(1);
  });

  it("shows in the saved grid when it has a box for it", async () => {
    layout = { ...emptyLayout(), fieldBoxes: { company: defaultBoxGrid(["crm-name", "company-name"]) } };
    show(<CompanyProfileTab />);
    await waitFor(() => expect(document.querySelector(".layout-boxes [aria-required='true']")).not.toBeNull());
    expect(screen.getAllByRole("textbox", { name: "CRM Name *" })).toHaveLength(1);
  });
});
