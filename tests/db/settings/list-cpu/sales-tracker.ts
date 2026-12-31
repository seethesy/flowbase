import { sql } from "drizzle-orm";
import { LIST_PAGE } from "../../../../shared/list-pages";
import type { PortionSet } from "./portion";

// The Sales tracker, a portion of each kind of record. To the 600 leads and
// events of the Sales pages' lists (sales.ts), which have their payments, it adds
// a second proposal for each lead, a price on every version, salespeople and a
// line of history and of conversation for each record.
const ofKind = (kind: string) => (rows: Record<string, unknown>[]) => rows.filter((row) => row.kind === kind).length;
const salesperson = sql`(select id from users where role = 'salesperson' order by id limit 1)`;
export const salesTracker: PortionSet = {
  seed: async (db) => {
    await db.execute(sql`insert into proposals (lead_id, client_id, title) select id, client_id, event_name || ' Second Proposal' from leads`);
    await db.execute(sql`
      insert into proposal_versions (proposal_id, number, status, completed_at, docx)
      select id, 1, 'ready', now(), '{"key":"second.docx","fileName":"second.docx","contentType":"application/vnd.openxmlformats-officedocument.wordprocessingml.document","size":10}'
      from proposals p where not exists (select 1 from proposal_versions v where v.proposal_id = p.id)
    `);
    await db.execute(sql`update proposal_versions set pricing = '{"lines":[],"percentRows":[],"subtotalCents":450000,"totalCents":450000}'`);
    await db.execute(sql`
      update proposals p set current_version_id = v.id, assigned_salesperson_id = ${salesperson}
      from proposal_versions v where v.proposal_id = p.id and not exists (select 1 from proposal_versions later where later.proposal_id = p.id and later.number > v.number)
    `);
    for (const [kind, table] of [["lead", "leads"], ["client", "clients"], ["event", "events"], ["proposal", "proposals"]] as const) {
      if (kind !== "proposal") {
        await db.execute(sql`update ${sql.raw(table)} set assigned_salesperson_id = ${salesperson}`);
        await db.execute(sql`insert into communications (${sql.raw(`${kind}_id`)}, kind, summary, occurred_at) select id, 'call', 'Went over the menu', now() from ${sql.raw(table)}`);
      }
      await db.execute(sql`insert into audit_log (entity_type, entity_id, action, changes) select ${kind}, id, 'update', '{}' from ${sql.raw(table)}`);
    }
  },
  portions: [
    { name: "the Sales tracker's leads", path: "/api/sales?kind=lead", largest: LIST_PAGE.salesLeads, counted: ofKind("lead") },
    { name: "the Sales tracker's clients", path: "/api/sales?kind=client", largest: LIST_PAGE.salesClients },
    { name: "the Sales tracker's events", path: "/api/sales?kind=event", largest: LIST_PAGE.salesEvents },
  ],
};
