import { eventStatusLabels } from "../core-records";
import { leadChannelLabels } from "../leads";
import { paymentMethodLabels } from "../payments";
import { nested, type SourceDef } from "./types";

export const eventFields: SourceDef = {
  key: "events",
  label: "Events",
  readAction: "events.read",
  listPath: "/api/events",
  detailPath: (id) => `/api/events/${encodeURIComponent(id)}`,
  recordRoute: (row) => (typeof row.id === "string" ? `/events/${row.id}` : null),
  titleField: "title",
  relations: [
    {
      key: "tasks",
      label: "Tasks",
      source: "tasks",
      path: (id) => `/api/tasks?eventId=${encodeURIComponent(id)}&includeDone=true`,
    },
    {
      key: "proposals",
      label: "Proposals",
      source: "proposals",
      path: (id) => `/api/proposals?eventId=${encodeURIComponent(id)}`,
    },
  ],
  fields: [
    { key: "title", label: "Event", type: "text", required: true, sortable: true, filterable: true },
    {
      key: "status",
      label: "Status",
      type: "status",
      options: { labels: eventStatusLabels, copyId: "labels.pipeline-status", pill: true },
      sortable: true,
      filterable: true,
    },
    { key: "date", label: "Date", type: "date", sortable: true, filterable: true },
    { key: "startsAt", label: "Starts", type: "datetime", timeOnly: true, sortable: true, filterable: true },
    { key: "endsAt", label: "Ends", type: "datetime", timeOnly: true, sortable: true },
    {
      key: "client",
      label: "Client",
      type: "link",
      href: (row) => (nested(row, "client") ? `/clients/${nested(row, "client")}` : null),
      sortable: true,
      filterable: true,
    },
    {
      key: "venue",
      label: "Venue",
      type: "link",
      href: (row) => (nested(row, "venue") ? `/venues/${nested(row, "venue")}` : null),
      sortable: true,
      filterable: true,
    },
    { key: "address", label: "Address", type: "text", filterable: true },
    { key: "eventType", label: "Event type", type: "text", sortable: true, filterable: true },
    { key: "serviceType", label: "Service type", type: "text", sortable: true, filterable: true },
    { key: "foodServiceStyle", label: "Food service style", type: "text", sortable: true, filterable: true },
    { key: "guestCount", label: "Guests", type: "number", sortable: true, filterable: true },
    { key: "staff", label: "Staff", type: "text" },
    { key: "readiness", label: "Readiness", type: "text" },
    { key: "servingsCount", label: "Servings", type: "number", sortable: true, filterable: true },
    // Every salesperson (`salespeople`, in order); the lead salesperson alone is the older field.
    { key: "salespeople", label: "Salespeople", type: "person", filterable: true },
    { key: "assignedSalespersonId", label: "Lead salesperson", type: "person", sortable: true, filterable: true },
    { key: "productionLeadId", label: "Production Lead", type: "person", sortable: true, filterable: true },
    // Edited in Event details' Edit (the Staffing card no longer shows them).
    { key: "assistantLeadIds", label: "Assistants", type: "person" },
    { key: "dressCode", label: "Dress code", type: "text" },
    { key: "arrivalTime", label: "Arrival at venue", type: "text", sortable: true },
    { key: "documents", label: "Documents", type: "link" },
    // Hidden by default (no card lists it); an Admin can add it to a layout.
    { key: "linkedInventory", label: "Linked inventory items", type: "text" },
    // The Notes card's rich text; a column or field box shows a
    // plain-text excerpt. Also shown read-only on the kitchen menu page.
    { key: "eventNotes", label: "Notes", type: "text" },
    // Picked when the record moves to Closing, or in Edit mode.
    {
      key: "paymentMethod",
      label: "Payment method",
      type: "status",
      options: { labels: paymentMethodLabels, copyId: "labels.payment-method" },
      sortable: true,
      filterable: true,
    },
    // The lead fields every record has. The contact and budget stay
    // on the Leads source, where their visibility rules apply.
    { key: "source", label: "Source", type: "text", sortable: true, filterable: true },
    {
      key: "channel",
      label: "Channel",
      type: "status",
      options: { labels: leadChannelLabels, copyId: "labels.lead-channel" },
      sortable: true,
      filterable: true,
    },
    { key: "receivedAt", label: "Received", type: "datetime", sortable: true, filterable: true },
    { key: "firstRespondedAt", label: "First response", type: "datetime", sortable: true, filterable: true },
    { key: "lostReason", label: "Lost reason", type: "text" },
    { key: "dateTbd", label: "No date yet", type: "boolean", filterable: true },
    { key: "bookedAt", label: "Booked", type: "datetime", sortable: true, filterable: true },
    { key: "createdAt", label: "Created", type: "datetime", sortable: true, filterable: true },
    { key: "updatedAt", label: "Last updated", type: "datetime", sortable: true, filterable: true },
  ],
};
