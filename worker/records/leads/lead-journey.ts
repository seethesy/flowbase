import { sql, type SQL } from "drizzle-orm";
import { stepStatuses, WORKING_DAY } from "../../../shared/lead-journey";
import { BUSINESS_TIME_ZONE } from "../../../shared/time";
import { leadStatusHistory } from "../../db/schema";

// The lead journey (shared/lead-journey.ts) in SQL, for every report that
// follows it.

const listed = (statuses: readonly string[]) => sql.join(statuses.map((status) => sql`${status}`), sql`, `);
const firstMoveTo = (step: keyof typeof stepStatuses, order: number) =>
  sql`(select distinct on (lead_id) lead_id, ${step}::text, ${sql.raw(String(order))}, created_at, created_by, id, from_status is not null from history
        where to_status in (${listed(stepStatuses[step])}) order by lead_id, created_at)`;

// The CTEs `history` and `steps`, for a query whose CTE `cohort` has each lead's
// `id` and `received_at`: a row for every step a lead reached, when it first did
// (`at`), who moved it (`by`), the history row that did (`move`: one move can
// reach several steps at once) and whether it was a move at all (`moved`; a
// record imported at a later status never moved there).
export const journeyCtes: SQL = sql`
    history as (
      select h.id, h.lead_id, h.from_status, h.to_status, h.created_at, h.created_by
        from ${leadStatusHistory} h join cohort c on c.id = h.lead_id
    ), steps as (
      select id as lead_id, 'inquiry' as step, 0 as ord, received_at as at, null::uuid as by, null::uuid as move, true as moved from cohort
      union all (select distinct on (lead_id) lead_id, 'first_response', 1, created_at, created_by, id, true from history
                  where from_status = 'inquiry' and to_status <> 'lost' order by lead_id, created_at)
      union all ${firstMoveTo("proposal_sent", 2)}
      union all ${firstMoveTo("closing", 3)}
      union all ${firstMoveTo("closed", 4)}
    )`;

const zone = sql.raw(`'${BUSINESS_TIME_ZONE}'`);
const opens = sql.raw(`time '${WORKING_DAY.start}'`);
const shuts = sql.raw(`time '${WORKING_DAY.end}'`);

// The working hours between two instants: Monday to Friday, WORKING_DAY, New York time.
export const workingHours = (from: SQL, to: SQL): SQL =>
  sql`(select coalesce(sum(greatest(0, extract(epoch from
              least(${to}, (d::date + ${shuts}) at time zone ${zone})
            - greatest(${from}, (d::date + ${opens}) at time zone ${zone})))), 0) / 3600.0
         from generate_series((${from} at time zone ${zone})::date, (${to} at time zone ${zone})::date, interval '1 day') d
        where extract(isodow from d) < 6)`;
