import {
  eventFinancialsSchema,
  type CostLineInput,
  type CostsCompleteInput,
  type EventRevenueInput,
  type NewCostLineInput,
} from "../../shared/event-financials";
import { at, request } from "./core";

// A Finished event's revenue and costs. Every call answers with the whole card.
const base = (eventId: string) => at("events", eventId, "financials");
const line = (eventId: string, lineId: string, action = "") =>
  `${base(eventId)}/costs/${encodeURIComponent(lineId)}${action && `/${action}`}`;
export const eventFinancialsApi = {
  get: (eventId: string) => request(eventFinancialsSchema, base(eventId)),
  saveRevenue: (eventId: string, input: EventRevenueInput) =>
    request(eventFinancialsSchema, base(eventId), "PUT", input),
  saveCostsComplete: (eventId: string, input: CostsCompleteInput) =>
    request(eventFinancialsSchema, `${base(eventId)}/costs-complete`, "PUT", input),
  addCost: (eventId: string, input: NewCostLineInput) =>
    request(eventFinancialsSchema, `${base(eventId)}/costs`, "POST", input),
  updateCost: (eventId: string, lineId: string, input: CostLineInput) =>
    request(eventFinancialsSchema, line(eventId, lineId), "PUT", input),
  archiveCost: (eventId: string, lineId: string) =>
    request(eventFinancialsSchema, line(eventId, lineId, "archive"), "POST", {}),
};
