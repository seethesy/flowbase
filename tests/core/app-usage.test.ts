// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import {
  screenFor,
  usageBatchSchema,
  usageEventInputSchema,
  usageScreens,
} from "../../shared/app-usage";
import { usageReportQuerySchema } from "../../shared/app-usage-reports";
import { usageCode } from "../../worker/records/settings/app-usage";

// What a usage event may hold, the screen patterns and the codes. Invented
// values only.
const at = "2026-12-01T15:00:00.000Z";
const lead = "4c1d0000-0000-4000-8000-000000000001";
const accepts = (event: unknown) => usageEventInputSchema.safeParse(event).success;

it("accepts each kind of event with only its own fields", () => {
  expect(accepts({ kind: "active", at, screen: "/leads/:id", durationMs: 30_000, recordKind: "lead", recordId: lead })).toBe(true);
  expect(accepts({ kind: "click", at, screen: "/proposals/:id", name: "proposal.send" })).toBe(true);
  expect(accepts({ kind: "step", at, screen: "/proposals/:id", name: "proposal.sent", recordKind: "proposal", recordId: lead })).toBe(true);
  expect(accepts({ kind: "error", at, screen: "/leads/:id", errorCode: "FORM_BLOCKED", name: "lead.save" })).toBe(true);
  expect(accepts({ kind: "repeat", at, screen: "/leads/:id", name: "lead.open-event", count: 3 })).toBe(true);
});

it.each([
  ["an unknown field", { kind: "click", at, screen: "/leads/:id", name: "lead.save", label: "Save" }],
  ["a control name outside the list", { kind: "click", at, screen: "/leads/:id", name: "Save changes" }],
  ["a step name outside the list", { kind: "step", at, screen: "/leads/:id", name: "lead.save" }],
  ["a filled-in address", { kind: "click", at, screen: "/leads/4c1d0000-0000-4000-8000-000000000001", name: "lead.save" }],
  ["a query string", { kind: "click", at, screen: "/leads?search=Harbor", name: "lead.save" }],
  ["an error message for a code", { kind: "error", at, screen: "/leads/:id", errorCode: "Couldn't save the lead." }],
  ["a code longer than a code", { kind: "error", at, screen: "/leads/:id", errorCode: `E${"X".repeat(60)}` }],
  ["a duration on a click", { kind: "click", at, screen: "/leads/:id", name: "lead.save", durationMs: 10 }],
  ["active time over 12 hours", { kind: "active", at, screen: "/leads/:id", durationMs: 13 * 3_600_000 }],
  ["a record kind without an id", { kind: "click", at, screen: "/leads/:id", name: "lead.save", recordKind: "lead" }],
  ["a record id that is not an id", { kind: "click", at, screen: "/leads/:id", name: "lead.save", recordKind: "lead", recordId: "Harbor gala" }],
  ["an unknown record kind", { kind: "click", at, screen: "/leads/:id", name: "lead.save", recordKind: "note", recordId: lead }],
  ["an unknown kind", { kind: "keypress", at, screen: "/leads/:id", name: "lead.save" }],
])("refuses an event with %s", (_name, event) => {
  expect(accepts(event)).toBe(false);
});

it("takes a batch of at most 200 events with a session code", () => {
  expect(usageBatchSchema.safeParse({ session: "0a1b2c3d4e5f6a7b", events: [] }).success).toBe(true);
  expect(usageBatchSchema.safeParse({ session: "0a1b2c3d4e5f6a7b", events: Array.from({ length: 201 }, () => ({})) }).success).toBe(false);
  expect(usageBatchSchema.safeParse({ session: "Monday", events: [] }).success).toBe(false);
});

it("turns an address into its screen pattern and record, literal parts first", () => {
  expect(screenFor(`/leads/${lead}`)).toEqual({ screen: "/leads/:id", record: { kind: "lead", id: lead } });
  expect(screenFor("/leads/dashboard")).toEqual({ screen: "/leads/dashboard", record: null });
  expect(screenFor(`/events/${lead}/beo/${lead.replace("0001", "0002")}`)).toMatchObject({
    screen: "/events/:id/beo/:beoId",
    record: { kind: "beo", id: lead.replace("0001", "0002") },
  });
  expect(screenFor("/no/such/page")).toEqual({ screen: "*", record: null });
});

it("names every page the router has, except print views and the offline copies", () => {
  const paths = [...readFileSync("src/app/router.tsx", "utf8").matchAll(/path: "([^"]+)"/g)].map((match) => match[1]);
  const recorded = paths.filter((path) => !path.startsWith("/print") && !path.startsWith("/offline"));
  expect(recorded.length).toBeGreaterThan(50);
  expect(recorded.filter((path) => !(usageScreens as readonly string[]).includes(path))).toEqual([]);
});

it("gives a person the same code every time, and another code under another secret", async () => {
  const first = await usageCode("secret-one", "person", lead);
  expect(first).toMatch(/^[0-9a-f]{16}$/);
  expect(await usageCode("secret-one", "person", lead)).toBe(first);
  expect(await usageCode("secret-two", "person", lead)).not.toBe(first);
  expect(await usageCode("secret-one", "record", lead)).not.toBe(first);
});

it("takes a report range whose start comes first", () => {
  expect(usageReportQuerySchema.safeParse({ from: "2026-12-01", to: "2026-12-10" }).success).toBe(true);
  expect(usageReportQuerySchema.safeParse({ from: "2026-12-10", to: "2026-12-01" }).success).toBe(false);
});
