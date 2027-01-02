import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { and, eq, like, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { auditLog, eventStatusHistory, jobs } from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import { ApiError } from "../../../worker/hono";
import { advanceEventStatus } from "../../../worker/records/events/events";
import type { Actor, Role } from "../../../shared/access";
import type {
  Client,
  EventInput,
  EventStatus,
  EventStatusChange,
  FlowEvent,
} from "../../../shared/core-records";
import type { EventHub } from "../../../shared/event-hub";

// Event lifecycle against the real database.
const url = process.env.DATABASE_URL;
if (!url)
  throw new Error(
    "DATABASE_URL must point to the disposable CI Postgres service.",
  );
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const people = {
  admin: "c0000000-0000-4000-8000-000000000001",
  manager: "c0000000-0000-4000-8000-000000000002",
  sam: "c0000000-0000-4000-8000-000000000003",
  sue: "c0000000-0000-4000-8000-000000000004",
  tech: "c0000000-0000-4000-8000-000000000005",
};
const as = (userId: string, role: Role) => {
  const actor: Actor = { userId, role };
  const app = createApp({ withDb, resolveActor: async () => actor });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(
      path,
      {
        method,
        ...(body !== undefined && {
          body: JSON.stringify(body),
          headers: { "Content-Type": "application/json" },
        }),
      },
      env,
    );
  return {
    call,
    json: async <T>(method: string, path: string, body?: unknown, status = 200) => {
      const response = await call(method, path, body);
      expect(response.status).toBe(status);
      return (await response.json()) as T;
    },
  };
};
const admin = as(people.admin, "admin");
const manager = as(people.manager, "sales_manager");
const sam = as(people.sam, "salesperson");
const sue = as(people.sue, "salesperson");
const tech = as(people.tech, "technical");

const newEvent = async (status?: EventStatus) => {
  const owner = await sam.json<Client>(
    "POST",
    "/api/clients",
    { name: "Juniper & Co.", kind: "organization", contacts: [] },
    201,
  );
  return sam.json<FlowEvent>(
    "POST",
    "/api/events",
    {
      title: "Juniper holiday party",
      date: "2026-12-12",
      startTime: "18:00",
      clientId: owner.id,
      ...(status && { status }),
    } satisfies EventInput,
    201,
  );
};
const historyOf = (eventId: string) =>
  db
    .select()
    .from(eventStatusHistory)
    .where(eq(eventStatusHistory.eventId, eventId))
    .orderBy(eventStatusHistory.createdAt);
const statusEventsOf = (eventId: string) =>
  db
    .select()
    .from(jobs)
    .where(
      and(
        like(jobs.type, "event:event.%"),
        sql`${jobs.payload}->>'entityId' = ${eventId}`,
        sql`${jobs.type} not in ('event:event.created', 'event:event.updated')`,
      ),
    );

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(
    sql`truncate table kitchen_beo_edits, influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, marketing_orders, canva_designs, invoices, event_inventory_links, event_card_choices, event_drinks, pull_list_pullers, closeout_lines, event_closeouts, event_financials, event_cost_lines, truck_assignments, event_planning_outputs, pull_list_lines, pull_list_groups, pull_lists, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, kitchen_menu_lines, kitchen_menus, event_planning_steps, event_planning, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, event_staff_slots, event_shifts, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, client_salespeople, clients, ingest_receipts, jobs`,
  );
});
afterAll(async () => {
  await client.end();
});

describe("creating", () => {
  it("starts Confirmed by default and records it", async () => {
    const event = await newEvent();
    expect(event.status).toBe("preparation");
    const [row] = await historyOf(event.id);
    expect(row).toMatchObject({
      fromStatus: null,
      toStatus: "preparation",
      manual: true,
      createdBy: people.sam,
    });
  });

  it("starts Pending when asked", async () => {
    const event = await newEvent("pending");
    expect(event.status).toBe("pending");
  });

  it("never sets booked_at, whatever the starting status", async () => {
    for (const status of ["pending", "preparation"] as const)
      expect((await newEvent(status)).bookedAt).toBeNull();
  });
});

describe("manual changes", () => {
  it("moves to any status and records who, when and why with one domain event", async () => {
    const event = await newEvent();
    const changed = await sam.json<FlowEvent>(
      "POST",
      `/api/events/${event.id}/status`,
      { status: "canceled", reason: "Went with another caterer" },
    );
    expect(changed.status).toBe("canceled");
    const rows = await historyOf(event.id);
    expect(rows[1]).toMatchObject({
      fromStatus: "preparation",
      toStatus: "canceled",
      reason: "Went with another caterer",
      manual: true,
      createdBy: people.sam,
    });
    const emitted = await statusEventsOf(event.id);
    expect(emitted.map((job) => job.type)).toEqual(["event:event.canceled"]);
    expect(emitted[0].payload).toMatchObject({
      from: "preparation",
      to: "canceled",
      manual: true,
    });
    const audits = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.entityId, event.id), eq(auditLog.action, "update")));
    expect(audits).toHaveLength(1);
    expect(audits[0].changes.status).toEqual({ before: "preparation", after: "canceled" });
  });

  it("doesn't need a reason", async () => {
    const event = await newEvent();
    const changed = await sam.json<FlowEvent>(
      "POST",
      `/api/events/${event.id}/status`,
      { status: "canceled" },
    );
    expect(changed.status).toBe("canceled");
  });

  it("can skip ahead and go back", async () => {
    const event = await newEvent();
    await admin.json("POST", `/api/events/${event.id}/status`, { status: "finished" });
    const back = await admin.json<FlowEvent>(
      "POST",
      `/api/events/${event.id}/status`,
      { status: "pending" },
    );
    expect(back.status).toBe("pending");
  });

  it("is limited to Admin and the event's salesperson", async () => {
    const event = await newEvent();
    for (const other of [manager, tech])
      expect(
        (
          await other.call("POST", `/api/events/${event.id}/status`, {
            status: "pending",
          })
        ).status,
      ).toBe(403);
    expect(
      (
        await sue.call("POST", `/api/events/${event.id}/status`, {
          status: "pending",
        })
      ).status,
    ).toBe(404);
    expect((await historyOf(event.id)).length).toBe(1);
    expect(await statusEventsOf(event.id)).toEqual([]);
  });

  it("tells the event hub who may change the status", async () => {
    const event = await newEvent();
    for (const [who, expected] of [
      [sam, true],
      [admin, true],
      [manager, false],
      [tech, false],
    ] as const)
      expect(
        (await who.json<EventHub>("GET", `/api/events/${event.id}/hub`))
          .canChangeStatus,
      ).toBe(expected);
  });

  it("refuses a move to the current status", async () => {
    const event = await newEvent();
    const response = await sam.call("POST", `/api/events/${event.id}/status`, {
      status: "preparation",
    });
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe("INVALID_TRANSITION");
  });

  it("validates the status", async () => {
    const event = await newEvent();
    const response = await sam.call("POST", `/api/events/${event.id}/status`, {
      status: "booked",
    });
    expect(response.status).toBe(400);
  });

  it("refuses a lead's status", async () => {
    const event = await newEvent();
    const response = await sam.call("POST", `/api/events/${event.id}/status`, { status: "closed" });
    expect(response.status).toBe(400);
  });

  it("leaves booked_at unset through Pending, Confirmed and Finished", async () => {
    const event = await newEvent();
    for (const status of ["pending", "preparation", "finished"] as const) {
      const changed = await sam.json<FlowEvent>(
        "POST",
        `/api/events/${event.id}/status`,
        { status },
      );
      expect(changed.bookedAt).toBeNull();
    }
  });

  it("keeps an existing booked_at through status changes", async () => {
    const event = await newEvent("preparation");
    const bookedAt = new Date("2026-10-01T15:00:00.000Z");
    await client`update events set booked_at = ${bookedAt.toISOString()}::timestamptz where id = ${event.id}`;
    const changed = await sam.json<FlowEvent>(
      "POST",
      `/api/events/${event.id}/status`,
      { status: "finished" },
    );
    expect(changed.bookedAt).toBe(bookedAt.toISOString());
  });

  it("leaves the status alone when the event is edited", async () => {
    const event = await newEvent();
    const edited = await sam.json<FlowEvent>("PUT", `/api/events/${event.id}`, {
      ...({
        title: "Renamed",
        date: event.date,
        startTime: event.startTime,
        clientId: event.client!.id,
        status: "pending",
      } satisfies EventInput),
      updatedAt: event.updatedAt,
    });
    expect(edited).toMatchObject({ title: "Renamed", status: "preparation" });
    expect((await historyOf(event.id)).length).toBe(1);
  });

  it("serves the status history newest first", async () => {
    const event = await newEvent();
    await sam.json("POST", `/api/events/${event.id}/status`, {
      status: "pending",
      reason: "Call booked",
    });
    const history = await sam.json<EventStatusChange[]>(
      "GET",
      `/api/events/${event.id}/status-history`,
    );
    expect(history.map((entry) => [entry.from, entry.to])).toEqual([
      ["preparation", "pending"],
      [null, "preparation"],
    ]);
    expect(history[0]).toMatchObject({ reason: "Call booked", actorId: people.sam });
    expect(
      (await sue.call("GET", `/api/events/${event.id}/status-history`)).status,
    ).toBe(404);
  });
});

describe("automatic changes", () => {
  it("moves one step forward without a user", async () => {
    const event = await newEvent("pending");
    await db.transaction((tx) => advanceEventStatus(tx, event.id, "preparation"));
    const [, row] = await historyOf(event.id);
    expect(row).toMatchObject({
      fromStatus: "pending",
      toStatus: "preparation",
      manual: false,
      createdBy: null,
    });
    const emitted = await statusEventsOf(event.id);
    expect(emitted.map((job) => job.type)).toEqual(["event:event.preparation"]);
  });

  it("can cancel the event from any status before Finished", async () => {
    const event = await newEvent("pending");
    await db.transaction((tx) => advanceEventStatus(tx, event.id, "canceled"));
    expect((await historyOf(event.id)).at(-1)?.toStatus).toBe("canceled");
  });

  it("rejects an invalid move with a clear error and changes nothing", async () => {
    const event = await newEvent();
    const error = await db
      .transaction((tx) => advanceEventStatus(tx, event.id, "pending"))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 409,
      code: "INVALID_TRANSITION",
      message: expect.stringContaining("An event can't move automatically from Confirmed to Pending."),
    });
    expect((await historyOf(event.id)).length).toBe(1);
    expect(await statusEventsOf(event.id)).toEqual([]);
  });

  it("treats Finished and Canceled as final", async () => {
    const event = await newEvent("finished");
    await expect(
      db.transaction((tx) => advanceEventStatus(tx, event.id, "canceled")),
    ).rejects.toMatchObject({
      message: "An event can't move automatically from Finished to Canceled. Finished is final.",
    });
  });
});

describe("existing events", () => {
  it("converts the statuses and keeps booked_at", async () => {
    const owner = await sam.json<Client>(
      "POST",
      "/api/clients",
      { name: "Juniper & Co.", kind: "organization", contacts: [] },
      201,
    );
    const bookedAt = new Date("2026-10-01T15:00:00.000Z");
    const old = ["tentative", "booked", "completed", "cancelled", "inquiry"];
    // events_status_check rejects the old statuses, so the old rows are
    // written with it lifted, in a transaction that is rolled back afterwards.
    const rollback = new Error("rollback");
    let rows: postgres.Row[] = [];
    await client
      .begin(async (tx) => {
        await tx`alter table events drop constraint events_status_check`;
        for (const status of old)
          await tx`insert into events (title, starts_at, client_id, status, booked_at)
            values (${status}, now(), ${owner.id}, ${status}, ${status === "booked" ? bookedAt.toISOString() : null}::timestamptz)`;
        await tx.unsafe(
          readFileSync("drizzle/0009_event_status_values.sql", "utf8"),
        );
        rows = [...(await tx`select title, status, booked_at from events order by title`)];
        throw rollback;
      })
      .catch((error: unknown) => {
        if (error !== rollback) throw error;
      });
    expect(
      Object.fromEntries(rows.map((row) => [row.title, row.status])),
    ).toEqual({
      tentative: "pitching",
      booked: "closed",
      completed: "finished",
      cancelled: "lost",
      inquiry: "inquiry",
    });
    const kept = rows.find((row) => row.title === "booked")?.booked_at;
    expect(new Date(kept).toISOString()).toBe(bookedAt.toISOString());
  });

  it("clears booked_at stamped at Negotiation and keeps older booked dates", async () => {
    const owner = await sam.json<Client>(
      "POST",
      "/api/clients",
      { name: "Juniper & Co.", kind: "organization", contacts: [] },
      201,
    );
    const signed = new Date("2026-10-01T15:00:00.000Z");
    const stamped = new Date("2026-10-23T15:00:00.000Z");
    // The status checks reject the statuses these rows had, so they are
    // written with the checks lifted, in a transaction that is rolled back.
    const rollback = new Error("rollback");
    let rows: postgres.Row[] = [];
    await client
      .begin(async (tx) => {
        await tx`alter table events drop constraint events_status_check`;
        await tx`alter table event_status_history drop constraint event_status_history_from_status_check`;
        await tx`alter table event_status_history drop constraint event_status_history_to_status_check`;
        const insert = async (title: string, bookedAt: Date | null) => {
          const [row] = await tx`insert into events (title, starts_at, client_id, status, booked_at)
            values (${title}, now(), ${owner.id}, 'closed', ${bookedAt?.toISOString() ?? null}::timestamptz)
            returning id`;
          return row.id as string;
        };
        // Reaching Negotiation wrote the history row in the same transaction as booked_at.
        const atNegotiation = await insert("at negotiation", stamped);
        await tx`insert into event_status_history (event_id, from_status, to_status, created_at)
          values (${atNegotiation}, 'p_sent', 'negotiation', ${new Date(stamped.getTime() + 20).toISOString()}::timestamptz)`;
        // Converted from the booked status; its history came later.
        const old = await insert("old", signed);
        await tx`insert into event_status_history (event_id, from_status, to_status, created_at)
          values (${old}, 'closed', 'finished', ${stamped.toISOString()}::timestamptz)`;
        await insert("none", null);
        await tx.unsafe(
          readFileSync("drizzle/0016_booked_at_first_contract.sql", "utf8"),
        );
        rows = [...(await tx`select title, booked_at from events order by title`)];
        throw rollback;
      })
      .catch((error: unknown) => {
        if (error !== rollback) throw error;
      });
    expect(
      Object.fromEntries(
        rows.map((row) => [
          row.title,
          row.booked_at && new Date(row.booked_at).toISOString(),
        ]),
      ),
    ).toEqual({ "at negotiation": null, none: null, old: signed.toISOString() });
  });
});
