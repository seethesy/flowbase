import { AsyncLocalStorage } from "node:async_hooks";
import { setPolicyStoreLookup, type PolicyStore } from "../shared/policy-scope";

// Each request (worker/app.ts) and each cron sweep and job (worker/jobs/)
// runs with its own permissions matrix and roles, so executions running at
// once in one isolate never see each other's (shared/policy-scope.ts). A run
// started inside another starts from a copy of that one's.
const stores = new AsyncLocalStorage<PolicyStore>();
setPolicyStoreLookup(() => stores.getStore());

export const withPolicyScope = <T>(run: () => T): T => stores.run(new Map(stores.getStore()), run);
