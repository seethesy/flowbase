import { and, asc, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { RecipeKind } from "../../../shared/recipes";
import type { Actor } from "../../../shared/access";
import type { EventDrinksValue } from "../../../shared/drinks";
import {
  structuredDocumentSchema,
  type DrinkPackageCopy,
  type RentalLine,
  type StructuredCatalog,
  type StructuredContext,
  type StructuredDocument,
  type TeamMember,
  type structuredDrinksInputSchema,
  type structuredRentalsInputSchema,
} from "../../../shared/structured-document";
import type { z } from "zod";
import type { PublishedTemplate } from "../../../shared/document-template";
import { pictureUrls } from "../../attachments/records";
import type { Bindings } from "../../bindings";
import type { Db } from "../../db/client";
import type { DbLike } from "../../db/client";
import { barInventoryItems, events, inventoryRentalDetails, masterInventoryItems, proposalVersions, recipes, users } from "../../db/schema";
import { ApiError } from "../../hono";
import { placedPictures } from "../../../shared/rich-text";
import { getCachedSettings } from "../settings/settings";
import { choosablePublishedTemplate, defaultPublishedTemplate, proposalTemplateChoices, publishedTemplateVersion } from "../settings/document-templates";
import { draftValuesFor } from "./proposal-drafts";
import { linkedInventoryLines, previewAssociatedRentals, rentalItems } from "../events/linked-inventory";
import { checkEventDrinks, computeDrinks, emptyValue, savedValue } from "../events/drinks";
import { removedTabsOf } from "../events/event-tabs";
import { drinksRecordOfLead, proposalLead, refuseLostLead } from "./proposal-lead";
import { livePackageRows } from "../inventory/drink-packages";
import { findVisibleProposal } from "./proposals";

// The structured editor's data. A proposal whose current version was
// made in the structured editor opens with that version's document and its
// template version; New from template starts a fresh document from the chosen
// proposal template (the default one unless the person picks another) (nothing is stored until Save as new version, which uploads
// the document with the files the renderer made).

// A person's details as proposals print them (the proposal title from
// their staff profile).
export const profileOf = (db: DbLike, userId: string) =>
  db.select({ name: users.name, title: users.proposalTitle, email: users.email, phone: users.mobile }).from(users).where(eq(users.id, userId));

// What a document is filled from: the lead, its event, the salesperson, and the
// Your fields (whoever is signed in generates the version; a saved version uses
// its maker, getStructuredProposal).
export async function leadFacts(db: Db, actor: Actor, leadId: string) {
  const lead = await proposalLead(db, leadId);
  const values = (await draftValuesFor(db, [leadId])).get(leadId) ?? {};
  const [person] = lead?.assignedSalespersonId ? await profileOf(db, lead.assignedSalespersonId) : [];
  const [you] = await profileOf(db, actor.userId);
  return {
    leadId,
    // The lead's event, while it has one that isn't Canceled.
    eventId: lead?.eventId ?? null,
    title: lead?.title ?? null,
    values: values as Record<string, string>,
    guestCount: lead?.guestCount ?? null,
    salesperson: person ?? null,
    you: you ?? null,
    company: (await getCachedSettings(db)).company.name,
  };
}
export type LeadFacts = Awaited<ReturnType<typeof leadFacts>>;

async function context(db: Db, actor: Actor, id: string) {
  const proposal = await findVisibleProposal(db, actor, id);
  const { title, ...facts } = await leadFacts(db, actor, proposal.leadId);
  return { proposal, base: { proposalId: proposal.id, proposalTitle: proposal.title, eventTitle: title ?? proposal.title, ...facts } };
}

const pictures = (db: Db, actor: Actor, env: Partial<Bindings>, template: PublishedTemplate, document: StructuredDocument) =>
  pictureUrls(db, actor, env, [
    ...[template.content.style.logo, template.content.style.watermark].flatMap((one) => (one ? [one.attachmentId] : [])),
    ...document.photos.map((photo) => photo.attachmentId),
    ...placedPictures(template.content, document),
  ]);

export async function getStructuredProposal(db: Db, actor: Actor, env: Partial<Bindings>, id: string): Promise<StructuredContext> {
  const { proposal, base } = await context(db, actor, id);
  const [version] = proposal.currentVersionId
    ? await db.select({ id: proposalVersions.id, number: proposalVersions.number, document: proposalVersions.document, createdBy: proposalVersions.createdBy })
      .from(proposalVersions).where(eq(proposalVersions.id, proposal.currentVersionId))
    : [];
  if (!version?.document)
    throw new ApiError(409, "NOT_STRUCTURED", "This proposal's current version wasn't made from a template. Use New from template to start one.");
  const stored = structuredDocumentSchema.parse(version.document);
  // Drinks are the event's drinks, once the lead has an event (until then the
  // version keeps its own, and so does a copy beside an event's own drinks). A version not sent yet shows each team member's
  // live (approved) title and bio; a sent one keeps the wording it went out with.
  const document = {
    ...stored,
    ...(base.eventId && !stored.ownParts.includes("drinks") ? await liveDrinks(db, base.eventId) : {}),
    team: proposal.sentAt ? stored.team : await liveTeam(db, stored.team),
  };
  const template = await publishedTemplateVersion(db, document.templateVersionId);
  // The Your fields of a saved version are its maker's, whoever opens it.
  const [maker] = version.createdBy && version.createdBy !== actor.userId ? await profileOf(db, version.createdBy) : [];
  return {
    ...base, ...(maker && { you: maker }),
    versionId: version.id, versionNumber: version.number, template, document, pictures: await pictures(db, actor, env, template, document),
  };
}

// templateId: the template New from template starts from (a company one or
// the person's own); the default proposal template when none is given.
export async function newStructuredProposal(db: Db, actor: Actor, env: Partial<Bindings>, id: string, templateId?: string): Promise<StructuredContext> {
  const { proposal, base } = await context(db, actor, id);
  await refuseLostLead(db, proposal.leadId);
  const template = templateId ? await choosablePublishedTemplate(db, actor, templateId) : await defaultPublishedTemplate(db, "proposal");
  const document = await freshDocument(db, actor, base, template, await lastStructured(db, id));
  return { ...base, versionId: null, versionNumber: null, template, document, pictures: await pictures(db, actor, env, template, document) };
}

// A template's own fees, discounts and taxes.
export const templateAdjustments = (template: PublishedTemplate) => {
  const breakdown = template.content.blocks.find((block) => block.kind === "breakdown");
  return breakdown?.kind === "breakdown" ? breakdown.adjustments : null;
};

// A new document from a template, filled from the lead (and its event).
export async function freshDocument(
  db: Db, actor: Actor, base: Pick<LeadFacts, "leadId" | "eventId" | "values">, template: PublishedTemplate, last: StructuredDocument | null,
): Promise<StructuredDocument> {
  return structuredDocumentSchema.parse({
    documentType: "proposal",
    templateId: template.templateId,
    templateVersionId: template.id,
    templateVersion: template.number,
    values: base.values,
    adjustments: templateAdjustments(template),
    // The price per guest from the proposal's last structured version;
    // Rentals from the event's linked inventory items and the event's drinks.
    // A lead with no event yet carries both on from that last version.
    catering: { perGuestCents: last?.catering.perGuestCents ?? null, menuItems: [], customItems: [] },
    rentals: base.eventId ? await rentalsFromLinked(db, actor, base.eventId) : last?.rentals ?? [],
    ...(base.eventId ? await liveDrinks(db, base.eventId) : last ? { drinks: last.drinks, eventDrinks: last.eventDrinks } : {}),
    // The salesperson and the event's production lead.
    team: await startingTeam(db, base.leadId, base.eventId),
  });
}

// What New from template may start from on this proposal.
export async function structuredTemplateChoices(db: Db, actor: Actor, id: string) {
  await findVisibleProposal(db, actor, id);
  return proposalTemplateChoices(db, actor);
}

// The proposal's last structured version's document, if it has one.
async function lastStructured(db: Db, proposalId: string): Promise<StructuredDocument | null> {
  const [last] = await db.select({ document: proposalVersions.document }).from(proposalVersions)
    .where(and(eq(proposalVersions.proposalId, proposalId), eq(proposalVersions.status, "ready"), isNotNull(proposalVersions.document)))
    .orderBy(desc(proposalVersions.number)).limit(1);
  return last?.document ? structuredDocumentSchema.parse(last.document) : null;
}

// The event's linked inventory items as Rentals lines.
export async function rentalsFromLinked(db: Db, actor: Actor, eventId: string): Promise<RentalLine[]> {
  const lines = await linkedInventoryLines(db, actor, eventId);
  const items = await rentalItems(db, lines.map((line) => line.itemId));
  return lines.filter((line) => !line.archived).map((line) => ({
    id: `rental-${line.itemId}`,
    itemId: line.itemId,
    item: line.name,
    details: line.note,
    category: items.get(line.itemId)?.category ?? "",
    unitPriceCents: line.effectivePriceCents ?? 0,
    quantity: line.quantity,
    source: line.source,
    generatedQuantity: line.source === "associated" && !line.handChanged ? line.quantity : null,
    associatedFrom: [],
  }));
}

// The Add item and Add rental searches' options.
export async function structuredCatalog(db: Db, actor: Actor, id: string): Promise<StructuredCatalog> {
  await findVisibleProposal(db, actor, id);
  const menuItems = await db.select({ id: recipes.id, kind: recipes.kind, name: recipes.name, category: recipes.category }).from(recipes)
    .where(isNull(recipes.archivedAt)).orderBy(asc(recipes.name));
  const rentals = await db
    .select({ id: masterInventoryItems.id, name: masterInventoryItems.name, category: masterInventoryItems.category, rentalPriceCents: inventoryRentalDetails.priceCents })
    .from(masterInventoryItems)
    .leftJoin(inventoryRentalDetails, eq(inventoryRentalDetails.itemId, masterInventoryItems.id))
    .where(and(isNull(masterInventoryItems.archivedAt), eq(masterInventoryItems.kind, "rental")))
    .orderBy(asc(masterInventoryItems.name));
  return { menuItems: menuItems.map((row) => ({ ...row, kind: row.kind as RecipeKind })), rentals: rentals.map((row) => ({ ...row, rentalPriceCents: row.rentalPriceCents ?? null })), ...(await drinksAndStaffCatalog(db)) };
}

// The editor's Rentals with its menu items' associated rentals
// brought in (nothing is written until the version is saved).
export async function structuredRentals(db: Db, actor: Actor, id: string, input: z.output<typeof structuredRentalsInputSchema>): Promise<{ rentals: RentalLine[] }> {
  const proposal = await findVisibleProposal(db, actor, id);
  const guests = (await proposalLead(db, proposal.leadId))?.guestCount ?? 0;
  const wanted = input.recipeIds.length
    ? await db.select({ id: recipes.id, name: recipes.name }).from(recipes).where(and(isNull(recipes.archivedAt), inArray(recipes.id, [...new Set(input.recipeIds)])))
    : [];
  // Lines without an item (from older documents) stay as they are, first.
  const loose = input.rentals.filter((line) => !line.itemId);
  const byItem = new Map(input.rentals.filter((line) => line.itemId).map((line) => [line.itemId!, line]));
  const synced = await previewAssociatedRentals(db, guests, [...byItem.values()].map((line) => ({
    itemId: line.itemId!, quantity: line.quantity, unitPriceCents: line.unitPriceCents, note: line.details,
    source: line.source, generatedQuantity: line.generatedQuantity, associatedFrom: line.associatedFrom,
  })), wanted);
  const items = await rentalItems(db, synced.filter((line) => !byItem.has(line.itemId)).map((line) => line.itemId));
  return {
    rentals: [...loose, ...synced.map((line): RentalLine => {
      const had = byItem.get(line.itemId);
      const item = items.get(line.itemId);
      return had
        ? { ...had, quantity: line.quantity, generatedQuantity: line.generatedQuantity, associatedFrom: line.associatedFrom }
        : {
          id: `rental-${line.itemId}`, itemId: line.itemId, item: item?.name ?? "", details: "", category: item?.category ?? "",
          unitPriceCents: item?.rentalPriceCents ?? 0, quantity: line.quantity, source: line.source,
          generatedQuantity: line.generatedQuantity, associatedFrom: line.associatedFrom,
        };
    })],
  };
}

// --- Drinks ---------------------------------------------------------------

type ComputedDrinks = Awaited<ReturnType<typeof computeDrinks>>;
// The event's drinks as the Drinks section shows them and the version keeps
// them: each package with its lines (Bar Inventory items, drink menu items and
// custom drinks, by name) and its price from the shared price function.
export function drinksCopy(computed: ComputedDrinks, value: EventDrinksValue): DrinkPackageCopy[] {
  return computed.packages.map((pack) => {
    const custom = pack.custom ? value.custom.find((each) => each.id === pack.packageId) : undefined;
    const bar = pack.rows.filter((row) => row.backupNumber === null);
    const lines = [
      ...bar.map((row) => ({ name: row.itemName, ref: `bar:${row.itemId}` })),
      ...pack.menuItems.map((each) => ({ name: each.name, ref: `menu:${each.recipeId}` })),
      // A custom package's custom drinks by their place among its lines.
      ...(custom
        ? custom.lines.flatMap((line, index) => (line.kind === "custom" ? [{ name: line.name, ref: `custom:${index}` }] : []))
        : pack.customDrinks.map((name, index) => ({ name, ref: `custom:${index}` }))),
    ];
    return {
      id: `drinks-${pack.packageId}`,
      name: pack.name,
      alcoholic: pack.type === "alcoholic",
      lines: lines.map((line) => line.name.slice(0, 200)),
      lineRefs: lines.map((line) => line.ref),
      priceCents: pack.priceCents ?? 0,
      packageId: pack.packageId,
      custom: pack.custom,
      pricing: pack.pricing,
      barHours: Math.min(48, pack.barHours),
    };
  });
}

async function eventRow(db: DbLike, eventId: string) {
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  if (!event) throw new ApiError(404, "NOT_FOUND", "Event not found.");
  return event;
}

// The event's drinks as a proposal takes them: none once its Drinks tab is removed.
export async function liveDrinks(db: DbLike, eventId: string): Promise<Pick<StructuredDocument, "drinks" | "eventDrinks">> {
  return (await removedTabsOf(db, eventId)).has("drinks") ? { eventDrinks: emptyValue, drinks: [] } : savedDrinks(db, eventId);
}

// The drinks the event keeps, whether or not it has its Drinks tab: what a BEO
// takes, which leaves a removed tab's section out itself.
export async function savedDrinks(db: DbLike, eventId: string) {
  const event = await eventRow(db, eventId);
  const value = await savedValue(db, eventId);
  return { eventDrinks: value, drinks: drinksCopy(await computeDrinks(db, event, value), value) };
}

// POST /api/proposals/:id/structured/drinks: the section for drinks not saved yet.
export async function structuredDrinks(db: Db, actor: Actor, id: string, input: z.output<typeof structuredDrinksInputSchema>): Promise<{ drinks: DrinkPackageCopy[] }> {
  const proposal = await findVisibleProposal(db, actor, id);
  const event = await drinksRecordOfLead(db, proposal.leadId);
  await checkEventDrinks(db, event.eventId ? await savedValue(db, event.eventId) : emptyValue, input.eventDrinks);
  return { drinks: drinksCopy(await computeDrinks(db, event, input.eventDrinks), input.eventDrinks) };
}

// --- The Team -------------------------------------------------------------

const activeStaff = and(isNull(users.archivedAt), eq(users.status, "active"));

// Each member's live name, title and bio (members no longer on staff keep theirs).
async function liveTeam(db: DbLike, team: TeamMember[]): Promise<TeamMember[]> {
  const ids = [...new Set(team.flatMap((member) => (member.userId ? [member.userId] : [])))];
  if (!ids.length) return team;
  const rows = await db.select({ id: users.id, name: users.name, title: users.proposalTitle, bio: users.proposalBio })
    .from(users).where(and(inArray(users.id, ids), isNull(users.archivedAt)));
  const byId = new Map(rows.map((row) => [row.id, row]));
  return team.map((member) => {
    const live = member.userId ? byId.get(member.userId) : undefined;
    return live ? { ...member, name: live.name.slice(0, 200), title: live.title.slice(0, 200), bio: live.bio.slice(0, 4000) } : member;
  });
}

// A new proposal starts with the lead's salesperson and its event's production lead.
export async function startingTeam(db: DbLike, leadId: string, eventId: string | null): Promise<TeamMember[]> {
  const lead = await proposalLead(db, leadId);
  const [event] = eventId ? await db.select({ lead: events.productionLeadId }).from(events).where(eq(events.id, eventId)) : [];
  const ids = [...new Set([lead?.assignedSalespersonId, event?.lead].filter((one): one is string => Boolean(one)))];
  if (!ids.length) return [];
  const rows = await db.select({ id: users.id, name: users.name, title: users.proposalTitle, bio: users.proposalBio })
    .from(users).where(and(inArray(users.id, ids), activeStaff));
  return ids.flatMap((userId) => {
    const row = rows.find((one) => one.id === userId);
    return row ? [{ id: `team-${userId}`, userId, name: row.name.slice(0, 200), title: row.title.slice(0, 200), bio: row.bio.slice(0, 4000) }] : [];
  });
}

// The catalog's drinks and staff.
async function drinksAndStaffCatalog(db: DbLike): Promise<Pick<StructuredCatalog, "drinkPackages" | "barItems" | "drinkMenuItems" | "staff">> {
  const [packages, bar, menu, staff] = await Promise.all([
    livePackageRows(db),
    db.select({ id: barInventoryItems.id, name: barInventoryItems.name }).from(barInventoryItems)
      .where(isNull(barInventoryItems.archivedAt)).orderBy(asc(barInventoryItems.name)),
    db.select({ id: recipes.id, name: recipes.name }).from(recipes)
      .where(and(isNull(recipes.archivedAt), or(eq(recipes.category, "Drinks"), sql`${recipes.otherCategories} @> '[{"category":"Drinks"}]'::jsonb`)))
      .orderBy(asc(recipes.name)),
    db.select({ id: users.id, name: users.name, positions: users.positions, title: users.proposalTitle, bio: users.proposalBio })
      .from(users).where(activeStaff).orderBy(asc(users.name)),
  ]);
  return {
    drinkPackages: packages.sort((a, b) => a.name.localeCompare(b.name)).map((row) => ({ id: row.id, name: row.name, type: row.type, pricing: row.pricing })),
    barItems: bar,
    drinkMenuItems: menu,
    staff,
  };
}
