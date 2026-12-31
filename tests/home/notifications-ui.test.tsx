import { TestAuth } from "../auth-provider";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { queryClient } from "../../src/app/queryClient";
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
  title: "Approval Requested",
  body: "",
  link: null,
  readAt: at,
};

const Address = () => <p>{useLocation().search}</p>;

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
          <Route path="/settings" element={<Address />} />
        </Routes>
      </MemoryRouter>
    </TestAuth>,
  );
  return read;
}

it("shows the unread count, and opening a notification marks it read and goes to its record", async () => {
  const read = mountBell();
  const bell = await screen.findByRole("button", { name: "Notifications, 1 Unread" });
  expect(bell).toHaveTextContent("1");
  fireEvent.click(bell);
  expect(await screen.findByText("Task assigned: Order ice")).toBeInTheDocument();
  expect(screen.getByText("Approval Requested")).toBeInTheDocument();
  fireEvent.click(screen.getByText("Task assigned: Order ice"));
  expect(await screen.findByText("Task page")).toBeInTheDocument();
  expect(read).toEqual([assigned.id]);
  expect(
    await screen.findByRole("button", { name: "Notifications" }),
  ).not.toHaveTextContent("1");
});

it("goes to the person's notification settings and closes the list", async () => {
  mountBell();
  fireEvent.click(await screen.findByRole("button", { name: "Notifications, 1 Unread" }));
  fireEvent.click(await screen.findByRole("link", { name: "Notification Settings" }));
  expect(await screen.findByText("?tab=profile&card=notifications")).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
});

// Dates and times show only on request, and are hidden again the next time the
// bell opens.
it("hides dates and times until View date & time", async () => {
  mountBell();
  const bell = await screen.findByRole("button", { name: "Notifications, 1 Unread" });
  fireEvent.click(bell);
  expect(await screen.findByText("Task assigned: Order ice")).toBeInTheDocument();
  const item = screen.getByText("Task assigned: Order ice").closest("button")!;
  expect(item.querySelector("small")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "View Date & Time" }));
  expect(item.querySelector("small")).not.toBeNull();
  expect(screen.getByRole("button", { name: "Hide Date & Time" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Hide Date & Time" }));
  expect(item.querySelector("small")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "View Date & Time" }));
  fireEvent.click(bell);
  expect(screen.getByRole("button", { name: "View Date & Time" })).toBeInTheDocument();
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

it("keeps Mark All as Read when a load from before it answers late", async () => {
  mountBell();
  await screen.findByRole("button", { name: "Notifications, 1 Unread" });
  const loads: ((inbox: NotificationInbox) => void)[] = [];
  vi.mocked(fetch).mockImplementation(async (_input, init) =>
    Response.json(init?.method === "POST"
      ? { unreadCount: 0, notifications: [{ ...assigned, readAt: at }, older] }
      : await new Promise<NotificationInbox>((resolve) => loads.push(resolve))));
  act(() => void queryClient.invalidateQueries({ queryKey: ["notifications"] }));
  await waitFor(() => expect(loads).toHaveLength(1));
  fireEvent.click(screen.getByRole("button", { name: "Notifications, 1 Unread" }));
  const markAll = await screen.findByRole("button", { name: "Mark All As Read" });
  // Opening the list may have started another load.
  const early = [...loads];
  fireEvent.click(markAll);
  // The bell is behind the open list.
  await screen.findByRole("button", { name: "Notifications", hidden: true });
  await act(async () => { for (const answer of early) answer({ unreadCount: 1, notifications: [assigned, older] }); await new Promise((resolve) => setTimeout(resolve, 20)); });
  expect(screen.getByRole("button", { name: "Notifications", hidden: true })).toBeInTheDocument();
});
