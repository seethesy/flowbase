import { sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import type { PostgresJsQueryResultHKT } from "drizzle-orm/postgres-js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- any test database, with or without a schema.
type TestDb = PgDatabase<PostgresJsQueryResultHKT, any, any>;

// 1,200 leads, 600 clients and 1,200 events, more than one portion of each, with
// what the Sales tracker's rows take from other records. Every third record is
// the first salesperson's, every third the second's, the rest nobody's; seven
// records in a row were made at the same moment. Records are named by number.
const id = (kind: string, n: number) => `${kind}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const many = {
  client: (n: number) => id("a", n), lead: (n: number) => id("b", n), event: (n: number) => id("e", n),
  // A lead's first and second proposal; the third is `signedLead`'s alone.
  proposal: (lead: number, which: 1 | 2 | 3 = 1) => id("c", lead * 3 + which),
  // Every one of these is the first salesperson's.
  signedLead: 6, undecidedLead: 12, sharedLead: 9, lostLead: 15, archivedEvent: 18, internalEvent: 21,
  archivedClient: 24, typedRevenue: 27, withoutLead: 1002,
};
const uuid = (kind: string, n: string) => sql.raw(`('${kind}0000000-0000-4000-8000-' || lpad((${n})::text, 12, '0'))::uuid`);
const docx = sql`'{"key":"file.docx","fileName":"file.docx","contentType":"application/vnd.openxmlformats-officedocument.wordprocessingml.document","size":10}'::jsonb`;
const madeAt = sql.raw("timestamptz '2026-01-01 12:00Z' + (n / 7) * interval '1 hour'");

export async function seedManySales(db: TestDb, [first, second]: readonly string[]) {
  const owner = sql`(case n % 3 when 0 then ${first}::uuid when 1 then ${second}::uuid end)`;
  await db.execute(sql`insert into clients (id, name, kind, assigned_salesperson_id, created_at, updated_at)
    select ${uuid("a", "n")}, 'Client ' || n, 'organization', ${owner}, ${madeAt}, ${madeAt} from generate_series(1, 600) n`);
  await db.execute(sql`insert into leads (id, name, event_name, client_id, status, source, event_type, event_date, assigned_salesperson_id, created_at, updated_at, message)
    select ${uuid("b", "n")}, 'Person ' || n, case when n % 4 = 0 then '' else 'Party ' || n end, case when n % 5 > 0 then ${uuid("a", "(n - 1) % 600 + 1")} end,
      case when n % 12 = 11 then 'lost' when n <= 1000 then 'closed' else 'p_sent' end, case when n % 2 = 0 then 'Referral' else '' end, 'Wedding', date '2026-06-01' + n % 300, ${owner}, ${madeAt}, ${madeAt}, 'A message'
    from generate_series(1, 1200) n`);
  await db.execute(sql`insert into events (id, title, lead_id, client_id, starts_at, status, event_type, assigned_salesperson_id, booked_at, created_at, updated_at)
    select ${uuid("e", "n")}, 'Event ' || n, case when n <= 1000 then ${uuid("b", "n")} end, case when n % 5 > 0 then ${uuid("a", "(n - 1) % 600 + 1")} end,
      timestamptz '2026-06-01 22:00Z' + (n % 300) * interval '1 day', case when n % 12 = 11 then 'canceled' when n % 2 = 0 then 'preparation' else 'finished' end, 'Wedding', ${owner},
      case when n % 3 = 0 then ${madeAt} end, ${madeAt}, ${madeAt}
    from generate_series(1, 1200) n`);
  await db.execute(sql`update leads set event_id = events.id from events where events.lead_id = leads.id`);
  // One proposal for each lead and a second for every other one, changed later.
  await db.execute(sql`insert into proposals (id, lead_id, title, active, assigned_salesperson_id, created_at, updated_at)
    select ${uuid("c", "n * 3 + which")}, ${uuid("b", "n")}, 'Proposal ' || n || '.' || which, which = 1 and n % 4 = 0, ${owner}, ${madeAt}, ${madeAt} + which * interval '1 minute'
    from generate_series(1, 1200) n, generate_series(1, 3) which where which = 1 or (which = 2 and n % 2 = 0) or n = ${many.signedLead}`);
  // A price of its own for two proposals in three, else what was read from its file.
  await db.execute(sql`insert into proposal_versions (id, proposal_id, number, status, completed_at, docx, pricing)
    select ${uuid("d", "n * 3 + which")}, id, 1, 'ready', now(), ${docx}, case when n % 3 < 2 then jsonb_build_object('lines', '[]'::jsonb, 'totalCents', n * 1000 + which) end
    from (select id, split_part(split_part(title, ' ', 2), '.', 1)::int n, split_part(title, '.', 2)::int which from proposals) made`);
  await db.execute(sql`update proposals set current_version_id = proposal_versions.id from proposal_versions where proposal_versions.proposal_id = proposals.id`);
  await db.execute(sql`insert into proposal_mappings (proposal_id, version_id, data)
    select proposal_id, id, jsonb_build_object('totalCents', (right(id::text, 12)::bigint + 7) * 100) from proposal_versions where pricing is null`);
  await db.execute(sql`insert into payment_schedule_items (event_id, kind, amount_cents, due_date) select ${uuid("e", "n")}, 'balance', n * 100, date '2026-06-01' from generate_series(2, 1200, 2) n`);
  await db.execute(sql`insert into payments (event_id, method, amount_cents, received_on) select ${uuid("e", "n")}, 'cash', n * 10, date '2026-05-01' from generate_series(1, 1200, 3) n`);
  await db.execute(sql`insert into payments (event_id, method, amount_cents, received_on) select ${uuid("e", "n")}, 'zelle', 5, date '2026-05-02' from generate_series(3, 1200, 3) n`);
  await db.execute(sql`insert into audit_log (entity_type, entity_id, action, changes, created_at)
    select kind, id, 'update', '{}'::jsonb, timestamptz '2026-08-01 12:00Z' + (n % 50) * interval '1 day'
    from generate_series(5, 600, 5) n, lateral (values ('client', ${uuid("a", "n")}), ('lead', ${uuid("b", "n")}), ('event', ${uuid("e", "n")}), ('proposal', ${uuid("c", "n * 3 + 1")})) records (kind, id)`);
  const { signedLead, undecidedLead, sharedLead, lostLead, archivedEvent, internalEvent, archivedClient, typedRevenue } = many;
  await db.execute(sql`insert into contracts (event_id, proposal_id, version_id, signed_at, client_signer, salesperson_signer)
    values (${many.event(signedLead)}, ${many.proposal(signedLead, 3)}, ${id("d", signedLead * 3 + 3)}, now(), 'Client', 'Salesperson')`);
  // The signed one was changed first, the Active one next, the other one last.
  await db.execute(sql`update proposals set active = (id = ${many.proposal(signedLead)}), updated_at = timestamptz '2026-03-01 12:00Z' + (case id when ${many.proposal(signedLead, 3)} then 1 when ${many.proposal(signedLead)} then 2 else 3 end) * interval '1 day'
    where lead_id = ${many.lead(signedLead)}`);
  await db.execute(sql`update proposals set active = false where lead_id = ${many.lead(undecidedLead)}`);
  await db.execute(sql`insert into lead_salespeople (lead_id, user_id, position) values (${many.lead(sharedLead)}, ${second}, 1)`);
  await db.execute(sql`insert into event_salespeople (event_id, user_id, position) values (${many.event(sharedLead)}, ${second}, 1)`);
  await db.execute(sql`update leads set status = 'lost' where id = ${many.lead(lostLead)}`);
  await db.execute(sql`update events set archived_at = now() where id = ${many.event(archivedEvent)}`);
  await db.execute(sql`update events set internal = true where id = ${many.event(internalEvent)}`);
  await db.execute(sql`update clients set archived_at = now() where id = ${many.client(archivedClient)}`);
  await db.execute(sql`insert into event_financials (event_id, revenue_cents) values (${many.event(typedRevenue)}, 7654321)`);
}
