import { eq } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import type { BeoTemplate, BeoTemplateChoices } from "../../../shared/document-template";
import { placedPictures } from "../../../shared/rich-text";
import { pictureUrls } from "../../attachments/records";
import type { Bindings } from "../../bindings";
import type { Db } from "../../db/client";
import { events } from "../../db/schema";
import { forbidden, notFound } from "../../hono";
import { can } from "../../policy";
import { findVisibleEvent } from "../events/events";
import { companyTemplate, companyTemplates, newBeoTemplate } from "../settings/live-templates";

// The templates an event's BEO can have, for whoever may change it: New BEO starts
// from one, and the editor changes to another (shared/beo-template-switch.ts), kept
// with its Save.

export async function beoTemplateChoices(db: Db, actor: Actor, eventId: string): Promise<BeoTemplateChoices> {
  if (!can(actor, "events.write")) throw forbidden();
  await findVisibleEvent(db, actor, eventId);
  const [event] = await db.select({ eventType: events.eventType }).from(events).where(eq(events.id, eventId));
  return { templates: await companyTemplates(db, "beo"), startsFrom: (await newBeoTemplate(db, event?.eventType ?? ""))?.templateId ?? null };
}

export async function beoTemplate(db: Db, actor: Actor, env: Partial<Bindings>, eventId: string, templateId: string): Promise<BeoTemplate> {
  if (!can(actor, "events.write")) throw forbidden();
  await findVisibleEvent(db, actor, eventId);
  const template = await companyTemplate(db, "beo", templateId);
  if (!template) throw notFound("Template");
  const { logo, watermark } = template.content.style;
  return { template, pictures: await pictureUrls(db, actor, env, [...[logo, watermark].flatMap((one) => (one ? [one.attachmentId] : [])), ...placedPictures(template.content)]) };
}
