import { z } from "zod";
import { paySettingsScheduleSchema, type PaySchedule } from "../../shared/pay-periods";
import {
  payRatesSchema,
  positionPaySchema,
  staffRateSchema,
  type PositionPayUpdate,
  type StaffRateInput,
  type StaffRateUpdate,
} from "../../shared/pay-rates";
import { request } from "./core";

// Company Settings › Setup › Compensation: people with the Staff Pay area.
const base = "/api/pay-settings";
const rate = (id: string) => `${base}/staff-rates/${encodeURIComponent(id)}`;
export const paySettingsApi = {
  rates: () => request(payRatesSchema, `${base}/rates`),
  savePosition: (id: string, input: PositionPayUpdate) =>
    request(positionPaySchema, `${base}/positions/${encodeURIComponent(id)}`, "PATCH", input),
  addRate: (input: StaffRateInput) => request(staffRateSchema, `${base}/staff-rates`, "POST", input),
  updateRate: (id: string, input: StaffRateUpdate) => request(staffRateSchema, rate(id), "PATCH", input),
  removeRate: (id: string) => request(z.object({ removed: z.string() }), rate(id), "DELETE"),
  schedule: () => request(paySettingsScheduleSchema, `${base}/schedule`),
  saveSchedule: (input: PaySchedule) => request(paySettingsScheduleSchema, `${base}/schedule`, "PUT", input),
};
