import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { UnsavedLeaveGuard } from "../../src/components/shared";
import { ConfirmHost } from "../../src/components/shared/dialog";
import { TestAuth } from "../auth-provider";

// Leaving a page that holds more than one unsaved thing: a form in Edit mode
// and a note beside it that saves by itself.

const show = (guards: { dirty: boolean; message?: string; save?: () => Promise<boolean> }[]) => {
  const router = createMemoryRouter([
    { path: "/", element: guards.map((guard, index) => <UnsavedLeaveGuard key={index} {...guard} />) },
    { path: "/next", element: <p>Next page</p> },
  ]);
  render(<TestAuth><RouterProvider router={router} /><ConfirmHost /></TestAuth>);
  act(() => void router.navigate("/next"));
  return router;
};

it("saves what saves by itself and goes on without asking", async () => {
  const save = vi.fn(async () => true);
  show([{ dirty: false }, { dirty: true, message: "The note isn't saved. Leave anyway?", save }]);
  expect(await screen.findByText("Next page")).toBeInTheDocument();
  expect(save).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

it("asks once for a form and a note, whichever is on the page last, and Stay keeps both", async () => {
  const user = userEvent.setup();
  const save = vi.fn(async () => true);
  const router = show([{ dirty: true }, { dirty: true, message: "The note isn't saved. Leave anyway?", save }]);
  const ask = await screen.findByRole("alertdialog", { name: "Discard your unsaved changes?" });
  expect(save).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole("button", { name: /keep editing|stay|cancel/i }));
  await waitFor(() => expect(ask).not.toBeInTheDocument());
  expect(router.state.location.pathname).toBe("/");
});

it("asks in the note's own words when only its save didn't go through", async () => {
  const user = userEvent.setup();
  show([{ dirty: true, message: "The note isn't saved. Leave anyway?", save: async () => false }, { dirty: false }]);
  await screen.findByRole("alertdialog", { name: "The note isn't saved. Leave anyway?" });
  await user.click(screen.getByRole("button", { name: "Leave" }));
  expect(await screen.findByText("Next page")).toBeInTheDocument();
});
