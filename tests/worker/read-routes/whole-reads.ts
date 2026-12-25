import { getTableColumns, getTableName, getViewSelectedFields, getViewName, is, type Column } from "drizzle-orm";
import { PgBoolean, PgTable, PgView } from "drizzle-orm/pg-core";
import * as schema from "../../../worker/db/schema";
import { MAX_PAGE_SIZE } from "../../../worker/records/core/paging";
import { setUpTables } from "./set-up-tables";
import type { Statement } from "./stand-in-db";

// Finds the tables a statement reads from start to end. Works on the text
// Drizzle sends (every name quoted) and on the plain SQL the app writes.

// One page at most, and the row after it that says whether there are more.
const PAGE = MAX_PAGE_SIZE + 1;

// Every table and view the app has, with its columns.
const tables = new Map<string, Column[]>(Object.values(schema).flatMap((each): [string, Column[]][] =>
  is(each, PgTable) ? [[getTableName(each), Object.values(getTableColumns(each))]]
    : is(each, PgView) ? [[getViewName(each), Object.values(getViewSelectedFields(each)) as Column[]]] : []));
export const isTable = (name: string) => tables.has(name);
const setUp = new Set(setUpTables);
const grows = (name: string) => tables.has(name) && !setUp.has(name);
// Whether a column holds one of a few set values.
const isFixed = (table: string, name: string) => {
  const column = tables.get(table)?.find((each) => each.name === name);
  return column !== undefined && (is(column, PgBoolean) || Boolean(column.enumValues?.length));
};

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const YEAR = 366 * 24 * 60 * 60 * 1000;

// `text` is one `select …` without the selects inside it, each of which stands
// as ⟨n⟩ in its place.
type Select = { text: string; membership: boolean };

// The statement's selects, the parts of a union each on its own.
function selectsOf(sql: string): Select[] {
  const found: Select[] = [];
  // The text between brackets, its inner selects taken out.
  const read = (from: number, before: string): [string, number] => {
    let text = "", at = from;
    while (at < sql.length) {
      const char = sql[at];
      if (char === "'" || char === '"') {
        const end = sql.indexOf(char, at + 1);
        text += sql.slice(at, end + 1);
        at = end + 1;
      } else if (char === "(") {
        const [inner, end] = read(at + 1, text);
        text += `(${inner})`;
        at = end + 1;
      } else if (char === ")") break;
      else { text += char; at++; }
    }
    if (!/^\s*(?:with\b[^]*?\)\s*)?select\b|^\s*with\b/i.test(text)) return [text, at];
    // A test such as `id in (select …)` or `exists (select …)`.
    const membership = /\b(?:in|exists|any)\s*$/i.test(before);
    const parts = text.split(/\bunion(?:\s+all)?\b/i);
    // A limit after the last part of a union is the whole union's.
    const limit = parts.length > 1 ? /\blimit\s+\S+\s*(?:offset\s+\S+\s*)?$/i.exec(parts[parts.length - 1])?.[0] ?? "" : "";
    for (const [index, part] of parts.entries())
      found.push({ text: index < parts.length - 1 ? `${part} ${limit}` : part, membership });
    return [`⟨${found.length - 1}⟩`, at];
  };
  read(0, "");
  return found;
}

// Splits on a word outside brackets and quotes.
function split(text: string, word: "and" | "or"): string[] {
  const parts: string[] = [];
  let depth = 0, start = 0, between = false;
  for (let at = 0; at < text.length; at++) {
    const char = text[at];
    if (char === "'" || char === '"') at = text.indexOf(char, at + 1);
    else if (char === "(") depth++;
    else if (char === ")") depth--;
    else if (depth === 0 && /\s/.test(char)) {
      const next = /^\s+(\w+)\b/.exec(text.slice(at))?.[1].toLowerCase();
      if (next === "between") between = true;
      else if (next === "and" && between) between = false;
      else if (next === word) { parts.push(text.slice(start, at)); at += text.slice(at).toLowerCase().indexOf(word) + word.length - 1; start = at + 1; }
    }
  }
  return [...parts, text.slice(start)].map((part) => part.trim()).filter(Boolean);
}
// Without the brackets around the whole.
function bare(text: string): string {
  let depth = 0;
  if (!text.startsWith("(")) return text;
  for (let at = 0; at < text.length; at++) {
    if (text[at] === "(") depth++;
    else if (text[at] === ")" && --depth === 0) return at === text.length - 1 ? bare(text.slice(1, -1).trim()) : text;
  }
  return text;
}

// Whether a condition leaves only named records, or those since a date no more
// than a year back.
function narrows(condition: string, params: unknown[], own: Set<string> | null, selects: Select[]): boolean {
  const text = bare(condition.trim());
  const all = split(text, "and");
  if (all.length > 1) return all.some((part) => narrows(part, params, own, selects));
  const any = split(text, "or");
  if (any.length > 1) return any.every((part) => narrows(part, params, own, selects));
  // "table"."event_id" = $1, in ($1, $2) or = a column of the select around it.
  const exists = /^exists\s*\(*⟨(\d+)⟩/i.exec(text);
  if (exists) return isNarrow(selects[Number(exists[1])], params, selects, true);
  const named = /^(?:("?\w+"?)\.)?"?(\w+)"?(?:::\w+)?\s*(?:=|in)\s*(.+)$/i.exec(text);
  if (named && /(?:^|_)(?:id|key|code)$/.test(named[2])) {
    const value = named[3].trim();
    if (/^\(?\$\d+/.test(value) || /^any\s*\(/i.test(value)) return true;
    // … or those another select names.
    const inner = /^\(*⟨(\d+)⟩/.exec(value);
    if (inner) return isNarrow(selects[Number(inner[1])], params, selects, true);
    const other = /^("?\w+"?)\."?\w+"?$/.exec(value);
    if (own && other && !own.has(other[1].replace(/"/g, ""))) return true;
    // The other way round: the outer column first.
    if (own && other && named[1] && !own.has(named[1].replace(/"/g, ""))) return true;
  }
  // A list of lines in a jsonb column that holds a named record.
  const line = /@>\s*\$(\d+)/.exec(text);
  if (line && UUID.test(String(params[Number(line[1]) - 1]))) return true;
  const since = />=?\s*\$(\d+)/.exec(text);
  if (since && !/^not\b/i.test(text)) {
    const value = params[Number(since[1]) - 1];
    const at = value instanceof Date ? value.getTime() : typeof value === "string" && /^\d{4}-\d\d-\d\d/.test(value) ? Date.parse(value) : NaN;
    if (at >= Date.now() - YEAR) return true;
  }
  return false;
}

type Source = { table: string; name: string; on: string; inner: boolean };
function partsOf(text: string) {
  const from = /\bfrom\b([^]*)$/i.exec(text)?.[1] ?? "";
  const chosen = text.slice(0, text.length - from.length);
  const [joins] = from.split(/\b(?:where|group\s+by|having|window|order\s+by|limit|for\s+update)\b/i);
  const where = /\bwhere\b([^]*?)(?:\bgroup\s+by\b|\bhaving\b|\bwindow\b|\border\s+by\b|\blimit\b|\bfor\s+update\b|$)/i.exec(from)?.[1] ?? "";
  const groups = /\bgroup\s+by\b([^]*?)(?:\bhaving\b|\border\s+by\b|\blimit\b|$)/i.exec(from)?.[1];
  const limit = /\blimit\s+(\$?\d+)/i.exec(from)?.[1];
  const sources: Source[] = [], own = new Set<string>();
  for (const part of joins.replace(/\b(?:(?:inner|left|right|full|cross)\s+)?(?:outer\s+)?join\b/gi, "⟨join⟩$&").split(/⟨join⟩|,(?![^(]*\))/)) {
    const [what, on = ""] = part.split(/\bon\b([^]*)/i);
    const source = /^\s*(?:(\w+)\s+)?(?:outer\s+)?(?:join\s+)?(?:lateral\s+)?(?:"(\w+)"|(\w+)|\([^]*\))(?:\s+(?:as\s+)?"?(\w+)"?)?/i.exec(what);
    if (!source) continue;
    const table = source[2] ?? source[3] ?? "";
    // Rows of a select with a name are chosen where that select stands.
    if (tables.has(table)) own.add(source[4] ?? table);
    if (table) sources.push({ table, name: source[4] ?? table, on, inner: !/^\s*(?:left|right|full)\b/i.test(part) });
  }
  return { chosen, where, groups, limit, sources, own };
}
const joinedConditions = ({ where, sources }: ReturnType<typeof partsOf>) => [where, ...sources.filter(({ inner }) => inner).map(({ on }) => on)].filter((condition) => condition.trim());

// `alone`: a select inside the one asked about must name its records itself, not
// by a column of the select around it.
function isNarrow({ text }: Select, params: unknown[], selects: Select[], alone = false): boolean {
  const parts = partsOf(text);
  const own = alone ? null : parts.own;
  return joinedConditions(parts).some((condition) => narrows(condition, params, own, selects));
}

export function wholeReads({ sql, params }: Statement): string[] {
  const read = new Set<string>();
  const selects = selectsOf(sql);
  for (const select of selects) {
    if (select.membership) continue;
    const parts = partsOf(select.text);
    const { chosen, groups, limit, own } = parts;
    // A table joined by its own id gives one row for each row of the others.
    const whole = parts.sources.filter(({ table, name, on }) => grows(table) && !(on && (byItsId(on, name) || narrows(on, params, own, selects))));
    if (!whole.length) continue;
    if (limit && Number(limit.startsWith("$") ? params[Number(limit.slice(1)) - 1] : limit) <= PAGE) continue;
    if (isNarrow(select, params, selects)) continue;
    // One total, or a few fixed groups.
    const isOneOfAFew = (part: string) => {
      const column = /^(?:"(\w+)"\.)?"(\w+)"$/.exec(bare(part.trim()));
      return column !== null && isFixed(parts.sources.find(({ name }) => name === column[1])?.table ?? parts.sources[0].table, column[2]);
    };
    if (groups !== undefined ? groups.split(",").every(isOneOfAFew) : /\b(?:count|sum|max|min|avg|bool_or|bool_and|percentile_cont)\s*\(/i.test(chosen) && !/\bover\s*\(/i.test(chosen)) continue;
    const distinct = /\bselect\s+distinct\b([^]*)\bfrom\b/i.exec(chosen)?.[1];
    if (distinct && distinct.split(",").every(isOneOfAFew)) continue;
    for (const { table } of whole) read.add(table);
  }
  return [...read];
}
const byItsId = (on: string, name: string) => split(bare(on.trim()), "and").some((part) => {
  const [left, right] = bare(part).split("=").map((side) => side.trim().replace(/"/g, ""));
  return right !== undefined && (left === `${name}.id` ? /^\w+\.\w+$/.test(right) : right === `${name}.id` && /^\w+\.\w+$/.test(left));
});
