import { z } from "zod";
import {
  barInventoryRows,
  kitchenInventoryRows,
  masterInventoryRows,
  type ImportNote,
} from "./import-inventory";
import { recipeRows } from "./import-recipes";
import { id, text } from "./schema-primitives";

// Data import framework (ADR-09). The browser parses the CSV or XLSX file,
// maps its columns to the importer's fields and applies the importer's row
// transforms; the API checks rows (dry run) and commits them in batches of at most
// IMPORT_BATCH_SIZE rows, so each request stays within the Worker CPU budget.
// Each module importer (Master Inventory, Kitchen Ingredients, Bar Inventory,
// Recipes, Leads) registers on the Worker and upserts by an external key, so an
// import can be re-run without creating duplicates.
export const IMPORT_BATCH_SIZE = 100;

// Row transforms an importer declares; the browser applies them in order after
// column mapping.
export const importTransformSchema = z.discriminatedUnion("type", [
  // A row whose only filled cell is in the first column is a heading ("DAIRY")
  // and is dropped; the rows under it get that heading as `field`.
  z.object({ type: z.literal("category_headers"), field: z.string() }),
  // Grouped rows leave a field blank under the first row of the group; a blank
  // `field` takes the value of the row above.
  z.object({ type: z.literal("fill_down"), field: z.string() }),
  // Whole-sheet row rules of the inventory importers (shared/import-inventory.ts):
  // skipped, merged and renamed rows (master, kitchen) or category rows (bar). Dropped and
  // renamed rows come back as notes for the dry-run report.
  z.object({ type: z.literal("inventory_rows"), layout: z.enum(["master", "bar", "kitchen"]) }),
  // The recipe book's Menu tab (shared/import-recipes.ts): filled-down
  // categories, the method from column G, rows with no dish skipped and repeated
  // dish names marked.
  z.object({ type: z.literal("recipe_rows") }),
]);
export type ImportTransform = z.infer<typeof importTransformSchema>;

export const importFieldSchema = z.object({
  key: z.string(),
  label: z.string(),
  required: z.boolean(),
  // Other column headings that map to this field automatically.
  aliases: z.array(z.string()),
  // The column (from 0) this field takes when no heading matches and
  // that column's heading is blank, for an export with an unlabelled column.
  blankColumn: z.number().int().min(0).optional(),
});
export type ImportField = z.infer<typeof importFieldSchema>;

export const importModuleSchema = z.object({
  key: z.string(),
  label: z.string(),
  fields: z.array(importFieldSchema),
  transforms: z.array(importTransformSchema),
});
export type ImportModuleInfo = z.infer<typeof importModuleSchema>;

// One file row after mapping: values by field key. rowNumber is the row's line in
// the file (the heading is row 1), so reports point at the spreadsheet.
export const importRowSchema = z.object({
  rowNumber: z.number().int().positive(),
  values: z.record(z.string(), z.string().max(10_000)),
});
export type ImportRow = z.infer<typeof importRowSchema>;
const rows = importRowSchema.array().min(1).max(IMPORT_BATCH_SIZE);

export const importDryRunSchema = z.object({
  module: z.string().min(1).max(60),
  rows,
});
export const importStartSchema = z.object({
  module: z.string().min(1).max(60),
  fileName: text(255).min(1, "Choose a file."),
  rowCount: z.number().int().min(0).max(100_000),
});
export const importBatchSchema = z.object({ rows });

export const importChoiceSchema = z.object({
  key: z.string().max(300),
  label: z.string().max(500),
  options: z.array(z.object({ value: z.string().max(100), label: z.string().max(300) })).max(20),
  value: z.string().max(100).nullable(),
});
export type ImportChoice = z.infer<typeof importChoiceSchema>;

export const importPlanActions = ["create", "update", "skip", "error"] as const;
export const importRowPlanSchema = z.object({
  rowNumber: z.number().int(),
  action: z.enum(importPlanActions),
  // The key the row upserts by; null when the row has errors.
  externalKey: z.string().nullable(),
  errors: z.array(z.string()),
  // Existing records this new row may duplicate (same name, not the same key).
  duplicates: z.array(z.object({ id, label: z.string() })),
  // What the importer will make of the row, and anything to review;
  // only importers that describe their rows set them.
  summary: z.string().optional(),
  notes: z.array(z.string()).optional(),
  // Decisions the review asks for (which catalog ingredient a line is,
  // or to create it). A key shared by several rows is one decision. The chosen
  // value goes back with each such row as `choice:<key>`; null `value` means
  // nothing is chosen yet, and the rows can't import until something is.
  choices: z.array(importChoiceSchema).optional(),
});
export type ImportRowPlan = z.infer<typeof importRowPlanSchema>;

export const importOutcomes = ["created", "updated", "skipped", "failed"] as const;
export type ImportOutcome = (typeof importOutcomes)[number];
export const importRowResultSchema = z.object({
  rowNumber: z.number().int(),
  outcome: z.enum(importOutcomes),
  recordId: id.nullable(),
  error: z.string().nullable(),
});
export type ImportRowResult = z.infer<typeof importRowResultSchema>;

export const importStatuses = ["running", "completed"] as const;
export const importLogSchema = z.object({
  id,
  module: z.string(),
  fileName: z.string(),
  status: z.enum(importStatuses),
  rowCount: z.number().int(),
  created: z.number().int(),
  updated: z.number().int(),
  skipped: z.number().int(),
  failed: z.number().int(),
  createdBy: id.nullable(),
  createdByName: z.string().nullable(),
  createdAt: z.iso.datetime(),
  completedAt: z.iso.datetime().nullable(),
});
export type ImportLog = z.infer<typeof importLogSchema>;

export const importBatchResultSchema = z.object({
  log: importLogSchema,
  results: z.array(importRowResultSchema),
});
export type ImportBatchResult = z.infer<typeof importBatchResultSchema>;

// ---- Pure helpers shared by the browser and the tests ----

const blank = (value: string | undefined) => !value || !value.trim();

// Applies an importer's transforms to mapped rows. `cells` is each row's raw
// cells, used to recognise category heading rows.
export function applyTransforms(
  rows: (ImportRow & { cells: string[] })[],
  transforms: ImportTransform[],
): ImportRow[] {
  return applyTransformsWithNotes(rows, transforms).rows;
}

// Like applyTransforms, plus a note for each row an inventory transform dropped
// or renamed, so the dry run accounts for every row of the file.
export function applyTransformsWithNotes(
  rows: (ImportRow & { cells: string[] })[],
  transforms: ImportTransform[],
): { rows: ImportRow[]; notes: ImportNote[] } {
  let current = rows;
  const notes: ImportNote[] = [];
  for (const transform of transforms) {
    if (transform.type === "recipe_rows") {
      const result = recipeRows(current);
      current = result.rows;
      notes.push(...result.notes);
    } else if (transform.type === "inventory_rows") {
      const result = {
        master: masterInventoryRows,
        bar: barInventoryRows,
        kitchen: kitchenInventoryRows,
      }[transform.layout](current);
      current = result.rows;
      notes.push(...result.notes);
    } else if (transform.type === "category_headers") {
      let heading = "";
      current = current.flatMap((row) => {
        const filled = row.cells.filter((cell) => !blank(cell));
        if (filled.length === 1 && !blank(row.cells[0])) {
          heading = row.cells[0].trim();
          return [];
        }
        return blank(row.values[transform.field]) && heading
          ? [{ ...row, values: { ...row.values, [transform.field]: heading } }]
          : [row];
      });
    } else {
      let above = "";
      current = current.map((row) => {
        if (!blank(row.values[transform.field])) {
          above = row.values[transform.field];
          return row;
        }
        return above
          ? { ...row, values: { ...row.values, [transform.field]: above } }
          : row;
      });
    }
  }
  return {
    rows: current.map(({ rowNumber, values }) => ({ rowNumber, values })),
    notes,
  };
}

// The heading row: the sheet's first row with anything in it.
export const headingIndex = (sheet: string[][]) =>
  sheet.findIndex((cells) => !cells.every(blank));

// Maps the rows under the heading to field values. mapping is field key -> column
// index. Blank rows are dropped; row numbers stay the sheet's (row 1 is the top).
export function mapRows(
  sheet: string[][],
  mapping: Record<string, number | null>,
): (ImportRow & { cells: string[] })[] {
  const heading = headingIndex(sheet);
  if (heading === -1) return [];
  return sheet.flatMap((cells, index) => {
    if (index <= heading || cells.every(blank)) return [];
    const values: Record<string, string> = {};
    for (const [field, column] of Object.entries(mapping))
      if (column !== null) values[field] = (cells[column] ?? "").trim();
    return [{ rowNumber: index + 1, values, cells }];
  });
}

const normalise = (value: string) =>
  value.toLowerCase().replace(/[^a-z0-9]+/g, "");

// Picks the column for each field whose heading matches its label, key or an
// alias, ignoring case, spaces and punctuation; else its `blankColumn` when
// that column has no heading.
export function autoMap(
  headings: string[],
  fields: ImportField[],
): Record<string, number | null> {
  const columns = headings.map(normalise);
  return Object.fromEntries(
    fields.map((field) => {
      const names = [field.label, field.key, ...field.aliases].map(normalise);
      const index = columns.findIndex(
        (column) => column !== "" && names.includes(column),
      );
      const blank =
        field.blankColumn !== undefined &&
        field.blankColumn < headings.length &&
        columns[field.blankColumn] === ""
          ? field.blankColumn
          : null;
      return [field.key, index === -1 ? blank : index];
    }),
  );
}

// Splits rows into request-sized batches.
export function batches<T>(items: T[], size = IMPORT_BATCH_SIZE): T[][] {
  const result: T[][] = [];
  for (let start = 0; start < items.length; start += size)
    result.push(items.slice(start, start + size));
  return result;
}
