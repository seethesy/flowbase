import type { DbLike } from "../../db/client";
import { leads } from "../../db/schema";

// A lead's row, as the lead records read it.
export const selectLeads = (db: DbLike) => db.select().from(leads);
export type LeadRow = typeof leads.$inferSelect;

// What a lead is called where one name is shown: its event name, else the
// person who inquired, else a placeholder.
export const leadTitle = (eventName: string, name: string) =>
  (eventName.trim() || name.trim() || "New inquiry").slice(0, 200);
