import { beoDrinkCourses, isDrinkCourse, type BeoContent } from "./beo";
import { servingsText, type PackageServings } from "./drinks";
import { beoLineKey, type BeoSectionChange } from "./structured-beo";
import { piecesText, type LinePieces } from "./pieces";
import type { StructuredDocument } from "./structured-document";

// How much of each dish and drink a BEO says to make or pour. A dish has the menu's
// planned quantity, or its pieces when it is counted in pieces; a drink package has
// what its number of servings comes to for the event. What someone typed over one of
// them (beo.servings) prints in its place until it is cleared.

export type ServingLine = {
  key: string;
  kind: "dish" | "package" | "other";
  name: string;
  // The course or the menu group it is in.
  group: string;
  // What prints until someone types over it. Empty: nothing.
  given: string;
  // What a package's number was worked out from.
  rule: PackageServings | null;
};

export const dishKey = (line: { id: string }) => beoLineKey.menu(line);
export const packageKey = (pack: { id: string }) => `package:${pack.id}`;
export const otherDrinkKey = (item: { id: string }) => `other:${item.id}`;
export const TBD = "TBD";

// The event's records behind a BEO, whether it shows them as its own or not.
export const recordsOf = (document: StructuredDocument): BeoContent | null => document.beo?.content ?? document.beo?.facts ?? null;
const planned = (line: { quantity: number | null; tbd: boolean; pieces?: LinePieces | null } | undefined) =>
  line?.pieces ? piecesText(line.pieces) : !line || line.tbd || line.quantity === null ? TBD : line.quantity.toLocaleString("en-US");

// The lines that have servings, in the order they print.
export function beoServingLines(document: StructuredDocument): ServingLine[] {
  const records = recordsOf(document);
  const given = (rule: PackageServings | null | undefined) => ({ given: rule ? servingsText(rule) : "", rule: rule ?? null });
  const event = document.beo?.content && !document.beo.builtFrom ? document.beo.content : null;
  if (!event) {
    const cooked = (records?.foodSetup.courses ?? []).flatMap((course) => course.lines);
    const packs = records?.drinks?.packages ?? [];
    return [
      ...document.catering.menuItems.filter((item) => item.name.trim()).map((item): ServingLine => ({
        key: dishKey(item), kind: "dish", name: item.name.trim(), group: item.group, given: planned(cooked.find((line) => item.recipeId && line.recipeId === item.recipeId)), rule: null,
      })),
      ...document.drinks.map((pack): ServingLine => {
        const id = pack.packageId ?? pack.id;
        return { key: packageKey({ id }), kind: "package", name: pack.name.trim(), group: "", ...given(packs.find((one) => one.id === id)?.servings) };
      }),
    ];
  }
  const dishes = (courses: BeoContent["foodSetup"]["courses"]) => courses.flatMap((course) => course.lines.map((line): ServingLine =>
    ({ key: dishKey(line), kind: "dish", name: line.name, group: course.course, given: planned(line), rule: null })));
  return [
    ...dishes(event.foodSetup.courses.filter((course) => !isDrinkCourse(course.course))),
    ...dishes(beoDrinkCourses(event)),
    ...(event.drinks?.packages ?? []).map((pack): ServingLine => ({ key: packageKey(pack), kind: "package", name: pack.name, group: "", ...given(pack.servings) })),
    ...(event.drinks?.others ?? []).map((item): ServingLine => ({
      key: otherDrinkKey(item), kind: "other", name: item.name, group: "", rule: null,
      given: `${item.quantity.toLocaleString("en-US")}${item.unit && item.unit !== "each" ? ` ${item.unit}` : ""}`,
    })),
  ];
}

// What a line says: typed by hand, or what it was given.
export const servingsOf = (document: StructuredDocument, line: Pick<ServingLine, "key" | "given">) => document.beo?.servings[line.key]?.trim() || line.given;

// Typed servings go with their line, and are gone once cleared. Without the event's
// records at hand nothing is known to be gone.
export function pruneServings(document: StructuredDocument): StructuredDocument {
  const beo = document.beo;
  if (!beo) return document;
  const lines = recordsOf(document) || beo.builtFrom ? new Set(beoServingLines(document).map((line) => line.key)) : null;
  const kept = Object.entries(beo.servings).filter(([key, value]) => value.trim() && (!lines || lines.has(key)));
  return kept.length === Object.keys(beo.servings).length ? document : { ...document, beo: { ...beo, servings: Object.fromEntries(kept) } };
}

// The change log's rows (beo_changes) for what a BEO says about lines that are the
// event's: the servings typed over theirs, and which rows are key moments.
export function beoLineChanges(before: StructuredDocument, after: StructuredDocument): BeoSectionChange[] {
  const servings = (document: StructuredDocument) => beoServingLines(document)
    .flatMap((line) => { const typed = document.beo?.servings[line.key]?.trim(); return typed ? [`${line.name}: ${typed}`] : []; }).join("; ");
  const moments = (document: StructuredDocument) => (document.beo?.timeline ?? []).filter((row) => document.beo!.keyMoments.includes(row.id)).map((row) => row.what).join("; ");
  const compare: [string, string, BeoSectionChange["section"], (document: StructuredDocument) => string][] = [
    ["structured.servings", "Servings", "food_setup", servings],
    ["structured.key-moments", "Key moments", "timeline", moments],
  ];
  return compare.flatMap(([key, label, section, text]) => {
    const [from, to] = [text(before), text(after)].map((value) => (value.length > 1000 ? `${value.slice(0, 999)}…` : value));
    return from === to ? [] : [{ key, label, section, from, to }];
  });
}
