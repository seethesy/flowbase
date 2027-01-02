import { afterEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { TestAuth } from "../auth-provider";
import {
  fieldAvailable,
  fieldRecordTypeLabels,
  fieldRecordTypes,
  recordTypeFields,
  recordTypeOfSource,
  setFieldAvailability,
} from "../../shared/field-availability";
import { canReadField, fieldRegistry, readableFields } from "../../shared/fields";
import { leadOwnedEventFields } from "../../shared/fields/events";
import { copySlug } from "../../shared/copy";
import { emptyLayout, layoutProblems, removedFields, withoutRemovedFields, type LayoutDoc } from "../../shared/layout";
import { renameCopyOverrides, resolveCopyKey } from "../../shared/live-edit-renames";
import { ColumnPicker } from "../../src/app/live-edit/column-picker";
import type { Actor } from "../../shared/access";

// Company settings › Setup › Events › Fields: the availability filter every picker, table and
// field box goes through.
const admin: Actor = { userId: "38700000-0000-4000-8000-000000000001", role: "admin" };
afterEach(() => setFieldAvailability(null));

describe("field availability", () => {
  it("covers Lead (the leads source), Event (the events source) and Client, each on its own", () => {
    expect(fieldRecordTypes).toEqual(["lead", "event", "client"]);
    expect(fieldRecordTypes.map((type) => fieldRecordTypeLabels[type])).toEqual(["Lead", "Event", "Client"]);
    expect(recordTypeOfSource("leads")).toBe("lead");
    expect(recordTypeOfSource("events")).toBe("event");
    expect(recordTypeOfSource("clients")).toBe("client");
    expect(recordTypeOfSource("vendors")).toBeNull();
    for (const type of fieldRecordTypes) {
      const keys = recordTypeFields(type, fieldRegistry).map((field) => field.key);
      expect(new Set(keys).size, type).toBe(keys.length);
    }
    expect(recordTypeFields("event", fieldRegistry).find((field) => field.key === "title")?.required).toBe(true);
    expect(recordTypeFields("lead", fieldRegistry).find((field) => field.key === "name")?.required).toBe(true);
  });

  it("Lead lists the inquiry, contact, source and budget fields, and Event lists none of them", () => {
    const lead = recordTypeFields("lead", fieldRegistry).map((field) => field.key);
    const event = recordTypeFields("event", fieldRegistry).map((field) => field.key);
    const leadOnly = ["name", "email", "phone", "budget", "source", "socialHandle", "channel", "message", "receivedAt", "firstRespondedAt", "lostCategory", "lostCompetitor", "lostBudgetCents", "lostReason", "needsReview"];
    expect(lead).toEqual(expect.arrayContaining(leadOnly));
    for (const key of leadOnly) expect(event, key).not.toContain(key);
    expect(recordTypeFields("lead", fieldRegistry).filter((field) => ["source", "budget"].includes(field.key)).map((field) => field.label)).toEqual(["Budget", "Source"]);
    // Event keeps the job's own fields, which a lead has none of.
    const eventOnly = ["title", "date", "venue", "serviceType", "dressCode", "productionLeadId", "eventNotes", "paymentMethod", "bookedAt"];
    expect(event).toEqual(expect.arrayContaining(eventOnly));
    for (const key of eventOnly) expect(lead, key).not.toContain(key);
    // The fields the Events source gave up are exactly the ones a lead holds.
    for (const key of leadOwnedEventFields) {
      expect(lead, key).toContain(key);
      expect(event, key).not.toContain(key);
    }
  });

  it("a field made unavailable on one type stays on the other; data in other sources stays", () => {
    expect(canReadField(admin, "leads", "budget")).toBe(true);
    setFieldAvailability({ lead: ["budget", "guestCount"], event: [], client: [] });
    expect(fieldAvailable("leads", "budget")).toBe(false);
    expect(canReadField(admin, "leads", "budget")).toBe(false);
    expect(canReadField(admin, "leads", "guestCount")).toBe(false);
    expect(canReadField(admin, "events", "guestCount")).toBe(true);
    expect(readableFields(admin, "leads").map((field) => field.key)).not.toContain("guestCount");
    expect(readableFields(admin, "events").map((field) => field.key)).toContain("guestCount");
    setFieldAvailability({ lead: [], event: ["guestCount"], client: [] });
    expect(canReadField(admin, "events", "guestCount")).toBe(false);
    expect(canReadField(admin, "leads", "guestCount")).toBe(true);
    expect(readableFields(admin, "clients").length).toBe(fieldRegistry.clients.fields.length);
    // A source outside the record types is never affected.
    expect(fieldAvailable("vendors", "guestCount")).toBe(true);
  });

  it("making it available again restores it", () => {
    setFieldAvailability({ lead: [], event: ["guestCount"], client: [] });
    setFieldAvailability({ lead: [], event: [], client: [] });
    expect(canReadField(admin, "events", "guestCount")).toBe(true);
  });

  it("a label renamed on a field the Events source gave up shows on the lead's field", () => {
    expect(resolveCopyKey("fields.events.source")).toBe("fields.leads.source");
    expect(renameCopyOverrides({ "fields.events.source": "Where they found us" })).toEqual({ "fields.leads.source": "Where they found us" });
    // A label saved on the lead's own field wins.
    expect(renameCopyOverrides({ "fields.events.source": "Old", "fields.leads.source": "Origin" })["fields.leads.source"]).toBe("Origin");
    for (const key of leadOwnedEventFields)
      expect(resolveCopyKey(`fields.events.${copySlug(key)}`), key).toBe(`fields.leads.${copySlug(key)}`);
  });

  it("a saved event layout that placed a lead field reads without it, and then saves", () => {
    const box = (field: string, x: number) => ({ id: `box-${field}`, kind: "field" as const, field, x, y: 0, w: 1, h: 1 });
    const saved = {
      ...emptyLayout(),
      glance: ["status", "source", "date"],
      fieldBoxes: { "event-facts": { boxes: [box("guestCount", 0), box("source", 1), box("lostReason", 2)] } },
      tables: {},
    } as unknown as LayoutDoc;
    expect(layoutProblems("events.detail", saved).map((problem) => problem.message)).toEqual(expect.arrayContaining([`Unknown glance field "source".`]));
    const read = withoutRemovedFields("events.detail", saved);
    expect(read.glance).toEqual(["status", "date"]);
    expect(read.fieldBoxes["event-facts"].boxes.map((each) => each.field)).toEqual(["guestCount"]);
    expect(layoutProblems("events.detail", read).filter((problem) => /Unknown field "/.test(problem.message))).toEqual([]);
    // A lead's own layouts keep the field.
    expect(removedFields.leads).toBeUndefined();
  });

  it("keeps the staff ID off a person's own page, and in the directory's columns", () => {
    const box = (field: string, x: number) => ({ id: `box-${field}`, kind: "field" as const, field, x, y: 0, w: 1, h: 1 });
    const saved = {
      ...emptyLayout(),
      fieldBoxes: { "staff-facts": { boxes: [box("mobile", 0), box("employeeId", 1)] } },
    } as unknown as LayoutDoc;
    expect(withoutRemovedFields("staff.detail", saved).fieldBoxes["staff-facts"].boxes.map((each) => each.field)).toEqual(["mobile"]);
    render(
      <TestAuth>
        <ColumnPicker source="staff" columns={[{ key: "name" }]} onChange={() => {}} />
      </TestAuth>,
    );
    expect(screen.getByRole("checkbox", { name: "Show Staff ID" })).toBeTruthy();
  });

  it("leaves an unavailable field out of the Columns picker", () => {
    setFieldAvailability({ lead: [], event: [], client: ["notes"] });
    render(
      <TestAuth>
        <ColumnPicker source="clients" columns={[{ key: "name" }]} onChange={() => {}} />
      </TestAuth>,
    );
    expect(screen.queryByRole("checkbox", { name: "Show Notes" })).toBeNull();
    expect(screen.getByRole("checkbox", { name: "Show Salespeople" })).toBeTruthy();
  });
});
