import type { ReactNode } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CopyProvider } from "../../src/app/copy";
import { queryClient } from "../../src/app/queryClient";
import { settingsApi } from "../../src/services/settings";
import { SettingsCards } from "../../src/features/settings/settings-form";
import { CompanyProfileTab, DefaultsTab, TextMessagesTab } from "../../src/features/settings/tabs/company";
import { EventCardsSettingsCard } from "../../src/features/settings/event-cards-settings";
import { PullListBufferCard, RatioDefaultsCard } from "../../src/features/settings/tabs/inventory-defaults";
import { TextLimitCard } from "../../src/features/settings/tabs/text-messages";
import { defaultsCardIcons } from "../../src/features/settings/tabs/defaults";
import { companyCards } from "../../src/features/settings/use-company-card";
import { readinessKindTones } from "../../src/features/common/readiness-kind";
import { eventCards } from "../../shared/event-cards";
import { notificationCatalog, offeredNotificationTypes } from "../../shared/notifications";
import { paymentMethodLabels, paymentMethods } from "../../shared/payments";
import { fallbackSettings, type BusinessDefaults, type CompanyProfile } from "../../shared/settings";
import { TestAuth } from "../auth-provider";

// Company Settings' cards: which settings each page edits, and that a card's
// Save, unavailable until something in it changed, saves that card alone.

let company: CompanyProfile;
let defaults: BusinessDefaults;
let saves: { path: string; body: Record<string, unknown> }[] = [];
let refusal = "";
const error = (message: string, status: number) =>
  Response.json({ error: { code: "INVALID", message, requestId: "11111111-1111-4111-8111-111111111111" } }, { status });

beforeEach(async () => {
  queryClient.clear();
  saves = [];
  refusal = "";
  company = { ...fallbackSettings.company, name: "Example Catering", crmName: "Harbor CRM", address: "100 Example Street" };
  defaults = { ...fallbackSettings.defaults, ratioDefaults: [{ category: "Glassware", quantity: 1.5, basis: "per_guest" }] };
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = String(input);
    if (init?.method === "PUT") {
      if (refusal) return error(refusal, 422);
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      saves.push({ path, body });
      if (path === "/api/settings/company") company = body as CompanyProfile;
      if (path === "/api/settings/defaults") defaults = body as BusinessDefaults;
      return Response.json(body);
    }
    if (path === "/api/settings") return Response.json({ ...fallbackSettings, company, defaults });
    if (path === "/api/copy") return Response.json({});
    if (path.startsWith("/api/layout/")) return Response.json(null);
    return error("Not found", 404);
  });
  // The settings are read once per page load: start from these.
  await settingsApi.load();
});

function open(page: ReactNode, role: "admin" | "software_engineer" = "admin") {
  const router = createMemoryRouter([
    { path: "/", element: <SettingsCards>{page}</SettingsCards> },
    { path: "/elsewhere", element: <p>Elsewhere</p> },
  ]);
  render(<QueryClientProvider client={queryClient}><TestAuth role={role}>
    <CopyProvider canEdit={false}><RouterProvider router={router} /></CopyProvider>
  </TestAuth></QueryClientProvider>);
  return router;
}
const cardOf = (title: string) => screen.getByRole("heading", { name: title, level: 2 }).closest("section")!;
const save = (card: string) => within(cardOf(card)).getByRole("button", { name: `Save ${card}` });
// What a card can set: each control's name, in the order shown.
const controls = (card: string) => [...cardOf(card).querySelectorAll<HTMLElement>(
  "input:not([type=file]), textarea, .fb-select",
)];
const expectControls = (card: string, names: readonly (string | RegExp)[]) => {
  const all = controls(card);
  expect(all).toHaveLength(names.length);
  for (const [index, name] of names.entries()) expect(all[index]).toHaveAccessibleName(name);
};

describe("every setting is on its page", () => {
  it("Company has the profile with its logo, and the invoices, in one column and no other card", () => {
    open(<CompanyProfileTab />);
    expect(screen.getAllByRole("heading", { level: 2 }).map((title) => title.textContent)).toEqual(["Company Profile", "Invoices"]);
    expectControls("Company Profile", ["Company Name", "CRM Name", "Website", "Email", "Phone", "Sales Contact", "Company Address"]);
    expect(within(cardOf("Company Profile")).getByRole("button", { name: "Upload Logo" })).toBeVisible();
    expectControls("Invoices", [
      ...paymentMethods.map((method) => paymentMethodLabels[method]),
      "Invoice Email Subject", "Copy Every Emailed Invoice to", "Invoice Email Message", /^Days to Pay a Card Invoice/,
    ]);
    // Between them they hold the whole profile.
    expect(Object.values(companyCards).flat().sort()).toEqual(Object.keys(fallbackSettings.company).sort());
  });

  it("Defaults has a card for each subject", () => {
    open(<DefaultsTab />);
    expectControls("Tasks", ["Default Task Managers", /^Hide Completed Tasks After/]);
    expectControls("Rentals", [/^Hold Before the Event/, /^Hold After the Event/]);
    expectControls("Time Tracking", [/^Idle Cutoff/, "Time Suggestions Every"]);
    expectControls("Reminders and Alerts", [/^Addendum Reminder/, /^Payment Reminder/, /^Production Escalation/, /^Payment Warning/]);
    expectControls("Readiness Checks", [/^Responsibility/, /^Schedule/, /^Resource/, /^Quantity/, /^Data Gap/]);
    expectControls("BEO", ["Cleanup Checklist Template"]);
    expectControls("Payment Terms", ["Default Payment Terms"]);
    expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(7);
  });

  it("Text Messages has each notification type once, the Developer ones for a Software Engineer", () => {
    const types = (developer: boolean) => offeredNotificationTypes
      .filter((type) => developer || notificationCatalog[type].section !== "developer").map((type) => notificationCatalog[type].label).sort();
    const shown = () => screen.getAllByRole("checkbox").map((box) => box.closest("label")!.textContent).sort();
    open(<TextMessagesTab />);
    expect(shown()).toEqual(types(false));
    expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(1);
    document.body.replaceChildren();
    open(<TextMessagesTab />, "software_engineer");
    expect(shown()).toEqual(types(true));
  });

  it("Setup has the event cards, the ratios and the buffer", () => {
    open(<><EventCardsSettingsCard /><RatioDefaultsCard /><PullListBufferCard /></>);
    expectControls("Event Cards", eventCards.map((card) => card.name));
    expectControls("Per-Guest Ratio Defaults", ["Ratio 1 Category", "Ratio 1 Quantity", "Ratio 1 Basis"]);
    expectControls("Pull List Buffer", [/^Default Buffer/]);
  });
});

describe("a card's Save", () => {
  it("is unavailable until something in the card changed, and again once it is put back", () => {
    open(<DefaultsTab />);
    for (const card of ["Tasks", "Rentals", "Time Tracking", "Reminders and Alerts", "Readiness Checks", "BEO", "Payment Terms"]) expect(save(card)).toBeDisabled();
    const before = screen.getByRole("spinbutton", { name: /^Hold Before the Event/ });
    const { value } = before as HTMLInputElement;
    fireEvent.change(before, { target: { value: "9" } });
    expect(save("Rentals")).toBeEnabled();
    expect(save("Tasks")).toBeDisabled();
    fireEvent.change(before, { target: { value } });
    expect(save("Rentals")).toBeDisabled();
  });

  it("isn't left available by a choice ticked off and on again", () => {
    open(<TextMessagesTab />);
    const box = within(cardOf("Urgent Notifications By Text")).getAllByRole("checkbox", { checked: true })[0];
    fireEvent.click(box);
    expect(save("Urgent Notifications By Text")).toBeEnabled();
    fireEvent.click(box);
    expect(save("Urgent Notifications By Text")).toBeDisabled();
  });

  it("saves its own settings, says so, and leaves another card's unsaved edits where they are", async () => {
    open(<DefaultsTab />);
    fireEvent.change(screen.getByRole("textbox", { name: "Default Payment Terms" }), { target: { value: "Half to hold the date." } });
    fireEvent.change(screen.getByRole("spinbutton", { name: /^Payment Reminder/ }), { target: { value: "07" } });
    const before = defaults;
    // Another person saved something else meanwhile.
    defaults = { ...defaults, pullListBufferPercent: 12 };
    fireEvent.click(save("Reminders and Alerts"));
    expect(await within(cardOf("Reminders and Alerts")).findByText("Reminders and alerts saved.")).toBeVisible();
    expect(saves).toEqual([{ path: "/api/settings/defaults", body: { ...before, pullListBufferPercent: 12, paymentReminderDays: 7 } }]);
    await waitFor(() => expect(save("Reminders and Alerts")).toBeDisabled());
    expect(screen.getByRole("spinbutton", { name: /^Payment Reminder/ })).toHaveValue(7);
    expect(screen.getByRole("textbox", { name: "Default Payment Terms" })).toHaveValue("Half to hold the date.");
    expect(save("Payment Terms")).toBeEnabled();
  });

  it("keeps the profile and the invoices apart", async () => {
    open(<CompanyProfileTab />);
    const before = company;
    fireEvent.change(screen.getByRole("textbox", { name: "Company Address" }), { target: { value: "200 Example Avenue" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: /^Days to Pay a Card Invoice/ }), { target: { value: "10" } });
    fireEvent.click(save("Invoices"));
    expect(await screen.findByText("Invoice settings saved.")).toBeVisible();
    expect(saves).toEqual([{ path: "/api/settings/company", body: { ...before, invoiceDueDays: 10 } }]);
    expect(screen.getByRole("textbox", { name: "Company Address" })).toHaveValue("200 Example Avenue");
    fireEvent.click(save("Company Profile"));
    expect(await screen.findByText("Company profile saved.")).toBeVisible();
    expect(saves[1].body).toEqual({ ...before, invoiceDueDays: 10, address: "200 Example Avenue" });
  });

  it("names the field that is wrong, and says why the server refused", async () => {
    open(<DefaultsTab />);
    const idle = screen.getByRole("spinbutton", { name: /^Idle Cutoff/ });
    fireEvent.change(idle, { target: { value: "" } });
    fireEvent.click(save("Time Tracking"));
    expect(await within(cardOf("Time Tracking")).findByRole("alert")).toHaveTextContent(/^Check Idle Cutoff \(Minutes\): /);
    expect(saves).toEqual([]);
    refusal = "You can't change this.";
    fireEvent.change(idle, { target: { value: "12" } });
    fireEvent.click(save("Time Tracking"));
    await waitFor(() => expect(within(cardOf("Time Tracking")).getByRole("alert")).toHaveTextContent("You can't change this."));
    expect(idle).toHaveValue(12);
    expect(save("Time Tracking")).toBeEnabled();
  });

  it("saves what each remaining card holds", async () => {
    open(<><EventCardsSettingsCard /><RatioDefaultsCard /><PullListBufferCard /><TextLimitCard /></>, "software_engineer");
    const before = defaults;
    fireEvent.click(within(cardOf("Event Cards")).getAllByRole("checkbox", { checked: true })[0]);
    fireEvent.click(save("Event Cards"));
    await screen.findByText("Event cards saved.");
    fireEvent.click(screen.getByRole("button", { name: "Remove Ratio 1" }));
    fireEvent.click(within(cardOf("Per-Guest Ratio Defaults")).getByRole("button", { name: "Save Ratio Defaults" }));
    await screen.findByText("Ratio defaults saved.");
    fireEvent.change(screen.getByRole("spinbutton", { name: /^Default Buffer/ }), { target: { value: "7.5" } });
    fireEvent.click(save("Pull List Buffer"));
    await screen.findByText("Pull list buffer saved.");
    fireEvent.change(screen.getByRole("spinbutton", { name: /^Texts Per Calendar Month/ }), { target: { value: "250" } });
    fireEvent.click(save("Monthly Text Limit"));
    await screen.findByText("Monthly text limit saved.");
    expect(defaults).toEqual({
      ...before, hiddenEventCards: [...before.hiddenEventCards, expect.any(String)], ratioDefaults: [], pullListBufferPercent: 7.5, monthlySmsCap: 250,
    });
  });

  it("asks before the page is left with a card unsaved", async () => {
    const router = open(<DefaultsTab />);
    fireEvent.change(screen.getByRole("spinbutton", { name: /^Hold After the Event/ }), { target: { value: "4" } });
    await act(() => router.navigate("/elsewhere"));
    expect(screen.queryByText("Elsewhere")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
    expect(await screen.findByText("Elsewhere")).toBeVisible();
    expect(saves).toEqual([]);
  });
});

describe("the logo", () => {
  it("shows beside the fields with Remove once there is one, and is saved with the card", async () => {
    company = { ...company, logo: "data:image/png;base64,iVBORw0KGgo=" };
    await settingsApi.load();
    open(<CompanyProfileTab />);
    const card = within(cardOf("Company Profile"));
    expect(card.getByRole("img", { name: "Logo preview" })).toBeInTheDocument();
    fireEvent.click(card.getByRole("button", { name: "Remove Logo" }));
    expect(card.queryByRole("img", { name: "Logo preview" })).toBeNull();
    expect(card.queryByRole("button", { name: "Remove Logo" })).toBeNull();
    fireEvent.click(save("Company Profile"));
    await screen.findByText("Company profile saved.");
    expect(saves.at(-1)?.body).toEqual({ ...company, logo: null });
  });
});

describe("color", () => {
  const textOf = (element: Element | null) => (element as HTMLElement).style.getPropertyValue("--pill-fg");

  it("gives every Defaults card an icon in a tone of its own", () => {
    open(<DefaultsTab />);
    const tones = screen.getAllByRole("heading", { level: 2 }).map((title) => textOf(title.parentElement!.querySelector(".section-icon")));
    expect(tones).toEqual(Object.values(defaultsCardIcons).map((card) => `var(${card.tone.text})`));
    expect(new Set(tones).size).toBe(7);
  });

  it("names each readiness kind with its chip", () => {
    open(<DefaultsTab />);
    const chips = [...cardOf("Readiness Checks").querySelectorAll("[data-readiness-kind]")];
    expect(chips.map((chip) => [chip.getAttribute("data-readiness-kind"), textOf(chip)]))
      .toEqual(Object.entries(readinessKindTones).map(([kind, tone]) => [kind, `var(${tone.text})`]));
  });
});
