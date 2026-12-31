import { z } from "zod";
import { payExceptionListSchema } from "../../shared/compensation";
import { payExceptionSchema, type PayExceptionInput, type PayExceptionUpdate } from "../../shared/staff-pay";
import { at, query, request } from "./core";

// Pay exceptions: people with the Staff Pay area.
const base = "/api/staff-pay/exceptions";
export const staffPayApi = {
  // Those of a pay period, or all of them without one.
  exceptions: (period?: string) => request(payExceptionListSchema, `${base}${query({ period })}`),
  addException: (input: PayExceptionInput) => request(payExceptionSchema, base, "POST", input),
  updateException: (id: string, input: PayExceptionUpdate) => request(payExceptionSchema, at("staff-pay/exceptions", id), "PATCH", input),
  removeException: (id: string) => request(z.object({ archived: z.string() }), at("staff-pay/exceptions", id), "DELETE"),
};
