import { prepareDatabase } from "../db/global-setup";
import { e2eWorkers } from "./worker-stack";

// Reuse the destructive-test URL guard, migration and seed path used by DB CI,
// with one database copy for each browser test that runs at a time.
export default async function setup() {
  await prepareDatabase(e2eWorkers());
}
