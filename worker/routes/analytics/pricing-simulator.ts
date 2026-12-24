import { Hono } from "hono";
import type { AppEnv, recordRunner } from "../../hono";

export function pricingSimulatorRoutes(_record: ReturnType<typeof recordRunner>) {
  const routes = new Hono<AppEnv>();
  return routes;
}
