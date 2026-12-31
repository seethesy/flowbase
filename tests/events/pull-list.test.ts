import { describe, expect, it } from "vitest";
import {
  beoPullLine,
  isPullLineChecked,
  mapPullLine,
  placedBefore,
  pullGroupInputSchema,
  pullGroupNames,
  pullListFlags,
  pullSections,
  samePullGroupName,
  withoutPullGroup,
  withPullGroups,
  withPullLine,
  withPullLineMoved,
  type PullLine,
  type PullList,
  pullItemSuggestions,
  pullLineInputSchema,
  pullListSources,
  pullPullersInputSchema,
  searchPullLines,
  toggledPullStatus,
} from "../../shared/pull-list";

const itemId = "e0000000-0000-4000-8000-000000000378";

// A pull line is an Inventory List item or a free-text name.
describe("pull line input", () => {
  it("takes an inventory item", () => {
    expect(pullLineInputSchema.safeParse({ list: "misc", itemId }).success).toBe(true);
  });

  it("still takes a free-text name for something not in the list", () => {
    expect(pullLineInputSchema.parse({ list: "misc", name: "Candles" })).toMatchObject({ itemId: null, name: "Candles" });
  });

  it("needs one or the other", () => {
    expect(pullLineInputSchema.safeParse({ list: "misc" }).success).toBe(false);
    expect(pullLineInputSchema.safeParse({ list: "misc", itemId: null, name: "  " }).success).toBe(false);
  });
});

// Three lists, each its own card, with pullers per list.
describe("pull lists", () => {
  it("takes a line only on Rental, Bar or Misc", () => {
    expect(pullLineInputSchema.safeParse({ list: "bar", name: "Ice bin" }).success).toBe(true);
    expect(pullLineInputSchema.safeParse({ list: "decor", name: "Ice bin" }).success).toBe(false);
  });

  it("names where each list's items come from", () => {
    expect(pullListSources).toEqual({ rental: ["master"], bar: ["bar", "master"], misc: ["master"] });
  });

  it("takes each puller once", () => {
    const user = "a0000000-0000-4000-8000-000000000489";
    expect(pullPullersInputSchema.safeParse({ list: "misc", userIds: [user] }).success).toBe(true);
    expect(pullPullersInputSchema.safeParse({ list: "misc", userIds: [user, user] }).success).toBe(false);
    expect(pullPullersInputSchema.safeParse({ list: "misc", userIds: [] }).success).toBe(true);
  });
});

// A list's sections, and how the browser shows a change before it is saved.
describe("pull list sections", () => {
  const uuid = (n: number) => `e1000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const [decor, buffet] = [{ id: uuid(1), name: "Decor" }, { id: uuid(2), name: "Buffet" }];
  const line = (n: number, name: string, groupId: string | null = null, position = 0) => ({ id: uuid(n), name, groupId, position }) as PullLine;
  // As the API sends it: every line by name.
  const lines = [line(10, "Arch", null, 1), line(11, "Bowl", decor.id, 1), line(12, "Chair"), line(13, "Dish", decor.id), line(14, "Easel", buffet.id)];
  const data = { lists: [{ list: "rental", groups: [decor, buffet], lines }, { list: "bar", groups: [], lines: [] }] } as unknown as PullList;
  const read = (list: PullList) => pullSections(list.lists[0]).map((section) => [section.name, ...section.lines.map((entry) => entry.name)]);

  it("offers the same eight names on every event, and takes any other up to 80 characters", () => {
    expect(pullGroupNames).toEqual(["Bar", "Buffet", "Decor", "Transport", "Rentals", "3rd Party", "Kitchen", "Misc"]);
    const input = (name: string) => pullGroupInputSchema.safeParse({ list: "bar", name });
    expect(input(" Photo Booth ")).toMatchObject({ success: true, data: { name: "Photo Booth" } });
    expect(input("  ").success).toBe(false);
    expect(input("x".repeat(81)).success).toBe(false);
    expect(samePullGroupName("photo booth ", "Photo Booth")).toBe(true);
  });

  it("read with the lines without one first, each in its place, and by name where nobody chose one", () => {
    expect(read(data)).toEqual([[null, "Chair", "Arch"], ["Decor", "Dish", "Bowl"], ["Buffet", "Easel"]]);
    expect(pullSections({ groups: [], lines: [line(1, "Bowl"), line(2, "Chair")] })).toEqual([{ id: null, name: null, lines: [line(1, "Bowl"), line(2, "Chair")] }]);
    // A line of a section that is gone is without one.
    expect(pullSections({ groups: [buffet], lines })[0].lines.map((entry) => entry.name)).toEqual(["Chair", "Dish", "Arch", "Bowl"]);
  });

  it("move a line before another one, or last, in any section or out of them", () => {
    expect(read(withPullLineMoved(data, uuid(13), { groupId: buffet.id, before: uuid(14) }))).toEqual([[null, "Chair", "Arch"], ["Decor", "Bowl"], ["Buffet", "Dish", "Easel"]]);
    expect(read(withPullLineMoved(data, uuid(14), { groupId: null, before: null }))).toEqual([[null, "Chair", "Arch", "Easel"], ["Decor", "Dish", "Bowl"], ["Buffet"]]);
    expect(read(withPullLineMoved(data, uuid(11), { groupId: decor.id, before: uuid(13) }))[1]).toEqual(["Decor", "Bowl", "Dish"]);
    expect(withPullLineMoved(data, uuid(99), { groupId: null, before: null })).toEqual(data);
  });

  it("change on their own list only, and keep their lines when they are removed", () => {
    expect(placedBefore([decor], buffet, decor.id)).toEqual([buffet, decor]);
    expect(placedBefore([decor], buffet, uuid(99))).toEqual([decor, buffet]);
    const swapped = withPullGroups(data, decor.id, () => [buffet, decor]);
    expect(read(swapped)).toEqual([[null, "Chair", "Arch"], ["Buffet", "Easel"], ["Decor", "Dish", "Bowl"]]);
    expect(swapped.lists[1]).toBe(data.lists[1]);
    expect(read(withoutPullGroup(data, decor.id))).toEqual([[null, "Chair", "Arch", "Dish", "Bowl"], ["Buffet", "Easel"]]);
  });

  it("print Pulled from Pulled on, and Loaded from Loaded on", () => {
    const ticks = (status: PullLine["status"]) => { const { pulled, loaded } = beoPullLine({ ...lines[0], status }); return [pulled, loaded]; };
    expect((["to_pull", "pulled", "loaded", "returned"] as const).map(ticks)).toEqual([[false, false], [true, false], [true, true], [true, true]]);
  });
});

// The card's search, check and add-row suggestions.
describe("pull list card", () => {
  const lines = [{ name: "Chafing dish", notes: "" }, { name: "Sheet pan", notes: "for the chafer" }, { name: "Vase", notes: "" }];

  it("filters lines by item name or notes, case-insensitive", () => {
    expect(searchPullLines(lines, "CHAF").map((l) => l.name)).toEqual(["Chafing dish", "Sheet pan"]);
    expect(searchPullLines(lines, "vase").map((l) => l.name)).toEqual(["Vase"]);
    expect(searchPullLines(lines, "balloon")).toEqual([]);
  });

  it("shows every line when the search is cleared", () => {
    expect(searchPullLines(lines, "")).toBe(lines);
    expect(searchPullLines(lines, "   ")).toBe(lines);
  });

  it("checks a line to Pulled and unchecks it to To pull; Loaded and Returned show checked", () => {
    expect(isPullLineChecked("to_pull")).toBe(false);
    expect(["pulled", "loaded", "returned"].every((s) => isPullLineChecked(s as never))).toBe(true);
    expect(toggledPullStatus("to_pull")).toBe("pulled");
    expect(toggledPullStatus("pulled")).toBe("to_pull");
    expect(toggledPullStatus("loaded")).toBe("to_pull");
    expect(toggledPullStatus("returned")).toBe("to_pull");
  });

  it("lists every item by name with nothing typed", () => {
    const items = [{ name: "Gold chafer" }, { name: "chair" }, { name: "Vase" }, { name: "Arch" }];
    expect(pullItemSuggestions(items, " ").map((i) => i.name)).toEqual(["Arch", "chair", "Gold chafer", "Vase"]);
  });

  it("searches name and subtype whatever the case, best matches first", () => {
    const items = [
      { name: "Table skirt", subtype: "decor" },
      { name: "Decorative lamp", subtype: "equipment" },
      { name: "Gold decor set", subtype: "equipment" },
      { name: "Moredecor", subtype: "equipment" },
      { name: "Decor", subtype: "equipment" },
      { name: "Arch", subtype: "decor" },
      { name: "Cooler", subtype: null },
    ];
    expect(pullItemSuggestions(items, "DECOR").map((i) => i.name)).toEqual([
      "Decor", "Decorative lamp", "Gold decor set", "Moredecor", "Arch", "Table skirt",
    ]);
    expect(pullItemSuggestions(items, "tent")).toEqual([]);
  });
});

// A line's edit or check answers with that line; the browser puts it
// into the list it shows and works out the list's flags the way the API does.
describe("withPullLine", () => {
  const line = (id: string, name: string, list: "rental" | "bar" | "misc", extra: Partial<PullLine> = {}): PullLine => ({
    id, truckId: null, list, itemId: null, name, sectionId: null, sectionName: null, groupId: null, position: 0, quantity: 1, tbd: false, notes: "",
    unload: "", status: "to_pull", setupDay: false, generated: false, edited: false, addedBy: null, statusBy: null,
    statusAt: null, canRemove: true, subitemChoices: null, shortfall: null, suggestions: [], ...extra,
  });
  const ids = ["e0000000-0000-4000-8000-000000000001", "e0000000-0000-4000-8000-000000000002", "e0000000-0000-4000-8000-000000000003"];
  const data = (): PullList => ({
    eventId: itemId, exists: true, scheduledAt: "2026-12-10T14:00:00.000Z", scheduledDate: "2026-12-10", scheduledTime: "09:00",
    missingSchedule: false, tbdCount: 0, generatedAt: null,
    lists: [
      { list: "rental", label: "Rental", hidden: false, pullers: [{ id: ids[2], name: "Pat" }], groups: [], lines: [line(ids[0], "Chairs", "rental"), line(ids[1], "Tables", "rental")] },
      { list: "bar", label: "Bar", hidden: false, pullers: [], groups: [], lines: [] },
      { list: "misc", label: "Misc", hidden: false, pullers: [{ id: ids[2], name: "Pat" }], groups: [], lines: [] },
    ],
    can: { manage: true, edit: true, add: true, check: true },
  });

  it("replaces the line in place", () => {
    const next = withPullLine(data(), line(ids[0], "Chairs", "rental", { status: "pulled" }));
    expect(next.lists[0].lines.map((entry) => [entry.name, entry.status])).toEqual([["Chairs", "pulled"], ["Tables", "to_pull"]]);
  });

  it("moves a line to its new list by name and recomputes the flags", () => {
    const next = withPullLine(data(), line(ids[1], "Tables", "bar", { quantity: null, tbd: true }));
    expect(next.lists[0].lines.map((entry) => entry.name)).toEqual(["Chairs"]);
    expect(next.lists[1].lines.map((entry) => entry.name)).toEqual(["Tables"]);
    // The Bar list now has a line and no puller; one line has no quantity.
    expect(next).toMatchObject({ missingSchedule: true, tbdCount: 1 });
  });

  it("changes a line as the person expects while its save is under way", () => {
    const next = mapPullLine(data(), ids[1], (entry) => ({ ...entry, status: "pulled" }));
    expect(next.lists[0].lines[1].status).toBe("pulled");
    expect(mapPullLine(data(), "e0000000-0000-4000-8000-000000000099", (entry) => entry)).toEqual(data());
  });

  it("works out the flags as the API does", () => {
    expect(pullListFlags(null, data().lists)).toEqual({ missingSchedule: true, tbdCount: 0 });
    expect(pullListFlags("2026-12-10T14:00:00.000Z", data().lists)).toEqual({ missingSchedule: false, tbdCount: 0 });
  });
});
