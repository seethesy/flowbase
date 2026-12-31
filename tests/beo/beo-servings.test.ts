import { describe, expect, it } from "vitest";
import { beoLineChanges, beoServingLines, pruneServings, servingsOf } from "../../shared/beo-servings";
import { baseBeoContent } from "../../shared/document-template";
import { drinkPackageInputSchema, drinkPackagePriceCents, servingsFormula, servingsRate, servingsRule, servingsText } from "../../shared/drinks";
import type { StructuredDocument } from "../../shared/structured-document";
import { sampleBeo } from "../../src/features/documents/render/sample-beo";

// How much of each dish and drink a BEO says to make: what is worked out from the
// event, and what someone types in its place.

describe("a package's servings", () => {
  const perGuest = { mode: "per_guest", priceCents: 2500 } as const;
  const said = (perHour: number | null, guests: number | null, hours: number, pricing: Parameters<typeof servingsRule>[0] = perGuest) => {
    const rule = servingsRule(pricing, perHour, { guests, hours });
    return rule && servingsText(rule);
  };

  it("are so many for each guest in each hour of the bar", () => {
    expect(said(2, 100, 4)).toBe("800 servings");
    expect(said(2, 100, 3)).toBe("600 servings");
    expect(said(1.5, 1, 0.5)).toBe("1 serving");
    expect(said(0.1, 30, 1)).toBe("3 servings");
  });

  it("follow the number in the price of a package priced by the serving", () => {
    expect(said(9, 100, 4, { mode: "per_serving_hourly", priceCents: 300, servingsPerGuestPerHour: 1.5 })).toBe("600 servings");
    expect(said(null, 100, 4, { mode: "per_serving", priceCents: 300, servingsPerGuest: 2 })).toBe("200 servings");
  });

  it("aren't said while the number, the guests or the hours are missing", () => {
    expect([said(null, 100, 4), said(2, null, 4), said(2, 0, 4), said(2, 100, 0)]).toEqual([null, null, null, null]);
  });

  it("say how they were worked out", () => {
    const rule = servingsRule(perGuest, 2, { guests: 1200, hours: 4 })!;
    expect([servingsFormula(rule), servingsRate(rule)]).toEqual(["2 × 1,200 guests × 4 hours", "2 per guest per hour"]);
  });

  it("are beside the price of a package, never part of it", () => {
    const parse = (servingsPerGuestPerHour: number | null) => drinkPackageInputSchema.parse({ name: "Open Bar", pricing: perGuest, servingsPerGuestPerHour, lines: [] });
    expect(parse(2).servingsPerGuestPerHour).toBe(2);
    const price = (input: ReturnType<typeof parse>) => drinkPackagePriceCents(input.pricing, { guests: 100, barHours: 4 });
    expect(price(parse(2))).toBe(price(parse(null)));
    expect(drinkPackageInputSchema.safeParse({ name: "Open Bar", pricing: perGuest, servingsPerGuestPerHour: 0, lines: [] }).success).toBe(false);
  });
});

describe("a BEO's servings", () => {
  const ID = "00000000-0000-4000-8000-0000000000be";
  const made = () => sampleBeo({ id: ID, templateId: ID, number: 1, content: baseBeoContent() }).document;
  const typing = (document: StructuredDocument, servings: Record<string, string>): StructuredDocument => ({ ...document, beo: { ...document.beo!, servings } });
  const line = (document: StructuredDocument, name: string) => beoServingLines(document).find((one) => one.name === name)!;

  it("are the menu's planned quantity, a package's number and another drink's amount", () => {
    const document = made();
    expect(["Whipped Feta Crostini", "Signature Cocktail Bar", "Coffee and Tea Service", "Sparkling Water"].map((name) => line(document, name).given)).toEqual(["240", "960 servings", "120 servings", "240 cans"]);
    document.beo!.content!.foodSetup.courses[0].lines[0].tbd = true;
    expect(line(document, "Whipped Feta Crostini").given).toBe("TBD");
  });

  it("start as the pieces of a dish that is counted in pieces", () => {
    const document = made();
    document.beo!.content!.foodSetup.courses[0].lines[0].pieces = { perGuest: 2, recommended: 480, typed: null };
    expect(line(document, "Whipped Feta Crostini").given).toBe("480 pieces");
  });

  it("are what someone typed until it is cleared, whatever the guests are", () => {
    const document = made();
    const [bar, coffee] = ["Signature Cocktail Bar", "Coffee and Tea Service"].map((name) => line(document, name));
    const typed = typing(document, { [bar.key]: "2 kegs" });
    for (const pack of typed.beo!.content!.drinks!.packages) pack.servings!.guests = 100;
    expect(servingsOf(typed, line(typed, bar.name))).toBe("2 kegs");
    expect(servingsOf(typed, line(typed, coffee.name))).toBe("100 servings");
    expect(servingsOf(typing(typed, {}), line(typed, bar.name))).toBe("800 servings");
  });

  it("go with their dish or drink when it leaves the event", () => {
    const document = made();
    const dish = line(document, "Smoked Salmon Blini");
    const typed = typing(document, { [dish.key]: "240 pieces", [line(document, "Sparkling Water").key]: "  " });
    expect(pruneServings(typed).beo!.servings).toEqual({ [dish.key]: "240 pieces" });
    typed.beo!.content!.foodSetup.courses[0].lines.splice(1, 1);
    expect(pruneServings(typed).beo!.servings).toEqual({});
  });

  it("and the key moments are in the change log by the names people know", () => {
    const document = made();
    const [bar] = document.beo!.content!.drinks!.packages;
    const after = typing(document, { [`package:${bar.id}`]: "2 kegs" });
    after.beo!.keyMoments = document.beo!.keyMoments.slice(0, 1);
    expect(beoLineChanges(document, document)).toEqual([]);
    expect(beoLineChanges(document, after)).toEqual([
      { key: "structured.servings", label: "Servings", section: "food_setup", from: "", to: "Signature Cocktail Bar: 2 kegs" },
      { key: "structured.key-moments", label: "Key moments", section: "timeline", from: "Bars and Stations Set; Reception Ready; Toast; Dessert and Coffee", to: "Bars and Stations Set" },
    ]);
  });
});
