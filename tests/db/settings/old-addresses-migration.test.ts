import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import { notificationEmail } from "../../../worker/notifications/email";
import { isRemovedAddress } from "../../fixtures/removed-addresses";

// Migration 0149 points stored links that still use a removed
// old address at the page it forwarded to. It runs against a scratch schema
// holding the three tables it touches (synthetic rows only), so the real,
// already-migrated tables are untouched.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1, onnotice: () => undefined });
afterAll(async () => { await client.end(); });

const migration = readFileSync(new URL("../../../drizzle/0149_flow_616_old_addresses.sql", import.meta.url), "utf8");

// Old link → the page its route forwarded to.
const links: [string, string][] = [
  ["/clients", "/sales/network"],
  ["/crm", "/sales/network"],
  ["/customers/cus-7", "/clients/cli-7"],
  ["/crm/0d0c3a4e-1111-4222-8333-944455556666", "/clients/0d0c3a4e-1111-4222-8333-944455556666"],
  ["/contracts?view=table&stage=Sent", "/sales/analytics?view=table&stage=Sent"],
  ["/sales", "/sales/analytics"],
  ["/sales/reports", "/sales/analytics?view=reports"],
  ["/venues", "/sales/network?view=venues"],
  ["/reports", "/sales/time-tracking"],
  ["/reports/operations", "/sales/time-tracking"],
  ["/purchasing", "/inventory/order"],
  ["/inventory/low-stock", "/inventory/order"],
  ["/kitchen/orders", "/inventory/order#kitchen"],
  ["/inventory/ingredients", "/kitchen/ingredients"],
  ["/inventory/counts", "/inventory"],
  ["/inventory/sections", "/settings?view=inventory"],
  ["/calendar?date=2026-09-17", "/events/overview?date=2026-09-17"],
  ["/day-of", "/events/overview"],
  ["/events", "/events/overview"],
  ["/imports", "/settings?view=imports"],
  ["/imports/master_inventory", "/settings/imports/master_inventory"],
  ["/settings/fields", "/settings?view=events"],
  ["/settings/locations", "/settings?view=inventory"],
  ["/settings/permissions", "/settings?view=staff"],
  ["/settings/archived", "/settings?view=history"],
];
// Pages that stay, including record pages below an old list address.
const kept = ["/events/e-1", "/clients/cli-1", "/inventory/orders/o-1", "/inventory/counts/c-1", "/settings/usage", "/tasks/t-1"];

describe("stored links to removed addresses", () => {
  it("moves notification, approval and Button page links to the current page", async () => {
    const layout = {
      version: 8,
      blocks: [
        { kind: "text", id: "a", text: "Open", link: { page: "/crm/cus-9" } },
        { kind: "text", id: "b", text: "Open", link: { page: "/sales" } },
        { kind: "text", id: "c", text: "Open", link: { page: "/sales/pricing" } },
        { kind: "text", id: "d", text: "Open", link: { url: "https://example.com/sales" } },
      ],
    };
    const result = await client.begin(async (tx) => {
      await tx.unsafe("create schema flow616_migration");
      await tx.unsafe("set local search_path to flow616_migration");
      await tx.unsafe("create table notifications (position int primary key, link text)");
      await tx.unsafe("create table approval_requests (position int primary key, link text)");
      await tx.unsafe("create table ui_layout (page_key text primary key, layout jsonb not null)");
      const rows = [...links.map(([old]) => old), ...kept, null];
      for (const [position, link] of rows.entries()) {
        await tx`insert into notifications ${tx({ position, link })}`;
        await tx`insert into approval_requests ${tx({ position, link })}`;
      }
      // Inline, so the document is stored as a JSON object (a bound string
      // parameter would be stored as a JSON string). Synthetic data only.
      await tx.unsafe(`insert into ui_layout values ('custom.sales.home', '${JSON.stringify(layout)}'::jsonb)`);
      await tx.unsafe(migration);
      const notifications = await tx.unsafe(`select link from notifications order by position`);
      const approvals = await tx.unsafe(`select link from approval_requests order by position`);
      const layouts = await tx.unsafe(`select layout from ui_layout`);
      await tx.unsafe("drop schema flow616_migration cascade");
      return { notifications, approvals, layouts };
    });
    const expected = [...links.map(([, current]) => current), ...kept, null];
    expect(result.notifications.map((row) => row.link)).toEqual(expected);
    expect(result.approvals.map((row) => row.link)).toEqual(expected);
    expect((result.layouts[0].layout as typeof layout).blocks.map((block) => block.link)).toEqual([
      { page: "/clients/cli-9" }, { page: "/sales/analytics" }, { page: "/sales/pricing" }, { url: "https://example.com/sales" },
    ]);
    // A notification's email links to the same, current page.
    for (const link of expected.filter((one): one is string => one !== null)) {
      expect(isRemovedAddress(link), link).toBe(false);
      expect(notificationEmail({ title: "T", body: "", link }, "https://flowbase.example", "Harbor CRM").text).toContain(`https://flowbase.example/#${link}`);
    }
  });
});
