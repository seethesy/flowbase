import { eq, sql } from "drizzle-orm";
import { crmNameSchema, DEFAULT_CRM_NAME } from "../../../shared/crm-name";
import type { DbLike } from "../../db/client";
import { settings } from "../../db/schema";

// What the CRM calls itself now, for the sign-in page, emails, calendars and
// PDFs. Read on its own and never from the isolate's copy of the settings, so a
// change reaches the next email and page load at once.
export async function loadCrmName(db: DbLike): Promise<string> {
  const [row] = await db
    .select({ name: sql<string | null>`${settings.value} ->> 'crmName'` })
    .from(settings)
    .where(eq(settings.key, "company"));
  const parsed = crmNameSchema.safeParse(row?.name);
  return parsed.success ? parsed.data : DEFAULT_CRM_NAME;
}
