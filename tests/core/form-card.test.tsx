import { readFileSync } from "node:fs";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DetailDrawer, FormDrawer } from "../../src/components/shared";
import { ConfirmHost } from "../../src/components/shared/dialog";

// Every Add, New and Edit form is a centered card; record previews
// stay side drawers. A card that was typed in asks before Esc, ✕ or the dimmed
// page close it.

const source = (file: string) => readFileSync(file, "utf8");

function form(props: Partial<Parameters<typeof FormDrawer>[0]> = {}) {
  const onClose = vi.fn();
  const onSubmit = vi.fn();
  render(<>
    <ConfirmHost />
    <FormDrawer onClose={onClose} title="New lead" onSubmit={onSubmit} saveLabel="Save lead" cancelLabel="Cancel" {...props}>
      <input aria-label="Name" />
    </FormDrawer>
  </>);
  return { onClose, onSubmit, card: screen.getByRole("dialog", { name: "New lead" }) };
}

describe("forms as centered cards", () => {
  it("draws a form as a centered card, 560px by default, 760px wide, 960px for imports", () => {
    const { card } = form();
    expect(card.className).toContain("form-card form-card-md");
    const css = source("src/styles/globals.css");
    expect(css).toMatch(/\.form-card \{[^}]*inset: 0;[^}]*margin: auto;[^}]*max-height: 90vh;/);
    // No transform: it would trap the dropdown lists portaled into the card.
    expect(css).not.toMatch(/\.form-card \{[^}]*transform/);
    expect(css).toMatch(/\.form-card-md \{ --form-card-width: 560px; \}/);
    expect(css).toMatch(/\.form-card-lg \{ --form-card-width: 760px; \}/);
    expect(css).toMatch(/\.form-card-xl \{ --form-card-width: 960px; \}/);
    // The whole screen at phone width, footer still pinned at the bottom.
    expect(css).toMatch(/@media \(max-width: 640px\) \{\s*\.form-card \{[^}]*width: 100%;\s*height: 100%;/);
  });

  it("sizes wide forms lg and import forms xl", () => {
    render(<FormDrawer wide onClose={() => {}} title="Wide" onSubmit={() => {}} saveLabel="Save" cancelLabel="Cancel"><span /></FormDrawer>);
    expect(screen.getByRole("dialog", { name: "Wide" }).className).toContain("form-card-lg");
    expect(source("src/features/beo/import-beo.tsx")).not.toMatch(/\bwide\b/);
    expect(source("src/features/settings/file-imports.tsx")).toMatch(/<FormDrawer size="xl"/);
  });

  it("keeps a record preview a side drawer", () => {
    render(<DetailDrawer open onClose={() => {}} title="Lead preview"><p>Details</p></DetailDrawer>);
    const drawer = screen.getByRole("dialog", { name: "Lead preview" });
    expect(drawer.className).not.toContain("form-card");
    expect(drawer.className).toContain("drawer");
  });

  it("closes at once on Esc when nothing was typed", () => {
    const { card, onClose } = form();
    fireEvent.keyDown(card, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("asks before Esc closes a card that was typed in; Keep editing keeps it", async () => {
    const { card, onClose } = form();
    fireEvent.input(within(card).getByLabelText("Name"), { target: { value: "Gala" } });
    fireEvent.keyDown(card, { key: "Escape" });
    const ask = await screen.findByRole("alertdialog", { name: "Discard your unsaved changes?" });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(within(ask).getByRole("button", { name: "Keep Editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
  });

  it("asks before ✕ closes a typed card; Discard closes it", async () => {
    const { card, onClose } = form();
    fireEvent.change(within(card).getByLabelText("Name"), { target: { value: "Gala" } });
    fireEvent.click(within(card).getByRole("button", { name: "Close Dialog" }));
    const ask = await screen.findByRole("alertdialog", { name: "Discard your unsaved changes?" });
    await act(async () => { fireEvent.click(within(ask).getByRole("button", { name: "Discard" })); });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("goes by what the screen says it holds, when it says so, and not by typing", async () => {
    const onClose = vi.fn();
    const card = (holdsWork: boolean) => <><DetailDrawer card="lg" open holdsWork={holdsWork} onClose={onClose} title="Pick"><input aria-label="Search" /></DetailDrawer><ConfirmHost /></>;
    const { rerender } = render(card(true));
    const dialog = screen.getByRole("dialog", { name: "Pick" });
    fireEvent.keyDown(dialog, { key: "Escape" });
    fireEvent.click(within(await screen.findByRole("alertdialog", { name: "Discard your unsaved changes?" })).getByRole("button", { name: "Keep Editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    rerender(card(false));
    fireEvent.input(within(dialog).getByLabelText("Search"), { target: { value: "foil" } });
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes at once on Cancel, and after a Save without asking", () => {
    const { card, onClose, onSubmit } = form();
    fireEvent.input(within(card).getByLabelText("Name"), { target: { value: "Gala" } });
    fireEvent.click(within(card).getByRole("button", { name: "Save lead" }));
    expect(onSubmit).toHaveBeenCalled();
    fireEvent.keyDown(card, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("asks again when the Save failed", async () => {
    const onClose = vi.fn();
    const view = (error?: string) => <>
      <ConfirmHost />
      <FormDrawer onClose={onClose} title="New lead" onSubmit={() => {}} error={error} saveLabel="Save lead" cancelLabel="Cancel">
        <input aria-label="Name" />
      </FormDrawer>
    </>;
    const { rerender } = render(view());
    const card = screen.getByRole("dialog", { name: "New lead" });
    fireEvent.input(within(card).getByLabelText("Name"), { target: { value: "Gala" } });
    fireEvent.click(within(card).getByRole("button", { name: "Save lead" }));
    rerender(view("Enter the lead's email."));
    fireEvent.keyDown(card, { key: "Escape" });
    await screen.findByRole("alertdialog", { name: "Discard your unsaved changes?" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("makes every form that isn't a FormDrawer a card too", () => {
    for (const file of [
      "src/features/inventory/order-lists.tsx",
      "src/features/documents/documents.tsx",
      "src/features/documents/photos.tsx",
      "src/app/role-manager.tsx",
    ]) expect(source(file), file).toMatch(/<DetailDrawer\s+card="(md|lg|xl)"/);
  });
});
