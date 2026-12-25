import { and, asc, eq, inArray, isNull, max, or, sql, type SQL } from "drizzle-orm";
import { roleKeyOf, type Actor } from "../../../shared/access";
import { can } from "../../policy";
import {
  guidePages,
  mayReadGuide,
  type Guide,
  type GuideSummary,
  type guideInputSchema,
  type guideUpdateSchema,
} from "../../../shared/help-guides";
import type { z } from "zod";
import type { Bindings } from "../../bindings";
import type { Db, DbLike } from "../../db/client";
import { helpGuides, users } from "../../db/schema";
import { ApiError, notFound } from "../../hono";
import { pictureUrls } from "../../attachments/records";

// Help guides. Routes guard writes with help.manage (Admins);
// mayReadGuide decides who reads one (role list + the page's own permission).
type Row = typeof helpGuides.$inferSelect;
type Input = z.output<typeof guideInputSchema>;
type Update = z.output<typeof guideUpdateSchema>;

const editorName = sql<string | null>`nullif(coalesce(nullif(${users.name}, ''), ${users.email}), '')`;

const summary = (row: Row, updatedBy: string | null = null): GuideSummary => ({
  id: row.id,
  title: row.title,
  area: row.area,
  path: row.path,
  roles: row.roles,
  published: row.published,
  sortOrder: row.sortOrder,
  stepCount: row.steps.length,
  version: row.version,
  updatedAt: row.updatedAt.toISOString(),
  updatedBy,
});

async function rowsWithEditor(db: DbLike, where: ReturnType<typeof and>) {
  return db.select({ guide: helpGuides, editor: editorName }).from(helpGuides)
    .leftJoin(users, eq(users.id, helpGuides.updatedBy))
    .where(where)
    .orderBy(asc(helpGuides.sortOrder), asc(helpGuides.title));
}

// The Help list: published guides the viewer may read, in the Admins' order.
// `all` (Manage guides, Admins only; the route checks help.manage) adds drafts.
export async function listGuides(db: DbLike, actor: Actor, options: { all?: boolean } = {}) {
  const rows = await rowsWithEditor(db, and(isNull(helpGuides.archivedAt),
    options.all ? undefined : eq(helpGuides.published, true)));
  return rows.filter((row) => mayReadGuide(actor, row.guide))
    .map((row) => summary(row.guide, row.editor));
}

async function findGuide(db: DbLike, id: string) {
  const [row] = await rowsWithEditor(db, and(eq(helpGuides.id, id), isNull(helpGuides.archivedAt)));
  if (!row) throw notFound("Guide");
  return row;
}

// One guide with its steps in order; a guide the viewer may not read is a 404.
export async function getGuide(db: DbLike, actor: Actor, env: Partial<Bindings>, id: string, now = new Date()): Promise<Guide> {
  const { guide, editor } = await findGuide(db, id);
  if (!mayReadGuide(actor, guide)) throw notFound("Guide");
  const ids = guide.steps.flatMap((step) => (step.screenshotId ? [step.screenshotId] : []));
  const urls = await pictureUrls(db, actor, env, ids, now);
  return {
    ...summary(guide, editor),
    steps: guide.steps.map((step) => ({
      ...step,
      screenshotUrl: step.screenshotId ? urls[step.screenshotId] ?? null : null,
    })),
  };
}

// In a query on `help_guides`: the guides this person may read, mayReadGuide as
// a condition. A guide's screenshots follow it.
export function readableGuides(actor: Actor): SQL | undefined {
  if (can(actor, "help.manage")) return undefined;
  const roles = [...new Set([roleKeyOf(actor), actor.role])];
  // The longest page address that matches decides, as guidePagePermission does.
  const pages = guidePages.map(([path, action]) =>
    sql`when ${helpGuides.path} = ${path} or starts_with(${helpGuides.path}, ${`${path}/`}) then ${can(actor, action) ? sql`true` : sql`false`}`);
  return and(
    eq(helpGuides.published, true),
    or(sql`${helpGuides.roles} = '[]'::jsonb`, ...roles.map((role) => sql`${helpGuides.roles} @> ${JSON.stringify([role])}::jsonb`)),
    sql`case ${sql.join(pages, sql` `)} else true end`,
  );
}

const fields = (input: Input) => ({
  title: input.title,
  area: input.area,
  path: input.path,
  roles: [...new Set(input.roles)],
  published: input.published,
  steps: input.steps,
});

export async function createGuide(db: Db, actor: Actor, env: Partial<Bindings>, input: Input) {
  const id = await db.transaction(async (tx) => {
    // A new guide goes to the end of the list.
    const [last] = await tx.select({ value: max(helpGuides.sortOrder) }).from(helpGuides)
      .where(isNull(helpGuides.archivedAt));
    const [row] = await tx.insert(helpGuides).values({
      ...fields(input),
      sortOrder: (last?.value ?? -1) + 1,
      createdBy: actor.userId,
      updatedBy: actor.userId,
    }).returning({ id: helpGuides.id });
    return row.id;
  });
  return getGuide(db, actor, env, id);
}

export async function updateGuide(db: Db, actor: Actor, env: Partial<Bindings>, id: string, input: Update) {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(helpGuides)
      .where(and(eq(helpGuides.id, id), isNull(helpGuides.archivedAt))).for("update");
    if (!row) throw notFound("Guide");
    if (row.version !== input.version)
      throw new ApiError(409, "STALE", "This guide changed since you opened it. Reload and try again.");
    await tx.update(helpGuides).set({ ...fields(input), version: row.version + 1, updatedBy: actor.userId })
      .where(eq(helpGuides.id, id));
  });
  return getGuide(db, actor, env, id);
}

// Manage guides' drag reorder: the ids in their new order; guides left out keep
// their place after them.
export async function reorderGuides(db: Db, actor: Actor, ids: string[]) {
  await db.transaction(async (tx) => {
    const rows = await tx.select({ id: helpGuides.id }).from(helpGuides)
      .where(and(isNull(helpGuides.archivedAt), inArray(helpGuides.id, ids)));
    if (rows.length !== new Set(ids).size) throw notFound("Guide");
    for (const [sortOrder, id] of [...new Set(ids)].entries())
      await tx.update(helpGuides).set({ sortOrder, updatedBy: actor.userId }).where(eq(helpGuides.id, id));
  });
  return listGuides(db, actor, { all: true });
}

export async function setGuideArchived(db: Db, actor: Actor, id: string, archived: boolean) {
  const [row] = await db.update(helpGuides)
    .set({ archivedAt: archived ? new Date() : null, updatedBy: actor.userId })
    .where(and(eq(helpGuides.id, id), archived ? isNull(helpGuides.archivedAt) : sql`${helpGuides.archivedAt} is not null`))
    .returning({ id: helpGuides.id });
  if (!row) throw notFound("Guide");
  return { id: row.id, archived };
}
