import { expect, it } from "vitest";
import { upgradeFrom, type Sql } from "../../fixtures/documents/template-upgrade";

// An event keeps none of its lead's details: the columns that held them go, with
// their indexes and check, and every event row keeps the rest. Synthetic rows only.

const TAG = "_drop_event_lead_columns";
const id = (n: number) => `e9030000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const leadColumns = [
  "received_at", "channel", "source", "source_lead_id", "source_lead_url", "purchased",
  "contact_name", "contact_email", "contact_phone", "contact_phone_digits",
  "notes", "budget", "budget_cents", "message", "raw_payload", "first_responded_at",
  "merged_into_event_id", "merged_at", "merged_by",
];

type Row = Record<string, unknown>;
const rowsOf = async (client: Sql, table: "events" | "attachments") =>
  (await client.unsafe<{ row: Row }[]>(`select to_jsonb(t) as row from ${table} t order by id`)).map(({ row }) => row);
const columnsOf = async (client: Sql, table: string) =>
  (await client<{ column_name: string }[]>`select column_name from information_schema.columns where table_schema = 'public' and table_name = ${table}`)
    .map((row) => row.column_name);

async function seed(client: Sql) {
  await client`insert into leads (id, event_name, status) values (${id(1)}, 'Synthetic gala', 'closing')`;
  // One with every lead detail filled in, one merged into it, and a bare one.
  await client`insert into events (id, title, starts_at, ends_at, status, guest_count, address, date_tbd, payment_method, social_handle, lost_reason, lead_id, event_notes,
      received_at, channel, source, source_lead_id, source_lead_url, purchased, contact_name, contact_email, contact_phone, contact_phone_digits,
      notes, budget, budget_cents, message, raw_payload, first_responded_at)
    values (${id(11)}, 'Synthetic gala', '2031-06-14T22:00:00Z', '2031-06-15T02:30:00Z', 'pending', 120, '1 Synthetic Way', true, 'check', 'synthetic', 'Synthetic reason', ${id(1)},
      '{"type":"doc"}'::jsonb, '2031-01-01T00:00:00Z', 'collector', 'Synthetic site', 'lead-1', 'https://leads.example/1', true, 'Synthetic Person', 'person@leads.example',
      '(555) 010-0100', '5550100100', '{"type":"doc"}'::jsonb, '$5k', 500000, 'Synthetic message', '{"id":1}'::jsonb, '2031-01-02T00:00:00Z')`;
  await client`insert into events (id, title, starts_at, status, archived_at, merged_into_event_id, merged_at, merged_by)
    values (${id(12)}, 'Synthetic copy', '2031-06-14T22:00:00Z', 'canceled', '2031-01-03T00:00:00Z', ${id(11)}, '2031-01-03T00:00:00Z', ${id(99)})`;
  await client`insert into events (id, title, starts_at) values (${id(13)}, 'Synthetic lunch', '2031-07-01T16:00:00Z')`;
  await client`insert into attachments (id, record_type, record_id, file_name, variants, doc_type, content_status, approved_for_marketing)
    values (${id(21)}, 'event', ${id(11)}, 'synthetic.jpg', '{}'::jsonb, 'photo', 'posted', true)`;
}

it("drops the lead's columns from events and the unused marketing flag from files, and keeps every row", async () => {
  let before: { events: Row[]; attachments: Row[] } | undefined;
  const after = await upgradeFrom(TAG, async (client) => {
    await seed(client);
    before = { events: await rowsOf(client, "events"), attachments: await rowsOf(client, "attachments") };
    expect(Object.keys(before.events[0])).toEqual(expect.arrayContaining(leadColumns));
  }, async (client) => ({
    events: await rowsOf(client, "events"),
    attachments: await rowsOf(client, "attachments"),
    eventColumns: await columnsOf(client, "events"),
    fileColumns: await columnsOf(client, "attachments"),
    indexes: (await client<{ indexname: string }[]>`select indexname from pg_indexes where tablename = 'events'`).map((row) => row.indexname),
    checks: (await client<{ conname: string }[]>`select conname from pg_constraint where conrelid = 'events'::regclass`).map((row) => row.conname),
  }));

  expect(after.eventColumns.filter((column) => leadColumns.includes(column))).toEqual([]);
  expect(after.fileColumns).not.toContain("approved_for_marketing");
  // What the event uses itself stays.
  expect(after.eventColumns).toEqual(expect.arrayContaining(["date_tbd", "payment_method", "assigned_salesperson_id", "lead_id", "social_handle", "lost_reason"]));
  for (const index of ["events_received_at_idx", "events_source_idx", "events_contact_email_lower_idx", "events_contact_phone_idx", "events_contact_name_trgm_idx"])
    expect(after.indexes).not.toContain(index);
  expect(after.checks).not.toContain("events_channel_check");
  expect(after.checks).not.toContain("events_merged_into_event_id_events_id_fk");

  const without = (rows: Row[], gone: string[]) => rows.map((row) => Object.fromEntries(Object.entries(row).filter(([column]) => !gone.includes(column))));
  expect(after.events).toEqual(without(before!.events, leadColumns));
  expect(after.attachments).toEqual(without(before!.attachments, ["approved_for_marketing"]));
}, 60_000);
