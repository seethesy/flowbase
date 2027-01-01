import { describe, expect, it } from "vitest";
import { businessDefaultsSchema, defaultBusinessDefaults } from "../../shared/settings";
import { cardChanged, cardFields, draftOf, mergeCard, valuesOf } from "../../src/features/settings/defaults-draft";

// Each defaults card saves only its own fields.
describe("defaults cards", () => {
  const saved = defaultBusinessDefaults;

  it("gives each field to one card, and the Pull list buffer to none of them", () => {
    const sms = cardFields("sms", saved);
    const textLimit = cardFields("text-limit", saved);
    const ratios = cardFields("ratios", saved);
    const defaults = cardFields("defaults", saved);
    expect(sms).toEqual(["urgentNotificationTypes"]);
    expect(textLimit).toEqual(["monthlySmsCap"]);
    expect(ratios).toEqual(["ratioDefaults"]);
    expect([...defaults, ...sms, ...textLimit, ...ratios, "pullListBufferPercent"].sort()).toEqual(Object.keys(saved).sort());
  });

  it("saves one card's edits over the latest values, keeping another card's newer save", () => {
    const latest = { ...saved, pullListBufferPercent: 20, ratioDefaults: [{ category: "Linens", quantity: 1, basis: saved.ratioDefaults[0]?.basis ?? "per_guest" }] } as typeof saved;
    const draft = { ...draftOf(saved), monthlySmsCap: "250", rentalBufferDaysBefore: "9" };
    const merged = businessDefaultsSchema.parse(mergeCard(latest, "text-limit", valuesOf(draft)));
    expect(merged.monthlySmsCap).toBe(250);
    // Not the text limit card's field: the latest saved value stays.
    expect(merged.rentalBufferDaysBefore).toBe(latest.rentalBufferDaysBefore);
    expect(merged.ratioDefaults).toEqual(latest.ratioDefaults);
    expect(merged.pullListBufferPercent).toBe(20);
  });

  it("round-trips the draft text back to the saved values", () => {
    expect(businessDefaultsSchema.parse(valuesOf(draftOf(saved)))).toEqual(saved);
  });

  it("reports a change only in the card's own fields", () => {
    const after = { ...saved, monthlySmsCap: saved.monthlySmsCap + 1 };
    expect(cardChanged("text-limit", saved, after)).toBe(true);
    expect(cardChanged("sms", saved, after)).toBe(false);
    expect(cardChanged("defaults", saved, after)).toBe(false);
    expect(cardChanged("ratios", saved, after)).toBe(false);
  });
});
