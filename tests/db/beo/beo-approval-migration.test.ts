import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { ApprovalRequest } from "../../../shared/approvals";
import type { BeoView } from "../../../shared/beo";
import { structuredDocumentSchema } from "../../../shared/structured-document";
import type { StructuredBeo } from "../../../shared/structured-beo";

// BEOs that were being worked on, waiting for approval or approved are all simply
// current: each opens with its content and log, and no request for one stays open.
// Synthetic rows only.
it("opens every BEO as it was and closes the requests that were waiting", async () => {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL must point to disposable CI Postgres.");
  const admin = postgres(url, { max: 1 });
  const database = `beo_upgrade_${crypto.randomUUID().replaceAll("-", "")}`;
  const folder = await mkdtemp(join(tmpdir(), "flowbase-beo-"));
  let client: ReturnType<typeof postgres> | undefined;
  let created = false;
  try {
    await admin.unsafe(`CREATE DATABASE "${database}"`);
    created = true;
    const upgradeUrl = new URL(url);
    upgradeUrl.pathname = `/${database}`;
    client = postgres(upgradeUrl.toString(), { max: 1 });
    const db = drizzle(client, { schema });
    const journal = JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8"));
    const at = journal.entries.findIndex((entry: { tag: string }) => entry.tag.endsWith("_beo_no_approval"));
    expect(at).toBeGreaterThan(0);
    const before = journal.entries.slice(0, at);
    await mkdir(join(folder, "meta"));
    await writeFile(join(folder, "meta/_journal.json"), JSON.stringify({ ...journal, entries: before }));
    for (const entry of before) await copyFile(`drizzle/${entry.tag}.sql`, join(folder, `${entry.tag}.sql`));
    await migrate(db, { migrationsFolder: folder });

    const id = (kind: number, n: number) => `d9900000-0000-4000-800${kind}-00000000000${n}`;
    const user = id(9, 1);
    await client`insert into users (id, email, name, mobile, role, status) values (${user}, 'admin@beo-upgrade.example', 'Synthetic Admin', '2025550100', 'admin', 'active')`;
    const statuses = ["working_on", "pending_approval", "approved"];
    for (const [index, status] of statuses.entries()) {
      const n = index + 1;
      const past = status === "approved";
      await client`insert into events (id, title, guest_count, starts_at) values (${id(1, n)}, ${`Synthetic event ${n}`}, 40,
        ${past ? client`now() - interval '9 days'` : client`now() + interval '9 days'`})`;
      await client`insert into beos (id, event_id, status, additional_notes, setup_details, approved_at, approved_by)
        values (${id(2, n)}, ${id(1, n)}, ${status}, ${`Synthetic notes ${n}`}, ${`Synthetic setup ${n}`}, ${past ? client`now()` : null}, ${past ? user : null})`;
      await client`insert into beo_changes (beo_id, event_id, field_key, field_label, section, old_value, new_value, changed_by, marked)
        values (${id(2, n)}, ${id(1, n)}, 'dress_code', 'Dress code', 'summary', 'Black tie', ${`Synthetic attire ${n}`}, ${user}, ${past})`;
    }
    // Two were built from a proposal: one had its own notes and setup by then, the
    // other had nothing but the area names it was given.
    const built = (what: string) => JSON.stringify({
      documentType: "beo", templateId: id(5, 1), templateVersionId: id(5, 1), templateVersion: 1,
      beo: { builtFrom: { proposalId: id(6, 1), versionId: id(6, 2), versionNumber: 1 }, components: what, transportation: "", timeline: [] },
    });
    await client`update beos set document = ${built("Synthetic plates")}::text::jsonb where id = ${id(2, 3)}`;
    await client`insert into events (id, title, guest_count, starts_at) values (${id(1, 4)}, 'Synthetic event 4', 40, now() - interval '9 days')`;
    await client`insert into beos (id, event_id, document) values (${id(2, 4)}, ${id(1, 4)}, ${built("Synthetic bowls")}::text::jsonb)`;
    await client`insert into beo_areas (beo_id, event_id, kind, name) values (${id(2, 4)}, ${id(1, 4)}, 'setup', 'Synthetic patio')`;
    const request = (n: number, type: string, subject: string, status: string) => client!`insert into approval_requests
      (id, subject_type, subject_id, summary, requester_id, approver_role, status) values (${id(3, n)}, ${type}, ${subject}, 'Synthetic request', ${user}, 'admin', ${status})`;
    await request(1, "beo", id(2, 2), "pending");
    await request(2, "beo", id(2, 3), "approved");
    await request(3, "order_list", id(4, 1), "pending");

    await migrate(db, { migrationsFolder: "drizzle" });

    const requests = await client<{ id: string; status: string }[]>`select id, status from approval_requests order by id`;
    expect(requests.map((row) => row.status)).toEqual(["withdrawn", "approved", "pending"]);
    // Nobody is told, and the PDFs of what is coming up are made again.
    expect(await client`select 1 from notifications`).toHaveLength(0);
    const jobs = await client<{ payload: { beoId: string } }[]>`select payload from jobs where type = 'beo.render'`;
    expect(jobs.map((job) => job.payload.beoId).sort()).toEqual([id(2, 1), id(2, 2)]);

    const documents = await client<{ id: string; components: string; own: boolean | null }[]>`select id, components, (document->'beo'->>'fromEvent')::boolean as own from beos order by id`;
    expect(documents.map((row) => [row.components, row.own])).toEqual([["", null], ["", null], ["Synthetic plates", true], ["", null]]);
    // The document is still a BEO's; its template isn't in this database, so it is put aside.
    expect(structuredDocumentSchema.parse((await client`select document from beos where id = ${id(2, 3)}`)[0].document).beo).toMatchObject({ fromEvent: true, builtFrom: { versionNumber: 1 } });
    await client`update beos set document = null where id = ${id(2, 3)}`;

    const app = createApp({ withDb: (_env, run) => run(db), resolveActor: async () => ({ userId: user, role: "admin", employmentType: "full_time" }) });
    const read = async <T>(path: string) => {
      const response = await app.request(path, {}, {});
      expect(response.status, await response.clone().text()).toBe(200);
      return (await response.json()) as T;
    };
    for (const n of [1, 2, 3]) {
      const beo = await read<BeoView>(`/api/events/${id(1, n)}/beo`);
      expect(beo).toMatchObject({ exists: true, id: id(2, n), canEdit: true });
      expect(beo.content.notes.additionalNotes).toBe(`Synthetic notes ${n}`);
      expect(beo.content.setupCleanup.setupDetails).toBe(`Synthetic setup ${n}`);
      expect(beo.changes.map((change) => [change.fieldLabel, change.to])).toEqual([["Dress code", `Synthetic attire ${n}`]]);
      const { context } = await read<StructuredBeo>(`/api/events/${id(1, n)}/beo/structured`);
      expect(context.document.beo?.content?.notes.additionalNotes).toBe(`Synthetic notes ${n}`);
    }
    expect((await read<ApprovalRequest[]>("/api/approvals?queue=true")).filter((row) => row.subjectType === "beo")).toEqual([]);
  } finally {
    await client?.end();
    if (created) await admin.unsafe(`DROP DATABASE "${database}"`);
    await admin.end();
    await rm(folder, { recursive: true, force: true });
  }
}, 60_000);
