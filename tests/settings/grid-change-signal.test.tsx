import { useState } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EditorProvider, useEditor, useRegisterGrid, type GridHandle } from "../../src/app/live-edit/editor-context";

// The editor's panels (Page defaults) read a page's grid through its
// registered handle and redraw when the grid says its contents changed. That
// signal must land in the same update as the change: when it waited for a
// later task, a controlled checkbox in the panel flipped back unticked right
// after the click (grid-tab-batch.spec.ts "Body text bold" failed in CI).
type Doc = { grid: { rows: [] }; blocks: []; bold: boolean };

function Page() {
  const [doc, setDoc] = useState<Doc>({ grid: { rows: [] }, blocks: [], bold: false });
  useRegisterGrid({ key: "page", label: "Page", main: true, doc, commit: (next: GridHandle["doc"]) => setDoc(next as unknown as Doc), page: { placing: false } } as unknown as GridHandle);
  return null;
}

// A panel that, like the top bar's, re-renders only from the editor context.
function Panel() {
  const grid = useEditor()?.grids.find((each) => each.main);
  if (!grid) return null;
  const doc = grid.doc as unknown as Doc;
  return <input type="checkbox" aria-label="Body text bold" checked={doc.bold} onChange={(event) => grid.commit({ ...doc, bold: event.target.checked } as unknown as GridHandle["doc"])} />;
}

describe("grid change signal", () => {
  const actEnvironment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  let previous: boolean | undefined;
  beforeEach(() => {
    previous = actEnvironment.IS_REACT_ACT_ENVIRONMENT;
  });
  afterEach(() => {
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = previous;
  });

  it("a panel's controlled checkbox shows the change as soon as the click is handled", async () => {
    render(<EditorProvider><Panel /><Page /></EditorProvider>);
    const box = await screen.findByRole("checkbox", { name: "Body text bold" });
    // A real click, outside act(), as the browser delivers it.
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
    box.click();
    expect(box).toBeChecked();
    box.click();
    expect(box).not.toBeChecked();
    await waitFor(() => expect(box).not.toBeChecked());
  });
});
