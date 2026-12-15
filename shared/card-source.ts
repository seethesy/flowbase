import { fieldRegistry, type SourceKey } from "./fields";
import type { CardConfig } from "./layout";

// The source whose rows a card shows: a main list, this record, or
// a list related to it. Null when the card needs a record page and isn't on one.
export function cardSourceKey(card: Pick<CardConfig, "source">, recordSource: SourceKey | null): SourceKey | null {
  if (card.source.type === "list") return card.source.list;
  if (!recordSource) return null;
  if (card.source.type === "record") return recordSource;
  const relation = card.source.relation;
  return fieldRegistry[recordSource].relations?.find((r) => r.key === relation)?.source ?? null;
}
