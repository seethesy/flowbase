import { eq, gte, lt, sql } from "drizzle-orm";
import { roleKeyOf, type Actor } from "../../../shared/access";
import {
  usageEventInputSchema,
  usageSettingSchema,
  USAGE_DETAIL_DAYS,
  USAGE_MIN_PEOPLE,
  USAGE_TOTALS_MONTHS,
  type UsageEventInput,
  type UsageRecordKind,
  type UsageStatus,
} from "../../../shared/app-usage";
import { addLocalDays, BUSINESS_TIME_ZONE, businessTimeToUtc, businessToday } from "../../../shared/time";
import { writeAudit } from "../../audit/log";
import type { Bindings } from "../../bindings";
import type { Db, DbLike } from "../../db/client";
import { beos, events, leads, proposals, settings, tasks, usageDailyTotals, usageEvents } from "../../db/schema";

// App usage analytics: the store. Events arrive from the browser
// (POST /api/app-usage/events), are checked one by one against the fixed
// schema in shared/app-usage.ts, and are stored with codes in place of the
// person and the record. A code is a keyed hash (HMAC-SHA-256) of the id with
// USAGE_CODE_SECRET: the same id always gives the same code, so a person's
// events link into sequences, and no code can be turned back into an id
// without the secret. While the secret is not set, or the Admin has turned
// collection off, events are accepted and dropped.

// ---- Codes -------------------------------------------------------------------------------------

const encoder = new TextEncoder();
let keyCache: { secret: string; key: Promise<CryptoKey> } | null = null;
const codeKey = (secret: string) => {
  if (keyCache?.secret !== secret)
    keyCache = {
      secret,
      key: crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]),
    };
  return keyCache.key;
};

// 16 hex characters: the first 8 bytes of the keyed hash. `purpose` keeps a
// person's code, a record's code and a job's code apart even for the same id.
export async function usageCode(secret: string, purpose: "person" | "record" | "job", value: string) {
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", await codeKey(secret), encoder.encode(`${purpose}:${value}`)));
  return [...mac.subarray(0, 8)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export const usageSecret = (env: Partial<Bindings> | undefined) => env?.USAGE_CODE_SECRET?.trim() || null;

// ---- The collection switch ---------------------------------------------------------------------

const SETTING_CACHE_MS = 60_000;
let settingCache: { enabled: boolean; at: number } | null = null;

async function readEnabled(db: DbLike) {
  const [row] = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, "usage"));
  const parsed = usageSettingSchema.safeParse(row?.value ?? {});
  return parsed.success ? parsed.data.enabled : true;
}

// The Admin's switch, cached for a minute in the isolate (a change made
// in this isolate clears it at once).
export async function usageEnabled(db: DbLike, now = Date.now()) {
  if (settingCache && now - settingCache.at < SETTING_CACHE_MS) return settingCache.enabled;
  const enabled = await readEnabled(db);
  settingCache = { enabled, at: now };
  return enabled;
}

export async function usageStatus(db: DbLike, env: Partial<Bindings> | undefined): Promise<UsageStatus> {
  const enabled = await usageEnabled(db);
  const configured = usageSecret(env) !== null;
  return { enabled, configured, collecting: enabled && configured };
}

// Turns collection on or off for the whole company, audited as a setting.
export async function setUsageCollection(db: Db, actor: Actor, enabled: boolean, env: Partial<Bindings> | undefined) {
  await db.transaction(async (tx) => {
    const [current] = await tx.select().from(settings).where(eq(settings.key, "usage")).for("update");
    const before = usageSettingSchema.safeParse(current?.value ?? {});
    const value = { enabled };
    const [row] = current
      ? await tx.update(settings).set({ value, updatedBy: actor.userId }).where(eq(settings.id, current.id)).returning()
      : await tx.insert(settings).values({ key: "usage", value, createdBy: actor.userId, updatedBy: actor.userId }).returning();
    await writeAudit(tx, actor, {
      entityType: "setting",
      entityId: row.id,
      action: current ? "update" : "create",
      before: current ? { key: "usage", enabled: before.success ? before.data.enabled : true } : null,
      after: { key: "usage", enabled },
    });
  });
  settingCache = null;
  return usageStatus(db, env);
}

// ---- Taking events in --------------------------------------------------------------------------

// The events of a batch that pass the schema; the rest are dropped.
export function validUsageEvents(events: readonly unknown[], now = Date.now()): UsageEventInput[] {
  const oldest = now - 24 * 60 * 60_000;
  const newest = now + 5 * 60_000;
  return events.flatMap((event) => {
    const parsed = usageEventInputSchema.safeParse(event);
    if (!parsed.success) return [];
    const at = Date.parse(parsed.data.at);
    return at >= oldest && at <= newest ? [parsed.data] : [];
  });
}

// Per person and isolate: at most this many batches a minute. A tab sends
// one about every half minute.
const BATCHES_PER_MINUTE = 20;
const recentBatches = new Map<string, number[]>();
export function usageRateLimited(userId: string, now = Date.now()) {
  const since = now - 60_000;
  const recent = (recentBatches.get(userId) ?? []).filter((at) => at > since);
  if (recent.length >= BATCHES_PER_MINUTE) {
    recentBatches.set(userId, recent);
    return true;
  }
  recent.push(now);
  recentBatches.set(userId, recent);
  if (recentBatches.size > 1000) recentBatches.delete(recentBatches.keys().next().value!);
  return false;
}

// Which job each record belongs to: a lead is its own job; an event, its
// proposals, BEOs and tasks belong to the event's lead, or to the event when
// it has none. A client belongs to no job. Answers "lead:<id>" or "event:<id>".
const jobCache = new Map<string, string | null>();
const JOB_CACHE_SIZE = 500;
async function jobKeys(db: DbLike, records: { kind: UsageRecordKind; id: string }[]) {
  const found = new Map<string, string | null>();
  const wanted: Record<"event" | "proposal" | "beo" | "task", string[]> = { event: [], proposal: [], beo: [], task: [] };
  for (const { kind, id } of records) {
    const key = `${kind}:${id}`;
    if (found.has(key)) continue;
    if (kind === "lead") found.set(key, `lead:${id}`);
    else if (kind === "client") found.set(key, null);
    else if (jobCache.has(key)) found.set(key, jobCache.get(key)!);
    else if (!wanted[kind].includes(id)) wanted[kind].push(id);
  }
  const ids = (list: string[]) => sql`array[${sql.join(list.length ? list.map((id) => sql`${id}`) : [sql`null`], sql`, `)}]::uuid[]`;
  if (Object.values(wanted).some((list) => list.length)) {
    const eventLead = (eventId: unknown) =>
      sql`coalesce((select ${events.leadId} from ${events} where ${events.id} = ${eventId}), (select ${leads.id} from ${leads} where ${leads.eventId} = ${eventId}))`;
    const rows = (await db.execute(sql`
      select 'event' as kind, e.id::text as id, ${eventLead(sql`e.id`)}::text as lead_id, e.id::text as event_id
        from ${events} e where e.id = any(${ids(wanted.event)})
      union all
      select 'proposal', p.id::text, p.lead_id::text, null
        from ${proposals} p where p.id = any(${ids(wanted.proposal)})
      union all
      select 'beo', b.id::text, ${eventLead(sql`b.event_id`)}::text, b.event_id::text
        from ${beos} b where b.id = any(${ids(wanted.beo)})
      union all
      select 'task', t.id::text, coalesce(t.lead_id, ${eventLead(sql`t.event_id`)})::text, t.event_id::text
        from ${tasks} t where t.id = any(${ids(wanted.task)})`)) as unknown as { kind: string; id: string; lead_id: string | null; event_id: string | null }[];
    for (const row of rows) {
      const job = row.lead_id ? `lead:${row.lead_id}` : row.event_id ? `event:${row.event_id}` : null;
      found.set(`${row.kind}:${row.id}`, job);
      jobCache.set(`${row.kind}:${row.id}`, job);
      if (jobCache.size > JOB_CACHE_SIZE) jobCache.delete(jobCache.keys().next().value!);
    }
  }
  return found;
}

// Stores a batch of checked events for the signed-in person. Nothing is
// stored while collection is off or the secret is not set. Returns how many
// rows were written.
export async function recordUsageEvents(
  db: DbLike,
  actor: Actor,
  input: { session: string; events: UsageEventInput[] },
  env: Partial<Bindings> | undefined,
) {
  const secret = usageSecret(env);
  if (!secret || !input.events.length || !(await usageEnabled(db))) return 0;
  const records = input.events.flatMap((event) =>
    event.recordKind && event.recordId ? [{ kind: event.recordKind, id: event.recordId.toLowerCase() }] : [],
  );
  const jobs = records.length ? await jobKeys(db, records) : new Map<string, string | null>();
  const codes = new Map<string, string>();
  const code = async (purpose: "record" | "job", value: string) => {
    const key = `${purpose}|${value}`;
    if (!codes.has(key)) codes.set(key, await usageCode(secret, purpose, value));
    return codes.get(key)!;
  };
  const personCode = await usageCode(secret, "person", actor.userId);
  const sessionCode = await usageCode(secret, "person", `session:${input.session}`);
  const role = roleKeyOf(actor);
  const rows = await Promise.all(input.events.map(async (event) => {
    const record = event.recordKind && event.recordId ? `${event.recordKind}:${event.recordId.toLowerCase()}` : null;
    const job = record ? jobs.get(record) ?? null : null;
    return {
      occurredAt: new Date(event.at),
      sessionCode,
      personCode,
      role,
      screen: event.screen,
      kind: event.kind,
      name: "name" in event ? event.name ?? null : null,
      durationMs: event.kind === "active" ? event.durationMs : null,
      count: event.kind === "repeat" ? event.count : null,
      recordKind: event.recordKind ?? null,
      recordCode: record ? await code("record", record) : null,
      jobCode: job ? await code("job", job) : null,
      errorCode: event.kind === "error" ? event.errorCode : null,
    };
  }));
  await db.insert(usageEvents).values(rows);
  return rows.length;
}

// ---- The daily job -----------------------------------------------------------------------------

// The UTC instant a New York day starts.
const dayStart = (day: string) => businessTimeToUtc(day, "00:00");
// The same date a year back (29 February goes to 28 February).
const monthsBack = (day: string, months: number) => {
  const [year, month, date] = day.split("-").map(Number);
  const back = new Date(Date.UTC(year, month - 1 - months, 1));
  const last = new Date(Date.UTC(back.getUTCFullYear(), back.getUTCMonth() + 1, 0)).getUTCDate();
  return `${back.getUTCFullYear()}-${String(back.getUTCMonth() + 1).padStart(2, "0")}-${String(Math.min(date, last)).padStart(2, "0")}`;
};

// One day's totals, replacing any already stored for it, so a second run
// leaves the same totals. A group of fewer than USAGE_MIN_PEOPLE people for
// a role is folded into the day's row without a role.
export async function rollUpUsageDay(db: Db, day: string) {
  const from = dayStart(day).toISOString();
  const to = dayStart(addLocalDays(day, 1)).toISOString();
  await db.transaction(async (tx) => {
    await tx.delete(usageDailyTotals).where(eq(usageDailyTotals.day, day));
    await tx.execute(sql`
      with detail as (
        select kind, screen, coalesce(name, '') as name, coalesce(error_code, '') as error_code, role,
               person_code, duration_ms, count
          from ${usageEvents}
         where occurred_at >= ${from}::timestamptz and occurred_at < ${to}::timestamptz
      ), by_role as (
        select kind, screen, name, error_code, role, count(distinct person_code) as people
          from detail group by kind, screen, name, error_code, role
      ), kept as (
        select d.*, case when r.people >= ${USAGE_MIN_PEOPLE} then d.role else '' end as kept_role
          from detail d join by_role r using (kind, screen, name, error_code, role)
      )
      insert into ${usageDailyTotals}
        (day, kind, screen, name, error_code, role, people, events, duration_ms, median_duration_ms, count_total, median_count)
      select ${day}::date, kind, screen, name, error_code, kept_role,
             count(distinct person_code), count(*), coalesce(sum(duration_ms), 0),
             round(percentile_cont(0.5) within group (order by duration_ms))::int,
             coalesce(sum(count), 0),
             round(percentile_cont(0.5) within group (order by count))::int
        from kept
       group by kind, screen, name, error_code, kept_role`);
  });
}

// Days rolled up in one run at most; the rest wait for the next run.
const MAX_DAYS_PER_RUN = 31;

// The daily job, run with the hourly sweeps: rolls up every finished day
// that has detail and no totals yet, rolls up yesterday again (a batch can
// arrive after midnight), then deletes detail older than USAGE_DETAIL_DAYS
// days and totals older than USAGE_TOTALS_MONTHS months. A missed day is
// rolled up on the next run, and detail is deleted only once every day before
// the cut has its totals.
export async function runUsageRollup(db: Db, now = new Date()) {
  const today = businessToday(now);
  const todayStart = dayStart(today).toISOString();
  const withDetail = (await db.execute(sql`
    select distinct (occurred_at at time zone ${BUSINESS_TIME_ZONE})::date::text as day
      from ${usageEvents} where occurred_at < ${todayStart}::timestamptz order by day`)) as unknown as { day: string }[];
  const rolled = new Set((await db.selectDistinct({ day: usageDailyTotals.day }).from(usageDailyTotals)
    .where(gte(usageDailyTotals.day, addLocalDays(today, -USAGE_DETAIL_DAYS - 1)))).map((row) => row.day));
  const yesterday = addLocalDays(today, -1);
  const due = withDetail.map((row) => row.day).filter((day) => !rolled.has(day) || day === yesterday);
  const days = due.slice(0, MAX_DAYS_PER_RUN);
  for (const day of days) await rollUpUsageDay(db, day);
  const cut = addLocalDays(today, -USAGE_DETAIL_DAYS);
  const everyDayRolled = due.length === days.length;
  const detailDeleted = everyDayRolled
    ? ((await db.delete(usageEvents).where(lt(usageEvents.occurredAt, dayStart(cut))).returning({ id: usageEvents.id })).length)
    : 0;
  const totalsDeleted = (await db.delete(usageDailyTotals)
    .where(lt(usageDailyTotals.day, monthsBack(today, USAGE_TOTALS_MONTHS))).returning({ id: usageDailyTotals.id })).length;
  return { usageDaysRolled: days.length, usageDetailDeleted: detailDeleted, usageTotalsDeleted: totalsDeleted };
}

// Forget the cached switch and record-to-job lookups, for a Worker whose
// database is reset under it (the browser tests run with isolateCaches off).
export function forgetUsageLookups() {
  settingCache = null;
  jobCache.clear();
}

// For tests: forget every isolate cache, the rate limit included.
export function resetUsageCaches() {
  forgetUsageLookups();
  keyCache = null;
  recentBatches.clear();
}

