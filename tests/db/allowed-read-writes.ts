// Every write a request that only reads (GET) may make: the table, the kind of
// write, the path ("*" at its end stands for anything after it) and why.
// Nothing else may write while it reads (read-only-gets.ts). A new line here
// needs the developer's yes: the app loads its lists again by itself, so a read
// that writes changes data nobody touched.
export type WriteKind = "insert" | "update" | "delete";
export type AllowedWrite = {
  table: string;
  kind: WriteKind;
  path: string;
  reason: string;
  // Only a statement that matches, where the table alone would allow too much.
  statement?: RegExp;
  // Only in a request that has already made its allowed write to this table.
  after?: string;
};

const templates = "The company's standard templates, made the first time they are needed.";
const connecting = "Google sends the browser here when a calendar is connected.";
const limits = "The notices and email jobs for a limit that is nearly used up.";

export const allowedReadWrites: AllowedWrite[] = [
  { table: "document_templates", kind: "insert", path: "/api/*", reason: templates },
  // A template points at its first version once that is made.
  { table: "document_templates", kind: "update", path: "/api/*", reason: templates, statement: /"live_version_id" = \$\d+/ },
  { table: "document_template_versions", kind: "insert", path: "/api/*", reason: templates },
  { table: "email_templates", kind: "insert", path: "/api/*", reason: templates },
  { table: "role_permissions", kind: "insert", path: "/api/*", reason: "A role's permissions in an area, made the first time they are needed." },
  { table: "conversations", kind: "insert", path: "/api/messages", reason: "The Announcements channel, made the first time anyone reads Messages." },
  { table: "users", kind: "update", path: "/api/*", reason: "A person's first sign-in.", statement: /"auth_id" = \$\d+/ },
  { table: "audit_log", kind: "insert", path: "/api/*", reason: "A person's first sign-in, as Recent Changes lists it.", after: "users" },
  { table: "google_oauth_states", kind: "delete", path: "/api/google-calendar/callback", reason: connecting },
  { table: "google_oauth_states", kind: "insert", path: "/api/google-calendar/callback", reason: connecting },
  { table: "google_calendar_connections", kind: "insert", path: "/api/google-calendar/callback", reason: connecting },
  { table: "google_calendar_connections", kind: "update", path: "/api/google-calendar/callback", reason: connecting },
  { table: "jobs", kind: "insert", path: "/api/google-calendar/callback", reason: connecting },
  { table: "google_calendar_connections", kind: "update", path: "/api/google-calendar/events", reason: "Google refuses the calendar until it is connected again." },
  { table: "usage_counters", kind: "insert", path: "/api/*", reason: "The usage counters, written after an answer at most once a minute." },
  { table: "notifications", kind: "insert", path: "/api/admin/usage", reason: limits },
  { table: "jobs", kind: "insert", path: "/api/admin/usage", reason: limits },
];
