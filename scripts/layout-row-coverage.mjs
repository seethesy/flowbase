// Every button, toggle or filter in a page's action row, a card
// heading's actions (<Section action>) or a filter bar must be a layout item
// the Admin can move, style and delete in live edit. LayoutRow (src/app/
// live-edit/layout-row.tsx) finds an item's id in a <LayoutItem id>, a
// <FilterItem>, a copyId, or the first <T id> inside it; a child with none of
// those can't be edited, so this scan reports it.
//
// Containers: <PageHeader> children (with a <RecordHeaderActions>'s `main`,
// `edit` and `page`), <Section action={…}>, and any component
// that passes its own `children` into a PageHeader (EventsHeading and the like).
//
// Every filter in a <FilterBar> must be a <FilterItem>, so the Admin can hide
// and delete it, and the values it sets must be in the bar's `state`, so a
// filter off the bar stops filtering. Other controls there (a view toggle) are
// <LayoutItem>s; a result count (words alone) stays where the code puts it.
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
const HEADER_RULE_PROPS = ["main", "edit", "page"];
// Props LayoutRow also searches for a <T id> (rowItemOf in layout-row.tsx).
const LABEL_PROPS = ["label", "placeholder", "summary", "title"];
// Tags that only show words, and the controls a filter is made of.
const WORD_TAGS = new Set(["span", "small", "b", "T", "LabelT", "Plural"]);
const FILTER_CONTROLS = new Set(["Dropdown", "MultiFilter", "SearchInput", "DateFilter", "Select", "PeoplePicker", "SegmentedControl", "RoundCheck", "input", "select"]);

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

// Every tag in a node, itself included.
function tagsIn(node, out = []) {
  if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) out.push(tagName(node));
  ts.forEachChild(node, (child) => void tagsIn(child, out));
  return out;
}
const textOf = (attr) => (attr?.initializer && ts.isStringLiteral(attr.initializer) ? attr.initializer.text : null);
// The keys a bar's `state` holds, from the useFilterSet({…}) or
// paramFilters([…]) it comes from in the same file; null when it is built
// another way.
function stateKeys(expression, ast) {
  if (ts.isIdentifier(expression)) {
    let found = null;
    const visit = (node) => {
      if (ts.isVariableDeclaration(node) && node.initializer && node.name.getText() === expression.text && node.pos < expression.pos) found = node.initializer;
      ts.forEachChild(node, visit);
    };
    visit(ast);
    return found && stateKeys(found, ast);
  }
  if (ts.isCallExpression(expression)) {
    const [first] = expression.arguments;
    const name = expression.expression.getText();
    if (name === "paramFilters" && ts.isArrayLiteralExpression(first)) return first.elements.map((each) => each.text);
    if (name === "useFilterSet" && ts.isObjectLiteralExpression(first)) return first.properties.flatMap((each) => (each.name ? [each.name.getText()] : []));
    return null;
  }
  // `{ ...filters, also: more }`
  if (ts.isObjectLiteralExpression(expression) && expression.properties.some(ts.isSpreadAssignment)) {
    const parts = expression.properties.map((each) => stateKeys(ts.isSpreadAssignment(each) ? each.expression : each.initializer, ast));
    return parts.includes(null) ? null : parts.flat();
  }
  return null;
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
    const checkBar = (bar) => {
      const state = attribute(bar, "state")?.initializer?.expression;
      const keys = state ? stateKeys(state, ast) : null;
      const ids = new Set();
      for (const item of itemsOf(bar.children)) {
        const tag = ts.isJsxFragment(item) ? "" : tagName(item);
        const say = (problem) => missing.push(`${where(item)}: <${tag}> in <FilterBar> ${problem}`);
        if (tag === "LayoutItem") {
          if (tagsIn(item).some((each) => FILTER_CONTROLS.has(each))) say("holds a filter: use <FilterItem id name>.");
          continue;
        }
        if (tag !== "FilterItem") {
          if (!tagsIn(item).every((each) => WORD_TAGS.has(each))) say("needs a <FilterItem id name> around it (a <LayoutItem id> when it isn't a filter).");
          continue;
        }
        const id = textOf(attribute(item, "id"));
        if (!id || ids.has(id)) { say("needs an id of its own."); continue; }
        ids.add(id);
        if (attribute(bar, "table") && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) say(`needs an id in lower-case words joined by "-", not "${id}".`);
        if (!state) { say("needs the bar's state, so it stops filtering when it is off the bar."); continue; }
        const given = attribute(item, "keys")?.initializer?.expression;
        for (const key of given ? given.elements.map((each) => each.text) : [id])
          if (keys && !keys.includes(key)) say(`sets "${key}", which isn't in the bar's state.`);
      }
    };
    const visit = (node) => {
      if (ts.isJsxElement(node)) {
        const tag = tagName(node);
        if (containers.has(tag) && !(tag === "PageHeader" && file.endsWith("components/shared/index.tsx"))) check(itemsOf(node.children), tag);
        if (tag === "FilterBar") checkBar(node);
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
