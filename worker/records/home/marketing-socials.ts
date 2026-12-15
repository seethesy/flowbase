import { eq } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import {
  emptySocialLinks,
  savedLinkCount,
  socialLinksInputSchema,
  type SocialLinks,
  type SocialLinksInput,
} from "../../../shared/marketing";
import { navTabKey, type NavHidden } from "../../../shared/nav-visibility";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { settings, users } from "../../db/schema";
import { loadNavHidden, writeNavHidden } from "../settings/nav-visibility";

// Marketing › Socials: the business's social channel links, stored
// once company-wide as the `socials` settings row. Everyone with
// marketing.read reads them; marketing.write saves them (the route checks).

const SOCIALS_TAB = navTabKey("marketing", "socials");

// A stored value the schema no longer accepts reads as no links.
const parseLinks = (value: unknown): SocialLinksInput => {
  const parsed = socialLinksInputSchema.safeParse(value);
  return parsed.success ? parsed.data : emptySocialLinks();
};

// The audit snapshot: one field per channel, added channels as one line each.
const snapshot = (value: SocialLinksInput) => ({
  key: "socials",
  ...value.links,
  custom: value.custom.map((channel) => `${channel.name}: ${channel.url}`).join("\n"),
});

export async function getSocialLinks(db: DbLike): Promise<SocialLinks> {
  const [row] = await db
    .select({ value: settings.value, updatedAt: settings.updatedAt, updatedByName: users.name })
    .from(settings)
    .leftJoin(users, eq(users.id, settings.updatedBy))
    .where(eq(settings.key, "socials"));
  return {
    ...parseLinks(row?.value),
    updatedAt: row ? row.updatedAt.toISOString() : null,
    updatedByName: row?.updatedByName ?? null,
  };
}

// Saves every link at once, audited as a setting. Socials starts hidden for
// every role because it held nothing; the save that adds its first
// link takes it off every role's hidden list, and the answer carries the new
// lists so the browser shows the tab at once.
export async function saveSocialLinks(db: Db, actor: Actor, input: SocialLinksInput): Promise<SocialLinks> {
  const navHidden = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(settings).where(eq(settings.key, "socials")).for("update");
    const before = parseLinks(current?.value);
    const [row] = current
      ? await tx.update(settings).set({ value: input, updatedBy: actor.userId }).where(eq(settings.id, current.id)).returning()
      : await tx.insert(settings).values({ key: "socials", value: input, createdBy: actor.userId, updatedBy: actor.userId }).returning();
    await writeAudit(tx, actor, {
      entityType: "setting",
      entityId: row.id,
      action: current ? "update" : "create",
      before: current ? snapshot(before) : null,
      after: snapshot(input),
    });
    if (savedLinkCount(before) > 0 || savedLinkCount(input) === 0) return undefined;
    const hidden = await loadNavHidden(tx);
    if (!Object.values(hidden).some((keys) => keys.includes(SOCIALS_TAB))) return undefined;
    const next = Object.fromEntries(
      Object.entries(hidden).map(([role, keys]) => [role, keys.filter((key) => key !== SOCIALS_TAB)]),
    ) as NavHidden;
    return writeNavHidden(tx, actor, next);
  });
  const saved = await getSocialLinks(db);
  return navHidden ? { ...saved, navHidden } : saved;
}
