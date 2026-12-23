import { pipelineLabels } from "../pipeline";
import { proposalPath } from "../proposals";
import { can } from "../policy";
import { type SourceDef } from "./types";

export const proposalFields: SourceDef = {
  key: "proposals",
  label: "Proposals",
  readAction: "proposals.read",
  // Proposals are listed per event: GET /api/proposals?eventId=<id>. As a main
  // list, cards read the sales tracker's rows instead (see worker/fields.ts).
  listPath: "/api/proposals",
  detailPath: (id) => `/api/proposals/${encodeURIComponent(id)}`,
  recordRoute: (row) =>
    typeof row.id === "string" ? proposalPath(row.id) : null,
  titleField: "title",
  fields: [
    { key: "title", label: "Proposal", type: "text", required: true, sortable: true, filterable: true },
    {
      // A proposal has no status of its own.
      key: "leadStatus",
      label: "Lead status",
      type: "status",
      options: { labels: pipelineLabels, copyId: "labels.pipeline-status", pill: true },
      sortable: true,
      filterable: true,
    },
    { key: "assignedSalesperson", label: "Salesperson", type: "person", sortable: true, filterable: true },
    { key: "currentVersion", label: "Version", type: "number", sortable: true },
    // At a glance tiles on the proposal page (the page fills them in).
    { key: "event", label: "Event", type: "text" },
    { key: "client", label: "Client", type: "text" },
    { key: "date", label: "Date", type: "text" },
    { key: "venue", label: "Venue", type: "text" },
    { key: "guests", label: "Guests", type: "text" },
    { key: "total", label: "Total", type: "money" },
    { key: "beo", label: "BEO", type: "text", read: (actor) => can(actor, "beos.read") },
    { key: "sentAt", label: "Sent", type: "datetime", sortable: true, filterable: true },
    { key: "createdAt", label: "Created", type: "datetime", sortable: true, filterable: true },
    { key: "updatedAt", label: "Last updated", type: "datetime", sortable: true, filterable: true },
  ],
};
