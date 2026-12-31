import { kitchenMenuSchema, type KitchenLineInput, type KitchenLineUpdate } from "../../shared/kitchen-menu";
import { planningProgressSchema, regeneratePreviewSchema } from "../../shared/planning";
import {
  pullLineSchema,
  pullListSchema,
  type PullGroupInput,
  type PullLineInput,
  type PullLineMove,
  type PullLineUpdate,
  type PullPullersInput,
  type PullScheduleInput,
  type PullStatus,
} from "../../shared/pull-list";
import { at, request } from "./core";
import { rentalRequestSchema, type RentalRequestSettings } from "../../shared/rental-requests";
import { truckLogSchema, truckStatuses, type TruckAssignmentInput } from "../../shared/trucks";

// Preparation steps, the pull list and the kitchen menu. Every
// change answers with the whole list or menu, except a pull line's edit and
// check, which answer with that line (withPullLine puts it in the list). The menu's
// Regenerate and the pull list's Generate always bring back generated lines
// someone removed (restoreRemoved).
const pull = (eventId: string, rest = "") => at("events", eventId, `pull-list${rest}`);
const kitchen = (eventId: string, rest = "") => at("events", eventId, `kitchen-menu${rest}`);

export const preparationApi = {
  truckLog: (eventId: string) => request(truckLogSchema, at("events", eventId, "trucks")),
  addTruck: (eventId: string, name: string) => request(truckLogSchema, at("events", eventId, "trucks"), "POST", { name }),
  setTruckStatus: (eventId: string, truckId: string, status: typeof truckStatuses[number]) =>
    request(truckLogSchema, at("events", eventId, `trucks/${truckId}/status`), "PATCH", status),
  assignTruck: (eventId: string, input: TruckAssignmentInput) =>
    request(truckLogSchema, at("events", eventId, "trucks/assignments"), "POST", input),
  removeTruckAssignment: (eventId: string, assignmentId: string) =>
    request(truckLogSchema, at("events", eventId, `trucks/assignments/${assignmentId}/archive`), "POST", {}),
  movePullLineToTruck: (eventId: string, lineId: string, truckId: string | null) =>
    request(truckLogSchema, at("events", eventId, `trucks/lines/${lineId}`), "PUT", { truckId }),
  rentalRequests: (eventId: string) =>
    request(rentalRequestSchema.array(), at("events", eventId, "rental-requests")),
  updateRentalRequest: (eventId: string, vendorId: string, input: Omit<RentalRequestSettings, "vendorId">) =>
    request(rentalRequestSchema.array(), at("events", eventId, `rental-requests/${encodeURIComponent(vendorId)}`), "PUT", input),
  progress: (eventId: string) =>
    request(planningProgressSchema, at("events", eventId, "planning")),
  // The Admin retries a preparation step that failed.
  retryStep: (eventId: string, step: string) =>
    request(planningProgressSchema, at("events", eventId, `planning/steps/${encodeURIComponent(step)}/retry`), "POST", {}),

  pullList: (eventId: string) => request(pullListSchema, pull(eventId)),
  addPullLine: (eventId: string, input: PullLineInput) =>
    request(pullListSchema, pull(eventId, "/lines"), "POST", input),
  updatePullLine: (eventId: string, lineId: string, input: PullLineUpdate) =>
    request(pullLineSchema, pull(eventId, `/lines/${encodeURIComponent(lineId)}`), "PATCH", input),
  setPullStatus: (eventId: string, lineId: string, status: PullStatus) =>
    request(pullLineSchema, pull(eventId, `/lines/${encodeURIComponent(lineId)}/status`), "POST", { status }),
  removePullLine: (eventId: string, lineId: string) =>
    request(pullListSchema, pull(eventId, `/lines/${encodeURIComponent(lineId)}/archive`), "POST", {}),
  movePullLine: (eventId: string, lineId: string, input: PullLineMove) =>
    request(pullListSchema, pull(eventId, `/lines/${encodeURIComponent(lineId)}/move`), "POST", input),
  // The sections of a list. `before` is the section it goes in front of, null for last.
  addPullGroup: (eventId: string, input: PullGroupInput) =>
    request(pullListSchema, pull(eventId, "/groups"), "POST", input),
  renamePullGroup: (eventId: string, groupId: string, name: string) =>
    request(pullListSchema, pull(eventId, `/groups/${encodeURIComponent(groupId)}`), "PATCH", { name }),
  movePullGroup: (eventId: string, groupId: string, before: string | null) =>
    request(pullListSchema, pull(eventId, `/groups/${encodeURIComponent(groupId)}/move`), "POST", { before }),
  removePullGroup: (eventId: string, groupId: string) =>
    request(pullListSchema, pull(eventId, `/groups/${encodeURIComponent(groupId)}`), "DELETE"),
  // The Subitem for an "Each event picks" line.
  setPullSubitem: (eventId: string, lineId: string, itemId: string) =>
    request(pullListSchema, pull(eventId, `/lines/${encodeURIComponent(lineId)}/subitem`), "PUT", { itemId }),
  setPullers: (eventId: string, input: PullPullersInput) =>
    request(pullListSchema, pull(eventId, "/pullers"), "PUT", input),
  schedulePull: (eventId: string, input: PullScheduleInput) =>
    request(pullListSchema, pull(eventId, "/schedule"), "PUT", input),
  previewPull: (eventId: string, discardEdits: boolean) =>
    request(regeneratePreviewSchema, pull(eventId, "/regenerate/preview"), "POST", { discardEdits, restoreRemoved: true }),
  regeneratePull: (eventId: string, discardEdits: boolean) =>
    request(pullListSchema, pull(eventId, "/regenerate"), "POST", { discardEdits, restoreRemoved: true }),

  kitchenMenu: (eventId: string) => request(kitchenMenuSchema, kitchen(eventId)),
  addKitchenLine: (eventId: string, input: KitchenLineInput) =>
    request(kitchenMenuSchema, kitchen(eventId, "/lines"), "POST", input),
  updateKitchenLine: (eventId: string, lineId: string, input: KitchenLineUpdate) =>
    request(kitchenMenuSchema, kitchen(eventId, `/lines/${encodeURIComponent(lineId)}`), "PATCH", input),
  removeKitchenLine: (eventId: string, lineId: string) =>
    request(kitchenMenuSchema, kitchen(eventId, `/lines/${encodeURIComponent(lineId)}/archive`), "POST", {}),
  restoreKitchenLine: (eventId: string, lineId: string) =>
    request(kitchenMenuSchema, kitchen(eventId, `/lines/${encodeURIComponent(lineId)}/restore`), "POST", {}),
  setLeavesKitchen: (eventId: string, leavesKitchenTime: string | null) =>
    request(kitchenMenuSchema, kitchen(eventId, "/times"), "PUT", { leavesKitchenTime }),
  previewKitchen: (eventId: string, discardEdits: boolean) =>
    request(regeneratePreviewSchema, kitchen(eventId, "/regenerate/preview"), "POST", { discardEdits, restoreRemoved: true }),
  regenerateKitchen: (eventId: string, discardEdits: boolean) =>
    request(kitchenMenuSchema, kitchen(eventId, "/regenerate"), "POST", { discardEdits, restoreRemoved: true }),
};
