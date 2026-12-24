// @vitest-environment node
import { describe, expect, it } from "vitest";
import { SMALL_WORDS, labelProblems, scanLabels, scanSource, startCase } from "../../scripts/label-case.mjs";
import { SMALL_WORDS as RUN_TIME_SMALL_WORDS, labelFromKey, startCase as startCaseOf } from "../../shared/start-case";

// `node scripts/label-case.mjs`: the built-in labels (headings, titles,
// buttons, tabs, menu items, sidebar links, column headers, field labels, chips
// and dialog titles) are in Start Case; sentences read as written.
const notStartCase = (file: string, text: string) =>
  scanSource(file, text)
    .filter((site) => site.role === "label" && startCase(site.raw) !== site.raw)
    .map((site) => `${site.line} "${site.text}" → "${startCase(site.raw)}"`);

describe("Start Case", () => {
  it("capitalises every word of a label", () => {
    expect(startCase("New lead")).toBe("New Lead");
    expect(startCase("Mark as picked up")).toBe("Mark As Picked Up");
    expect(startCase("Save Changes")).toBe("Save Changes");
  });

  it.each(["of", "and", "the", "to", "for", "in", "on", "a"])("keeps \"%s\" lowercase inside a label and capitalises it first", (word) => {
    expect(SMALL_WORDS).toContain(word);
    const capital = word[0].toUpperCase() + word.slice(1);
    expect(startCase(`pull list ${word} event day`)).toBe(`Pull List ${word} Event Day`);
    expect(startCase(`Pull List ${capital} Event Day`)).toBe(`Pull List ${word} Event Day`);
    expect(startCase(`${word} pull list`)).toBe(`${capital} Pull List`);
  });

  it("capitalises a small word that follows a hyphen", () => {
    expect(startCase("Load-in notes")).toBe("Load-In Notes");
    expect(startCase("Add-on")).toBe("Add-On");
    expect(startCase("Follow-up time")).toBe("Follow-Up Time");
  });

  it("keeps names, abbreviations, values and units as written", () => {
    expect(startCase("Export a PDF of the BEO")).toBe("Export a PDF of the BEO");
    expect(startCase("Connect DocuSign")).toBe("Connect DocuSign");
    expect(startCase("iCal feed")).toBe("iCal Feed");
    expect(startCase("Add {count} to {name}")).toBe("Add {count} to {name}");
    expect(startCase("Move ${item.name} up")).toBe("Move ${item.name} Up");
    expect(startCase("Version v{version}")).toBe("Version v{version}");
    expect(startCase("What&apos;s new")).toBe("What&apos;s New");
    expect(startCase("Width (px)")).toBe("Width (px)");
  });
});

describe("a label built at run time", () => {
  it("follows the same rule as the built-in labels", () => {
    expect([...RUN_TIME_SMALL_WORDS]).toEqual(SMALL_WORDS);
    expect(startCaseOf("hot line")).toBe("Hot Line");
    expect(startCaseOf("fees, discounts and taxes")).toBe("Fees, Discounts and Taxes");
    expect(startCaseOf("the day of the event")).toBe("The Day of the Event");
    expect(startCaseOf("load-in notes for the iCal feed")).toBe("Load-In Notes for the iCal Feed");
    expect(startCaseOf("BEO")).toBe("BEO");
  });

  it("reads a stored key or an id as words", () => {
    expect(labelFromKey("partially_received")).toBe("Partially Received");
    expect(labelFromKey("item-facts")).toBe("Item Facts");
    expect(labelFromKey("draft")).toBe("Draft");
  });
});

describe("label case check", () => {
  const screen = (lines: string[]) => ["export function Orders() {", "  return <Section>", ...lines.map((line) => `    ${line}`), "  </Section>;", "}"].join("\n");

  it("fails on a new button, heading, title, tab, field label or accessible name in sentence case", () => {
    expect(notStartCase("src/features/orders/orders.tsx", screen([
      '<h3><T id="orders.heading">Waiting for a count</T></h3>',
      '<Button onClick={add}><T id="orders.add">Add order</T></Button>',
      '<Dialog title={<T id="orders.dialog">New order</T>} />',
      '<Tabs tabs={[{ id: "open", label: "Open orders" }]} />',
      '<Field label="Order date" />',
      '<Button aria-label="Remove the order" />',
    ]))).toEqual([
      '3 "Waiting for a count" → "Waiting for a Count"',
      '4 "Add order" → "Add Order"',
      '5 "New order" → "New Order"',
      '6 "Open orders" → "Open Orders"',
      '7 "Order date" → "Order Date"',
      '8 "Remove the order" → "Remove the Order"',
    ]);
  });

  it("fails on a name that opens with a value and goes on in lowercase, and on a pill's words", () => {
    expect(notStartCase("src/features/orders/orders.tsx", screen([
      '<TimeInput aria-label={`${label} hour`} />',
      '<Field label={<T id="orders.used" values={{ name }}>{"{name} used"}</T>} />',
      '<option>{`${vendor.name} (archived)`}</option>',
      '<span className="orders-pill"><T id="orders.late">Not delivered</T></span>',
    ]))).toEqual([
      '3 "${label} hour" → "${label} Hour"',
      '4 "{name} used" → "{name} Used"',
      '5 "${vendor.name} (archived)" → "${vendor.name} (Archived)"',
      '6 "Not delivered" → "Not Delivered"',
    ]);
  });

  it("still reads a count and a piece of a sentence as a sentence", () => {
    const sites = scanSource("src/features/orders/orders.tsx", screen([
      '<Button><T id="orders.count" values={{ count }}>{"{count} orders"}</T></Button>',
      '<label><T id="orders.unit">per guest</T></label>',
    ]));
    expect(sites.map((site) => `${site.role}: ${site.text}`)).toEqual(["sentence: {count} orders", "sentence: per guest"]);
  });

  it("passes labels in Start Case", () => {
    expect(notStartCase("src/features/orders/orders.tsx", screen([
      '<h3><T id="orders.heading">Waiting for a Count</T></h3>',
      '<Button onClick={add}><T id="orders.add">Add Order</T></Button>',
      '<Field label="Order Date" />',
    ]))).toEqual([]);
  });

  it("leaves hints, placeholders, messages, errors and empty-state text as sentences", () => {
    const sites = scanSource("src/features/orders/orders.tsx", screen([
      '<Field label="Order Date" hint="The day the order is placed." />',
      '<input placeholder={useCopy("orders.search.placeholder", "Search orders by vendor")} />',
      '<p className="muted"><T id="orders.hint">Orders show here once a list is approved.</T></p>',
      '<EmptyState title="No orders yet" body="Approved lists show here." />',
      '{error && <p role="alert"><T id="orders.error">The order could not be saved. Try again.</T></p>}',
      '<Button disabled><T id="orders.saving">Saving…</T></Button>',
    ]));
    expect(sites.filter((site) => site.role !== "label").map((site) => `${site.role}: ${site.text}`)).toEqual([
      "sentence: The day the order is placed.",
      "sentence: Search orders by vendor",
      "sentence: Orders show here once a list is approved.",
      "sentence: No orders yet",
      "sentence: The order could not be saved. Try again.",
      "sentence: Saving…",
    ]);
    expect(sites.filter((site) => site.role === "label").map((site) => site.text)).toEqual(["Order Date"]);
  });

  const sites = scanLabels(".");

  it("every built-in label under src/ and shared/ is in Start Case", () => {
    expect(labelProblems(".").map((site) => `${site.file}:${site.line} "${site.text}" → "${startCase(site.raw).replace(/\s+/g, " ").trim()}" (${site.why})`)).toEqual([]);
  }, 60_000);

  it("no label of a feature's screen starts with a typed \"+ \" (the shared plus icon goes before the words)", () => {
    expect(sites.filter((site) => site.file.startsWith("src/features/") && site.role === "label" && site.text.startsWith("+")).map((site) => `${site.file}:${site.line} "${site.text}"`)).toEqual([]);
  });
});
