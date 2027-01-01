import { madeUpId, type Samples } from "../stand-in-db";

export default {
  routes: {
    "/api/tasks/dashboard/all": { queries: [`managerId=${madeUpId(0)}`] },
    "/api/tasks/suggestions": { queries: [`eventId=${madeUpId(0)}`] },
  },
} satisfies Samples;
