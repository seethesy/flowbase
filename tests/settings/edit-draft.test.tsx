import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CopyProvider, draftKey, T, useLiveEdit, type Staged } from "../../src/app/copy";
import { DRAFT_MAX_AGE, draftChanges, readDraft, writeDraft, type LiveEditDraft } from "../../src/app/live-edit/edit-draft";
import { emptyLayout, type LayoutDoc } from "../../shared/layout";
import { newRow } from "../../shared/page-grid";
import { EditorControls, startEditing } from "./editor-controls";
import { TestAuth } from "../auth-provider";

// Unsaved live-edit changes are kept on this device while the Admin
// edits and offered back on the next Edit page: Pick up applies them as
// pending edits, Throw them away clears them; Save and Cancel clear them too;
// drafts older than 7 days are dropped; pages another Admin saved since are
// named.

const USER = "38000000-0000-4000-8000-000000000001";
const KEY = draftKey(USER);
const empty: Staged = { pending: {}, layoutPending: {}, navPending: null, navLayoutPending: null, palettePending: null };
const draft = (staged: Partial<Staged>, extra: Partial<LiveEditDraft> = {}): LiveEditDraft => ({
  version: 1,
  savedAt: Date.now() - 60_000,
  staged: { ...empty, ...staged },
  bases: { layouts: {}, copy: {}, nav: "" },
  names: {},
  ...extra,
});
const titleEdit = { "test.draft.title": { text: "Lead inbox", defaultText: "Inbox", placeholders: [] } };

function Stager() {
  const live = useLiveEdit();
  return (
    <button type="button" onClick={() => live.stage("test.draft.title", "Lead inbox", "Inbox", [])}>
      Stage a change
    </button>
  );
}
function mount() {
  vi.mocked(fetch).mockImplementation(async (input) => {
    if (String(input) === "/api/copy") return Response.json({});
    return Response.json({ error: { code: "NOT_FOUND", message: "Not found", requestId: "r" } }, { status: 404 });
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TestAuth>
        <CopyProvider canEdit canEditLayout userId={USER}>
          <EditorControls />
          <h1>
            <T id="test.draft.title">Inbox</T>
          </h1>
          <Stager />
        </CopyProvider>
      </TestAuth>
    </QueryClientProvider>,
  );
}
const notice = () => screen.queryByRole("region", { name: "Unsaved changes" });

beforeEach(() => localStorage.clear());

describe("keeping and reading drafts", () => {
  it("reads back what was written; drops one older than 7 days, unreadable or empty", () => {
    const kept = draft({ pending: titleEdit });
    writeDraft(USER, kept);
    expect(readDraft(USER)).toEqual(kept);
    writeDraft(USER, { ...kept, savedAt: Date.now() - DRAFT_MAX_AGE - 1 });
    expect(readDraft(USER)).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
    localStorage.setItem(KEY, "{not json");
    expect(readDraft(USER)).toBeNull();
    writeDraft(USER, draft({}));
    expect(readDraft(USER)).toBeNull();
  });

  it("reads a page kept by an older version as a saved one is read: every piece in its cell", () => {
    const free = (z: number) => ({ x: 0, y: 0, w: 5000, h: 5000, z });
    const piece = (id: string, z: number) => ({ kind: "builtin", id, x: 0, y: 0, w: 1, h: 1, free: free(z) });
    const page = { ...emptyLayout(), grid: { rows: [newRow([10000], 300)] }, blocks: [piece("a", 1), piece("b", 0)] } as LayoutDoc;
    writeDraft(USER, draft({ layoutPending: { "venues.list": page, "events.detail": null } }));
    const read = readDraft(USER)!.staged.layoutPending;
    expect(read["events.detail"]).toBeNull();
    expect(read["venues.list"]!.blocks.map((block) => [block.id, block.sub, block.free])).toEqual([["a", 1, undefined], ["b", 0, undefined]]);
  });

  it("names the pages another Admin saved since, then Wording and Menu", () => {
    const made = draft(
      { layoutPending: { "events.detail": null, "venues.list": null }, pending: titleEdit, navLayoutPending: { version: 1, groups: [] } as never },
      {
        bases: { layouts: { "events.detail": "2026-12-01T10:00:00.000Z", "venues.list": null }, copy: { "test.draft.title": null }, nav: "111" },
        names: { "events.detail": "Event page", "venues.list": "Venues" },
      },
    );
    expect(draftChanges(made, { layouts: { "events.detail": "2026-12-01T10:00:00.000Z", "venues.list": null }, copy: {}, nav: "111" })).toEqual([]);
    expect(
      draftChanges(made, { layouts: { "events.detail": "2026-12-02T09:00:00.000Z", "venues.list": null }, copy: { "test.draft.title": "Inbox!" }, nav: "222" }),
    ).toEqual(["Event page", "Wording", "Menu"]);
  });
});

describe("the notice on Edit page", () => {
  it("offers a draft; Pick up shows its changes as unsaved, nothing saved", async () => {
    writeDraft(USER, draft({ pending: titleEdit }));
    mount();
    expect(screen.getByRole("heading")).toHaveTextContent("Inbox");
    startEditing();
    const region = await screen.findByRole("region", { name: "Unsaved changes" });
    expect(region).toHaveTextContent(/^You have 1 unsaved change from /);
    fireEvent.click(within(region).getByRole("button", { name: "Pick up where I left off" }));
    expect(notice()).toBeNull();
    expect(screen.getByRole("heading")).toHaveTextContent("Lead inbox");
    expect(screen.getByText("1 unsaved change")).toBeInTheDocument();
    expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
  });

  it("Throw them away clears the draft; the next Edit page shows no notice", async () => {
    writeDraft(USER, draft({ pending: titleEdit }));
    mount();
    startEditing();
    fireEvent.click(await screen.findByRole("button", { name: "Throw them away" }));
    expect(notice()).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(screen.getByRole("heading")).toHaveTextContent("Inbox");
  });

  it("keeps the session's changes a second after the last one, with what they were made against; Cancel clears them", async () => {
    mount();
    startEditing();
    expect(notice()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stage a change" }));
    await waitFor(() => expect(localStorage.getItem(KEY)).not.toBeNull(), { timeout: 3000 });
    const kept = readDraft(USER)!;
    expect(kept.staged.pending).toEqual(titleEdit);
    expect(kept.bases.copy).toEqual({ "test.draft.title": null });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("drops a draft older than 7 days without a notice", async () => {
    writeDraft(USER, draft({ pending: titleEdit }, { savedAt: Date.now() - DRAFT_MAX_AGE - 60_000 }));
    mount();
    startEditing();
    await waitFor(() => expect(localStorage.getItem(KEY)).toBeNull());
    expect(notice()).toBeNull();
  });
});
