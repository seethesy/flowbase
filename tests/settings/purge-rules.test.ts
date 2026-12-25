import { describe, expect, it } from "vitest";
import { is } from "drizzle-orm";
import { getTableConfig, jsonb, PgTable, pgTable, uuid } from "drizzle-orm/pg-core";
import * as schema from "../../worker/db/schema";
import {
  attachmentTypes, clearedLists, clears, cycles, fileKeys, idLists, jsonWithoutIds, kept, keptJson, keyed, labelOf, owns, payTables,
  purgeTables, references, type Link,
} from "../../worker/records/settings/purge-rules";

// Every column that can hold the id of a record Delete permanently deletes has an
// outcome in purge-rules.ts, so a new one can't leave a record undeletable, or a
// row pointing at nothing, without someone choosing it.
const tables = Object.values(schema as Record<string, unknown>).filter((each): each is PgTable => is(each, PgTable));
const links = (rules: Record<string, Link[]>) => Object.values(rules).flat().map((link) => `${link.table}.${link.column}`);

// Every table a purge can delete rows from.
const purged = new Set([...Object.values(purgeTables).flat(), ...payTables, "attachments"]);
for (const table of purged) for (const link of owns[table] ?? []) purged.add(link.table);

const idRules = new Set([...links(owns), ...links(references), ...links(clears), ...cycles.map((link) => `${link.table}.${link.column}`),
  ...fileKeys, ...Object.keys(keyed), ...Object.keys(kept)]);
const jsonRules = new Set([...links(idLists), ...links(clearedLists), ...Object.keys(keptJson), ...jsonWithoutIds]);

// The columns no rule covers. One with a foreign key is covered without a rule
// when the key cascades, or points at a table a purge never deletes from.
const withoutRule = (all: PgTable[]) => all.flatMap((table) => {
  const config = getTableConfig(table);
  const byKey = new Set(config.foreignKeys.flatMap((key) => {
    const { columns, foreignTable } = key.reference();
    return key.onDelete === "cascade" || !purged.has(getTableConfig(foreignTable).name) ? columns.map((column) => column.name) : [];
  }));
  return config.columns.flatMap((column) => {
    const name = `${config.name}.${column.name}`;
    const type = column.getSQLType();
    if (type.startsWith("json")) return jsonRules.has(name) ? [] : [name];
    if (!type.startsWith("uuid") || ["id", "created_by", "updated_by"].includes(column.name)) return [];
    return idRules.has(name) || byKey.has(column.name) ? [] : [name];
  });
});

describe("what Delete permanently does with every id", () => {
  it("has a rule for every column that can hold a deletable record's id, and every JSON column", () => {
    expect(withoutRule(tables), "Give each column an outcome in worker/records/settings/purge-rules.ts").toEqual([]);
  });

  it("names a new column that has no rule", () => {
    const added = pgTable("new_things", {
      id: uuid("id").primaryKey(),
      createdBy: uuid("created_by"),
      eventId: uuid("event_id").references(() => schema.events.id),
      clientId: uuid("client_id"),
      staffIds: jsonb("staff_ids"),
    });
    expect(withoutRule([added])).toEqual(["new_things.event_id", "new_things.client_id", "new_things.staff_ids"]);
  });

  it("names only columns the schema has", () => {
    const columns = new Set(tables.flatMap((table) => {
      const config = getTableConfig(table);
      return config.columns.map((column) => `${config.name}.${column.name}`);
    }));
    expect([...idRules, ...jsonRules].filter((name) => !columns.has(name))).toEqual([]);
    const names = new Set(tables.map((table) => getTableConfig(table).name));
    expect([...Object.keys(owns), ...Object.keys(references), ...Object.keys(clears), ...Object.keys(idLists), ...Object.keys(attachmentTypes)]
      .filter((name) => !names.has(name))).toEqual([]);
  });

  it("calls whatever is in the way by a plain name", () => {
    const labels = [...Object.values(keyed), ...[...Object.values(references), ...Object.values(idLists)].flat().map((each) => each.label),
      labelOf("chat_messages"), labelOf("a_table_without_a_rule")];
    expect(labels.filter((label) => !/^[A-Za-z]+( [a-z]+)*$/.test(label))).toEqual([]);
    expect(labelOf("chat_messages")).toBe("messages");
    expect(labelOf("a_table_without_a_rule")).toBe("other records");
  });
});
