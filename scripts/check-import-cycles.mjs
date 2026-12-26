// `npm run check:cycles` (CI `static`, `npm run verify`): files don't import
// each other in a circle. In a circle a value can be read before it is ready, a
// small test loads half the app, and the development server reloads the whole
// page for a small edit.
//
// Outside worker/ no file may reach itself through other files. Imports of
// types only don't count, nor does anything loaded late with `import()`.
//
// worker/ still has circles, so there only a new link is refused: one between
// two files that weren't linked where the branch left `main`
// (scripts/main-base.mjs), lying inside a circle. A new late import counts too,
// or it would be the way past the check. A file that was renamed, or split off
// from another, counts as the old file; a split is recognized by the top-level
// names the new file took over, because git doesn't see it. Links between the
// files of worker/db/schema/ don't count: Drizzle reads a foreign key's table late.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { posix } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { fileAt, mainBase } from "./main-base.mjs";

const WORKER = "worker/";
const SCHEMA = "worker/db/schema/";
export const isCode = (file) => /\.(?:tsx?|m?js)$/.test(file) && !/\.d\.ts$/.test(file);

const KINDS = { ts: ts.ScriptKind.TS, tsx: ts.ScriptKind.TSX, js: ts.ScriptKind.JSX, mjs: ts.ScriptKind.JS };

// ---- Reading one file -----------------------------------------------------------

// The names a declaration's left side makes: `a`, `{ a, b: c }`, `[a]`.
function boundNames(name) {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap((element) => (ts.isBindingElement(element) ? boundNames(element.name) : []));
}

// The identifiers a file uses as values, not only as types. The compiler drops
// an import that is used in types alone, with or without the word `type`.
function valueNames(source) {
  const names = new Set();
  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return;
    if (ts.isHeritageClause(node)) {
      if (node.token === ts.SyntaxKind.ExtendsKeyword) node.types.forEach((type) => visit(type.expression));
      return;
    }
    if (ts.isExpressionWithTypeArguments(node)) return visit(node.expression);
    if (ts.isTypeNode(node)) return;
    if (ts.isPropertyAccessExpression(node)) return visit(node.expression);
    if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name)) return visit(node.initializer);
    if (ts.isExportDeclaration(node)) {
      if (!node.moduleSpecifier && !node.isTypeOnly && node.exportClause)
        for (const part of node.exportClause.elements) if (!part.isTypeOnly) names.add((part.propertyName ?? part.name).text);
      return;
    }
    if (ts.isIdentifier(node)) names.add(node.text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return names;
}

// What one file imports, passes on and declares:
// - imports: { spec, line, late, names }, `names` being what is taken ("*" for
//   all of it), empty when the file is only run;
// - passes: exported name -> { spec, name } of the import it comes from;
// - stars: the files of `export * from`;
// - values, types: the names declared at the top level.
export function readImports(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, KINDS[file.split(".").pop()]);
  const out = { imports: [], passes: new Map(), stars: [], values: new Set(), types: new Set() };
  const typed = /\.tsx?$/.test(file);
  const lineOf = (node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  const used = typed ? valueNames(source) : null;
  // Local name -> the import it comes from.
  const imported = new Map();

  for (const node of source.statements) {
    if (ts.isImportDeclaration(node)) {
      const spec = node.moduleSpecifier.text;
      const clause = node.importClause;
      const taken = [];
      if (clause?.name) taken.push({ local: clause.name.text, name: "default" });
      if (clause?.namedBindings && ts.isNamespaceImport(clause.namedBindings)) taken.push({ local: clause.namedBindings.name.text, name: "*" });
      else for (const part of clause?.namedBindings?.elements ?? [])
        if (!part.isTypeOnly) taken.push({ local: part.name.text, name: (part.propertyName ?? part.name).text });
      if (clause?.isTypeOnly) continue;
      for (const { local, name } of taken) imported.set(local, { spec, name });
      const names = taken.filter(({ local }) => !used || used.has(local)).map(({ name }) => name);
      if (!clause || names.length) out.imports.push({ spec, line: lineOf(node), late: false, names });
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      if (node.isTypeOnly) continue;
      const spec = node.moduleSpecifier.text;
      const names = [];
      if (!node.exportClause) {
        out.stars.push(spec);
        names.push("*");
      } else if (ts.isNamespaceExport(node.exportClause)) names.push("*");
      else for (const part of node.exportClause.elements) {
        if (part.isTypeOnly) continue;
        const name = (part.propertyName ?? part.name).text;
        out.passes.set(part.name.text, { spec, name });
        names.push(name);
      }
      if (names.length) out.imports.push({ spec, line: lineOf(node), late: false, names });
    } else if (ts.isVariableStatement(node)) {
      for (const declaration of node.declarationList.declarations) for (const name of boundNames(declaration.name)) out.values.add(name);
    } else if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) out.types.add(node.name.text);
    else if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isEnumDeclaration(node)) && node.name) out.values.add(node.name.text);
  }
  for (const node of source.statements)
    if (ts.isExportDeclaration(node) && !node.moduleSpecifier && !node.isTypeOnly)
      for (const part of node.exportClause.elements) {
        const from = imported.get((part.propertyName ?? part.name).text);
        if (from) out.passes.set(part.name.text, from);
      }

  if (text.includes("import(")) {
    const visit = (node) => {
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0]))
        out.imports.push({ spec: node.arguments[0].text, line: lineOf(node), late: true, names: [] });
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return out;
}

// ---- The links between files ----------------------------------------------------

// The file a relative import names, or null for a package, a stylesheet or JSON.
export function resolveImport(from, spec, has) {
  if (!spec.startsWith(".")) return null;
  const path = posix.join(posix.dirname(from), spec.replace(/\?.*$/, ""));
  const tries = [path, ...[".ts", ".tsx", ".js", ".mjs"].map((end) => path + end), path.replace(/\.js$/, ".ts"), path.replace(/\.js$/, ".tsx"),
    ...["index.ts", "index.tsx", "index.js", "index.mjs"].map((index) => posix.join(path, index))];
  return tries.find((file) => has(file)) ?? null;
}

// { files, links }: every file as read, and per file its links by the file
// they lead to: { to, line, late, names }. A pair linked both ways of loading
// counts as linked at once. `files` maps a path to its text.
export function readGraph(files) {
  const read = new Map([...files].map(([file, text]) => [file, readImports(file, text)]));
  const has = (file) => read.has(file);
  const graph = { files: read, links: new Map() };
  for (const [file, { imports }] of read) {
    const links = new Map();
    for (const { spec, line, late, names } of imports) {
      const to = resolveImport(file, spec, has);
      if (!to || to === file) continue;
      // Only names that are types where they are defined: nothing is loaded.
      const values = names.filter((name) => !isTypeIn(graph, to, name));
      if (names.length && !values.length) continue;
      const known = links.get(to);
      if (!known || (known.late && !late)) links.set(to, { to, line, late, names: values });
      else if (!late) known.names.push(...values.filter((name) => !known.names.includes(name)));
    }
    graph.links.set(file, links);
  }
  return graph;
}

// The file that defines an exported name, following the files that only pass it
// on: { file, type }, or null when it can't be told.
export function definedIn(graph, file, name, seen = new Set()) {
  if (name === "*" || seen.has(`${file} ${name}`)) return null;
  seen.add(`${file} ${name}`);
  const read = graph.files.get(file);
  if (!read) return null;
  const next = (spec, wanted) => {
    const to = resolveImport(file, spec, (path) => graph.files.has(path));
    return to && definedIn(graph, to, wanted, seen);
  };
  const passed = read.passes.get(name);
  if (passed) return next(passed.spec, passed.name);
  if (read.values.has(name)) return { file, type: false };
  if (read.types.has(name)) return { file, type: true };
  for (const spec of read.stars) {
    const found = next(spec, name);
    if (found) return found;
  }
  return null;
}
const isTypeIn = (graph, file, name) => definedIn(graph, file, name)?.type === true;

// ---- Circles --------------------------------------------------------------------

// Groups of files that all reach each other (Tarjan), without the single files.
// `next` gives the files a file leads to.
export function circleGroups(files, next) {
  const order = new Map();
  const low = new Map();
  const stack = [];
  const open = new Set();
  const groups = [];
  const enter = (file) => {
    order.set(file, order.size);
    low.set(file, order.get(file));
    stack.push(file);
    open.add(file);
    return { file, rest: next(file)[Symbol.iterator]() };
  };
  for (const start of files) {
    if (order.has(start)) continue;
    const path = [enter(start)];
    while (path.length) {
      const { file, rest } = path[path.length - 1];
      const step = rest.next();
      if (!step.done) {
        if (!order.has(step.value)) path.push(enter(step.value));
        else if (open.has(step.value)) low.set(file, Math.min(low.get(file), order.get(step.value)));
        continue;
      }
      path.pop();
      const parent = path[path.length - 1]?.file;
      if (parent) low.set(parent, Math.min(low.get(parent), low.get(file)));
      if (low.get(file) !== order.get(file)) continue;
      const group = stack.splice(stack.indexOf(file));
      group.forEach((member) => open.delete(member));
      if (group.length > 1) groups.push(group.sort());
    }
  }
  return groups;
}

// The shortest way from one file to another, both included, or null.
function shortestWay(from, to, next) {
  const before = new Map([[from, null]]);
  for (const file of before.keys()) {
    if (file === to) {
      const way = [];
      for (let at = to; at !== null; at = before.get(at)) way.unshift(at);
      return way;
    }
    for (const other of next(file)) if (!before.has(other)) before.set(other, file);
  }
  return null;
}

// One circle in words: each link with its file, line and names, then what to do.
// `way` lists the files in order; the last one leads back to the first.
function describe(graph, way) {
  const lines = [];
  const advice = [];
  way.forEach((file, i) => {
    const link = graph.links.get(file).get(way[(i + 1) % way.length]);
    const names = link.names.map((name) => (name === "*" ? "everything" : name === "default" ? "the default export" : name)).join(", ");
    lines.push(`  ${file}:${link.line} ${link.late ? "loads (late)" : names ? `takes ${names} from` : "imports"} ${link.to}`);
    const homes = new Map();
    for (const name of link.names) {
      const home = definedIn(graph, link.to, name)?.file;
      if (home && home !== link.to && home !== file) homes.set(home, [...(homes.get(home) ?? []), name]);
    }
    for (const [home, passed] of homes) advice.push(`  ${link.to} only passes on ${passed.join(", ")}: in ${file}, import from ${home}.`);
  });
  if (!advice.length) advice.push("  Move what both files need into a file that imports neither.");
  return [...lines, ...advice].join("\n");
}

// One message per group of files outside worker/ that import each other.
export function circlesOutsideWorker(graph) {
  const next = (file) => [...graph.links.get(file).values()].filter((link) => !link.late).map((link) => link.to);
  return circleGroups([...graph.links.keys()], next)
    .filter((group) => group.some((file) => !file.startsWith(WORKER)))
    .map((group) => {
      const inside = new Set(group);
      const within = (file) => next(file).filter((to) => inside.has(to));
      let shortest = null;
      for (const file of group)
        for (const to of within(file)) {
          const way = shortestWay(to, file, within);
          if (!shortest || way.length < shortest.length) shortest = way;
        }
      const more = group.length > shortest.length ? ` (the shortest circle among ${group.length} files that all reach each other)` : "";
      return `${shortest.length} files import each other in a circle${more}:\n${describe(graph, shortest)}`;
    });
}

// The files of the base each file counts as: itself, the file it was renamed
// from, and for a new file those whose top-level names it took over.
function oldFiles(head, base, renames) {
  const declared = (read) => [...read.values, ...read.types];
  const lost = new Map();
  for (const [file, read] of base.files) {
    const kept = new Set(head.files.has(file) ? declared(head.files.get(file)) : []);
    for (const name of declared(read)) if (!kept.has(name)) lost.set(name, [...(lost.get(name) ?? []), file]);
  }
  return (file) => {
    if (base.files.has(file)) return [file];
    const from = renames.get(file);
    return [...new Set([...(from ? [from] : []), ...declared(head.files.get(file)).flatMap((name) => lost.get(name) ?? [])])];
  };
}

// One message per new link of worker/ that lies inside a circle. `renames` maps
// a new path to its old one.
export function newWorkerCircles(head, base, renames = new Map()) {
  const old = oldFiles(head, base, renames);
  const schemaOnly = (from, to) => from.startsWith(SCHEMA) && to.startsWith(SCHEMA);
  const fresh = [];
  const next = new Map();
  for (const [file, links] of head.links) {
    if (!file.startsWith(WORKER)) continue;
    const counted = [];
    for (const { to, late } of links.values()) {
      if (!to.startsWith(WORKER) || schemaOnly(file, to)) continue;
      const known = old(file).some((from) => old(to).some((target) => from === target || base.links.get(from)?.has(target)));
      if (!known) fresh.push([file, to]);
      if (!late || !known) counted.push(to);
    }
    next.set(file, counted);
  }
  return fresh.flatMap(([from, to]) => {
    const way = shortestWay(to, from, (file) => next.get(file));
    return way ? [`A new link in worker/ lies inside a circle:\n${describe(head, [from, ...way.slice(0, -1)])}`] : [];
  });
}

// ---- The command ----------------------------------------------------------------

const git = (args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28 }).split("\0").filter(Boolean);

// worker/ as it was in a commit. Files the branch left alone are read from here.
function workerAt(commit, now) {
  const changed = new Set(git(["diff", "--name-only", "--no-renames", "-z", commit, "--", WORKER]));
  const files = git(["ls-tree", "-r", "--name-only", "-z", commit, "--", WORKER]).filter(isCode);
  return new Map(files.map((file) => [file, changed.has(file) || !now.has(file) ? fileAt(commit, file) : now.get(file)]));
}

function renamesSince(commit) {
  const parts = git(["diff", "--name-status", "-M", "--diff-filter=R", "-z", commit, "--", WORKER]);
  const renames = new Map();
  for (let i = 0; i < parts.length; i += 3) renames.set(parts[i + 2], parts[i + 1]);
  return renames;
}

function main() {
  const files = new Map();
  for (const file of new Set(git(["ls-files", "--cached", "--others", "--exclude-standard", "-z"]).filter(isCode))) {
    try {
      files.set(file, readFileSync(file, "utf8"));
    } catch {
      // Deleted, and not committed yet.
    }
  }
  const graph = readGraph(files);
  const problems = circlesOutsideWorker(graph);
  const commit = mainBase("Import circles in worker/");
  if (commit) problems.push(...newWorkerCircles(graph, readGraph(workerAt(commit, files)), renamesSince(commit)));
  if (!problems.length) {
    console.log(`No import circles in ${files.size} files (worker/: no new one).`);
    return;
  }
  console.error(problems.join("\n\n"));
  process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
