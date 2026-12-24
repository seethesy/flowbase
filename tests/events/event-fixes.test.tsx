import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ConfirmHost } from "../../src/components/shared/dialog";
import { confirmArchive } from "../../src/features/events/record-confirm";
import { draftOf } from "../../src/features/events/event-form";
import { fieldDef } from "../../shared/fields";
import { layoutDocSchema, layoutProblems, type LayoutDoc } from "../../shared/layout";
import type { FlowEvent } from "../../shared/core-records";

// People in Event details' Edit, and the events table's Archive column and question.

afterEach(cleanup);

const event = (assignedSalespersonId: string | null) => ({
  id: "e0000000-0000-4000-8000-000000000001", title: "Fall gala", date: "2026-11-14", startTime: "18:00",
  endTime: null, client: null, venue: null, address: "", areas: [], assignedSalespersonId,
  productionLeadId: null, assistantLeadIds: [], status: "closed",
}) as unknown as FlowEvent;

describe("people in Event details", () => {
  it("carries the salespeople in an event's draft, and leaves them out for a new event", () => {
    const id = "38000000-0000-4000-8000-000000000001";
    expect(draftOf(event(id)).salespeopleIds).toEqual([id]);
    expect(draftOf(event(null)).salespeopleIds).toEqual([]);
    // A new event takes its client's salesperson on the server.
    expect("salespeopleIds" in draftOf()).toBe(false);
  });

  it("lists Production Lead and Assistants as person fields", () => {
    expect(fieldDef("events", "productionLeadId")?.type).toBe("person");
    expect(fieldDef("events", "assistantLeadIds")).toMatchObject({ type: "person", label: "Assistants" });
  });
});

describe("Archive", () => {
  it("saves the Archive column on the Events table", () => {
    const doc = layoutDocSchema.parse({ version: 1, tables: { "events.event-table": { columns: [{ key: "title" }, { key: "archive" }] } } }) as LayoutDoc;
    expect(layoutProblems("events.overview", doc)).toEqual([]);
  });

  it("asks before archiving: true for Archive, false for Cancel", async () => {
    render(<ConfirmHost />);
    let answer!: Promise<boolean>;
    act(() => { answer = confirmArchive("Fall gala"); });
    const dialog = await screen.findByRole("alertdialog", { name: "Archive Fall gala?" });
    expect(dialog).toHaveTextContent("It leaves Events and Sales lists. You can restore it later.");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await expect(answer).resolves.toBe(false);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    act(() => { answer = confirmArchive("Fall gala"); });
    fireEvent.click(await screen.findByRole("button", { name: "Archive" }));
    await expect(answer).resolves.toBe(true);
  });

  it("has no window.prompt in the events and leads screens", () => {
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? files(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) ? [join(dir, entry.name)] : []);
    const offenders = [...files("src/features/events"), ...files("src/features/leads")]
      .filter((file) => /\bprompt\s*\(/.test(readFileSync(file, "utf8").replace(/promptDialog\s*\(/g, "")));
    expect(offenders).toEqual([]);
  });
});
