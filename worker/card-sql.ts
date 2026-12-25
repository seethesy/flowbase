import { sql, type AnyColumn, type SQL } from "drizzle-orm";
import type { Actor } from "../shared/access";
import { fieldDef, type SourceKey } from "../shared/fields";
import type { CardFilter } from "../shared/layout";
import { filterValueActive, type TableFilterValue } from "../shared/table-filters";
import { BUSINESS_TIME_ZONE } from "../shared/time";
import { attachments, clients, clientSalespeople, events, eventSalespeople, leads, leadSalespeople, tasks, vendors, venues } from "./db/schema";
import type { CardSql } from "./records/core/paging";
import { recordNotesSql } from "./records/notes/record-notes";

// Custom cards in SQL. A card's filters, sort and row limit become
// conditions on the list's own table, added to the list endpoint's own query
// (its row scope and visibility stay exactly as they are), so a card costs one
// query that reads only the rows it shows.
//
// Only fields stored as a plain column of the list's table, with no read rule
// of their own, go into SQL. Every other field (computed, joined or hidden from
// some viewers) is filtered and sorted in memory by worker/fields.ts, on at most
// one page of the list. worker/fields.ts always re-applies the card in memory
// on the rows that come back, so this only narrows what is read: when a filter
// or the sort can't run in SQL, the query keeps the conditions that can and
// reads one page instead of `take` rows.

type Column = AnyColumn | SQL;

// An event's salespeople as a JSON list of user ids, for the
// `salespeople` person-list field of the events source.
const salespeopleIds = sql`(select coalesce(jsonb_agg(${eventSalespeople.userId}::text), '[]'::jsonb) from ${eventSalespeople} where ${eventSalespeople.eventId} = ${events.id})`;
// A lead's salespeople, the same way, for the leads source.
const leadSalespeopleIds = sql`(select coalesce(jsonb_agg(${leadSalespeople.userId}::text), '[]'::jsonb) from ${leadSalespeople} where ${leadSalespeople.leadId} = ${leads.id})`;
// A client's salespeople, the same way, for the clients source.
const clientSalespeopleIds = sql`(select coalesce(jsonb_agg(${clientSalespeople.userId}::text), '[]'::jsonb) from ${clientSalespeople} where ${clientSalespeople.clientId} = ${clients.id})`;
// Fields whose value is a list of people (matched when any of them is the one).
const personLists = new Set(["salespeople"]);

// The API record's key -> the column it is read from, per source. A key is
// listed only when the list returns the column's value unchanged under it.
const cardColumns: Partial<Record<SourceKey, Record<string, Column>>> = {
  // The leads source reads the leads table.
  leads: {
    name: leads.name,
    status: leads.status,
    eventName: leads.eventName,
    eventDate: leads.eventDate,
    guestCount: leads.guestCount,
    eventType: leads.eventType,
    location: leads.location,
    source: leads.source,
    channel: leads.channel,
    assignedSalespersonId: leads.assignedSalespersonId,
    salespeople: leadSalespeopleIds,
    receivedAt: leads.receivedAt,
    firstRespondedAt: leads.firstRespondedAt,
    createdAt: leads.createdAt,
    updatedAt: leads.updatedAt,
  },
  events: {
    title: events.title,
    status: events.status,
    // The event's date in business time, as the list returns it.
    date: sql`(${events.startsAt} at time zone ${BUSINESS_TIME_ZONE})::date`,
    startsAt: events.startsAt,
    endsAt: events.endsAt,
    address: events.address,
    eventType: events.eventType,
    serviceType: events.serviceType,
    foodServiceStyle: events.foodServiceStyle,
    guestCount: events.guestCount,
    servingsCount: events.servingsCount,
    assignedSalespersonId: events.assignedSalespersonId,
    salespeople: salespeopleIds,
    productionLeadId: events.productionLeadId,
    channel: events.channel,
    dateTbd: events.dateTbd,
    bookedAt: events.bookedAt,
    createdAt: events.createdAt,
    updatedAt: events.updatedAt,
  },
  clients: {
    name: clients.name,
    kind: clients.kind,
    assignedSalespersonId: clients.assignedSalespersonId,
    salespeople: clientSalespeopleIds,
    // The words of the client's Company notes.
    notes: recordNotesSql("client", clients.id),
    createdAt: clients.createdAt,
    updatedAt: clients.updatedAt,
  },
  venues: {
    name: venues.name,
    address: venues.address,
    jurisdiction: venues.jurisdiction,
    updatedAt: venues.updatedAt,
  },
  vendors: {
    name: vendors.name,
    type: vendors.type,
    orderCutoff: vendors.orderCutoff,
    minimumOrderCents: vendors.minimumOrderCents,
    leadTimeDays: vendors.leadTimeDays,
    updatedAt: vendors.updatedAt,
  },
  tasks: {
    title: tasks.title,
    type: tasks.type,
    status: tasks.status,
    dueAt: tasks.dueAt,
    completedAt: tasks.completedAt,
    createdAt: tasks.createdAt,
  },
  // A document is its newest file.
  documents: {
    name: sql`coalesce(${attachments.displayName}, ${attachments.fileName})`,
    docType: attachments.docType,
    recordType: attachments.recordType,
    updatedAt: attachments.updatedAt,
    protected: attachments.protected,
  },
};

// Rows a card reads when part of it runs in memory: one list page.
export const CARD_MEMORY_ROWS = 500;

// The column for a field when it can run in SQL for every viewer: a plain
// column with no read rule (a read rule can hide it on some rows).
function column(source: SourceKey, field: string): Column | undefined {
  const def = fieldDef(source, field);
  if (!def || def.read) return undefined;
  return cardColumns[source]?.[field];
}

const no = sql`false`;
// Text as the in-memory filter sees it: lower case, empty when null.
const lowered = (value: Column) => sql`lower(coalesce(${value}::text, ''))`;
// Times compare at millisecond precision, as JavaScript dates do.
const instant = (value: Column, type: string) =>
  type === "date"
    ? sql`((${value})::timestamp at time zone 'UTC')`
    : sql`date_trunc('milliseconds', ${value})`;
const parsedTime = (value: unknown) => {
  if (value === null || value === undefined || value === "") return null;
  const time = Date.parse(String(value));
  return Number.isNaN(time) ? null : new Date(time).toISOString();
};

// The filter as SQL with the same meaning as `matches` in worker/fields.ts, or
// undefined when it can't run in SQL.
function filterSql(actor: Actor, source: SourceKey, filter: CardFilter, now: Date): SQL | undefined {
  const value = column(source, filter.field);
  const def = fieldDef(source, filter.field);
  if (!value || !def) return undefined;
  const wanted = filter.value;
  const { type } = def;
  // A list of people matches when any of them is the one; it has
  // no text to search.
  const list = personLists.has(filter.field);
  if (list && filter.op !== "is_empty" && filter.op !== "is_me" && filter.op !== "is" && filter.op !== "is_not") return undefined;
  switch (filter.op) {
    case "is_empty":
      if (list) return sql`(${value} = '[]'::jsonb)`;
      return type === "number" || type === "money" || type === "boolean" || type === "date" || type === "datetime"
        ? sql`(${value} is null)`
        : sql`(${value} is null or ${value}::text = '')`;
    case "is_me":
      if (list) return sql`(${value} ? ${actor.userId})`;
      return sql`coalesce(${value}::text = ${actor.userId}, false)`;
    case "is":
    case "is_not": {
      let same: SQL;
      if (list) same = sql`(${value} ? ${String(wanted ?? "")})`;
      else if (type === "person") same = sql`coalesce(${value}::text = ${String(wanted ?? "")}, false)`;
      else if (type === "boolean") same = sql`(coalesce(${value}, false) = ${String(wanted) === "true"}::boolean)`;
      else if (type === "number" || type === "money") {
        const number = Number(wanted);
        same = Number.isFinite(number) ? sql`coalesce(${value} = ${number}::numeric, false)` : no;
      } else if (type === "date" || type === "datetime") return undefined;
      else same = sql`(${lowered(value)} = ${String(wanted ?? "").toLowerCase()})`;
      return filter.op === "is" ? same : sql`(not ${same})`;
    }
    case "contains":
      if (type === "date" || type === "datetime" || type === "number" || type === "money") return undefined;
      return sql`(strpos(${lowered(value)}, ${String(wanted ?? "").toLowerCase()}) > 0)`;
    case "before":
    case "after": {
      const operator = sql.raw(filter.op === "before" ? "<" : ">");
      if (type === "number" || type === "money") {
        if (wanted === null || wanted === undefined || wanted === "") return no;
        const number = Number(wanted);
        if (Number.isNaN(number)) return no;
        return sql`coalesce(${value} ${operator} ${number}::numeric, false)`;
      }
      if (type === "date" || type === "datetime") {
        const time = parsedTime(wanted);
        if (!time) return no;
        return sql`coalesce(${instant(value, type)} ${operator} ${time}::timestamptz, false)`;
      }
      return undefined;
    }
    case "within_days": {
      if (type !== "date" && type !== "datetime") return undefined;
      const days = Number(wanted);
      if (!Number.isFinite(days)) return no;
      const start = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
      const end = new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
      return sql`coalesce(${instant(value, type)} >= ${start}::timestamptz and ${instant(value, type)} <= ${end}::timestamptz, false)`;
    }
  }
  return undefined;
}

// The sort as SQL, empty values last whichever the direction, or undefined.
function sortSql(source: SourceKey, sort: { field: string; dir: "asc" | "desc" }): SQL | undefined {
  const value = column(source, sort.field);
  const def = fieldDef(source, sort.field);
  if (!value || !def) return undefined;
  const key =
    def.type === "number" || def.type === "money" || def.type === "boolean"
      ? sql`${value}`
      : def.type === "date" || def.type === "datetime"
        ? instant(value, def.type)
        : // Text sorts as the lower-cased value, compared code point by code point.
          sql`nullif(lower(${value}::text), '') collate "C"`;
  return sql`${key} ${sql.raw(sort.dir === "asc" ? "asc" : "desc")} nulls last`;
}

export type CardQueryInput = {
  filters: CardFilter[];
  sort?: { field: string; dir: "asc" | "desc" };
  take: number;
};

// The card's query for the source's main list endpoint. With every filter and
// the sort in SQL it reads exactly `take` rows; otherwise one page.
export function compileCardSql(
  actor: Actor,
  source: SourceKey,
  query: CardQueryInput,
  now = new Date(),
): CardSql {
  if (!cardColumns[source]) return { orderBy: [], limit: CARD_MEMORY_ROWS };
  const filters = query.filters.map((filter) => filterSql(actor, source, filter, now));
  const sort = query.sort ? sortSql(source, query.sort) : undefined;
  const inSql = filters.filter((filter): filter is SQL => filter !== undefined);
  const exact = inSql.length === filters.length && (!query.sort || sort !== undefined);
  return {
    where: inSql.length ? sql`(${sql.join(inSql, sql` and `)})` : undefined,
    // Without the sort in SQL, the page is read in the list's own order and
    // sorted in memory.
    orderBy: sort ? [sort] : [],
    limit: exact ? query.take : CARD_MEMORY_ROWS,
  };
}

// A table's picked filters as SQL on the list's own table, with
// the same meaning as `rowMatches` in shared/table-filters.ts, or undefined
// when none can run in SQL. Like a card, only plain columns with no read rule
// go into SQL; worker/fields.ts filters every page again in memory, so a filter
// left out here still applies (the page may then come back short).
export function tableWhereSql(source: SourceKey, values: TableFilterValue[]): SQL | undefined {
  const parts = values.filter(filterValueActive).map((value) => tableValueSql(source, value));
  const inSql = parts.filter((part): part is SQL => part !== undefined);
  return inSql.length ? sql`(${sql.join(inSql, sql` and `)})` : undefined;
}

function tableValueSql(source: SourceKey, value: TableFilterValue): SQL | undefined {
  const column_ = column(source, value.field);
  const def = fieldDef(source, value.field);
  if (!column_ || !def) return undefined;
  const { type } = def;
  if ("in" in value) {
    if (type !== "status" && type !== "person" && type !== "text") return undefined;
    // A list of people matches when any of them is picked.
    if (personLists.has(value.field)) return sql`(${column_} ?| array[${sql.join(value.in.map((each) => sql`${each}`), sql`, `)}]::text[])`;
    return sql`coalesce(${column_}::text in (${sql.join(value.in.map((each) => sql`${each}`), sql`, `)}), false)`;
  }
  if (personLists.has(value.field)) return undefined;
  if ("yesNo" in value) {
    if (type !== "boolean") return undefined;
    if (value.yesNo === "unset") return sql`(${column_} is null)`;
    return sql`coalesce(${column_} = ${value.yesNo === "yes"}::boolean, false)`;
  }
  if ("text" in value) {
    if (type === "date" || type === "datetime" || type === "number" || type === "money" || type === "boolean") return undefined;
    return sql`(strpos(${lowered(column_)}, ${value.text.trim().toLowerCase()}) > 0)`;
  }
  const given = (bound: string | number | undefined) => bound !== undefined && bound !== "";
  const bounds: SQL[] = [];
  if (type === "date" || type === "datetime") {
    const day = (bound: string | number, end: boolean) =>
      parsedTime(`${String(bound).slice(0, 10)}T${end ? "23:59:59.999" : "00:00:00"}Z`);
    for (const [bound, end] of [[value.from, false], [value.to, true]] as const) {
      if (!given(bound)) continue;
      const at = day(bound!, end);
      if (!at) return no;
      bounds.push(sql`${instant(column_, type)} ${sql.raw(end ? "<=" : ">=")} ${at}::timestamptz`);
    }
  } else if (type === "number" || type === "money") {
    const scale = type === "money" ? 100 : 1;
    for (const [bound, end] of [[value.from, false], [value.to, true]] as const) {
      if (!given(bound)) continue;
      const number = Number(bound) * scale;
      if (!Number.isFinite(number)) return no;
      bounds.push(sql`${column_} ${sql.raw(end ? "<=" : ">=")} ${number}::numeric`);
    }
  } else return undefined;
  return bounds.length ? sql`coalesce(${sql.join(bounds, sql` and `)}, false)` : undefined;
}
