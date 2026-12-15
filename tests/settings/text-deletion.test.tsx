import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cardTitle, layoutDocSaveSchema, type LayoutDoc } from "../../shared/layout";
import { changeDeletedItem, layoutItems } from "../../shared/layout-deletion";
import { CopyProvider, T } from "../../src/app/copy";
import { PageLayoutProvider, type PageLayout } from "../../src/app/live-edit/layout-context";
import { deletedTextName } from "../../src/app/live-edit/copy-editor";

// Any static wording on a page can be deleted (LayoutDoc.texts), new
// cards start with no heading, and the old "Heading" placeholders retire.

const deleted = { at: "2026-12-03T12:00:00.000Z", by: "admin", name: "“No tasks yet” in Tasks" };
const doc = (texts?: LayoutDoc["texts"]): LayoutDoc => ({
  version: 8,
  grid: { rows: [{ height: 270, cols: [10000], merges: [], stacks: [] }] },
  blocks: [{ kind: "builtin", id: "tasks", x: 0, y: 0, w: 1, h: 1 }],
  tables: {},
  fieldBoxes: {},
  ...(texts && { texts }),
});

describe("the texts schema", () => {
  it("keeps deleted wording by its wording key, and refuses a key that isn't one", () => {
    expect(layoutDocSaveSchema.safeParse(doc({ "tasks.list.empty": { deleted } })).success).toBe(true);
    expect(layoutDocSaveSchema.safeParse(doc({ "tasks.list.empty": { removed: true, style: { text: "#202c27" } } })).success).toBe(true);
    expect(layoutDocSaveSchema.safeParse(doc({ "Not a key": { deleted } })).success).toBe(false);
    expect(layoutDocSaveSchema.safeParse(doc({ "tasks.list.empty": { deleted, value: "x" } as never })).success).toBe(false);
  });

  it("lists deleted wording with Deleted items, restores it, and Delete forever keeps it gone", () => {
    const withText = doc({ "tasks.list.empty": { deleted } });
    const item = layoutItems(withText).find((entry) => entry.key === "text/tasks.list.empty");
    expect(item).toMatchObject({ kind: "Text", builtin: true, state: { deleted } });
    expect(changeDeletedItem(withText, "text/tasks.list.empty", "restore").texts?.["tasks.list.empty"]).toEqual({});
    expect(changeDeletedItem(withText, "text/tasks.list.empty", "permanent").texts?.["tasks.list.empty"]).toEqual({ removed: true });
  });

  it("names deleted words with where they were", () => {
    expect(deletedTextName("  No tasks\n yet ", "Tasks")).toBe("“No tasks yet” in Tasks");
    expect(deletedTextName("Help", null)).toBe("“Help”");
  });
});

describe("<T> on a page with deleted wording", () => {
  beforeEach(() => {
    vi.mocked(fetch).mockImplementation(async () => Response.json({}));
  });
  const layout = (texts?: LayoutDoc["texts"]): PageLayout => ({
    pageKey: "tasks.list", record: null, saved: null, doc: doc(texts), editing: false, update: () => {}, reset: () => {}, dirty: false,
  });
  const mount = (value: PageLayout | null) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <CopyProvider canEdit={false}>
          <PageLayoutProvider value={value}>
            <p data-testid="empty"><T id="tasks.list.empty">No tasks yet</T></p>
            <p data-testid="help"><T id="tasks.list.help">Tasks due this week</T></p>
          </PageLayoutProvider>
        </CopyProvider>
      </QueryClientProvider>,
    );

  it("renders nothing for a deleted key on this page and keeps the other words", () => {
    mount(layout({ "tasks.list.empty": { deleted } }));
    expect(screen.getByTestId("empty")).toBeEmptyDOMElement();
    expect(screen.getByTestId("help")).toHaveTextContent("Tasks due this week");
  });

  it("shows restored words", () => {
    mount(layout({ "tasks.list.empty": {} }));
    expect(screen.getByTestId("empty")).toHaveTextContent("No tasks yet");
  });

  it("keeps words deleted for good gone", () => {
    mount(layout({ "tasks.list.empty": { removed: true } }));
    expect(screen.getByTestId("empty")).toBeEmptyDOMElement();
  });
});

describe("no default heading", () => {
  it("drops the old placeholder title Heading from a custom card, but keeps a renamed one", () => {
    expect(cardTitle({ title: "Heading" })).toBe("");
    expect(cardTitle({ title: " Heading " })).toBe("");
    expect(cardTitle({ title: "Notes - proposal contract payment beo" })).toBe("Notes - proposal contract payment beo");
    expect(cardTitle({ title: "" })).toBe("");
  });
});
