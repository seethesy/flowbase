import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import { ofEventTypes, type reportQuerySchema } from "../../../shared/analytics";
import { clientFigures, clientValues, repeatClients, type ClientsReport } from "../../../shared/analytics-clients";
import { utcToBusinessTime } from "../../../shared/time";
import type { DbLike } from "../../db/client";
import { bookedEvents } from "./facts";
import { companyReportAccess } from "./figures";

// Client Lifetime Value and Repeat Clients: what each client's booked events
// come to, all time and in the period, from one read of every booked event.
export async function clientsReport(db: DbLike, actor: Actor, { from, to, types }: z.output<typeof reportQuerySchema>, now = new Date()): Promise<ClientsReport> {
  const { costs } = companyReportAccess(actor);
  const keys = clientFigures.filter((key) => costs || key !== "profit");
  const booked = ofEventTypes(await bookedEvents(db, null), types);
  const range = { from, to };
  return {
    asOf: utcToBusinessTime(now).date,
    costs,
    lifetime: clientValues(booked, keys),
    period: clientValues(booked, keys, range),
    repeat: repeatClients(booked, range),
  };
}
