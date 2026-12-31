import { sql } from "drizzle-orm";
import { LIST_PAGE } from "../../../../shared/list-pages";
import type { PortionSet } from "./portion";

// The lists of the Sales pages. Each of the 600 events comes from a lead with a
// proposal of two uploaded versions and has its signed contract, three scheduled
// payments, two payments received and an invoice; half have an addendum out.
export const sales: PortionSet = {
  seed: async (db) => {
    await db.execute(sql`
      create temporary table seeded_sales as
      select e.id as event_id, e.client_id, e.starts_at, row_number() over (order by e.starts_at, e.id)::int as n,
        gen_random_uuid() as lead_id, gen_random_uuid() as proposal_id, gen_random_uuid() as version_id, gen_random_uuid() as file_id
      from events e
    `);
    await db.execute(sql`
      insert into leads (id, name, event_name, status, client_id, event_id)
      select lead_id, 'Contact ' || n, 'Garden Reception ' || n, 'closed', client_id, event_id from seeded_sales
    `);
    await db.execute(sql`update events e set lead_id = s.lead_id from seeded_sales s where s.event_id = e.id`);
    await db.execute(sql`
      insert into proposals (id, lead_id, client_id, title, active, created_at)
      select proposal_id, lead_id, client_id, 'Garden Reception ' || n || ' Proposal', true, starts_at - interval '90 days' from seeded_sales
    `);
    await db.execute(sql`
      insert into proposal_versions (id, proposal_id, number, status, completed_at, docx, pdf)
      select case when number = 2 then version_id else gen_random_uuid() end, proposal_id, number, 'ready', starts_at - (90 - number) * interval '1 day',
        jsonb_build_object('key', 'proposals/' || proposal_id || '/' || number || '.docx', 'fileName', 'Garden Reception ' || n || ' Proposal v' || number || '.docx', 'contentType', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'size', 48000),
        jsonb_build_object('key', 'proposals/' || proposal_id || '/' || number || '.pdf', 'fileName', 'Garden Reception ' || n || ' Proposal v' || number || '.pdf', 'contentType', 'application/pdf', 'size', 210000)
      from seeded_sales, generate_series(1, 2) as number
    `);
    await db.execute(sql`
      insert into attachments (id, record_type, record_id, document_id, file_name, doc_type, status, variants)
      select file_id, 'lead', lead_id, file_id, 'Signed Contract ' || n || '.pdf', 'contract', 'ready',
        jsonb_build_array(jsonb_build_object('name', 'original', 'key', 'attachments/' || file_id, 'contentType', 'application/pdf', 'size', 180000))
      from seeded_sales
    `);
    await db.execute(sql`
      insert into contracts (event_id, proposal_id, version_id, signed_at, client_signer, salesperson_signer, card_on_file, card_last_4, attachment_id)
      select event_id, proposal_id, version_id, starts_at - interval '60 days', 'Contact ' || n, 'Casey Example', true, '4242', file_id from seeded_sales
    `);
    await db.execute(sql`
      insert into addendums (event_id, proposal_id, proposal_version_id, sent_at)
      select event_id, proposal_id, version_id, starts_at - interval '20 days' from seeded_sales where n % 2 = 0
    `);
    await db.execute(sql`
      insert into payment_schedule_items (event_id, kind, label, amount_cents, due_date)
      select event_id, case step when 1 then 'deposit' when 2 then 'installment' else 'balance' end, 'Part ' || step, 150000, (starts_at - (70 - 20 * step) * interval '1 day')::date
      from seeded_sales, generate_series(1, 3) as step
    `);
    await db.execute(sql`
      insert into payments (event_id, method, amount_cents, received_on, reference)
      select event_id, 'check', 120000, (starts_at - (60 - 20 * step) * interval '1 day')::date, 'Check ' || n || '-' || step
      from seeded_sales, generate_series(1, 2) as step
    `);
    await db.execute(sql`
      insert into invoices (event_id, number, amount_total, balance_due, document_id, content, template, company, event_title, event_date, client_name, recipient)
      select event_id, 'INV-' || lpad(n::text, 4, '0'), 450000, 210000, gen_random_uuid(), '{"lines":[],"adjustments":[],"paymentText":""}', '{}', '{"name":"Example Catering","address":"","logo":null}',
        'Garden Reception ' || n, starts_at::date, 'Client ' || n, 'client@example.com'
      from seeded_sales
    `);
    await db.execute(sql`drop table seeded_sales`);
  },
  portions: [
    { name: "Payment", path: "/api/events/payments/all", largest: LIST_PAGE.payments },
    { name: "Contracts", path: "/api/proposals/contracts/all", largest: LIST_PAGE.contracts },
    { name: "Invoices", path: "/api/invoices", largest: LIST_PAGE.invoices },
    { name: "Proposals", path: "/api/proposals/files", largest: LIST_PAGE.proposals },
  ],
};
