// The policy state the authorization helpers read: the permissions matrix and
// its hooks (shared/role-permissions.ts, shared/policy.ts) and the stored roles
// (shared/access.ts). The browser serves one signed-in person and keeps one
// copy. A Worker isolate runs many requests and cron jobs at once, so it binds
// a store to each of them (worker/policy-scope.ts): inside one, a value is read
// from and written to that store, and a value the store has not set yet reads
// the isolate-wide one, which the Worker never writes.
export type PolicyStore = Map<symbol, unknown>;

let currentStore: () => PolicyStore | undefined = () => undefined;

// Installs the lookup of the running execution's store (the Worker, once).
export function setPolicyStoreLookup(lookup: () => PolicyStore | undefined) {
  currentStore = lookup;
}

export function policyState<T>(initial: T) {
  const key = Symbol();
  let isolateWide = initial;
  return {
    get: (): T => {
      const store = currentStore();
      return store?.has(key) ? (store.get(key) as T) : isolateWide;
    },
    set: (value: T) => {
      const store = currentStore();
      if (store) store.set(key, value);
      else isolateWide = value;
    },
  };
}
