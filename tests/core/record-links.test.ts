import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// A record's name that opens its page is a RecordBubble everywhere,
// not a plain <Link>. This source check fails on a <Link> to a record's own
// page (an event, client, venue, staff member, task, proposal, invoice,
// inventory item, document, lead, recipe, vendor or SOP) written outside
// RecordBubble. Allowed:
// - a button (`<Button asChild>` or a `btn` class) and a link whose text is
//   wording (it starts with <T …> or <Plural …>, e.g. "View task", "Open profile"),
// - sub-pages and other routes (/events/:id/operations, /events/:id/beo/…,
//   /proposals/:id/edit, /inventory/orders/…),
// - a documented exception: a `record-link-ok: <reason>` comment just above.

const recordRoute = /^`\/(?:events|clients|venues|staff|tasks|proposals|recipes|vendors|sops|inventory|documents|leads|sales\/invoices)\/\$\{[^}]+\}(?:\?[^`]*)?`$/;
const recordHelper = /^(?:proposalPath|recordHref|documentPath)\(/;

// The expression inside `to={…}`, braces balanced.
function toExpression(tag: string): string | null {
  const start = tag.indexOf("to={");
  if (start < 0) return null;
  let depth = 0;
  for (let i = start + 3; i < tag.length; i++) {
    if (tag[i] === "{") depth++;
    else if (tag[i] === "}" && --depth === 0) return tag.slice(start + 4, i).trim();
  }
  return null;
}

export function plainRecordLinks(source: string, file = "source.tsx"): string[] {
  const found: string[] = [];
  const opening = /<Link\b/g;
  for (let match = opening.exec(source); match; match = opening.exec(source)) {
    const at = match.index;
    const close = source.indexOf("</Link>", at);
    const end = close < 0 ? source.length : close;
    // The opening tag ends at the first ">" that isn't part of "=>" or inside braces.
    let depth = 0;
    let tagEnd = at;
    for (let i = at; i < end; i++) {
      const char = source[i];
      if (char === "{") depth++;
      else if (char === "}") depth--;
      else if (char === ">" && depth === 0 && source[i - 1] !== "=") { tagEnd = i; break; }
    }
    const tag = source.slice(at, tagEnd);
    const to = toExpression(tag);
    if (!to || !(recordRoute.test(to) || recordHelper.test(to))) continue;
    const children = source.slice(tagEnd + 1, end).trim();
    const before = source.slice(Math.max(0, at - 240), at);
    const line = source.slice(source.lastIndexOf("\n", at) + 1, at);
    if (/asChild>\s*$/.test(before) || /className="[^"]*\bbtn\b/.test(tag)) continue;
    if (/^<(?:T|Plural)\s/.test(children)) continue;
    if (/record-link-ok:/.test(before.split("\n").slice(-3).join("\n")) || /record-link-ok:/.test(line)) continue;
    const lineNumber = source.slice(0, at).split("\n").length;
    found.push(`${file}:${lineNumber} ${tag.replace(/\s+/g, " ")}>`);
  }
  return found;
}

describe("record links are bubbles", () => {
  it("finds no plain <Link> to a record's page outside RecordBubble", () => {
    const files = globSync("src/**/*.tsx").filter((file) => !file.endsWith("record-bubble.tsx"));
    expect(files.length).toBeGreaterThan(50);
    const found = files.flatMap((file) => plainRecordLinks(readFileSync(file, "utf8"), file));
    expect(found).toEqual([]);
  });

  it("fails on a new plain record <Link>", () => {
    expect(plainRecordLinks("<td><Link to={`/events/${row.eventId}`}>{row.eventTitle}</Link></td>")).toHaveLength(1);
    expect(plainRecordLinks("<Link className=\"table-link\" to={`/staff/${row.id}`}>{row.name}</Link>")).toHaveLength(1);
    expect(plainRecordLinks("<Link to={proposalPath(p.id)}>{p.title}</Link>")).toHaveLength(1);
    expect(plainRecordLinks("<Link to={`/vendors/${v.id}`} onClick={(event) => event.stopPropagation()}>\n  {v.name}\n</Link>")).toHaveLength(1);
    expect(plainRecordLinks("<Link to={`/events/${id}?tab=payments`}>{title}</Link>")).toHaveLength(1);
  });

  it("allows buttons, wording, sub-pages and documented exceptions", () => {
    expect(plainRecordLinks("<Button asChild><Link to={`/events/${id}`}>{title}</Link></Button>")).toEqual([]);
    expect(plainRecordLinks("<Link to={`/tasks/${id}`}><T id=\"x\">View task</T></Link>")).toEqual([]);
    expect(plainRecordLinks("<Link to={`/tasks/${id}`}><Plural id=\"x\" count={n} one=\"View {count} note\" other=\"View {count} notes\" /></Link>")).toEqual([]);
    expect(plainRecordLinks("<Link to={`/events/${id}/operations`}>{title}</Link>")).toEqual([]);
    expect(plainRecordLinks("<Link to={`/inventory/orders/${id}`}>{name}</Link>")).toEqual([]);
    expect(plainRecordLinks("{/* record-link-ok: a count */}\n<td><Link to={`/events/${id}`}>{count}</Link></td>")).toEqual([]);
  });

  it("Sales › Leads, Kitchen › Overview, Tasks and Documents bubble their record names", () => {
    const has = (file: string, pattern: RegExp) => expect(readFileSync(file, "utf8"), file).toMatch(pattern);
    has("src/features/leads/lead-inbox.tsx", /<RecordBubble kind="lead" to=\{leadOpens\(lead\)\}/);
    has("src/features/leads/lead-inbox.tsx", /<RecordBubble kind="proposal" id=\{lead\.latestProposal\.id\}/);
    has("src/features/kitchen/kitchen-overview.tsx", /<RecordBubble kind="event" id=\{row\.original\.eventId\}/);
    has("src/features/tasks/task-table.tsx", /<RecordBubble kind="task" id=\{task\.id\} className="task-title">/);
    has("src/features/tasks/task-table.tsx", /<RecordBubble kind="event" id=\{task\.eventId\}>/);
    has("src/features/documents/documents.tsx", /<RecordBubble kind="document" id=\{row\.original\.id\}/);
  });

  it("no Status bubble became a link", () => {
    const files = globSync("src/**/*.tsx");
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      // A status pill is never the child of a RecordBubble.
      expect(source, file).not.toMatch(/<RecordBubble[^>]*>\s*<(?:StatusPill|StatusBadge|InvoiceStatus|BeoStatusPill)\b/);
    }
    // The invoice's status sits beside its bubble, not inside the link.
    expect(readFileSync("src/features/sales/invoices/invoice-status.tsx", "utf8"))
      .toMatch(/<RecordBubble kind="invoice" id=\{invoice\.id\}>\{invoice\.number\}<\/RecordBubble> <InvoiceStatus/);
  });
});
