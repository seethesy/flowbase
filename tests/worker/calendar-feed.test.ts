import { describe, expect, it } from "vitest";
import { calendarIcs, feedTokenOf, type CalendarFeedEntry } from "../../worker/records/events/calendar-feed";

// The private calendar feed's iCalendar file, checked against RFC 5545's
// rules: CRLF line ends, lines of at most 75 octets folded with a leading
// space and never inside a character, escaped text, UTC date-times, and the
// properties every calendar and event must have. Who sees what is in
// tests/db/events/calendar-feed.test.ts.
const now = new Date("2026-09-01T12:34:56.789Z");
const gala: CalendarFeedEntry = {
  uid: "event-e0000000-0000-4000-8000-000000000001@flowbase",
  summary: "Fall gala, with toasts; and a \\ band",
  start: new Date("2026-09-17T21:00:00.000Z"),
  end: new Date("2026-09-18T02:00:00.000Z"),
  location: "Riverside Hall",
  description: "Status: Pending\nOpen in Harbor CRM: https://flowbase.example/#/events/e0000000-0000-4000-8000-000000000001",
  url: "https://flowbase.example/#/events/e0000000-0000-4000-8000-000000000001",
  tentative: true,
};
const encoder = new TextEncoder();
const unfold = (ics: string) => ics.replace(/\r\n[ \t]/g, "");
const lines = (ics: string) => unfold(ics).split("\r\n").slice(0, -1);
// One component's properties by name (the first of each).
const props = (block: string[]) =>
  new Map(block.map((line) => [/^[A-Z0-9-]+/.exec(line)![0], line.slice(line.indexOf(":") + 1)]));
const components = (ics: string, name: string) => {
  const found: string[][] = [];
  let current: string[] | null = null;
  for (const line of lines(ics)) {
    if (line === `BEGIN:${name}`) current = [];
    else if (line === `END:${name}`) {
      found.push(current!);
      current = null;
    } else current?.push(line);
  }
  return found;
};

describe("calendar feed file", () => {
  it("is one VCALENDAR with its required properties, CRLF lines and balanced components", () => {
    const ics = calendarIcs([gala], "Harbor CRM", now);
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    // No bare LF or CR.
    expect(ics.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    const calendar = props(components(ics, "VCALENDAR")[0]);
    expect(calendar.get("VERSION")).toBe("2.0");
    expect(calendar.get("PRODID")).toBe("-//Flowbase//Calendar feed//EN");
    expect(calendar.get("X-WR-CALNAME")).toBe("Harbor CRM");
    expect(calendar.get("CALSCALE")).toBe("GREGORIAN");
    expect(calendar.get("METHOD")).toBe("PUBLISH");
    // Every content line is name[;params]:value, and BEGIN/END pair up.
    const depth: string[] = [];
    for (const line of lines(ics)) {
      expect(line).toMatch(/^[A-Z][A-Z0-9-]*(;[A-Z0-9-]+=[^:;]+)*:.*$/);
      if (line.startsWith("BEGIN:")) depth.push(line.slice(6));
      if (line.startsWith("END:")) expect(depth.pop()).toBe(line.slice(4));
    }
    expect(depth).toEqual([]);
  });

  it("gives each event a UID, DTSTAMP, UTC start and end, status and escaped text", () => {
    const ics = calendarIcs([gala, { ...gala, uid: "shift-1@flowbase", summary: "Setup day: Fall gala", location: null, url: null, tentative: false }], "Harbor CRM", now);
    const [event, shift] = components(ics, "VEVENT").map(props);
    expect(event.get("UID")).toBe(gala.uid);
    expect(event.get("DTSTAMP")).toBe("20260901T123456Z");
    expect(event.get("DTSTART")).toBe("20260917T210000Z");
    expect(event.get("DTEND")).toBe("20260918T020000Z");
    expect(event.get("SUMMARY")).toBe("Fall gala\\, with toasts\\; and a \\\\ band");
    expect(event.get("DESCRIPTION")).toBe("Status: Pending\\nOpen in Harbor CRM: https://flowbase.example/#/events/e0000000-0000-4000-8000-000000000001");
    expect(event.get("LOCATION")).toBe("Riverside Hall");
    expect(event.get("URL")).toBe(gala.url);
    expect(event.get("STATUS")).toBe("TENTATIVE");
    // Without a venue or link those lines are left out.
    expect(shift.get("STATUS")).toBe("CONFIRMED");
    expect(shift.has("LOCATION")).toBe(false);
    expect(shift.has("URL")).toBe(false);
    for (const entry of [event, shift]) {
      for (const name of ["DTSTAMP", "DTSTART", "DTEND"]) expect(entry.get(name)).toMatch(/^\d{8}T\d{6}Z$/);
      expect(entry.get("DTEND")! > entry.get("DTSTART")!).toBe(true);
    }
  });

  it("folds long lines at 75 octets without splitting a character", () => {
    const long = { ...gala, summary: `Crème brûlée tasting ${"é".repeat(60)} 🎉 for the Riverside team` };
    const ics = calendarIcs([long], "Harbor CRM", now);
    const raw = ics.split("\r\n").slice(0, -1);
    expect(raw.some((line) => line.startsWith(" "))).toBe(true);
    for (const line of raw) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
      // A whole character on each line: nothing turned into U+FFFD.
      expect(new TextDecoder().decode(encoder.encode(line))).not.toContain("\uFFFD");
    }
    expect(props(components(ics, "VEVENT")[0]).get("SUMMARY")).toBe(long.summary);
  });

  it("drops control characters and keeps an event without a real end an hour long", () => {
    const ics = calendarIcs([{ ...gala, summary: "Gala\u0007 night\r\nafter", end: gala.start }], "Harbor CRM", now);
    const event = props(components(ics, "VEVENT")[0]);
    expect(event.get("SUMMARY")).toBe("Gala night\\nafter");
    expect(event.get("DTEND")).toBe("20260917T220000Z");
  });

  it("escapes the CRM's name, so it can't add a line of its own", () => {
    const ics = calendarIcs([], "Harbor; CRM, \\ Co\r\nX-WR-CALDESC:injected", now);
    expect(lines(ics)).toContain("X-WR-CALNAME:Harbor\\; CRM\\, \\\\ Co\\nX-WR-CALDESC:injected");
    expect(lines(ics).some((line) => line.startsWith("X-WR-CALDESC"))).toBe(false);
  });

  it("is a valid calendar with no events", () => {
    const ics = calendarIcs([], "Harbor CRM", now);
    expect(components(ics, "VCALENDAR")).toHaveLength(1);
    expect(components(ics, "VEVENT")).toHaveLength(0);
  });

  it("reads a feed token only from a 43-character <token>.ics name", () => {
    const token = "A".repeat(20) + "b_-" + "9".repeat(20);
    expect(feedTokenOf(`${token}.ics`)).toBe(token);
    for (const file of [token, `${token}.ics.ics`, `${token.slice(1)}.ics`, `${token.slice(1)}=.ics`, "../x.ics", ""])
      expect(feedTokenOf(file), file).toBeNull();
  });
});
