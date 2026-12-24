import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryClient } from "../../src/app/queryClient";
import { CardContent } from "../../src/app/live-edit/card-builder";
import { cardConfigSchema, operatorsFor, type CardConfig } from "../../shared/layout";
import { fieldDef, fieldRegistry, sourceKeys, type SourceKey } from "../../shared/fields";
import {
  isRecordId,
  pickerSource,
  recordPickKey,
  recordPickerDetailPath,
  recordPickerNouns,
  recordPickerOffered,
  recordPickerSearchPath,
  recordPickerShown,
  recordExamplePath,
  recordFixed,
  recordModeOf,
  recordOwnPage,
} from "../../shared/record-picker";
import { fieldRoute } from "../../worker/fields";
import { TestAuth } from "../auth-provider";

// A Fields organizer off its source's record page lets each viewer
// pick the record it shows.

const fields = (source: CardConfig["source"], picker?: boolean): CardConfig =>
  cardConfigSchema.parse({
    title: "Event details",
    source,
    ...(picker !== undefined && { picker }),
    display: { type: "boxes", grid: { rows: [{ height: 60, cols: [10000] }] }, boxes: [{ id: "title", kind: "field", field: "title", x: 0, y: 0, w: 1, h: 1 }] },
  });
const events = { type: "list", list: "events" } as const;
const id = "e0000000-0000-4000-8000-0000000000b2";

describe("where the picker is offered", () => {
  it("offers it to a Fields organizer over a main list, off that source's record page", () => {
    expect(recordPickerOffered(fields(events), null)).toBe(true);
    expect(recordPickerOffered(fields(events), "clients")).toBe(true);
    // On an Event page, an Events Fields organizer shows that page's event.
    expect(recordPickerOffered(fields(events), "events")).toBe(false);
    expect(recordPickerOffered(fields({ type: "record" }), null)).toBe(false);
    const table = cardConfigSchema.parse({ title: "Upcoming", source: events, display: { type: "table", columns: [{ key: "title" }] } });
    expect(recordPickerOffered(table, null)).toBe(false);
    // A Card or Note organizer keeps an unused Events source.
    for (const organizer of ["card", "note"] as const) expect(recordPickerOffered({ ...fields(events), organizer }, null)).toBe(false);
  });

  it("hides sources with no record list", () => {
    expect(pickerSource(fields({ type: "list", list: "working-staff" }))).toBeNull();
    for (const source of sourceKeys.filter((key) => key.startsWith("settings-")))
      expect(pickerSource(fields({ type: "list", list: source }))).toBeNull();
  });

  // Which record. People pick one is the default, so an organizer
  // saved before it, with or without the old picker switch, shows the
  // picker, not the list's first row.
  it("defaults to People pick one, old organizers included", () => {
    expect(recordModeOf(fields(events))).toBe("pick");
    expect(recordPickerShown(fields(events), null)).toBe("events");
    expect(recordPickerShown(fields(events, true), null)).toBe("events");
    expect(recordPickerShown(fields(events, false), null)).toBe("events");
    // An old saved document still parses with the retired switch.
    expect(cardConfigSchema.safeParse({ ...fields(events), picker: false }).success).toBe(true);
    expect(recordPickerShown(fields(events), "events")).toBeNull();
    expect(recordFixed(fields(events), null)).toBeNull();
  });

  it("shows the Admin's record with Always the same one, off its record page", () => {
    const fixed = cardConfigSchema.parse({ ...fields(events), record: id });
    expect(recordModeOf(fixed)).toBe("fixed");
    expect(recordFixed(fixed, null)).toEqual({ source: "events", id });
    expect(recordPickerShown(fixed, null)).toBeNull();
    // On the Event page it shows that page's event instead.
    expect(recordFixed(fixed, "events")).toBeNull();
    expect(recordOwnPage(fixed, "events")).toBe(true);
    expect(recordOwnPage(fixed, null)).toBe(false);
    expect(cardConfigSchema.safeParse({ ...fields(events), record: "../settings" }).success).toBe(false);
  });

  it("asks for one example record, by name, while editing", () => {
    const url = new URL(recordExamplePath("events", ["guestCount"]), "https://flowbase.test");
    expect(url.pathname).toBe(fieldRegistry.events.listPath);
    expect(url.searchParams.get("take")).toBe("1");
    expect(url.searchParams.get("fields")).toBe(`guestCount,${fieldRegistry.events.titleField}`);
  });
});

describe("what the picker asks for", () => {
  it("searches each pickable source by its name field and opens a record by its detail route", () => {
    for (const source of Object.keys(recordPickerNouns) as SourceKey[]) {
      const def = fieldRegistry[source];
      const title = fieldDef(source, def.titleField);
      expect(title?.filterable && operatorsFor(title.type).includes("contains"), `${source} searches by ${def.titleField}`).toBe(true);
      const search = new URL(recordPickerSearchPath(source, "gal"), "https://flowbase.test");
      expect(fieldRoute(search.pathname), `${source} list`).toMatchObject({ source, detail: false });
      expect(JSON.parse(search.searchParams.get("where")!)).toEqual([{ field: def.titleField, op: "contains", value: "gal" }]);
      const detail = new URL(recordPickerDetailPath(source, id, []), "https://flowbase.test");
      expect(fieldRoute(detail.pathname), `${source} detail`).toMatchObject({ source, detail: true });
      expect(detail.searchParams.get("fields")).toBe(def.titleField);
    }
    // No text: the first records by name, with no filter.
    expect(new URL(recordPickerSearchPath("events", "  "), "https://flowbase.test").searchParams.get("where")).toBeNull();
  });

  it("keeps a pick per person, page and organizer, and only a record id", () => {
    expect(recordPickKey("u1", "dashboard.home", "event-pick")).toBe("flowbase.record-pick.u1.dashboard.home.event-pick");
    expect(isRecordId(id)).toBe(true);
    expect(isRecordId("../settings")).toBe(false);
  });
});

describe("the Content tab's option", () => {
  beforeEach(() => {
    queryClient.clear();
    vi.mocked(fetch).mockImplementation(async () => Response.json([]));
  });
  afterEach(cleanup);
  const mount = (card: CardConfig, recordSource: SourceKey | null, onChange = vi.fn()) => {
    render(
      <QueryClientProvider client={queryClient}>
        <TestAuth role="admin">
          <MemoryRouter>
            <CardContent card={card} recordSource={recordSource} onChange={onChange} />
          </MemoryRouter>
        </TestAuth>
      </QueryClientProvider>,
    );
    return onChange;
  };

  it("offers Which record instead of Which rows off a record page", () => {
    mount(fields(events), null);
    const which = screen.getByRole("group", { name: "Which Record" });
    expect((screen.getByRole("radio", { name: "People Pick One" }) as HTMLInputElement).checked).toBe(true);
    expect(which.textContent).toContain("Always the Same One");
    expect(screen.queryByRole("group", { name: "Which Rows" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Sort By" })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Show a record picker" })).toBeNull();
  });

  it("asks for the record once Always the same one is chosen, and back to People pick one drops it", () => {
    const onChange = mount(cardConfigSchema.parse({ ...fields(events), record: id }), null);
    expect((screen.getByRole("radio", { name: "Always the Same One" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole("combobox", { name: "Pick an event" })).toBeTruthy();
    screen.getByRole("radio", { name: "People Pick One" }).click();
    expect(onChange).toHaveBeenLastCalledWith(expect.not.objectContaining({ record: expect.anything() }));
  });

  it("isn't offered on the source's own record page, which shows its record", () => {
    mount(fields(events), "events");
    expect(screen.queryByRole("group", { name: "Which Record" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Which Rows" })).toBeNull();
    expect(screen.getByText("Shows this page's record.")).toBeTruthy();
  });

  it("drops the retired picker switch on the next change", () => {
    const onChange = mount(fields(events, true), null);
    screen.getByRole("textbox", { name: "Title" }).focus();
    const title = screen.getByRole("textbox", { name: "Title" }) as HTMLInputElement;
    fireEvent.change(title, { target: { value: "Next Event" } });
    expect(onChange).toHaveBeenLastCalledWith(expect.not.objectContaining({ picker: expect.anything() }));
  });
});
