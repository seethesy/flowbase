import { list, madeUpId, type Samples } from "../stand-in-db";

// Columns that many tables have, by their name alone.
export default {
  values: {
    "*.email": (index) => `person${index}@example.test`,
    "*.role": () => "admin",
    "*.unit": () => "each",
    "*.recipe_unit": () => "each",
    "*.purchase_unit": () => "each",
    "*.each_size_unit": () => "each",
    // Lists of people a query gathers on a row.
    "salespeople": (_, rows) => list(rows, madeUpId),
    "salespersonIds": (_, rows) => list(rows, madeUpId),
    "*.secondary_email": (index) => `second${index}@example.test`,
    "*.path": () => "/",
    "*.start_time": () => "18:00",
    "*.end_time": () => "23:00",
  },
} satisfies Samples;
