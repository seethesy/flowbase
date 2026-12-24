import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { ConfirmHost, confirmDialog, Dialog } from "../../src/components/shared/dialog";
import { ConfirmationDialog, showToast, ToastHost } from "../../src/components/shared";

// One centered dialog for the whole app.

afterEach(cleanup);

function Opener() {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" onClick={() => setOpen(true)}>Open</button>
    <Dialog open={open} onClose={() => setOpen(false)} size="md" title="Move to Closing?" actions={<button type="button" onClick={() => setOpen(false)}>Done</button>}>
      <input aria-label="First" />
      <input aria-label="Second" />
    </Dialog>
  </>;
}

describe("Dialog", () => {
  it("is centered in a portal over a scrim, sized md, and gives focus back to its opener", async () => {
    render(<Opener />);
    const opener = screen.getByRole("button", { name: "Open" });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole("dialog", { name: "Move to Closing?" });
    expect(dialog).toHaveClass("app-dialog", "app-dialog-md");
    expect(dialog.closest("#root, [data-testid]")).toBeNull();
    expect(document.querySelector(".app-dialog-scrim")).not.toBeNull();
    expect(dialog.querySelector(".app-dialog-body")).not.toBeNull();
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(opener);
  });

  it("stays open while a toast over the page is pressed, and has its controls beside the title without naming them", async () => {
    const undo = vi.fn();
    render(<><Dialog open onClose={() => {}} title="Tasks" aside={<button type="button">Close</button>}>Body</Dialog><ToastHost /></>);
    const dialog = await screen.findByRole("dialog", { name: "Tasks" });
    expect(screen.getByRole("button", { name: "Close" }).closest(".app-dialog-aside")).not.toBeNull();
    // The stylesheet, which lets a toast take presses over a dialog, isn't loaded here.
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    act(() => showToast({ lead: "Task deleted", undo }));
    await user.click(screen.getByText("Undo"));
    expect(undo).toHaveBeenCalledOnce();
    expect(dialog).toBeInTheDocument();
  });

  it("draws ConfirmationDialog centered, not as a drawer", async () => {
    render(<ConfirmationDialog open onClose={() => {}} onConfirm={() => {}} title="Delete Card?">Gone for good.</ConfirmationDialog>);
    const dialog = await screen.findByRole("dialog", { name: "Delete Card?" });
    expect(dialog).toHaveClass("app-dialog");
    expect(dialog).not.toHaveClass("drawer");
  });
});

describe("confirmDialog", () => {
  it("resolves true for the confirm button and false for Cancel or Esc", async () => {
    render(<ConfirmHost />);
    let answer!: Promise<boolean>;
    act(() => {
      answer = confirmDialog({ title: "Archive Gala package?", confirmLabel: "Archive", tone: "danger" });
    });
    const dialog = await screen.findByRole("alertdialog", { name: "Archive Gala package?" });
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    await expect(answer).resolves.toBe(true);
    await waitFor(() => expect(dialog).not.toBeInTheDocument());

    act(() => {
      answer = confirmDialog({ title: "Delete this document?" });
    });
    fireEvent.click(within(await screen.findByRole("alertdialog", { name: "Delete this document?" })).getByRole("button", { name: "Cancel" }));
    await expect(answer).resolves.toBe(false);

    act(() => {
      answer = confirmDialog({ title: "Notify Sam?" });
    });
    fireEvent.keyDown(await screen.findByRole("alertdialog", { name: "Notify Sam?" }), { key: "Escape" });
    await expect(answer).resolves.toBe(false);
  });

  it("asks one question at a time, in order", async () => {
    render(<ConfirmHost />);
    let first!: Promise<boolean>;
    let second!: Promise<boolean>;
    act(() => {
      first = confirmDialog({ title: "First?" });
      second = confirmDialog({ title: "Second?" });
    });
    const shown = await screen.findByRole("alertdialog", { name: "First?" });
    expect(screen.queryByRole("alertdialog", { name: "Second?" })).toBeNull();
    fireEvent.click(within(shown).getByRole("button", { name: "Confirm" }));
    await expect(first).resolves.toBe(true);
    fireEvent.click(within(await screen.findByRole("alertdialog", { name: "Second?" })).getByRole("button", { name: "Cancel" }));
    await expect(second).resolves.toBe(false);
  });
});

describe("no confirm() left in src", () => {
  it("has no window.confirm( or confirm( call", () => {
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? files(join(dir, entry.name)) : /\.(ts|tsx)$/.test(entry.name) ? [join(dir, entry.name)] : []);
    const hits = files("src").filter((file) => /(^|[^\w.])confirm\(|window\.confirm\(/.test(readFileSync(file, "utf8")));
    expect(hits).toEqual([]);
  });
});

describe("dialogs and the pop-ups inside them", () => {
  // A dropdown list, the Salespeople list and an ⓘ hint inside a dialog are
  // drawn in the dialog with position: fixed. A transform on the dialog would
  // make it their containing block and put them far from their control.
  it("centres the dialog and the form card without a transform", () => {
    const css = readFileSync("src/styles/globals.css", "utf8");
    for (const selector of [".app-dialog", ".form-card"]) {
      const rule = css.match(new RegExp(`\\n\\${selector} \\{([^}]*)\\}`))?.[1];
      expect(rule, selector).toBeDefined();
      expect(rule, selector).not.toMatch(/transform/);
      expect(rule, selector).toMatch(/inset: 0;[\s\S]*margin: auto;/);
    }
  });
});
