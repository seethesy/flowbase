import { documentSchema } from "../../shared/documents";
import { eventCardStateSchema } from "../../shared/event-cards";
import { eventTabStateSchema, type EventTab } from "../../shared/event-tabs";
import type { z } from "zod";
import { queryClient } from "../app/queryClient";
import { noteOwnSave } from "../app/own-saves";
import { markStale } from "../app/queryAreas";
import { noteRequest } from "../app/refetch-causes";
import { CHANGED_AREAS_HEADER, parseAreas } from "../../shared/realtime";
import { authFetch } from "./auth";
import { usageApiFailed } from "../app/usage";
import { reportDiagnostic } from "../observability";
import { apiErrorSchema } from "../../shared/api";
import type { QuickItem } from "../../shared/quick-item";
import type { RecipeSwitch } from "../../shared/recipe-switch";
import type { Version } from "../../shared/schema-primitives";
import { bulkEditResultSchema, bulkUndoResultSchema, type BulkEdit, type BulkUndo } from "../../shared/inventory-bulk";
import { inventoryChangeResultSchema, pendingInventoryChangeSchema,
  type InventoryChangeInput } from "../../shared/inventory-changes";
import {
  clientSchema,
  duplicateErrorSchema,
  internalArchiveSchema,
  eventSchema,
  venueSchema,
  type ClientInput,
  type EventInput,
  type EventUpdateInput,
  type EventPeriod,
  type EventStatus,
  type EventTransitionInput,
  type VenueInput,
} from "../../shared/core-records";
import type { PaymentMethod } from "../../shared/payments";
import type { GuestRestrictionsInput } from "../../shared/guest-restrictions";
import { eventDocLinkSchema, eventDocsSchema, eventHubSchema, type CreatableEventDocType } from "../../shared/event-hub";
import { eventActivitySchema, type EventActivityFilter } from "../../shared/event-activity";
import { calendarSchema, calendarViewsSchema, type CalendarFilter } from "../../shared/calendar";
import type { Role } from "../../shared/access";
import {
  costChangeSchema,
  itemSchema,
  movementSchema,
  sectionSchema,
  stockCountSchema,
  stockCountSummarySchema,
  type CorrectionInput,
  type CountInput,
  type CountLineInput,
  type ItemInput,
  type ItemKind,
  type MovementInput,
  type SectionKind,
  type TransferInput,
  locationChangeResultSchema,
  type LocationChange,
  type InventoryList,
} from "../../shared/inventory";
import {
  clientRecipeSchema,
  recipeSchema,
  scaledRecipeSchema,
  type RecipeInput,
} from "../../shared/recipes";

// Client for the core records API. Failures carry the API's
// message, its request reference, and any possible duplicates.
export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;
  readonly duplicates: { id: string; name: string }[];
  // The API's request reference on its own, for a no-access page's
  // small support line (the message carries it too).
  readonly requestId: string | null;
  // Set when an event's address names a lead: the lead's id, so the page
  // opens the lead in its place.
  readonly leadId: string | null;
  // The whole error answer, for the fields a screen reads itself (the rows a
  // create-many request refused).
  body: unknown = null;
  constructor(
    status: number,
    code: string,
    message: string,
    duplicates: { id: string; name: string }[] = [],
    requestId: string | null = null,
    leadId: string | null = null,
  ) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = code;
    this.duplicates = duplicates;
    this.requestId = requestId;
    this.leadId = leadId;
  }
}

// An answer with more rows than this that isn't a page is a list to page.
const LONG_ANSWER = 1000;
const reported = new Set<string>();
// Says once per route that its lists have grown long, with nothing of the rows.
function reportLongList(message: string, path: string, rows: number) {
  // A part of the address with a digit in it is a record's id, never a route's.
  const route = path.split("?")[0].split("/").map((part) => (/\d|%/.test(part) ? ":id" : part)).join("/");
  if (reported.has(`${message} ${route}`)) return;
  reported.add(`${message} ${route}`);
  reportDiagnostic(`${message}: ${route}`, { route, rows: String(rows) });
}
function noteLongAnswer(path: string, json: unknown, response: Response) {
  const rows = Array.isArray(json) ? json : (json as { rows?: unknown } | null)?.rows;
  if (Array.isArray(rows) && rows.length > LONG_ANSWER && !response.headers.has("X-Has-More"))
    reportLongList("An answer of more than 1,000 rows isn't paged", path, rows.length);
}

async function send(path: string, method = "GET", body?: unknown) {
  if (method === "GET") noteRequest(path);
  const response = await authFetch(path, {
    method,
    ...(body !== undefined && {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = apiErrorSchema.safeParse(json);
    const duplicate = duplicateErrorSchema.safeParse(json);
    const leadId = (json as { leadId?: unknown } | null)?.leadId;
    // App usage analytics keeps the code (never the message) for the error
    // line that may show next.
    usageApiFailed(error.success ? error.data.error.code : "REQUEST_FAILED");
    throw Object.assign(new ApiRequestError(
      response.status,
      error.success ? error.data.error.code : "UNKNOWN",
      error.success
        ? `${error.data.error.message} Reference: ${error.data.error.requestId}`
        : `The request failed (${response.status}). Please retry.`,
      duplicate.success ? duplicate.data.duplicates : [],
      error.success ? error.data.error.requestId : null,
      typeof leadId === "string" ? leadId : null,
    ), { body: json });
  }
  if (method === "GET") noteLongAnswer(path, json, response);
  // A save marks stale what other screens have cached of the areas it changed,
  // as the API names them, so each such screen refetches
  // the next time it opens. Without the header (an older Worker, or a write no
  // area covers) everything is marked stale. Screens on view reload what they
  // show themselves, as before.
  if (method !== "GET") {
    const areas = parseAreas(response.headers.get(CHANGED_AREAS_HEADER));
    markStale(queryClient, areas);
    noteOwnSave(areas);
  }
  return { json, response };
}

export async function request<S extends z.ZodType>(
  schema: S,
  path: string,
  method = "GET",
  body?: unknown,
): Promise<z.output<S>> {
  return schema.parse((await send(path, method, body)).json);
}

// A write that may answer 204 No Content instead of a body (e.g. dropping a
// task the caller can no longer see): null then.
export async function requestOrNone<S extends z.ZodType>(
  schema: S,
  path: string,
  method = "GET",
  body?: unknown,
): Promise<z.output<S> | null> {
  const { json, response } = await send(path, method, body);
  return response.status === 204 ? null : schema.parse(json);
}

// One page of a list: the rows, and the cursor for the next page when
// the API says more rows exist.
// `path`: the address it came from. `total`: how many rows the whole list has,
// when the API counts them.
export type Page<T> = { rows: T[]; next: string | null; path?: string; total?: number };
export async function requestPage<S extends z.ZodType>(
  schema: S,
  path: string,
): Promise<Page<z.output<S>>> {
  const { json, response } = await send(path);
  const more = response.headers.get("X-Has-More") === "true";
  return {
    rows: schema.array().parse(json),
    next: more ? response.headers.get("X-Next-Cursor") : null,
    path,
    ...(response.headers.has("X-Total-Count") && { total: Number(response.headers.get("X-Total-Count")) }),
  };
}
// A list that stops at a fixed number of rows: the rows, and whether the API
// left any out. `ListLimit` tells the reader.
export type Limited<T> = { rows: T[]; more: boolean };
export async function requestLimited<S extends z.ZodType>(schema: S, path: string): Promise<Limited<z.output<S>>> {
  const { json, response } = await send(path);
  return { rows: schema.array().parse(json), more: response.headers.get("X-Has-More") === "true" };
}
// Every page, for pickers and sub-lists that must be complete (a venue picker, a
// client's events). Stops after `maxPages` as a guard against a runaway loop, and
// reports it: what it answers then is only a part.
export async function allPages<T>(
  load: (cursor?: string) => Promise<Page<T>>,
  maxPages = 50,
): Promise<T[]> {
  const rows: T[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < maxPages; page += 1) {
    const result = await load(cursor);
    rows.push(...result.rows);
    if (!result.next) return rows;
    cursor = result.next;
    if (page === maxPages - 1) reportLongList(`A picker stopped after ${maxPages} pages`, result.path ?? "", rows.length);
  }
  return rows;
}

// A list is sent as one parameter per value (multi-select filters).
export const query = (params: Record<string, string | readonly string[] | boolean | undefined>) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params))
    if (Array.isArray(value)) for (const each of value) search.append(key, each);
    else if (value) search.set(key, String(value));
  const text = search.toString();
  return text ? `?${text}` : "";
};
export const at = (resource: string, id: string, action = "") =>
  `/api/${resource}/${encodeURIComponent(id)}${action && `/${action}`}`;

export const clientsApi = {
  list: (
    filter: { archived?: boolean; flagged?: boolean; search?: string; tableWhere?: string } = {},
    cursor?: string,
  ) => requestPage(clientSchema, `/api/clients${query({ ...filter, cursor })}`),
  get: (id: string) => request(clientSchema, at("clients", id)),
  create: (input: ClientInput) =>
    request(clientSchema, "/api/clients", "POST", input),
  // Carries the updatedAt the form loaded; a stale copy answers 409 STALE.
  update: (id: string, input: ClientInput & Version) =>
    request(clientSchema, at("clients", id), "PUT", input),
  setArchived: (id: string, archived: boolean) =>
    request(
      clientSchema,
      at("clients", id, archived ? "archive" : "restore"),
      "POST",
      {},
    ),
};

export const venuesApi = {
  list: (filter: { archived?: boolean; search?: string; tableWhere?: string } = {}, cursor?: string) =>
    requestPage(venueSchema, `/api/venues${query({ ...filter, cursor })}`),
  get: (id: string) => request(venueSchema, at("venues", id)),
  create: (input: VenueInput) =>
    request(venueSchema, "/api/venues", "POST", input),
  update: (id: string, input: VenueInput & Version) =>
    request(venueSchema, at("venues", id), "PUT", input),
  setArchived: (id: string, archived: boolean) =>
    request(
      venueSchema,
      at("venues", id, archived ? "archive" : "restore"),
      "POST",
      {},
    ),
};

export const eventsApi = {
  list: (
    filter: {
      archived?: boolean;
      clientId?: string;
      venueId?: string;
      from?: string;
      to?: string;
      search?: string;
      statuses?: EventStatus[];
      // Sales › Past Events: before today, Past or Lost, newest first.
      period?: EventPeriod;
      // Only what the Events heading lists (Negotiation onward, and
      // Lost records that got that far).
      heading?: "events";
      // These events, whatever their status; the ones the person can't open are
      // left out.
      ids?: string[];
      // The coming events first, for a list to pick from.
      order?: "coming";
    } = {},
    cursor?: string,
  ) => {
    const { statuses, ids, ...rest } = filter;
    return requestPage(
      eventSchema,
      `/api/events${query({ ...rest, status: statuses?.join(","), id: ids, limit: ids && String(ids.length), cursor })}`,
    );
  },
  get: (id: string) => request(eventSchema, at("events", id)),
  hub: (id: string) => request(eventHubSchema, at("events", id, "hub")),
  // What turning Internal on would archive.
  internalArchive: (id: string) => request(internalArchiveSchema, at("events", id, "internal-archive")),
  // Which cards the event shows, for everyone who opens it.
  cards: (id: string) => request(eventCardStateSchema, at("events", id, "cards")),
  setCards: (id: string, cards: Record<string, boolean>) =>
    request(eventCardStateSchema, at("events", id, "cards"), "PUT", { cards }),
  // Adds or removes a tab of the Menu or Pull List card.
  setTab: (id: string, tab: EventTab, on: boolean) =>
    request(eventTabStateSchema.array(), at("events", id, `tabs/${tab}`), "PUT", { on }),
  // The event's documents, and what the viewer may do with each.
  docs: (id: string) => request(eventDocsSchema, at("events", id, "docs")),
  // Makes the missing document (once) and answers its link.
  ensureDoc: (id: string, type: CreatableEventDocType) =>
    request(eventDocLinkSchema, at("events", id, `docs/${type}/ensure`), "POST", {}),
  create: (input: EventInput) =>
    request(eventSchema, "/api/events", "POST", input),
  update: (id: string, input: EventUpdateInput & Version) =>
    request(eventSchema, at("events", id), "PUT", input),
  setArchived: (id: string, archived: boolean) =>
    request(
      eventSchema,
      at("events", id, archived ? "archive" : "restore"),
      "POST",
      {},
    ),
  setStatus: (id: string, input: EventTransitionInput) =>
    request(eventSchema, at("events", id, "status"), "POST", input),
  // Which of the event's files is its poster (null clears it).
  setPoster: (id: string, attachmentId: string | null) =>
    request(eventSchema, at("events", id, "poster"), "PUT", { attachmentId }),
  // Lists the event on Marketing › Events, or takes it off.
  setMarketing: (id: string, marketing: boolean) =>
    request(eventSchema, at("events", id, "marketing"), "PUT", { marketing }),
  // How the client prefers to pay (null: not set).
  setPaymentMethod: (id: string, paymentMethod: PaymentMethod | null) =>
    request(eventSchema, at("events", id, "payment-method"), "PUT", { paymentMethod }),
  setGuestRestrictions: (id: string, input: GuestRestrictionsInput) =>
    request(eventSchema, at("events", id, "guest-restrictions"), "PUT", input),
  // The event page's History, newest first.
  activity: (id: string, filter: EventActivityFilter, cursor?: string) =>
    requestPage(
      eventActivitySchema,
      `${at("events", id, "activity")}${query({ filter, cursor })}`,
    ),
};

// Basic calendar: events and the caller's task due dates between two
// New York dates, inclusive.
export const calendarApi = {
  get: (from: string, to: string) =>
    request(calendarSchema, `/api/calendar${query({ from, to })}`),
  // Default views: each role's, set by the Admin.
  views: () => request(calendarViewsSchema, "/api/calendar/views"),
  saveRole: (role: Role, filter: CalendarFilter | null) =>
    request(calendarViewsSchema, `/api/calendar/views/roles/${role}`, "PUT", { filter }),
};

export const inventoryApi = {
  list: (
    filter: {
      archived?: boolean;
      // One of the three lists.
      list?: InventoryList;
      kind?: ItemKind;
      subtype?: string;
      // Subtypes to leave out, comma-separated ("bar,ingredient").
      excludeSubtypes?: string;
      // Each list filter matches any of its values.
      category?: string[];
      categoryId?: string[];
      typeId?: string[];
      sectionId?: string[];
      vendor?: string[];
      belowPar?: boolean;
      orderable?: boolean;
      search?: string;
      tier?: string[];
      subcategory?: string[];
      // Layout-added filters the viewer picked.
      tableWhere?: string;
    } = {},
    cursor?: string,
  ) =>
    requestPage(itemSchema, `/api/inventory/items${query({ ...filter, cursor })}`),
  get: (id: string) => request(itemSchema, at("inventory/items", id)),
  create: (input: ItemInput) =>
    request(itemSchema, "/api/inventory/items", "POST", input),
  // An ingredient or supply added from the list that picks one.
  quickAdd: (input: QuickItem) =>
    request(itemSchema, "/api/inventory/items/quick", "POST", input),
  update: (id: string, input: ItemInput & Version) =>
    request(itemSchema, at("inventory/items", id), "PUT", input),
  inline: (id: string, field: string, value: string, updatedAt: string) =>
    request(itemSchema, at("inventory/items", id, "inline"), "PATCH", { field, value, updatedAt }),
  setArchived: (id: string, archived: boolean) =>
    request(
      itemSchema,
      at("inventory/items", id, archived ? "archive" : "restore"),
      "POST",
      {},
    ),
  transfer: (id: string, input: TransferInput) =>
    request(itemSchema, at("inventory/items", id, "transfers"), "POST", input),
  // Several items' stock to one location, whatever places it is in.
  changeLocation: (itemIds: string[], sectionId: string) =>
    request(locationChangeResultSchema, "/api/inventory/items/location", "POST", { itemIds, sectionId } satisfies LocationChange),
  // The same fields of several items, all or none, and the Undo of it.
  bulkEdit: (edit: BulkEdit) => request(bulkEditResultSchema, "/api/inventory/items/bulk", "POST", edit),
  undoBulkEdit: (undo: BulkUndo) => request(bulkUndoResultSchema, "/api/inventory/items/bulk/undo", "POST", undo),
  count: (id: string, input: CountInput) =>
    request(itemSchema, at("inventory/items", id, "counts"), "POST", input),
  movements: (id: string, cursor?: string) =>
    requestPage(
      movementSchema,
      `${at("inventory/items", id, "movements")}${query({ cursor })}`,
    ),
  addMovement: (id: string, input: MovementInput) =>
    request(itemSchema, at("inventory/items", id, "movements"), "POST", input),
  correct: (movementId: string, input: CorrectionInput) =>
    request(
      movementSchema.array(),
      at("inventory/movements", movementId, "corrections"),
      "POST",
      input,
    ),
  costHistory: (id: string, cursor?: string) =>
    requestPage(
      costChangeSchema,
      `${at("inventory/items", id, "cost-history")}${query({ cursor })}`,
    ),
};

export const inventoryChangesApi = {
  submit: (changes: InventoryChangeInput[]) =>
    request(inventoryChangeResultSchema, "/api/inventory/items/changes", "POST", { changes }),
  pending: (itemIds: string[]) =>
    request(pendingInventoryChangeSchema.array(), `/api/inventory/items/pending?ids=${itemIds.join(",")}`),
};

// Count mode.
export const countsApi = {
  list: (filter: { status?: "open" | "completed" } = {}, cursor?: string) =>
    requestPage(
      stockCountSummarySchema,
      `/api/inventory/counts${query({ ...filter, cursor })}`,
    ),
  get: (id: string) => request(stockCountSchema, at("inventory/counts", id)),
  start: (sectionId: string) =>
    request(stockCountSchema, "/api/inventory/counts", "POST", { sectionId }),
  saveLine: (id: string, input: CountLineInput) =>
    request(
      stockCountSchema,
      at("inventory/counts", id, "lines"),
      "POST",
      input,
    ),
  complete: (id: string) =>
    request(
      stockCountSchema,
      at("inventory/counts", id, "complete"),
      "POST",
      {},
    ),
};

export const sectionsApi = {
  list: (filter: { archived?: boolean; kind?: SectionKind } = {}) =>
    request(sectionSchema.array(), `/api/inventory/sections${query(filter)}`),
  create: (input: { name: string; kind: SectionKind }) =>
    request(sectionSchema, "/api/inventory/sections", "POST", input),
  rename: (id: string, name: string) =>
    request(sectionSchema, at("inventory/sections", id), "PUT", { name }),
  // Admin's order of one list.
  reorder: (kind: SectionKind, ids: string[]) =>
    request(sectionSchema.array(), "/api/inventory/sections/order", "POST", { kind, ids }),
  setArchived: (id: string, archived: boolean) =>
    request(
      sectionSchema,
      at("inventory/sections", id, archived ? "archive" : "restore"),
      "POST",
      {},
    ),
};

// Recipe book.
export const recipesApi = {
  clientList: (filter: { category?: string } = {}) =>
    request(clientRecipeSchema.array(), `/api/recipes/client${query(filter)}`),
  // Store the client recipe book as a PDF on Kitchen › Menus.
  saveClientBook: (input: { category?: string; ids?: string[] } = {}) =>
    request(documentSchema, "/api/recipes/client-book", "POST", input),
  list: (
    filter: {
      archived?: boolean;
      category?: string;
      search?: string;
    } = {},
  ) => request(recipeSchema.array(), `/api/recipes${query(filter)}`),
  get: (id: string) => request(recipeSchema, at("recipes", id)),
  create: (input: RecipeInput) =>
    request(recipeSchema, "/api/recipes", "POST", input),
  update: (id: string, input: RecipeInput) =>
    request(recipeSchema, at("recipes", id), "PUT", input),
  // Recipe to Menu Item or back, from the version the person saw.
  switchKind: (id: string, input: RecipeSwitch) =>
    request(recipeSchema, at("recipes", id, "kind"), "POST", input),
  setArchived: (id: string, archived: boolean) =>
    request(
      recipeSchema,
      at("recipes", id, archived ? "archive" : "restore"),
      "POST",
      {},
    ),
  scale: (id: string, servings: number) =>
    request(
      scaledRecipeSchema,
      `${at("recipes", id, "scale")}${query({ servings: String(servings) })}`,
    ),
};
