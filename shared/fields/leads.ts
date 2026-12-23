import { can } from "../policy";
import { canSeeField } from "../visibility";
import { proposalPath } from "../proposals";
import { leadChannelLabels, leadOpens } from "../leads";
import { pipelineLabels } from "../pipeline";
import { nested, type SourceDef } from "./types";

const pipeline = { labels: pipelineLabels, copyId: "labels.pipeline-status", pill: true };

export const leadFields: SourceDef = {
  key: "leads",
  label: "Leads",
  readAction: "leads.read",
  listPath: "/api/leads",
  detailPath: (id) => `/api/leads/${encodeURIComponent(id)}`,
  // A lead opens its event once it has one, else its own page.
  recordRoute: (row) => (typeof row.id === "string" ? leadOpens(row as Parameters<typeof leadOpens>[0]) : null),
  titleField: "name",
  relations: [
    {
      key: "tasks",
      label: "Tasks",
      source: "tasks",
      path: (id) => `/api/tasks?leadId=${encodeURIComponent(id)}&includeDone=true`,
    },
    {
      key: "proposals",
      label: "Proposals",
      source: "proposals",
      path: (id) => `/api/proposals?leadId=${encodeURIComponent(id)}`,
    },
  ],
  fields: [
    { key: "name", label: "Client", type: "text", required: true, editable: true, sortable: true, filterable: true },
    { key: "status", label: "Status", type: "status", options: pipeline, sortable: true, filterable: true },
    { key: "eventName", label: "Event", type: "text", editable: true, sortable: true, filterable: true },
    { key: "eventDate", label: "Event date", type: "date", editable: true, sortable: true, filterable: true },
    { key: "guestCount", label: "Guests", type: "number", editable: true, sortable: true, filterable: true },
    { key: "eventType", label: "Event type", type: "text", editable: true, sortable: true, filterable: true },
    { key: "location", label: "Location", type: "text", editable: true, sortable: true, filterable: true },
    {
      key: "email",
      label: "Email",
      type: "text",
      editable: true,
      read: (actor) => canSeeField(actor, "lead_contact"),
      filterable: true,
    },
    {
      key: "phone",
      label: "Phone",
      type: "phone",
      editable: true,
      read: (actor) => canSeeField(actor, "lead_contact"),
      filterable: true,
    },
    {
      // Text as typed ("$3–5k", "around $40/person").
      key: "budget",
      label: "Budget",
      type: "text",
      editable: true,
      // Financials: managers, and a salesperson on their own leads.
      read: (actor, row) =>
        canSeeField(actor, "financials", {
          assignedSalespersonId: row ? (row.assignedSalespersonId as string | null) : actor.userId,
        }),
      sortable: true,
    },
    { key: "source", label: "Source", type: "text", editable: true, sortable: true, filterable: true },
    // The person's handle on a social source.
    { key: "socialHandle", label: "Handle", type: "text", editable: true, sortable: true },
    {
      key: "channel",
      label: "Channel",
      type: "status",
      options: { labels: leadChannelLabels, copyId: "labels.lead-channel" },
      editable: true,
      sortable: true,
      filterable: true,
    },
    // Every salesperson (`salespeople`, in order); the lead salesperson alone is the older field.
    { key: "salespeople", label: "Salespeople", type: "person", filterable: true },
    { key: "assignedSalespersonId", label: "Lead salesperson", type: "person", sortable: true, filterable: true },
    { key: "foodServiceStyle", label: "Service style", type: "text", editable: true },
    { key: "message", label: "Client notes", type: "text", editable: true },
    {
      key: "latestProposal",
      label: "Proposal",
      type: "link",
      href: (row) => {
        const proposal = row.latestProposal as { id?: string; eventId?: string } | null | undefined;
        return proposal?.id ? proposalPath(proposal.id) : null;
      },
    },
    {
      key: "activeProposal",
      label: "Active proposal",
      type: "link",
      read: (actor) => can(actor, "proposals.read"),
      href: (row) => {
        const proposal = row.activeProposal as { id?: string } | null | undefined;
        return proposal?.id ? proposalPath(proposal.id) : null;
      },
    },
    {
      key: "latestEvent",
      label: "Latest event",
      type: "link",
      href: (row) => (nested(row, "latestEvent") ? `/events/${nested(row, "latestEvent")}` : null),
    },
    { key: "needsReview", label: "Needs review", type: "boolean", filterable: true },
    { key: "receivedAt", label: "Received", type: "datetime", editable: true, sortable: true, filterable: true },
    { key: "firstRespondedAt", label: "First response", type: "datetime", sortable: true, filterable: true },
    { key: "lostReason", label: "Lost reason", type: "text", editable: true },
    { key: "createdAt", label: "Created", type: "datetime", sortable: true, filterable: true },
    { key: "updatedAt", label: "Last updated", type: "datetime", sortable: true, filterable: true },
  ],
};
