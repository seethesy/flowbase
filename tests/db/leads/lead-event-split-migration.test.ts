import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";

// Upgrading splits every record of the single pipeline into a lead, an event
// or a linked pair. Synthetic rows only: one record for each kind the move
// knows, and the odd ones (archived, merged away, no status history, an old
// leads-table row behind the record).
const SPLIT = "_lead_event_split";

type Sql = ReturnType<typeof postgres>;
const id = (n: number) => `d8950000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const ids = {
  admin: id(1),
  seller: id(2),
  client: id(3),
  poc: id(4),
  // Records, by what they become.
  pSent: id(10), // lead, same id
  closed: id(11), // pair, lead takes the old leads-table id
  importedFinished: id(12), // event only
  lostWithBeo: id(13), // pair, Canceled event
  lostPlain: id(14), // lead, same id
  negotiationPaid: id(15), // pair, Canceled event keeps the contract and payment
  internalClosed: id(16), // event only, Preparation
  internalFinished: id(17), // event only, Finished
  internalLost: id(18), // event only, Canceled
  internalWithProposal: id(19), // pair with an archived lead
  mergedAway: id(20), // archived lead pointing at pSent
  archivedInquiry: id(21), // archived lead
  closingNoHistory: id(22), // pair, Pending
  closedNoLead: id(23), // event only, Preparation
  lostNoLead: id(24), // event only, Canceled
  inquiryWithDrinks: id(25), // pair, Canceled event keeps the drinks
  inquiryTbd: id(26), // lead with no date
  inquiryStructured: id(27), // lead; its proposal document carries the drinks
  finishedWithLead: id(28), // pair, lead Closed, event Finished
  // Old leads-table rows.
  retiredClosed: id(40),
  retiredPSent: id(41),
  // Rows around them.
  proposalPSent: id(50),
  proposalClosed: id(51),
  proposalLost: id(52),
  proposalPaid: id(53),
  proposalInternal: id(54),
  proposalClosing: id(55),
  proposalStructured: id(56),
  proposalFinished: id(57),
  versionPaid: id(60),
  versionStructured: id(61),
  taskFollowUpLead: id(70),
  taskFollowUpEvent: id(71),
  taskPSent: id(72),
  taskClosed: id(73),
  item: id(80),
};

async function scratch<T>(name: string, run: (client: Sql, db: ReturnType<typeof drizzle>, folder: string, journal: { entries: { tag: string }[] }) => Promise<T>) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL must point to disposable CI Postgres.");
  const admin = postgres(url, { max: 1 });
  const database = `${name}_${crypto.randomUUID().replaceAll("-", "")}`;
  const folder = await mkdtemp(join(tmpdir(), "flowbase-split-"));
  let client: Sql | undefined;
  let created = false;
  try {
    await admin.unsafe(`CREATE DATABASE "${database}"`);
    created = true;
    const upgradeUrl = new URL(url);
    upgradeUrl.pathname = `/${database}`;
    client = postgres(upgradeUrl.toString(), { max: 1, onnotice: () => undefined });
    const db = drizzle(client);
    const journal = JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8"));
    const move = journal.entries.findIndex((entry: { tag: string }) => entry.tag.endsWith(SPLIT));
    expect(move).toBeGreaterThan(0);
    const before = journal.entries.slice(0, move);
    await mkdir(join(folder, "meta"));
    await writeFile(join(folder, "meta/_journal.json"), JSON.stringify({ ...journal, entries: before }));
    for (const entry of before) await copyFile(`drizzle/${entry.tag}.sql`, join(folder, `${entry.tag}.sql`));
    await migrate(db, { migrationsFolder: folder });
    return await run(client, db, folder, journal);
  } finally {
    await client?.end();
    if (created) await admin.unsafe(`DROP DATABASE "${database}"`);
    await admin.end();
    await rm(folder, { recursive: true, force: true });
  }
}

// A Notes document: one paragraph per line.
const doc = (...lines: string[]) => ({ type: "doc", content: lines.map((line) =>
  (line ? { type: "paragraph", content: [{ type: "text", text: line }] } : { type: "paragraph" })) });

// One record of the single pipeline, as the app wrote it before the split.
async function record(client: Sql, row: {
  id: string; title: string; status: string; channel?: string; internal?: boolean; contact?: boolean; client?: boolean;
  leadId?: string; archived?: boolean; mergedInto?: string; dateTbd?: boolean; createdAt?: string; lostReason?: string;
}) {
  const contact = row.contact ?? true;
  await client`insert into events (id, title, starts_at, ends_at, status, channel, internal, event_type, guest_count, address,
      contact_name, contact_email, contact_phone, contact_phone_digits, source, client_id, poc_contact_id, lead_id,
      assigned_salesperson_id, archived_at, merged_into_event_id, merged_at, date_tbd, created_at, received_at, lost_reason)
    values (${row.id}, ${row.title}, '2031-06-14T22:00:00Z', '2031-06-15T02:30:00Z', ${row.status}, ${row.channel ?? "manual"},
      ${row.internal ?? false}, ${row.internal ? "Internal" : "Wedding"}, 120, '1 Synthetic Way',
      ${contact ? `Contact ${row.title}` : ""}, ${contact ? `${row.id.slice(-4)}@split.example` : ""},
      ${contact ? "(555) 010-0100" : ""}, ${contact ? "5550100100" : ""}, ${contact ? "Synthetic referral" : ""},
      ${row.client ? ids.client : null}, ${row.client ? ids.poc : null}, ${row.leadId ?? null},
      ${row.internal ? null : ids.seller}, ${row.archived ? "2030-02-01T00:00:00Z" : null}, ${row.mergedInto ?? null},
      ${row.mergedInto ? "2030-02-01T00:00:00Z" : null}, ${row.dateTbd ?? false},
      ${row.createdAt ?? "2030-01-01T00:00:00Z"}, ${row.createdAt ?? "2030-01-01T00:00:00Z"}, ${row.lostReason ?? ""})`;
}

const history = (client: Sql, eventId: string, moves: [string | null, string, string][]) =>
  Promise.all(moves.map(([from, to, at]) =>
    client`insert into event_status_history (event_id, from_status, to_status, created_at) values (${eventId}, ${from}, ${to}, ${at})`));

const proposal = (client: Sql, proposalId: string, eventId: string, stage: string, options: { archived?: boolean } = {}) =>
  client`insert into proposals (id, event_id, title, stage, active, archived_at)
    values (${proposalId}, ${eventId}, 'Synthetic proposal', ${stage}, ${!options.archived}, ${options.archived ? "2030-02-01T00:00:00Z" : null})`;

async function seed(client: Sql) {
  await client`insert into users (id, email, role, mobile, name) values
    (${ids.admin}, 'admin@split.example', 'admin', '555-0101', 'Synthetic admin'),
    (${ids.seller}, 'seller@split.example', 'sales_manager', '555-0102', 'Synthetic seller')`;
  await client`insert into clients (id, name, kind) values (${ids.client}, 'Synthetic Client Co', 'organization')`;
  await client`insert into client_contacts (id, client_id, name, role, email, phone, phone_digits)
    values (${ids.poc}, ${ids.client}, 'Synthetic Poc', 'primary_poc', 'poc@split.example', '(555) 010-0199', '5550100199')`;
  await client`insert into bar_inventory_items (id, kind, subtype, name) values (${ids.item}, 'consumable', 'bar', 'Synthetic gin')`;

  // The old leads table: one row behind the Closed record, one behind the P Sent one.
  await client`alter table leads disable trigger leads_read_only`;
  await client`insert into leads (id, channel, source, name, status) values
    (${ids.retiredClosed}, 'collector', 'Synthetic referral', 'Old lead of the closed record', 'closed'),
    (${ids.retiredPSent}, 'manual', 'Synthetic referral', 'Old lead of the sent record', 'p_sent')`;

  await record(client, { id: ids.pSent, title: "Sent", status: "p_sent", leadId: ids.retiredPSent });
  await record(client, { id: ids.closed, title: "Closed", status: "closed", client: true, leadId: ids.retiredClosed });
  await record(client, { id: ids.importedFinished, title: "Imported finished", status: "finished", channel: "import", contact: false });
  await record(client, { id: ids.lostWithBeo, title: "Lost with a BEO", status: "lost", lostReason: "Chose another caterer" });
  await record(client, { id: ids.lostPlain, title: "Lost", status: "lost", lostReason: "Budget" });
  await record(client, { id: ids.negotiationPaid, title: "Negotiating, paid", status: "negotiation", client: true });
  await record(client, { id: ids.internalClosed, title: "Team tasting", status: "closed", channel: "app", internal: true, contact: false });
  await record(client, { id: ids.internalFinished, title: "Team training", status: "finished", channel: "app", internal: true, contact: false });
  await record(client, { id: ids.internalLost, title: "Team outing", status: "lost", channel: "app", internal: true, contact: false });
  await record(client, { id: ids.internalWithProposal, title: "Staff party", status: "closed", channel: "app", internal: true, contact: false });
  await record(client, { id: ids.mergedAway, title: "Sent twice", status: "inquiry", archived: true, mergedInto: ids.pSent });
  await record(client, { id: ids.archivedInquiry, title: "Archived inquiry", status: "inquiry", archived: true });
  await record(client, { id: ids.closingNoHistory, title: "Closing", status: "closing", createdAt: "2030-03-01T00:00:00Z" });
  await record(client, { id: ids.closedNoLead, title: "Booked in app", status: "closed", channel: "app", contact: false, client: true });
  await record(client, { id: ids.lostNoLead, title: "Called off in app", status: "lost", channel: "app", contact: false });
  await record(client, { id: ids.inquiryWithDrinks, title: "Inquiry with drinks", status: "inquiry" });
  await record(client, { id: ids.inquiryTbd, title: "Inquiry without a date", status: "inquiry", dateTbd: true });
  await record(client, { id: ids.inquiryStructured, title: "Inquiry with a built proposal", status: "p_creation" });
  await record(client, { id: ids.finishedWithLead, title: "Finished", status: "finished", client: true });
  // As the Events importer wrote a Finished row: its own source and row key,
  // the file it came from, the sheet's notes as the message and as Notes, the
  // client's name as the contact, and the client made from the row.
  await client`update events set source = 'Events import', source_lead_id = 'imported finished|2031-06-14', message = 'Synthetic sheet notes',
    raw_payload = '{"importId":"synthetic","fileName":"events.csv"}'::jsonb, contact_name = 'Synthetic Client Co', client_id = ${ids.client},
    event_notes = ${JSON.stringify(doc("Synthetic sheet notes"))}::jsonb where id = ${ids.importedFinished}`;
  // The app-made contact of a booked event repeats its client's point of contact.
  await client`update events set contact_name = 'Synthetic Poc', contact_email = 'poc@split.example', contact_phone = '(555) 010-0199',
    contact_phone_digits = '5550100199' where id = ${ids.closedNoLead}`;
  await client`update leads set converted_event_id = ${ids.closed} where id = ${ids.retiredClosed}`;

  // The first salesperson is written with the record; a second one is added.
  await client`insert into event_salespeople (event_id, user_id, position) values (${ids.pSent}, ${ids.admin}, 1)`;

  await history(client, ids.pSent, [[null, "inquiry", "2030-01-01T00:00:00Z"], ["inquiry", "p_creation", "2030-01-02T00:00:00Z"], ["p_creation", "p_sent", "2030-01-03T00:00:00Z"]]);
  await history(client, ids.closed, [[null, "inquiry", "2030-01-01T00:00:00Z"], ["inquiry", "closing", "2030-01-10T00:00:00Z"], ["closing", "closed", "2030-01-12T00:00:00Z"]]);
  await history(client, ids.lostWithBeo, [[null, "inquiry", "2030-01-01T00:00:00Z"], ["inquiry", "closing", "2030-01-10T00:00:00Z"], ["closing", "lost", "2030-01-15T00:00:00Z"]]);
  await history(client, ids.lostPlain, [[null, "inquiry", "2030-01-01T00:00:00Z"], ["inquiry", "lost", "2030-01-05T00:00:00Z"]]);
  await history(client, ids.negotiationPaid, [[null, "inquiry", "2030-01-01T00:00:00Z"], ["inquiry", "negotiation", "2030-01-04T00:00:00Z"]]);
  await history(client, ids.internalClosed, [[null, "closed", "2030-01-01T00:00:00Z"]]);
  await history(client, ids.finishedWithLead, [[null, "inquiry", "2030-01-01T00:00:00Z"], ["inquiry", "closed", "2030-01-08T00:00:00Z"],
    ["closed", "finished", "2030-01-20T00:00:00Z"], ["finished", "closed", "2030-01-21T00:00:00Z"], ["closed", "finished", "2030-01-22T00:00:00Z"]]);

  await proposal(client, ids.proposalPSent, ids.pSent, "p_sent");
  await proposal(client, ids.proposalClosed, ids.closed, "closed");
  await proposal(client, ids.proposalLost, ids.lostWithBeo, "lost");
  await proposal(client, ids.proposalPaid, ids.negotiationPaid, "negotiation");
  await proposal(client, ids.proposalInternal, ids.internalWithProposal, "inquiry", { archived: true });
  await proposal(client, ids.proposalClosing, ids.closingNoHistory, "closing");
  await proposal(client, ids.proposalStructured, ids.inquiryStructured, "p_creation");
  await proposal(client, ids.proposalFinished, ids.finishedWithLead, "closed");
  await client`insert into proposal_versions (id, proposal_id, number, status, pdf, completed_at) values
    (${ids.versionPaid}, ${ids.proposalPaid}, 1, 'ready', '{"key":"synthetic/paid.pdf"}'::jsonb, '2030-01-04T00:00:00Z')`;
  await client`insert into proposal_versions (id, proposal_id, number, status, pdf, completed_at, document) values
    (${ids.versionStructured}, ${ids.proposalStructured}, 1, 'ready', '{"key":"synthetic/built.pdf"}'::jsonb, '2030-01-04T00:00:00Z', '{"sections":[]}'::jsonb)`;
  await client`update proposals set current_version_id = ${ids.versionStructured} where id = ${ids.proposalStructured}`;

  // Event-side rows.
  await client`insert into beos (event_id) values (${ids.closed}), (${ids.lostWithBeo})`;
  await client`insert into payments (event_id, method, amount_cents, received_on) values
    (${ids.closed}, 'check', 50000, '2030-01-13'), (${ids.negotiationPaid}, 'check', 25000, '2030-01-05')`;
  await client`insert into contracts (event_id, proposal_id, version_id, signed_at, client_signer, salesperson_signer)
    values (${ids.negotiationPaid}, ${ids.proposalPaid}, ${ids.versionPaid}, '2030-01-05T00:00:00Z', 'Synthetic signer', 'Synthetic seller')`;
  // Drinks: kept with an event where nothing else carries them, dropped where
  // they are empty or the proposal document has its own copy.
  await client`insert into event_drinks (event_id, value) values
    (${ids.inquiryWithDrinks}, ${JSON.stringify({ packages: [], extras: [{ itemId: ids.item, quantity: 4 }] })}::jsonb),
    (${ids.inquiryStructured}, ${JSON.stringify({ packages: [], extras: [{ itemId: ids.item, quantity: 2 }] })}::jsonb),
    (${ids.pSent}, ${JSON.stringify({ packages: [], extras: [] })}::jsonb)`;

  // Rows a lead has no use for go with its events row.
  await client`insert into event_requirements (event_id, item_id, basis, quantity, source) values (${ids.pSent}, ${ids.item}, 'fixed', 2, 'bar')`;
  await client`insert into event_bar_tiers (event_id, category, tier, quantity) values (${ids.pSent}, 'Liquor', 'rail', 1)`;
  // Possible duplicates: lead to lead (kept), lead to pair (re-pointed), lead to event (dropped).
  await client`insert into lead_duplicates (lead_id, matched_lead_id, reason) values
    (${ids.lostPlain}, ${ids.pSent}, 'email'),
    (${ids.pSent}, ${ids.closed}, 'phone'),
    (${ids.pSent}, ${ids.closedNoLead}, 'phone')`;
  await client`insert into lead_warning_dismissals (event_id, warning, cause) values
    (${ids.inquiryTbd}, 'needs_review', 'no_date'), (${ids.closed}, 'needs_review', 'no_contact'), (${ids.closedNoLead}, 'needs_review', 'no_contact')`;

  // The communication log and its follow-up tasks.
  await client`insert into tasks (id, title, event_id) values
    (${ids.taskFollowUpLead}, 'Follow up before closing', ${ids.closed}),
    (${ids.taskFollowUpEvent}, 'Follow up after closing', ${ids.closed}),
    (${ids.taskPSent}, 'Chase the proposal', ${ids.pSent}),
    (${ids.taskClosed}, 'Order linens', ${ids.closed})`;
  await client`insert into communications (event_id, kind, occurred_at, summary, follow_up_task_id) values
    (${ids.closed}, 'call', '2030-01-05T00:00:00Z', 'Synthetic call before closing', ${ids.taskFollowUpLead}),
    (${ids.closed}, 'email', '2030-01-20T00:00:00Z', 'Synthetic email after closing', ${ids.taskFollowUpEvent}),
    (${ids.pSent}, 'note', '2030-01-03T00:00:00Z', 'Synthetic note on the sent record', null),
    (${ids.closedNoLead}, 'note', '2030-01-03T00:00:00Z', 'Synthetic note on the booked event', null)`;

  // History, activity time, files and a notification.
  await client`insert into audit_log (entity_type, entity_id, action, changes, created_at) values
    ('lead', ${ids.pSent}, 'create', '{}'::jsonb, '2030-01-01T00:00:00Z'),
    ('event', ${ids.pSent}, 'update', '{}'::jsonb, '2030-01-02T00:00:00Z'),
    ('lead', ${ids.closed}, 'create', '{}'::jsonb, '2030-01-01T00:00:00Z'),
    ('event', ${ids.closed}, 'update', '{}'::jsonb, '2030-01-05T00:00:00Z'),
    ('event', ${ids.closed}, 'update', '{}'::jsonb, '2030-01-20T00:00:00Z'),
    ('lead', ${ids.closedNoLead}, 'update', '{}'::jsonb, '2030-01-02T00:00:00Z'),
    ('event', ${ids.closedNoLead}, 'create', '{}'::jsonb, '2030-01-01T00:00:00Z')`;
  await client`insert into activity_sessions (user_id, client_session_id, started_at, ended_at, record_type, record_id, activity) values
    (${ids.seller}, ${id(90)}, '2030-01-05T00:00:00Z', '2030-01-05T00:10:00Z', 'event', ${ids.closed}, 'viewing'),
    (${ids.seller}, ${id(91)}, '2030-01-20T00:00:00Z', '2030-01-20T00:10:00Z', 'event', ${ids.closed}, 'viewing'),
    (${ids.seller}, ${id(92)}, '2030-01-03T00:00:00Z', '2030-01-03T00:10:00Z', 'event', ${ids.pSent}, 'viewing')`;
  await client`insert into attachments (record_type, record_id, file_name, variants, doc_type) values
    ('event', ${ids.closed}, 'proposal.pdf', '{}'::jsonb, 'proposal'),
    ('event', ${ids.closed}, 'floor-plan.pdf', '{}'::jsonb, 'other'),
    ('event', ${ids.pSent}, 'inspiration.jpg', '{}'::jsonb, 'photo')`;
  await client`insert into notifications (user_id, type, title, link, source_key) values
    (${ids.seller}, 'lead_assigned', 'Synthetic assignment', ${`/events/${ids.pSent}`}, 'split-1'),
    (${ids.seller}, 'lead_assigned', 'Synthetic assignment', ${`/events/${ids.closed}`}, 'split-2')`;
}

it("turns every record of the single pipeline into a lead, an event or a linked pair", async () => {
  await scratch("split_upgrade", async (client, db) => {
    await seed(client);
    const count = async (table: string) => Number((await client.unsafe(`select count(*)::int as n from "${table}"`))[0].n);
    const before = {
      records: await count("events"),
      proposals: await count("proposals"),
      communications: await count("communications"),
      tasks: await count("tasks"),
      audit: await count("audit_log"),
      attachments: await count("attachments"),
      beos: await count("beos"),
      payments: await count("payments"),
      contracts: await count("contracts"),
    };
    expect(before.records).toBe(19);

    await migrate(db, { migrationsFolder: "drizzle" });

    const leads = await client<{ id: string; status: string; event_id: string | null; archived_at: Date | null; merged_into_lead_id: string | null;
      event_name: string; name: string; event_date: string | null; start_time: string | null; end_time: string | null; client_id: string | null;
      lost_reason: string; assigned_salesperson_id: string | null; channel: string; event_type: string }[]>`
      select id, status, event_id, archived_at, merged_into_lead_id, event_name, name, event_date::text, start_time, end_time, client_id,
        lost_reason, assigned_salesperson_id, channel, event_type from leads`;
    const events = await client<{ id: string; status: string; lead_id: string | null; internal: boolean; merged_into_event_id: string | null }[]>`
      select id, status, lead_id, internal, merged_into_event_id from events`;
    const lead = (leadId: string) => leads.find((row) => row.id === leadId);
    const event = (eventId: string) => events.find((row) => row.id === eventId);
    const leadOf = (eventId: string) => leads.find((row) => row.event_id === eventId);

    // Counts: every old record is exactly one lead, one event or one pair.
    const pairs = events.filter((row) => row.lead_id !== null);
    const leadOnly = leads.filter((row) => row.event_id === null);
    const eventOnly = events.filter((row) => row.lead_id === null);
    expect(leadOnly.length + eventOnly.length + pairs.length).toBe(before.records);
    expect(leadOnly.length).toBe(6);
    expect(eventOnly.length).toBe(6);
    expect(pairs.length).toBe(7);
    expect(leads.filter((row) => row.event_id !== null).length).toBe(pairs.length);
    for (const pair of pairs) expect(lead(pair.lead_id!)?.event_id).toBe(pair.id);
    // No old record is both a lead and an event under one id.
    expect(leads.filter((row) => event(row.id)).length).toBe(0);
    for (const table of ["proposals", "communications", "tasks", "audit", "attachments", "beos", "payments", "contracts"] as const) {
      const name = table === "audit" ? "audit_log" : table;
      // The notes store gives each note it makes a history row of its own.
      const added = table === "audit" ? (await client`select 1 from audit_log where entity_type = 'notes_doc'`).length : 0;
      expect(await count(name) - added, name).toBe(before[table]);
    }

    // A lead before Closing with no event-side rows: same id, no event.
    expect(lead(ids.pSent)).toMatchObject({ status: "p_sent", event_id: null, event_name: "Sent", name: "Contact Sent",
      event_date: "2031-06-14", start_time: "18:00", end_time: "22:30", assigned_salesperson_id: ids.seller, channel: "manual", event_type: "Wedding" });
    expect(event(ids.pSent)).toBeUndefined();
    expect(lead(ids.retiredPSent)).toBeUndefined();
    expect(lead(ids.inquiryTbd)).toMatchObject({ status: "inquiry", event_date: null, start_time: null, end_time: null });
    expect(lead(ids.inquiryStructured)).toMatchObject({ status: "p_creation", event_id: null });
    expect(event(ids.inquiryStructured)).toBeUndefined();
    expect(lead(ids.archivedInquiry)?.archived_at).not.toBeNull();
    expect(lead(ids.lostPlain)).toMatchObject({ status: "lost", event_id: null, lost_reason: "Budget" });

    // Closing, Closed and Finished: the event keeps its id; its lead is new.
    expect(event(ids.closed)).toMatchObject({ status: "preparation", lead_id: ids.retiredClosed });
    expect(lead(ids.retiredClosed)).toMatchObject({ status: "closed", event_id: ids.closed, client_id: ids.client, event_name: "Closed" });
    expect(event(ids.closingNoHistory)?.status).toBe("pending");
    expect(leadOf(ids.closingNoHistory)).toMatchObject({ status: "closing" });
    expect(leadOf(ids.closingNoHistory)?.id).not.toBe(ids.closingNoHistory);
    expect(event(ids.finishedWithLead)?.status).toBe("finished");
    expect(leadOf(ids.finishedWithLead)?.status).toBe("closed");

    // Booked or called off with no proposal and no lead details: the event only.
    expect(event(ids.importedFinished)).toMatchObject({ status: "finished", lead_id: null });
    expect(event(ids.closedNoLead)).toMatchObject({ status: "preparation", lead_id: null });
    expect(event(ids.lostNoLead)).toMatchObject({ status: "canceled", lead_id: null });
    for (const eventId of [ids.importedFinished, ids.closedNoLead, ids.lostNoLead]) expect(lead(eventId)).toBeUndefined();

    // Lost, or before Closing, with event-side rows: a lead and its Canceled event.
    expect(event(ids.lostWithBeo)?.status).toBe("canceled");
    expect(leadOf(ids.lostWithBeo)).toMatchObject({ status: "lost", lost_reason: "Chose another caterer" });
    expect(event(ids.negotiationPaid)?.status).toBe("canceled");
    expect(leadOf(ids.negotiationPaid)).toMatchObject({ status: "negotiation" });
    expect(event(ids.inquiryWithDrinks)?.status).toBe("canceled");
    expect(leadOf(ids.inquiryWithDrinks)?.status).toBe("inquiry");
    expect((await client`select event_id from contracts`).map((row) => row.event_id)).toEqual([ids.negotiationPaid]);
    expect((await client`select event_id from payments order by event_id`).map((row) => row.event_id)).toEqual([ids.closed, ids.negotiationPaid].sort());
    expect((await client`select event_id from beos order by event_id`).map((row) => row.event_id)).toEqual([ids.closed, ids.lostWithBeo].sort());
    expect((await client`select event_id from event_drinks`).map((row) => row.event_id)).toEqual([ids.inquiryWithDrinks]);
    expect((await client`select 1 from event_requirements`).length + (await client`select 1 from event_bar_tiers`).length).toBe(0);

    // Internal events stay events.
    expect(event(ids.internalClosed)).toMatchObject({ status: "preparation", lead_id: null, internal: true });
    expect(event(ids.internalFinished)).toMatchObject({ status: "finished", lead_id: null });
    expect(event(ids.internalLost)).toMatchObject({ status: "canceled", lead_id: null });
    expect(event(ids.internalWithProposal)?.status).toBe("preparation");
    expect(leadOf(ids.internalWithProposal)?.archived_at).not.toBeNull();
    expect(leadOf(ids.internalWithProposal)?.event_type).toBe("");

    // A merged-away record is an archived lead pointing at the lead it was merged into.
    expect(lead(ids.mergedAway)).toMatchObject({ merged_into_lead_id: ids.pSent });
    expect(lead(ids.mergedAway)?.archived_at).not.toBeNull();
    expect(events.every((row) => row.merged_into_event_id === null)).toBe(true);

    // Proposals follow the lead.
    const proposals = Object.fromEntries((await client<{ id: string; lead_id: string }[]>`select id, lead_id from proposals`).map((row) => [row.id, row.lead_id]));
    expect(proposals[ids.proposalPSent]).toBe(ids.pSent);
    expect(proposals[ids.proposalClosed]).toBe(ids.retiredClosed);
    expect(proposals[ids.proposalLost]).toBe(leadOf(ids.lostWithBeo)!.id);
    expect(proposals[ids.proposalPaid]).toBe(leadOf(ids.negotiationPaid)!.id);
    expect(proposals[ids.proposalInternal]).toBe(leadOf(ids.internalWithProposal)!.id);
    expect((await client`select column_name from information_schema.columns where table_name = 'proposals' and column_name = 'event_id'`).length).toBe(0);

    // Salespeople, in order.
    expect((await client`select user_id from lead_salespeople where lead_id = ${ids.pSent} order by position`).map((row) => row.user_id)).toEqual([ids.seller, ids.admin]);
    expect((await client`select user_id from lead_salespeople where lead_id = ${ids.lostPlain}`).map((row) => row.user_id)).toEqual([ids.seller]);
    expect((await client`select user_id from event_salespeople where event_id = ${ids.closed}`).map((row) => row.user_id)).toEqual([ids.seller]);

    // Status history: the lead keeps the sales moves, the event the moves from Closing on.
    const leadMoves = async (leadId: string) =>
      (await client`select from_status, to_status from lead_status_history where lead_id = ${leadId} order by created_at, id`).map((row) => [row.from_status, row.to_status]);
    const eventMoves = async (eventId: string) =>
      (await client`select from_status, to_status from event_status_history where event_id = ${eventId} order by created_at, id`).map((row) => [row.from_status, row.to_status]);
    expect(await leadMoves(ids.pSent)).toEqual([[null, "inquiry"], ["inquiry", "p_creation"], ["p_creation", "p_sent"]]);
    expect(await leadMoves(ids.retiredClosed)).toEqual([[null, "inquiry"], ["inquiry", "closing"], ["closing", "closed"]]);
    expect(await eventMoves(ids.closed)).toEqual([[null, "pending"], ["pending", "preparation"]]);
    expect(await leadMoves(leadOf(ids.finishedWithLead)!.id)).toEqual([[null, "inquiry"], ["inquiry", "closed"]]);
    expect(await eventMoves(ids.finishedWithLead)).toEqual([[null, "preparation"], ["preparation", "finished"], ["finished", "preparation"], ["preparation", "finished"]]);
    expect(await leadMoves(leadOf(ids.closingNoHistory)!.id)).toEqual([[null, "closing"]]);
    expect(await eventMoves(ids.closingNoHistory)).toEqual([[null, "pending"]]);
    expect(await eventMoves(ids.importedFinished)).toEqual([[null, "finished"]]);
    expect(await eventMoves(ids.lostWithBeo)).toEqual([[null, "pending"], ["pending", "canceled"]]);
    expect(await eventMoves(ids.negotiationPaid)).toEqual([[null, "canceled"]]);
    expect(await eventMoves(ids.internalClosed)).toEqual([[null, "preparation"]]);
    expect((await client`select 1 from event_status_history where event_id = ${ids.pSent}`).length).toBe(0);

    // Possible duplicates and dismissed warnings.
    const duplicates = (await client`select lead_id, matched_lead_id from lead_duplicates order by reason`).map((row) => [row.lead_id, row.matched_lead_id]);
    expect(duplicates).toEqual([[ids.lostPlain, ids.pSent], [ids.pSent, ids.retiredClosed]]);
    expect((await client`select lead_id from lead_warning_dismissals order by lead_id`).map((row) => row.lead_id)).toEqual([ids.inquiryTbd, ids.retiredClosed].sort());

    // The communication log and its follow-up tasks split at the first Closing.
    const log = Object.fromEntries((await client<{ summary: string; lead_id: string | null; event_id: string | null }[]>`
      select summary, lead_id, event_id from communications`).map((row) => [row.summary, [row.lead_id, row.event_id]]));
    expect(log["Synthetic call before closing"]).toEqual([ids.retiredClosed, null]);
    expect(log["Synthetic email after closing"]).toEqual([null, ids.closed]);
    expect(log["Synthetic note on the sent record"]).toEqual([ids.pSent, null]);
    expect(log["Synthetic note on the booked event"]).toEqual([null, ids.closedNoLead]);
    const tasks = Object.fromEntries((await client<{ id: string; lead_id: string | null; event_id: string | null }[]>`
      select id, lead_id, event_id from tasks`).map((row) => [row.id, [row.lead_id, row.event_id]]));
    expect(tasks[ids.taskFollowUpLead]).toEqual([ids.retiredClosed, null]);
    expect(tasks[ids.taskFollowUpEvent]).toEqual([null, ids.closed]);
    expect(tasks[ids.taskPSent]).toEqual([ids.pSent, null]);
    expect(tasks[ids.taskClosed]).toEqual([null, ids.closed]);

    // History, activity time, files and links.
    const audit = (await client`select entity_type, entity_id, created_at from audit_log order by created_at, entity_type`)
      .map((row) => `${row.entity_type}:${row.entity_id}`);
    expect(audit.filter((row) => row === `lead:${ids.pSent}`).length).toBe(2);
    expect(audit.filter((row) => row === `lead:${ids.retiredClosed}`).length).toBe(2);
    expect(audit.filter((row) => row === `event:${ids.closed}`).length).toBe(1);
    expect(audit.filter((row) => row === `event:${ids.closedNoLead}`).length).toBe(2);
    const sessions = (await client`select record_type, record_id from activity_sessions order by started_at`).map((row) => `${row.record_type}:${row.record_id}`);
    expect(sessions).toEqual([`lead:${ids.pSent}`, `lead:${ids.retiredClosed}`, `event:${ids.closed}`]);
    const files = Object.fromEntries((await client`select file_name, record_type, record_id from attachments`).map((row) => [row.file_name, `${row.record_type}:${row.record_id}`]));
    expect(files).toEqual({ "proposal.pdf": `lead:${ids.retiredClosed}`, "floor-plan.pdf": `event:${ids.closed}`, "inspiration.jpg": `lead:${ids.pSent}` });
    expect((await client`select link from notifications order by source_key`).map((row) => row.link)).toEqual([`/leads/${ids.pSent}`, `/events/${ids.closed}`]);

    // The new rules hold in the database.
    await expect(client`update events set status = 'closing' where id = ${ids.closed}`).rejects.toThrow();
    await expect(client`update leads set status = 'finished' where id = ${ids.pSent}`).rejects.toThrow();
    // A proposal takes its client and salesperson from its lead; a salesperson
    // written through the column keeps the lead's list in step.
    await client`update leads set client_id = ${ids.client}, assigned_salesperson_id = ${ids.admin} where id = ${ids.lostPlain}`;
    await client`insert into proposals (lead_id, title, active) values (${ids.lostPlain}, 'Synthetic late proposal', true)`;
    expect(await client`select client_id, assigned_salesperson_id from proposals where lead_id = ${ids.lostPlain}`).toEqual([{ client_id: ids.client, assigned_salesperson_id: ids.admin }]);
    expect((await client`select user_id from lead_salespeople where lead_id = ${ids.lostPlain}`).map((row) => row.user_id)).toEqual([ids.admin]);
  });
}, 120_000);

it("keeps the event of a record before Closing that holds something only an event has, such as its Notes", async () => {
  await scratch("split_event_fields", async (client, db) => {
    const noted = "c0ffee00-0000-4000-8000-000000000001";
    const bare = "c0ffee00-0000-4000-8000-000000000002";
    const notes = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Synthetic gate code" }] }] };
    await client`insert into events (id, title, starts_at, status, channel, contact_name, event_notes) values
      (${noted}, 'Noted inquiry', now(), 'inquiry', 'manual', 'Synthetic Person', ${JSON.stringify(notes)}::jsonb),
      (${bare}, 'Bare inquiry', now(), 'pitching', 'manual', 'Synthetic Other', null)`;
    await migrate(db, { migrationsFolder: "drizzle" });
    // With Notes: the event stays, Canceled, with its notes, beside a lead with a new id.
    const [kept] = await client`select status, event_notes, lead_id from events where id = ${noted}`;
    expect(kept).toMatchObject({ status: "canceled", event_notes: notes });
    const [lead] = await client`select id, status, event_id from leads where id = ${kept.lead_id}`;
    expect(lead).toMatchObject({ status: "inquiry", event_id: noted });
    expect(lead.id).not.toBe(noted);
    // Without: a lead under the record's id, and no event.
    expect(await client`select id from events where id = ${bare}`).toEqual([]);
    expect(await client`select status, event_id from leads where id = ${bare}`).toEqual([{ status: "pitching", event_id: null }]);
  });
});

it("keeps the event and holds of a record before Closing when its structured proposal can't make a hold again", async () => {
  await scratch("split_holds", async (client, db) => {
    const at = (n: number) => `c0ffee00-0000-4000-8000-0000000003${String(n).padStart(2, "0")}`;
    const rows = { listed: at(1), handHeld: at(2), resized: at(3) };
    const chairs = at(20);
    const tent = at(21);
    await client`insert into master_inventory_items (id, kind, subtype, name) values
      (${chairs}, 'rental', 'furniture', 'Synthetic chair'), (${tent}, 'rental', 'equipment', 'Synthetic tent')`;
    // Each record is at P Sent with a structured proposal whose Rentals list 40 chairs.
    const document = { rentals: [{ id: "chairs", itemId: chairs, item: "Synthetic chair", details: "", category: "", unitPriceCents: 500, quantity: 40 }] };
    for (const [n, id] of Object.values(rows).entries()) {
      await client`insert into events (id, title, starts_at, status, channel, contact_name) values (${id}, ${`Synthetic sent ${n}`}, '2031-06-14T22:00:00Z', 'p_sent', 'manual', 'Synthetic Person')`;
      await client`insert into proposals (id, event_id, title, stage, active) values (${at(40 + n)}, ${id}, 'Synthetic proposal', 'p_sent', true)`;
      await client`insert into proposal_versions (id, proposal_id, number, status, pdf, completed_at, document)
        values (${at(50 + n)}, ${at(40 + n)}, 1, 'ready', '{"key":"synthetic/built.pdf"}'::jsonb, '2030-01-04T00:00:00Z', ${JSON.stringify(document)}::jsonb)`;
      await client`update proposals set current_version_id = ${at(50 + n)} where id = ${at(40 + n)}`;
    }
    const hold = (eventId: string, itemId: string, quantity: number) =>
      client`insert into reservations (event_id, item_id, quantity, status, window_start, window_end)
        values (${eventId}, ${itemId}, ${quantity}, 'tentative', '2031-06-13', '2031-06-15')`;
    // The chairs the proposal lists; beside them, a tent held by hand; and chairs held at another quantity.
    await hold(rows.listed, chairs, 40);
    await hold(rows.handHeld, chairs, 40);
    await hold(rows.handHeld, tent, 1);
    await hold(rows.resized, chairs, 55);

    await migrate(db, { migrationsFolder: "drizzle" });

    // Only what the proposal can make again: a lead under the record's id, and no event or hold.
    expect(await client`select id from events where id = ${rows.listed}`).toEqual([]);
    expect(await client`select status, event_id from leads where id = ${rows.listed}`).toEqual([{ status: "p_sent", event_id: null }]);
    expect(await client`select id from reservations where event_id = ${rows.listed}`).toEqual([]);
    // A hold the proposal can't make again: the event stays, Canceled, with every hold, beside a lead with a new id.
    for (const [id, held] of [[rows.handHeld, 2], [rows.resized, 1]] as const) {
      const [kept] = await client`select status, lead_id from events where id = ${id}`;
      expect(kept, id).toMatchObject({ status: "canceled" });
      expect((await client`select status, event_id from leads where id = ${kept.lead_id}`)[0]).toEqual({ status: "p_sent", event_id: id });
      expect(await client`select item_id from reservations where event_id = ${id} and archived_at is null`).toHaveLength(held);
    }
    expect(await client`select quantity::float8 as quantity from reservations where event_id = ${rows.resized}`).toEqual([{ quantity: 55 }]);
  });
}, 120_000);

it("reads an imported record by what it holds, not by what the importer wrote on every row", async () => {
  await scratch("split_imports", async (client, db) => {
    const at = (n: number) => `c0ffee00-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`;
    const rows = { closedSame: at(1), closedOther: at(2), inquiry: at(3), finishedMessage: at(4), lostBare: at(5) };
    const company = at(20);
    await client`insert into clients (id, name, kind) values (${company}, 'Synthetic Import Co', 'organization')`;
    await client`insert into client_contacts (client_id, name, role, email, phone, phone_digits)
      values (${company}, 'Synthetic Planner', 'primary_poc', 'planner@import.example', '(555) 010-0144', '5550100144')`;
    // Every row as the importer wrote it: channel, source, row key, file and
    // the sheet's notes as the message and as Notes.
    const imported = (id: string, title: string, status: string, contact: { name: string; email?: string; phone?: string }, notes: string | null) =>
      client`insert into events (id, title, starts_at, status, channel, source, source_lead_id, raw_payload, message, event_notes,
          contact_name, contact_email, contact_phone, contact_phone_digits, client_id)
        values (${id}, ${title}, '2031-06-14T22:00:00Z', ${status}, 'import', 'Events import', ${`${title}|2031-06-14`},
          '{"importId":"synthetic","fileName":"events.csv"}'::jsonb, ${notes ?? ""}, ${notes ? JSON.stringify(doc(...notes.split("\n"))) : null}::jsonb,
          ${contact.name}, ${contact.email ?? ""}, ${contact.phone ?? ""}, ${(contact.phone ?? "").replace(/\D/g, "")},
          ${status === "inquiry" ? null : company})`;
    await imported(rows.closedSame, "Imported closed", "closed", { name: "Synthetic Planner", email: "Planner@import.example", phone: "(555) 010-0144" }, "Synthetic load-in at 3");
    await imported(rows.closedOther, "Imported closed, other contact", "closed", { name: "Synthetic Cousin", email: "cousin@import.example" }, null);
    await imported(rows.inquiry, "Imported inquiry", "inquiry", { name: "Synthetic Caller", email: "caller@import.example" }, "Synthetic first line\n\nSynthetic third line");
    await imported(rows.finishedMessage, "Imported finished", "finished", { name: "Synthetic Import Co" }, null);
    await imported(rows.lostBare, "Imported lost", "lost", { name: "Synthetic Import Co" }, null);
    // Its Notes were cleared by hand; the sheet's notes are still its message.
    await client`update events set message = ${"Synthetic gate code\n\nSynthetic call on arrival"} where id = ${rows.finishedMessage}`;
    await client`insert into import_logs (id, module, file_name, status) values (${at(30)}, 'events', 'events.csv', 'completed')`;
    await client`insert into import_keys (module, external_key, record_id, import_id) values ('events', 'imported closed, other contact|2031-06-14', ${rows.closedOther}, ${at(30)})`;

    await migrate(db, { migrationsFolder: "drizzle" });

    const event = async (id: string) => (await client`select status, lead_id, event_notes from events where id = ${id}`)[0];
    const leadOf = async (eventId: string) => (await client`select id, status from leads where event_id = ${eventId}`)[0];
    // A contact that only repeats one of the client's contacts: the event only.
    expect(await event(rows.closedSame)).toMatchObject({ status: "preparation", lead_id: null, event_notes: doc("Synthetic load-in at 3") });
    expect(await event(rows.finishedMessage)).toMatchObject({ status: "finished", lead_id: null });
    expect(await event(rows.lostBare)).toMatchObject({ status: "canceled", lead_id: null });
    expect(await client`select id from leads where id in ${client([rows.closedSame, rows.finishedMessage, rows.lostBare])}`).toEqual([]);
    // Someone else as its contact: a lead and its event.
    expect((await event(rows.closedOther)).status).toBe("preparation");
    expect(await leadOf(rows.closedOther)).toMatchObject({ status: "closed" });
    // Before Closing: a lead under the record's id, with the sheet's notes as its notes.
    expect(await event(rows.inquiry)).toBeUndefined();
    expect((await client`select status, event_id, message, notes from leads where id = ${rows.inquiry}`)[0]).toEqual({
      status: "inquiry", event_id: null, message: "Synthetic first line\n\nSynthetic third line",
      notes: doc("Synthetic first line", "", "Synthetic third line"),
    });
    // An event with no lead and no Notes of its own shows its message as its Notes.
    expect((await event(rows.finishedMessage)).event_notes).toEqual(doc("Synthetic gate code", "", "Synthetic call on arrival"));
    expect((await event(rows.lostBare)).event_notes).toBeNull();
  });
}, 120_000);

it("keeps the event of a record whose rows hold its id without a key, and drops a lead's calendar links", async () => {
  await scratch("split_unkeyed", async (client, db) => {
    const at = (n: number) => `c0ffee00-0000-4000-8000-0000000002${String(n).padStart(2, "0")}`;
    const rows = { asked: at(1), answered: at(2), paid: at(3), used: at(4), onCalendar: at(5) };
    const person = at(20);
    await client`insert into users (id, email, role, mobile, name) values (${person}, 'person@unkeyed.example', 'admin', '555-0131', 'Synthetic person')`;
    for (const [n, id] of Object.values(rows).entries())
      await client`insert into events (id, title, starts_at, status, channel, contact_name) values (${id}, ${`Synthetic inquiry ${n}`}, now(), 'inquiry', 'manual', 'Synthetic Person')`;
    await client`insert into readiness_questions (event_id, question) values (${rows.asked}, 'Synthetic question')`;
    await client`insert into readiness_responses (event_id, check_key, signature, state, responded_by, responded_at)
      values (${rows.answered}, 'synthetic', 'synthetic', 'answered', ${person}, now())`;
    await client`insert into staff_pay_exceptions (staff_full_name, event_id, amount_cents) values ('Synthetic Staff', ${rows.paid}, 2500)`;
    await client`insert into bar_inventory_items (id, kind, subtype, name) values (${at(30)}, 'consumable', 'bar', 'Synthetic rum')`;
    await client`insert into inventory_locations (id, name, kind) values (${at(31)}, 'Synthetic shelf', 'storage')`;
    await client`insert into stock_movements (item_id, type, quantity, section_id, link_type, link_id) values (${at(30)}, 'consume', -1, ${at(31)}, 'event', ${rows.used})`;
    await client`insert into google_calendar_connections (id, user_id) values (${at(40)}, ${person})`;
    await client`insert into google_calendar_event_links (connection_id, event_id, google_event_id, fingerprint) values (${at(40)}, ${rows.onCalendar}, 'synthetic', 'synthetic')`;

    await migrate(db, { migrationsFolder: "drizzle" });

    for (const id of [rows.asked, rows.answered, rows.paid, rows.used]) {
      const [kept] = await client`select status, lead_id from events where id = ${id}`;
      expect(kept, id).toMatchObject({ status: "canceled" });
      expect((await client`select status, event_id from leads where id = ${kept.lead_id}`)[0]).toEqual({ status: "inquiry", event_id: id });
    }
    expect((await client`select event_id from readiness_questions`)[0].event_id).toBe(rows.asked);
    expect((await client`select event_id from staff_pay_exceptions`)[0].event_id).toBe(rows.paid);
    // Only on a calendar: a lead, with nothing left pointing at an event that is gone.
    expect(await client`select id from events where id = ${rows.onCalendar}`).toEqual([]);
    expect((await client`select status, event_id from leads where id = ${rows.onCalendar}`)[0]).toEqual({ status: "inquiry", event_id: null });
    expect(await client`select id from google_calendar_event_links`).toEqual([]);
  });
}, 120_000);

it("leaves the database untouched when the move cannot finish", async () => {
  await scratch("split_rollback", async (client, db, folder, journal) => {
    await seed(client);
    // The split followed by a step that fails: the migrator runs both in one
    // transaction, so neither applies.
    const split = journal.entries.find((entry) => entry.tag.endsWith(SPLIT))!;
    const failing = { ...split, idx: (split as unknown as { idx: number }).idx + 1, tag: "9999_synthetic_failure", when: (split as unknown as { when: number }).when + 1 };
    const pending = join(folder, "pending");
    await mkdir(join(pending, "meta"), { recursive: true });
    const applied = JSON.parse(await readFile(join(folder, "meta/_journal.json"), "utf8"));
    await writeFile(join(pending, "meta/_journal.json"), JSON.stringify({ ...applied, entries: [...applied.entries, split, failing] }));
    for (const entry of [...applied.entries, split]) await copyFile(`drizzle/${entry.tag}.sql`, join(pending, `${entry.tag}.sql`));
    await writeFile(join(pending, `${failing.tag}.sql`), "SELECT 1 / 0;");

    await expect(migrate(db, { migrationsFolder: pending })).rejects.toThrow();

    expect((await client`select count(*)::int as n from events`)[0].n).toBe(19);
    expect((await client`select count(*)::int as n from leads`)[0].n).toBe(2);
    expect((await client`select status from events where id = ${ids.closed}`)[0].status).toBe("closed");
    expect((await client`select event_id from proposals where id = ${ids.proposalClosed}`)[0].event_id).toBe(ids.closed);
    expect((await client`select to_regclass('public.lead_status_history') as name`)[0].name).toBeNull();
  });
}, 120_000);
