// Start Case for the app's labels (docs/design-standards.md, "Content and
// microcopy"): headings, titles, buttons, tabs, menu items, sidebar links,
// column headers, field labels, chips and dialog titles capitalise every word
// but the small ones; full sentences (hints, placeholders, messages, errors,
// empty-state text) read as written.
//
// This file finds the built-in texts under src/ and shared/, says which are
// labels from where each one sits, and rewrites a label that is not in Start
// Case. tests/core/label-case.test.ts fails on one.
//
// List the labels to fix:  node scripts/label-case.mjs
// Fix them in place:       node scripts/label-case.mjs --fix
// List what it can't place: node scripts/label-case.mjs --unplaced
//
// A text is judged where it sits. One that opens with a value ("${label} Hour",
// "{tab} Tab Options") is a label when its position is a label's. A text no
// rule places is not checked: the run says how many there are.
//
// The rules (which tags, props and names hold a label or a sentence), the
// folders left alone and the texts that keep their own wording are in
// scripts/label-case.json.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const config = JSON.parse(readFileSync(new URL("./label-case.json", import.meta.url), "utf8"));
const set = (list) => new Set(list ?? []);

// Lowercase inside a label, capitalised when they come first.
export const SMALL_WORDS = ["of", "and", "the", "to", "for", "in", "on", "a", "an", "or"];
const small = set(SMALL_WORDS);
const keep = set(config.keep);

// One piece of a text as it is written in the source: an escape or entity
// (kept), a {value} (kept) or a word.
const TOKEN =
  /(\\u\{[0-9a-fA-F]+\}|\\u[0-9a-fA-F]{4}|\\x[0-9a-fA-F]{2}|\\.|&#?[A-Za-z0-9]+;)|(\{[A-Za-z_][A-Za-z0-9_]*\})|((?<![\p{L}\p{N}'’]|&apos;|&#39;|&rsquo;)\p{L}[\p{L}\p{N}'’]*)/gu;
// A web or email address: kept as written.
const ADDRESS = /@|:\/\/|^www\./;

// A text in Start Case: every word capitalised but the small ones, which are
// capitalised only when they come first or follow a hyphen (Add-On). The rest
// of a word keeps its spelling (BEO, DocuSign, iCal).
export function startCase(source) {
  // A template's values (${…}) are code: set aside, then put back.
  const values = [];
  let text = "";
  for (let at = 0; at < source.length; ) {
    if (source.startsWith("${", at)) {
      let depth = 0;
      let end = at + 1;
      for (; end < source.length; end += 1) {
        if (source[end] === "{") depth += 1;
        else if (source[end] === "}" && (depth -= 1) === 0) break;
      }
      values.push(source.slice(at, end + 1));
      text += `{__${values.length - 1}}`;
      at = end + 1;
    } else {
      text += source[at];
      at += 1;
    }
  }
  let first = true;
  const cased = text.replace(/\S+/g, (chunk) => {
    if (ADDRESS.test(chunk)) {
      first = false;
      return chunk;
    }
    return chunk.replace(TOKEN, (match, escape, value, word, offset) => {
      if (escape) return match;
      const wasFirst = first;
      first = false;
      if (value) return match;
      const before = chunk[offset - 1];
      const after = chunk[offset + word.length];
      // A word glued to a value ("v{version}") and a file ending (".docx").
      if (before === "}" || after === "{" || before === ".") return word;
      if (keep.has(word)) return word;
      const lower = word.toLowerCase();
      if (small.has(lower) && !wasFirst && before !== "-") return lower;
      // A name that starts lowercase on purpose (iCal).
      if (/^\p{Ll}/u.test(word) && /\p{Lu}/u.test(word)) return word;
      return word[0].toUpperCase() + word.slice(1);
    });
  });
  return cased.replace(/\{__(\d+)\}/g, (_, index) => values[Number(index)]);
}

const rules = config.rules;
const LABEL_TAGS = set(rules.labelTags);
const SENTENCE_TAGS = set(rules.sentenceTags);
const DOCUMENT_TAGS = set(rules.documentTags);
const LABEL_ROLES = set(rules.labelRoles);
const SENTENCE_ROLES = set(rules.sentenceRoles);
const LABEL_ATTRS = set(rules.labelAttrs);
const SENTENCE_ATTRS = set(rules.sentenceAttrs);
const LABEL_PROPS = set(rules.labelProps);
const SENTENCE_PROPS = set(rules.sentenceProps);
const LABEL_CALLS = set(rules.labelCalls);
const SENTENCE_CALLS = set(rules.sentenceCalls);
const PASS_CALLS = set(rules.passCalls);
const LABEL_NAMES = new RegExp(`(${rules.labelNames.join("|")})$`, "i");
const SENTENCE_NAMES = new RegExp(`(${rules.sentenceNames.join("|")})$`, "i");
// Texts that keep their wording: the listed sentences, and the values a settings list starts with (they are data, written as the database holds them).
const SENTENCES = set([...(config.sentences ?? []), ...(config.data ?? [])]);

// "badge" matches the class badge; "*-heading" and "card-chip*" match by end and start.
const classRule = (className, list) =>
  list.find((entry) =>
    className.split(/\s+/).some((part) =>
      entry.startsWith("*") ? part.endsWith(entry.slice(1)) : entry.endsWith("*") ? part.startsWith(entry.slice(0, -1)) : part === entry,
    ),
  );

const unwrap = (node) => {
  while (node && (ts.isParenthesizedExpression(node) || ts.isJsxExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node))) node = node.expression;
  return node;
};
const isString = (node) => Boolean(node) && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node));
const literal = (node) => {
  const inner = unwrap(node);
  return isString(inner) ? inner.text : null;
};
const tagName = (node) =>
  ts.isJsxElement(node) ? node.openingElement.tagName.getText() : ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node) ? node.tagName.getText() : null;
const attributesOf = (node) =>
  ts.isJsxElement(node) ? node.openingElement.attributes : ts.isJsxSelfClosingElement(node) ? node.attributes : null;
const attribute = (node, name) =>
  attributesOf(node)?.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText() === name)?.initializer;
const propertyName = (node) => node.name.getText().replace(/^["']|["']$/g, "");

// What a text is, from where it sits: walk up from it until a tag, a prop, a
// call or a variable's name decides. A text inside a printed document is left
// alone whatever holds it.
function position(node, file) {
  let found = null;
  const decide = (role, why) => {
    found ??= { role, why };
  };
  const extra = rules.files?.[file] ?? {};
  let child = node;
  for (let parent = node.parent; parent && !ts.isSourceFile(parent); child = parent, parent = parent.parent) {
    const tag = tagName(parent);
    if (tag && DOCUMENT_TAGS.has(tag)) return { role: "document", why: `<${tag}>` };
    if (found) continue;
    if (ts.isJsxAttribute(parent)) {
      const name = parent.name.getText();
      const owner = `${tagName(parent.parent.parent) ?? ""}@${name}`;
      if (SENTENCE_ATTRS.has(owner)) decide("sentence", owner);
      else if (LABEL_ATTRS.has(owner)) decide("label", owner);
      else if (SENTENCE_ATTRS.has(name)) decide("sentence", `@${name}`);
      else if (LABEL_ATTRS.has(name)) decide("label", `@${name}`);
      else decide("unknown", owner);
    } else if (ts.isPropertyAssignment(parent) && parent.initializer === child) {
      const name = propertyName(parent);
      // The call the object is handed to, as in showToast({ lead }).
      let call = parent.parent?.parent;
      while (call && (ts.isParenthesizedExpression(call) || ts.isAsExpression(call))) call = call.parent;
      const callee = call && ts.isCallExpression(call) ? `${call.expression.getText().split(".").pop()}:${name}` : null;
      // An option's or menu item's plain `text` is its label again, for typing ahead.
      const twin = name === "text" && parent.parent.properties.some((other) => other.name && propertyName(other) === "label");
      if (twin) decide("label", ":text beside :label");
      else if (callee && SENTENCE_PROPS.has(callee)) decide("sentence", callee);
      else if (callee && LABEL_PROPS.has(callee)) decide("label", callee);
      else if (SENTENCE_PROPS.has(name)) decide("sentence", `:${name}`);
      else if (LABEL_PROPS.has(name) || extra.labelProps?.includes(name)) decide("label", `:${name}`);
    } else if (tag) {
      if (ts.isJsxElement(parent) && parent.openingElement === child) continue;
      const className = literal(attribute(parent, "className")) ?? "";
      const role = literal(attribute(parent, "role")) ?? "";
      const sentenceClass = classRule(className, rules.sentenceClasses);
      const labelClass = classRule(className, rules.labelClasses);
      if (sentenceClass) decide("sentence", `.${sentenceClass}`);
      else if (labelClass) decide("label", `.${labelClass}`);
      else if (SENTENCE_ROLES.has(role)) decide("sentence", `[${role}]`);
      else if (LABEL_ROLES.has(role)) decide("label", `[${role}]`);
      else if (SENTENCE_TAGS.has(tag)) decide("sentence", `<${tag}>`);
      else if (LABEL_TAGS.has(tag)) decide("label", `<${tag}>`);
    } else if (ts.isCallExpression(parent) && parent.arguments.includes(child)) {
      const callee = parent.expression.getText().split(".").pop();
      if (SENTENCE_CALLS.has(callee)) decide("sentence", `${callee}()`);
      else if (LABEL_CALLS.has(callee) || extra.labelCalls?.includes(callee)) decide("label", `${callee}()`);
      // A callback's JSX belongs where the call sits; any other argument is the call's own business.
      else if (!ts.isArrowFunction(child) && !ts.isFunctionExpression(child) && !PASS_CALLS.has(callee)) decide("unknown", `${callee}()`);
    } else if (ts.isVariableDeclaration(parent) && parent.initializer === child) {
      const name = parent.name.getText();
      if (SENTENCE_NAMES.test(name)) decide("sentence", `=${name}`);
      else if (LABEL_NAMES.test(name)) decide("label", `=${name}`);
      else decide("unknown", `=${name}`);
    } else if (ts.isFunctionDeclaration(parent) || ts.isMethodDeclaration(parent)) {
      decide("unknown", `in ${parent.name?.getText() ?? "a function"}`);
    }
  }
  return found ?? { role: "unknown", why: "top level" };
}

const SENTENCE_END = /[.!?]["'”’)]?(\s*\*)?\s*$|[.!?]\s+\p{Lu}/u;
const PROGRESS = /^\p{Lu}\p{Ll}+ing\b.*(…|\.\.\.)(\s|$)/u;
const COUNT = /^\{[A-Za-z]*[cC]ount\}/;
const STARTS_WITH_VALUE = /^(\$\{|\{[A-Za-z_][A-Za-z0-9_]*\})/;
// The first letter a reader sees, values and symbols aside.
const firstLetter = (text) => text.replace(/\{[A-Za-z_][A-Za-z0-9_]*\}/g, "").match(/\p{L}/u)?.[0] ?? "";

// A text that reads as a sentence or a piece of one wherever it sits: it ends
// like a sentence, reports progress ("Loading…"), counts ("{count} rows") or
// starts lowercase with a word of its own ("per guest").
export function sentenceShape(text) {
  if (SENTENCE_END.test(text)) return "ends like a sentence";
  if (PROGRESS.test(text)) return "reports progress";
  if (COUNT.test(text)) return "starts with a count";
  // A text that opens with a value ("${label} hour", "{tab} tab options") is judged by where it sits.
  if (!STARTS_WITH_VALUE.test(text) && /^\p{Ll}/u.test(firstLetter(text))) return "starts lowercase";
  return null;
}

// A plain string is display text only when it reads like some: several words,
// the first not lowercase.
const DISPLAY_TEXT = /^[\p{Lu}\p{N}(+{«“"'][^\n]*\s\S/u;
const PLAIN = /^(prop|arg|array|const|return|arrow)\b/;

// Every built-in text in one source file: where it is, what it says and what
// it is. `role` is "label", "sentence", "document" (inside a printed document)
// or "unknown" (nothing around it says); `raw` is the text as written between
// `start` and `end`.
export function scanSource(file, text) {
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const sites = [];
  const add = (how, id, start, end, node) => {
    const raw = text.slice(start, end);
    if (!/\p{L}/u.test(raw)) return;
    if (PLAIN.test(how) && !DISPLAY_TEXT.test(raw)) return;
    const shown = raw.replace(/\s+/g, " ").trim();
    let { role, why } = position(node, file);
    const shape = sentenceShape(shown);
    if (role !== "document") {
      if (id?.endsWith(".placeholder")) [role, why] = ["sentence", "a placeholder's key"];
      else if (SENTENCES.has(shown)) [role, why] = ["sentence", "listed in scripts/label-case.json"];
      else if (shape && role !== "sentence") [role, why] = ["sentence", `${shape} (${why})`];
      // Only a prop, an attribute or a listed call says a plain string is a label.
      else if (role === "label" && /^(const|return|arrow|array|arg)\b/.test(how) && !why.endsWith("()")) [role, why] = ["unknown", `a plain string (${why})`];
    }
    sites.push({ file, line: source.getLineAndCharacterOfPosition(start).line + 1, how, id: id ?? "", start, end, raw, text: shown, role, why });
  };
  const inside = (node) => [node.getStart() + 1, node.getEnd() - 1];
  const trimmed = (node) => [
    node.getFullStart() + node.text.length - node.text.trimStart().length,
    node.getEnd() - (node.text.length - node.text.trimEnd().length),
  ];
  const visit = (node) => {
    const tag = tagName(node);
    if (tag === "T" && ts.isJsxElement(node)) {
      const id = literal(attribute(node, "id")) ?? "";
      const children = node.children.filter((child) => !(ts.isJsxText(child) && !child.text.trim()));
      if (children.length === 1) {
        const only = children[0];
        if (ts.isJsxText(only)) add("T", id, ...trimmed(only), node);
        else if (isString(unwrap(only))) add("T", id, ...inside(unwrap(only)), node);
      }
      return;
    }
    if (tag === "Plural") {
      const id = literal(attribute(node, "id"));
      for (const form of ["one", "other"]) {
        const value = unwrap(attribute(node, form));
        if (isString(value)) add("Plural", id ? `${id}.${form}` : "", ...inside(value), node);
      }
      return;
    }
    if (ts.isCallExpression(node) && node.expression.getText() === "useCopy") {
      const value = unwrap(node.arguments[1]);
      if (isString(value)) add("useCopy", literal(node.arguments[0]) ?? "", ...inside(value), node);
      return;
    }
    if (ts.isJsxText(node) && node.text.trim()) {
      if (!["style", "script", "title"].includes(tagName(node.parent) ?? "")) add("text", "", ...trimmed(node), node);
    } else if (isString(node) || ts.isTemplateExpression(node)) place(node);
    ts.forEachChild(node, visit);
  };
  // A string (or a template with values in it) a screen can show: an
  // attribute's or a property's value, a JSX child, what an arrow or a function
  // returns, an item of a list, a constant or an argument; also as a ?: branch,
  // the right of && || ?? or a value inside a template.
  const place = (node) => {
      let via = node;
      let holder = node.parent;
      while (holder && (ts.isParenthesizedExpression(holder) || ts.isConditionalExpression(holder) || ts.isBinaryExpression(holder) || ts.isTemplateSpan(holder) || ts.isTemplateExpression(holder))) {
        if (ts.isConditionalExpression(holder) && holder.condition === via) return;
        if (ts.isBinaryExpression(holder)) {
          const operator = holder.operatorToken.kind;
          const joins = [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken];
          if (!joins.includes(operator) || (holder.left === via && operator === ts.SyntaxKind.AmpersandAmpersandToken)) return;
        }
        via = holder;
        holder = holder.parent;
      }
      if (!holder) return;
      const attr = ts.isJsxAttribute(holder) ? holder : ts.isJsxExpression(holder) && ts.isJsxAttribute(holder.parent) ? holder.parent : null;
      if (attr) {
        const name = attr.name.getText();
        const owner = `${tagName(attr.parent.parent) ?? ""}@${name}`;
        if ([name, owner].some((key) => LABEL_ATTRS.has(key) || SENTENCE_ATTRS.has(key))) add(`attr ${name}`, "", ...inside(node), node);
      } else if (ts.isJsxExpression(holder)) add("child", "", ...inside(node), node);
      else if (ts.isPropertyAssignment(holder) && holder.initializer === via) add(`prop ${propertyName(holder)}`, "", ...inside(node), node);
      else if (ts.isArrowFunction(holder) && holder.body === via) add("arrow", "", ...inside(node), node);
      else if (ts.isReturnStatement(holder)) add("return", "", ...inside(node), node);
      else if (ts.isArrayLiteralExpression(holder)) add("array", "", ...inside(node), node);
      else if (ts.isVariableDeclaration(holder)) add("const", "", ...inside(node), node);
      else if (ts.isCallExpression(holder) && holder.arguments.includes(via)) add(`arg ${holder.expression.getText().split(".").pop()}`, "", ...inside(node), node);
  };
  visit(source);
  return sites;
}

function sourceFiles(dir) {
  return readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return sourceFiles(path);
      return /\.tsx?$/.test(path) && !path.endsWith(".d.ts") ? [path] : [];
    });
}
const posix = (path) => path.replace(/\\/g, "/");
const skipped = (file) => config.skip.some((entry) => (entry.endsWith("/") ? file.startsWith(entry) : file === entry));

// The scanned files under src/ and shared/, printed documents and fixtures aside.
export function labelFiles(root = ".") {
  return ["src", "shared"].flatMap((dir) => sourceFiles(join(root, dir)).map((path) => posix(relative(root, path)))).filter((file) => !skipped(file));
}

// Every text site. A wording key has one default, so a text that shares its
// key with a label is a label too, wherever it sits.
export function scanLabels(root = ".") {
  const sites = labelFiles(root).flatMap((file) => scanSource(file, readFileSync(join(root, file), "utf8")));
  const labelIds = new Set(sites.filter((site) => site.id && site.role === "label").map((site) => site.id));
  for (const site of sites) {
    if (site.role === "label" || !labelIds.has(site.id) || SENTENCES.has(site.text) || sentenceShape(site.text)) continue;
    site.role = "label";
    site.why = "a label's wording key";
  }
  return sites;
}

// The labels that are not in Start Case.
export const labelProblems = (root = ".") => scanLabels(root).filter((site) => site.role === "label" && startCase(site.raw) !== site.raw);

// The texts no rule places (a plain constant, a function's return, a span with
// no class of its own) that are not in Start Case and do not read as a
// sentence. The check cannot tell whether one is a label, so it passes them and
// says how many there are; a person reads the list.
export const unplacedTexts = (root = ".") => scanLabels(root).filter((site) => site.role === "unknown" && startCase(site.raw) !== site.raw);

// Rewrites, file by file, every label that is not in Start Case, and every
// other text `also` says is one. Returns what changed.
export function fixLabels(root = ".", also = () => false) {
  const changed = [];
  // A text inside another (a value of a template) goes first; the outer one follows in the next pass.
  for (let pass = 0; pass < 4; pass += 1) {
    const byFile = new Map();
    for (const site of scanLabels(root)) {
      if ((site.role !== "label" && !also(site)) || startCase(site.raw) === site.raw) continue;
      byFile.set(site.file, [...(byFile.get(site.file) ?? []), site]);
    }
    if (!byFile.size) break;
    for (const [file, all] of byFile) {
      const sites = all.filter((site) => !all.some((other) => other !== site && other.start >= site.start && other.end <= site.end));
      const path = join(root, file);
      let text = readFileSync(path, "utf8");
      for (const site of sites.sort((a, b) => b.start - a.start)) {
        const next = startCase(site.raw);
        text = text.slice(0, site.start) + next + text.slice(site.end);
        changed.push({ ...site, next: next.replace(/\s+/g, " ").trim() });
      }
      writeFileSync(path, text);
    }
  }
  return changed.reverse();
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  if (process.argv.includes("--fix")) {
    const changed = fixLabels(".");
    for (const site of changed) console.log(`${site.file}:${site.line}  "${site.text}" → "${site.next}"`);
    console.log(changed.length ? `Put ${changed.length} labels in Start Case. Update the tests that name them.` : "Every label is in Start Case.");
  } else if (process.argv.includes("--unplaced")) {
    const unplaced = unplacedTexts(".");
    for (const site of unplaced) console.log(`${site.file}:${site.line}  "${site.text}"  (${site.why})`);
    console.log(`${unplaced.length} texts sit where no rule says label or sentence. Convert a label by hand; a rule in scripts/label-case.json places the rest of its kind.`);
  } else {
    const problems = labelProblems(".");
    for (const site of problems) console.log(`${site.file}:${site.line}  "${site.text}" → "${startCase(site.raw).replace(/\s+/g, " ").trim()}"  (${site.why})`);
    if (problems.length) {
      console.error(
        `${problems.length} labels are not in Start Case. Run \`node scripts/label-case.mjs --fix\`, or list a text that is a sentence under "sentences" in scripts/label-case.json.`,
      );
      process.exit(1);
    }
    console.log("Every label is in Start Case.");
    const unplaced = unplacedTexts(".").length;
    if (unplaced) console.log(`Not checked: ${unplaced} texts that sit where no rule says label or sentence (\`node scripts/label-case.mjs --unplaced\` lists them).`);
  }
}
