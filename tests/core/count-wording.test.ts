// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { counted, plural } from "../../shared/plural";

describe("a count's word", () => {
  it.each([[0, "0 leads"], [1, "1 lead"], [2, "2 leads"], [21, "21 leads"]])("for %i", (count, text) => {
    expect(counted(count, "lead")).toBe(text);
  });

  it("takes the plural it is given when that isn't the word and an s", () => {
    expect([0, 1, 2].map((count) => counted(count, "person", "people"))).toEqual(["0 people", "1 person", "2 people"]);
    expect([0, 1, 2].map((count) => plural(count, "dish", "dishes"))).toEqual(["dishes", "dish", "dishes"]);
  });
});

// Every text of the app with a number put before a fixed plural reads "1 leads"
// at one. The scan reads the texts of the app, its Worker and the lead collector
// with each value as {its code}, and looks for a count followed by the plural of a thing.
const THINGS = ("accounts addresses allocations announcements appetizers areas assignments attachments bags blocks bookings bytes cards "
  + "categories cells changes checks clicks clients columns comments components contacts conversations conflicts days designs "
  + "dishes documents drinks drivers emails entries errors events exceptions fields files folders followers forms groups guests holds hours hrs images "
  + "influencers ingredients inquiries invoices items kits leads likes lines links lists locations meals members messages migrations minutes months "
  + "notes notifications options orders organizers pages partners payments people permissions persons photos pictures places plates points "
  + "positions posts problems products proposals questions quotes rates reasons recipes records rentals reports reservations results reviews roles rows "
  + "salespeople scans seconds sections servings sheets shifts skills slots sops sources stations steps stops tables tags tasks teams templates texts "
  + "times trips trucks uploads units users vehicles vendors venues versions videos views visits warnings weeks words workers years").split(" ").join("|");
const COUNTED = new RegExp(`(?<!/)\\{(\\d+)\\} ((?:[a-z-]+ ){0,2}?)(?:${THINGS})\\b`, "gi");
// "3 of 10", "4 by hand": the plural after one of these isn't the number's.
const JOINING = new Set("a an and as at by for from had has have in is of on or per than the then to was with".split(" "));

type Hit = { where: string; text: string };

export function fixedPlurals(file: string, code: string): Hit[] {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const hits: Hit[] = [];
  const parts: string[] = [];
  // A value's place in a text: {0}, {1}…, so its code can't look like wording.
  const value = (written: string) => `{${parts.push(written) - 1}}`;

  const textOf = (node: ts.Node): string | null => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isJsxText(node)) return node.text;
    if (ts.isTemplateExpression(node))
      return node.head.text + node.templateSpans.map((span) => (textOf(span.expression) ?? value(span.expression.getText())) + span.literal.text).join("");
    if (ts.isJsxExpression(node)) return node.expression ? textOf(node.expression) ?? value(node.expression.getText()) : "";
    if (ts.isJsxElement(node) && ["b", "strong", "span", "em"].includes(node.openingElement.tagName.getText()))
      return node.children.map((child) => textOf(child) ?? "\n").join("");
    // A text of its own right after a number: {count} <T id="…">leads</T>.
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText() === "T") return copyText(node);
    return null;
  };

  // The values a <T values={{ count: … }}> or useCopy(id, text, { count: … }) fills in.
  const named = (node: ts.Node | undefined) => {
    const values = new Map<string, string>();
    if (node && ts.isObjectLiteralExpression(node)) for (const each of node.properties)
      if (ts.isPropertyAssignment(each)) values.set(each.name.getText(), each.initializer.getText());
      else if (ts.isShorthandPropertyAssignment(each)) values.set(each.name.getText(), each.name.text);
    return values;
  };
  const filled = (text: string, values: Map<string, string>) =>
    text.replace(/\{(\w+)\}/g, (whole, name: string) => (parts[Number(name)] !== undefined && /^\d+$/.test(name) ? whole : value(values.get(name) ?? name)));

  const valuesOf = (tag: ts.JsxOpeningElement) => {
    const given = tag.attributes.properties.find((each) => ts.isJsxAttribute(each) && each.name.getText() === "values") as ts.JsxAttribute | undefined;
    return given?.initializer && ts.isJsxExpression(given.initializer) ? given.initializer.expression : undefined;
  };
  const copyText = (node: ts.JsxElement) => filled(node.children.map((child) => textOf(child) ?? "").join(""), named(valuesOf(node.openingElement)));

  const check = (node: ts.Node, text: string) => {
    for (const match of text.replace(/\s+/g, " ").matchAll(COUNTED)) {
      const [, place, between] = match;
      if (between.trim().toLowerCase().split(" ").some((word) => JOINING.has(word))) continue;
      if (isCount(parts[Number(place)]) && !choseByCount(node, code)) {
        const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        hits.push({ where: `${file}:${line}`, text: match[0].replace(`{${place}}`, `{${parts[Number(place)]}}`) });
      }
    }
  };

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isTypeNode(node)) return;
    const call = ts.isCallExpression(node) ? node.expression.getText() : "";
    if (call === "useCopy") return check(node, filled(literal((node as ts.CallExpression).arguments[1]), named((node as ts.CallExpression).arguments[2])));
    const tag = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;
    // <Plural> holds both forms.
    if (tag?.tagName.getText() === "Plural") return;
    if (tag && ts.isJsxElement(node) && tag.tagName.getText() === "T") {
      const values = valuesOf(node.openingElement);
      check(node, copyText(node));
      if (values) visit(values);
      for (const child of node.children) if (ts.isJsxExpression(child) && child.expression && textOf(child.expression) === null) visit(child.expression);
      return;
    }
    if (tag && ts.isJsxElement(node)) check(node, node.children.map((child) => textOf(child) ?? "\n").join(""));
    else if (ts.isJsxFragment(node)) check(node, node.children.map((child) => textOf(child) ?? "\n").join(""));
    else if (ts.isTemplateExpression(node)) check(node, textOf(node)!);
    else if (ts.isStringLiteral(node)) check(node, filled(node.text, new Map()));
    ts.forEachChild(node, visit);
  };
  visit(source);
  return hits;
}

const literal = (node: ts.Node | undefined) => (node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : "");

// A limit (MAX_ROWS) is never one, "1.0 hours" and "1.00 Hrs" (hoursText) are
// right, and a name, a place, an element or a word chosen in the code isn't a count.
function isCount(written: string) {
  const code = written.replace(/\.toLocaleString\([^)]*\)$/, "").trim();
  if (/\.length$/.test(code)) return true;
  const last = code.split(/[.(]/).at(-1) ?? "";
  return !/^([A-Z][A-Z0-9_]+|max[A-Z]?\w*|\w*Limit)$/.test(last) && !/toFixed\(|hoursText\(|(names|labels)\[/i.test(code) && !/["'`]\w|<[\w>]/.test(code)
    && !/(^by|name|names|title|label|type|kind|course|category|where|[xy] \+ 1|index \+ 1)$/i.test(code);
}

// Shown only for several: `count === 1 ? "1 lead" : …`, or `count > 1 && …`.
function choseByCount(node: ts.Node, code: string): boolean {
  for (let at = node; at.parent; at = at.parent) {
    const { parent } = at;
    if (ts.isConditionalExpression(parent) && parent.condition !== at) {
      const condition = parent.condition.getText();
      if (parent.whenFalse === at && /=== 1\b/.test(condition)) return true;
      if (parent.whenTrue === at && /> [12]\b/.test(condition)) return true;
    }
    if (ts.isBinaryExpression(parent) && parent.right === at && /> [12]$/.test(parent.left.getText())) return true;
    // Read once for a list, then chosen for each row: `count === 1 ? one : many`.
    if (ts.isVariableDeclaration(parent)) return new RegExp(`=== 1 \\? \\w+ : ${parent.name.getText()}\\b`).test(code);
    if (ts.isStatement(parent)) return false;
  }
  return false;
}

function* sources(folder: string): Generator<string> {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) { if (entry.name !== "generated") yield* sources(path); }
    // The agreement is a document an Admin rewrites, with the event's values put in it.
    else if (/\.tsx?$/.test(entry.name) && entry.name !== "document-template.ts") yield path;
  }
}

describe("the app's count texts", () => {
  it("finds a number before a fixed plural however it is written", () => {
    const found = (code: string) => fixedPlurals("sample.tsx", code).length;
    expect(found("const a = `${leads.length} leads`;")).toBe(1);
    expect(found('const a = <T id="a.b" values={{ count: rows.length }}>{"{count} open tasks"}</T>;')).toBe(1);
    expect(found('const a = useCopy("a.b", "Found {count} events", { count });')).toBe(1);
    expect(found("const a = <p><b>{count}</b> guests</p>;")).toBe(1);
    expect(found("const a = <p>{count} guests</p>;")).toBe(1);
    expect(found('const a = <p>{rows.length} <T id="a.b">guests</T></p>;')).toBe(1);
  });

  it("leaves both forms, a limit, a name and another number's plural alone", () => {
    const found = (code: string) => fixedPlurals("sample.tsx", code);
    expect(found('const a = <Plural id="a.b" count={count} one="{count} lead" other="{count} leads" />;')).toEqual([]);
    expect(found("const a = count === 1 ? \"1 lead\" : `${count} leads`;")).toEqual([]);
    expect(found("const a = `At most ${MAX_ROWS} rows`;")).toEqual([]);
    expect(found("const a = `${person.name} leads`;")).toEqual([]);
    expect(found("const a = `${by} changed your hours`;")).toEqual([]);
    expect(found("const a = `${hoursText(week.hours)} Hrs`;")).toEqual([]);
    expect(found('const a = <T id="a.b" values={{ booked }}>{"{booked} of the leads"}</T>;')).toEqual([]);
  });

  it("have a singular for one", () => {
    const hits = ["src", "shared", "worker", "collector/src"].flatMap((folder) => [...sources(folder)]).flatMap((file) => fixedPlurals(file, readFileSync(file, "utf8")));
    expect(hits.map((hit) => `${hit.where} ${hit.text}`)).toEqual([]);
  }, 60_000);
});
