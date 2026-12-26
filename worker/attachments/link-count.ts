import { AsyncLocalStorage } from "node:async_hooks";

// Signing a file link takes the Worker's own CPU time, of which a request has
// 10 ms: this many links are about half of it. A list with links keeps its
// largest page under this; a request that signs more is reported.
export const MAX_SIGNED_LINKS = 300;

// Named by its route, never by the address or a file, which can hold a record's id
// or a client's name.
export class ManyFileLinksError extends Error {
  constructor(readonly method: string, readonly route: string) {
    super(`${method} ${route} signed more than ${MAX_SIGNED_LINKS} file links`);
    this.name = "ManyFileLinksError";
  }
}

type Counter = { signed: number; onMany: () => void };
const counters = new AsyncLocalStorage<Counter>();

// Runs a request; `onMany` hears of the first link past the most, at once, so
// also of a request that fails or runs out of time later.
export const countingLinks = <T>(onMany: () => void, run: () => T): T => counters.run({ signed: 0, onMany }, run);

// Called for every link signed (worker/attachments/storage.ts).
export function linkSigned() {
  const counter = counters.getStore();
  if (counter && ++counter.signed === MAX_SIGNED_LINKS + 1) counter.onMany();
}
