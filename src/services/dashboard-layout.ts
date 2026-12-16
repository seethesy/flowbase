import { dashboardLayoutSchema, savedDashboardLayoutSchema, type DashboardLayout } from "../../shared/dashboard-layout";
import { request, requestOrNone } from "./core";

// The signed-in person's own home Dashboard arrangement.
const path = "/api/home/dashboard-layout";
export const dashboardLayoutApi = {
  get: () => request(savedDashboardLayoutSchema, path),
  save: (layout: DashboardLayout) => request(dashboardLayoutSchema, path, "PUT", layout),
  reset: () => requestOrNone(savedDashboardLayoutSchema, path, "DELETE"),
};
