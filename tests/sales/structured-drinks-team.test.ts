import { describe, expect, it } from "vitest";
import { pricedSectionLabels } from "../../shared/document-template";
import { drinkPackagePriceCents, type DrinkPricing } from "../../shared/drinks";
import {
  drinkGroups,
  drinksTotalCents,
  estimatedBreakdown,
  sectionTotals,
  structuredDocumentSchema,
  type StructuredDocumentInput,
} from "../../shared/structured-document";
import { plainText, type DocParagraph } from "../../src/features/documents/export/doc-model";
import { buildProposalModel } from "../../src/features/documents/render/proposal-model";
import { sampleInput } from "../fixtures/proposals/structured-sample";

// The Drinks section total from the shared price function and the
// client grouping; a team member as saved. The invented
// event: 45 guests, 4 hours.
const event = { guests: 45, barHours: 4 };
const mocktail: DrinkPricing = { mode: "per_guest", priceCents: 1_000 };
const rail: DrinkPricing = { mode: "per_serving_hourly", priceCents: 800, servingsPerGuestPerHour: 1.5 };
const holiday: DrinkPricing = { mode: "single", priceCents: 30_000 };
const copy = (id: string, name: string, alcoholic: boolean, pricing: DrinkPricing, lines: string[] = []) =>
  ({ id, name, alcoholic, lines, priceCents: drinkPackagePriceCents(pricing, event) ?? 0, pricing, barHours: event.barHours });
const drinks = [
  copy("mocktail", "Mocktail Duo", false, mocktail, ["Synthetic lemonade"]),
  copy("rail", "Synthetic Rail Bar", true, rail, ["Synthetic rail vodka"]),
  copy("holiday", "Holiday Signature Cocktails", true, holiday, ["Synthetic Spiced Mule", "Synthetic Cranberry Fizz", "Synthetic Pine Sour"]),
];
const doc = (change: Partial<StructuredDocumentInput> = {}) => structuredDocumentSchema.parse({
  templateId: "5a5a0000-0000-4000-8000-000000000002",
  templateVersionId: "5a5a0000-0000-4000-8000-000000000001",
  templateVersion: 1,
  ...change,
});
const texts = (model: ReturnType<typeof buildProposalModel>) =>
  model.body.filter((block): block is DocParagraph => block.kind === "paragraph").map((one) => plainText([one]));

describe("structured Drinks", () => {
  it("prices the packages $450.00, $2,160.00 and $300.00, $2,910.00 in all", () => {
    expect(drinks.map((pack) => pack.priceCents)).toEqual([45_000, 216_000, 30_000]);
    expect(drinksTotalCents(drinks)).toBe(291_000);
    expect(sectionTotals(doc({ drinks }), event.guests).drinks).toBe(291_000);
  });

  it("shows $2,910.00 on the breakdown's Drinks row", () => {
    const breakdown = estimatedBreakdown(doc({ drinks }), [], pricedSectionLabels, event.guests);
    expect(breakdown.sections.find((row) => row.section === "drinks")).toMatchObject({ label: "Drinks", cents: 291_000 });
  });

  it("groups the client version by type: Mocktail Duo under Non-alcoholic drinks, the others under Alcohol package", () => {
    expect(drinkGroups(drinks).map((group) => [group.label, group.packages.map((pack) => pack.name)])).toEqual([
      ["Non-alcoholic drinks", ["Mocktail Duo"]],
      ["Alcohol package", ["Synthetic Rail Bar", "Holiday Signature Cocktails"]],
    ]);
    expect(drinkGroups(drinks.filter((pack) => pack.alcoholic)).map((group) => group.label)).toEqual(["Alcohol package"]);
    expect(drinkGroups([])).toEqual([]);

    const lines = texts(buildProposalModel(sampleInput({ drinks })));
    const non = lines.indexOf("Non-alcoholic drinks");
    const alcohol = lines.indexOf("Alcohol package");
    const at = (name: string) => lines.findIndex((line) => line.startsWith(`${name} $`));
    expect(non).toBeGreaterThan(-1);
    expect(at("Mocktail Duo")).toBeGreaterThan(non);
    expect(at("Mocktail Duo")).toBeLessThan(alcohol);
    expect(at("Synthetic Rail Bar")).toBeGreaterThan(alcohol);
    expect(at("Holiday Signature Cocktails")).toBeGreaterThan(alcohol);
    expect(lines).toContain("Synthetic Pine Sour");
  });

  it("reads documents saved in the older form (no event drinks, plain drink copies)", () => {
    const old = doc({ drinks: [{ id: "d1", name: "Old package", alcoholic: false, lines: [], priceCents: 100 }] });
    expect(old.eventDrinks).toBeNull();
    expect(old.drinks[0]).toMatchObject({ packageId: null, custom: false, pricing: null, lineRefs: [] });
  });
});

describe("structured The Team", () => {
  it("keeps each member's staff id with the title and bio as shown, and reads older members", () => {
    const saved = doc({ team: [{ id: "t1", userId: "f5200000-0000-4000-8000-000000000001", name: "Synthetic Chef", title: "Head Chef", bio: "An invented bio." }] });
    expect(saved.team[0]).toMatchObject({ userId: "f5200000-0000-4000-8000-000000000001", title: "Head Chef", bio: "An invented bio." });
    expect(doc({ team: [{ id: "t1", name: "Older member" }] }).team[0]).toMatchObject({ userId: null, title: "", bio: "" });
  });

  it("prints a member with neither title nor bio as the name only", () => {
    const lines = texts(buildProposalModel(sampleInput({ team: [
      { id: "t1", name: "Synthetic Chef", title: "Head Chef", bio: "An invented bio." },
      { id: "t2", name: "Synthetic Server", title: "", bio: "" },
    ] })));
    expect(lines).toContain("Synthetic Chef · Head Chef");
    expect(lines).toContain("An invented bio.");
    expect(lines).toContain("Synthetic Server");
  });
});
