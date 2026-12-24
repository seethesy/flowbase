import { pricingBaselineSchema, simulatorProposalSchema } from "../../shared/pricing-simulator";
import { query, request } from "./core";

// Analytics › Operations' Pricing Simulator: what it starts from. It only reads.
export const pricingSimulatorApi = {
  proposals: (search?: string) => request(simulatorProposalSchema.array(), `/api/analytics/pricing-simulator/proposals${query({ search })}`),
  baseline: (kind: "event" | "proposal", id: string) => request(pricingBaselineSchema, `/api/analytics/pricing-simulator/baseline${query({ [kind]: id })}`),
};
