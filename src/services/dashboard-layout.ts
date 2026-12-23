import { dashboardLayoutSchema, savedDashboardLayoutSchema, type DashboardLayout } from "../../shared/dashboard-layout";
import { dashboardCardsSchema } from "../../shared/dashboard-library";
import { request, requestOrNone } from "./core";

// The signed-in person's own home Dashboard arrangement.
const path = "/api/home/dashboard-layout";
export const dashboardLayoutApi = {
  get: () => request(savedDashboardLayoutSchema, path),
  // Every card this person can put on it, from the pages they may open.
  cards: () => request(dashboardCardsSchema, "/api/home/dashboard-cards"),
  save: (layout: DashboardLayout) => request(dashboardLayoutSchema, path, "PUT", layout),
  reset: () => requestOrNone(savedDashboardLayoutSchema, path, "DELETE"),
};
