import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AddFormScope, FormDrawer, FormField, PickedBubble, RequiredStatus, useRequiredFields } from "../../src/components/shared";
import { placeHint } from "../../src/components/shared/add-form";
import { MemoryRouter } from "react-router-dom";

// The shared add-form pieces: hints behind ⓘ only inside an add form,
// nothing red before the first press, a chosen record as a bubble with ×.

describe("hints in add forms", () => {
  it("shows an add form's hint from an ⓘ beside the label, as its description", () => {
    render(<AddFormScope><FormField label="Notes" hint="Only your team sees these."><input /></FormField></AddFormScope>);
    const tip = screen.getByRole("button", { name: "About Notes" });
    expect(tip).toHaveAccessibleDescription("Only your team sees these.");
    // The label still names the field alone, and no hint text sits under it.
    expect(screen.getByRole("textbox", { name: "Notes" })).toBeInTheDocument();
    expect(document.querySelector(".form-field small")).toBeNull();
  });

  it("opens the tip on focus and closes it with Escape, which leaves the form open", () => {
    const close = vi.fn();
    render(
      <FormDrawer add onClose={close} title="New thing" description="A line under the title" onSubmit={() => {}} saveLabel="Create thing" cancelLabel="Cancel">
        <FormField label="Name" hint="What staff call it."><input /></FormField>
      </FormDrawer>,
    );
    const dialog = screen.getByRole("dialog", { name: "New thing" });
    // An add form shows no line under its title.
    expect(within(dialog).queryByText("A line under the title")).toBeNull();
    const tip = within(dialog).getByRole("button", { name: "About Name" });
    expect(within(dialog).getByRole("tooltip", { hidden: true })).not.toHaveAttribute("data-open");
    fireEvent.focus(tip);
    // The open tip is drawn in the dialog, so its scrolling body can't clip it.
    const open = within(dialog).getByRole("tooltip");
    expect(open).toHaveAttribute("data-open");
    expect(open.parentElement).toBe(dialog);
    expect(tip).toHaveAttribute("aria-describedby", open.id);
    fireEvent.keyDown(tip, { key: "Escape" });
    expect(within(dialog).getByRole("tooltip", { hidden: true })).not.toHaveAttribute("data-open");
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "New thing" })).toBeInTheDocument();
  });

  it("keeps a hint as text under the field outside an add form", () => {
    render(<FormField label="Notes" hint="Only your team sees these."><input /></FormField>);
    expect(screen.queryByRole("button", { name: "About Notes" })).toBeNull();
    expect(screen.getByText("Only your team sees these.").tagName).toBe("SMALL");
  });
});

describe("where a hint opens", () => {
  const viewport = { width: 390, height: 844 };
  const size = { width: 280, height: 90 };
  it("opens under its ⓘ when there is room", () => {
    expect(placeHint({ top: 100, bottom: 116, left: 40 }, size, viewport)).toEqual({ left: 32, top: 122 });
  });
  it("opens above its ⓘ near the bottom of the window", () => {
    expect(placeHint({ top: 780, bottom: 796, left: 40 }, size, viewport)).toEqual({ left: 32, top: 684 });
  });
  it("stays inside the window at the right edge", () => {
    expect(placeHint({ top: 100, bottom: 116, left: 370 }, size, viewport).left).toBe(390 - 8 - 280);
  });
});

describe("required fields", () => {
  function Probe({ title }: { title: string }) {
    const required = useRequiredFields({ title: Boolean(title) });
    return <>
      <button type="button" onClick={() => required.attempt()}>Create</button>
      <span data-testid="shows">{String(required.shows("title"))}</span>
      <RequiredStatus missing={required.missing.length} tried={required.tried} />
    </>;
  }

  it("marks nothing before the first press, then the missing field and the count", () => {
    const { rerender } = render(<Probe title="" />);
    expect(screen.getByTestId("shows").textContent).toBe("false");
    expect(screen.queryByText(/required field/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(screen.getByTestId("shows").textContent).toBe("true");
    expect(screen.getByText("Fill in 1 required field")).toBeInTheDocument();
    rerender(<Probe title="Call the venue" />);
    expect(screen.getByText("Required fields filled")).toBeInTheDocument();
  });
});

describe("picked bubbles", () => {
  it("shows a chosen record as a bubble that doesn't open the page, and × clears it", () => {
    const remove = vi.fn();
    render(<MemoryRouter><PickedBubble kind="client" id="c1" onRemove={remove}>Juniper & Co.</PickedBubble></MemoryRouter>);
    expect(screen.queryByRole("link")).toBeNull();
    expect(document.querySelector(".record-bubble")?.textContent).toBe("Juniper & Co.");
    fireEvent.click(screen.getByRole("button", { name: "Remove Juniper & Co." }));
    expect(remove).toHaveBeenCalledTimes(1);
  });
});

describe("a note beside the title", () => {
  it("puts the form's note behind an ⓘ beside the title, and the dialog keeps the title as its name", () => {
    render(
      <FormDrawer add onClose={() => {}} title="New helper" titleHint="They never sign in." onSubmit={() => {}} saveLabel="Create helper" cancelLabel="Cancel">
        <FormField label="Name"><input /></FormField>
      </FormDrawer>,
    );
    const dialog = screen.getByRole("dialog", { name: "New helper" });
    const tip = within(dialog).getByRole("button", { name: "About New helper" });
    expect(tip).toHaveAccessibleDescription("They never sign in.");
    expect(tip.closest(".drawer-title")?.querySelector("h2")?.textContent).toBe("New helper");
  });
});
