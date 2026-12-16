import postgres from "postgres";
import { readFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/postgres-js";
import type { Db } from "../../worker/db/client";
import * as s from "../../worker/db/schema";
import { seedUsers } from "../../worker/db/seed";
import { builtinRoleInfos } from "../../shared/access";
import { assertTestDatabaseUrl } from "../db/test-database";
import type { Client, FlowEvent } from "../../shared/core-records";
import type { InventoryItem, Section } from "../../shared/inventory";
import type { Lead, LeadDuplicateReason } from "../../shared/leads";
import { addLocalDays, businessTimeToUtc } from "../../shared/time";
import { defaultListValues, listKeys } from "../../shared/settings";
import { defaultSkills } from "../../shared/skills";
import { insertItems } from "../fixtures/inventory-tables";

export async function browserDb<T>(run: (db: Db) => Promise<T>) {
  const client = postgres(assertTestDatabaseUrl(process.env.DATABASE_URL), {
    max: 1,
  });
  try {
    return await run(drizzle(client, { schema: s }));
  } finally {
    await client.end();
  }
}

export async function resetBrowserDatabase(sections: Section[]) {
  const client = postgres(assertTestDatabaseUrl(process.env.DATABASE_URL), {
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
    // The truncate also clears the starter help guides migration 0171 seeds:
    // run that migration's insert again.
    await client.unsafe(readFileSync("drizzle/0171_flow_800_starter_guides.sql", "utf8"));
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

export async function seedRecords(
  seed: { clients?: Client[]; events?: FlowEvent[] } = {},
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
          notes: row.notes,
          tags: row.tags,
        });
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
      await db
        .insert(s.events)
        .values({
          id: row.id,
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
          eventNotes: row.eventNotes ?? null,
          status: row.status,
          internal: row.internal ?? false,
          // Listed on Marketing › Events.
          marketing: row.marketing ?? false,
        });
      for (const [sortOrder, area] of row.areas.entries())
        await db
          .insert(s.eventAreas)
          .values({ ...area, eventId: row.id, sortOrder });
    }
  });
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

export async function seedLeads(
  rows: Lead[],
  pairs: {
    leadId: string;
    matchedLeadId: string;
    reason: LeadDuplicateReason;
  }[] = [],
) {
  await browserDb(async (db) => {
    // A lead is an Events record: its event date is the record's
    // start (noon New York on the received day when it gave none, date_tbd).
    for (const row of rows) {
      const day = row.eventDate ?? row.receivedAt.slice(0, 10);
      await db.insert(s.events).values({
        id: row.id,
        title: row.eventName || row.name || "New inquiry",
        startsAt: businessTimeToUtc(day, "12:00"),
        dateTbd: row.eventDate === null,
        receivedAt: new Date(row.receivedAt),
        channel: row.channel,
        source: row.source,
        sourceLeadId: row.sourceLeadId,
        sourceLeadUrl: row.sourceLeadUrl,
        purchased: row.purchased,
        contactName: row.name,
        contactEmail: row.email,
        contactPhone: row.phone,
        contactPhoneDigits: row.phone.replace(/\D/g, ""),
        guestCount: row.guestCount,
        address: row.location,
        eventType: row.eventType,
        budget: row.budget,
        message: row.message,
        socialHandle: row.socialHandle ?? "",
        status: row.status,
        lostReason: row.lostReason,
        firstRespondedAt: row.firstRespondedAt
          ? new Date(row.firstRespondedAt)
          : null,
        assignedSalespersonId: row.assignedSalespersonId,
        clientId: row.convertedClientId,
        rawPayload: row.rawPayload,
      });
    }
    if (pairs.length) await db.insert(s.leadDuplicates).values(pairs);
  });
}
