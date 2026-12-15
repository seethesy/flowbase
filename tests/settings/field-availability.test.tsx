import { afterEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { TestAuth } from "../auth-provider";
import {
  fieldAvailable,
  recordTypeFields,
  recordTypeOfSource,
  setFieldAvailability,
} from "../../shared/field-availability";
import { canReadField, fieldRegistry, readableFields } from "../../shared/fields";
import { ColumnPicker } from "../../src/app/live-edit/column-picker";
import type { Actor } from "../../shared/access";

// Settings › Fields: the availability filter every picker, table and
// field box goes through.
const admin: Actor = { userId: "38700000-0000-4000-8000-000000000001", role: "admin" };
afterEach(() => setFieldAvailability(null));

describe("field availability", () => {
  it("covers Event (events and leads sources) and Client", () => {
    expect(recordTypeOfSource("events")).toBe("event");
    expect(recordTypeOfSource("leads")).toBe("event");
    expect(recordTypeOfSource("clients")).toBe("client");
    expect(recordTypeOfSource("vendors")).toBeNull();
    const event = recordTypeFields("event", fieldRegistry);
    // Every Events field and the former lead fields, each once.
    expect(event.map((field) => field.key)).toEqual(expect.arrayContaining(["title", "guestCount", "budget", "message"]));
    expect(new Set(event.map((field) => field.key)).size).toBe(event.length);
    expect(event.find((field) => field.key === "title")?.required).toBe(true);
  });

  it("an unavailable field leaves both Event sources' pickers and reads; data in other sources stays", () => {
    expect(canReadField(admin, "leads", "budget")).toBe(true);
    setFieldAvailability({ event: ["budget", "guestCount"], client: [] });
    expect(fieldAvailable("leads", "budget")).toBe(false);
    expect(canReadField(admin, "leads", "budget")).toBe(false);
    expect(canReadField(admin, "events", "guestCount")).toBe(false);
    expect(canReadField(admin, "leads", "guestCount")).toBe(false);
    expect(readableFields(admin, "events").map((field) => field.key)).not.toContain("guestCount");
    expect(readableFields(admin, "clients").length).toBe(fieldRegistry.clients.fields.length);
    // A source outside the record types is never affected.
    expect(fieldAvailable("vendors", "guestCount")).toBe(true);
  });

  it("making it available again restores it", () => {
    setFieldAvailability({ event: ["guestCount"], client: [] });
    setFieldAvailability({ event: [], client: [] });
    expect(canReadField(admin, "events", "guestCount")).toBe(true);
  });

  it("leaves an unavailable field out of the Columns picker", () => {
    setFieldAvailability({ event: [], client: ["notes"] });
    render(
      <TestAuth>
        <ColumnPicker source="clients" columns={[{ key: "name" }]} onChange={() => {}} />
      </TestAuth>,
    );
    expect(screen.queryByRole("checkbox", { name: "Show Notes" })).toBeNull();
    expect(screen.getByRole("checkbox", { name: "Show Salespeople" })).toBeTruthy();
  });
});
