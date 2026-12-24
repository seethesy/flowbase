import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { T } from "../../src/app/copy";
import { PageHeader } from "../../src/app/live-edit/page-header";
import { Button } from "../../src/components/shared";
import { moreItemsInOrder, RecordHeaderActions, type MoreItem } from "../../src/components/shared/record-header";

// The record page header rule: main action, Edit, the other page's link,
// Documents, More; More lists navigation, Cards, tools, then the destructive action last.
const item = (id: string, kind?: MoreItem["kind"]): MoreItem => ({ id, kind, label: id, text: id, onSelect: vi.fn() });

describe("the record header's More order", () => {
  it("lists navigation, Cards, tools, then Archive or Delete last, keeping the page's order within each", () => {
    const order = moreItemsInOrder([
      item("archive", "destructive"), item("cards", "cards"), item("email"), false, item("operations", "navigate"),
      null, item("print"), item("photos", "navigate"),
    ]).map((each) => each.id);
    expect(order).toEqual(["operations", "photos", "cards", "email", "print", "archive"]);
  });

  it("keeps Restore in Archive's place, after Cards", () => {
    expect(moreItemsInOrder([item("restore", "restore"), item("cards", "cards"), item("open", "navigate")]).map((each) => each.id))
      .toEqual(["open", "cards", "restore"]);
  });
});

function header(props: Parameters<typeof RecordHeaderActions>[0]) {
  return render(<PageHeader title="Synthetic record" titleAside={<span className="status-pill">Active</span>}>
    <RecordHeaderActions {...props} />
  </PageHeader>);
}
const actions = () => [...document.querySelectorAll("[data-header-action]")].map((node) => node.getAttribute("data-header-action"));

describe("the record header's buttons", () => {
  it("shows the main action, Edit, the other page, Documents and More in that order, each a layout item", () => {
    header({
      more: [item("archive", "destructive")],
      documents: <Button variant="outline">Documents</Button>,
      page: <Button variant="outline"><T id="test.record-header.operations">Operations</T></Button>,
      edit: <Button variant="outline"><T id="shared.record-edit.edit">Edit</T></Button>,
      main: <Button><T id="test.record-header.mark-paid">Mark Paid</T></Button>,
    });
    expect(actions()).toEqual(["test.record-header.mark-paid", "shared.record-edit.edit", "test.record-header.operations", "events.docs.menu", "record-header.more"]);
    // The status sits beside the title and isn't a button of the row.
    expect(document.querySelector(".record-title-line .status-pill")?.textContent).toBe("Active");
  });

  it("shows no More button when nothing is left for it", () => {
    header({ more: [false, null], edit: <Button><T id="shared.record-edit.edit">Edit</T></Button> });
    expect(screen.queryByRole("combobox", { name: "More" })).toBeNull();
    expect(actions()).toEqual(["shared.record-edit.edit"]);
  });

  it("shows no buttons at all for a page with none (an SOP)", () => {
    header({});
    expect(actions()).toEqual([]);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("opens More with the destructive item last, in red, and runs the chosen item", () => {
    const archive = item("archive", "destructive");
    const message = item("message");
    header({ more: [archive, message, item("open", "navigate")] });
    fireEvent.click(screen.getByRole("combobox", { name: "More" }));
    const options = within(screen.getByRole("listbox", { name: "More" })).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual(["open", "message", "archive"]);
    expect(options[2]).toHaveClass("fb-select-option--danger");
    expect(options[1]).not.toHaveClass("fb-select-option--danger");
    fireEvent.click(options[2]);
    expect(archive.onSelect).toHaveBeenCalledOnce();
    expect(message.onSelect).not.toHaveBeenCalled();
  });

  it("lists a greyed-out item with why as its tooltip", () => {
    header({ more: [{ ...item("send"), disabled: true, hint: "Sending isn't connected yet." }] });
    fireEvent.click(screen.getByRole("combobox", { name: "More" }));
    const send = screen.getByRole("option", { name: "send" });
    expect(send).toHaveAttribute("aria-disabled", "true");
    expect(send).toHaveAttribute("title", "Sending isn't connected yet.");
  });
});
