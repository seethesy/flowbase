import { z } from "zod";
import type { FieldDef, SourceDef, SourceKey } from "./fields/types";

// Company settings › Setup › Events › Fields: which registry fields each record type offers.
// An unavailable field isn't offered in live edit's Add field, Columns, card
// builder and pickers, doesn't show in that type's field boxes, tables and
// cards, and has no Edit-mode input. Stored data is kept and the API still
// returns it: only the browser applies the setting. The types are Lead (the
// `leads` registry source: the inquiry, contact, source and budget fields a
// lead holds), Event (the `events` source) and Client, each with its own list,
// so a field hidden on leads still shows on events. More types are a list
// entry here.

export const fieldRecordTypes = ["lead", "event", "client"] as const;
export type FieldRecordType = (typeof fieldRecordTypes)[number];
export const fieldRecordTypeLabels: Record<FieldRecordType, string> = { lead: "Lead", event: "Event", client: "Client" };
// The registry sources each record type covers, in the order its fields list.
export const recordTypeSources: Record<FieldRecordType, readonly SourceKey[]> = {
  lead: ["leads"],
  event: ["events"],
  client: ["clients"],
};
export const recordTypeOfSource = (source: SourceKey): FieldRecordType | null =>
  fieldRecordTypes.find((type) => recordTypeSources[type].includes(source)) ?? null;

// A record type's fields: each registry key once, the first source's label,
// required when it is required in any source.
export function recordTypeFields(
  type: FieldRecordType,
  registry: Record<SourceKey, SourceDef>,
): Pick<FieldDef, "key" | "label" | "required">[] {
  const seen = new Map<string, Pick<FieldDef, "key" | "label" | "required">>();
  for (const source of recordTypeSources[type])
    for (const field of registry[source].fields) {
      const known = seen.get(field.key);
      if (known) known.required = known.required || field.required;
      else seen.set(field.key, { key: field.key, label: field.label, required: field.required });
    }
  return [...seen.values()];
}

// What GET/PUT /api/settings/fields carry: the unavailable field keys per
// record type. Default: every field available.
export const fieldAvailabilitySchema = z
  .object(
    Object.fromEntries(
      fieldRecordTypes.map((type) => [type, z.array(z.string().max(80)).max(200)]),
    ) as unknown as Record<FieldRecordType, z.ZodType<string[]>>,
  )
  .strict();
export type FieldAvailability = Record<FieldRecordType, string[]>;
export const allFieldsAvailable = (): FieldAvailability =>
  Object.fromEntries(fieldRecordTypes.map((type) => [type, []])) as unknown as FieldAvailability;

// Sorted, without duplicates or unknown types, so a save compares and audits cleanly.
export const normalizeFieldAvailability = (value: Partial<Record<string, unknown>>): FieldAvailability =>
  Object.fromEntries(
    fieldRecordTypes.map((type) => {
      const list = value[type];
      return [type, Array.isArray(list) ? [...new Set(list.filter((key): key is string => typeof key === "string"))].sort() : []];
    }),
  ) as FieldAvailability;

// The setting the browser uses; everything available until it loads, and
// always on the Worker, which never sets it (the API keeps returning the data).
let current: FieldAvailability = allFieldsAvailable();
export const fieldAvailability = (): FieldAvailability => current;
export function setFieldAvailability(next: FieldAvailability | null) {
  current = next ? normalizeFieldAvailability(next) : allFieldsAvailable();
}

// Whether a source's field is offered and shown. Sources outside
// every record type always offer every field.
export function fieldAvailable(source: SourceKey, key: string, setting: FieldAvailability = current): boolean {
  const type = recordTypeOfSource(source);
  return !type || !setting[type].includes(key);
}
