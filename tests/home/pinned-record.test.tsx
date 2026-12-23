import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { queryClient } from "../../src/app/queryClient";
import { PinnedRecordSlot } from "../../src/features/home/pinned-record";
import { actionBarPinApi } from "../../src/services/action-bar-pin";
import type { PinnedRecord } from "../../shared/action-bar-pin";

vi.mock("../../src/services/action-bar-pin", () => ({
  actionBarPinApi: { get: vi.fn(), pin: vi.fn(), unpin: vi.fn() },
}));
const api = vi.mocked(actionBarPinApi);

const pinned: PinnedRecord = { name: "Garden gala", leadId: "lead-1", eventId: null, internal: false, proposalIds: [], rows: [] };

beforeEach(() => {
  queryClient.clear();
  vi.clearAllMocks();
});
afterEach(cleanup);

const mount = () => render(<MemoryRouter initialEntries={["/tasks/all"]}><PinnedRecordSlot /></MemoryRouter>);

it("stays unpinned when the menu's own load answers after Unpin", async () => {
  let answer: (pin: PinnedRecord) => void = () => {};
  api.get.mockResolvedValueOnce(pinned).mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
  api.unpin.mockResolvedValue(null);
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Pinned: Garden gala" }));
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Unpin" }));
  await screen.findByRole("button", { name: "Pin this lead or event" });
  answer(pinned);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen.getByRole("button", { name: "Pin this lead or event" })).toBeTruthy();
});

it("loads the pin again when changing it fails", async () => {
  api.get.mockResolvedValue(pinned);
  api.unpin.mockRejectedValue(new Error("Offline"));
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Pinned: Garden gala" }));
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Unpin" }));
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(3));
  expect(screen.getByRole("button", { name: "Pinned: Garden gala" })).toBeTruthy();
});
