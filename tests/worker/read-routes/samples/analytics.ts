import { madeUpId, type Samples } from "../stand-in-db";

const period = "from=2026-01-01&to=2026-06-30";

export default {
  statements: [
    { has: "with moves as (", row: (index) => ({ reached: index % 7, booked: index % 2 === 0, leads: 1 }) },
    { has: "), reached as (", row: (index) => ({ status: "closed", source: `Source ${index}`, past: false, answered: true, arrived_at: Date.UTC(2026, 0, 1), reply_hours: 1, steps: {} }) },
  ],
  routes: {
    "/api/analytics/vendor-prices/items": { values: { at: () => new Date("2026-06-01T12:00:00Z") } },
    "/api/analytics/figures": { queries: [`${period}&figure=revenue`] },
    "/api/analytics/scorecard": { queries: [period] },
    "/api/analytics/journey": { queries: [period] },
    "/api/analytics/reply-times": { queries: [period] },
    "/api/analytics/lost": { queries: [period] },
    "/api/analytics/lead-times": { queries: [period] },
    "/api/analytics/clients": { queries: [period] },
    "/api/analytics/partners": { queries: [period] },
    "/api/analytics/vendor-prices": { queries: [`item=${madeUpId(0)}`] },
    "/api/analytics/pricing-simulator/baseline": { queries: [`event=${madeUpId(0)}`, `proposal=${madeUpId(0)}`] },
  },
} satisfies Samples;
