import { and, asc, count, eq, isNull } from "drizzle-orm";
import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import type { PublishedTemplate } from "../../../shared/document-template";
import { generatedFileName } from "../../../shared/file-names";
import {
  compareOption,
  documentWithOption,
  MAX_OPTIONS,
  optionLinesOf,
  optionLinesSchema,
  optionTotals,
  type AppliedOption,
  type OptionLines,
  type ProposalOptionApply,
  type proposalOptionCreateSchema,
  type ProposalOptionEditor,
  type ProposalOptions,
  type ProposalOptionSave,
} from "../../../shared/proposal-options";
import { lostLeadRefusal, PDF_TYPE, takesNewVersions } from "../../../shared/proposals";
import { STALE_CODE } from "../../../shared/schema-primitives";
import { documentGuests, structuredDocumentSchema, structuredPricing, type StructuredDocument } from "../../../shared/structured-document";
import { writeAudit } from "../../audit/log";
import type { Bindings } from "../../bindings";
import type { Db, DbLike } from "../../db/client";
import { leads, proposalOptions, proposalVersions } from "../../db/schema";
import { ApiError, notFound } from "../../hono";
import { emitDomainEvent } from "../../jobs/queue";
import { checkEventDrinks, emptyValue } from "../events/drinks";
import { auditLead, leadSnapshot } from "../leads/lead-audit";
import { leadAccess } from "../leads/shared-details";
import { publishedTemplateVersion } from "../settings/live-templates";
import { sorted } from "./proposal-copy";
import { proposalLead, type ProposalLead } from "./proposal-lead";
import { fileKey, storedPdf } from "./proposal-start";
import { getStructuredProposal, leadFacts, liveTeam, templateAdjustments } from "./proposal-structured";
import { checkDocumentLines, findVisibleProposal, lockProposal, makeCurrentVersion, nextVersionNumber } from "./proposals";

// A proposal's options (shared/proposal-options.ts): rows of their own that no
// other query reads. The proposal, its versions, its event, its BEO and every sales
// figure stay as they are until an option is applied, which makes a version like
// any other. Whoever may edit the proposal may change its options.

type OptionRow = typeof proposalOptions.$inferSelect;
type Current = { versionId: string; number: number; document: StructuredDocument; template: PublishedTemplate; lines: OptionLines; guestCount: number | null };

const eventRefusal = "This proposal's lead has an event, so it has no options. Make the change on the proposal itself.";
const unpricedRefusal = "An option is a copy of a proposal's priced lines, and this proposal has none. Make it in the proposal editor first.";

// The proposal, or its lead, is not in a state for this.
const refused = (reason: string | null) => new ApiError(409, "INVALID_TRANSITION", reason ?? unpricedRefusal);

// The proposal with what its options are copied from and compared with. `lock`
// holds the lead, then the proposal, as every change of the pair does.
async function opened(db: DbLike, actor: Actor, id: string, lock = false) {
  const visible = await findVisibleProposal(db, actor, id);
  const lead = (await proposalLead(db, visible.leadId, { lock }))!;
  const proposal = lock ? await lockProposal(db, id) : visible;
  if (proposal.archivedAt) throw notFound("Proposal");
  const current = await currentVersion(db, proposal.currentVersionId, lead);
  const closed = lead.eventId ? eventRefusal : current ? null : unpricedRefusal;
  return { proposal, lead, current, closed, applyRefusal: closed ?? (takesNewVersions(lead.status) ? null : lostLeadRefusal) };
}

async function currentVersion(db: DbLike, versionId: string | null, lead: ProposalLead): Promise<Current | null> {
  const [version] = versionId
    ? await db.select({ id: proposalVersions.id, number: proposalVersions.number, document: proposalVersions.document })
      .from(proposalVersions).where(eq(proposalVersions.id, versionId))
    : [];
  if (!version?.document) return null;
  const document = structuredDocumentSchema.parse(version.document);
  const template = await publishedTemplateVersion(db, document.templateVersionId);
  return {
    versionId: version.id, number: version.number!, document, template,
    lines: optionLinesOf(document, templateAdjustments(template) ?? []),
    guestCount: documentGuests(document, lead.guestCount),
  };
}

// The same, ready for a change of its options.
async function openForChange(tx: DbLike, actor: Actor, id: string) {
  const open = await opened(tx, actor, id, true);
  if (open.closed || !open.current) throw refused(open.closed);
  return { ...open, current: open.current };
}

async function optionOf(db: DbLike, proposalId: string, optionId: string, archived = false): Promise<OptionRow> {
  const [row] = await db.select().from(proposalOptions).where(and(eq(proposalOptions.id, optionId), eq(proposalOptions.proposalId, proposalId)));
  if (!row || Boolean(row.archivedAt) !== archived) throw notFound("Option");
  return row;
}

// An option with no guest count of its own has its lead's.
const sideOf = (row: Pick<OptionRow, "lines" | "guestCount">, lead: ProposalLead) =>
  ({ lines: optionLinesSchema.parse(row.lines), guestCount: row.guestCount ?? lead.guestCount });

// --- Reading -------------------------------------------------------------------

export async function getProposalOptions(db: DbLike, actor: Actor, id: string, optionId?: string | null): Promise<ProposalOptions> {
  const { proposal, lead, current, closed, applyRefusal } = await opened(db, actor, id);
  const [rows, nextVersion] = await Promise.all([
    db.select({ option: proposalOptions, appliedNumber: proposalVersions.number }).from(proposalOptions)
      .leftJoin(proposalVersions, eq(proposalVersions.id, proposalOptions.appliedVersionId))
      .where(and(eq(proposalOptions.proposalId, id), isNull(proposalOptions.archivedAt)))
      .orderBy(asc(proposalOptions.createdAt), asc(proposalOptions.id)),
    nextVersionNumber(db, id),
  ]);
  const baseline = current && optionTotals(current.lines, current.guestCount);
  const options = rows.map(({ option, appliedNumber }) => ({ option, appliedNumber, side: sideOf(option, lead) }));
  const shown = options.find(({ option }) => option.id === optionId) ?? options.at(0);
  return {
    proposalId: proposal.id,
    title: proposal.title,
    lead: { id: lead.id, name: lead.title, guestCount: lead.guestCount },
    closed,
    applyRefusal,
    current: current && baseline && { versionId: current.versionId, number: current.number, guestCount: current.guestCount, ...baseline },
    nextVersion,
    options: options.map(({ option, appliedNumber, side }) => {
      const totals = optionTotals(side.lines, side.guestCount);
      return {
        id: option.id,
        name: option.name,
        guestCount: side.guestCount,
        revision: option.revision,
        ...totals,
        changeCents: baseline && totals.totalCents - baseline.totalCents,
        applied: option.appliedVersionId && appliedNumber !== null
          ? { versionId: option.appliedVersionId, number: appliedNumber, unchanged: option.appliedRevision === option.revision }
          : null,
        createdAt: option.createdAt.toISOString(),
        updatedAt: option.updatedAt.toISOString(),
      };
    }),
    comparison: current && shown ? compareOption(shown.option.id, current, shown.side) : null,
  };
}

// The editor of one option: the current version's document with the option's lines.
export async function getOptionEditor(db: Db, actor: Actor, env: Partial<Bindings>, id: string, optionId: string): Promise<ProposalOptionEditor> {
  const { lead, closed } = await opened(db, actor, id);
  const row = await optionOf(db, id, optionId);
  const context = await getStructuredProposal(db, actor, env, id);
  const { lines, guestCount } = sideOf(row, lead);
  return {
    ...context,
    document: documentWithOption(context.document, lines),
    guestCount,
    values: withGuests(context.values, guestCount),
    optionId: row.id,
    name: row.name,
    revision: row.revision,
    closed,
  };
}
const withGuests = (values: Record<string, string>, guestCount: number | null) => ({ ...values, guestCount: guestCount === null ? "" : String(guestCount) });

// --- Changing --------------------------------------------------------------------

// An option as the history keeps it.
const snapshotOf = (row: OptionRow, lead: ProposalLead) => {
  const { lines, guestCount } = sideOf(row, lead);
  return {
    proposalId: row.proposalId, name: row.name, guestCount, revision: row.revision, totalCents: optionTotals(lines, guestCount).totalCents,
    appliedVersionId: row.appliedVersionId, archivedAt: row.archivedAt?.toISOString() ?? null,
  };
};

export async function createOption(db: Db, actor: Actor, id: string, input: z.output<typeof proposalOptionCreateSchema>): Promise<ProposalOptions> {
  const optionId = await db.transaction(async (tx) => {
    const { lead, current } = await openForChange(tx, actor, id);
    const [{ had }] = await tx.select({ had: count() }).from(proposalOptions).where(and(eq(proposalOptions.proposalId, id), isNull(proposalOptions.archivedAt)));
    if (had >= MAX_OPTIONS) throw new ApiError(409, "OPTION_LIMIT", `A proposal has ${MAX_OPTIONS} options at most. Delete one first.`);
    const source = input.from ? await optionOf(tx, id, input.from) : current;
    const [row] = await tx.insert(proposalOptions)
      .values({ proposalId: id, name: input.name, lines: source.lines, guestCount: source.guestCount, createdBy: actor.userId, updatedBy: actor.userId })
      .returning();
    await writeAudit(tx, actor, { entityType: "proposal_option", entityId: row.id, action: "create", before: null, after: snapshotOf(row, lead) });
    return row.id;
  });
  return getProposalOptions(db, actor, id, optionId);
}

// One change of an option's row, in a transaction that holds its proposal, so two
// people's changes follow each other. `change` answers the new values, or null
// when there is nothing to write.
async function changeOption(
  db: Db, actor: Actor, id: string, optionId: string, change: (row: OptionRow) => Partial<typeof proposalOptions.$inferInsert> | null,
  action: "update" | "archive" | "restore" = "update",
) {
  await db.transaction(async (tx) => {
    const { lead } = await openForChange(tx, actor, id);
    const row = await optionOf(tx, id, optionId, action === "restore");
    const values = change(row);
    if (!values) return;
    const [after] = await tx.update(proposalOptions).set({ ...values, updatedBy: actor.userId }).where(eq(proposalOptions.id, optionId)).returning();
    await writeAudit(tx, actor, { entityType: "proposal_option", entityId: optionId, action, before: snapshotOf(row, lead), after: snapshotOf(after, lead) });
  });
  return getProposalOptions(db, actor, id, optionId);
}

export const renameOption = (db: Db, actor: Actor, id: string, optionId: string, name: string) => changeOption(db, actor, id, optionId, () => ({ name }));
export const setOptionArchived = (db: Db, actor: Actor, id: string, optionId: string, archived: boolean) =>
  changeOption(db, actor, id, optionId, () => ({ archivedAt: archived ? new Date() : null }), archived ? "archive" : "restore");

const changedSince = () => new ApiError(409, STALE_CODE, "This option changed since you opened it. Load the current version and make your changes again.");

// Saves an option's lines and guest count. A save that changes neither leaves the
// option as it was, so one that was applied stays applied.
export async function saveOption(db: Db, actor: Actor, id: string, optionId: string, input: ProposalOptionSave): Promise<ProposalOptions> {
  const { current, closed } = await opened(db, actor, id);
  const before = await optionOf(db, id, optionId);
  if (closed || !current) throw refused(closed);
  await checkLines(db, actor, input.lines, [current.lines, before.lines]);
  return changeOption(db, actor, id, optionId, (row) => {
    if (row.revision !== input.revision) throw changedSince();
    const same = row.guestCount === input.guestCount && sorted(optionLinesSchema.parse(row.lines)) === sorted(input.lines);
    return same ? null : { lines: input.lines, guestCount: input.guestCount, revision: row.revision + 1 };
  });
}

// What an option's lines name can be chosen, by the same rules as a version's.
async function checkLines(db: DbLike, actor: Actor, lines: OptionLines, had: OptionLines[]) {
  await checkDocumentLines(db, actor, lines, had.flatMap((one) => one.catering.packages ?? []));
  if (lines.eventDrinks) await checkEventDrinks(db, emptyValue, lines.eventDrinks);
}

// --- Applying --------------------------------------------------------------------

// The version an option is already made into, while the option is still as it was then.
async function versionOf(db: DbLike, row: OptionRow): Promise<AppliedOption | null> {
  if (!row.appliedVersionId || row.appliedRevision !== row.revision) return null;
  const [version] = await db.select({ number: proposalVersions.number }).from(proposalVersions).where(eq(proposalVersions.id, row.appliedVersionId));
  return version?.number ? { versionId: row.appliedVersionId, number: version.number, created: false } : null;
}

// Makes the option a new version of its proposal: the current version with the
// option's lines and charges, for its guests. Nothing is sent, and the versions
// before it stay. Asked again, or by two people at once, it answers the version the
// unchanged option already is. The PDF is drawn first, so that the version and
// everything it changes are written together, or nothing is.
export async function applyOption(
  db: Db, actor: Actor, env: Partial<Bindings>, id: string, optionId: string, input: ProposalOptionApply,
): Promise<AppliedOption> {
  const { proposal, lead, current, applyRefusal } = await opened(db, actor, id);
  const row = await optionOf(db, id, optionId);
  const confirmed = (now: OptionRow) => { if (now.revision !== input.revision) throw changedSince(); };
  confirmed(row);
  const already = await versionOf(db, row);
  if (already) return already;
  if (applyRefusal || !current) throw refused(applyRefusal);
  const { lines, guestCount } = sideOf(row, lead);
  await checkLines(db, actor, lines, [lines]);

  const facts = await leadFacts(db, actor, proposal.leadId);
  const values = withGuests(facts.values, guestCount);
  const team = proposal.sentAt ? current.document.team : await liveTeam(db, current.document.team);
  const document = { ...documentWithOption({ ...current.document, team }, lines), values, ownParts: [] };
  const versionId = crypto.randomUUID();
  const key = fileKey(id, versionId, "pdf");
  const drawn = await storedPdf(db, env, key, { ...facts, values, guestCount }, current.template, document);
  // A PDF no version took.
  const discard = () => env.FILES?.delete([key]).catch(() => undefined);
  try {
    const applied = await db.transaction(async (tx) => {
      const now = await opened(tx, actor, id, true);
      const option = await optionOf(tx, id, optionId);
      confirmed(option);
      const made = await versionOf(tx, option);
      if (made) return made;
      if (now.applyRefusal) throw refused(now.applyRefusal);
      // An option without a guest count of its own has the lead's, which can change while the PDF is drawn.
      if (sideOf(option, now.lead).guestCount !== guestCount)
        throw new ApiError(409, STALE_CODE, "The lead's guest count changed, so this option's total did too. Look at the change again before you apply it.");
      if (now.proposal.currentVersionId !== input.versionId || current.versionId !== input.versionId)
        throw new ApiError(409, STALE_CODE, "This proposal has a newer version now, so the option compares with that one. Look at the change again before you apply it.");
      await setGuests(tx, actor, now.lead, guestCount);
      const number = await nextVersionNumber(tx, id);
      const by = { createdBy: actor.userId, updatedBy: actor.userId };
      const [version] = await tx.insert(proposalVersions).values({
        id: versionId, proposalId: id, number, status: "ready", completedAt: new Date(), docx: null,
        pdf: { ...drawn, fileName: generatedFileName(facts.title ?? "", `Proposal v${number}`, PDF_TYPE) },
        document, templateVersionId: document.templateVersionId, pricing: structuredPricing(document, lines.adjustments, guestCount), ...by,
      }).returning();
      await makeCurrentVersion(tx, actor, now.proposal, version, number);
      const [after] = await tx.update(proposalOptions)
        .set({ appliedVersionId: versionId, appliedRevision: option.revision, appliedAt: new Date(), updatedBy: actor.userId })
        .where(eq(proposalOptions.id, optionId)).returning();
      await writeAudit(tx, actor, { entityType: "proposal_option", entityId: optionId, action: "update", before: snapshotOf(option, now.lead), after: snapshotOf(after, now.lead) });
      return { versionId, number, created: true };
    });
    if (!applied.created) await discard();
    return applied;
  } catch (error) {
    await discard();
    throw error;
  }
}

// A proposal's guest count is its lead's, so the version's goes there too.
async function setGuests(tx: DbLike, actor: Actor, lead: ProposalLead, guestCount: number | null) {
  if (guestCount === lead.guestCount) return;
  if (await leadAccess(tx, actor, lead.id) !== "change")
    throw new ApiError(403, "FORBIDDEN", "This option has another guest count than the lead, and you can't change the lead.");
  const before = await leadSnapshot(tx, lead.id);
  await tx.update(leads).set({ guestCount, updatedBy: actor.userId }).where(eq(leads.id, lead.id));
  await auditLead(tx, actor, lead.id, before);
  await emitDomainEvent(tx, { name: "lead.updated", entityId: lead.id, data: { reason: "Synced from proposal" } });
}
