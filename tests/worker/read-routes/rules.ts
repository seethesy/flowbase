import { MAX_SIGNED_LINKS } from "../../../worker/attachments/link-count";
import type { Answer } from "./call-route";
import { cannotAnswer } from "./cannot-answer";
import { reasons } from "./reasons";
import type { Statement } from "./stand-in-db";
import { wholeReads } from "./whole-reads";

// What a GET route may not do, in words a reviewer can act on. Every route is
// asked twice, with FEW and with MANY made-up rows in every table.
export const FEW = 20, MANY = 60;
// `largest`: the answer to the largest page there is, of a list that takes a limit
// and has file links.
export type Asked = { query: string; few: Answer; many: Answer; largest?: Answer };
type Reasons = (typeof reasons)[string];

// Says that a list is long, not why it needs every row.
const NO_REASON = "Not paged yet.";
const howToPage = "Page the list with the app's own paging (keyset and sendPage in the Worker, usePagedList on the screen, or useWholeList where it needs every row)";

const review = "A changed sample in tests/worker/read-routes needs a reviewer's eye: it can hide what this test looks for.";

// The statement that ran more often with more rows, its values left out.
function repeated(few: Statement[], many: Statement[]) {
  const count = (statements: Statement[]) => {
    const counts = new Map<string, number>();
    for (const { sql } of statements) {
      const text = sql.replace(/\$\d+(?:, \$\d+)*/g, "…").replace(/\s+/g, " ").trim();
      counts.set(text, (counts.get(text) ?? 0) + 1);
    }
    return counts;
  };
  const before = count(few);
  const [text] = [...count(many)].map(([sql, times]) => [sql, times - (before.get(sql) ?? 0)] as const).sort((a, b) => b[1] - a[1])[0] ?? [""];
  return text;
}

// A signed link to a stored file, and a picture written out in the answer.
const isLink = (value: string) => /[?&]X-Amz-Signature=/.test(value);
const isPicture = (value: string) => /^data:image\//.test(value);

export const linksIn = (body: string) => body.match(/[?&]X-Amz-Signature=/g)?.length ?? 0;

// The row of a list, at any depth of the answer, with more files than a row may
// carry.
export function heavyRow(body: string): string {
  let answer: unknown;
  // A file, not data.
  try { answer = JSON.parse(body); } catch { return ""; }
  const texts = (value: unknown): string[] =>
    typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(texts) : [];
  const look = (value: unknown, path: string): string => {
    if (!value || typeof value !== "object") return "";
    if (!Array.isArray(value)) return Object.entries(value).map(([key, each]) => look(each, path ? `${path}.${key}` : key)).find(Boolean) ?? "";
    for (const row of value) {
      const inside = texts(row), links = inside.filter(isLink).length;
      if (links > 1) return `${links} file links in each row${path && ` of "${path}"`}`;
      if (inside.some(isPicture)) return `a picture in each row${path && ` of "${path}"`}`;
    }
    return "";
  };
  return look(answer, "");
}

export function problemOf(route: string, asked: Asked[], { whole, files }: Reasons = reasons[route] ?? {}): string {
  let needsWhole = false, needsFiles = false;
  if (whole?.includes(NO_REASON)) return `GET ${route} gives "${NO_REASON}" under \`whole\` in tests/worker/read-routes/reasons.ts, which doesn't say why it needs every row. ${howToPage}, or give a reason that lasts.`;
  for (const { query, few, many, largest } of asked) {
    const name = `GET ${route}${query && `?${query}`}`;
    const refused = [few, many].find((answer) => answer.status !== 200);
    if (refused) return `${name} answered ${refused.status}, not 200: ${refused.failure?.stack ?? refused.body}\n`
      + `Give it what it needs in tests/worker/read-routes/samples: its query string, a column's value or the rows of a plain SQL statement. ${review}`;
    if (many.statements.length > few.statements.length) return `${name} ran ${few.statements.length} statements with ${FEW} rows and ${many.statements.length} with ${MANY}. This one repeats:\n${repeated(few.statements, many.statements)}\n`
      + `Ask once for all the rows (where id in (…), then put them together by id), not once per row. ${review}`;
    const read = many.statements.map((statement) => ({ statement, tables: wholeReads(statement) })).find(({ tables }) => tables.length);
    needsWhole ||= read !== undefined;
    if (read && !whole) return `${name} reads the whole of ${read.tables.join(" and ")}, which grow with daily work:\n${read.statement.sql.replace(/\s+/g, " ").trim()}\n`
      + `${howToPage}, read only what the screen shows, `
      + "or give the reason it needs every row under `whole` in tests/worker/read-routes/reasons.ts. A table people set up, which daily work adds nothing to, goes in set-up-tables.ts.";
    const heavy = heavyRow(many.body);
    needsFiles ||= heavy !== "";
    if (heavy && !files) return `${name} answers ${heavy}. A list's row carries one file link at most and no picture: `
      + "make the other links when the record is opened, or give the reason under `files` in tests/worker/read-routes/reasons.ts.";
    const links = largest ? linksIn(largest.body) : 0;
    if (links > MAX_SIGNED_LINKS) return `${name} answers ${links} file links in its largest page, and a request signs ${MAX_SIGNED_LINKS} at most: `
      + "give the list a smaller largest page (keyset's `largest`).";
  }
  const unneeded = [whole && !needsWhole && "whole", files && !needsFiles && "files"].filter(Boolean);
  if (unneeded.length) return `GET ${route} needs no reason under ${unneeded.join(" or ")} any more: take it out of tests/worker/read-routes/reasons.ts.`;
  return "";
}

// Lists beside this test that name what the app no longer has, or are out of order.
export function strays(names: string[], known: (name: string) => boolean) {
  const sorted = [...names].sort();
  return [...names.filter((name) => !known(name)), ...names.filter((name, index) => name !== sorted[index])];
}
export const listedRoutes = { "cannot-answer.ts": Object.keys(cannotAnswer), "reasons.ts": Object.keys(reasons) };
