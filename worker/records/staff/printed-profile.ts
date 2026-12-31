import { eq } from "drizzle-orm";
import type { DbLike } from "../../db/client";
import { users } from "../../db/schema";

// A person's details as proposals and BEOs print them (the title from their staff
// profile).
export const profileOf = (db: DbLike, userId: string) =>
  db.select({ name: users.name, title: users.proposalTitle, email: users.email, phone: users.mobile }).from(users).where(eq(users.id, userId));
