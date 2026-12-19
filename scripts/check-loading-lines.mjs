// `npm run check:loading` (CI `static`, `npm run verify`): a screen's first
// load shows a placeholder shaped like its content (src/components/shared/
// loading.tsx), never a bare "Loading…" line, a LoadingIndicator spinner or a
// spinner in place of content. Two kinds of place keep their own indicator:
// full-page document and print views ("Loading document…"), and buttons, which
// keep their in-button state. ALLOWED lists those places, each with why.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// A file, and optionally the only lines in it that may hold the indicator.
export const ALLOWED = [
  { file: "src/components/shared/loading.tsx", why: "the indicator itself and the placeholders' screen-reader line" },
  { file: "src/app/router.tsx", line: /\/print\//, why: "print views" },
  { file: "src/features/sales/proposal-pdf-view.tsx", why: "a PDF document view, until its pages are drawn" },
  { file: "src/features/beo/beo-page.tsx", why: "the BEO's PDF document view" },
  { file: "src/features/documents/document-page.tsx", why: "a document page's PDF view" },
  { file: "src/app/paging.tsx", line: /paging\.load-more\.loading/, why: "Load more's in-button state" },
  { file: "src/components/RouteError.tsx", line: /loading-new-version/, why: "the whole app reloading for a new version" },
  { file: "src/components/print/print-document.tsx", line: /loading-spinner/, why: "a Print button's in-button spinner" },
  { file: "src/features/events/event-docs.tsx", line: /loading-spinner/, why: "the Documents button's Creating… state" },
];

const RULES = [
  { pattern: /<LoadingIndicator\b/, what: "a LoadingIndicator (use the matching placeholder)" },
  { pattern: /\bLoading\b[^"'`<>{}\n]*(?:…|\.\.\.)/, what: 'a "Loading…" line (use the matching placeholder)' },
  { pattern: /className=["'{`][^"'}`]*\bloading-spinner\b/, what: "a spinner (use the matching placeholder)" },
];

const COMMENT = /^\s*(?:\/\/|\/?\*|\{\s*\/\*)/;
export const isChecked = (file) => /^src\/.*\.(?:tsx?|jsx?)$/.test(file) && !/\.d\.ts$/.test(file);

// The disallowed loading indicators in one file's text, as "file:line what".
export function findLoadingLines(file, text) {
  const problems = [];
  text.split("\n").forEach((line, index) => {
    if (COMMENT.test(line)) return;
    for (const rule of RULES) {
      if (!rule.pattern.test(line)) continue;
      const allowed = ALLOWED.some((entry) => entry.file === file && (!entry.line || entry.line.test(line)));
      if (!allowed) problems.push(`${file}:${index + 1} ${rule.what}`);
    }
  });
  return problems;
}

export function checkFiles(files, read) {
  return files.filter(isChecked).flatMap((file) => {
    try {
      return findLoadingLines(file, read(file));
    } catch {
      return [];
    }
  });
}

function main() {
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "src"], { encoding: "utf8" })
    .split("\n")
    .filter(Boolean)
    .map((file) => file.replace(/\\/g, "/"));
  const problems = checkFiles(files, (file) => readFileSync(file, "utf8"));
  if (!problems.length) {
    console.log(`No bare loading lines in ${files.filter(isChecked).length} screen files.`);
    return;
  }
  console.error("A first load shows the placeholder shaped like its content (TablePlaceholder, CardPlaceholder,");
  console.error("RecordPlaceholder, FormPlaceholder, LoadingSkeleton; see docs/page-layouts.md, Loading):");
  for (const problem of problems) console.error(`  ${problem}`);
  process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
