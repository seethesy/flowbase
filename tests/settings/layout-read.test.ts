import { describe, expect, it } from "vitest";
import { emptyLayout, type LayoutDoc } from "../../shared/layout";
import { layoutAsRead } from "../../worker/records/settings/layout-read";

// A saved page layout is read against the cards the page has now: a card the
// page no longer has is left out, and the page opens with the rest.
const builtin = (id: string, y: number) => ({ kind: "builtin" as const, id, x: 0, y, w: 12, h: 4 });
const ids = (doc: LayoutDoc) => doc.blocks.map((block) => (block.kind === "builtin" ? block.id : block.kind));

describe("a saved layout that places a card the page no longer has", () => {
  it("opens the event page without the lead cards it placed, and keeps the Lead card", () => {
    const saved: LayoutDoc = {
      ...emptyLayout(),
      blocks: [builtin("event-details", 0), builtin("lead-contact", 4), builtin("lead-source", 8), builtin("lead", 12), builtin("client", 16)],
    };
    expect(ids(layoutAsRead("events.detail", saved))).toEqual(["event-details", "lead", "client"]);
  });

  it("opens the Operations page without its lead cards", () => {
    const saved: LayoutDoc = {
      ...emptyLayout(),
      blocks: [builtin("lead-duplicates", 0), builtin("lead-contact", 4), builtin("lead-source", 8), builtin("lead-assignment", 12), builtin("lead-notes", 16),
        builtin("lead-payload", 20), builtin("tasks", 24), builtin("lead", 28), builtin("history", 32)],
    };
    expect(ids(layoutAsRead("events.operations", saved))).toEqual(["tasks", "history"]);
  });
});
