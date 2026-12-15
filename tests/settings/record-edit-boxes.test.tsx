import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import type { BoxGrid } from "../../shared/layout";
import { newRow } from "../../shared/page-grid";
import { recordFieldEditor, RecordEditing, registryInput } from "../../src/app/live-edit/record-editing";
import { BoxesView, FieldEditorContext } from "../../src/components/layout-boxes";
import { TestAuth } from "../auth-provider";

// In a record's Edit mode each shown field box becomes its input in
// the box where it shows; a field not shown has no input; a read-only field
// shows its value; list cards never turn into inputs.

const card: BoxGrid = {
  grid: { rows: [newRow([5000, 5000], 600), newRow([5000, 5000], 600)] },
  boxes: [
    { id: "field-1", kind: "field", field: "name", x: 0, y: 0, w: 1, h: 1 },
    { id: "field-2", kind: "field", field: "guestCount", x: 1, y: 0, w: 1, h: 1 },
    { id: "field-3", kind: "field", field: "status", x: 0, y: 1, w: 1, h: 1 },
  ],
};
const row = { id: "l1", name: "Synthetic Gala", guestCount: 80, status: "inquiry", eventName: "Gala" };

function Page({ other }: { other?: BoxGrid }) {
  const [draft, setDraft] = useState<Record<string, unknown>>({ name: "Synthetic Gala", guestCount: "80", eventName: "Gala" });
  const set = (field: string, value: unknown) => setDraft((current) => ({ ...current, [field]: value }));
  const editor = recordFieldEditor({
    source: "leads",
    inputs: {
      guestCount: <input aria-label="Guests" type="number" value={String(draft.guestCount)} onChange={(event) => set("guestCount", event.target.value)} />,
      status: null,
    },
    draft,
    set,
  });
  return (
    <RecordEditing source="leads" editor={editor}>
      <div data-testid="facts"><BoxesView boxes={card} source="leads" row={row} /></div>
      {other && <div data-testid="other"><BoxesView boxes={other} source="leads" row={row} /></div>}
      <FieldEditorContext.Provider value={null}>
        <div data-testid="list"><BoxesView boxes={card} source="leads" row={row} /></div>
      </FieldEditorContext.Provider>
      <output data-testid="draft">{JSON.stringify(draft)}</output>
    </RecordEditing>
  );
}

const mount = (other?: BoxGrid) =>
  render(<TestAuth role="admin"><MemoryRouter><Page other={other} /></MemoryRouter></TestAuth>);

describe("record Edit mode in field boxes", () => {
  it("turns each shown field into its input in its box; a read-only one keeps its value", () => {
    mount();
    const facts = screen.getByTestId("facts");
    expect(facts.querySelector('[data-box-id="field-1"] input')).not.toBeNull();
    expect(facts.querySelector('[data-box-id="field-2"] input[aria-label="Guests"]')).not.toBeNull();
    // Status changes in the page's own control: its value, no input.
    expect(facts.querySelector('[data-box-id="field-3"] input, [data-box-id="field-3"] button')).toBeNull();
    // A field no box shows has no input anywhere.
    expect(screen.queryByRole("textbox", { name: "Event" })).toBeNull();
  });

  it("edits one draft from every box that shows the field, and never in a list card", () => {
    mount({ grid: { rows: [newRow([10000], 600)] }, boxes: [{ id: "field-1", kind: "field", field: "guestCount", x: 0, y: 0, w: 1, h: 1 }] });
    const inputs = screen.getAllByRole("spinbutton", { name: "Guests" });
    expect(inputs).toHaveLength(2);
    fireEvent.change(inputs[1], { target: { value: "120" } });
    expect((screen.getAllByRole("spinbutton", { name: "Guests" })[0] as HTMLInputElement).value).toBe("120");
    expect(screen.getByTestId("draft").textContent).toContain('"guestCount":"120"');
    expect(screen.getByTestId("list").querySelector("input")).toBeNull();
  });

  it("builds an input from the registry type for an editable field the page didn't supply", () => {
    const changes: unknown[] = [];
    render(<>{registryInput("leads", "eventDate", "2026-12-01", (value) => changes.push(value))}</>);
    const input = screen.getByLabelText("Event date") as HTMLInputElement;
    expect(input.type).toBe("date");
    fireEvent.change(input, { target: { value: "2026-12-02" } });
    expect(changes).toEqual(["2026-12-02"]);
    // Not in the registry: nothing.
    expect(registryInput("leads", "nope", "", () => {})).toBeNull();
  });
});
