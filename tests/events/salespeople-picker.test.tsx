import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryClient } from "../../src/app/queryClient";

// The Salespeople picker opens its list on focus or click, drawn inside the
// dialog around it (so it sits above the dialog), filters as you type, and
// says so when nobody can be a salesperson.
type Owner = { id: string; name: string; role: string };
let owners: Owner[] = [];
vi.mock("../../src/services/leads", () => ({ leadsApi: { owners: () => Promise.resolve(owners) } }));
vi.mock("../../src/services/staff", () => ({ staffApi: { list: () => Promise.resolve([]) } }));
const { SalespeoplePicker } = await import("../../src/features/events/event-salesperson");
const { Dialog } = await import("../../src/components/shared/dialog");
const { InfoItem } = await import("../../src/components/shared/record-edit");

const mara = { id: "a1000000-0000-4000-8000-000000000001", name: "Mara Quinn", role: "salesperson" };
const sam = { id: "a1000000-0000-4000-8000-000000000002", name: "Sam Ito", role: "sales_manager" };

async function openPicker(onChange = vi.fn()) {
  render(
    <Dialog open onClose={() => {}} size="md" title="New Event">
      <SalespeoplePicker value={[]} onChange={onChange} />
    </Dialog>,
  );
  const dialog = screen.getByRole("dialog", { name: "New Event" });
  const search = within(dialog).getByRole("combobox", { name: "Salespeople" });
  await act(async () => { fireEvent.focus(search); });
  return { dialog, search, onChange };
}

beforeEach(() => queryClient.clear());
afterEach(cleanup);

describe("Salespeople picker", () => {
  it("lists everyone who can be a salesperson on focus, inside the dialog", async () => {
    owners = [mara, sam];
    const { dialog } = await openPicker();
    const list = await within(dialog).findByRole("listbox", { name: "Salespeople" });
    expect(within(list).getAllByRole("option").map((option) => option.textContent)).toEqual(["MQMara Quinn", "SISam Ito"]);
    expect(list.closest(".salespeople-popover")?.parentElement).toBe(dialog);
  });

  it("narrows the list as you type and Enter picks the highlighted person", async () => {
    owners = [mara, sam];
    const { dialog, search, onChange } = await openPicker();
    await within(dialog).findByRole("option", { name: /Sam Ito/ });
    fireEvent.change(search, { target: { value: "ma" } });
    expect(within(dialog).getAllByRole("option").map((option) => option.textContent)).toEqual(["MQMara Quinn"]);
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith([mara.id]);
  });

  it("says nobody can be a salesperson yet when the list is empty", async () => {
    owners = [];
    const { dialog } = await openPicker();
    expect(await within(dialog).findByText("No one can be a salesperson yet.")).toBeVisible();
  });

  it("takes nobody off for a click on the field's words or on a name", async () => {
    owners = [mara, sam];
    const onChange = vi.fn();
    render(
      <InfoItem label="Salespeople" group editing input={<SalespeoplePicker value={[mara.id, sam.id]} onChange={onChange} />}>
        Mara Quinn
      </InfoItem>,
    );
    fireEvent.click(await screen.findByText("Mara Quinn"));
    fireEvent.click(screen.getByText("Salespeople"));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Remove Mara Quinn" }));
    expect(onChange).toHaveBeenCalledWith([sam.id]);
  });
});
