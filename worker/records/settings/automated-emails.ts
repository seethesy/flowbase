import { and, eq, isNull } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import {
  automatedEmailSettingsSchema,
  automatedTemplateKeys,
  defaultAutomatedEmailSettings,
  inquirySourceOn,
  inquirySources,
  TEST_SUBJECT_PREFIX,
  type AutomatedEmails,
  type AutomatedEmailSettings,
  type AutomatedEmailsPatch,
  type ClientEmailKind,
  type TestEmailSent,
} from "../../../shared/client-emails";
import { bodyText, fillAutomatically, seededEmailTemplates } from "../../../shared/email-templates";
import { addLocalDays, businessToday, formatBusinessDate } from "../../../shared/time";
import { writeAudit } from "../../audit/log";
import type { Bindings } from "../../bindings";
import type { Db, DbLike } from "../../db/client";
import { emailTemplates, settings, users } from "../../db/schema";
import { ApiError, forbidden } from "../../hono";
import { EmailSendError, escapeHtml } from "../../notifications/email";
import { can } from "../../policy";
import { clientEmailProvider, clientEmailSetup, emailNotSetUp, senderHasName } from "../sales/client-email-setup";
import { validAddress } from "../sales/client-emails";
import { ensureSeededEmailTemplates } from "./email-templates";
import { getCachedSettings } from "./settings";

// Company settings › Templates › Automated emails: the switches for the emails
// the app sends to clients itself, the company template each one uses, and
// Send me a test. The switches are one settings row, read at the moment an
// email would go out; a source with no entry is off, so one added later starts
// off. Admins and Sales Managers (email_templates.manage) see and change them.

const SETTING_KEY = "automated_emails";
type Env = Partial<Bindings> | undefined;

export const mayManageAutomatedEmails = (actor: Actor) => can(actor, "email_templates.manage");

const parsed = (value: unknown): AutomatedEmailSettings => {
  const result = automatedEmailSettingsSchema.safeParse(value ?? {});
  return result.success ? result.data : defaultAutomatedEmailSettings;
};

export async function automatedEmailSettings(db: DbLike): Promise<AutomatedEmailSettings> {
  const [row] = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, SETTING_KEY));
  return parsed(row?.value);
}

// The company template an automatic email uses. One the company deleted before
// it was needed falls back to the wording it was first seeded with.
export async function automatedTemplate(db: DbLike, kind: ClientEmailKind) {
  await ensureSeededEmailTemplates(db);
  const key = automatedTemplateKeys[kind];
  const [row] = await db.select().from(emailTemplates).where(and(eq(emailTemplates.seedKey, key), isNull(emailTemplates.archivedAt)));
  if (row) return { id: row.id, name: row.name, subject: row.subject, body: bodyText(row.body) };
  const seed = seededEmailTemplates.find((one) => one.key === key)!;
  return { id: null, name: seed.name, subject: seed.subject, body: bodyText(seed.body) };
}

const view = async (db: DbLike, env: Env, stored: AutomatedEmailSettings): Promise<AutomatedEmails> => {
  const ref = async (kind: ClientEmailKind) => {
    const template = await automatedTemplate(db, kind);
    return template.id ? { id: template.id, name: template.name } : null;
  };
  return {
    setup: clientEmailSetup(env),
    inquiryReceived: {
      enabled: stored.inquiryReceived.enabled,
      template: await ref("inquiry_received"),
      sources: inquirySources.map((source) => ({ key: source.key, label: source.label, enabled: inquirySourceOn(stored, source.key) })),
    },
    proposalDelivery: { enabled: stored.proposalDelivery.enabled, template: await ref("proposal_sent") },
  };
};

export async function getAutomatedEmails(db: Db, env: Env, actor: Actor): Promise<AutomatedEmails> {
  if (!mayManageAutomatedEmails(actor)) throw forbidden();
  return view(db, env, await automatedEmailSettings(db));
}

// What the audit log keeps: one flat entry per switch.
const auditSnapshot = (stored: AutomatedEmailSettings) => ({
  key: SETTING_KEY,
  inquiryReceived: stored.inquiryReceived.enabled,
  proposalDelivery: stored.proposalDelivery.enabled,
  ...Object.fromEntries(inquirySources.map((source) => [`source.${source.key}`, inquirySourceOn(stored, source.key)])),
});

// Saves the switches named; the others stay as they are.
export async function saveAutomatedEmails(db: Db, env: Env, actor: Actor, patch: AutomatedEmailsPatch): Promise<AutomatedEmails> {
  if (!mayManageAutomatedEmails(actor)) throw forbidden();
  const unknown = Object.keys(patch.inquiryReceived?.sources ?? {}).find((key) => !inquirySources.some((source) => source.key === key));
  if (unknown) throw new ApiError(400, "INVALID_REQUEST", "Unknown inquiry source.");
  const saved = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(settings).where(eq(settings.key, SETTING_KEY)).for("update");
    const before = parsed(current?.value);
    const value: AutomatedEmailSettings = {
      inquiryReceived: {
        enabled: patch.inquiryReceived?.enabled ?? before.inquiryReceived.enabled,
        sources: { ...before.inquiryReceived.sources, ...patch.inquiryReceived?.sources },
      },
      proposalDelivery: { enabled: patch.proposalDelivery?.enabled ?? before.proposalDelivery.enabled },
    };
    const [row] = current
      ? await tx.update(settings).set({ value, updatedBy: actor.userId }).where(eq(settings.id, current.id)).returning()
      : await tx.insert(settings).values({ key: SETTING_KEY, value, createdBy: actor.userId, updatedBy: actor.userId }).returning();
    await writeAudit(tx, actor, {
      entityType: "setting", entityId: row.id, action: current ? "update" : "create",
      // Before the first save the switches were as shipped.
      before: auditSnapshot(before), after: auditSnapshot(value),
    });
    return value;
  });
  return view(db, env, saved);
}

// Send me a test: the template with sample values, to the signed-in person
// only. No row is kept on any record.
export async function sendTestEmail(db: Db, env: Env, actor: Actor, kind: ClientEmailKind): Promise<TestEmailSent> {
  if (!mayManageAutomatedEmails(actor)) throw forbidden();
  const provider = clientEmailProvider(env);
  if (!provider) throw emailNotSetUp();
  const [you] = await db.select({ name: users.name, email: users.email, mobile: users.mobile, title: users.proposalTitle })
    .from(users).where(eq(users.id, actor.userId));
  const to = validAddress(you?.email);
  if (!to) throw new ApiError(409, "EMAIL_REQUIRED", "Your profile has no email address to send the test to.");
  const template = await automatedTemplate(db, kind);
  const company = (await getCachedSettings(db)).company.name;
  const sample = {
    client_first_name: "Maya", client_name: "Maya Ortiz", event_name: "Ortiz wedding", event_type: "your event (Wedding)",
    event_date: formatBusinessDate(addLocalDays(businessToday(), 90)), event_time: "5:00 PM", venue: "The Garden Room", guest_count: "120",
    salesperson_name: you?.name ?? "", salesperson_email: you?.email ?? "", salesperson_phone: you?.mobile ?? "",
    your_name: you?.name ?? "", your_email: you?.email ?? "", your_phone: you?.mobile ?? "", your_title: you?.title ?? "",
    company_name: company, proposal_link: "",
  };
  const note = `This is a test of "${template.name}" with sample values. No client received it.`;
  const text = `${note}\n\n${fillAutomatically(template.body, sample)}`;
  try {
    await provider.send({
      to,
      subject: `${TEST_SUBJECT_PREFIX}${fillAutomatically(template.subject, sample)}`,
      text,
      html: text.split(/\n{2,}/).map((part) => `<p>${escapeHtml(part).replaceAll("\n", "<br>")}</p>`).join(""),
      idempotencyKey: `client_email.test:${actor.userId}:${crypto.randomUUID()}`,
      ...(senderHasName(env) || !company ? {} : { fromName: company }),
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: "client_email_test_failed", ...(error instanceof EmailSendError ? { status: error.status } : {}),
      message: error instanceof Error ? error.message.slice(0, 300) : String(error),
    }));
    throw new ApiError(502, "EMAIL_FAILED", "The email service did not take the test. Check the setup and try again.");
  }
  return { to };
}
