import type { LeadStatus } from "./leads";

// The journey from inquiry to a booked job, read from each lead's status
// history, so a step counts however it happened (a screen, a proposal's move,
// the lead's event). App analytics and the Sales reports both follow it; the
// SQL is worker/records/leads/lead-journey.ts.
export const journeySteps = ["inquiry", "first_response", "proposal_sent", "closing", "closed"] as const;
export type JourneyStep = (typeof journeySteps)[number];

// The first move to one of these statuses reaches the step. Inquiry is the
// lead arriving, and First Response is its first move out of Inquiry, other
// than to Lost.
export const stepStatuses = {
  proposal_sent: ["p_sent", "negotiation", "closing", "closed"],
  closing: ["closing", "closed"],
  closed: ["closed"],
} as const satisfies Partial<Record<JourneyStep, readonly LeadStatus[]>>;

// The step a status is at: a lead there has passed the steps before it, whatever
// its history holds. A Lost lead's status says nothing of how far it came.
export const statusStep: Record<LeadStatus, JourneyStep> = {
  inquiry: "inquiry", pitching: "first_response", p_creation: "first_response",
  p_sent: "proposal_sent", negotiation: "proposal_sent", closing: "closing", closed: "closed", lost: "inquiry",
};

// Working hours for "working hours" figures: Monday to Friday, 9 AM to 5 PM
// New York time.
export const WORKING_DAY = { start: "09:00", end: "17:00" } as const;
export const WORKING_DAY_HOURS = 8;
