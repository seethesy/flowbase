import { sql } from "drizzle-orm";
import { attachments } from "../../db/schema";
import { BUSINESS_TIME_ZONE, utcToBusinessTime } from "../../../shared/time";
import type { SortKey } from "../core/paging";

// The order of the photo lists: by the photo's date, latest first, then by the
// time of upload, then by id, so photos that came at one moment keep one order.
type Row = typeof attachments.$inferSelect;

// A photo's date: its own, or else its day of upload in the business time zone.
export const photoDay = (row: Pick<Row, "photoDate" | "createdAt">) => row.photoDate ?? utcToBusinessTime(row.createdAt).date;
const photoDaySql = sql`coalesce(${attachments.photoDate}, (${attachments.createdAt} at time zone ${sql.raw(`'${BUSINESS_TIME_ZONE}'`)})::date)::text`;

export const newestPhotosFirst: SortKey<Row>[] = [
  { column: photoDaySql, type: "text", desc: true, of: photoDay },
  { column: attachments.createdAt, type: "timestamp", desc: true, of: (row) => row.createdAt },
  { column: attachments.id, type: "uuid", desc: true, of: (row) => row.id },
];
