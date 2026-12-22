import { eventStatusSchema, type EventStatus } from "./core-records";

// Event lifecycle: Pending → Confirmed → Finished, or Canceled. An event
// made from a lead follows the lead: Pending while the lead is at Closing,
// Confirmed once it is Closed, Canceled when the lead moves back or is lost;
// a person who cancels the event moves the lead to Lost with it.
// The night after its date a Confirmed event becomes Finished
// (worker/records/events/finish-past.ts); closeout doesn't change the status.
// The system moves an event along the forward chain automatically; those
// moves are the only ones it may make. A person may override to any other status
// at any time, and only Admin or the event's salesperson may do that.

const chain = eventStatusSchema.options.filter((status) => status !== "canceled");

// Automatic moves: the next status in the chain, or Canceled from any status
// before Finished. Finished and Canceled are final for the system.
export function automaticNextStatuses(from: EventStatus): EventStatus[] {
  const index = chain.indexOf(from as (typeof chain)[number]);
  if (index < 0 || index === chain.length - 1) return [];
  return [chain[index + 1], "canceled"];
}

export const isAutomaticTransition = (from: EventStatus, to: EventStatus) =>
  automaticNextStatuses(from).includes(to);

// Manual overrides: Admin on any event, a salesperson on an event assigned to them.
export { mayOverrideStatus } from "./policy";
