import { and, asc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { actorFor, type Actor } from "../../../shared/access";
import { CALENDAR_FEED_PATH, calendarEventStatuses, type CalendarFeed } from "../../../shared/calendar";
import { eventStatusLabels } from "../../../shared/core-records";
import { shiftKindLabels } from "../../../shared/event-staff";
import { BUSINESS_TIME_ZONE } from "../../../shared/time";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { calendarFeeds, eventShifts, eventStaffSlots, events, users, venues } from "../../db/schema";
import { can } from "../../policy";
import { loadCrmName } from "../settings/crm-name";
import { bindPolicy, loadMatrix } from "../settings/permissions";
import { visibleEvents } from "./events";

// Private calendar feed: each person may make one secret ICS address
// that Google Calendar (or any calendar app) subscribes to, read-only. The
// address works without signing in: the random token in it is the only key,
// so making a new one or turning it off makes the old one answer 404 at once.
// The feed holds the events the person may open on the Flowbase calendar
// (Pending, Confirmed and Finished, the last 30 days and the next year) and
// the shifts they are assigned to, with the venue's name and a link back. No
// client or venue contact details, prices or notes.

const PAST_DAYS = 30;
const FUTURE_DAYS = 366;
// Enough for any real year; a guard against an unbounded response.
const MAX_ROWS = 2000;
// A shift or event without an end time lasts an hour in the feed, as in the
// Google Calendar copy.
const DEFAULT_LENGTH_MS = 60 * 60_000;

const feedPath = (token: string) => `${CALENDAR_FEED_PATH}/${token}.ics`;
const noFeed: CalendarFeed = { path: null, createdAt: null };

// 32 random bytes, base64url: 43 characters.
function newFeedToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
// The token in a feed file name ("<token>.ics"), or null for anything else.
export const feedTokenOf = (file: string) => /^([A-Za-z0-9_-]{43})\.ics$/.exec(file)?.[1] ?? null;

const live = (userId: string) => and(eq(calendarFeeds.userId, userId), isNull(calendarFeeds.archivedAt));

export async function getCalendarFeed(db: DbLike, actor: Actor): Promise<CalendarFeed> {
  const [row] = await db.select().from(calendarFeeds).where(live(actor.userId));
  return row ? { path: feedPath(row.token), createdAt: row.createdAt.toISOString() } : noFeed;
}

// Turns off the person's feed, if they have one. The token never goes into
// the history.
async function archiveFeed(tx: DbLike, actor: Actor) {
  const archivedAt = new Date();
  const rows = await tx
    .update(calendarFeeds)
    .set({ archivedAt, updatedBy: actor.userId })
    .where(live(actor.userId))
    .returning({ id: calendarFeeds.id });
  for (const row of rows)
    await writeAudit(tx, actor, {
      entityType: "calendar_feed",
      entityId: row.id,
      action: "archive",
      before: { userId: actor.userId },
      after: { userId: actor.userId, archivedAt: archivedAt.toISOString() },
    });
}

// Makes the person a new feed address; the one they had stops working.
export async function createCalendarFeed(db: Db, actor: Actor): Promise<CalendarFeed> {
  return db.transaction(async (tx) => {
    await archiveFeed(tx, actor);
    const [row] = await tx
      .insert(calendarFeeds)
      .values({ userId: actor.userId, token: newFeedToken(), createdBy: actor.userId, updatedBy: actor.userId })
      .returning();
    await writeAudit(tx, actor, {
      entityType: "calendar_feed",
      entityId: row.id,
      action: "create",
      before: null,
      after: { userId: actor.userId },
    });
    return { path: feedPath(row.token), createdAt: row.createdAt.toISOString() };
  });
}

export async function revokeCalendarFeed(db: Db, actor: Actor): Promise<CalendarFeed> {
  await db.transaction((tx) => archiveFeed(tx, actor));
  return noFeed;
}

// The feed behind a token as an iCalendar file, or null when no live feed
// holds the token or its person may no longer see the calendar (inactive,
// archived, or without events.read).
export async function calendarFeedFor(db: Db, token: string, appUrl: string, now = new Date()): Promise<string | null> {
  const [owner] = await db
    .select({ id: users.id, role: users.role })
    .from(calendarFeeds)
    .innerJoin(users, eq(users.id, calendarFeeds.userId))
    .where(
      and(
        eq(calendarFeeds.token, token),
        isNull(calendarFeeds.archivedAt),
        eq(users.status, "active"),
        eq(users.hasAccount, true),
        isNull(users.archivedAt),
      ),
    );
  if (!owner) return null;
  // No one is signed in, so the matrix is read here, as for the Google copy.
  await bindPolicy(() => loadMatrix(db));
  const actor = actorFor(owner.id, owner.role);
  if (!can(actor, "events.read")) return null;
  const from = new Date(now.getTime() - PAST_DAYS * 86_400_000);
  const to = new Date(now.getTime() + FUTURE_DAYS * 86_400_000);
  const shown = and(isNull(events.archivedAt), visibleEvents(actor), inArray(events.status, [...calendarEventStatuses]));
  const eventRows = await db
    .select({
      id: events.id,
      title: events.title,
      status: events.status,
      internal: events.internal,
      startsAt: events.startsAt,
      endsAt: events.endsAt,
      venueName: venues.name,
    })
    .from(events)
    .leftJoin(venues, eq(venues.id, events.venueId))
    .where(and(shown, gte(events.startsAt, from), lte(events.startsAt, to)))
    .orderBy(asc(events.startsAt), asc(events.id))
    .limit(MAX_ROWS);
  // The person's own shifts: one entry per shift, naming every position they
  // hold on it.
  const slotRows = await db
    .select({
      id: eventShifts.id,
      kind: eventShifts.kind,
      startsAt: eventShifts.startsAt,
      endsAt: eventShifts.endsAt,
      eventId: events.id,
      eventTitle: events.title,
      venueName: venues.name,
      position: eventStaffSlots.position,
    })
    .from(eventStaffSlots)
    .innerJoin(eventShifts, eq(eventShifts.id, eventStaffSlots.shiftId))
    .innerJoin(events, eq(events.id, eventShifts.eventId))
    .leftJoin(venues, eq(venues.id, events.venueId))
    .where(
      and(
        eq(eventStaffSlots.assigneeId, actor.userId),
        isNull(eventStaffSlots.archivedAt),
        isNull(eventShifts.archivedAt),
        shown,
        gte(eventShifts.startsAt, from),
        lte(eventShifts.startsAt, to),
      ),
    )
    .orderBy(asc(eventShifts.startsAt), asc(eventShifts.id), asc(eventStaffSlots.sortOrder))
    .limit(MAX_ROWS);
  const shifts = new Map<string, (typeof slotRows)[number] & { positions: string[] }>();
  for (const row of slotRows) {
    const shift = shifts.get(row.id) ?? { ...row, positions: [] };
    if (!shift.positions.includes(row.position)) shift.positions.push(row.position);
    shifts.set(row.id, shift);
  }
  const crmName = await loadCrmName(db);
  const base = appUrl.replace(/\/$/, "");
  const eventLink = (id: string) => `${base}/#/events/${id}`;
  return calendarIcs(
    [
      ...eventRows.map((row) => ({
        uid: `event-${row.id}@flowbase`,
        summary: row.title,
        start: row.startsAt,
        end: row.endsAt ?? new Date(row.startsAt.getTime() + DEFAULT_LENGTH_MS),
        location: row.venueName,
        description: `Status: ${eventStatusLabels[row.status]}\nOpen in ${crmName}: ${eventLink(row.id)}`,
        url: eventLink(row.id),
        tentative: row.status === "pending",
      })),
      ...[...shifts.values()].map((shift) => ({
        uid: `shift-${shift.id}@flowbase`,
        summary: `${shiftKindLabels[shift.kind]}: ${shift.eventTitle}`,
        start: shift.startsAt,
        end: shift.endsAt,
        location: shift.venueName,
        description: `Your shift: ${shift.positions.join(", ")}\nOpen in ${crmName}: ${eventLink(shift.eventId)}`,
        url: eventLink(shift.eventId),
        tentative: false,
      })),
    ],
    crmName,
    now,
  );
}

// One entry of the feed. Times are instants, written in UTC.
export type CalendarFeedEntry = {
  uid: string;
  summary: string;
  start: Date;
  end: Date;
  location: string | null;
  description: string;
  url: string | null;
  // A Pending event: shown as tentative.
  tentative: boolean;
};

const encoder = new TextEncoder();
// RFC 5545 §3.3.11: backslash, semicolon, comma and line breaks are escaped
// in text; other control characters aren't allowed.
const text = (value: string) =>
  [...value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n|\r|\n/g, "\\n")]
    .filter((char) => char === "\t" || (char.codePointAt(0)! >= 0x20 && char.codePointAt(0) !== 0x7f))
    .join("");
// RFC 5545 §3.3.5: a UTC date-time, 20260917T210000Z.
const utc = (instant: Date) => instant.toISOString().replace(/\.\d{3}/, "").replace(/[-:]/g, "");
// RFC 5545 §3.1: lines longer than 75 octets fold onto continuation lines
// that start with a space, never inside a UTF-8 character.
function fold(line: string): string {
  if (encoder.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = "";
  let size = 0;
  let limit = 75;
  for (const char of line) {
    const octets = encoder.encode(char).length;
    if (size + octets > limit) {
      parts.push(current);
      current = "";
      size = 0;
      // The leading space counts toward the 75.
      limit = 74;
    }
    current += char;
    size += octets;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

// The feed's entries as an iCalendar (RFC 5545) file: CRLF line ends, folded
// lines, escaped text and UTC times, so no time zone block is needed.
export function calendarIcs(entries: readonly CalendarFeedEntry[], crmName: string, now = new Date()): string {
  const stamp = utc(now);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    // The program that wrote the file, the same whatever the CRM is called.
    "PRODID:-//Flowbase//Calendar feed//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${text(crmName)}`,
    `X-WR-TIMEZONE:${BUSINESS_TIME_ZONE}`,
    // A hint only: Google Calendar refreshes on its own schedule.
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
    ...entries.flatMap((entry) => [
      "BEGIN:VEVENT",
      `UID:${entry.uid}`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${utc(entry.start)}`,
      `DTEND:${utc(entry.end > entry.start ? entry.end : new Date(entry.start.getTime() + DEFAULT_LENGTH_MS))}`,
      `SUMMARY:${text(entry.summary)}`,
      ...(entry.location ? [`LOCATION:${text(entry.location)}`] : []),
      `DESCRIPTION:${text(entry.description)}`,
      ...(entry.url ? [`URL:${entry.url}`] : []),
      `STATUS:${entry.tentative ? "TENTATIVE" : "CONFIRMED"}`,
      "TRANSP:OPAQUE",
      "END:VEVENT",
    ]),
    "END:VCALENDAR",
  ];
  return `${lines.map(fold).join("\r\n")}\r\n`;
}
