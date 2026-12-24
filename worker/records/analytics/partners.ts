import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import { costFigures, ofEventTypes, type reportQuerySchema } from "../../../shared/analytics";
import { bySource, byVenue, partnerFigures, type PartnersReport } from "../../../shared/analytics-partners";
import type { DbLike } from "../../db/client";
import { bookedEvents, bookedLeads, receivedLeads } from "./facts";
import { companyReportAccess } from "./figures";

// Venues and Referral Partners: a period's finished events, bookings and leads,
// read once and grouped by venue and by lead source.
export async function partnersReport(db: DbLike, actor: Actor, { from, to, types }: z.output<typeof reportQuerySchema>): Promise<PartnersReport> {
  const { costs } = companyReportAccess(actor);
  const keys = partnerFigures.filter((key) => costs || !costFigures.includes(key));
  const range = { from, to };
  const [events, bookings, leads] = await Promise.all([bookedEvents(db, range), bookedLeads(db, range), receivedLeads(db, range)]);
  const facts = { events: ofEventTypes(events, types), bookings: ofEventTypes(bookings, types), leads: ofEventTypes(leads, types) };
  return { costs, venues: byVenue(facts, keys), referrals: bySource(facts, keys) };
}
