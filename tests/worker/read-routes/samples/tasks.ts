import { madeUpId, type Samples } from "../stand-in-db";

export default {
  routes: {
    "/api/tasks/suggestions": { queries: [`eventId=${madeUpId(0)}`] },
  },
} satisfies Samples;
