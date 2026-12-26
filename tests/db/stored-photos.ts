import * as schema from "../../worker/db/schema";
import type { Db } from "../../worker/db/client";

type Row = typeof schema.attachments.$inferInsert;
export const photoVariants = (id: string, names: readonly ("thumb" | "display" | "original")[] = ["thumb", "display", "original"]) =>
  names.map((name) => ({ name, key: `synthetic/${id}/${name}.jpg`, contentType: "image/jpeg", size: 18_000 }));

// Photos stored as an upload leaves them, without going through one: for a test
// that needs a long list. Answers their ids in the order given.
export async function storePhotos(db: Pick<Db, "insert">, by: string, rows: Partial<Row>[]) {
  const list = rows.map((row, index): Row & { id: string } => {
    const id = row.id ?? crypto.randomUUID();
    return {
      documentId: id, recordType: "document", recordId: id, docType: "photo", group: "marketing", status: "ready",
      displayName: `Synthetic photo ${index}`, fileName: `photo-${index}.jpg`, createdBy: by, updatedBy: by, variants: photoVariants(id),
      ...row, id,
    };
  });
  // A few columns a row, and Postgres takes 65,535 values a statement.
  for (let from = 0; from < list.length; from += 500) await db.insert(schema.attachments).values(list.slice(from, from + 500));
  return list.map((row) => row.id);
}
