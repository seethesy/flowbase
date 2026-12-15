// Inventory items, sections and per-section stock, the
// ingredient catalog fields, the stock ledger, count mode,
// cost history and bar stock. Every signed-in user
// can read inventory; consumable costs are FT+ only. Stock changes only
// through recordMovement, which writes the movements and the cached quantities
// together; nothing sets a quantity directly.
//
// Split by area: inventory-sections, -items, -costs, -ledger and -counts.
// Import from here or from the area's own file.
export {
  createSection,
  listSections,
  renameSection,
  reorderSections,
  setSectionArchived,
} from "./inventory-sections";
export {
  createItem,
  findItem,
  getItem,
  getItemsByIds,
  itemHistory,
  listItems,
  setItemArchived,
  updateItem,
} from "./inventory-items";
export type { ItemFilter } from "./inventory-items";
export { listCostHistory, recordCostChange } from "./inventory-costs";
export {
  addMovement,
  correctMovement,
  countStock,
  listMovements,
  recordMovement,
  recordImportedStock,
  transferStock,
} from "./inventory-ledger";
export type { Movement } from "./inventory-ledger";
export {
  completeCount,
  getCount,
  listCounts,
  recordCountLine,
  startCount,
} from "./inventory-counts";
