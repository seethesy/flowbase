import { sql, type SQL } from "drizzle-orm";
import { USAGE_DETAIL_DAYS, USAGE_MIN_PEOPLE } from "../../../shared/app-usage";
import {
  journeySteps,
  SEQUENCE_GAP_MINUTES,
  SEQUENCE_MIN_TIMES,
  usageWorkflowKeys,
  usageWorkflows,
  WORKFLOW_ABANDON_DAYS,
  WORKING_DAY,
  type JourneyStep,
  type UsageCell,
  type UsageReport,
  type UsageReportQuery,
  type UsageWorkflow,
} from "../../../shared/app-usage-reports";
import { addLocalDays, BUSINESS_TIME_ZONE, businessTimeToUtc, businessToday } from "../../../shared/time";
import type { Bindings } from "../../bindings";
import type { DbLike } from "../../db/client";
import { leads, leadStatusHistory, usageDailyTotals, usageEvents, users } from "../../db/schema";
import { usageCode, usageSecret, usageStatus } from "./app-usage";

// App analytics reports, Software Engineer only (the route checks). Every figure is a
// count, a median or a sum over many people's work: no answer names a person
// or carries a person code or a session code, and a figure built from fewer
// than USAGE_MIN_PEOPLE people is returned as "few_people". The aggregation
// runs in Postgres; the Worker only shapes the rows.
//
// Ranges that start inside the last USAGE_DETAIL_DAYS days read the events;
// older ranges read the daily totals, where figures that need a job's own
// sequence of events (per-job medians, workflow runs, automation candidates)
// are "detail_only". The journey reads each lead's status history and works
// for any range.

const ok = <T>(value: T): UsageCell<T> => ({ state: "ok", value });
const few = { state: "few_people" } as const;
const detailOnly = { state: "detail_only" } as const;
const enough = (people: number) => people >= USAGE_MIN_PEOPLE;
const num = (value: unknown) => (value === null || value === undefined ? null : Number(value));

const dayStart = (day: string) => businessTimeToUtc(day, "00:00");
const tz = sql.raw(`'${BUSINESS_TIME_ZONE}'`);

type Range = { from: Date; to: Date };
type Rows<T> = T[];
const rows = async <T>(db: DbLike, query: SQL) => (await db.execute(query)) as unknown as Rows<T>;

const median = (values: number[]) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

export async function usageReport(
  db: DbLike,
  env: Partial<Bindings> | undefined,
  query: UsageReportQuery,
  now = new Date(),
): Promise<UsageReport> {
  const today = businessToday(now);
  const to = query.to ?? today;
  const from = query.from ?? addLocalDays(to, -(USAGE_DETAIL_DAYS - 1));
  const role = query.role ?? null;
  const range = { from: dayStart(from), to: dayStart(addLocalDays(to, 1)) };
  const detailStart = addLocalDays(today, -(USAGE_DETAIL_DAYS - 1));
  const source = from >= detailStart ? "detail" : "totals";
  const collection = await usageStatus(db, env);
  const base = { from, to, role, collection, source } as const;
  const none = { headline: null, journey: null, workflows: null, automation: null };

  const byRole = (column: SQL = sql`role`) => (role ? sql`and ${column} = ${role}` : sql``);
  const [population] = source === "detail"
    ? await rows<{ people: number; events: number }>(db, sql`
        select count(distinct person_code)::int as people, count(*)::int as events from ${usageEvents}
         where occurred_at >= ${range.from.toISOString()}::timestamptz and occurred_at < ${range.to.toISOString()}::timestamptz ${byRole()}`)
    : await rows<{ people: number; events: number }>(db, sql`
        select coalesce(max(people), 0)::int as people, coalesce(sum(events), 0)::int as events from ${usageDailyTotals}
         where day >= ${from}::date and day <= ${to}::date ${byRole()}`);
  if (!population || Number(population.events) === 0) return { ...base, status: "empty", ...none };
  if (!enough(Number(population.people))) return { ...base, status: "few_people", ...none };

  const context = { db, range, role, byRole, secret: usageSecret(env), now };
  const [activeAndClicks, firstResponseHours, errors, journey, workflows, automation] = await Promise.all([
    source === "detail" ? perJob(context, from, detailStart) : null,
    firstResponse(context),
    source === "detail" ? detailErrors(context) : totalsErrors(context, from, to),
    journeyFigures(context),
    source === "detail" ? detailWorkflows(context) : totalsWorkflows(context, from, to),
    source === "detail" ? automationCandidates(context) : null,
  ]);
  return {
    ...base,
    status: "ok",
    headline: {
      activePerJob: activeAndClicks?.active ?? detailOnly,
      clicksPerJob: activeAndClicks?.clicks ?? detailOnly,
      firstResponseHours,
      errors,
    },
    journey,
    workflows,
    automation: automation ? { available: true, rows: automation } : { available: false, rows: [] },
  };
}

type Context = {
  db: DbLike;
  range: Range;
  role: string | null;
  byRole: (column?: SQL) => SQL;
  secret: string | null;
  now: Date;
};
const inRange = (range: Range, column: SQL = sql`occurred_at`) =>
  sql`${column} >= ${range.from.toISOString()}::timestamptz and ${column} < ${range.to.toISOString()}::timestamptz`;

// ---- Headline figures --------------------------------------------------------------------------

// Leads first moved to Closed in the range: the jobs booked then.
async function bookedJobCodes(context: Context, range: Range) {
  if (!context.secret) return [];
  const booked = await rows<{ lead_id: string }>(context.db, sql`
    select lead_id::text as lead_id from (
      select ${leadStatusHistory.leadId} as lead_id, min(${leadStatusHistory.createdAt}) as closed_at
        from ${leadStatusHistory} where ${leadStatusHistory.toStatus} = 'closed' group by 1) closed
     where ${inRange(range, sql`closed_at`)}
     limit 500`);
  const secret = context.secret;
  return Promise.all(booked.map((row) => usageCode(secret, "job", `lead:${row.lead_id}`)));
}

// Median active time and clicks per booked job (all the detail kept for the
// job, lead and event alike, so time after the event is made counts for the
// same job), and the change from the range before.
async function perJob(context: Context, from: string, detailStart: string) {
  const figures = async (range: Range) => {
    const codes = await bookedJobCodes(context, range);
    if (!codes.length) return { active: null, clicks: null, people: 0 };
    const list = sql`array[${sql.join(codes.map((code) => sql`${code}`), sql`, `)}]::text[]`;
    const jobs = await rows<{ job_code: string | null; total: number; active_ms: number; clicks: number; people: number }>(context.db, sql`
      select job_code, grouping(job_code) as total,
             coalesce(sum(duration_ms) filter (where kind = 'active'), 0)::float8 as active_ms,
             count(*) filter (where kind = 'click')::int as clicks, count(distinct person_code)::int as people
        from ${usageEvents} where job_code = any(${list}) and kind in ('active', 'click') ${context.byRole()}
       group by grouping sets ((job_code), ())`);
    const perJobRows = jobs.filter((row) => Number(row.total) === 0);
    return {
      active: median(perJobRows.map((row) => Number(row.active_ms))),
      clicks: median(perJobRows.map((row) => Number(row.clicks))),
      people: Number(jobs.find((row) => Number(row.total) === 1)?.people ?? 0),
    };
  };
  const length = context.range.to.getTime() - context.range.from.getTime();
  const before = { from: new Date(context.range.from.getTime() - length), to: context.range.from };
  const beforeFrom = addLocalDays(from, -Math.round(length / 86_400_000));
  const [current, previous] = await Promise.all([
    figures(context.range),
    beforeFrom >= detailStart ? figures(before) : null,
  ]);
  if (!enough(current.people)) return { active: few, clicks: few };
  const change = (now: number | null, then: number | null | undefined) =>
    now === null || then === null || then === undefined || (previous && !enough(previous.people)) ? null : now - then;
  return {
    active: ok({ median: current.active, change: change(current.active, previous?.active) }),
    clicks: ok({ median: current.clicks, change: change(current.clicks, previous?.clicks) }),
  };
}

// Median working hours from a lead's arrival to its first response, for
// leads that arrived in the range. Working hours are Monday to Friday,
// WORKING_DAY, New York time.
async function firstResponse(context: Context): Promise<UsageCell<number | null>> {
  const start = sql.raw(`time '${WORKING_DAY.start}'`);
  const end = sql.raw(`time '${WORKING_DAY.end}'`);
  const [row] = await rows<{ median: number | null; people: number; leads: number }>(context.db, sql`
    with cohort as (
      select ${leads.id} as id, ${leads.receivedAt} as received_at, ${leads.firstRespondedAt} as responded_at
        from ${leads}
       where ${inRange(context.range, sql`${leads.receivedAt}`)} and ${leads.firstRespondedAt} is not null
         and ${leads.mergedIntoLeadId} is null
    ), responder as (
      select distinct on (h.lead_id) h.lead_id, h.created_by
        from ${leadStatusHistory} h join cohort c on c.id = h.lead_id
       where h.from_status = 'inquiry' and h.to_status <> 'lost'
       order by h.lead_id, h.created_at
    ), timed as (
      select r.created_by, u.role,
             (select coalesce(sum(greatest(0, extract(epoch from
                       least(c.responded_at, (d::date + ${end}) at time zone ${tz})
                     - greatest(c.received_at, (d::date + ${start}) at time zone ${tz})))), 0) / 3600.0
                from generate_series((c.received_at at time zone ${tz})::date, (c.responded_at at time zone ${tz})::date, interval '1 day') d
               where extract(isodow from d) < 6) as hours
        from cohort c left join responder r on r.lead_id = c.id left join ${users} u on u.id = r.created_by
    )
    select percentile_cont(0.5) within group (order by hours)::float8 as median,
           count(distinct created_by)::int as people, count(*)::int as leads
      from timed where true ${context.byRole(sql`timed.role`)}`);
  if (!row || Number(row.leads) === 0) return ok(null);
  return enough(Number(row.people)) ? ok(Math.round(Number(row.median) * 10) / 10) : few;
}

type ErrorRow = { name: string | null; total: number; n: number; people: number };
const errorCell = (list: ErrorRow[]) => {
  const total = list.find((row) => Number(row.total) === 1);
  if (!total || Number(total.n) === 0) return ok({ count: 0, top: null });
  if (!enough(Number(total.people))) return few;
  const top = list.filter((row) => Number(row.total) === 0 && row.name)
    .sort((a, b) => Number(b.n) - Number(a.n))[0];
  return ok({ count: Number(total.n), top: top ? { name: top.name!, count: Number(top.n) } : null });
};

async function detailErrors(context: Context) {
  return errorCell(await rows<ErrorRow>(context.db, sql`
    select name, grouping(name) as total, count(*)::int as n, count(distinct person_code)::int as people
      from ${usageEvents} where kind = 'error' and ${inRange(context.range)} ${context.byRole()}
     group by grouping sets ((name), ())`));
}

async function totalsErrors(context: Context, from: string, to: string) {
  return errorCell(await rows<ErrorRow>(context.db, sql`
    select nullif(name, '') as name, grouping(name) as total, coalesce(sum(events), 0)::int as n, coalesce(max(people), 0)::int as people
      from ${usageDailyTotals} where kind = 'error' and day >= ${from}::date and day <= ${to}::date ${context.byRole()}
     group by grouping sets ((name), ())`));
}

// ---- Journey -----------------------------------------------------------------------------------

// Leads that arrived in the range, how many reached each step (a later
// step counts as reaching the ones before it), and the median hours from the
// step before. A step counts the person who made the change; with a role,
// only that role's changes count. Inquiry involves no person.
async function journeyFigures(context: Context): Promise<NonNullable<UsageReport["journey"]>> {
  const found = await rows<{ step: JourneyStep; leads: number; median_hours: number | null; people: number }>(context.db, sql`
    with cohort as (
      select ${leads.id} as id, ${leads.receivedAt} as received_at from ${leads}
       where ${inRange(context.range, sql`${leads.receivedAt}`)} and ${leads.mergedIntoLeadId} is null
    ), history as (
      select h.lead_id, h.from_status, h.to_status, h.created_at, h.created_by
        from ${leadStatusHistory} h join cohort c on c.id = h.lead_id
    ), steps as (
      select id as lead_id, 'inquiry' as step, 0 as ord, received_at as at, null::uuid as by from cohort
      union all (select distinct on (lead_id) lead_id, 'first_response', 1, created_at, created_by from history
                  where from_status = 'inquiry' and to_status <> 'lost' order by lead_id, created_at)
      union all (select distinct on (lead_id) lead_id, 'proposal_sent', 2, created_at, created_by from history
                  where to_status in ('p_sent', 'negotiation', 'closing', 'closed') order by lead_id, created_at)
      union all (select distinct on (lead_id) lead_id, 'closing', 3, created_at, created_by from history
                  where to_status in ('closing', 'closed') order by lead_id, created_at)
      union all (select distinct on (lead_id) lead_id, 'closed', 4, created_at, created_by from history
                  where to_status = 'closed' order by lead_id, created_at)
    ), timed as (
      select s.step, s.ord, s.by, u.role,
             greatest(0, extract(epoch from s.at - lag(s.at) over (partition by s.lead_id order by s.ord)) / 3600.0) as hours
        from steps s left join ${users} u on u.id = s.by
    )
    select step, count(*)::int as leads, percentile_cont(0.5) within group (order by hours)::float8 as median_hours,
           count(distinct by)::int as people
      from timed where step = 'inquiry' ${context.role ? sql`or timed.role = ${context.role}` : sql`or true`}
     group by step`);
  return journeySteps.map((step) => {
    const row = found.find((each) => each.step === step);
    const leadCount = Number(row?.leads ?? 0);
    const hours = num(row?.median_hours);
    // Inquiry is leads arriving: no person is involved.
    if (step !== "inquiry" && leadCount > 0 && !enough(Number(row?.people ?? 0))) return { step, figure: few };
    return { step, figure: ok({ leads: leadCount, medianHours: step === "inquiry" || hours === null ? null : Math.round(hours * 10) / 10 }) };
  });
}

// ---- Workflows ---------------------------------------------------------------------------------

const workflowValues = () => sql.join(usageWorkflowKeys.map((key) =>
  sql`(${key}, ${usageWorkflows[key].start}, ${usageWorkflows[key].end})`), sql`, `);

// Runs of each workflow that started in the range: from the first start step
// since the last end step (or since a start that was abandoned) to the next
// end step on the same job within WORKFLOW_ABANDON_DAYS days. Completed runs
// give the medians; a run still open after that many days is abandoned.
async function detailWorkflows(context: Context): Promise<NonNullable<UsageReport["workflows"]>> {
  const abandon = sql.raw(`interval '${WORKFLOW_ABANDON_DAYS} days'`);
  const lookback = new Date(context.range.from.getTime() - WORKFLOW_ABANDON_DAYS * 86_400_000).toISOString();
  const found = await rows<{ workflow: UsageWorkflow; completed: number; abandoned: number; median_active_ms: number | null;
    median_clicks: number | null; repeats_per_run: number | null; errors: number; people: number }>(context.db, sql`
    with wf(workflow, start_name, end_name) as (values ${workflowValues()}),
    marks as (
      select wf.workflow, e.job_code, e.occurred_at, e.person_code, e.name = wf.end_name as is_end
        from ${usageEvents} e join wf on e.name in (wf.start_name, wf.end_name)
       where e.kind = 'step' and e.job_code is not null and e.occurred_at >= ${lookback}::timestamptz ${context.byRole(sql`e.role`)}
    ), ordered as (
      select *, lag(is_end) over w as prev_end, lag(occurred_at) over w as prev_at,
             min(case when is_end then occurred_at end) over (w rows between 1 following and unbounded following) as next_end
        from marks window w as (partition by workflow, job_code order by occurred_at)
    ), runs as (
      select workflow, job_code, occurred_at as started_at, person_code,
             case when next_end <= occurred_at + ${abandon} then next_end end as ended_at
        from ordered
       where not is_end and (prev_end is null or prev_end or prev_at < occurred_at - ${abandon})
         and ${inRange(context.range)}
    ), stats as (
      select r.workflow, r.started_at, r.ended_at, r.person_code,
             coalesce(sum(e.duration_ms) filter (where e.kind = 'active'), 0) as active_ms,
             count(e.id) filter (where e.kind = 'click') as clicks,
             coalesce(sum(e.count) filter (where e.kind = 'repeat'), 0) as repeats,
             count(e.id) filter (where e.kind = 'error') as errors
        from runs r left join ${usageEvents} e
          on e.job_code = r.job_code and e.occurred_at >= r.started_at
         and e.occurred_at <= coalesce(r.ended_at, r.started_at + ${abandon}) ${context.byRole(sql`e.role`)}
       group by r.workflow, r.job_code, r.started_at, r.ended_at, r.person_code
    )
    select workflow,
           count(*) filter (where ended_at is not null)::int as completed,
           count(*) filter (where ended_at is null and started_at < ${context.now.toISOString()}::timestamptz - ${abandon})::int as abandoned,
           percentile_cont(0.5) within group (order by active_ms) filter (where ended_at is not null)::float8 as median_active_ms,
           percentile_cont(0.5) within group (order by clicks) filter (where ended_at is not null)::float8 as median_clicks,
           avg(repeats) filter (where ended_at is not null or started_at < ${context.now.toISOString()}::timestamptz - ${abandon})::float8 as repeats_per_run,
           coalesce(sum(errors), 0)::int as errors,
           count(distinct person_code)::int as people
      from stats group by workflow`);
  return usageWorkflowKeys.map((workflow) => {
    const row = found.find((each) => each.workflow === workflow);
    if (!row) return { workflow, completed: ok(0), abandoned: ok(0), medianActiveMs: ok(null), medianClicks: ok(null), repeatsPerRun: ok(null), errors: ok(0) };
    if (!enough(Number(row.people)))
      return { workflow, completed: few, abandoned: few, medianActiveMs: few, medianClicks: few, repeatsPerRun: few, errors: few };
    const repeats = num(row.repeats_per_run);
    return {
      workflow,
      completed: ok(Number(row.completed)),
      abandoned: ok(Number(row.abandoned)),
      medianActiveMs: ok(num(row.median_active_ms)),
      medianClicks: ok(num(row.median_clicks)),
      repeatsPerRun: ok(repeats === null ? null : Math.round(repeats * 10) / 10),
      errors: ok(Number(row.errors)),
    };
  });
}

// From the daily totals only the end steps can be counted: completed runs.
async function totalsWorkflows(context: Context, from: string, to: string): Promise<NonNullable<UsageReport["workflows"]>> {
  const found = await rows<{ name: string; n: number; people: number }>(context.db, sql`
    select name, coalesce(sum(events), 0)::int as n, coalesce(max(people), 0)::int as people
      from ${usageDailyTotals}
     where kind = 'step' and day >= ${from}::date and day <= ${to}::date
       and name = any(${sql`array[${sql.join(usageWorkflowKeys.map((key) => sql`${usageWorkflows[key].end}`), sql`, `)}]::text[]`})
       ${context.byRole()}
     group by name`);
  return usageWorkflowKeys.map((workflow) => {
    const row = found.find((each) => each.name === usageWorkflows[workflow].end);
    const completed = !row ? ok(0) : enough(Number(row.people)) ? ok(Number(row.n)) : few;
    return { workflow, completed, abandoned: detailOnly, medianActiveMs: detailOnly, medianClicks: detailOnly, repeatsPerRun: detailOnly, errors: detailOnly };
  });
}

// ---- Automation candidates ---------------------------------------------------------------------

// Two or three steps in a row on the same job by the same person, each within
// SEQUENCE_GAP_MINUTES of the one before, that at least USAGE_MIN_PEOPLE
// people did at least SEQUENCE_MIN_TIMES times in the range. "of" is how
// often the first step happened. Longest total time first.
async function automationCandidates(context: Context): Promise<NonNullable<UsageReport["automation"]>["rows"]> {
  const gap = sql.raw(`interval '${SEQUENCE_GAP_MINUTES} minutes'`);
  const found = await rows<{ sequence: string[]; times: number; first_count: number; median_ms: number; total_ms: number }>(context.db, sql`
    with named as (
      select person_code, job_code, occurred_at, name from ${usageEvents}
       where kind = 'step' and job_code is not null and ${inRange(context.range)} ${context.byRole()}
    ), seq as (
      select person_code, name as a, occurred_at as a_at,
             lead(name, 1) over w as b, lead(occurred_at, 1) over w as b_at,
             lead(name, 2) over w as c, lead(occurred_at, 2) over w as c_at
        from named window w as (partition by person_code, job_code order by occurred_at)
    ), runs as (
      select array[a, b] as sequence, person_code, extract(epoch from b_at - a_at) * 1000 as ms from seq
       where b is not null and b <> a and b_at - a_at <= ${gap}
      union all
      select array[a, b, c], person_code, extract(epoch from c_at - a_at) * 1000 from seq
       where c is not null and b <> a and c <> b and b_at - a_at <= ${gap} and c_at - b_at <= ${gap}
    ), firsts as (
      select name, count(*)::int as n from named group by name
    )
    select r.sequence, count(*)::int as times, f.n as first_count,
           percentile_cont(0.5) within group (order by r.ms)::float8 as median_ms, sum(r.ms)::float8 as total_ms
      from runs r join firsts f on f.name = r.sequence[1]
     group by r.sequence, f.n
    having count(distinct r.person_code) >= ${USAGE_MIN_PEOPLE} and count(*) >= ${SEQUENCE_MIN_TIMES}
     order by total_ms desc
     limit 10`);
  return found.map((row) => ({
    sequence: row.sequence,
    times: Number(row.times),
    of: Number(row.first_count),
    medianMs: Math.round(Number(row.median_ms)),
    totalMs: Math.round(Number(row.total_ms)),
  }));
}
