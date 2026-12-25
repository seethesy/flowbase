import type { UsualDay } from "../../../../shared/availability";
import { list, type Samples } from "../stand-in-db";

export default {
  values: {
    "staff_usual_weeks.days": (): UsualDay[] => list(7, () => ({ mode: "all" as const, from: null, to: null })),
  },
} satisfies Samples;
