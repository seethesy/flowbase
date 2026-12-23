// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

// The Worker builds on shared/ only: what it needs from the app (the invoice
// model, the PDF renderer, the seed's sample records) lives in shared/.
const specifiers = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["']([^"']+)["']/g;
const srcImports = (file: string, text: string) =>
  [...text.matchAll(specifiers)]
    .map((match) => match[1])
    .filter((spec) => spec.startsWith(".") && path.posix.normalize(path.posix.join(path.posix.dirname(file), spec)).startsWith("src/"))
    .map((spec) => `${file} → ${spec}`);

it("the Worker imports nothing from the app's src folder", () => {
  const files = readdirSync("worker", { recursive: true, encoding: "utf8" })
    .filter((file) => /\.(ts|tsx|mts|js|mjs)$/.test(file))
    .map((file) => path.posix.join("worker", file.split(path.sep).join("/")));
  expect(files.length).toBeGreaterThan(50);
  expect(files.flatMap((file) => srcImports(file, readFileSync(file, "utf8")))).toEqual([]);
});

it("spots static, type and dynamic imports of src/", () => {
  const text = [
    'import { a } from "../../../src/features/a";',
    'import type { B } from "../../../src/b";',
    'const c = await import("../../../src/c");',
    'import "../../../src/d.css";',
    'import { e } from "../../../shared/e";',
  ].join("\n");
  expect(srcImports("worker/records/sales/x.ts", text)).toEqual([
    "worker/records/sales/x.ts → ../../../src/features/a",
    "worker/records/sales/x.ts → ../../../src/b",
    "worker/records/sales/x.ts → ../../../src/c",
    "worker/records/sales/x.ts → ../../../src/d.css",
  ]);
});
