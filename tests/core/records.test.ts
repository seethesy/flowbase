import { it, expect } from "vitest";
import {
  proposals,
  clients,
  inventory,
  vendors,
  events,
  employees,
} from "../../shared/demo-fixtures";
it("seeds the requested fixture counts", () =>
  expect([
    clients.length,
    proposals.length,
    inventory.length,
    vendors.length,
    events.length,
    employees.length,
  ]).toEqual([35, 40, 50, 15, 10, 8]));
