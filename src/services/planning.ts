import { foodPackageSchema, type FoodPackageInput } from "../../shared/food-packages";
import { z } from "zod";
import {
  itemAllocationSchema,
  requirementSchema,
  type RequirementsInput,
} from "../../shared/allocation";
import {
  availabilitySchema,
  conflictSchema,
  reservationSchema,
  type ConflictState,
  type ResolveInput,
} from "../../shared/reservations";
import {
  drinkPackageSchema,
  eventDrinksSchema,
  type DrinkPackageInput,
  type EventDrinksInput,
} from "../../shared/drinks";
import { at, query, request, requestLimited } from "./core";

// Equipment holds, conflicts and consumable requirements and
// allocations.
export const planningApi = {
  foodPackages: () => request(foodPackageSchema.array(), "/api/food-packages"),
  saveFoodPackage: (input: FoodPackageInput, id?: string) => id
    ? request(foodPackageSchema, `/api/food-packages/${id}`, "PUT", input)
    : request(foodPackageSchema, "/api/food-packages", "POST", input),
  archiveFoodPackage: (id: string, archived: boolean) =>
    request(foodPackageSchema, `/api/food-packages/${id}/${archived ? "archive" : "restore"}`, "POST", {}),
  holds: (eventId: string) =>
    request(reservationSchema.array(), at("events", eventId, "reservations")),
  placeHold: (eventId: string, input: { itemId: string; quantity: number }) =>
    request(reservationSchema, at("events", eventId, "reservations"), "POST", input),
  updateHold: (holdId: string, quantity: number) =>
    request(reservationSchema, at("reservations", holdId), "PATCH", { quantity }),
  removeHold: (holdId: string) =>
    request(z.unknown(), at("reservations", holdId), "DELETE"),
  eventConflicts: (eventId: string, state?: ConflictState) =>
    requestLimited(conflictSchema, `${at("events", eventId, "conflicts")}${query({ state })}`),
  itemConflicts: (itemId: string, state?: ConflictState) =>
    requestLimited(
      conflictSchema,
      `${at("inventory/items", itemId, "conflicts")}${query({ state })}`,
    ),
  resolve: (conflictId: string, input: ResolveInput) =>
    request(conflictSchema, at("reservation-conflicts", conflictId, "resolve"), "POST", input),
  availability: (itemId: string, from: string, to: string) =>
    request(
      availabilitySchema,
      `${at("inventory/items", itemId, "availability")}${query({ from, to })}`,
    ),
  requirements: (eventId: string) =>
    request(requirementSchema.array(), at("events", eventId, "requirements")),
  setRequirements: (eventId: string, input: RequirementsInput) =>
    request(requirementSchema.array(), at("events", eventId, "requirements"), "PUT", input),
  // The Drinks tab and the drink packages it picks from.
  drinks: (eventId: string) => request(eventDrinksSchema, at("events", eventId, "drinks")),
  setDrinks: (eventId: string, input: EventDrinksInput) =>
    request(eventDrinksSchema, at("events", eventId, "drinks"), "PUT", input),
  drinkPackages: () => request(drinkPackageSchema.array(), "/api/drink-packages"),
  createDrinkPackage: (input: DrinkPackageInput) =>
    request(drinkPackageSchema, "/api/drink-packages", "POST", input),
  updateDrinkPackage: (id: string, input: DrinkPackageInput) =>
    request(drinkPackageSchema, `/api/drink-packages/${encodeURIComponent(id)}`, "PUT", input),
  setDrinkPackageArchived: (id: string, archived: boolean) =>
    request(drinkPackageSchema, `/api/drink-packages/${encodeURIComponent(id)}/${archived ? "archive" : "restore"}`, "POST", {}),
  allocations: (itemId: string) =>
    request(itemAllocationSchema.array(), at("inventory/items", itemId, "allocations")),
};
