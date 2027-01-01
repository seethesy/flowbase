import type { JSONContent } from "@tiptap/core";
import { z } from "zod";
import { id, text, timestamp } from "./schema-primitives";
import { sopContentSchema } from "./sops";

// Email templates: emails people write again and again, with fill-in
// fields. Salespeople email clients from an event or lead (Clients templates);
// Marketing emails influencers (Influencers templates). Drafting fills the
// fields, then opens Gmail's compose window or copies the text: nothing is
// sent from the app yet.

export const emailAudiences = ["clients", "influencers"] as const;
export const emailAudienceSchema = z.enum(emailAudiences);
export type EmailAudience = z.infer<typeof emailAudienceSchema>;
export const emailAudienceLabels: Record<EmailAudience, string> = { clients: "Clients", influencers: "Influencers" };

// Fill-in fields, written {{key}} in a subject or body. Salesperson fields are
// the event's salesperson; Your fields are whoever is signed in and drafting.
export const yourEmailFields = ["your_name", "your_email", "your_phone", "your_title"] as const;
export const clientEmailFields = [
  "client_first_name", "client_name", "event_name", "event_type", "event_date", "event_time", "venue", "guest_count",
  "salesperson_name", "salesperson_email", "salesperson_phone", ...yourEmailFields, "company_name", "proposal_link",
] as const;
export const influencerEmailFields = [
  "influencer_name", "influencer_handle", "event_name", "event_date", "venue", ...yourEmailFields, "company_name",
] as const;
// Fields no longer in the Insert field menu that saved templates may still
// hold, and the field each now fills from: Sender name was always the person
// drafting, so it is Your name.
export const emailFieldAliases = { sender_name: "your_name" } as const;
export type EmailField = (typeof clientEmailFields)[number] | (typeof influencerEmailFields)[number] | keyof typeof emailFieldAliases;
export const emailFieldLabels: Record<EmailField, string> = {
  client_first_name: "Client First Name",
  client_name: "Client Name",
  event_name: "Event Name",
  event_type: "Event Type",
  event_date: "Event Date",
  event_time: "Event Time",
  venue: "Venue",
  guest_count: "Guest Count",
  salesperson_name: "Salesperson Name",
  salesperson_email: "Salesperson Email",
  salesperson_phone: "Salesperson Phone",
  your_name: "Your Name",
  your_email: "Your Email",
  your_phone: "Your Phone",
  your_title: "Your Title",
  company_name: "Company Name",
  proposal_link: "Proposal Link",
  influencer_name: "Influencer Name",
  influencer_handle: "Influencer Handle",
  sender_name: "Your Name",
};
export const emailFieldsFor = (audience: EmailAudience): readonly EmailField[] =>
  audience === "clients" ? clientEmailFields : influencerEmailFields;
export const fieldToken = (field: EmailField) => `{{${field}}}`;

export const emailBodySchema = sopContentSchema;
export const emailTemplateInputSchema = z.object({
  name: text(120).min(1, "Enter a name."),
  audience: emailAudienceSchema,
  subject: text(300).default(""),
  body: emailBodySchema,
  // true: a company template, for everyone who drafts that audience's emails
  // (kept by its managers); false: the owner's personal template.
  shared: z.boolean().default(true),
});
export type EmailTemplateInput = z.input<typeof emailTemplateInputSchema>;
export const emailTemplateGroups = ["mine", "company", "others"] as const;
export const emailTemplateGroupSchema = z.enum(emailTemplateGroups);
export type EmailTemplateGroup = z.infer<typeof emailTemplateGroupSchema>;
export const emailTemplateSchema = z.object({
  id,
  name: z.string(),
  audience: emailAudienceSchema,
  subject: z.string(),
  body: emailBodySchema,
  shared: z.boolean(),
  ownerId: id.nullable(),
  ownerName: z.string().nullable(),
  // Where the viewer sees it: their own personal templates, the company's, or
  // (the Admin only) someone else's personal one.
  group: emailTemplateGroupSchema,
  // Whether the viewer may edit or delete it.
  canEdit: z.boolean(),
  updatedAt: timestamp,
});
export type EmailTemplate = z.infer<typeof emailTemplateSchema>;

// What an event (GET /api/email-templates/fill?eventId=), a lead (?leadId=) or
// an influencer (?influencerId=) fills in: the recipient's email when the viewer
// may see contact details, and each field's value, "" when there is none.
export const emailFillSchema = z.object({
  to: z.string(),
  values: z.record(z.string(), z.string()),
});
export type EmailFill = z.infer<typeof emailFillSchema>;

// POST /api/email-templates/<id>/used: the event's or lead's communication log,
// or the influencer's activity, notes the draft. One of the three.
export const emailUsedSchema = z.union([
  z.object({ eventId: id }),
  z.object({ leadId: id }),
  z.object({ influencerId: id }),
]);
export type EmailUsed = z.infer<typeof emailUsedSchema>;
// POST /api/email-templates/used: the same note for an email written without a
// template, with its subject, which may be blank. A long one is cut.
const draftedSubject = z.string().default("").transform((value) => value.trim().slice(0, 300));
export const emailDraftedSchema = z.union([
  z.object({ eventId: id, subject: draftedSubject }),
  z.object({ leadId: id, subject: draftedSubject }),
  z.object({ influencerId: id, subject: draftedSubject }),
]);
export const emailDraftedSummary = (subject: string) => (subject ? `Email drafted: ${subject}` : "Email drafted");
// Where an email is drafted from: an event or a lead (Clients templates) or an
// influencer (Influencers templates).
export type EmailTarget =
  | { eventId: string; leadId?: undefined; influencerId?: undefined }
  | { leadId: string; eventId?: undefined; influencerId?: undefined }
  | { influencerId: string; eventId?: undefined; leadId?: undefined };
export const emailAudienceOf = (target: EmailTarget): EmailAudience => (target.influencerId ? "influencers" : "clients");

// ---- Filling ------------------------------------------------------------------

const tokenPattern = /\{\{\s*([a-z_]+)\s*\}\}/g;

// A field with no value stays visible as "[Event date]", so the preview can
// highlight it and the person can type the value in.
export const missingField = (field: string) => `[${emailFieldLabels[field as EmailField] ?? field}]`;

export function fillText(source: string, values: Record<string, string>): string {
  return source.replace(tokenPattern, (_whole, key: string) => {
    const alias = emailFieldAliases[key as keyof typeof emailFieldAliases];
    const value = (values[key] ?? (alias && values[alias]))?.trim();
    return value ? value : missingField(key);
  });
}

// The missing-field markers ("[Event date]") a filled text still holds.
export function missingFields(filled: string): string[] {
  const labels = new Set(Object.values(emailFieldLabels));
  return [...filled.matchAll(/\[([^\]\n]+)\]/g)].map((match) => match[1]).filter((label) => labels.has(label));
}

// Splits filled text into plain runs and missing-field markers, for the preview.
export function previewParts(filled: string): { text: string; missing: boolean }[] {
  const labels = new Set(Object.values(emailFieldLabels));
  const parts: { text: string; missing: boolean }[] = [];
  let last = 0;
  for (const match of filled.matchAll(/\[([^\]\n]+)\]/g)) {
    if (!labels.has(match[1])) continue;
    if (match.index! > last) parts.push({ text: filled.slice(last, match.index), missing: false });
    parts.push({ text: match[0], missing: true });
    last = match.index! + match[0].length;
  }
  if (last < filled.length) parts.push({ text: filled.slice(last), missing: false });
  return parts;
}

// ---- Filling an automatic email ---------------------------------------------------

// An email nobody reads before it goes out can't show "[Event date]": a field
// with no value gets wording that reads well wherever a template puts it. A
// field with no wording here is left out.
const automaticWording: Partial<Record<EmailField, string>> = {
  client_first_name: "there",
  client_name: "there",
  event_name: "your event",
  event_type: "your event",
  event_date: "the date you have in mind",
  event_time: "the time you have in mind",
  venue: "your venue",
  salesperson_name: "a member of our team",
  your_name: "our team",
  company_name: "our team",
};

// Fills a subject or body with no person to check it: every field becomes its
// value or its safe wording, capitalised where it opens a sentence, and no
// token, marker or gap is left behind.
export function fillAutomatically(source: string, values: Record<string, string>): string {
  const filled = source.replace(tokenPattern, (_whole, key: string, offset: number) => {
    const alias = emailFieldAliases[key as keyof typeof emailFieldAliases];
    const value = (values[key] ?? (alias && values[alias]))?.trim();
    if (value) return value;
    const wording = automaticWording[(alias ?? key) as EmailField] ?? "";
    const before = source.slice(0, offset).replace(/[ \t]+$/, "");
    const opensSentence = before === "" || /[.!?\n]$/.test(before);
    return opensSentence ? wording.charAt(0).toUpperCase() + wording.slice(1) : wording;
  });
  return filled
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([,.;:!?])/g, "$1")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// The body as email text: paragraphs apart by a blank line, list items as
// "• " (numbered lists "1. "), and a link as "text (address)".
export function bodyText(doc: JSONContent | null | undefined): string {
  const inline = (node: JSONContent): string => {
    if (node.type === "hardBreak") return "\n";
    if (node.type === "text") {
      const value = node.text ?? "";
      const href = node.marks?.find((mark) => mark.type === "link")?.attrs?.href as string | undefined;
      return href && href !== value && `mailto:${value}` !== href ? `${value} (${href})` : value;
    }
    return (node.content ?? []).map(inline).join("");
  };
  const block = (node: JSONContent, depth = 0): string[] => {
    switch (node.type) {
      case "paragraph":
      case "heading":
        return [inline(node)];
      case "bulletList":
      case "taskList":
      case "orderedList":
        return (node.content ?? []).flatMap((item, index) => {
          const [first = "", ...rest] = (item.content ?? []).flatMap((child) => block(child, depth + 1));
          const bullet = node.type === "orderedList" ? `${index + 1}. ` : "• ";
          return [`${"  ".repeat(depth)}${bullet}${first}`, ...rest];
        });
      case undefined:
      default:
        return (node.content ?? []).flatMap((child) => block(child, depth));
    }
  };
  const blocks = (doc?.content ?? []).map((node) => block(node).join("\n"));
  return blocks.join("\n\n").replace(/\n{3,}/g, "\n\n").trim();
}

// ---- Gmail -------------------------------------------------------------------

// Gmail's compose window, with To, Subject and Body filled. Browsers and Gmail
// cut very long addresses, so a link over this length isn't offered: Copy instead.
export const GMAIL_URL_LIMIT = 8000;
export function gmailComposeUrl(draft: { to: string; subject: string; body: string }): string | null {
  const url = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(draft.to.trim())}&su=${encodeURIComponent(draft.subject)}&body=${encodeURIComponent(draft.body)}`;
  return url.length <= GMAIL_URL_LIMIT ? url : null;
}

// ---- Seeded templates ----------------------------------------------------------

// A paragraph; "\n" is a line break inside it.
const p = (line: string): JSONContent => ({
  type: "paragraph",
  content: line.split("\n").flatMap((part, index): JSONContent[] => [
    ...(index ? [{ type: "hardBreak" }] : []),
    ...(part ? [{ type: "text", text: part }] : []),
  ]),
});
const doc = (...content: JSONContent[]): JSONContent => ({ type: "doc", content });

export const seededEmailTemplates: { key: string; name: string; audience: EmailAudience; subject: string; body: JSONContent }[] = [
  {
    key: "follow-up-after-inquiry",
    name: "Follow-up after inquiry",
    audience: "clients",
    subject: "Your event with {{company_name}}",
    body: doc(
      p("Hi {{client_first_name}},"),
      p("Thank you for reaching out about {{event_name}} on {{event_date}}. We'd love to help make it a great day."),
      p("Do you have a few minutes this week to talk through your guest count, the venue and the menu you have in mind?"),
      p("Best,"),
      p("{{your_name}}\n{{company_name}}\n{{your_phone}}"),
    ),
  },
  {
    key: "proposal-sent",
    name: "Proposal sent",
    audience: "clients",
    subject: "Your proposal for {{event_name}}",
    body: doc(
      p("Hi {{client_first_name}},"),
      p("Your proposal for {{event_name}} on {{event_date}} is attached."),
      p("Have a look and let me know about any changes. I'm happy to walk you through it."),
      p("Best,"),
      p("{{your_name}}\n{{your_email}} · {{your_phone}}"),
    ),
  },
  // Sent by the app itself when a new inquiry arrives (Company Settings ›
  // Company › Templates › Automated Emails).
  {
    key: "inquiry-received",
    name: "We got your inquiry",
    audience: "clients",
    subject: "We got your inquiry",
    body: doc(
      p("Hi {{client_first_name}},"),
      p("Thank you for reaching out to {{company_name}}. We got your inquiry about {{event_type}} on {{event_date}}."),
      p("{{salesperson_name}} will be in touch with you shortly. If anything changes in the meantime, just reply to this email."),
      p("Best,"),
      p("{{company_name}}"),
    ),
  },
  {
    key: "deposit-reminder",
    name: "Deposit reminder",
    audience: "clients",
    subject: "Deposit for {{event_name}}",
    body: doc(
      p("Hi {{client_first_name}},"),
      p("A friendly reminder that the deposit for {{event_name}} on {{event_date}} holds your date with us."),
      p("Reply here with any questions about payment."),
      p("Thank you,"),
      p("{{your_name}}\n{{company_name}}"),
    ),
  },
  {
    key: "influencer-invitation",
    name: "Invitation to an event",
    audience: "influencers",
    subject: "You're invited: {{event_name}}",
    body: doc(
      p("Hi {{influencer_name}},"),
      p("We love what you share as {{influencer_handle}}, and we'd like to invite you to {{event_name}} on {{event_date}} at {{venue}}."),
      p("Let us know if you can make it and how many guests you'd bring."),
      p("Warmly,"),
      p("{{your_name}}\n{{company_name}}"),
    ),
  },
  {
    key: "influencer-thank-you",
    name: "Thank you and results",
    audience: "influencers",
    subject: "Thank you for coming to {{event_name}}",
    body: doc(
      p("Hi {{influencer_name}},"),
      p("Thank you for joining us at {{event_name}}. Your posts reached so many people, and we're grateful."),
      p("We'd love to work together again soon."),
      p("Warmly,"),
      p("{{your_name}}\n{{company_name}}"),
    ),
  },
];
