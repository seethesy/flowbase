import type { RecordKind } from "./navigation";
import { clientsApi, eventsApi, inventoryApi, recipesApi, venuesApi } from "../services/core";
import { leadsApi } from "../services/leads";
import { vendorsApi } from "../services/vendors";
import { staffApi } from "../services/staff";
import { tasksApi } from "../services/tasks";
import { sopsApi } from "../services/sops";
import { invoicesApi } from "../services/invoices";
import { proposalsApi } from "../services/proposals";
import { orderListsApi } from "../services/order-lists";
import { notesApi } from "../services/notes";
import { influencersApi } from "../services/influencers";
import { documentsApi } from "../services/documents";
import { helpGuidesApi } from "../services/help-guides";
import { formatBusinessDate } from "../../shared/time";

// A record's name for its breadcrumb, by kind: what its page shows
// as its title. The header loads this module only when a record page opens, so
// these services stay out of the app's first load.
const day = (date: string) => formatBusinessDate(date).replace(/, \d{4}$/, "");
const names: Record<RecordKind, (id: string) => Promise<string | null | undefined>> = {
  clients: async (id) => (await clientsApi.get(id)).name,
  leads: async (id) => { const lead = await leadsApi.get(id); return lead.eventName?.trim() || lead.name; },
  events: async (id) => (await eventsApi.get(id)).title,
  venues: async (id) => (await venuesApi.get(id)).name,
  vendors: async (id) => (await vendorsApi.get(id)).name,
  inventory: async (id) => (await inventoryApi.get(id)).name,
  recipes: async (id) => (await recipesApi.get(id)).name,
  staff: async (id) => (await staffApi.get(id)).name,
  tasks: async (id) => (await tasksApi.get(id)).title,
  sops: async (id) => (await sopsApi.get(id)).title,
  invoices: async (id) => (await invoicesApi.get(id)).number,
  proposals: async (id) => (await proposalsApi.get(id)).title,
  // A BEO is named after its event; its crumb's id is the event's.
  beos: async (id) => (await eventsApi.get(id)).title,
  // An order list has no name: its dates, as Inventory › Order lists it.
  "order-lists": async (id) => {
    const list = await orderListsApi.get(id);
    return list.from === list.to ? day(list.from) : `${day(list.from)} – ${day(list.to)}`;
  },
  notes: async (id) => (await notesApi.get(id)).title,
  influencers: async (id) => (await influencersApi.get(id)).name,
  documents: async (id) => (await documentsApi.get(id)).name,
  guides: async (id) => (await helpGuidesApi.get(id)).title,
};

export const recordName = async (kind: RecordKind, id: string) => (await names[kind](id))?.trim() ?? "";
