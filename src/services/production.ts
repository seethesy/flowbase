import { productionOverviewSchema, type ProductionWindow } from "../../shared/production";
import { request } from "./core";
import { readinessCheckSchema, type ReadinessCheck } from "../../shared/readiness";

export const productionApi = {
  overview: (days: ProductionWindow) => request(productionOverviewSchema, `/api/production/overview?days=${days}`),
  ask: (eventId: string, question: string, dueAt: string | null) => request(readinessCheckSchema.array(), `/api/production/events/${encodeURIComponent(eventId)}/readiness`, "POST", { question, dueAt }),
  readiness: (eventId: string) => request(readinessCheckSchema.array(), `/api/production/events/${encodeURIComponent(eventId)}/readiness`),
  respond: (eventId: string, check: ReadinessCheck, state: "open" | "answered" | "dismissed", response: string) =>
    request(readinessCheckSchema.array(), `/api/production/events/${encodeURIComponent(eventId)}/readiness/${encodeURIComponent(check.key)}`,
      "POST", { signature: check.signature, state, response }),
};
