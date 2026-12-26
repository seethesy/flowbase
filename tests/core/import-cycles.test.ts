import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { circlesOutsideWorker, isCode, newWorkerCircles, readGraph, readImports } from "../../scripts/check-import-cycles.mjs";

// `npm run check:cycles` (verify, CI's static job): no file imports itself
// through others, and in worker/, where circles stay, no new link joins one.
const graph = (files: Record<string, string>) => readGraph(new Map(Object.entries(files)));
const outside = (files: Record<string, string>) => circlesOutsideWorker(graph(files));
const inWorker = (base: Record<string, string>, head: Record<string, string>, renames?: Record<string, string>) =>
  newWorkerCircles(graph(head), graph(base), new Map(Object.entries(renames ?? {})));

describe("circles outside worker/", () => {
  it("fails on two files that import each other, with files, lines and names", () => {
    const problems = outside({
      "src/a.ts": 'import x from "zod";\nimport { b } from "./b";\nexport const a = () => b + x;\n',
      "src/b.ts": 'import { a } from "./a";\nexport const b = 1;\nexport const c = a;\n',
      "src/c.ts": 'import { a } from "./a";\nexport const d = a;\n',
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("2 files import each other in a circle");
    expect(problems[0]).toContain("src/a.ts:2 takes b from src/b.ts");
    expect(problems[0]).toContain("src/b.ts:1 takes a from src/a.ts");
    expect(problems[0]).toContain("Move what both files need into a file that imports neither.");
  });

  it("follows folders, extensions, re-exports and imports that only run a file", () => {
    expect(outside({
      "src/list/index.tsx": 'export * from "./row";\n',
      "src/list/row.tsx": 'import "../start.js";\nexport const Row = () => <p />;\n',
      "src/start.ts": 'export { Row } from "./list";\n',
    })).toHaveLength(1);
    expect(outside({
      "scripts/one.mjs": 'import { two } from "./two.mjs";\nexport const one = two;\n',
      "scripts/two.mjs": 'import { one } from "./one.mjs";\nexport const two = one;\n',
    })).toHaveLength(1);
  });

  it("passes a circle of types, whether or not the import says so", () => {
    const b = "export type B = { a: number };\nexport class Box {}\n";
    for (const line of ['import type { B } from "./b";', 'import { type B } from "./b";', 'import { B } from "./b";', 'export { B } from "./b";', 'export type { B } from "./b";'])
      expect(outside({ "src/a.ts": `${line}\nexport const a = 1;\n`, "src/b.ts": `import { a } from "./a";\n${b}export const used = a;\n` }), line).toEqual([]);
    // A class taken for its type alone is dropped too; one that is used is not.
    const box = (use: string) => outside({ "src/a.ts": `import { Box } from "./b";\n${use}\nexport const a = 1;\n`, "src/b.ts": `import { a } from "./a";\n${b}export const used = a;\n` });
    expect(box("export type Boxes = Box[];")).toEqual([]);
    expect(box("export class Crate extends Box {}")).toHaveLength(1);
  });

  it("passes a late import, with and without lazy", () => {
    expect(outside({
      "src/a.tsx": 'import { lazy } from "react";\nexport const B = lazy(() => import("./b"));\nexport const load = () => import("./b");\n',
      "src/b.tsx": 'import { load } from "./a";\nexport default load;\n',
    })).toEqual([]);
  });

  it("names the file that defines a name the import takes from one that passes it on", () => {
    const files = {
      "src/shared.tsx": 'import { Button } from "./button";\nimport { signedIn } from "./auth";\nexport { Button };\nexport const Bar = () => signedIn;\n',
      "src/button.tsx": "export function Button() { return null; }\n",
      "src/auth.tsx": 'import { Button } from "./shared";\nexport const signedIn = Boolean(Button);\n',
    };
    const [problem] = outside(files);
    expect(problem).toContain("src/shared.tsx only passes on Button: in src/auth.tsx, import from src/button.tsx.");
    expect(problem).not.toContain("Move what both files need");
  });

  // Reads all of src/ and shared/, so it may take longer than the usual limit.
  // The check itself, over the repository as it is, runs in CI's static job.
  it("finds one circle, and no other, when this repository's sign-in takes Button from the big shared file", () => {
    const files = new Map(execFileSync("git", ["ls-files", "src", "shared"], { encoding: "utf8" }).split("\n").filter(isCode).map((file) => [file, readFileSync(file, "utf8")]));
    const auth = files.get("src/app/auth.tsx")!;
    expect(auth).toContain('"../components/ui/button"');
    files.set("src/app/auth.tsx", auth.replace('"../components/ui/button"', '"../components/shared"'));
    const problems = circlesOutsideWorker(readGraph(files));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("import from src/components/ui/button.tsx");
  }, 30_000);
});

describe("circles in worker/", () => {
  // events and beo are in a circle; mail and notes are not.
  const base = {
    "worker/events.ts": 'import { beo } from "./beo";\nexport const events = 1;\nexport const totals = () => beo;\n',
    "worker/beo.ts": 'import { events } from "./events";\nexport const beo = events;\n',
    "worker/mail.ts": "export const mail = 1;\n",
    "worker/notes.ts": 'import { events } from "./events";\nexport const notes = events;\n',
  };

  it("leaves the circles that were there alone", () => {
    expect(inWorker(base, base)).toEqual([]);
    expect(inWorker(base, { ...base, "worker/notes.ts": `${base["worker/notes.ts"]}export const more = 1;\n`, "worker/new.ts": 'import { notes } from "./notes";\nexport const n = notes;\n' })).toEqual([]);
    expect(circlesOutsideWorker(graph(base))).toEqual([]);
  });

  it("fails on a new import that closes a circle or joins one, also a late one", () => {
    const joins = { ...base, "worker/beo.ts": `import { notes } from "./notes";\n${base["worker/beo.ts"]}export const n = notes;\n` };
    const [problem] = inWorker(base, joins);
    expect(problem).toContain("A new link in worker/ lies inside a circle");
    expect(problem).toContain("worker/beo.ts:1 takes notes from worker/notes.ts");
    const late = { ...base, "worker/events.ts": `${base["worker/events.ts"]}export const load = () => import("./notes");\n` };
    expect(inWorker(base, late)[0]).toContain("worker/events.ts:4 loads (late) worker/notes.ts");
    // A wholly new file in between is no way around it.
    expect(inWorker(base, {
      ...base,
      "worker/beo.ts": `import { bridge } from "./bridge";\n${base["worker/beo.ts"]}export const b = bridge;\n`,
      "worker/bridge.ts": 'import { events } from "./events";\nexport const bridge = events;\n',
    })).toHaveLength(2);
  });

  it("passes a late import that was there, and one that closes nothing", () => {
    const before = { ...base, "worker/events.ts": `${base["worker/events.ts"]}export const load = () => import("./notes");\n` };
    expect(inWorker(before, before)).toEqual([]);
    expect(inWorker(base, { ...base, "worker/events.ts": `${base["worker/events.ts"]}export const load = () => import("./mail");\n` })).toEqual([]);
  });

  it("passes a file split in two, also when one half imports the other", () => {
    const split = {
      ...base,
      "worker/events.ts": "export const events = 1;\n",
      "worker/event-totals.ts": 'import { beo } from "./beo";\nexport const totals = () => beo;\n',
    };
    expect(inWorker(base, split)).toEqual([]);
    const halves = {
      ...base,
      "worker/events.ts": 'import { totals } from "./event-totals";\nexport const events = 1;\nexport const all = totals;\n',
      "worker/event-totals.ts": 'import { beo } from "./beo";\nimport { events } from "./events";\nexport const totals = () => beo + events;\n',
    };
    expect(inWorker(base, halves)).toEqual([]);
    // The half that was split off links to a file neither half knew.
    const further = { ...halves, "worker/event-totals.ts": `import { notes } from "./notes";\n${halves["worker/event-totals.ts"]}export const n = notes;\n` };
    expect(inWorker(base, further)).toHaveLength(1);
  });

  it("counts a renamed file as the old one", () => {
    const renamed = {
      "worker/events.ts": base["worker/events.ts"].replace("./beo", "./sheet"),
      "worker/sheet.ts": 'export * from "./events";\n',
    };
    const before = { "worker/events.ts": base["worker/events.ts"], "worker/beo.ts": 'export * from "./events";\n' };
    expect(inWorker(before, renamed, { "worker/sheet.ts": "worker/beo.ts" })).toEqual([]);
    expect(inWorker(before, renamed).length).toBeGreaterThan(0);
  });

  it("passes a new foreign key between two schema files", () => {
    const schema = {
      "worker/db/schema/events.ts": "export const events = 1;\n",
      "worker/db/schema/sales.ts": 'import { events } from "./events";\nexport const sales = () => events;\n',
    };
    expect(inWorker(schema, { ...schema, "worker/db/schema/events.ts": 'import { sales } from "./sales";\nexport const events = () => sales;\n' })).toEqual([]);
  });
});

describe("reading a file's imports", () => {
  it("lists what is taken, where, and what is only passed on", () => {
    const read = readImports("src/a.ts", 'import first, { b as c, type D } from "./b";\nimport * as all from "./all";\nexport { c as given };\nexport const { x, y: [z] } = all as { x: D; y: number[] };\nfirst();\n');
    expect(read.imports).toEqual([
      { spec: "./b", line: 1, late: false, names: ["default", "b"] },
      { spec: "./all", line: 2, late: false, names: ["*"] },
    ]);
    expect(read.passes.get("given")).toEqual({ spec: "./b", name: "b" });
    expect([...read.values]).toEqual(["x", "z"]);
  });
});
