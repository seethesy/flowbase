// FLOW-432: every button, toggle or filter in a page's action row, a card
// heading's actions (<Section action>) or a filter bar must be a layout item
// the Admin can move, style and delete in live edit. LayoutRow (src/app/
// live-edit/layout-row.tsx) finds an item's id in a <LayoutItem id>, a
// <FilterItem>, a copyId, or the first <T id> inside it; a child with none of
// those can't be edited, so this scan reports it.
//
// Containers: <PageHeader> children (with a <RecordHeaderActions>'s `main`
// and `edit`), <FilterBar> children (a FilterBar with a
// `table` uses FilterItems, FLOW-391), <Section action={…}>, and any component
// that passes its own `children` into a PageHeader (EventsHeading and the like).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

const ITEM_TAGS = new Set(["LayoutItem", "FilterItem"]);
// Components whose own buttons carry a <T id> (Edit, Cancel and Save).
const ID_COMPONENTS = new Set(["RecordEditActions"]);
// The record header rule (src/components/shared/record-header.tsx) gives
// Documents and More their ids; the buttons a page passes in these props are
// checked like PageHeader children.
const HEADER_RULE = "RecordHeaderActions";
const HEADER_RULE_PROPS = ["main", "edit"];
// Props LayoutRow also searches for a <T id> (rowItemOf in layout-row.tsx).
const LABEL_PROPS = ["label", "placeholder", "summary", "title"];

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : path.endsWith(".tsx") ? [path] : [];
  });
}

const tagName = (node) => (ts.isJsxElement(node) ? node.openingElement.tagName : node.tagName).getText();
const attributesOf = (node) => (ts.isJsxElement(node) ? node.openingElement.attributes : node.attributes).properties;
const attribute = (node, name) => attributesOf(node).find((a) => ts.isJsxAttribute(a) && a.name.getText() === name);
const isJsx = (node) => ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node);

// The JSX nodes an expression yields, not descending into JSX itself.
function jsxIn(node, out = []) {
  if (isJsx(node)) out.push(node);
  else ts.forEachChild(node, (child) => void jsxIn(child, out));
  return out;
}
// The items a list of JSX children makes: fragments are opened (LayoutRow
// flattens them), text is skipped.
function itemsOf(children) {
  const out = [];
  for (const child of children) {
    if (ts.isJsxText(child)) continue;
    if (ts.isJsxExpression(child)) {
      if (child.expression) for (const node of jsxIn(child.expression)) out.push(...(ts.isJsxFragment(node) ? itemsOf(node.children) : [node]));
      continue;
    }
    if (ts.isJsxFragment(child)) out.push(...itemsOf(child.children));
    else out.push(child);
  }
  return out;
}
// Whether LayoutRow finds an id: <LayoutItem>/<FilterItem>, a copyId, or a
// <T id> among its children.
function hasId(node) {
  if (ts.isJsxFragment(node)) return node.children.some((child) => childHasId(child));
  const tag = tagName(node);
  if (ITEM_TAGS.has(tag) || ID_COMPONENTS.has(tag)) return true;
  if (tag === "T" && attribute(node, "id")) return true;
  if (attribute(node, "copyId")) return true;
  if (ts.isJsxElement(node) && node.children.some((child) => childHasId(child))) return true;
  // A label, placeholder, summary or title given as JSX (a FormField's label).
  return LABEL_PROPS.some((name) => {
    const value = attribute(node, name)?.initializer;
    return Boolean(value && ts.isJsxExpression(value) && value.expression && jsxIn(value.expression).some(hasId));
  });
}
function childHasId(child) {
  if (ts.isJsxText(child)) return false;
  if (ts.isJsxExpression(child)) return child.expression ? jsxIn(child.expression).some(hasId) : false;
  return hasId(child);
}

// `overrides`: file path → source text, for tests.
export function layoutRowCoverage(root, overrides = {}) {
  const paths = [...new Set([...files(join(root, "src")), ...Object.keys(overrides)])];
  const parsed = paths.map((file) => ({
    file,
    ast: ts.createSourceFile(file, overrides[file] ?? readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX),
  }));
  // Components that pass their children into a PageHeader.
  const containers = new Set(["PageHeader"]);
  for (const { ast } of parsed) {
    const visit = (node) => {
      const name = ts.isFunctionDeclaration(node) && node.name ? node.name.text
        : ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) ? node.name.text : null;
      if (name && /^[A-Z]/.test(name)) {
        const passes = (inner) => {
          if (ts.isJsxElement(inner) && tagName(inner) === "PageHeader"
            && inner.children.some((child) => ts.isJsxExpression(child) && child.expression?.getText() === "children")) return true;
          return ts.forEachChild(inner, passes) ?? false;
        };
        if (passes(node)) containers.add(name);
      }
      ts.forEachChild(node, visit);
    };
    visit(ast);
  }
  const missing = [];
  for (const { file, ast } of parsed) {
    const where = (node) => `${relative(root, file).replaceAll("\\", "/")}:${ast.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
    const check = (items, container) => {
      for (const item of items) {
        if (!ts.isJsxFragment(item) && tagName(item) === HEADER_RULE) {
          for (const name of HEADER_RULE_PROPS) {
            const value = attribute(item, name)?.initializer;
            if (value && ts.isJsxExpression(value) && value.expression)
              check(jsxIn(value.expression).flatMap((n) => (ts.isJsxFragment(n) ? itemsOf(n.children) : [n])), `${HEADER_RULE} ${name}`);
          }
        } else if (!hasId(item)) missing.push(`${where(item)}: <${ts.isJsxFragment(item) ? "" : tagName(item)}> in <${container}> needs a <LayoutItem id> or a <T id> inside it.`);
      }
    };
    const visit = (node) => {
      if (ts.isJsxElement(node)) {
        const tag = tagName(node);
        if (containers.has(tag) && !(tag === "PageHeader" && file.endsWith("components/shared/index.tsx"))) check(itemsOf(node.children), tag);
        if (tag === "FilterBar" && !attribute(node, "table")) check(itemsOf(node.children), tag);
      }
      if ((ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) && tagName(node) === "Section") {
        const action = attribute(node, "action");
        if (action?.initializer && ts.isJsxExpression(action.initializer) && action.initializer.expression)
          check(jsxIn(action.initializer.expression).flatMap((n) => (ts.isJsxFragment(n) ? itemsOf(n.children) : [n])), "Section action");
      }
      ts.forEachChild(node, visit);
    };
    visit(ast);
  }
  return { missing, containers: [...containers].sort() };
}
