import postgres from "postgres";
import { readdirSync, readFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/postgres-js";
import { eq } from "drizzle-orm";
import type { JSONContent } from "@tiptap/core";
import type { Db } from "../../worker/db/client";
import * as s from "../../worker/db/schema";
import { seedUsers } from "../../worker/db/seed";
import { builtinRoleInfos } from "../../shared/access";
import { browserDatabaseUrl } from "./worker-stack";
import { eventStatuses, type Client, type EventStatus, type FlowEvent } from "../../shared/core-records";
import type { InventoryItem, Section } from "../../shared/inventory";
import type { AreaNoteKey } from "../../shared/area-notes";
import { noteFromText } from "../../shared/notes";
import { eventStatusForLead, hasEventAt, type Lead, type LeadDuplicateReason, type LeadStatus } from "../../shared/leads";
import { addLocalDays, businessTimeToUtc } from "../../shared/time";
import { defaultListValues, listKeys } from "../../shared/settings";
import { defaultSkills } from "../../shared/skills";
import { insertItems } from "../fixtures/inventory-tables";

export async function browserDb<T>(run: (db: Db) => Promise<T>) {
  const client = postgres(browserDatabaseUrl(), {
    max: 1,
  });
  try {
    return await run(drizzle(client, { schema: s }));
  } finally {
    await client.end();
  }
}

export async function resetBrowserDatabase(sections: Section[]) {
  const client = postgres(browserDatabaseUrl(), {
    max: 1,
  });
  try {
    // Serial tests reset data only; committed migrations run once per suite.
    const tables = await client<
      { tablename: string }[]
    >`select tablename from pg_tables where schemaname = 'public'`;
    const truncate = `truncate ${tables.map((t) => `public."${t.tablename.replaceAll('"', '""')}"`).join(", ")} cascade`;
    // A request the previous test's page still had in flight (a nav count,
    // say) can hold a table the truncate needs, and Postgres may then cancel
    // either side as a deadlock (40P01). Try the truncate again when it was
    // the one cancelled, so the next test doesn't fail before it starts.
    for (let attempt = 1; ; attempt++) {
      try {
        await client.unsafe(truncate);
        break;
      } catch (error) {
        if ((error as { code?: string }).code !== "40P01" || attempt === 3) throw error;
      }
    }
    const db = drizzle(client, { schema: s });
    // The truncate also clears the built-in roles migration 0101 seeds.
    await db.insert(s.roleRecords).values(
      builtinRoleInfos().map((role) => ({ key: role.key, label: role.label, builtIn: true, basedOn: role.basedOn, sortOrder: role.sortOrder })),
    );
    await db
      .insert(s.users)
      .values(
        seedUsers.map((u, i) => ({
          ...u,
          name: i === 0 ? "Test Admin" : u.name,
        })),
      );
    await db.insert(s.trucks).values(["Truck A", "Truck B", "Truck C"].map((name) => ({ name })));
    // Usage collection starts off, so pages send no usage reports unless a
    // spec about them turns it on (collectUsage below).
    await db.insert(s.settings).values({ key: "usage", value: { enabled: false } });
    await db.insert(s.inventoryCategories).values([
      ...["Equipment", "Furniture", "Linen", "Tableware", "Glassware", "Bar", "Decor"]
        .map((name, sortOrder) => ({ kind: "rental", name, sortOrder })),
      { kind: "ingredient", name: "Ingredient", sortOrder: 0 },
      { kind: "bar", name: "Bar", sortOrder: 0 },
      { kind: "supply", name: "Supply", sortOrder: 0 },
      { kind: "service", name: "Services", sortOrder: 0 },
    ]);
    // The truncate also clears the lists migration 0021 seeds.
    await db.insert(s.listValues).values(
      listKeys.flatMap((listKey) =>
        defaultListValues[listKey].map((label, sortOrder) => ({
          listKey,
          label,
          sortOrder,
        })),
      ),
    );
    // ...and the positions' pay settings that go with them.
    const payRates = readdirSync("drizzle").find((name) => name.endsWith("_pay_rates.sql"))!;
    await client.unsafe(readFileSync(`drizzle/${payRates}`, "utf8").split("--> statement-breakpoint")[0]);
    // The truncate also clears the starter help guides migration 0171 seeds:
    // run that migration's insert again, then the one that names the buttons
    // and cards as the screens do.
    await client.unsafe(readFileSync("drizzle/0171_flow_800_starter_guides.sql", "utf8"));
    await client.unsafe(readFileSync("drizzle/0271_flow_1003_starter_guide_labels.sql", "utf8"));
    const hoursGuide = readdirSync("drizzle").find((name) => name.endsWith("_hours_guide.sql"))!;
    await client.unsafe(readFileSync(`drizzle/${hoursGuide}`, "utf8"));
    // ...and the skills migration 0178 seeds.
    for (const [sortOrder, group] of defaultSkills.entries()) {
      const [category] = await db.insert(s.skillCategories).values({ name: group.category, sortOrder }).returning();
      await db.insert(s.skills).values(group.skills.map((name, index) => ({ categoryId: category.id, name, sortOrder: index })));
    }
    await db
      .insert(s.inventoryLocations)
      .values(
        sections.map((row, sortOrder) => ({
          id: row.id,
          name: row.name,
          kind: row.kind,
          sortOrder,
        })),
      );
  } finally {
    await client.end();
  }
}

// A seeded record: an event at one of its statuses, or the same details at a
// lead's status. Each client event is seeded with the lead it came from,
// linked both ways (Pending with a lead at Closing, Confirmed and Finished
// with one at Closed, Canceled with a Lost one), so its proposals have their
// lead. A status before Closing, or Lost, seeds the lead only, under the
// record's id. An internal event has no lead.
export type SeedEvent = Omit<FlowEvent, "status"> & { status: EventStatus | LeadStatus };
// The id of the lead a seeded client event came from: the event's id with the
// first digit of its fourth group moved on, so a spec can name the lead
// (for a proposal, say) without reading it back.
export const leadIdOf = (eventId: string) =>
  eventId.replace(/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-)([0-9a-f])/i, (_, head: string, digit: string) =>
    head + ({ "8": "9", "9": "a", a: "b", b: "8" }[digit.toLowerCase()] ?? "9"));
const isEventStatus = (status: string): status is EventStatus => (eventStatuses as readonly string[]).includes(status);
// The lead of a seeded record: the record's own id when only a lead was
// seeded, else the lead of its event.
export const seededLeadId = (record: Pick<SeedEvent, "id" | "status">) =>
  isEventStatus(record.status) || hasEventAt(record.status) ? leadIdOf(record.id) : record.id;

export async function seedRecords(
  seed: { clients?: Client[]; events?: SeedEvent[] } = {},
) {
  await browserDb(async (db) => {
    for (const row of seed.clients ?? []) {
      await db
        .insert(s.clients)
        .values({
          id: row.id,
          name: row.name,
          kind: row.kind,
          assignedSalespersonId: row.assignedSalespersonId,
          tags: row.tags,
        });
      if (row.notes.trim())
        await insertNote(db, { title: "Client notes", text: row.notes, clientId: row.id, source: `client:${row.id}` });
      for (const [sortOrder, contact] of row.contacts.entries())
        await db.insert(s.clientContacts).values({
          ...contact,
          clientId: row.id,
          phoneDigits: (contact.phone ?? "").replace(/\D/g, ""),
          sortOrder,
          email: contact.email ?? "",
          phone: contact.phone ?? "",
        });
    }
    for (const row of seed.events ?? []) {
      // Use the same wall-clock conversion as production. No retained event API mock.
      const startsAt = businessTimeToUtc(row.date, row.startTime);
      const endDate =
        row.endTime && row.endTime < row.startTime
          ? addLocalDays(row.date, 1)
          : row.date;
      const endsAt = row.endTime
        ? businessTimeToUtc(endDate, row.endTime)
        : null;
      const leadStatus: LeadStatus | null = row.internal ? null
        : !isEventStatus(row.status) ? row.status
          : row.status === "pending" ? "closing" : row.status === "canceled" ? "lost" : "closed";
      const eventStatus: EventStatus | null = isEventStatus(row.status) ? row.status
        : hasEventAt(row.status) ? eventStatusForLead(row.status) : null;
      const leadId = leadStatus === null ? null : eventStatus === null ? row.id : leadIdOf(row.id);
      if (leadId && leadStatus)
        await db.insert(s.leads).values({
          id: leadId,
          channel: "app",
          eventName: row.title,
          eventDate: row.date,
          startTime: row.startTime,
          endTime: row.endTime,
          guestCount: row.guestCount,
          location: row.address,
          eventType: row.eventType,
          status: leadStatus,
          assignedSalespersonId: row.assignedSalespersonId,
          clientId: row.client?.id ?? null,
          pocContactId: row.pocContactId,
          eventId: eventStatus ? row.id : null,
        });
      if (!eventStatus) continue;
      await db
        .insert(s.events)
        .values({
          id: row.id,
          leadId,
          title: row.title,
          startsAt,
          endsAt,
          // An internal event has no client.
          clientId: row.client?.id ?? null,
          pocContactId: row.pocContactId,
          address: row.address,
          // An event is internal exactly when its type is Internal.
          eventType: row.internal ? "Internal" : row.eventType,
          serviceType: row.serviceType,
          foodServiceStyle: row.foodServiceStyle,
          guestCount: row.guestCount,
          servingsCount: row.servingsCount,
          assignedSalespersonId: row.assignedSalespersonId,
          productionLeadId: row.productionLeadId,
          assistantLeadIds: row.assistantLeadIds,
          dressCode: row.dressCode,
          status: eventStatus,
          internal: row.internal ?? false,
          // Listed on Marketing › Events.
          marketing: row.marketing ?? false,
        });
      if (row.eventNotes)
        await insertNote(db, { title: "Event notes", text: row.eventNotes, eventId: row.id, source: `event:${row.id}` });
      for (const [sortOrder, area] of row.areas.entries())
        await db
          .insert(s.eventAreas)
          .values({ ...area, eventId: row.id, sortOrder });
    }
  });
}

// A Company note as the app leaves it, with the first version its History reads.
// The one a record's form and importer write has its source ("event:<id>").
type SeedNote = {
  title: string; text: string | JSONContent; eventId?: string; leadId?: string; proposalId?: string; staffId?: string; source?: string;
  taskId?: string; influencerId?: string; clientId?: string; vendorId?: string; itemId?: string; tab?: AreaNoteKey;
  by?: string; at?: Date; editRoles?: string[] | null; pinned?: boolean;
};
export async function insertNote(db: Db, { title, text, by, at = new Date(), ...rest }: SeedNote) {
  const content = typeof text === "string" ? noteFromText(text) : text;
  const [note] = await db.insert(s.notesDocs)
    .values({ title, content, ...rest, createdBy: by, updatedBy: by, createdAt: at, updatedAt: at }).returning();
  await db.insert(s.auditLog).values({
    entityType: "notes_doc", entityId: note.id, action: "create", createdBy: by, createdAt: at,
    changes: { title: { before: null, after: title }, content: { before: null, after: content } },
  });
  return note;
}

export async function seedInventory(seed: { items?: InventoryItem[] } = {}) {
  await browserDb(async (db) => {
    for (const row of seed.items ?? []) {
      await insertItems(db, {
          id: row.id,
          kind: row.kind,
          subtype: row.subtype,
          code: row.code,
          name: row.name,
          item: row.item,
          subitem: row.subitem,
          category: row.category,
          description: row.description,
          unit: row.unit,
          group: row.group,
          color: row.color,
          tier: row.tier,
          active: row.active,
          ratioQuantity: row.ratio?.quantity,
          ratioBasis: row.ratio?.basis,
        });
      if (row.rental)
        await db
          .insert(s.inventoryRentalDetails)
          .values({ itemId: row.id, ...row.rental });
      if (row.service)
        await db
          .insert(s.inventoryServiceDetails)
          .values({ itemId: row.id, ...row.service });
      if (row.consumable) {
        const c = row.consumable;
        await db
          .insert(s.inventoryConsumableDetails)
          .values({
            itemId: row.id,
            purchaseUnit: c.purchaseUnit,
            packCount: c.packCount,
            eachSizeQuantity: c.eachSize?.quantity,
            eachSizeUnit: c.eachSize?.unit,
            recipeUnit: c.recipeUnit,
            unitCostCents: c.unitCostCents,
            preferredVendor: c.preferredVendor,
            parLevel: c.parLevel,
            allergens: c.allergens,
            storageSectionId: c.storageSectionId,
            storageOrder: c.storageOrder,
          });
      }
      if (row.bar)
        await db
          .insert(s.inventoryBarDetails)
          .values({ itemId: row.id, ...row.bar });
      // Legacy fixtures model opening balances separately from the movement
      // history under test. The shared development seed writes both ledger/cache.
      for (const level of row.stock)
        await db
          .insert(s.inventoryStock)
          .values({
            itemId: row.id,
            sectionId: level.sectionId,
            quantity: level.quantity,
            color: level.color ?? "",
          });
    }
  });
}

// Turns usage collection on (or off) for the whole company.
export async function collectUsage(enabled = true) {
  await browserDb((db) => db.update(s.settings).set({ value: { enabled } }).where(eq(s.settings.key, "usage")));
}

export async function seedLeads(
  rows: Lead[],
  pairs: {
    leadId: string;
    matchedLeadId: string;
    reason: LeadDuplicateReason;
  }[] = [],
) {
  await browserDb(async (db) => {
    for (const row of rows)
      await db.insert(s.leads).values({
        id: row.id,
        eventName: row.eventName ?? "",
        eventDate: row.eventDate,
        startTime: row.eventDate ? row.eventTime ?? null : null,
        receivedAt: new Date(row.receivedAt),
        channel: row.channel,
        source: row.source,
        sourceLeadId: row.sourceLeadId,
        sourceLeadUrl: row.sourceLeadUrl,
        purchased: row.purchased,
        name: row.name,
        email: row.email,
        phone: row.phone,
        phoneDigits: row.phone.replace(/\D/g, ""),
        guestCount: row.guestCount,
        location: row.location,
        eventType: row.eventType,
        budget: row.budget,
        message: row.message,
        socialHandle: row.socialHandle ?? "",
        status: row.status,
        lostReason: row.lostReason,
        lostCategory: row.lostCategory,
        lostCompetitor: row.lostCompetitor,
        lostBudgetCents: row.lostBudgetCents,
        firstRespondedAt: row.firstRespondedAt
          ? new Date(row.firstRespondedAt)
          : null,
        assignedSalespersonId: row.assignedSalespersonId,
        clientId: row.convertedClientId,
        rawPayload: row.rawPayload,
      });
    if (pairs.length) await db.insert(s.leadDuplicates).values(pairs);
  });
}
