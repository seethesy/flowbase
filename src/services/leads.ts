import { z } from "zod";
import {
  leadDashboardSchema,
  leadDuplicateSchema,
  leadOwnerSchema,
  leadBeoSchema,
  leadSchema,
  leadStatusChangeEntrySchema,
  type LeadManualInput,
  type LeadStatusChange,
  type LeadUpdateInput,
  type LeadWarningKind,
} from "../../shared/leads";
import { historyEntrySchema } from "../../shared/audit";
import { at, query, request, requestPage } from "./core";
import { usageStep } from "../app/usage";

// Client for the leads API (and duplicates). A lead's page is /leads/:id.
type LeadFilter = {
  status?: string;
  // The heading whose statuses the list keeps to.
  heading?: "leads" | "sales";
  source?: string;
  assigned?: string;
  sort?: string;
  direction?: "asc" | "desc";
  channel?: string;
  needsReview?: boolean;
  triage?: boolean;
  search?: string;
};

export const leadsApi = {
  list: (filter: LeadFilter = {}, cursor?: string) =>
    requestPage(leadSchema, `/api/leads${query({ ...filter, cursor })}`),
  create: (input: LeadManualInput) =>
    request(leadSchema, "/api/leads", "POST", input).then((lead) => {
      usageStep("lead.created", { kind: "lead", id: lead.id });
      return lead;
    }),
  get: (id: string) => request(leadSchema, at("leads", id)),
  update: (id: string, input: LeadUpdateInput) => request(leadSchema, at("leads", id), "PUT", input),
  // The lead's status changes, newest first.
  statusChanges: (id: string, cursor?: string) =>
    requestPage(leadStatusChangeEntrySchema, `${at("leads", id, "status-changes")}${query({ cursor })}`),
  // Who changed what on the lead, newest first.
  history: (id: string, cursor?: string) =>
    requestPage(historyEntrySchema, `${at("leads", id, "history")}${query({ cursor })}`),
  // The BEO of each of the lead's events, newest first.
  beos: (id: string) => request(leadBeoSchema.array(), at("leads", id, "beos")),
  // The whole list of salespeople, in order (the first is the lead
  // salesperson; empty clears them all).
  assign: (id: string, salespeopleIds: string[]) =>
    request(leadSchema, at("leads", id, "assign"), "POST", {
      salespeopleIds,
    }),
  // One person added to several leads, or taken off them; the others stay.
  changeSalesperson: (leadIds: string[], userId: string, add: boolean) =>
    request(leadSchema.array(), "/api/leads/assign", "POST", {
      leadIds,
      [add ? "addSalespersonId" : "removeSalespersonId"]: userId,
    }),
  setStatus: (id: string, change: LeadStatusChange) =>
    request(leadSchema, at("leads", id, "status"), "POST", change).then((lead) => {
      usageStep("lead.status-changed", { kind: "lead", id });
      return lead;
    }),
  dashboard: (range: { from?: string; to?: string } = {}) =>
    request(leadDashboardSchema, `/api/leads/dashboard${query(range)}`),
  owners: () => request(leadOwnerSchema.array(), "/api/leads/owners"),
  // The competitors entered on lost leads.
  competitors: () => request(z.string().array(), "/api/leads/competitors"),
  duplicates: (cursor?: string) =>
    requestPage(leadDuplicateSchema, `/api/leads/duplicates${query({ cursor })}`),
  // Returns the kept lead.
  merge: (duplicateId: string, keepLeadId: string) =>
    request(leadSchema, at("leads/duplicates", duplicateId, "merge"), "POST", {
      keepLeadId,
    }),
  // Links the matched client to the record; returns the record.
  linkClient: (duplicateId: string) =>
    request(leadSchema, at("leads/duplicates", duplicateId, "link-client"), "POST", {}),
  dismiss: (duplicateId: string) =>
    request(z.null(), at("leads/duplicates", duplicateId, "dismiss"), "POST", {}),
  // Dismisses one of the record's warnings for everyone; returns it.
  dismissWarning: (id: string, kind: LeadWarningKind) =>
    request(leadSchema, at("leads", id, `warnings/${kind}/dismiss`), "POST", {}),
};
