import type { UsualDay } from "../../../../shared/availability";
import { list, type Samples } from "../stand-in-db";

export default {
  values: {
    "staff_usual_weeks.days": (): UsualDay[] => list(7, () => ({ mode: "all" as const, from: null, to: null })),
  },
  routes: {
    "/api/payroll": { values: { name: (index) => `Person ${index}` } },
    "/api/staff-hours": { values: { name: (index) => `Person ${index}` } },
    "/api/schedule/my-shifts": { queries: ["", "past=1"] },
    "/api/schedule/sheet": { queries: ["", "past=1"] },
    "/api/staff": { queries: ["", "scheduled=true"] },
  },
} satisfies Samples;
