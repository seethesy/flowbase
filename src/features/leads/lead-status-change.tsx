import type { ReactNode } from "react";
import type { Actor } from "../../../shared/access";
import type { Lead, LeadStatus } from "../../../shared/leads";
import { mayOverrideLeadStatus } from "../../../shared/policy";
import { Plural, T } from "../../app/copy";
import { showToast } from "../../components/shared/toast";
import { leadsApi } from "../../services/leads";
import { usageStep } from "../../app/usage";
import { confirmLost } from "../events/record-confirm";
import { useLeadMove, type LeadMoveAnswers } from "./lead-move";

// A person changing a lead's status, the same way wherever it is picked, with
// the questions lead-move.tsx asks. A change that makes the lead's event (the
// first move to Closing or Closed) says "Event created", with Open going to
// the event.
// Several leads moved at once (a list's selection) ask only Lost's question,
// once for them all, and say how many events were made.

// Admin and the lead's salespeople may set any status from any status; anyone
// else moves a lead along the pipeline's own steps.
export const overridesLeadStatus = (actor: Actor | null | undefined, lead: Pick<Lead, "assignedSalespersonId" | "salespeople">) =>
  Boolean(actor && mayOverrideLeadStatus(actor, [lead.assignedSalespersonId, ...(lead.salespeople ?? []).map((person) => person.id)]));

// What the toast says for the event a status change just made.
export const eventCreatedToast = (event: { id: string; name: string }) => ({
  lead: <T id="leads.status-change.event-created">Event created</T>,
  text: event.name,
  href: `/events/${event.id}`,
  check: true,
});

// What it says when one change of several leads made more than one event.
export const eventsCreatedToast = (count: number) => ({
  lead: <T id="leads.status-change.events-created" values={{ count }}>{"{count} events created"}</T>,
  check: true,
});

// What it says when the change made no event.
const statusChangedToast = (count: number) => ({
  lead: <T id="leads.status-change.status-changed">Status changed</T>,
  text: <Plural id="leads.status-change.leads" count={count} one="{count} lead" other="{count} leads" />,
  check: true,
});

type ManyLead = Pick<Lead, "id" | "assignedSalespersonId" | "salespeople"> & Partial<Pick<Lead, "firstRespondedAt">>;

// The change was the lead's first response (it left Inquiry for the first
// time): a workflow step for App usage analytics.
const noteFirstResponse = (before: Partial<Pick<Lead, "firstRespondedAt">>, saved: Lead) => {
  if (before.firstRespondedAt === null && saved.firstRespondedAt) usageStep("lead.first-response", { kind: "lead", id: saved.id });
};

export function useLeadStatusChange({ onSaved, onError }: {
  // The lead as the change left it.
  onSaved: (lead: Lead) => void;
  onError: (message: string) => void;
}): {
  // `override`: the lead's own page, where Admin and the lead's salespeople
  // may set any status from any status.
  change: (lead: Pick<Lead, "id" | "name"> & Partial<Pick<Lead, "firstRespondedAt">>, status: LeadStatus, options?: { override?: boolean }) => Promise<void>;
  // Several leads to one status. `override`: who of them the viewer may move
  // from any status. The leads as the change left them (those that failed are
  // left out, and the first reason goes to `fail`), or null when the person
  // backed out of Lost's question. onSaved isn't called: reload once.
  changeMany: (leads: readonly ManyLead[], status: LeadStatus, options: { override?: (lead: ManyLead) => boolean; fail: (message: string) => void }) => Promise<Lead[] | null>;
  // The question a change is waiting on; render it once on the screen.
  dialog: ReactNode;
} {
  const moves = useLeadMove(onError);
  const change = async (lead: Pick<Lead, "id" | "name"> & Partial<Pick<Lead, "firstRespondedAt">>, status: LeadStatus, options: { override?: boolean } = {}) => {
    onError("");
    await moves.move(lead, status, async (answers: LeadMoveAnswers) => {
      const saved = await leadsApi.setStatus(lead.id, { status, ...answers, ...(options.override && { override: true }) });
      if (saved.eventCreated) showToast(eventCreatedToast(saved.eventCreated));
      noteFirstResponse(lead, saved);
      onSaved(saved);
    });
  };
  const changeMany = async (leads: readonly ManyLead[], status: LeadStatus, options: { override?: (lead: ManyLead) => boolean; fail: (message: string) => void }) => {
    options.fail("");
    const reason = status === "lost" ? await confirmLost({ count: leads.length }) : "";
    if (reason === null) return null;
    const results = await Promise.allSettled(leads.map((lead) =>
      leadsApi.setStatus(lead.id, { status, reason, ...(options.override?.(lead) && { override: true }) })));
    results.forEach((result, index) => { if (result.status === "fulfilled") noteFirstResponse(leads[index], result.value); });
    const saved = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
    const made = saved.flatMap((lead) => (lead.eventCreated ? [lead.eventCreated] : []));
    if (made.length === 1) showToast(eventCreatedToast(made[0]));
    else if (made.length > 1) showToast(eventsCreatedToast(made.length));
    else if (saved.length) showToast(statusChangedToast(saved.length));
    const failed = results.find((result) => result.status === "rejected");
    if (failed) options.fail((failed.reason as Error).message);
    return saved;
  };
  return { change, changeMany, dialog: moves.dialog };
}
