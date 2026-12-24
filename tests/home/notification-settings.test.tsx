import { TestAuth } from "../auth-provider";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { queryClient } from "../../src/app/queryClient";
import { dismissToast, ToastHost } from "../../src/components/shared/toast";
import { EmailSettings } from "../../src/features/home/notification-settings";
import {
  notificationCatalog,
  type NotificationPreference,
  type NotificationPreferences,
  type NotificationType,
} from "../../shared/notifications";

// The notification settings card: sections of Email and Text boxes, each press
// saved at once.
const preference = (type: NotificationType, on: Partial<NotificationPreference> = {}): NotificationPreference => ({
  type, section: notificationCatalog[type].section!, label: notificationCatalog[type].label,
  description: notificationCatalog[type].description, email: false, sms: false, urgent: false, ...on,
});
type Change = Record<"email" | "sms", Partial<Record<NotificationType, boolean>> | undefined>;

let stored: NotificationPreferences;
let sent: Change[];
// Answers the next save instead of storing it.
let answer: ((change: Change) => Promise<Response> | Response) | null;

beforeEach(() => {
  queryClient.clear();
  dismissToast();
  stored = {
    textsOff: null,
    preferences: [
      preference("task_assigned", { email: true }),
      preference("task_due", { sms: true }),
      preference("staff_assigned", { urgent: true, sms: true }),
    ],
  };
  sent = [];
  answer = null;
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    if (String(input) !== "/api/notifications/preferences") throw new Error(`Unexpected request ${String(input)}`);
    if (init?.method === "PUT") {
      const change = JSON.parse(String(init.body)) as Change;
      sent.push(change);
      if (answer) return answer(change);
      stored = { ...stored, preferences: stored.preferences.map((p) => ({ ...p, email: change.email?.[p.type] ?? p.email, sms: change.sms?.[p.type] ?? p.sms })) };
    }
    return Response.json(stored);
  });
});

const open = async () => {
  render(<TestAuth><MemoryRouter><EmailSettings title="My notifications" /><ToastHost /></MemoryRouter></TestAuth>);
  await screen.findByRole("heading", { name: "Tasks" });
};
const box = (name: string) => screen.getByRole("checkbox", { name });
const states = () => screen.getAllByRole("checkbox").map((each) => [each.getAttribute("aria-label"), (each as HTMLInputElement).checked]);
const refused = () => Response.json({ error: { code: "UNAVAILABLE", message: "Try again in a moment.", requestId: "8f3c1f0e-6f0a-4c50-9c3e-1b0f5a1d2c3e" } }, { status: 503 });

describe("the notification settings card", () => {
  it("draws only sections with a row, each with its columns, descriptions and Urgent marker, and no Save", async () => {
    await open();
    expect(screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual(["Tasks", "My Schedule"]);
    const schedule = screen.getByRole("region", { name: "My Schedule" });
    expect(within(schedule).getByText("Email")).toBeInTheDocument();
    expect(within(schedule).getByText("Text")).toBeInTheDocument();
    expect(within(schedule).getByText("Urgent")).toBeInTheDocument();
    expect(within(schedule).getByText(notificationCatalog.staff_assigned.description)).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Tasks" })).queryByText("Urgent")).toBeNull();
    expect(screen.queryByRole("button", { name: /save/i })).toBeNull();
  });

  it("saves one box as it is ticked, and only that box", async () => {
    await open();
    await userEvent.click(box("Task Assigned Email"));
    expect(box("Task Assigned Email")).not.toBeChecked();
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(sent).toEqual([{ email: { task_assigned: false } }]);
    expect(box("Task Overdue Text")).toBeChecked();
  });

  it.each([
    ["Select All Email", { email: { task_assigned: true, task_due: true, staff_assigned: true } }],
    ["Unselect All Email", { email: { task_assigned: false, task_due: false, staff_assigned: false } }],
    ["Select All Text", { sms: { task_assigned: true, task_due: true, staff_assigned: true } }],
    ["Unselect All Text", { sms: { task_assigned: false, task_due: false, staff_assigned: false } }],
  ])("%s changes every box in its column, leaves the other alone and saves at once", async (name, change) => {
    await open();
    const before = new Map(states() as [string, boolean][]);
    await userEvent.click(screen.getByRole("button", { name }));
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(sent).toEqual([change]);
    const column = name.endsWith("Email") ? "Email" : "Text";
    for (const [label, checked] of states() as [string, boolean][])
      expect(checked, label).toBe(label.endsWith(column) ? name.startsWith("Select") : before.get(label));
  });

  it("puts a box back and says so on its row when the save fails", async () => {
    await open();
    answer = refused;
    await userEvent.click(box("Task Overdue Email"));
    const row = box("Task Overdue Email").closest("li")!;
    expect(await within(row).findByRole("alert")).toHaveTextContent("Not saved. Try again in a moment.");
    expect(box("Task Overdue Email")).not.toBeChecked();
    expect(screen.queryByText("Saved")).toBeNull();
    // The next save clears the line.
    answer = null;
    await userEvent.click(box("Task Overdue Email"));
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(box("Task Overdue Email")).toBeChecked();
  });

  it("puts a whole column back when saving it fails", async () => {
    await open();
    const before = states();
    answer = refused;
    await userEvent.click(screen.getByRole("button", { name: "Unselect All Text" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Not saved. Try again in a moment.");
    expect(states()).toEqual(before);
  });

  it("saves quick presses one after another and keeps the last", async () => {
    await open();
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    answer = async () => { await held; answer = null; return Response.json({ ...stored, preferences: stored.preferences.map((p) => p.type === "task_due" ? { ...p, email: true } : p) }); };
    await userEvent.click(box("Task Overdue Email"));
    await userEvent.click(box("Task Overdue Email"));
    expect(box("Task Overdue Email")).not.toBeChecked();
    expect(sent).toHaveLength(1);
    release();
    await waitFor(() => expect(sent).toEqual([{ email: { task_due: true } }, { email: { task_due: false } }]));
    await screen.findByText("Saved");
    expect(box("Task Overdue Email")).not.toBeChecked();
  });

  it.each([
    ["no_mobile" as const, "Add a mobile number to your profile to get texts."],
    ["company" as const, "Texts are turned off for the company."],
  ])("leaves the Text column unavailable with the reason (%s), and Email working", async (textsOff, reason) => {
    stored = { ...stored, textsOff };
    await open();
    expect(screen.getByText(reason)).toBeInTheDocument();
    expect(box("Task Overdue Text")).toBeDisabled();
    expect(box("Task Overdue Text")).toHaveAccessibleDescription(reason);
    expect(screen.getByRole("button", { name: "Select All Text" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Unselect All Text" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Select All Email" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(box("Task Overdue Email")).toBeChecked();
  });
});
