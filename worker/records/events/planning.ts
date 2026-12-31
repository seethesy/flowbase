import { and, asc, eq } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { mayRetryPreparationStep } from "../../../shared/policy";
import {
  planningStepLabels,
  planningStepSchema,
  planningSteps,
  type PlanningProgress,
  type PlanningStep,
} from "../../../shared/planning";
import { counted } from "../../../shared/plural";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { eventPlanning, eventPlanningSteps } from "../../db/schema";
import { ApiError, notFound, staffReason } from "../../hono";
import { enqueueJob, type JobRegistry, type JobRow } from "../../jobs/queue";
import { findVisibleEvent } from "./events";
import { syncEventHolds } from "./holds";
import { generateKitchenMenu } from "../kitchen/kitchen-menu";
import { generatePullList } from "./pull-list";
import { requestEventRecompute } from "../inventory/allocations";
import { ensureBeoDraft } from "../beo/beo";
import { events } from "../../db/schema";

// An event's preparation steps. They run on their own, once,
// when the event first reaches Confirmed; nobody presses a button. One small job per
// step keeps each inside the cron's CPU budget; each is retryable and idempotent.
// A failed step shows on the event's History with Retry for the Admin.

export const PLANNING_STEP_JOB = "planning.step";

const runners: Partial<
  Record<PlanningStep, (tx: DbLike, eventId: string) => Promise<string>>
> = {
  holds: async (tx, eventId) => {
    await syncEventHolds(tx, eventId, { reevaluateAll: true });
    return "Rental holds are confirmed.";
  },
  pull_list: async (tx, eventId) => {
    const done = await generatePullList(tx, null, eventId);
    return `${counted(done.added, "line")} added.`;
  },
  kitchen_menu: async (tx, eventId) => {
    const done = await generateKitchenMenu(tx, null, eventId);
    return `${counted(done.added, "dish", "dishes")} added.`;
  },
  requirements: async (tx, eventId) => {
    await requestEventRecompute(tx, eventId);
    return "Ingredient, bar and supply allocation queued.";
  },
  beo_draft: async (tx, eventId) => {
    // The person who booked the event owns the draft; when the system booked
    // it, the event's salesperson, else whoever made the event. An event with
    // none of them still gets its draft, which nobody owns.
    const [run] = await tx.select({ startedBy: eventPlanning.startedBy })
      .from(eventPlanning).where(eq(eventPlanning.eventId, eventId));
    const [event] = await tx.select({ salesperson: events.assignedSalespersonId, createdBy: events.createdBy })
      .from(events).where(eq(events.id, eventId));
    const owner = run?.startedBy ?? event?.salesperson ?? event?.createdBy ?? null;
    const created = await ensureBeoDraft(tx, owner, eventId);
    return created ? "BEO draft created." : "BEO draft already exists.";
  },
  calendar: async (tx, eventId) => {
    // The calendar is a live view of events, tasks, holds and shifts. Reading the
    // event confirms the source is present; there is no cached row to refresh.
    const [event] = await tx.select({ id: events.id }).from(events).where(eq(events.id, eventId));
    if (!event) throw notFound("Event");
    return "Calendar is current.";
  },
};

export const startsAsSkipped = (step: PlanningStep) => !runners[step];

// The steps' progress: the History section lists a failed step, with Retry for
// the Admin.
export async function getPlanningProgress(
  db: Db,
  actor: Actor,
  eventId: string,
): Promise<PlanningProgress> {
  await findVisibleEvent(db, actor, eventId);
  const [run] = await db.select().from(eventPlanning).where(eq(eventPlanning.eventId, eventId));
  const rows = await db
    .select()
    .from(eventPlanningSteps)
    .where(eq(eventPlanningSteps.eventId, eventId))
    .orderBy(asc(eventPlanningSteps.createdAt));
  const steps = planningSteps.flatMap((step) => {
    const row = rows.find((candidate) => candidate.step === step);
    if (!row) return [];
    return [
      {
        step,
        label: planningStepLabels[step],
        status: row.status,
        detail: row.detail,
        completedAt: row.completedAt?.toISOString() ?? null,
      },
    ];
  });
  return {
    eventId,
    started: Boolean(run),
    startedAt: run?.startedAt.toISOString() ?? null,
    startedBy: run?.startedBy ?? null,
    steps,
    complete: steps.length > 0 && steps.every((s) => s.status === "done" || s.status === "skipped"),
    canRetry: mayRetryPreparationStep(actor),
  };
}

const stepJob = (eventId: string, step: PlanningStep, attempt = "") => ({
  type: PLANNING_STEP_JOB,
  payload: { eventId, step },
  idempotencyKey: `${PLANNING_STEP_JOB}:${eventId}:${step}${attempt}`,
});

// Called inside the status change that moves an event to Confirmed. The
// first time, it records the run and queues one job per step; after that it does
// nothing, so an event that leaves Confirmed and returns makes no second
// set. actor is null when the system moved the event.
export async function startEventPreparation(tx: DbLike, eventId: string, actor: Actor | null) {
  const by = actor?.userId ?? null;
  const [created] = await tx
    .insert(eventPlanning)
    .values({ eventId, startedBy: by, createdBy: by, updatedBy: by })
    .onConflictDoNothing({ target: eventPlanning.eventId })
    .returning();
  if (!created) return false;
  for (const step of planningSteps) {
    const skipped = startsAsSkipped(step);
    await tx.insert(eventPlanningSteps).values({
      eventId,
      step,
      status: skipped ? "skipped" : "pending",
      detail: skipped ? "Not available yet." : "",
      completedAt: skipped ? new Date() : null,
      createdBy: by,
      updatedBy: by,
    });
    if (!skipped) await enqueueJob(tx, stepJob(eventId, step));
  }
  await writeAudit(tx, actor, {
    entityType: "event_planning",
    entityId: created.id,
    action: "create",
    before: null,
    after: { eventId, startedAt: created.startedAt.toISOString() },
  });
  return true;
}

// Retry for the Admin on a step that failed.
export async function retryPreparationStep(db: Db, actor: Actor, eventId: string, rawStep: string) {
  if (!mayRetryPreparationStep(actor)) throw new ApiError(403, "FORBIDDEN", "You don't have access to this.");
  const parsed = planningStepSchema.safeParse(rawStep);
  if (!parsed.success) throw new ApiError(404, "NOT_FOUND", "Step not found.");
  const step = parsed.data;
  await findVisibleEvent(db, actor, eventId);
  await db.transaction(async (tx) => {
    const where = and(eq(eventPlanningSteps.eventId, eventId), eq(eventPlanningSteps.step, step));
    const [row] = await tx.select().from(eventPlanningSteps).where(where).for("update");
    if (!row) throw new ApiError(404, "NOT_FOUND", "Step not found.");
    if (row.status !== "failed") throw new ApiError(409, "NOT_FAILED", "Only a step that failed can be retried.");
    await tx.update(eventPlanningSteps).set({ status: "pending", detail: "", updatedBy: actor.userId }).where(where);
    await enqueueJob(tx, stepJob(eventId, step, `:retry:${Date.now()}`));
  });
  return getPlanningProgress(db, actor, eventId);
}

const stepOf = (job: JobRow) => {
  const { eventId, step } = job.payload as { eventId: string; step: PlanningStep };
  return { eventId, step, where: and(eq(eventPlanningSteps.eventId, eventId), eq(eventPlanningSteps.step, step)) };
};

// One step's job. Each run is safe to repeat; a failure is recorded and the job
// retries with backoff. A step left "running" by a run that ended has failed too;
// one that was done before its run ended stays done.
export function registerPlanning(registry: JobRegistry) {
  registry.register(PLANNING_STEP_JOB, async (job, { db }) => {
    const { eventId, step, where } = stepOf(job);
    const run = runners[step];
    if (!run) return;
    await db.update(eventPlanningSteps).set({ status: "running" }).where(where);
    try {
      await db.transaction(async (tx) => {
        const text = await run(tx, eventId);
        await tx
          .update(eventPlanningSteps)
          .set({ status: "done", detail: text, completedAt: new Date() })
          .where(where);
      });
    } catch (error) {
      await db
        .update(eventPlanningSteps)
        .set({ status: "failed", detail: staffReason(error, "Something unexpected stopped this step.") })
        .where(where);
      throw error;
    }
  }, async (job, reason, { db }) => {
    await db.update(eventPlanningSteps).set({ status: "failed", detail: reason })
      .where(and(stepOf(job).where, eq(eventPlanningSteps.status, "running")));
  });
}
