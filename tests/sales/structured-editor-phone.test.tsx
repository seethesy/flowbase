import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { baseProposalContent, plainBeoContent } from "../../shared/document-template";
import { DetailDrawer, ErrorText } from "../../src/components/shared";
import { EditorCard, PhoneRow, SheetActions } from "../../src/features/sales/structured-editor/editor-chrome";
import { SectionFolds } from "../../src/features/sales/structured-editor/section-folds";
import { blankCustomSection, proposalChips } from "../../src/features/sales/structured-editor/structured-editor";
import { beoChips } from "../../src/features/beo/structured-beo-editor";
import { beoEditorSections } from "../../shared/beo-document";
import { structuredDocumentSchema } from "../../shared/structured-document";

// The structured proposal and BEO editors on a phone. The
// section chips follow the template's order; a row's sheet rises from the
// bottom with a grip and its buttons; a row has "⋯" only while it can be
// edited. Synthetic names only.

const ID = "00000000-0000-4000-8000-000000000001";

describe("the phone's section chips", () => {
  it("are Details, Team, Catering, Drinks, Staffing, Rentals, then each custom section by its name", () => {
    const extras = { ...blankCustomSection(), id: "extras", title: "Synthetic extras" };
    const untitled = { ...blankCustomSection(), id: "blank", title: "" };
    const chips = proposalChips(baseProposalContent().blocks, [extras, untitled]);
    expect(chips.map((chip) => chip.id)).toEqual([
      "block-fields", "block-team", "block-catering", "block-drinks", "block-staffing", "block-rentals", "custom-extras", "custom-blank",
    ]);
    render(<ol>{chips.map((chip) => <li key={chip.id}>{chip.label}</li>)}</ol>);
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Details", "Team", "Catering", "Drinks", "Staffing", "Rentals", "Synthetic extras", "Untitled Section",
    ]);
  });
});

describe("the BEO's section chips on a phone", () => {
  it("are Summary, Food, Drinks, Staff, Setup, Schedule, Photos, then each custom section by its name", () => {
    const parking = { ...blankCustomSection(), id: "parking", title: "Synthetic parking note" };
    const document = structuredDocumentSchema.parse({ documentType: "beo", templateId: ID, templateVersionId: ID, templateVersion: 1, beo: {} });
    const chips = beoChips(beoEditorSections(plainBeoContent().blocks, document), [parking]);
    expect(chips.map((chip) => chip.id)).toEqual([
      "beo-summary", "beo-menu", "beo-drinks", "beo-staff", "beo-setup", "beo-timeline", "beo-photos", "custom-parking",
    ]);
    render(<ol>{chips.map((chip) => <li key={chip.id}>{chip.label}</li>)}</ol>);
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Summary", "Food", "Drinks", "Staff", "Setup", "Schedule", "Photos", "Synthetic parking note",
    ]);
  });
});

describe("a row's sheet on a phone", () => {
  it("rises from the bottom with a grip in place of ✕, and Esc closes it", () => {
    const onClose = vi.fn();
    render(<DetailDrawer open sheet="bottom" onClose={onClose} title="Synthetic sliders" footer={<button type="button">Done</button>}>{null}</DetailDrawer>);
    const sheet = screen.getByRole("dialog", { name: "Synthetic sliders" });
    expect(sheet.className).toContain("drawer-sheet drawer-sheet--bottom");
    expect(sheet.querySelector(".drawer-sheet-grip")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Close Dialog" })).toBeNull();
    fireEvent.keyDown(sheet, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("a full sheet takes the whole screen and keeps its ✕", () => {
    render(<DetailDrawer open sheet="full" onClose={() => undefined} title="Add a Dish From the Recipe Book">{null}</DetailDrawer>);
    expect(screen.getByRole("dialog").className).toContain("drawer-sheet--full");
    expect(screen.getByRole("button", { name: "Close Dialog" })).toBeTruthy();
  });

  it("offers Move up, Move down, Remove and Done; the first can't move up and the last can't move down", () => {
    const onMove = vi.fn();
    const { rerender } = render(<SheetActions move={{ index: 0, count: 2, onMove }} onRemove={() => undefined} onDone={() => undefined} />);
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Move Up", "Move Down", "Remove", "Done"]);
    expect((screen.getByRole("button", { name: "Move Up" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Move Down" }));
    expect(onMove).toHaveBeenCalledWith(1);
    rerender(<SheetActions move={{ index: 1, count: 2, onMove }} onRemove={() => undefined} onDone={() => undefined} />);
    expect((screen.getByRole("button", { name: "Move Down" }) as HTMLButtonElement).disabled).toBe(true);
    rerender(<SheetActions onDone={() => undefined} />);
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Done"]);
  });

  it("a row has its ⋯ only while it can be edited", () => {
    const { rerender } = render(<ol><PhoneRow name="Synthetic sliders" label="Synthetic sliders" end="Appetizers" onOpen={() => undefined} /></ol>);
    expect(screen.getByRole("button", { name: "More for Synthetic sliders" })).toBeTruthy();
    rerender(<ol><PhoneRow name="Synthetic sliders" label="Synthetic sliders" end="Appetizers" /></ol>);
    expect(screen.queryByRole("button", { name: "More for Synthetic sliders" })).toBeNull();
  });
});

describe("the sections on a phone", () => {
  const sections = (error = "") => (
    <SectionFolds page="synthetic.editor" sections={["header", "menu", "staff"]} chips={[{ id: "menu" }, { id: "staff" }]}>
      <EditorCard id="header" kind="locked" label="Header" title="Header">House rules</EditorCard>
      <EditorCard id="menu" kind="fields" label="Menu" title="Menu" aside="12 dishes">Sliders</EditorCard>
      <EditorCard id="staff" kind="fields" label="Staff" title="Staff"><ErrorText message={error} />Servers</EditorCard>
    </SectionFolds>
  );
  const names = (expanded: boolean) => screen.queryAllByRole("button", { expanded }).map((button) => button.textContent);

  it("starts with the first section that has a chip open, its chips on top right with it", () => {
    render(sections());
    expect(names(true)).toEqual(["Menu"]);
    expect(screen.getByText("12 dishes")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Staff" }));
    expect(names(true)).toEqual(["Staff"]);
    expect(names(false)).toEqual(["Header", "Menu"]);
    expect(screen.getByText("12 dishes")).not.toBeVisible();
  });

  it("an error inside a folded section opens it and leaves the open one as it was", () => {
    const { rerender } = render(sections());
    rerender(sections("Synthetic: not saved."));
    expect(names(true)).toEqual(["Menu", "Staff"]);
    expect(screen.getByRole("alert")).toBeVisible();
  });

  it("don't fold outside the phone layout", () => {
    render(<EditorCard id="menu" kind="fields" label="Menu" title="Menu">Sliders</EditorCard>);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("Sliders")).toBeVisible();
  });
});
