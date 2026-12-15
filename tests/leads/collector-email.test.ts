// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { GmailAuthError, gmailMailbox, htmlToText, toNotification } from "../../collector/src/email/gmail.ts";
import {
  defaultGmailQuery,
  emailDate,
  leadLinkFrom,
  leadSites,
  parseNotification,
  type NotificationEmail,
} from "../../collector/src/email/parse.ts";
import { runEmailCollector } from "../../collector/src/email/run.ts";
import type { Ingest } from "../../collector/src/ingest.ts";
import type { CollectedLead, CollectorRun } from "../../shared/collector.ts";

// The collector reads the lead sites' notification emails. Fixtures are
// synthetic emails with invented values in the real emails' layout (ADR-27).
const fixture = (name: string) =>
  readFileSync(new URL(`../../collector/fixtures/email/${name}`, import.meta.url), "utf8");

const perfectVenue: NotificationEmail = {
  id: "msg-pv-1",
  threadId: "thr-pv-1",
  from: '"Perfect Venue" <events-by-example-caterer-0a1b2c3d4e5f@reply.perfectvenue.com>',
  subject: "New Booking Request from Robin Example",
  receivedAt: "2026-11-30T15:00:00.000Z",
  text: fixture("perfect-venue-booking.txt"),
};

const weddingPro: NotificationEmail = {
  id: "msg-wp-1",
  threadId: "thr-wp-1",
  from: "Jordan Sample <jordan.sample.1.0000001@member.theknot.com>",
  subject: "              📩 Jordan Sample sent you a new message",
  receivedAt: "2026-11-29T12:00:00.000Z",
  text: fixture("weddingpro-message.txt"),
};

describe("notification email parsers", () => {
  it("reads a Perfect Venue booking request", () => {
    const parsed = parseNotification(perfectVenue);
    expect(parsed.kind).toBe("lead");
    if (parsed.kind !== "lead") return;
    expect(parsed.lead).toMatchObject({
      site: "perfect_venue",
      source: "Perfect Venue",
      sourceLeadId: "0a1b2c3d4e5f",
      receivedAt: "2026-11-30T15:00:00.000Z",
      name: "Robin Example",
      email: "robin.example@example.com",
      phone: "555-010-0199",
      eventDate: "2027-06-12",
      eventName: "Anniversary party",
      guestCount: 65,
      budget: "",
      message:
        "We are planning a garden party for my parents' anniversary and would love a buffet with passed appetizers. Our yard is about two acres.",
    });
  });

  it("reads a The Knot / WeddingPro message", () => {
    const parsed = parseNotification(weddingPro);
    expect(parsed.kind).toBe("lead");
    if (parsed.kind !== "lead") return;
    expect(parsed.lead).toMatchObject({
      site: "weddingpro",
      source: "WeddingPro",
      sourceLeadId: "jordan.sample.1.0000001",
      name: "Jordan Sample",
      email: "jordan.sample.1.0000001@member.theknot.com",
      phone: "",
      eventDate: "2027-01-30",
      location: "Washington, DC",
      eventType: "Wedding",
      message:
        "Hello! We are still looking for a caterer. We would like a buffet dinner with a grazing table for about 120 guests.",
    });
  });

  it("ignores account mail and reports unknown layouts without guessing", () => {
    expect(
      parseNotification({
        ...perfectVenue,
        from: "Perfect Venue <hello@perfectvenue.com>",
        subject: "Reset password instructions",
        text: "Someone asked to reset your password.",
      }),
    ).toEqual({ kind: "ignored", site: "perfect_venue" });
    expect(
      parseNotification({
        ...perfectVenue,
        from: "Bark <team@bark.com>",
        subject: "New lead",
        text: "Sign in to see this lead.",
      }),
    ).toEqual({ kind: "unrecognized", site: "bark" });
    expect(
      parseNotification({
        ...perfectVenue,
        from: "x@mail.eventective.com",
        subject: "New inquiry",
        text: "Sign in to see this request.",
      }),
    ).toEqual({ kind: "unrecognized", site: "eventective" });
    // A The Knot staff address is not a couple's relay address.
    expect(
      parseNotification({ ...weddingPro, from: "rep@theknotww.com" }),
    ).toEqual({ kind: "other" });
    expect(
      parseNotification({ ...weddingPro, from: "news@theknot.com", text: "Spring savings!" }),
    ).toEqual({ kind: "unrecognized", site: "weddingpro" });
    expect(parseNotification({ ...perfectVenue, from: "friend@example.com" })).toEqual({
      kind: "other",
    });
  });

  it("reads dates as written, whatever the time zone", () => {
    expect(emailDate("Saturday, June 12, 2027")).toBe("2027-06-12");
    expect(emailDate("Sat 1/30/2027")).toBe("2027-01-30");
    expect(emailDate("March 3rd 2027")).toBe("2027-03-03");
    expect(emailDate("2027-02-31")).toBeNull();
    expect(emailDate("next spring")).toBeNull();
  });

  it("searches every lead site's senders", () => {
    for (const domain of ["perfectvenue.com", "theknot.com", "bark.com", "eventective.com"])
      expect(defaultGmailQuery).toContain(domain);
  });
});

describe("Gmail messages", () => {
  const encode = (text: string) => Buffer.from(text, "utf8").toString("base64url");

  it("prefers the plain-text part and falls back to the HTML part as text", () => {
    const headers = [
      { name: "From", value: "a@reply.perfectvenue.com" },
      { name: "Subject", value: " New Booking Request from A " },
    ];
    const plain = toNotification({
      id: "1",
      threadId: "t",
      internalDate: String(Date.parse("2026-11-30T15:00:00Z")),
      payload: {
        mimeType: "multipart/alternative",
        headers,
        parts: [
          { mimeType: "text/plain", body: { data: encode("plain body") } },
          { mimeType: "text/html", body: { data: encode("<p>html body</p>") } },
        ],
      },
    });
    expect(plain).toMatchObject({
      subject: "New Booking Request from A",
      receivedAt: "2026-11-30T15:00:00.000Z",
      text: "plain body",
    });
    const html = toNotification({
      id: "2",
      threadId: "t",
      payload: {
        mimeType: "text/html",
        headers,
        body: { data: encode("<style>p{}</style><div><b>Desired Date</b></div><div>June 1, 2027</div>") },
      },
    });
    expect(html.text).toBe("Desired Date\n\nJune 1, 2027");
    expect(htmlToText("Tom &amp; Jo&#39;s<br>party")).toBe("Tom & Jo's\nparty");
  });

  it("asks for a new authorization when Google refuses the refresh token", async () => {
    const fetchStub = vi.fn(async () =>
      Response.json({ error: "invalid_grant" }, { status: 400 }),
    );
    const mailbox = gmailMailbox(
      { clientId: "id", clientSecret: "secret", refreshToken: "revoked" },
      { fetch: fetchStub as unknown as typeof fetch },
    );
    await expect(mailbox.search("from:x", 10)).rejects.toBeInstanceOf(GmailAuthError);
  });

  it("only ever reads: token refresh, then GET requests", async () => {
    const calls: { url: string; method: string }[] = [];
    const fetchStub = vi.fn(async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), method: init?.method ?? "GET" });
      if (String(url).includes("oauth2")) return Response.json({ access_token: "a" });
      return Response.json({ messages: [{ id: "m1" }, { id: "m2" }] });
    });
    const mailbox = gmailMailbox(
      { clientId: "id", clientSecret: "secret", refreshToken: "r" },
      { fetch: fetchStub as unknown as typeof fetch },
    );
    expect(await mailbox.search("from:x newer_than:3d", 10)).toEqual(["m1", "m2"]);
    expect(calls.map((call) => call.method)).toEqual(["POST", "GET"]);
    expect(calls[1].url).toContain("/gmail/v1/users/me/messages?q=from%3Ax+newer_than%3A3d");
  });
});

describe("mailbox run", () => {
  const recordingIngest = () => {
    const leads: CollectedLead[] = [];
    const runs: CollectorRun[] = [];
    const ingest: Ingest = {
      postLeads: async (batch) => void leads.push(...batch),
      postRun: async (run) => void runs.push(run),
    };
    return { ingest, leads, runs };
  };
  const emails: Record<string, NotificationEmail> = {
    pv: perfectVenue,
    wp: weddingPro,
    reset: { ...perfectVenue, id: "reset", from: "hello@perfectvenue.com", subject: "Reset password instructions" },
    bark: { ...perfectVenue, id: "bark", from: "team@bark.com", subject: "A new customer", text: "Sign in to see the details." },
  };
  const mailbox = {
    search: vi.fn(async () => Object.keys(emails)),
    read: async (id: string) => emails[id],
  };

  it("posts each lead oldest first and one gmail run, with the same record ids every run", async () => {
    const first = recordingIngest();
    const logged: Record<string, unknown>[] = [];
    const run = await runEmailCollector({
      mailbox,
      ingest: first.ingest,
      log: (event) => logged.push(event),
    });
    expect(mailbox.search).toHaveBeenCalledWith(`(${defaultGmailQuery}) newer_than:3d`, 300);
    expect(first.leads.map((lead) => [lead.site, lead.source, lead.name])).toEqual([
      ["weddingpro", "WeddingPro", "Jordan Sample"],
      ["perfect_venue", "Perfect Venue", "Robin Example"],
    ]);
    expect(run).toMatchObject({
      site: "gmail",
      status: "ok",
      leadsFound: 2,
      message: "4 emails read, 2 leads, 1 not recognized (bark: 1).",
    });
    expect(first.runs).toEqual([run]);
    // Counts only; no subject, sender or body.
    expect(logged).toContainEqual({ event: "collector_email_unrecognized", bark: 1 });
    expect(JSON.stringify(logged)).not.toContain("Robin");

    const second = recordingIngest();
    await runEmailCollector({ mailbox, ingest: second.ingest, log: () => undefined });
    expect(second.leads.map((lead) => lead.sourceRecordId)).toEqual(
      first.leads.map((lead) => lead.sourceRecordId),
    );
  });

  it("reports needs_login when the authorization is gone", async () => {
    const { ingest, runs } = recordingIngest();
    const run = await runEmailCollector({
      mailbox: {
        search: async () => {
          throw new GmailAuthError("Gmail refused the saved authorization (invalid_grant).");
        },
        read: async () => perfectVenue,
      },
      ingest,
      log: () => undefined,
    });
    expect(run).toMatchObject({ status: "needs_login", leadsFound: 0 });
    expect(run.message).toContain("invalid_grant");
    expect(runs).toHaveLength(1);
  });
});

// Bark and Eventective lead emails. No real sample was available, so
// the fixtures are invented in the layouts both sites' lead pages use (best-guess
// parsers).
const bark: NotificationEmail = {
  id: "msg-bark-1",
  threadId: "thr-bark-1",
  from: "Bark <team@bark.com>",
  subject: "Sam is looking for a Caterer",
  receivedAt: "2026-11-28T14:00:00.000Z",
  text: fixture("bark-lead.txt"),
};

const eventective: NotificationEmail = {
  id: "msg-ev-1",
  threadId: "thr-ev-1",
  from: "Eventective <noreply@eventective.com>",
  subject: "New Event Request from Casey Sample",
  receivedAt: "2026-11-27T16:30:00.000Z",
  text: fixture("eventective-lead.txt"),
};

describe("Bark and Eventective lead emails", () => {
  it("reads an invented Bark lead email with source Bark", () => {
    const parsed = parseNotification(bark);
    expect(parsed.kind).toBe("lead");
    if (parsed.kind !== "lead") return;
    expect(parsed.lead).toMatchObject({
      site: "bark",
      source: "Bark",
      sourceLeadId: "7f3a9c21",
      receivedAt: "2026-11-28T14:00:00.000Z",
      purchased: false,
      name: "Sam",
      email: "",
      phone: "",
      eventDate: "2027-05-08",
      guestCount: 50,
      location: "Exampletown, VA 00000",
      eventType: "Birthday party",
      budget: "$25 - $35",
      message: "We would love a taco bar and a dessert table for my mom's 60th.",
    });
    expect(parsed.lead.raw).toMatchObject({ layout: "best-guess", guestText: "50 - 75 guests" });
  });

  it("reads an invented Eventective lead email with source Eventective", () => {
    const parsed = parseNotification(eventective);
    expect(parsed.kind).toBe("lead");
    if (parsed.kind !== "lead") return;
    expect(parsed.lead).toMatchObject({
      site: "eventective",
      source: "Eventective",
      sourceLeadId: "EV-48213",
      purchased: true,
      name: "Casey Sample",
      email: "casey.sample@example.com",
      phone: "(555) 010-0142",
      eventDate: "2027-12-17",
      guestCount: 120,
      location: "Exampleville, MD",
      eventType: "Corporate Holiday Party",
      budget: "$40 - $60 / person",
      message: "Looking for a plated dinner with a vegetarian option and an open bar for our team.",
    });
  });

  it("skips a newsletter and reports a lead email it can't read", () => {
    expect(
      parseNotification({ ...bark, subject: "5 tips to win more jobs", text: fixture("bark-newsletter.txt") }),
    ).toEqual({ kind: "ignored", site: "bark" });
    expect(
      parseNotification({ ...eventective, subject: "Your monthly listing report", text: "Views: 12" }),
    ).toEqual({ kind: "ignored", site: "eventective" });
    expect(
      parseNotification({ ...eventective, subject: "New Event Request from Jamie Example", text: fixture("eventective-malformed.txt") }),
    ).toEqual({ kind: "unrecognized", site: "eventective" });
    // Lead fields under a subject it doesn't know: a layout to look at, not a guess.
    expect(parseNotification({ ...eventective, subject: "Hello from Eventective" })).toEqual({
      kind: "unrecognized",
      site: "eventective",
    });
  });

  it("gives the same email the same record id every time", async () => {
    const posted: CollectedLead[] = [];
    const ingest: Ingest = { postLeads: async (batch) => void posted.push(...batch), postRun: async () => undefined };
    const mailbox = { search: async () => ["bark", "ev"], read: async (id: string) => (id === "bark" ? bark : eventective) };
    await runEmailCollector({ mailbox, ingest, log: () => undefined });
    await runEmailCollector({ mailbox, ingest, log: () => undefined });
    expect(posted).toHaveLength(4);
    expect(new Set(posted.map((lead) => lead.sourceRecordId)).size).toBe(2);
  });
});

describe("the lead's link on its site", () => {
  const linkOf = (email: NotificationEmail) => {
    const parsed = parseNotification(email);
    return parsed.kind === "lead" ? parsed.lead.sourceLeadUrl : undefined;
  };

  it("keeps each site's View / Respond link, tracking redirects as given", () => {
    expect(linkOf(perfectVenue)).toBe("https://u000000.ct.sendgrid.net/ls/click?upn=reply-token");
    // The Knot still sends http:// tracking links; stored as https.
    expect(linkOf(weddingPro)).toBe("https://email.partner.theknot.com/c/reply-token");
    expect(linkOf(bark)).toBe("https://www.bark.com/sellers/leads/7f3a9c21/?utm_source=email");
    expect(linkOf(eventective)).toBe("https://www.eventective.com/myeventective/#/crm/Event/Lead/48213");
  });

  it("ignores a link to any other domain", () => {
    const parsed = parseNotification({ ...perfectVenue, text: fixture("other-domain-link.txt") });
    expect(parsed.kind).toBe("lead");
    if (parsed.kind !== "lead") return;
    expect(parsed.lead.sourceLeadUrl).toBeUndefined();
    const site = leadSites.find((entry) => entry.site === "bark")!;
    expect(leadLinkFrom("View lead\nhttps://bark.com.example.net/leads/1", site)).toBe("");
    expect(leadLinkFrom("View lead\nhttps://user:pw@www.bark.com/leads/1", site)).toBe("");
    expect(leadLinkFrom("View lead\nhttps://www.bark.com:8443/leads/1", site)).toBe("");
    expect(leadLinkFrom("View lead\njavascript:alert(1)", site)).toBe("");
    // Only the labelled link: an unsubscribe link on the site's domain is not the lead.
    expect(leadLinkFrom("Unsubscribe ( https://www.bark.com/unsubscribe/1 )", site)).toBe("");
  });
});
