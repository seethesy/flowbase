import { budgetFrom, clean, emailFrom, firstNumber, phoneFrom } from "../sites/fields.ts";
import type { ReadLead } from "../types.ts";

// Turns a lead site's new-lead notification email into a lead. The lead
// sites email every new lead to the business mailbox, so reading those emails
// replaces signing in to each site. Only layouts seen in the real mailbox are
// parsed; anything else from a lead site is reported as unrecognized (by count, never
// by content) instead of becoming a guessed lead.

// One email as the Gmail reader hands it over: headers plus the plain-text body
// (or the HTML body turned into text when the email has no plain-text part).
export type NotificationEmail = {
  id: string;
  threadId: string;
  from: string;
  subject: string;
  // When Gmail received it, ISO 8601.
  receivedAt: string;
  text: string;
};

export type EmailLead = ReadLead & { site: string; source: string };

export type ParsedEmail =
  | { kind: "lead"; lead: EmailLead }
  // Account mail from a lead site (password resets, invitations): not a lead.
  | { kind: "ignored"; site: string }
  // From a lead site, but in a layout this parser does not know.
  | { kind: "unrecognized"; site: string }
  // Not from a lead site at all.
  | { kind: "other" };

type LeadSite = {
  site: string;
  source: string;
  // Sender domains that mark an email as this site's.
  domains: string[];
  // Domains a lead link may point at: the site's own, and the mail
  // tracking domain its notifications wrap links in.
  linkDomains: string[];
  // The label of the link that opens the lead on the site ("View / Respond").
  linkLabel: RegExp;
  parse?: (email: NotificationEmail, address: string) => ParsedEmail;
};

const MONTHS = [
  "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec",
];

const pad = (value: number) => String(value).padStart(2, "0");

const validDate = (year: number, month: number, day: number) => {
  const value = `${year}-${pad(month)}-${pad(day)}`;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
    ? value
    : null;
};

// "Saturday, June 12, 2027", "June 12th 2027", "Sat 6/12/2027" or "2027-06-12" as
// YYYY-MM-DD, read as written (no time zone shift).
export function emailDate(value: string): string | null {
  const text = clean(value);
  const iso = text.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (iso) return validDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const numeric = text.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
  if (numeric) return validDate(Number(numeric[3]), Number(numeric[1]), Number(numeric[2]));
  const named = text.match(/\b([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/i);
  if (named) {
    const month = MONTHS.indexOf(named[1].slice(0, 3).toLowerCase());
    if (month >= 0) return validDate(Number(named[3]), month + 1, Number(named[2]));
  }
  return null;
}

// The address inside a From header: `"Name" <a@b.c>` or `a@b.c`.
export function addressOf(from: string) {
  return (from.match(/<([^>]+)>/)?.[1] ?? from).trim().toLowerCase();
}

const hostMatches = (host: string, domain: string) =>
  host === domain || host.endsWith(`.${domain}`);

const domainMatches = (address: string, domain: string) =>
  hostMatches(address.split("@")[1] ?? "", domain);

// The link that opens the lead on its site, read from the body before
// the field parsers drop links. A link counts when the text just before it (same
// line or the line above, as plain-text bodies put it) matches the site's label
// and it points at the site or its mail-tracking domain. Tracking redirects are
// kept as given, never followed. Some sites still send http:// tracking links;
// those are kept as https:// (the only scheme stored). Anything else is ignored.
export function leadLinkFrom(text: string, site: Pick<LeadSite, "linkDomains" | "linkLabel">): string {
  const body = text.replace(/\r\n?/g, "\n");
  for (const match of body.matchAll(/\(?\s*(https?:\/\/[^\s()<>"]+)/gi)) {
    const index = match.index ?? 0;
    const lineStart = body.lastIndexOf("\n", index - 1);
    const previousStart = lineStart > 0 ? body.lastIndexOf("\n", lineStart - 1) : -1;
    const before = body.slice(previousStart + 1, index).replace(/https?:\/\/\S+/gi, "");
    if (!site.linkLabel.test(before)) continue;
    const link = safeLink(match[1], site.linkDomains);
    if (link) return link;
  }
  return "";
}

function safeLink(value: string, domains: string[]): string {
  let url: URL;
  try {
    url = new URL(value.replace(/[.,;:!?]+$/, ""));
  } catch {
    return "";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return "";
  if (url.username || url.password || url.port) return "";
  if (!domains.some((domain) => hostMatches(url.hostname.toLowerCase(), domain))) return "";
  url.protocol = "https:";
  return url.href.length <= 2000 ? url.href : "";
}

// Plain-text bodies carry tracking links as " ( https://… )" and phone links as
// "( tel:… )"; they are noise for field values.
const withoutLinks = (text: string) =>
  text.replace(/\(\s*(?:https?:|tel:|mailto:)[^)]*\)/gi, "").replace(/[ \t]+$/gm, "");

const lines = (text: string) => withoutLinks(text).replace(/\r\n?/g, "\n").split("\n");

// Blocks separated by blank lines, each as its trimmed non-empty lines.
const blocks = (text: string) =>
  withoutLinks(text)
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map((block) => block.split("\n").map((line) => line.trim()).filter(Boolean))
    .filter((block) => block.length > 0);

// Perfect Venue: "New Booking Request from <name>". The body has the client's
// message, then label blocks (Desired Date, Event Name, Estimated Group Size,
// Contact Information, Venue …). The reply address carries the request's own id.
function parsePerfectVenue(email: NotificationEmail, address: string): ParsedEmail {
  const site = "perfect_venue";
  const subjectName = email.subject.match(/new booking request from\s+(.+)$/i)?.[1];
  if (!subjectName) {
    return /reset password|invitation|confirm|welcome/i.test(email.subject)
      ? { kind: "ignored", site }
      : { kind: "unrecognized", site };
  }
  const fields = new Map<string, string[]>();
  for (const block of blocks(email.text)) {
    const [label, ...values] = block;
    if (values.length && label.length <= 40 && !/[.!?]$/.test(label))
      fields.set(label.toLowerCase(), values);
  }
  const field = (...labels: string[]) => {
    for (const label of labels) {
      const value = fields.get(label);
      if (value) return value;
    }
    return [];
  };
  const contact = field("contact information", "contact");
  if (!contact.length) return { kind: "unrecognized", site };

  // The message sits between the greeting line and the "- <name>" attribution.
  const all = lines(email.text).map((line) => line.trim());
  const start = all.findIndex((line) => /new booking request/i.test(line));
  const end = all.findIndex((line, index) => index > start && /^-\s+\S/.test(line));
  const message =
    start >= 0 && end > start ? clean(all.slice(start + 1, end).join(" ")) : "";

  const contactText = contact.join(" ");
  const sourceLeadId =
    address.split("@")[0].match(/([0-9a-f]{8,})$/i)?.[1] ?? `gmail-${email.id}`;
  const guestText = field("estimated group size", "group size", "guest count", "guests").join(" ");
  const budgetText = field("budget", "estimated budget").join(" ");
  return {
    kind: "lead",
    lead: {
      site,
      source: "Perfect Venue",
      sourceLeadId,
      receivedAt: email.receivedAt,
      purchased: true,
      name: clean(contact[0]) || clean(subjectName),
      email: emailFrom(contactText),
      phone: phoneFrom(contactText),
      eventDate: emailDate(field("desired date", "event date", "date").join(" ")),
      guestCount: guestText ? firstNumber(guestText) : null,
      eventName: clean(field("event name").join(" ")),
      eventType: clean(field("event type").join(" ")),
      budget: budgetFrom(budgetText),
      message,
      raw: {
        via: "email",
        gmailMessageId: email.id,
        desiredTime: clean(field("desired time", "start time", "time").join(" ")),
        budgetText: clean(budgetText),
      },
    },
  };
}

// The Knot / WeddingPro: "<name> sent you a new message" from the couple's relay
// address (…@member.theknot.com, stable per couple). The plain text has
// "New Message from <name> to …", the message, and a "Couple Info" block.
function parseWeddingPro(email: NotificationEmail, address: string): ParsedEmail {
  const site = "weddingpro";
  const all = lines(email.text).map((line) => line.trim());
  const header = all.findIndex((line) => /^new (?:message|lead|inquiry) from\s+.+\s+to\s+/i.test(line));
  if (header < 0 || !address.endsWith("@member.theknot.com")) {
    return { kind: "unrecognized", site };
  }
  const headerName = all[header].match(/^new (?:message|lead|inquiry) from\s+(.+?)\s+to\s+/i)?.[1];
  const isRule = (line: string) => /^[=-]{8,}$/.test(line);
  let from = header + 1;
  while (from < all.length && (isRule(all[from]) || !all[from])) from += 1;
  const stop = all.findIndex(
    (line, index) => index >= from && (/^reply:?$/i.test(line) || isRule(line)),
  );
  const message = clean(
    all
      .slice(from, stop > from ? stop : undefined)
      .join(" ")
      .replace(/<br\s*\/?>/gi, " "),
  );

  // "Key: value" lines after "Couple Info".
  const info = new Map<string, string>();
  const infoStart = all.findIndex((line) => /^couple info$/i.test(line));
  if (infoStart >= 0) {
    for (const line of all.slice(infoStart + 1)) {
      if (isRule(line)) break;
      const pair = line.match(/^([A-Za-z][A-Za-z ]{1,40}):\s*(.+)$/);
      if (pair) info.set(pair[1].toLowerCase(), clean(pair[2]));
    }
  }
  const guestText = info.get("guest count") ?? info.get("guests") ?? "";
  const budgetText = info.get("budget") ?? info.get("estimated budget") ?? "";
  const subjectName = clean(email.subject.replace(/sent you a new message.*$/i, "").replace(/^[^\p{L}]+/u, ""));
  return {
    kind: "lead",
    lead: {
      site,
      source: "WeddingPro",
      sourceLeadId: address.split("@")[0],
      receivedAt: email.receivedAt,
      purchased: true,
      name: clean(headerName) || subjectName,
      email: emailFrom(info.get("primary email") ?? "") || address,
      phone: phoneFrom(info.get("phone") ?? info.get("phone number") ?? ""),
      eventDate: emailDate(info.get("wedding date") ?? info.get("event date") ?? ""),
      guestCount: guestText ? firstNumber(guestText) : null,
      location: info.get("wedding location") ?? info.get("location") ?? "",
      eventType: "Wedding",
      budget: budgetFrom(budgetText),
      message,
      raw: { via: "email", gmailMessageId: email.id, gmailThreadId: email.threadId, budgetText },
    },
  };
}

// Bark and Eventective. No real sample of either site's new-lead
// email was available when these were written (these are best-guess
// parsers), so they read the fields both sites ask for on their lead pages in
// whichever of the two common plain-text shapes the email uses: "Label: value"
// lines, or a question line followed by its answer ("How many guests?" then
// "50 - 100"). An email whose subject names a lead but has none of those fields
// stays unrecognized; account and marketing mail is ignored.

// Field label patterns, tried in order against each label.
type FieldPatterns = {
  name: RegExp;
  email: RegExp;
  phone: RegExp;
  eventDate: RegExp;
  guests: RegExp;
  eventType: RegExp;
  location: RegExp;
  budget: RegExp;
  message: RegExp;
  leadId: RegExp;
};

const commonFields: FieldPatterns = {
  name: /^(?:customer|client|contact|full)?\s*name$|^contact$|^customer$|^client$/i,
  email: /^e-?mail(?: address)?$/i,
  phone: /^(?:phone|telephone|mobile|cell)(?: number)?$/i,
  eventDate: /\b(?:event date|date of (?:the |your )?event|when (?:is|will) (?:the|your) event|when do you need|date)\b/i,
  guests: /\b(?:how many (?:guests|people)|number of (?:guests|people|attendees)|guest count|guests|headcount|attendees)\b/i,
  eventType: /\b(?:kind of event|type of event|event type|what (?:type|kind) of (?:event|occasion)|occasion)\b/i,
  location: /\b(?:location|where (?:is|will) (?:the|your) event|venue|city|zip|postcode|address)\b/i,
  budget: /\bbudget\b/i,
  message: /\b(?:additional (?:details|information|info)|message|comments|notes|anything else|details)\b/i,
  leadId: /\b(?:lead|request|project|event|inquiry)\s*(?:id|#|number|code)\b|^(?:id|#)$/i,
};

// Lines that are never a field value: link words and footers.
const noise = /^(?:view|respond|reply|contact|see|open)\b.*$|unsubscribe|manage (?:preferences|notifications)|^©|all rights reserved/i;

// Label/value pairs from a plain-text body, in order.
export function labelledFields(text: string): [string, string][] {
  const pairs: [string, string][] = [];
  for (const block of blocks(text)) {
    for (let index = 0; index < block.length; index += 1) {
      const line = block[index];
      const colon = line.match(/^([^:]{2,60}?):\s*(.+)$/);
      if (colon && !/^https?$/i.test(colon[1])) {
        pairs.push([clean(colon[1]), clean(colon[2])]);
        continue;
      }
      // "Label:" or a question on its own line, answered on the lines below it
      // (until the next label or the end of the block).
      // A block's first line also counts as a label without punctuation
      // ("Additional details"), as long as it reads like one.
      const bare =
        line.match(/^(.{2,80}?)(?::|\?)$/) ??
        (index === 0 && block.length > 1 && line.length <= 40 && !/[.,!;]$/.test(line)
          ? [line, line]
          : null);
      if (bare && index + 1 < block.length) {
        const answer: string[] = [];
        while (
          index + 1 < block.length &&
          !/(?::|\?)$/.test(block[index + 1]) &&
          !/^[^:]{2,60}:\s*\S/.test(block[index + 1])
        ) {
          index += 1;
          if (!noise.test(block[index])) answer.push(block[index]);
        }
        if (answer.length) pairs.push([clean(bare[1]), clean(answer.join(" "))]);
      }
    }
  }
  return pairs;
}

type QuestionnaireSite = {
  site: string;
  source: string;
  // A subject that announces a new lead; its first group, when present, is the
  // client's name ("Jane D. is looking for a Caterer").
  leadSubject: RegExp[];
  // Account, billing and marketing mail: ignored.
  ignoreSubject: RegExp;
  // Where the site's lead id sits in its lead link, when the body has no id field.
  idFromLink: RegExp;
};

function parseQuestionnaire(config: QuestionnaireSite, email: NotificationEmail): ParsedEmail {
  const { site, source } = config;
  const subjectMatch = config.leadSubject
    .map((pattern) => email.subject.match(pattern))
    .find(Boolean);
  const pairs = labelledFields(email.text);
  const value = (pattern: RegExp, except?: RegExp) =>
    pairs.find(([label]) => pattern.test(label) && !(except && except.test(label)))?.[1] ?? "";

  const eventDateText = value(commonFields.eventDate, /\b(?:received|sent|posted|expires?)\b/i);
  const guestText = value(commonFields.guests);
  const eventType = value(commonFields.eventType);
  const recognized = [eventDateText, guestText, eventType].filter(Boolean).length;

  if (!subjectMatch) {
    // Not announced as a lead: account or marketing mail unless it carries the
    // lead fields, in which case it is a layout this parser does not know.
    if (config.ignoreSubject.test(email.subject) || recognized < 2) return { kind: "ignored", site };
    return { kind: "unrecognized", site };
  }
  if (recognized === 0) return { kind: "unrecognized", site };

  const link = leadLinkFrom(email.text, leadSites.find((entry) => entry.site === site)!);
  const idText = value(commonFields.leadId).match(/[A-Za-z0-9-]{3,}/)?.[0] ?? "";
  const sourceLeadId = idText || link.match(config.idFromLink)?.[1] || `gmail-${email.id}`;
  const contact = [value(commonFields.email), value(commonFields.phone)].join(" ");
  const emailAddress = emailFrom(contact);
  const phone = phoneFrom(contact);
  const budgetText = value(commonFields.budget);
  // Bark names the place in its opening line: "Sam is looking for a Caterer in
  // Exampletown, VA 00000."
  const opening = lines(email.text)
    .map((line) => line.trim().match(/\blooking for an?\s+.+?\s+in\s+(.+?)\.?$/i)?.[1])
    .find(Boolean);
  const location = value(commonFields.location, /\bvenue type\b/i) || opening || "";
  return {
    kind: "lead",
    lead: {
      site,
      source,
      sourceLeadId: sourceLeadId.slice(0, 200),
      receivedAt: email.receivedAt,
      purchased: Boolean(emailAddress || phone),
      name: clean(value(commonFields.name) || subjectMatch[1] || ""),
      email: emailAddress,
      phone,
      eventDate: emailDate(eventDateText),
      guestCount: guestText ? firstNumber(guestText) : null,
      location: clean(location).slice(0, 500),
      eventType: clean(eventType).slice(0, 100),
      budget: budgetFrom(budgetText),
      message: clean(value(commonFields.message)).slice(0, 10_000),
      raw: {
        via: "email",
        gmailMessageId: email.id,
        layout: "best-guess",
        guestText,
        budgetText,
        eventDateText,
      },
    },
  };
}

const barkEmail: QuestionnaireSite = {
  site: "bark",
  source: "Bark",
  leadSubject: [
    /^(?:re:\s*)?(.+?)\s+(?:is looking for|needs|wants|requested|is requesting)\b/i,
    /\bnew (?:lead|request|bark|customer)\b/i,
  ],
  ignoreSubject: /password|verify|verification|invoice|receipt|credits?|payment|welcome|newsletter|tips|offer|review|survey|account|profile/i,
  idFromLink: /(?:project[_-]?id=|\/(?:leads?|projects?|barks?)\/)([A-Za-z0-9-]{3,})/i,
};

const eventectiveEmail: QuestionnaireSite = {
  site: "eventective",
  source: "Eventective",
  leadSubject: [
    /^(?:new )?(?:event )?(?:request|inquiry|lead) from\s+(.+?)(?:\s+[-–:|].*)?$/i,
    /\bnew (?:event |lead market )?(?:lead|request|inquiry)\b/i,
  ],
  ignoreSubject: /password|verify|verification|invoice|receipt|payment|welcome|newsletter|tips|offer|review|survey|account|listing|profile|webinar/i,
  idFromLink: /(?:lead(?:id)?=|\/(?:leads?|events?|requests?)\/)([A-Za-z0-9-]{3,})/i,
};

// The lead sites whose notifications the collector reads.
export const leadSites: LeadSite[] = [
  {
    site: "perfect_venue",
    source: "Perfect Venue",
    domains: ["perfectvenue.com"],
    // Perfect Venue sends through SendGrid, which wraps links in ct.sendgrid.net.
    linkDomains: ["perfectvenue.com", "sendgrid.net"],
    linkLabel: /\b(?:reply|respond|view)\b[^\n]*\n?\s*$/i,
    parse: parsePerfectVenue,
  },
  {
    site: "weddingpro",
    source: "WeddingPro",
    domains: ["theknot.com", "weddingpro.com", "weddingwire.com"],
    linkDomains: ["theknot.com", "weddingpro.com", "weddingwire.com"],
    linkLabel: /\b(?:reply|respond|view message)\b[^\n]*\n?\s*$/i,
    parse: parseWeddingPro,
  },
  {
    site: "bark",
    source: "Bark",
    domains: ["bark.com"],
    linkDomains: ["bark.com"],
    linkLabel: /\b(?:view|respond|reply|contact)\b[^\n]*\n?\s*$/i,
    parse: (email) => parseQuestionnaire(barkEmail, email),
  },
  {
    site: "eventective",
    source: "Eventective",
    domains: ["eventective.com"],
    linkDomains: ["eventective.com"],
    linkLabel: /\b(?:view|respond|reply)\b[^\n]*\n?\s*$/i,
    parse: (email) => parseQuestionnaire(eventectiveEmail, email),
  },
];

// The Gmail search that finds these emails; the reader adds the look-back window.
export const defaultGmailQuery = `from:(${leadSites
  .flatMap((site) => site.domains)
  .join(" OR ")})`;

export function parseNotification(email: NotificationEmail): ParsedEmail {
  const address = addressOf(email.from);
  const site = leadSites.find((candidate) =>
    candidate.domains.some((domain) => domainMatches(address, domain)),
  );
  if (!site) return { kind: "other" };
  if (!site.parse) return { kind: "unrecognized", site: site.site };
  const parsed = site.parse(email, address);
  if (parsed.kind !== "lead") return parsed;
  const sourceLeadUrl = leadLinkFrom(email.text, site);
  return sourceLeadUrl ? { kind: "lead", lead: { ...parsed.lead, sourceLeadUrl } } : parsed;
}
