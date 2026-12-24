import { TestAuth } from "../auth-provider";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { NotificationBell } from "../../src/features/home/notifications";
import type { Notification, NotificationInbox } from "../../shared/notifications";

// The notification center.
const at = "2026-10-27T14:00:00.000Z";
const taskId = "7a000000-0000-4000-8000-000000000001";
const assigned: Notification = {
  id: "4a000000-0000-4000-8000-000000000001",
  type: "task_assigned",
  title: "Task assigned: Order ice",
  body: "Due 2026-10-28 15:00",
  link: `/tasks/${taskId}`,
  readAt: null,
  createdAt: at,
};
const older: Notification = {
  ...assigned,
  id: "4a000000-0000-4000-8000-000000000002",
  title: "Approval requested",
  body: "",
  link: null,
  readAt: at,
};

function mountBell() {
  let inbox: NotificationInbox = { unreadCount: 1, notifications: [assigned, older] };
  const read: string[] = [];
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = String(input);
    if (path === "/api/notifications" && (init?.method ?? "GET") === "GET")
      return Response.json(inbox);
    const marked = path.match(/^\/api\/notifications\/([^/]+)\/read$/);
    if (marked && init?.method === "POST") {
      read.push(marked[1]);
      inbox = {
        unreadCount: 0,
        notifications: [{ ...assigned, readAt: at }, older],
      };
      return Response.json({ ...assigned, readAt: at });
    }
    throw new Error(`Unexpected request ${init?.method ?? "GET"} ${path}`);
  });
  render(
    <TestAuth>
      <MemoryRouter initialEntries={["/"]}>
        <NotificationBell />
        <Routes>
          <Route path="/" element={<p>Dashboard</p>} />
          <Route path="/tasks/:id" element={<p>Task page</p>} />
        </Routes>
      </MemoryRouter>
    </TestAuth>,
  );
  return read;
}

it("shows the unread count, and opening a notification marks it read and goes to its record", async () => {
  const read = mountBell();
  const bell = await screen.findByRole("button", { name: "Notifications, 1 unread" });
  expect(bell).toHaveTextContent("1");
  fireEvent.click(bell);
  expect(await screen.findByText("Task assigned: Order ice")).toBeInTheDocument();
  expect(screen.getByText("Approval requested")).toBeInTheDocument();
  fireEvent.click(screen.getByText("Task assigned: Order ice"));
  expect(await screen.findByText("Task page")).toBeInTheDocument();
  expect(read).toEqual([assigned.id]);
  expect(
    await screen.findByRole("button", { name: "Notifications" }),
  ).not.toHaveTextContent("1");
});

// No Email settings button; dates and times show only on request,
// and are hidden again the next time the bell opens.
it("hides dates and times until View date & time, and has no Email settings button", async () => {
  mountBell();
  const bell = await screen.findByRole("button", { name: "Notifications, 1 unread" });
  fireEvent.click(bell);
  expect(await screen.findByText("Task assigned: Order ice")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Email settings" })).not.toBeInTheDocument();
  const item = screen.getByText("Task assigned: Order ice").closest("button")!;
  expect(item.querySelector("small")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "View date & time" }));
  expect(item.querySelector("small")).not.toBeNull();
  expect(screen.getByRole("button", { name: "Hide date & time" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Hide date & time" }));
  expect(item.querySelector("small")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "View date & time" }));
  fireEvent.click(bell);
  expect(screen.getByRole("button", { name: "View date & time" })).toBeInTheDocument();
});

it("shows no count when the notifications can't load", async () => {
  vi.mocked(fetch).mockImplementation(async () =>
    Response.json(
      { error: { code: "DATABASE_NOT_CONFIGURED", message: "The database is not configured.", requestId: "r-1" } },
      { status: 503 },
    ),
  );
  render(
    <TestAuth>
      <MemoryRouter>
        <NotificationBell />
      </MemoryRouter>
    </TestAuth>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Notifications" }));
  expect(await screen.findByText(/Notifications couldn't load/)).toBeInTheDocument();
});
